#!/usr/bin/env python3
"""Direct cloud accounts for PDF Studio: OAuth 2.0 (Google Drive, Dropbox, OneDrive) and WebDAV.

Sign-in happens in the system browser with OAuth 2.0 Authorization Code + PKCE;
the app never sees the account password. Tokens and WebDAV passwords are sealed
with Windows DPAPI (user-scoped) before being written to data/cloud_accounts.json.
All provider calls happen server-side; the browser UI only talks to the
loopback-only /api/cloud/* endpoints.
"""

import base64
import datetime
import hashlib
import json
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime

DATA = None
LOCK = threading.RLock()
_PENDING = {}
_CACHE = {}

KIND_NAMES = {"google": "Google Drive", "dropbox": "Dropbox", "onedrive": "OneDrive", "webdav": "WebDAV"}

AUTH = {
    "google": {
        "auth": "https://accounts.google.com/o/oauth2/v2/auth",
        "token": "https://oauth2.googleapis.com/token",
        "scope": "https://www.googleapis.com/auth/drive",
        "extra": {"access_type": "offline", "prompt": "consent"},
    },
    "dropbox": {
        "auth": "https://www.dropbox.com/oauth2/authorize",
        "token": "https://api.dropboxapi.com/oauth2/token",
        "scope": "",
        "extra": {"token_access_type": "offline"},
    },
    "onedrive": {
        "auth": "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
        "token": "https://login.microsoftonline.com/common/oauth2/v2.0/token",
        "scope": "offline_access Files.ReadWrite.All User.Read",
        "extra": {},
    },
}


class CloudError(Exception):
    pass


def init(data_dir):
    global DATA
    DATA = data_dir


def _new_id():
    return "acct-" + secrets.token_urlsafe(6).replace("-", "x").replace("_", "y")


# ---------------------------------------------------------------------------
# Secret sealing (Windows DPAPI, user-scoped)
# ---------------------------------------------------------------------------

def _dpapi(data, protect):
    if os.name != "nt":
        return None
    try:
        import ctypes
        from ctypes import wintypes

        class DATA_BLOB(ctypes.Structure):
            _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

        def make_blob(b):
            buf = ctypes.create_string_buffer(b, len(b))
            return DATA_BLOB(len(b), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), buf

        crypt32 = ctypes.windll.crypt32
        kernel32 = ctypes.windll.kernel32
        if protect:
            fn = crypt32.CryptProtectData
            fn.argtypes = [ctypes.POINTER(DATA_BLOB), ctypes.c_wchar_p, ctypes.POINTER(DATA_BLOB), ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(DATA_BLOB)]
        else:
            fn = crypt32.CryptUnprotectData
            fn.argtypes = [ctypes.POINTER(DATA_BLOB), ctypes.c_void_p, ctypes.POINTER(DATA_BLOB), ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(DATA_BLOB)]
        fn.restype = wintypes.BOOL
        in_blob, in_buf = make_blob(data)
        out_blob = DATA_BLOB()
        ok = fn(ctypes.byref(in_blob), None, None, None, None, 0, ctypes.byref(out_blob))
        if not ok:
            return None
        try:
            return ctypes.string_at(out_blob.pbData, out_blob.cbData)
        finally:
            kernel32.LocalFree(out_blob.pbData)
    except Exception:
        return None


def _fernet():
    if os.name == "nt":
        return None
    try:
        from cryptography.fernet import Fernet
    except Exception:
        return None
    path = os.path.join(DATA, "secret.key")
    try:
        with open(path, "rb") as f:
            key = f.read().strip()
    except FileNotFoundError:
        key = Fernet.generate_key()
        os.makedirs(DATA, exist_ok=True)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(key)
    except Exception:
        return None
    try:
        return Fernet(key)
    except Exception:
        return None


def _seal(text):
    if not text:
        return ""
    raw = text.encode("utf-8")
    enc = _dpapi(raw, True)
    if enc is not None:
        return "dpapi:" + base64.b64encode(enc).decode("ascii")
    if os.name == "nt":
        raise CloudError("could not encrypt credentials with Windows DPAPI")
    f = _fernet()
    if f is not None:
        return "fernet:" + f.encrypt(raw).decode("ascii")
    return "b64:" + base64.b64encode(raw).decode("ascii")


def _unseal(value):
    if not value:
        return ""
    try:
        if value.startswith("dpapi:"):
            raw = _dpapi(base64.b64decode(value[6:]), False)
            return raw.decode("utf-8") if raw is not None else ""
        if value.startswith("fernet:"):
            f = _fernet()
            return f.decrypt(value[7:].encode("ascii")).decode("utf-8") if f is not None else ""
        if value.startswith("b64:"):
            return base64.b64decode(value[4:]).decode("utf-8")
        return value
    except Exception:
        return ""


# ---------------------------------------------------------------------------
# Storage
# ---------------------------------------------------------------------------

def _path():
    return os.path.join(DATA, "cloud_accounts.json")


def _load():
    path = _path()
    try:
        with open(path, "r", encoding="utf-8") as f:
            cfg = json.load(f)
        if not isinstance(cfg, dict):
            cfg = {}
    except FileNotFoundError:
        cfg = {}
    except Exception:
        try:
            if os.path.exists(path):
                backup = path + ".corrupt-" + str(int(time.time()))
                with open(path, "rb") as src, open(backup, "wb") as dst:
                    dst.write(src.read())
        except Exception:
            pass
        cfg = {}
    cfg.setdefault("clients", {})
    cfg.setdefault("accounts", [])
    return cfg


def _save(cfg):
    tmp = _path() + ".tmp"
    with LOCK:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(cfg, f, ensure_ascii=False, indent=1)
        os.replace(tmp, _path())


def _public_account(a):
    return {
        "id": a["id"],
        "kind": a["kind"],
        "name": a.get("name") or KIND_NAMES.get(a["kind"], "Cloud"),
        "account": a.get("account") or "",
        "url": a.get("url") or "",
    }


def accounts_info():
    cfg = _load()
    clients = {}
    for kind in ("google", "dropbox", "onedrive"):
        c = cfg["clients"].get(kind) or {}
        clients[kind] = {
            "configured": bool(c.get("client_id")),
            "clientId": c.get("client_id") or "",
            "hasSecret": bool(c.get("client_secret")),
        }
    return {"accounts": [_public_account(a) for a in cfg["accounts"]], "clients": clients}


def set_client(kind, client_id, client_secret=None):
    if kind not in ("google", "dropbox", "onedrive"):
        raise CloudError("unknown provider")
    client_id = (client_id or "").strip()
    if not client_id:
        raise CloudError("Client ID is required")
    if len(client_id) > 256 or re.search(r"\s", client_id):
        raise CloudError("Client ID is not valid")
    if client_secret is not None and len(client_secret) > 512:
        raise CloudError("Client secret is not valid")
    cfg = _load()
    cur = cfg["clients"].get(kind) or {}
    entry = {"client_id": client_id}
    if client_secret is not None and client_secret.strip():
        entry["client_secret"] = _seal(client_secret.strip())
    elif cur.get("client_secret"):
        entry["client_secret"] = cur["client_secret"]
    cfg["clients"][kind] = entry
    _save(cfg)
    return {"ok": True}


def _revoke_account(acct):
    try:
        if acct.get("kind") == "google":
            tok = json.loads(_unseal(acct.get("token", "")) or "{}")
            token = tok.get("refresh_token") or tok.get("access_token") or ""
            if token:
                _request("POST", "https://oauth2.googleapis.com/revoke",
                         headers={"Content-Type": "application/x-www-form-urlencoded"},
                         data=urllib.parse.urlencode({"token": token}).encode("utf-8"), timeout=10)
        elif acct.get("kind") == "dropbox":
            tok = json.loads(_unseal(acct.get("token", "")) or "{}")
            if tok.get("access_token"):
                _request("POST", "https://api.dropboxapi.com/2/auth/token/revoke",
                         headers={"Authorization": "Bearer " + tok["access_token"]}, data=b"", timeout=10)
    except Exception:
        pass


def remove_account(account_id):
    cfg = _load()
    acct = next((a for a in cfg["accounts"] if a["id"] == account_id), None)
    if not acct:
        raise CloudError("account not found")
    _revoke_account(acct)
    cfg["accounts"] = [a for a in cfg["accounts"] if a["id"] != account_id]
    _save(cfg)
    return {"ok": True}


def _account_by_id(cfg, account_id):
    for a in cfg["accounts"]:
        if a["id"] == account_id:
            return a
    raise CloudError("cloud account not found")


# ---------------------------------------------------------------------------
# HTTP helper
# ---------------------------------------------------------------------------

class _SafeRedirect(urllib.request.HTTPRedirectHandler):
    def __init__(self, same_host=False):
        self.same_host = same_host

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        old = urllib.parse.urlparse(req.full_url)
        new = urllib.parse.urlparse(newurl)
        if new.scheme not in ("http", "https"):
            raise CloudError("refused redirect to unsupported scheme")
        if old.scheme == "https" and new.scheme != "https":
            raise CloudError("refused insecure redirect")
        if self.same_host and (new.hostname or "").lower() != (old.hostname or "").lower():
            raise CloudError("refused cross-host redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _request(method, url, headers=None, data=None, timeout=45, same_host_redirects=True):
    req = urllib.request.Request(url, data=data, headers=headers or {}, method=method)
    opener = urllib.request.build_opener(_SafeRedirect(same_host=same_host_redirects))
    try:
        with opener.open(req, timeout=timeout) as r:
            return r.status, r.read(), dict(r.headers)
    except urllib.error.HTTPError as e:
        body = e.read()
        msg = body[:400].decode("utf-8", "replace")
        try:
            j = json.loads(body.decode("utf-8", "replace"))
            err = j.get("error")
            if isinstance(err, dict):
                msg = err.get("message") or err.get("error_description") or msg
            elif isinstance(err, str):
                msg = j.get("error_description") or err
            elif j.get("error_description"):
                msg = j["error_description"]
            elif j.get("message"):
                msg = j["message"]
        except Exception:
            pass
        raise CloudError(f"{e.code}: {msg}")
    except urllib.error.URLError as e:
        raise CloudError(f"network error: {e.reason}")


def _iso_ms(value):
    if not value:
        return 0
    try:
        return int(datetime.datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000)
    except Exception:
        return 0


def _path_crumbs(root_name, rel):
    rel = (rel or "").strip("/")
    crumbs = [{"name": root_name, "path": ""}]
    if not rel:
        return crumbs
    acc = ""
    for part in rel.split("/"):
        acc = (acc + "/" + part) if acc else "/" + part
        crumbs.append({"name": part, "path": acc})
    return crumbs


_ID_RE = re.compile(r"^[A-Za-z0-9_-]+$")
_OD_ID_RE = re.compile(r"^[A-Za-z0-9!_\-]+$")


def _check_id(value, pattern, what="folder"):
    value = (value or "").strip()
    if value and not pattern.match(value):
        raise CloudError("invalid " + what)
    return value


def _cache_set(key, value):
    if len(_CACHE) > 500:
        _CACHE.clear()
    _CACHE[key] = value


def _dav_rel(path):
    parts = []
    for part in (path or "").replace("\\", "/").split("/"):
        if not part or part == ".":
            continue
        if part == "..":
            raise CloudError("invalid path")
        parts.append(part)
    return "/".join(parts)


# ---------------------------------------------------------------------------
# OAuth 2.0 (Authorization Code + PKCE)
# ---------------------------------------------------------------------------

def oauth_start(kind, redirect_uri):
    if kind not in AUTH:
        raise CloudError("unknown provider")
    cfg = _load()
    client = cfg["clients"].get(kind) or {}
    if not client.get("client_id"):
        raise CloudError("Add your " + KIND_NAMES[kind] + " OAuth client ID first")
    state = secrets.token_urlsafe(24)
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).rstrip(b"=").decode("ascii")
    params = {
        "client_id": client["client_id"],
        "response_type": "code",
        "redirect_uri": redirect_uri,
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    if AUTH[kind]["scope"]:
        params["scope"] = AUTH[kind]["scope"]
    params.update(AUTH[kind]["extra"])
    url = AUTH[kind]["auth"] + "?" + urllib.parse.urlencode(params)
    with LOCK:
        now = time.time()
        for k in [k for k, v in _PENDING.items() if now - v["created"] > 900]:
            _PENDING.pop(k, None)
        while len(_PENDING) >= 20:
            _PENDING.pop(next(iter(_PENDING)), None)
        _PENDING[state] = {"kind": kind, "verifier": verifier, "redirect_uri": redirect_uri, "created": now, "status": "pending", "url": url}
    return {"url": url, "state": state, "redirectUri": redirect_uri}


def oauth_url(state):
    with LOCK:
        flow = _PENDING.get(state)
        if not flow or flow.get("status") != "pending":
            raise CloudError("sign-in session expired — start again")
        return flow["url"]


def _exchange_code(kind, code, verifier, redirect_uri):
    cfg = _load()
    client = cfg["clients"].get(kind) or {}
    form = {
        "code": code,
        "client_id": client.get("client_id", ""),
        "redirect_uri": redirect_uri,
        "grant_type": "authorization_code",
        "code_verifier": verifier,
    }
    if kind in ("google", "dropbox"):
        secret = _unseal(client.get("client_secret", ""))
        if secret:
            form["client_secret"] = secret
    if kind == "onedrive":
        form["scope"] = AUTH["onedrive"]["scope"]
    _, body, _ = _request(
        "POST", AUTH[kind]["token"],
        headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
        data=urllib.parse.urlencode(form).encode("utf-8"),
    )
    data = json.loads(body.decode("utf-8"))
    if not data.get("access_token"):
        raise CloudError("token exchange failed: " + str(data)[:200])
    return {
        "access_token": data["access_token"],
        "refresh_token": data.get("refresh_token") or "",
        "expires_at": time.time() + int(data.get("expires_in") or 3600),
        "token_type": data.get("token_type") or "Bearer",
        "scope": data.get("scope") or "",
    }


def _fetch_identity(kind, access_token):
    hdr = {"Authorization": "Bearer " + access_token, "Accept": "application/json"}
    if kind == "google":
        try:
            _, body, _ = _request("GET", "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)", headers=hdr)
            j = json.loads(body.decode("utf-8"))
            u = j.get("user") or {}
            if u.get("emailAddress"):
                return u.get("emailAddress") or "", u.get("displayName") or ""
        except Exception:
            pass
        _, body, _ = _request("GET", "https://www.googleapis.com/oauth2/v3/userinfo", headers=hdr)
        j = json.loads(body.decode("utf-8"))
        return j.get("email") or "", j.get("name") or ""
    if kind == "dropbox":
        _, body, _ = _request("POST", "https://api.dropboxapi.com/2/users/get_current_account", headers=hdr, data=b"")
        j = json.loads(body.decode("utf-8"))
        return j.get("email") or "", (j.get("name") or {}).get("display_name") or ""
    if kind == "onedrive":
        _, body, _ = _request("GET", "https://graph.microsoft.com/v1.0/me?$select=displayName,userPrincipalName,mail", headers=hdr)
        j = json.loads(body.decode("utf-8"))
        return j.get("mail") or j.get("userPrincipalName") or "", j.get("displayName") or ""
    return "", ""


def oauth_finish(params):
    state = (params.get("state") or [""])[0]
    error = (params.get("error") or [""])[0]
    code = (params.get("code") or [""])[0]
    with LOCK:
        flow = _PENDING.get(state)
    if not flow:
        return False, "This sign-in link has expired or was already used. Start again from PDF Studio."
    if flow.get("status") != "pending":
        return False, "This sign-in link was already used. Start again from PDF Studio."
    if error:
        with LOCK:
            flow["status"] = "error"
            flow["error"] = error
        return False, "Sign-in was cancelled or denied (" + error + ")."
    if not code:
        return False, "The provider did not return an authorization code."
    try:
        tokens = _exchange_code(flow["kind"], code, flow["verifier"], flow["redirect_uri"])
        email, display = _fetch_identity(flow["kind"], tokens["access_token"])
        cfg = _load()
        acct = {
            "id": _new_id(),
            "kind": flow["kind"],
            "name": KIND_NAMES[flow["kind"]],
            "account": email or display or "",
            "created": int(time.time() * 1000),
            "token": _seal(json.dumps(tokens)),
        }
        cfg["accounts"].append(acct)
        _save(cfg)
        with LOCK:
            flow["status"] = "connected"
            flow["account"] = _public_account(acct)
        return True, "Connected to " + acct["name"] + ((" as " + acct["account"]) if acct["account"] else "") + ". You can close this tab and return to PDF Studio."
    except Exception as e:
        with LOCK:
            flow["status"] = "error"
            flow["error"] = str(e)
        return False, "Could not finish sign-in: " + str(e)


def oauth_poll(state):
    with LOCK:
        flow = _PENDING.get(state)
        if not flow:
            return {"status": "error", "error": "sign-in session expired"}
        if flow["status"] == "pending":
            return {"status": "pending"}
        if flow["status"] == "connected":
            return {"status": "connected", "account": flow.get("account")}
        return {"status": "error", "error": flow.get("error") or "sign-in failed"}


def _token_for(acct):
    cfg = _load()
    tok = json.loads(_unseal(acct.get("token", "")) or "{}")
    if not tok.get("access_token"):
        raise CloudError("account is not signed in — reconnect it")
    if tok.get("expires_at", 0) < time.time() + 60:
        if not tok.get("refresh_token"):
            raise CloudError("sign-in expired — reconnect the account")
        tok = _refresh_token(cfg, acct, tok)
    return tok


def _refresh_token(cfg, acct, tok):
    kind = acct["kind"]
    client = cfg["clients"].get(kind) or {}
    form = {"grant_type": "refresh_token", "refresh_token": tok.get("refresh_token", ""), "client_id": client.get("client_id", "")}
    if kind in ("google", "dropbox"):
        secret = _unseal(client.get("client_secret", ""))
        if secret:
            form["client_secret"] = secret
    if kind == "onedrive":
        form["scope"] = AUTH["onedrive"]["scope"]
    _, body, _ = _request(
        "POST", AUTH[kind]["token"],
        headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
        data=urllib.parse.urlencode(form).encode("utf-8"),
    )
    data = json.loads(body.decode("utf-8"))
    if not data.get("access_token"):
        raise CloudError("could not refresh sign-in — reconnect the account")
    tok["access_token"] = data["access_token"]
    if data.get("refresh_token"):
        tok["refresh_token"] = data["refresh_token"]
    tok["expires_at"] = time.time() + int(data.get("expires_in") or 3600)
    acct["token"] = _seal(json.dumps(tok))
    _save(cfg)
    return tok


# ---------------------------------------------------------------------------
# Google Drive
# ---------------------------------------------------------------------------

def _g_headers(acct, json_body=False):
    h = {"Authorization": "Bearer " + _token_for(acct)["access_token"], "Accept": "application/json"}
    if json_body:
        h["Content-Type"] = "application/json"
    return h


def _g_json(acct, method, url, obj=None):
    data = json.dumps(obj).encode("utf-8") if obj is not None else None
    _, body, _ = _request(method, url, headers=_g_headers(acct, obj is not None), data=data)
    return json.loads(body.decode("utf-8")) if body else {}


def _g_crumbs(acct, folder_id):
    if not folder_id or folder_id == "root":
        return [{"name": "My Drive", "path": ""}]
    chain = []
    cur = folder_id
    seen = set()
    while cur and cur != "root" and cur not in seen:
        seen.add(cur)
        key = ("g", acct["id"], cur)
        info = _CACHE.get(key)
        if not info:
            j = _g_json(acct, "GET", "https://www.googleapis.com/drive/v3/files/" + urllib.parse.quote(cur) + "?fields=id,name,parents")
            info = {"name": j.get("name") or "Folder", "parents": j.get("parents") or []}
            _cache_set(key, info)
        chain.append({"name": info["name"], "path": cur})
        cur = info["parents"][0] if info["parents"] else ""
    chain.reverse()
    return [{"name": "My Drive", "path": ""}] + chain


def _google_list(acct, path):
    folder = _check_id(path or "root", _ID_RE) or "root"
    q = "'" + folder.replace("'", "\\'") + "' in parents and trashed = false"
    entries = []
    page_token = ""
    while True:
        params = {"q": q, "fields": "nextPageToken,files(id,name,mimeType,size,modifiedTime)", "pageSize": 200, "orderBy": "folder,name"}
        if page_token:
            params["pageToken"] = page_token
        j = _g_json(acct, "GET", "https://www.googleapis.com/drive/v3/files?" + urllib.parse.urlencode(params))
        for f in j.get("files", []):
            is_dir = f.get("mimeType") == "application/vnd.google-apps.folder"
            name = f.get("name") or "Untitled"
            entries.append({
                "name": name, "path": f["id"], "isDir": is_dir,
                "size": 0 if is_dir else int(f.get("size") or 0),
                "mtime": _iso_ms(f.get("modifiedTime")),
                "ext": "" if is_dir else os.path.splitext(name)[1].lower().lstrip("."),
            })
        page_token = j.get("nextPageToken") or ""
        if not page_token:
            break
    entries.sort(key=lambda x: (not x["isDir"], x["name"].lower()))
    crumbs = _g_crumbs(acct, path)
    parent = crumbs[-2]["path"] if len(crumbs) > 1 else None
    return {"provider": acct["id"], "path": path or "", "parent": parent, "crumbs": crumbs, "entries": entries}


def _google_read(acct, file_id):
    file_id = _check_id(file_id, _ID_RE, "file")
    if not file_id:
        raise CloudError("invalid file")
    meta = _g_json(acct, "GET", "https://www.googleapis.com/drive/v3/files/" + urllib.parse.quote(file_id) + "?fields=name")
    headers = {"Authorization": "Bearer " + _token_for(acct)["access_token"]}
    _, body, _ = _request("GET", "https://www.googleapis.com/drive/v3/files/" + urllib.parse.quote(file_id) + "?alt=media", headers=headers, timeout=120)
    return meta.get("name") or "file", body


def _google_upload(acct, folder, name, data, overwrite=True):
    parent = _check_id(folder or "root", _ID_RE) or "root"
    existing = None
    if overwrite:
        q = "'" + parent.replace("'", "\\'") + "' in parents and name = '" + name.replace("'", "\\'") + "' and trashed = false"
        j = _g_json(acct, "GET", "https://www.googleapis.com/drive/v3/files?" + urllib.parse.urlencode({"q": q, "fields": "files(id,name)", "pageSize": 5}))
        files = j.get("files") or []
        if files:
            existing = files[0]["id"]
    boundary = "pdfstudio" + secrets.token_hex(8)
    meta = {"name": name}
    if not existing:
        meta["parents"] = [parent]
    body = (
        ("--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + json.dumps(meta) + "\r\n").encode("utf-8")
        + ("--" + boundary + "\r\nContent-Type: application/octet-stream\r\n\r\n").encode("utf-8")
        + data
        + ("\r\n--" + boundary + "--\r\n").encode("utf-8")
    )
    headers = {"Authorization": "Bearer " + _token_for(acct)["access_token"], "Content-Type": "multipart/related; boundary=" + boundary}
    if existing:
        url = "https://www.googleapis.com/upload/drive/v3/files/" + urllib.parse.quote(existing) + "?uploadType=multipart&fields=id,name"
        _, resp, _ = _request("PATCH", url, headers=headers, data=body, timeout=120)
    else:
        url = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name"
        _, resp, _ = _request("POST", url, headers=headers, data=body, timeout=120)
    j = json.loads(resp.decode("utf-8")) if resp else {}
    return {"ok": True, "name": j.get("name") or name, "path": j.get("name") or name, "size": len(data)}


def _google_mkdir(acct, folder, name):
    parent = _check_id(folder or "root", _ID_RE) or "root"
    j = _g_json(acct, "POST", "https://www.googleapis.com/drive/v3/files?fields=id,name", {"name": name, "mimeType": "application/vnd.google-apps.folder", "parents": [parent]})
    return {"ok": True, "name": j.get("name") or name, "path": j.get("name") or name}


# ---------------------------------------------------------------------------
# Dropbox
# ---------------------------------------------------------------------------

def _dbx_headers(acct, content=False):
    tok = _token_for(acct)
    h = {"Authorization": "Bearer " + tok["access_token"], "Accept": "application/json"}
    h["Content-Type"] = "application/octet-stream" if content else "application/json"
    return h


def _dbx_api(acct, endpoint, obj=None):
    data = json.dumps(obj if obj is not None else {}).encode("utf-8")
    _, body, _ = _request("POST", "https://api.dropboxapi.com/2/" + endpoint, headers=_dbx_headers(acct), data=data)
    return json.loads(body.decode("utf-8")) if body else {}


def _dbx_path(path):
    path = (path or "").strip("/")
    return "/" + path if path else ""


def _dropbox_list(acct, path):
    p = _dbx_path(path)
    items = []
    try:
        j = _dbx_api(acct, "files/list_folder", {"path": p, "limit": 500})
        items = list(j.get("entries", []))
        cursor = j.get("cursor")
        while j.get("has_more") and cursor:
            j = _dbx_api(acct, "files/list_folder/continue", {"cursor": cursor})
            items.extend(j.get("entries", []))
            cursor = j.get("cursor")
    except CloudError as e:
        if "not_found" not in str(e):
            raise
    entries = []
    for it in items:
        tag = it.get(".tag") or ""
        name = it.get("name") or ""
        child = it.get("path_display") or it.get("path_lower") or ((p.rstrip("/") + "/" + name) if p else "/" + name)
        is_dir = tag == "folder"
        entries.append({
            "name": name, "path": child, "isDir": is_dir,
            "size": 0 if is_dir else int(it.get("size") or 0),
            "mtime": _iso_ms(it.get("server_modified")),
            "ext": "" if is_dir else os.path.splitext(name)[1].lower().lstrip("."),
        })
    entries.sort(key=lambda x: (not x["isDir"], x["name"].lower()))
    crumbs = _path_crumbs("Dropbox", p.strip("/"))
    parent = crumbs[-2]["path"] if len(crumbs) > 1 else None
    return {"provider": acct["id"], "path": p, "parent": parent, "crumbs": crumbs, "entries": entries}


def _dropbox_read(acct, path):
    headers = _dbx_headers(acct, content=True)
    headers["Dropbox-API-Arg"] = json.dumps({"path": path})
    _, body, _ = _request("POST", "https://content.dropboxapi.com/2/files/download", headers=headers, data=b"", timeout=120)
    return os.path.basename(path.rstrip("/")) or "file", body


def _dropbox_upload(acct, folder, name, data, overwrite=True):
    folder = (folder or "").strip("/")
    target = "/" + (folder + "/" if folder else "") + name
    arg = {"path": target, "mode": "overwrite" if overwrite else "add", "autorename": not overwrite, "mute": False}
    headers = _dbx_headers(acct, content=True)
    headers["Dropbox-API-Arg"] = json.dumps(arg)
    _, body, _ = _request("POST", "https://content.dropboxapi.com/2/files/upload", headers=headers, data=data, timeout=120)
    j = json.loads(body.decode("utf-8")) if body else {}
    return {"ok": True, "name": j.get("name") or name, "path": j.get("path_display") or target, "size": len(data)}


def _dropbox_mkdir(acct, folder, name):
    folder = (folder or "").strip("/")
    target = "/" + (folder + "/" if folder else "") + name
    j = _dbx_api(acct, "files/create_folder_v2", {"path": target, "autorename": False})
    meta = j.get("metadata") or {}
    return {"ok": True, "name": meta.get("name") or name, "path": meta.get("path_display") or target}


# ---------------------------------------------------------------------------
# OneDrive (Microsoft Graph)
# ---------------------------------------------------------------------------

def _od_headers(acct, content=False, json_body=False):
    tok = _token_for(acct)
    h = {"Authorization": "Bearer " + tok["access_token"], "Accept": "application/json"}
    if content:
        h["Content-Type"] = "application/octet-stream"
    elif json_body:
        h["Content-Type"] = "application/json"
    return h


def _od_get(acct, url):
    _, body, _ = _request("GET", url, headers=_od_headers(acct))
    return json.loads(body.decode("utf-8")) if body else {}


def _od_crumbs(acct, item_id):
    if not item_id or item_id == "root":
        return [{"name": "OneDrive", "path": ""}]
    chain = []
    cur = item_id
    seen = set()
    while cur and cur != "root" and cur not in seen:
        seen.add(cur)
        key = ("od", acct["id"], cur)
        info = _CACHE.get(key)
        if not info:
            j = _od_get(acct, "https://graph.microsoft.com/v1.0/me/drive/items/" + urllib.parse.quote(cur) + "?$select=id,name,parentReference")
            info = {"name": j.get("name") or "Folder", "parent": (j.get("parentReference") or {}).get("id") or ""}
            _cache_set(key, info)
        chain.append({"name": info["name"], "path": cur})
        cur = info["parent"]
    chain.reverse()
    return [{"name": "OneDrive", "path": ""}] + chain


def _onedrive_list(acct, path):
    item = _check_id(path or "root", _OD_ID_RE) or "root"
    url = "https://graph.microsoft.com/v1.0/me/drive/items/" + urllib.parse.quote(item) + "/children?$select=id,name,folder,file,size,lastModifiedDateTime&$top=200"
    entries = []
    while url:
        j = _od_get(acct, url)
        for it in j.get("value", []):
            is_dir = "folder" in it
            name = it.get("name") or "Untitled"
            entries.append({
                "name": name, "path": it["id"], "isDir": is_dir,
                "size": 0 if is_dir else int(it.get("size") or 0),
                "mtime": _iso_ms(it.get("lastModifiedDateTime")),
                "ext": "" if is_dir else os.path.splitext(name)[1].lower().lstrip("."),
            })
        url = j.get("@odata.nextLink") or ""
    entries.sort(key=lambda x: (not x["isDir"], x["name"].lower()))
    crumbs = _od_crumbs(acct, path)
    parent = crumbs[-2]["path"] if len(crumbs) > 1 else None
    return {"provider": acct["id"], "path": path or "", "parent": parent, "crumbs": crumbs, "entries": entries}


def _onedrive_read(acct, item_id):
    item_id = _check_id(item_id, _OD_ID_RE, "file")
    if not item_id:
        raise CloudError("invalid file")
    meta = _od_get(acct, "https://graph.microsoft.com/v1.0/me/drive/items/" + urllib.parse.quote(item_id) + "?$select=name")
    headers = {"Authorization": "Bearer " + _token_for(acct)["access_token"]}
    _, body, _ = _request("GET", "https://graph.microsoft.com/v1.0/me/drive/items/" + urllib.parse.quote(item_id) + "/content", headers=headers, timeout=120)
    return meta.get("name") or "file", body


def _onedrive_upload(acct, folder, name, data, overwrite=True):
    folder = _check_id(folder or "root", _OD_ID_RE) or "root"
    if not overwrite:
        try:
            _od_get(acct, "https://graph.microsoft.com/v1.0/me/drive/items/" + urllib.parse.quote(folder) + ":/" + urllib.parse.quote(name))
            stem, ext = os.path.splitext(name)
            n = 1
            while True:
                cand = f"{stem} ({n}){ext}"
                try:
                    _od_get(acct, "https://graph.microsoft.com/v1.0/me/drive/items/" + urllib.parse.quote(folder) + ":/" + urllib.parse.quote(cand))
                    n += 1
                except CloudError:
                    name = cand
                    break
        except CloudError:
            pass
    base = "https://graph.microsoft.com/v1.0/me/drive/items/" + urllib.parse.quote(folder) + ":/" + urllib.parse.quote(name) + ":"
    if len(data) <= 4 * 1024 * 1024:
        _, body, _ = _request("PUT", base + "/content", headers=_od_headers(acct, content=True), data=data, timeout=120)
        j = json.loads(body.decode("utf-8")) if body else {}
        return {"ok": True, "name": j.get("name") or name, "path": j.get("name") or name, "size": len(data)}
    _, body, _ = _request("POST", base + "/createUploadSession", headers=_od_headers(acct, json_body=True), data=json.dumps({"item": {"@microsoft.graph.conflictBehavior": "replace"}}).encode("utf-8"))
    session = json.loads(body.decode("utf-8"))
    upload_url = session["uploadUrl"]
    chunk = 10 * 320 * 1024
    pos = 0
    j = {}
    while pos < len(data):
        part = data[pos:pos + chunk]
        end = pos + len(part) - 1
        _, body, _ = _request("PUT", upload_url, headers={"Content-Range": f"bytes {pos}-{end}/{len(data)}", "Content-Type": "application/octet-stream"}, data=part, timeout=180)
        j = json.loads(body.decode("utf-8")) if body else {}
        pos = end + 1
    return {"ok": True, "name": j.get("name") or name, "path": j.get("name") or name, "size": len(data)}


def _onedrive_mkdir(acct, folder, name):
    folder = _check_id(folder or "root", _OD_ID_RE) or "root"
    url = "https://graph.microsoft.com/v1.0/me/drive/items/" + urllib.parse.quote(folder) + "/children"
    _, body, _ = _request("POST", url, headers=_od_headers(acct, json_body=True), data=json.dumps({"name": name, "folder": {}, "@microsoft.graph.conflictBehavior": "rename"}).encode("utf-8"))
    j = json.loads(body.decode("utf-8"))
    return {"ok": True, "name": j.get("name") or name, "path": j.get("name") or name}


# ---------------------------------------------------------------------------
# WebDAV (Nextcloud, ownCloud, generic WebDAV servers)
# ---------------------------------------------------------------------------

def _webdav_auth(acct):
    secret = json.loads(_unseal(acct.get("secret", "")) or "{}")
    token = base64.b64encode(((secret.get("username") or "") + ":" + (secret.get("password") or "")).encode("utf-8")).decode("ascii")
    return {"Authorization": "Basic " + token}


def _webdav_base(acct):
    url = (acct.get("url") or "").rstrip("/")
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("https", "http") or not parsed.hostname:
        raise CloudError("invalid WebDAV URL")
    if parsed.username or parsed.password:
        raise CloudError("invalid WebDAV URL")
    if parsed.scheme == "http" and parsed.hostname not in ("localhost", "127.0.0.1", "::1"):
        raise CloudError("WebDAV requires https:// (use an app password)")
    return url


def _webdav_list(acct, path):
    base = _webdav_base(acct)
    rel = _dav_rel(path)
    url = base + "/" + (urllib.parse.quote(rel, safe="/") + "/" if rel else "")
    body = b'<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/></d:prop></d:propfind>'
    headers = _webdav_auth(acct)
    headers.update({"Depth": "1", "Content-Type": "application/xml; charset=utf-8"})
    _, data, _ = _request("PROPFIND", url, headers=headers, data=body, same_host_redirects=True)
    root = ET.fromstring(data)
    ns = {"d": "DAV:"}
    base_path = urllib.parse.urlparse(base).path.rstrip("/")
    entries = []
    for resp in root.findall("d:response", ns):
        href = resp.findtext("d:href", default="", namespaces=ns) or ""
        href_path = urllib.parse.unquote(urllib.parse.urlparse(href).path)
        if href_path != base_path and not href_path.startswith(base_path.rstrip("/") + "/"):
            continue
        rel_href = href_path[len(base_path):].strip("/")
        if not rel_href or rel_href == rel:
            continue
        if rel and not rel_href.startswith(rel + "/"):
            continue
        name = rel_href.split("/")[-1]
        if not name:
            continue
        prop = resp.find("d:propstat/d:prop", ns)
        is_dir = prop is not None and prop.find("d:resourcetype/d:collection", ns) is not None
        size = 0
        mtime = 0
        if prop is not None:
            try:
                size = int(prop.findtext("d:getcontentlength", default="0", namespaces=ns) or 0)
            except ValueError:
                size = 0
            lm = prop.findtext("d:getlastmodified", default="", namespaces=ns)
            if lm:
                try:
                    mtime = int(parsedate_to_datetime(lm).timestamp() * 1000)
                except Exception:
                    mtime = 0
        entries.append({
            "name": name, "path": rel_href, "isDir": is_dir,
            "size": 0 if is_dir else size, "mtime": mtime,
            "ext": "" if is_dir else os.path.splitext(name)[1].lower().lstrip("."),
        })
    entries.sort(key=lambda x: (not x["isDir"], x["name"].lower()))
    crumbs = _path_crumbs(acct.get("name") or "WebDAV", rel)
    parent = crumbs[-2]["path"] if len(crumbs) > 1 else None
    return {"provider": acct["id"], "path": rel, "parent": parent, "crumbs": crumbs, "entries": entries}


def _webdav_read(acct, path):
    rel = _dav_rel(path)
    if not rel:
        raise CloudError("invalid file")
    url = _webdav_base(acct) + "/" + urllib.parse.quote(rel, safe="/")
    _, data, _ = _request("GET", url, headers=_webdav_auth(acct), timeout=120, same_host_redirects=True)
    return rel.split("/")[-1] or "file", data


def _webdav_upload(acct, folder, name, data, overwrite=True):
    folder = _dav_rel(folder)
    target = (folder + "/" if folder else "") + name
    url = _webdav_base(acct) + "/" + urllib.parse.quote(target, safe="/")
    headers = _webdav_auth(acct)
    headers["Content-Type"] = "application/octet-stream"
    _request("PUT", url, headers=headers, data=data, timeout=120, same_host_redirects=True)
    return {"ok": True, "name": name, "path": target, "size": len(data)}


def _webdav_mkdir(acct, folder, name):
    folder = _dav_rel(folder)
    target = (folder + "/" if folder else "") + name
    url = _webdav_base(acct) + "/" + urllib.parse.quote(target, safe="/")
    _request("MKCOL", url, headers=_webdav_auth(acct), same_host_redirects=True)
    return {"ok": True, "name": name, "path": target}


def webdav_connect(url, username, password, name):
    url = (url or "").strip().rstrip("/")
    if not url:
        raise CloudError("Server URL is required")
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("https", "http") or not parsed.hostname:
        raise CloudError("invalid WebDAV URL")
    if parsed.username or parsed.password:
        raise CloudError("Enter the username and password in the fields below, not in the URL")
    if parsed.scheme == "http" and parsed.hostname not in ("localhost", "127.0.0.1", "::1"):
        raise CloudError("WebDAV requires https:// (use an app password)")
    if not username or not password:
        raise CloudError("Username and password are required")
    acct = {
        "id": _new_id(),
        "kind": "webdav",
        "name": (name or "").strip() or parsed.hostname or "WebDAV",
        "account": username,
        "url": url,
        "created": int(time.time() * 1000),
        "secret": _seal(json.dumps({"username": username, "password": password})),
    }
    try:
        _webdav_list(acct, "")
    except CloudError as e:
        raise CloudError("Could not connect: " + str(e))
    cfg = _load()
    cfg["accounts"].append(acct)
    _save(cfg)
    return _public_account(acct)


# ---------------------------------------------------------------------------
# Unified account operations
# ---------------------------------------------------------------------------

def account_list(account_id, path):
    cfg = _load()
    acct = _account_by_id(cfg, account_id)
    kind = acct["kind"]
    if kind == "google":
        return _google_list(acct, path)
    if kind == "dropbox":
        return _dropbox_list(acct, path)
    if kind == "onedrive":
        return _onedrive_list(acct, path)
    if kind == "webdav":
        return _webdav_list(acct, path)
    raise CloudError("unsupported account")


def account_read(account_id, path):
    cfg = _load()
    acct = _account_by_id(cfg, account_id)
    kind = acct["kind"]
    if kind == "google":
        return _google_read(acct, path)
    if kind == "dropbox":
        return _dropbox_read(acct, path)
    if kind == "onedrive":
        return _onedrive_read(acct, path)
    if kind == "webdav":
        return _webdav_read(acct, path)
    raise CloudError("unsupported account")


def account_upload(account_id, folder, name, data, overwrite=True):
    cfg = _load()
    acct = _account_by_id(cfg, account_id)
    name = os.path.basename((name or "").replace("\\", "/")).strip()
    if not name or name in (".", ".."):
        raise CloudError("file name required")
    kind = acct["kind"]
    if kind == "google":
        return _google_upload(acct, folder, name, data, overwrite)
    if kind == "dropbox":
        return _dropbox_upload(acct, folder, name, data, overwrite)
    if kind == "onedrive":
        return _onedrive_upload(acct, folder, name, data, overwrite)
    if kind == "webdav":
        return _webdav_upload(acct, folder, name, data, overwrite)
    raise CloudError("unsupported account")


def account_mkdir(account_id, folder, name):
    cfg = _load()
    acct = _account_by_id(cfg, account_id)
    name = os.path.basename((name or "").replace("\\", "/")).strip()
    if not name or name in (".", ".."):
        raise CloudError("folder name required")
    kind = acct["kind"]
    if kind == "google":
        return _google_mkdir(acct, folder, name)
    if kind == "dropbox":
        return _dropbox_mkdir(acct, folder, name)
    if kind == "onedrive":
        return _onedrive_mkdir(acct, folder, name)
    if kind == "webdav":
        return _webdav_mkdir(acct, folder, name)
    raise CloudError("unsupported account")
