#!/usr/bin/env python3
"""PDF OP local server.

Serves the web app and provides the small backend needed for features that
cannot live in a single browser tab:

  * shared review links (comments, threads, live annotation sync over SSE)
  * e-signature requests (per-signer links, status tracking, audit trail)
  * phone-camera capture sessions (QR pairing, live image upload)
  * web-page proxy for "Create PDF from URL"

Standard library only. Run:  python server.py [--port 8765] [--lan]
"""

import argparse
import base64
import hashlib
import html as html_mod
import ipaddress
import json
import mimetypes
import os
import queue
import re
import secrets
import shlex
import shutil
import socket
import socketserver
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import cloud_accounts
import default_app
import updater

FROZEN = getattr(sys, "frozen", False)


def _user_data_dir():
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
        return os.path.join(base, "PDFStudio", "data")
    base = os.environ.get("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share")
    return os.path.join(base, "PDFStudio", "data")


if FROZEN:
    ROOT = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(sys.executable)))
    _exe_dir = os.path.dirname(os.path.abspath(sys.executable))
    if os.path.exists(os.path.join(_exe_dir, "installed.flag")):
        DATA = _user_data_dir()
    else:
        DATA = os.path.join(_exe_dir, "PDFStudio-data")
    try:
        os.makedirs(DATA, exist_ok=True)
        _probe = os.path.join(DATA, ".write-test")
        with open(_probe, "w", encoding="utf-8") as _f:
            _f.write("ok")
        os.remove(_probe)
    except Exception:
        DATA = _user_data_dir()
else:
    ROOT = os.path.abspath(os.environ.get("PDFSTUDIO_ROOT") or os.path.dirname(os.path.abspath(__file__)))
    DATA = os.path.abspath(os.environ.get("PDFSTUDIO_DATA_DIR") or os.path.join(ROOT, "data"))
for sub in ("reviews", "signatures", "captures"):
    os.makedirs(os.path.join(DATA, sub), exist_ok=True)
cloud_accounts.init(DATA)

LOCK = threading.RLock()
SUBS = {}  # channel -> list[queue.Queue]
MAX_BODY = 200 * 1024 * 1024


def now_ms():
    return int(time.time() * 1000)


_PENDING_OPEN = {"path": None}
_PENDING_LOCK = threading.Lock()


def set_pending_open(path):
    with _PENDING_LOCK:
        _PENDING_OPEN["path"] = path


def take_pending_open():
    with _PENDING_LOCK:
        path = _PENDING_OPEN["path"]
        _PENDING_OPEN["path"] = None
        return path


_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
_EXT_RE = re.compile(r"^[A-Za-z0-9.]{1,16}$")
_STORE_KINDS = ("reviews", "signatures", "captures")


def new_id(n=10):
    return secrets.token_urlsafe(n).replace("-", "x").replace("_", "y")


def public_signature(rec):
    """Copy a signature record without per-signer secrets."""
    out = dict(rec)
    out["signers"] = [
        {k: v for k, v in s.items() if k != "token"}
        for s in rec.get("signers", []) if isinstance(s, dict)
    ]
    return out


def channel(kind, sid):
    return f"{kind}:{sid}"


_STATIC_CSP = (
    "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; "
    "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
    "font-src 'self' data:; connect-src 'self' blob: data:; "
    "worker-src 'self' blob:; frame-src 'self' blob: data:; "
    "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
)


def subscribe(ch):
    q = queue.Queue(maxsize=200)
    with LOCK:
        SUBS.setdefault(ch, []).append(q)
    return q


def unsubscribe(ch, q):
    with LOCK:
        lst = SUBS.get(ch)
        if lst and q in lst:
            lst.remove(q)
        if lst is not None and not lst:
            SUBS.pop(ch, None)


def broadcast(ch, event, payload):
    msg = {"event": event, "data": payload, "ts": now_ms()}
    with LOCK:
        targets = list(SUBS.get(ch, []))
    for q in targets:
        try:
            q.put_nowait(msg)
        except queue.Full:
            pass


def _check_component(value, pattern, what):
    if not isinstance(value, str) or not pattern.fullmatch(value):
        raise ValueError(f"invalid {what}")
    return value


def store_path(kind, sid, ext="json"):
    if kind not in _STORE_KINDS:
        raise ValueError("invalid storage kind")
    sid = _check_component(sid, _ID_RE, "id")
    ext = _check_component(ext, _EXT_RE, "extension")
    base = os.path.realpath(os.path.join(DATA, kind))
    full = os.path.realpath(os.path.join(base, f"{sid}.{ext}"))
    try:
        inside = os.path.commonpath([os.path.normcase(base), os.path.normcase(full)]) == os.path.normcase(base)
    except ValueError:
        inside = False
    if not inside:
        raise ValueError("invalid id")
    return full


def read_json(kind, sid):
    try:
        p = store_path(kind, sid)
    except ValueError:
        return None
    if not os.path.exists(p):
        return None
    with LOCK:
        try:
            with open(p, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return None


def write_json(kind, sid, obj):
    p = store_path(kind, sid)
    tmp = p + ".tmp"
    with LOCK:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False)
        os.replace(tmp, p)


def write_bytes(kind, sid, ext, data):
    p = store_path(kind, sid, ext)
    tmp = p + ".tmp"
    with LOCK:
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, p)
    return p


def read_bytes(kind, sid, ext):
    try:
        p = store_path(kind, sid, ext)
    except ValueError:
        return None
    if not os.path.exists(p):
        return None
    with open(p, "rb") as f:
        return f.read()


def decode_b64(s):
    if not s:
        return b""
    if "," in s and s.strip().startswith("data:"):
        s = s.split(",", 1)[1]
    return base64.b64decode(s)


def lan_ips():
    ips = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ips.append(s.getsockname()[0])
        s.close()
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip not in ips and not ip.startswith("127."):
                ips.append(ip)
    except Exception:
        pass
    return ips


# ---------------------------------------------------------------------------
# Web page proxy (for Create PDF from URL)
# ---------------------------------------------------------------------------

class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Re-check every redirect target so a public URL cannot bounce to localhost."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _validate_public_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _validate_public_url(url):
    try:
        parsed = urllib.parse.urlsplit(url)
        port = parsed.port
    except ValueError as e:
        raise ValueError("invalid URL") from e
    if parsed.scheme.lower() not in ("http", "https") or not parsed.hostname:
        raise ValueError("only public http(s) URLs are allowed")
    if parsed.username or parsed.password:
        raise ValueError("credentials in URLs are not allowed")
    port = port or (443 if parsed.scheme.lower() == "https" else 80)
    host = parsed.hostname
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as e:
        raise ValueError("could not resolve host") from e
    if not infos:
        raise ValueError("could not resolve host")
    for info in infos:
        raw = info[4][0].split("%", 1)[0]
        try:
            ip = ipaddress.ip_address(raw)
        except ValueError as e:
            raise ValueError("invalid resolved address") from e
        if not ip.is_global:
            raise ValueError("URLs on local or private networks are not allowed")
    return parsed


_SAFE_OPENER = urllib.request.build_opener(_SafeRedirectHandler())


def _fetch(url, timeout=12, limit=6 * 1024 * 1024, ua=None, accept=None):
    _validate_public_url(url)
    req = urllib.request.Request(url, headers={
        "User-Agent": ua or "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
        "Accept": accept or "*/*",
    })
    with _SAFE_OPENER.open(req, timeout=timeout) as r:
        # Redirects have already been checked by _SafeRedirectHandler.
        data = r.read(limit + 1)
        if len(data) > limit:
            data = data[:limit]
        ctype = r.headers.get("Content-Type", "")
        return data, ctype


def _data_url(data, ctype):
    if not ctype:
        ctype = "application/octet-stream"
    return f"data:{ctype};base64,{base64.b64encode(data).decode()}"


# -- app updates (GitHub Releases) ------------------------------------------
def update_platform():
    if os.name == "nt":
        return "windows"
    if os.environ.get("ANDROID_ROOT") or os.environ.get("ANDROID_DATA"):
        return "android"
    return "linux"


def update_app_dir():
    if FROZEN:
        return os.path.dirname(os.path.abspath(sys.executable))
    return ROOT


def update_installed():
    return bool(FROZEN and os.path.isfile(os.path.join(update_app_dir(), "installed.flag")))


def update_check():
    platform = update_platform()
    local = updater.load_build_info(ROOT)
    data, _ = _fetch(updater.release_url(), timeout=15, limit=1024 * 1024,
                     ua="PDF-OP-Updater/1.0", accept="application/vnd.github+json")
    try:
        raw = json.loads(data.decode("utf-8"))
    except Exception as e:
        raise ValueError(f"invalid GitHub release response: {e}") from e
    result = updater.evaluate_release(raw, local, platform)
    result["installed"] = update_installed()
    return result


def _download_update(url, dest, expected_sha256, max_size=700 * 1024 * 1024):
    _validate_public_url(url)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + ".part"
    h = hashlib.sha256()
    total = 0
    req = urllib.request.Request(url, headers={
        "User-Agent": "PDF-OP-Updater/1.0",
        "Accept": "application/octet-stream",
    })
    try:
        with _SAFE_OPENER.open(req, timeout=60) as r:
            try:
                length = int(r.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length > max_size:
                raise ValueError("update package is too large")
            with open(tmp, "wb") as f:
                while True:
                    chunk = r.read(1024 * 1024)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > max_size:
                        raise ValueError("update package is too large")
                    h.update(chunk)
                    f.write(chunk)
        if h.hexdigest().lower() != expected_sha256.lower():
            raise ValueError("update package failed SHA-256 verification")
        os.replace(tmp, dest)
        return dest
    finally:
        try:
            if os.path.exists(tmp):
                os.remove(tmp)
        except OSError:
            pass


def _exit_soon(delay=1.5):
    def run():
        time.sleep(delay)
        os._exit(0)
    threading.Thread(target=run, daemon=True).start()


def _spawn_detached(argv):
    kwargs = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if os.name == "nt":
        kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "DETACHED_PROCESS", 0)
    else:
        kwargs["start_new_session"] = True
    return subprocess.Popen(argv, **kwargs)


def update_install():
    if not FROZEN:
        raise ValueError("updates can only be installed from a packaged PDF OP build")
    result = update_check()
    if not result.get("available"):
        raise ValueError("PDF OP is already up to date")
    manifest = result["latest"]
    platform = result["platform"]
    installed = result["installed"]
    app_dir = update_app_dir()
    exe = os.path.abspath(sys.executable)

    if platform == "windows":
        if installed:
            asset = {
                "url": manifest["downloadUrl"], "sha256": manifest["sha256"],
                "fileName": manifest["fileName"],
            }
        elif manifest.get("altDownloadUrl"):
            asset = {
                "url": manifest["altDownloadUrl"], "sha256": manifest["altSha256"],
                "fileName": manifest["altFileName"],
            }
        else:
            asset = {"url": manifest["downloadUrl"], "sha256": manifest["sha256"], "fileName": manifest["fileName"]}
    else:
        if installed:
            if not manifest.get("altDownloadUrl"):
                raise ValueError(f"This installation is managed by the system package manager. Download the update from {manifest['downloadUrl']}")
            if not shutil.which("pkexec"):
                raise ValueError(f"This installation is managed by the system package manager. Download the update from {manifest['downloadUrl']}")
            asset = {
                "url": manifest["altDownloadUrl"], "sha256": manifest["altSha256"],
                "fileName": manifest["altFileName"],
            }
        else:
            if not os.access(app_dir, os.W_OK):
                raise ValueError(f"This PDF OP folder is read-only. Download the update from {manifest['downloadUrl']}")
            asset = {"url": manifest["downloadUrl"], "sha256": manifest["sha256"], "fileName": manifest["fileName"]}

    updates_dir = os.path.join(DATA, "updates")
    os.makedirs(updates_dir, exist_ok=True)
    dest = os.path.join(updates_dir, asset["fileName"])
    _download_update(asset["url"], dest, asset["sha256"])

    if platform == "windows":
        script = os.path.join(updates_dir, "apply-update.cmd")
        if installed:
            lines = [
                "@echo off",
                "ping -n 4 127.0.0.1 >nul",
                f'start "" /wait "{dest}" /S',
                f'start "" "{exe}"',
            ]
        else:
            lines = [
                "@echo off",
                "ping -n 4 127.0.0.1 >nul",
                f'move /Y "{dest}" "{exe}" >nul',
                f'start "" "{exe}"',
            ]
        with open(script, "w", encoding="utf-8", newline="\r\n") as f:
            f.write("\r\n".join(lines) + "\r\n")
        _spawn_detached(["cmd", "/c", script])
    else:
        if installed:
            cmd = (
                "sleep 3; "
                f"pkexec dpkg -i {shlex.quote(dest)} || true; "
                "nohup /opt/pdfstudio/PDFStudio >/dev/null 2>&1 &"
            )
            _spawn_detached(["/bin/sh", "-c", cmd])
        else:
            stage = tempfile.mkdtemp(prefix="stage-", dir=updates_dir)
            try:
                with tarfile.open(dest, "r:gz") as tf:
                    base = os.path.realpath(stage)
                    for member in tf.getmembers():
                        target = os.path.realpath(os.path.join(base, member.name))
                        if os.path.commonpath([base, target]) != base:
                            raise ValueError("update archive contains unsafe paths")
                    tf.extractall(stage)
            except Exception:
                shutil.rmtree(stage, ignore_errors=True)
                raise
            if not os.path.isfile(os.path.join(stage, "PDFStudio", "PDFStudio")):
                shutil.rmtree(stage, ignore_errors=True)
                raise ValueError("update archive is missing the PDF OP application")
            script = (
                "sleep 3; "
                f"APP_DIR={shlex.quote(app_dir)}; STAGE={shlex.quote(stage)}; "
                f"PKG={shlex.quote(dest)}; "
                'NEW="$APP_DIR/.pdf-op-update-new"; '
                'rm -rf "$NEW"; '
                'if ! cp -a "$STAGE/PDFStudio" "$NEW"; then '
                'rm -rf "$NEW" "$STAGE" "$PKG"; '
                'nohup "$APP_DIR/PDFStudio" >/dev/null 2>&1 & exit 1; fi; '
                'find "$APP_DIR" -mindepth 1 -maxdepth 1 '
                '! -name PDFStudio-data ! -name .pdf-op-update-new '
                '-exec rm -rf -- {} +; '
                'find "$NEW" -mindepth 1 -maxdepth 1 -exec mv -f -- {} "$APP_DIR/" \\; ; '
                'rm -rf "$NEW" "$STAGE" "$PKG"; '
                'nohup "$APP_DIR/PDFStudio" >/dev/null 2>&1 &'
            )
            _spawn_detached(["/bin/sh", "-c", script])

    _exit_soon()
    return {
        "ok": True,
        "message": "Update downloaded and verified. PDF OP will restart to finish installing.",
        "version": manifest["version"],
        "build": manifest["build"],
    }


def proxy_page(url):
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    data, ctype = _fetch(url, timeout=15)
    charset = "utf-8"
    m = re.search(r"charset=([\w-]+)", ctype, re.I)
    if m:
        charset = m.group(1)
    html = data.decode(charset, errors="replace")
    base = url

    # strip active content (defense in depth; the browser also sanitizes with an allowlist)
    html = re.sub(r"<script\b[^>]*>.*?</script\s*>", "", html, flags=re.I | re.S)
    html = re.sub(r"<script\b[^>]*/>", "", html, flags=re.I)
    html = re.sub(r"<iframe\b[^>]*>.*?</iframe\s*>", "", html, flags=re.I | re.S)
    html = re.sub(r"<noscript\b[^>]*>.*?</noscript\s*>", "", html, flags=re.I | re.S)
    html = re.sub(r"<(svg|math|object|embed|applet|template|form)\b[^>]*>.*?</\1\s*>", "", html, flags=re.I | re.S)
    html = re.sub(r"<(svg|math|object|embed|applet|template|form)\b[^>]*/?>", "", html, flags=re.I)
    html = re.sub(r"[\s/]on[a-z0-9_-]+\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s>]+)", "", html, flags=re.I)

    # inline stylesheets
    def inline_css(m):
        href = m.group(1)
        try:
            absu = urllib.parse.urljoin(base, href)
            css, _ = _fetch(absu, timeout=8, limit=2 * 1024 * 1024)
            css_text = css.decode("utf-8", errors="replace")
            css_text = re.sub(r"url\((['\"]?)([^)'\"]+)\1\)", lambda mm: "url(" + urllib.parse.urljoin(absu, mm.group(2)) + ")", css_text)
            css_text = re.sub(r"</style", r"<\\/style", css_text, flags=re.I)
            return "<style>" + css_text + "</style>"
        except Exception:
            return ""

    html = re.sub(r"<link\b[^>]*rel=[\"']?stylesheet[\"']?[^>]*href=[\"']([^\"']+)[\"'][^>]*>", inline_css, html, flags=re.I)
    html = re.sub(r"<link\b[^>]*href=[\"']([^\"']+)[\"'][^>]*rel=[\"']?stylesheet[\"']?[^>]*>", inline_css, html, flags=re.I)

    # inline images (bounded)
    count = [0]

    def inline_img(m):
        if count[0] >= 40:
            return m.group(0)
        src = m.group(1)
        if src.startswith("data:"):
            return m.group(0)
        try:
            absu = urllib.parse.urljoin(base, src)
            img, ict = _fetch(absu, timeout=8, limit=2 * 1024 * 1024)
            if not ict.lower().startswith("image/"):
                return m.group(0)
            count[0] += 1
            return m.group(0).replace(src, _data_url(img, ict))
        except Exception:
            return m.group(0)

    html = re.sub(r"<img\b[^>]*src=[\"']([^\"']+)[\"'][^>]*>", inline_img, html, flags=re.I)
    # add base styling so pages render readably
    inject = ("<style>html,body{margin:0;padding:0;background:#fff;}"
              "body{font-family:Segoe UI,Arial,sans-serif;}</style>")
    if re.search(r"<head[^>]*>", html, re.I):
        html = re.sub(r"(<head[^>]*>)", r"\1" + inject, html, count=1, flags=re.I)
    else:
        html = inject + html
    return {"html": html, "url": url, "title": _extract_title(html)}


def _extract_title(html):
    m = re.search(r"<title[^>]*>(.*?)</title>", html, re.I | re.S)
    return re.sub(r"\s+", " ", m.group(1)).strip() if m else ""


# ---------------------------------------------------------------------------
# Cloud drives (synced local folders: OneDrive, Google Drive, Dropbox, ...)
# ---------------------------------------------------------------------------

CLOUD_CONFIG = os.path.join(DATA, "cloud.json")
CLOUD_KNOWN = [
    {"id": "onedrive", "name": "OneDrive", "install": "https://www.microsoft.com/microsoft-365/onedrive/download"},
    {"id": "google-drive", "name": "Google Drive", "install": "https://www.google.com/drive/download/"},
    {"id": "dropbox", "name": "Dropbox", "install": "https://www.dropbox.com/install"},
    {"id": "icloud", "name": "iCloud Drive", "install": "https://support.apple.com/downloads/icloud-for-windows"},
    {"id": "box", "name": "Box", "install": "https://www.box.com/resources/downloads"},
    {"id": "nextcloud", "name": "Nextcloud", "install": "https://nextcloud.com/install/"},
]


def _is_dir(path):
    try:
        return bool(path) and os.path.isdir(path)
    except Exception:
        return False


def _reg_str(subkey, name):
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, subkey) as key:
            value, _ = winreg.QueryValueEx(key, name)
            return value if isinstance(value, str) else None
    except Exception:
        return None


def _cloud_custom():
    try:
        with open(CLOUD_CONFIG, "r", encoding="utf-8") as f:
            data = json.load(f)
        return [c for c in data if isinstance(c, dict) and c.get("path")] if isinstance(data, list) else []
    except Exception:
        return []


def _cloud_save_custom(items):
    tmp = CLOUD_CONFIG + ".tmp"
    with LOCK:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(items, f, ensure_ascii=False, indent=1)
        os.replace(tmp, CLOUD_CONFIG)


def _detect_cloud_roots():
    home = os.path.expanduser("~")
    roots = {}

    cands = []
    for env in ("OneDrive", "OneDriveConsumer", "OneDriveCommercial"):
        if os.environ.get(env):
            cands.append(os.environ[env])
    for sub in (r"Software\Microsoft\OneDrive\Accounts\Personal", r"Software\Microsoft\OneDrive\Accounts\Business1"):
        v = _reg_str(sub, "UserFolder")
        if v:
            cands.append(v)
    cands.append(os.path.join(home, "OneDrive"))
    roots["onedrive"] = next((p for p in cands if _is_dir(p)), None)

    cands = [
        os.path.join(home, "Google Drive"),
        os.path.join(home, "My Drive"),
        os.path.join(home, "Google Drive", "My Drive"),
    ]
    for letter in "DEFGHIJKLMNOPQRSTUVWXYZ":
        cands.append(letter + ":\\My Drive")
    roots["google-drive"] = next((p for p in cands if _is_dir(p)), None)

    cands = [os.path.join(home, "Dropbox")]
    try:
        info = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Dropbox", "info.json")
        with open(info, "r", encoding="utf-8") as f:
            info_data = json.load(f)
        for key in ("personal", "business"):
            p = (info_data.get(key) or {}).get("path")
            if p:
                cands.append(p)
    except Exception:
        pass
    roots["dropbox"] = next((p for p in cands if _is_dir(p)), None)

    roots["icloud"] = next((p for p in [os.path.join(home, "iCloudDrive")] if _is_dir(p)), None)
    roots["box"] = next((p for p in [os.path.join(home, "Box"), os.path.join(home, "Box Sync")] if _is_dir(p)), None)
    roots["nextcloud"] = next((p for p in [os.path.join(home, "Nextcloud")] if _is_dir(p)), None)
    return roots


def cloud_providers():
    roots = _detect_cloud_roots()
    out = []
    for item in CLOUD_KNOWN:
        path = roots.get(item["id"])
        out.append({
            "id": item["id"], "name": item["name"], "available": bool(path),
            "path": path or "", "custom": False, "installUrl": item.get("install", ""),
            "type": "folder", "kind": item["id"],
        })
    for c in _cloud_custom():
        path = c.get("path") or ""
        out.append({
            "id": c.get("id") or ("custom-" + new_id(4)),
            "name": c.get("name") or os.path.basename(path.rstrip("\\/")) or "Folder",
            "available": _is_dir(path), "path": path, "custom": True, "installUrl": "",
            "type": "folder", "kind": "folder",
        })
    for a in cloud_accounts.accounts_info()["accounts"]:
        out.append({
            "id": a["id"], "name": a["name"], "available": True,
            "path": a.get("account") or "", "custom": False, "installUrl": "",
            "type": "account", "kind": a["kind"], "account": a.get("account") or "",
        })
    return out


def cloud_resolve(provider_id, rel):
    prov = next((p for p in cloud_providers() if p["id"] == provider_id), None)
    if not prov:
        raise ValueError("cloud drive not found")
    if not prov["available"]:
        raise ValueError(prov["name"] + " folder was not found on this computer")
    root = os.path.abspath(prov["path"])
    rel = (rel or "").replace("\\", "/").strip("/")
    parts = [p for p in rel.split("/") if p and p not in (".", "..")]
    full = os.path.abspath(os.path.join(root, *parts)) if parts else root
    nroot = os.path.normcase(root)
    nfull = os.path.normcase(full)
    if nfull != nroot and not nfull.startswith(nroot + os.sep):
        raise ValueError("invalid path")
    return prov, root, full, "/".join(parts)


def cloud_list(provider_id, rel):
    prov, root, full, relpath = cloud_resolve(provider_id, rel)
    if not os.path.isdir(full):
        raise ValueError("folder not found")
    entries = []
    try:
        with os.scandir(full) as it:
            for e in it:
                name = e.name
                if name.startswith(".") or name.lower() in ("desktop.ini", "thumbs.db"):
                    continue
                try:
                    is_dir = e.is_dir()
                except OSError:
                    is_dir = False
                if not is_dir:
                    try:
                        if not e.is_file():
                            continue
                    except OSError:
                        continue
                st = None
                try:
                    st = e.stat()
                except OSError:
                    pass
                entries.append({
                    "name": name,
                    "path": (relpath + "/" + name) if relpath else name,
                    "isDir": is_dir,
                    "size": 0 if is_dir or not st else st.st_size,
                    "mtime": 0 if not st else int(st.st_mtime * 1000),
                    "ext": "" if is_dir else os.path.splitext(name)[1].lower().lstrip("."),
                })
    except PermissionError:
        raise ValueError("permission denied")
    entries.sort(key=lambda x: (not x["isDir"], x["name"].lower()))
    parent = "/".join(relpath.split("/")[:-1]) if relpath else None
    return {"provider": provider_id, "path": relpath, "parent": parent, "entries": entries}


def cloud_read(provider_id, rel):
    prov, root, full, relpath = cloud_resolve(provider_id, rel)
    if not os.path.isfile(full):
        raise ValueError("file not found")
    with open(full, "rb") as f:
        return os.path.basename(full), f.read()


def cloud_upload(provider_id, folder, name, data, overwrite=True):
    prov, root, full_dir, relpath = cloud_resolve(provider_id, folder)
    name = os.path.basename((name or "").replace("\\", "/")).strip()
    if not name or name in (".", ".."):
        raise ValueError("file name required")
    os.makedirs(full_dir, exist_ok=True)
    target = os.path.join(full_dir, name)
    if not overwrite and os.path.exists(target):
        stem, ext = os.path.splitext(name)
        n = 1
        while os.path.exists(target):
            target = os.path.join(full_dir, f"{stem} ({n}){ext}")
            n += 1
        name = os.path.basename(target)
    tmp = os.path.join(full_dir, ".pdfstudio-" + new_id(4) + ".tmp")
    try:
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, target)
    finally:
        try:
            if os.path.exists(tmp):
                os.remove(tmp)
        except Exception:
            pass
    return {"ok": True, "name": name, "path": (relpath + "/" + name) if relpath else name, "size": len(data)}


def cloud_mkdir(provider_id, folder, name):
    prov, root, full_dir, relpath = cloud_resolve(provider_id, folder)
    name = os.path.basename((name or "").replace("\\", "/")).strip()
    if not name or name in (".", ".."):
        raise ValueError("folder name required")
    target = os.path.join(full_dir, name)
    os.makedirs(target, exist_ok=True)
    return {"ok": True, "name": name, "path": (relpath + "/" + name) if relpath else name}


def cloud_add_folder(name, path):
    path = (path or "").strip().strip('"')
    if not path or not _is_dir(path):
        raise ValueError("folder not found")
    path = os.path.abspath(path)
    items = _cloud_custom()
    for c in items:
        if os.path.normcase(os.path.abspath(c.get("path", ""))) == os.path.normcase(path):
            return {"ok": True, "id": c.get("id")}
    item = {"id": "custom-" + new_id(4), "name": (name or "").strip() or os.path.basename(path.rstrip("\\/")) or "Folder", "path": path}
    items.append(item)
    _cloud_save_custom(items)
    return {"ok": True, "id": item["id"]}


def cloud_remove_folder(provider_id):
    items = _cloud_custom()
    keep = [c for c in items if c.get("id") != provider_id]
    if len(keep) == len(items):
        raise ValueError("folder not found")
    _cloud_save_custom(keep)
    return {"ok": True}


def _pypdf():
    try:
        from pypdf import PdfReader, PdfWriter
        from pypdf.constants import UserAccessPermissions
        return PdfReader, PdfWriter, UserAccessPermissions
    except Exception:
        raise ValueError("password protection requires the pypdf package")


def pdf_protect(data, opts):
    PdfReader, PdfWriter, U = _pypdf()
    import io
    user = str(opts.get("userPassword") or "")
    owner = str(opts.get("ownerPassword") or "") or user
    if not user:
        raise ValueError("user password is required")
    if len(user) > 128 or len(owner) > 128:
        raise ValueError("password is too long")
    algo = str(opts.get("algorithm") or "AES-256")
    if algo not in ("AES-256", "AES-256-R5", "AES-128", "RC4-128", "RC4-40"):
        algo = "AES-256"
    perms = opts.get("permissions") or {}
    flags = 0
    if perms.get("print", True):
        flags |= int(U.PRINT) | int(U.PRINT_TO_REPRESENTATION)
    if perms.get("copy", True):
        flags |= int(U.EXTRACT) | int(U.EXTRACT_TEXT_AND_GRAPHICS)
    if perms.get("modify", True):
        flags |= int(U.MODIFY) | int(U.ASSEMBLE_DOC)
    if perms.get("annotate", True):
        flags |= int(U.ADD_OR_MODIFY) | int(U.FILL_FORM_FIELDS)
    reader = PdfReader(io.BytesIO(data))
    if reader.is_encrypted:
        raise ValueError("this PDF is already encrypted — remove its password first")
    writer = PdfWriter(clone_from=reader)
    writer.encrypt(user_password=user, owner_password=owner, permissions_flag=U(flags), algorithm=algo)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def pdf_unprotect(data, password):
    PdfReader, PdfWriter, U = _pypdf()
    import io
    reader = PdfReader(io.BytesIO(data))
    if not reader.is_encrypted:
        return data
    ok = reader.decrypt(str(password or ""))
    if not ok:
        raise ValueError("incorrect password")
    writer = PdfWriter(clone_from=reader)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


_DIRECT_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _http_get_json(req, timeout=20):
    try:
        with _DIRECT_OPENER.open(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except Exception:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))


def _translate_chunk_google(text, src, to):
    params = urllib.parse.urlencode({"client": "gtx", "sl": src or "auto", "tl": to, "dt": "t", "q": text})
    req = urllib.request.Request("https://translate.googleapis.com/translate_a/single?" + params, headers={"User-Agent": "Mozilla/5.0"})
    data = _http_get_json(req)
    out = "".join(seg[0] for seg in (data[0] or []) if seg and seg[0])
    detected = data[2] if len(data) > 2 and isinstance(data[2], str) else ""
    return out, detected


def _translate_chunk_mymemory(text, src, to):
    pair = (src if src and src != "auto" else "en") + "|" + to
    params = urllib.parse.urlencode({"q": text, "langpair": pair})
    req = urllib.request.Request("https://api.mymemory.translated.net/get?" + params, headers={"User-Agent": "Mozilla/5.0"})
    data = _http_get_json(req)
    out = ((data.get("responseData") or {}).get("translatedText") or "").strip()
    if not out or "MYMEMORY WARNING" in out.upper():
        raise ValueError("translation service unavailable")
    return out, ""


def translate_text(text, src, to):
    text = (text or "").strip()
    if not text:
        raise ValueError("text is required")
    if len(text) > 20000:
        text = text[:20000]
    to = (to or "en").strip()
    if not re.match(r"^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$", to):
        raise ValueError("invalid target language")
    src = (src or "auto").strip()
    if src != "auto" and not re.match(r"^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$", src):
        raise ValueError("invalid source language")
    chunks = []
    cur = ""
    for line in text.split("\n"):
        while len(line) > 4000:
            if cur:
                chunks.append(cur)
                cur = ""
            chunks.append(line[:4000])
            line = line[4000:]
        if len(cur) + len(line) + 1 > 4000:
            chunks.append(cur)
            cur = line
        else:
            cur = (cur + "\n" + line) if cur else line
    if cur:
        chunks.append(cur)
    parts = []
    detected = ""
    provider = "google"
    for chunk in chunks:
        if not chunk.strip():
            parts.append(chunk)
            continue
        try:
            out, det = _translate_chunk_google(chunk, src, to)
            if det and not detected:
                detected = det
        except Exception:
            provider = "mymemory"
            sub = []
            for i in range(0, len(chunk), 450):
                piece = chunk[i:i + 450]
                if not piece.strip():
                    sub.append(piece)
                    continue
                out2, _ = _translate_chunk_mymemory(piece, src, to)
                sub.append(out2)
            out = "".join(sub)
        parts.append(out)
    return {"text": "\n".join(parts) if len(chunks) > 1 else parts[0], "detected": detected, "provider": provider, "to": to}


def _open_system_browser(url):
    try:
        import webbrowser
        webbrowser.open(url)
    except Exception:
        pass


def cloud_pick_folder():
    if os.name != "nt":
        commands = [
            ["zenity", "--file-selection", "--directory", "--title=Select a cloud drive folder"],
            ["kdialog", "--getexistingdirectory", os.path.expanduser("~")],
        ]
        for cmd in commands:
            try:
                r = subprocess.run(cmd, capture_output=True, timeout=600)
                path = r.stdout.decode("utf-8", errors="replace").strip()
                if path:
                    return path
            except Exception:
                pass
        return None
    script = (
        "Add-Type -AssemblyName System.Windows.Forms;"
        "$d = New-Object System.Windows.Forms.FolderBrowserDialog;"
        "$d.Description = 'Select a cloud drive folder';"
        "$d.ShowNewFolderButton = $false;"
        "if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }"
    )
    enc = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    try:
        r = subprocess.run(
            ["powershell", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-EncodedCommand", enc],
            capture_output=True, timeout=600, creationflags=0x08000000,
        )
        path = r.stdout.decode("utf-8", errors="replace").strip()
        return path or None
    except Exception:
        return None


# ---------------------------------------------------------------------------
# HTTP handler
# ---------------------------------------------------------------------------

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "PDFStudio/1.0"

    def log_message(self, fmt, *args):
        if os.environ.get("PDFE_QUIET") or FROZEN:
            return
        try:
            sys.stderr.write("[%s] %s\n" % (time.strftime("%H:%M:%S"), fmt % args))
        except Exception:
            pass

    # -- helpers ------------------------------------------------------------
    def send_json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(body)

    def send_error_json(self, status, message):
        self.send_json({"error": message}, status)

    def send_bytes(self, data, ctype, status=200, download_name=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if download_name:
            safe = download_name.encode("ascii", "replace").decode("ascii").replace('"', "")
            self.send_header("Content-Disposition", f'attachment; filename="{safe}"; filename*=UTF-8\'\'{urllib.parse.quote(download_name)}')
        self.end_headers()
        self.wfile.write(data)

    def read_body(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length > MAX_BODY:
            raise ValueError("payload too large")
        raw = self.rfile.read(length) if length else b""
        if not raw:
            return {}
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            raise ValueError("invalid JSON body")

    def client_ip(self):
        # Audit IPs come from the socket, never from a spoofable header.
        return self.client_address[0]

    def is_loopback(self):
        return self.client_address[0] in ("127.0.0.1", "::1", "::ffff:127.0.0.1")

    def _host_name(self):
        host = (self.headers.get("Host") or "").strip().lower()
        if host.startswith("["):
            return host[1:].split("]", 1)[0]
        return host.split(":", 1)[0]

    def host_allowed(self):
        """Allow loopback, IP literals and this machine's own hostname.

        Rejecting arbitrary hostnames blocks DNS-rebinding requests that resolve
        an attacker domain to 127.0.0.1.
        """
        name = self._host_name()
        if not name:
            return False
        if name in ("localhost", "127.0.0.1", "::1"):
            return True
        try:
            ipaddress.ip_address(name)
            return True
        except ValueError:
            pass
        local = {socket.gethostname().lower()}
        try:
            local.add(socket.getfqdn().lower())
        except Exception:
            pass
        return name in local

    def is_local_host(self):
        return self._host_name() in ("localhost", "127.0.0.1", "::1")

    def origin_ok(self):
        origin = (self.headers.get("Origin") or "").strip().lower()
        if not origin:
            return True
        host = (self.headers.get("Host") or "").strip().lower()
        return bool(host) and origin == f"http://{host}"

    def api_request_allowed(self, method):
        if not self.host_allowed():
            self.close_connection = True
            self.send_error_json(403, "invalid Host header")
            return False
        if method in ("POST", "PUT", "PATCH", "DELETE"):
            if not self.origin_ok():
                self.close_connection = True
                self.send_error_json(403, "cross-origin request refused")
                return False
            if method != "DELETE":
                ctype = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
                if ctype != "application/json":
                    self.close_connection = True
                    self.send_error_json(415, "Content-Type must be application/json")
                    return False
        return True

    def bound_lan_ips(self):
        host = self.server.server_address[0]
        if host in ("127.0.0.1", "localhost", "::1"):
            return []
        return lan_ips()

    def cloud_request_ok(self):
        if not self.is_loopback() or not self.is_local_host():
            self.send_error_json(403, "cloud drives are only available on this computer")
            return False
        return True

    def cloud_post_ok(self):
        if not self.cloud_request_ok():
            return False
        if not self.origin_ok():
            self.send_error_json(403, "cross-origin request refused")
            return False
        ctype = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
        if ctype != "application/json":
            self.send_error_json(415, "Content-Type must be application/json")
            return False
        return True

    def oauth_callback(self, parsed):
        if not self.is_loopback() or not self.is_local_host():
            return self.send_error_json(403, "sign-in callbacks are only accepted on this computer")
        qs = urllib.parse.parse_qs(parsed.query)
        ok, message = cloud_accounts.oauth_finish(qs)
        title = "Connected" if ok else "Sign-in problem"
        color = "#16a34a" if ok else "#dc2626"
        page = (
            "<!doctype html><html><head><meta charset=\"utf-8\"><title>" + title + " — PDF OP</title>"
            "<style>body{font-family:'Segoe UI',system-ui,sans-serif;background:#f1f5f9;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}"
            ".card{background:#fff;border-radius:14px;box-shadow:0 20px 50px rgba(15,23,42,.15);padding:34px 38px;max-width:460px;text-align:center}"
            "h1{font-size:20px;margin:0 0 10px;color:" + color + "}p{font-size:14px;line-height:1.55;color:#334155;margin:0 0 18px}"
            "button{background:#2563eb;color:#fff;border:none;border-radius:8px;padding:9px 18px;font-size:13px;font-weight:600;cursor:pointer}</style></head>"
            "<body><div class=\"card\"><h1>" + title + "</h1><p>" + html_mod.escape(message) + "</p>"
            "<button onclick=\"window.close()\">Close this tab</button></div>"
            "<script>setTimeout(function(){try{window.close()}catch(e){}}, 1500);</script></body></html>"
        )
        data = page.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(data)

    def sse(self, ch):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache, no-transform")
        self.send_header("Connection", "keep-alive")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        q = subscribe(ch)
        try:
            self.wfile.write(b": connected\n\n")
            self.wfile.flush()
            while True:
                try:
                    msg = q.get(timeout=15)
                    payload = json.dumps(msg, ensure_ascii=False)
                    self.wfile.write(f"event: {msg['event']}\ndata: {payload}\n\n".encode("utf-8"))
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            unsubscribe(ch, q)

    # -- routing ------------------------------------------------------------
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Allow", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        if not self.host_allowed():
            return self.send_error_json(403, "invalid Host header")
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path)
        try:
            if path == "/oauth/callback":
                return self.oauth_callback(parsed)
            if path.startswith("/api/"):
                return self.api_get(path, parsed)
            return self.serve_static(path)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        except Exception as e:
            try:
                self.send_error_json(500, str(e))
            except Exception:
                pass

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path)
        if path.startswith("/api/") and not self.api_request_allowed("POST"):
            return
        try:
            if path.startswith("/api/"):
                return self.api_post(path, parsed)
            self.send_error_json(404, "not found")
        except ValueError as e:
            self.send_error_json(400, str(e))
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        except Exception as e:
            try:
                self.send_error_json(500, str(e))
            except Exception:
                pass

    def do_PUT(self):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path)
        if path.startswith("/api/") and not self.api_request_allowed("PUT"):
            return
        try:
            if path.startswith("/api/"):
                return self.api_put(path, parsed)
            self.send_error_json(404, "not found")
        except ValueError as e:
            self.send_error_json(400, str(e))
        except Exception as e:
            try:
                self.send_error_json(500, str(e))
            except Exception:
                pass

    def do_PATCH(self):
        self.do_PUT()

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        path = urllib.parse.unquote(parsed.path)
        if path.startswith("/api/") and not self.api_request_allowed("DELETE"):
            return
        try:
            if path.startswith("/api/"):
                return self.api_delete(path, parsed)
            self.send_error_json(404, "not found")
        except Exception as e:
            try:
                self.send_error_json(500, str(e))
            except Exception:
                pass

    # -- static -------------------------------------------------------------
    def serve_static(self, path):
        app_route = bool(re.match(r"^/(r|s)/[^/]+/?$", path))
        if path in ("/", "") or app_route:
            path = "/index.html"
        if re.match(r"^/capture/[^/]+/?$", path):
            path = "/capture.html"
        rel = path.lstrip("/")
        base = os.path.realpath(ROOT)
        full = os.path.realpath(os.path.join(base, rel))
        try:
            inside = os.path.commonpath([os.path.normcase(base), os.path.normcase(full)]) == os.path.normcase(base)
        except ValueError:
            inside = False
        if not inside or not os.path.isfile(full):
            self.send_error_json(404, "not found")
            return
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if full.endswith(".js"):
            ctype = "application/javascript; charset=utf-8"
        elif full.endswith(".css"):
            ctype = "text/css; charset=utf-8"
        elif full.endswith(".html"):
            ctype = "text/html; charset=utf-8"
        elif full.endswith(".ttf"):
            ctype = "font/ttf"
        elif full.endswith(".gz"):
            ctype = "application/gzip"
        elif full.endswith(".wasm"):
            ctype = "application/wasm"
        elif full.endswith(".json"):
            ctype = "application/json; charset=utf-8"
        with open(full, "rb") as f:
            data = f.read()
        if app_route and full.endswith("index.html"):
            text = data.decode("utf-8")
            text = re.sub(r'(href|src)="(css|js|vendor)/', r'\1="/\2/', text)
            data = text.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Permissions-Policy", "camera=(self), microphone=(), geolocation=()")
        self.send_header("Content-Security-Policy", _STATIC_CSP)
        self.end_headers()
        self.wfile.write(data)

    # -- GET API ------------------------------------------------------------
    def api_get(self, path, parsed):
        qs = urllib.parse.parse_qs(parsed.query)
        if path == "/api/health":
            return self.send_json({"ok": True, "time": now_ms(), "lan": self.bound_lan_ips()})
        if path == "/api/info":
            return self.send_json({"lan": self.bound_lan_ips(), "port": self.server.server_port, "native": os.environ.get("PDFSTUDIO_NATIVE") == "1"})
        if path == "/api/launch-file/raw":
            if not self.cloud_request_ok():
                return
            pending = take_pending_open()
            if not pending or not os.path.isfile(pending):
                return self.send_json({"none": True})
            try:
                if os.path.getsize(pending) > MAX_BODY:
                    return self.send_json({"none": True, "error": "file too large"})
                with open(pending, "rb") as f:
                    data = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "application/pdf")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("X-File-Name", urllib.parse.quote(os.path.basename(pending)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Content-Type-Options", "nosniff")
                self.end_headers()
                self.wfile.write(data)
            except OSError as e:
                return self.send_json({"none": True, "error": str(e)})
            return
        if path == "/api/launch-file":
            if not self.cloud_request_ok():
                return
            pending = take_pending_open()
            if not pending:
                return self.send_json({"none": True})
            try:
                if not os.path.isfile(pending):
                    return self.send_json({"none": True, "error": "file not found"})
                if os.path.getsize(pending) > MAX_BODY:
                    return self.send_json({"none": True, "error": "file too large"})
                with open(pending, "rb") as f:
                    data = f.read()
                return self.send_json({"name": os.path.basename(pending), "base64": base64.b64encode(data).decode("ascii")})
            except OSError as e:
                return self.send_json({"none": True, "error": str(e)})

        if path == "/api/update/check":
            if not self.cloud_request_ok():
                return
            try:
                return self.send_json(update_check())
            except Exception as e:
                return self.send_error_json(502, f"Could not check GitHub for updates: {e}")

        if path.startswith("/api/cloud/"):
            if not self.cloud_request_ok():
                return
            if path == "/api/cloud/providers":
                return self.send_json({"providers": cloud_providers()})
            if path == "/api/cloud/list":
                try:
                    return self.send_json(cloud_list(qs.get("provider", [""])[0], qs.get("path", [""])[0]))
                except ValueError as e:
                    return self.send_error_json(400, str(e))
            if path == "/api/cloud/file":
                try:
                    name, data = cloud_read(qs.get("provider", [""])[0], qs.get("path", [""])[0])
                except ValueError as e:
                    return self.send_error_json(404, str(e))
                ctype = mimetypes.guess_type(name)[0] or "application/octet-stream"
                return self.send_bytes(data, ctype, download_name=name)
            if path == "/api/cloud/accounts":
                info = cloud_accounts.accounts_info()
                info["redirectUri"] = f"http://127.0.0.1:{self.server.server_port}/oauth/callback"
                return self.send_json(info)
            if path == "/api/cloud/oauth/poll":
                return self.send_json(cloud_accounts.oauth_poll(qs.get("state", [""])[0]))
            if path == "/api/cloud/account/list":
                try:
                    return self.send_json(cloud_accounts.account_list(qs.get("account", [""])[0], qs.get("path", [""])[0]))
                except cloud_accounts.CloudError as e:
                    return self.send_error_json(400, str(e))
            if path == "/api/cloud/account/file":
                try:
                    name, data = cloud_accounts.account_read(qs.get("account", [""])[0], qs.get("path", [""])[0])
                except cloud_accounts.CloudError as e:
                    return self.send_error_json(404, str(e))
                ctype = mimetypes.guess_type(name)[0] or "application/octet-stream"
                return self.send_bytes(data, ctype, download_name=name)
            return self.send_error_json(404, "unknown endpoint")

        m = re.match(r"^/api/reviews/([^/]+)$", path)
        if m:
            rev = read_json("reviews", m.group(1))
            if not rev:
                return self.send_error_json(404, "review not found")
            rev = dict(rev)
            rev["pdfUrl"] = f"/api/reviews/{rev['id']}/pdf"
            return self.send_json(rev)

        m = re.match(r"^/api/reviews/([^/]+)/pdf$", path)
        if m:
            data = read_bytes("reviews", m.group(1), "pdf")
            if data is None:
                return self.send_error_json(404, "pdf not found")
            return self.send_bytes(data, "application/pdf")

        m = re.match(r"^/api/reviews/([^/]+)/events$", path)
        if m:
            if not read_json("reviews", m.group(1)):
                return self.send_error_json(404, "review not found")
            return self.sse(channel("review", m.group(1)))

        m = re.match(r"^/api/signatures/([^/]+)$", path)
        if m:
            sig = read_json("signatures", m.group(1))
            if not sig:
                return self.send_error_json(404, "signature request not found")
            sig = public_signature(sig)
            sig["pdfUrl"] = f"/api/signatures/{sig['id']}/pdf"
            return self.send_json(sig)

        m = re.match(r"^/api/signatures/([^/]+)/pdf$", path)
        if m:
            sid = m.group(1)
            data = read_bytes("signatures", sid, "signed.pdf") or read_bytes("signatures", sid, "pdf")
            if data is None:
                return self.send_error_json(404, "pdf not found")
            return self.send_bytes(data, "application/pdf")

        m = re.match(r"^/api/signatures/([^/]+)/events$", path)
        if m:
            if not read_json("signatures", m.group(1)):
                return self.send_error_json(404, "signature request not found")
            return self.sse(channel("signature", m.group(1)))

        m = re.match(r"^/api/captures/([^/]+)$", path)
        if m:
            cap = read_json("captures", m.group(1))
            if not cap:
                return self.send_error_json(404, "capture session not found")
            return self.send_json(cap)

        m = re.match(r"^/api/captures/([^/]+)/events$", path)
        if m:
            if not read_json("captures", m.group(1)):
                return self.send_error_json(404, "capture session not found")
            return self.sse(channel("capture", m.group(1)))

        m = re.match(r"^/api/captures/([^/]+)/images/([^/]+)$", path)
        if m:
            data = read_bytes("captures", f"{m.group(1)}-{m.group(2)}", "bin")
            if data is None:
                return self.send_error_json(404, "image not found")
            return self.send_bytes(data, "image/jpeg")

        return self.send_error_json(404, "unknown endpoint")

    # -- POST API -----------------------------------------------------------
    def api_post(self, path, parsed):
        body = self.read_body()

        if path == "/api/open-file":
            if not self.cloud_post_ok():
                return
            target = (body.get("path") or "").strip()
            if not target or not os.path.isfile(target):
                return self.send_error_json(400, "file not found")
            set_pending_open(os.path.abspath(target))
            return self.send_json({"ok": True})

        if path == "/api/default-app":
            if not self.cloud_post_ok():
                return
            return self.send_json(default_app.set_as_default(open_settings=body.get("open", True) is not False))

        if path == "/api/update/install":
            if not self.cloud_post_ok():
                return
            try:
                return self.send_json(update_install())
            except ValueError as e:
                return self.send_error_json(400, str(e))
            except Exception as e:
                return self.send_error_json(502, f"Could not install update: {e}")

        if path.startswith("/api/cloud/"):
            if not self.cloud_post_ok():
                return
            if path == "/api/cloud/upload":
                data = decode_b64(body.get("dataBase64") or "")
                if not data:
                    return self.send_error_json(400, "file data required")
                try:
                    return self.send_json(cloud_upload(
                        body.get("provider") or "", body.get("path") or "", body.get("name") or "",
                        data, body.get("overwrite", True),
                    ))
                except ValueError as e:
                    return self.send_error_json(400, str(e))
            if path == "/api/cloud/folder":
                try:
                    return self.send_json(cloud_mkdir(body.get("provider") or "", body.get("path") or "", body.get("name") or ""))
                except ValueError as e:
                    return self.send_error_json(400, str(e))
            if path == "/api/cloud/add":
                try:
                    return self.send_json(cloud_add_folder(body.get("name") or "", body.get("path") or ""))
                except ValueError as e:
                    return self.send_error_json(400, str(e))
            if path == "/api/cloud/remove":
                try:
                    return self.send_json(cloud_remove_folder(body.get("provider") or ""))
                except ValueError as e:
                    return self.send_error_json(400, str(e))
            if path == "/api/cloud/pick-folder":
                return self.send_json({"path": cloud_pick_folder()})
            if path == "/api/cloud/oauth/clients":
                try:
                    return self.send_json(cloud_accounts.set_client(body.get("kind") or "", body.get("clientId") or "", body.get("clientSecret")))
                except cloud_accounts.CloudError as e:
                    return self.send_error_json(400, str(e))
            if path == "/api/cloud/oauth/start":
                try:
                    redirect_uri = f"http://127.0.0.1:{self.server.server_port}/oauth/callback"
                    return self.send_json(cloud_accounts.oauth_start(body.get("kind") or "", redirect_uri))
                except cloud_accounts.CloudError as e:
                    return self.send_error_json(400, str(e))
            if path == "/api/cloud/oauth/open":
                try:
                    url = cloud_accounts.oauth_url(body.get("state") or "")
                except cloud_accounts.CloudError as e:
                    return self.send_error_json(400, str(e))
                threading.Thread(target=_open_system_browser, args=(url,), daemon=True).start()
                return self.send_json({"ok": True})
            if path == "/api/cloud/webdav/connect":
                try:
                    acct = cloud_accounts.webdav_connect(body.get("url") or "", body.get("username") or "", body.get("password") or "", body.get("name") or "")
                    return self.send_json({"ok": True, "account": acct})
                except cloud_accounts.CloudError as e:
                    return self.send_error_json(400, str(e))
            if path == "/api/cloud/accounts/remove":
                try:
                    return self.send_json(cloud_accounts.remove_account(body.get("id") or ""))
                except cloud_accounts.CloudError as e:
                    return self.send_error_json(400, str(e))
            if path == "/api/cloud/account/upload":
                data = decode_b64(body.get("dataBase64") or "")
                if not data:
                    return self.send_error_json(400, "file data required")
                try:
                    return self.send_json(cloud_accounts.account_upload(
                        body.get("account") or "", body.get("path") or "", body.get("name") or "",
                        data, body.get("overwrite", True),
                    ))
                except cloud_accounts.CloudError as e:
                    return self.send_error_json(400, str(e))
            if path == "/api/cloud/account/folder":
                try:
                    return self.send_json(cloud_accounts.account_mkdir(body.get("account") or "", body.get("path") or "", body.get("name") or ""))
                except cloud_accounts.CloudError as e:
                    return self.send_error_json(400, str(e))
            return self.send_error_json(404, "unknown endpoint")

        if path == "/api/translate":
            try:
                return self.send_json(translate_text(body.get("text") or "", body.get("from") or "auto", body.get("to") or "en"))
            except ValueError as e:
                return self.send_error_json(400, str(e))
            except Exception as e:
                return self.send_error_json(502, "translation failed: " + str(e))

        if path == "/api/pdf/protect":
            data = decode_b64(body.get("pdfBase64") or "")
            if not data.startswith(b"%PDF"):
                return self.send_error_json(400, "pdfBase64 must contain a PDF")
            try:
                out = pdf_protect(data, body)
            except ValueError as e:
                return self.send_error_json(400, str(e))
            except Exception as e:
                return self.send_error_json(500, "could not protect PDF: " + str(e))
            return self.send_json({"pdfBase64": base64.b64encode(out).decode("ascii"), "size": len(out)})
        if path == "/api/pdf/unprotect":
            data = decode_b64(body.get("pdfBase64") or "")
            if not data.startswith(b"%PDF"):
                return self.send_error_json(400, "pdfBase64 must contain a PDF")
            try:
                out = pdf_unprotect(data, body.get("password") or "")
            except ValueError as e:
                return self.send_error_json(400, str(e))
            except Exception as e:
                return self.send_error_json(500, "could not remove protection: " + str(e))
            return self.send_json({"pdfBase64": base64.b64encode(out).decode("ascii"), "size": len(out)})

        if path == "/api/reviews":
            pdf = decode_b64(body.get("pdfBase64", ""))
            if not pdf.startswith(b"%PDF"):
                return self.send_error_json(400, "pdfBase64 must contain a PDF")
            rid = new_id()
            rec = {
                "id": rid,
                "title": body.get("title") or "Untitled.pdf",
                "owner": body.get("owner") or "Owner",
                "created": now_ms(),
                "updated": now_ms(),
                "annotations": body.get("annotations") or [],
                "comments": [],
                "size": len(pdf),
            }
            write_bytes("reviews", rid, "pdf", pdf)
            write_json("reviews", rid, rec)
            return self.send_json({"id": rid, "url": f"/r/{rid}", "review": rec})

        m = re.match(r"^/api/reviews/([^/]+)/comments$", path)
        if m:
            rid = m.group(1)
            rev = read_json("reviews", rid)
            if not rev:
                return self.send_error_json(404, "review not found")
            text = (body.get("text") or "").strip()
            if not text:
                return self.send_error_json(400, "comment text required")
            comment = {
                "id": new_id(8),
                "author": (body.get("author") or "Guest").strip()[:80],
                "text": text[:8000],
                "page": body.get("page"),
                "x": body.get("x"),
                "y": body.get("y"),
                "parentId": body.get("parentId"),
                "createdAt": now_ms(),
                "resolved": False,
            }
            rev["comments"].append(comment)
            rev["updated"] = now_ms()
            write_json("reviews", rid, rev)
            broadcast(channel("review", rid), "comment", comment)
            return self.send_json({"comment": comment})

        m = re.match(r"^/api/reviews/([^/]+)/comments/([^/]+)/resolve$", path)
        if m:
            rid, cid = m.group(1), m.group(2)
            rev = read_json("reviews", rid)
            if not rev:
                return self.send_error_json(404, "review not found")
            for c in rev["comments"]:
                if c["id"] == cid:
                    c["resolved"] = bool(body.get("resolved", True))
            rev["updated"] = now_ms()
            write_json("reviews", rid, rev)
            broadcast(channel("review", rid), "comments", rev["comments"])
            return self.send_json({"ok": True})

        if path == "/api/signatures":
            pdf = decode_b64(body.get("pdfBase64", ""))
            if not pdf.startswith(b"%PDF"):
                return self.send_error_json(400, "pdfBase64 must contain a PDF")
            signers_in = body.get("signers") or []
            if not signers_in:
                return self.send_error_json(400, "at least one signer required")
            sid = new_id()
            signers = []
            id_map = {}
            for s in signers_in[:10]:
                new_sid = new_id(6)
                if s.get("id"):
                    id_map[s["id"]] = new_sid
                signers.append({
                    "id": new_sid,
                    "token": new_id(16),
                    "name": (s.get("name") or "Signer").strip()[:80],
                    "email": (s.get("email") or "").strip()[:120],
                    "status": "sent",
                    "sentAt": now_ms(),
                    "viewedAt": None,
                    "signedAt": None,
                    "signature": None,
                })
            fields = []
            for f in (body.get("fields") or []):
                if not isinstance(f, dict):
                    continue
                f = dict(f)
                if f.get("signer") in id_map:
                    f["signer"] = id_map[f["signer"]]
                fields.append(f)
            rec = {
                "id": sid,
                "title": body.get("title") or "Document.pdf",
                "sender": body.get("sender") or "Sender",
                "message": (body.get("message") or "")[:2000],
                "created": now_ms(),
                "updated": now_ms(),
                "signers": signers,
                "fields": fields,
                "audit": [{"ts": now_ms(), "event": "sent", "actor": body.get("sender") or "Sender", "ip": self.client_ip(), "ua": self.headers.get("User-Agent", "")}],
                "size": len(pdf),
            }
            write_bytes("signatures", sid, "pdf", pdf)
            write_json("signatures", sid, rec)
            links = [{"signer": s["id"], "name": s["name"], "url": f"/s/{sid}?signer={s['id']}&token={s['token']}"} for s in signers]
            return self.send_json({"id": sid, "links": links, "request": public_signature(rec)})

        m = re.match(r"^/api/signatures/([^/]+)/view$", path)
        if m:
            sid = m.group(1)
            rec = read_json("signatures", sid)
            if not rec:
                return self.send_error_json(404, "signature request not found")
            signer = next((s for s in rec["signers"] if s["id"] == body.get("signer")), None)
            token = body.get("token")
            if not signer or not isinstance(token, str) or not secrets.compare_digest(str(signer.get("token") or ""), token):
                return self.send_error_json(403, "invalid signer credentials")
            if signer["status"] == "sent":
                signer["status"] = "viewed"
                signer["viewedAt"] = now_ms()
                rec["audit"].append({"ts": now_ms(), "event": "viewed", "actor": signer["name"], "signer": signer["id"], "ip": self.client_ip(), "ua": self.headers.get("User-Agent", "")})
                rec["updated"] = now_ms()
                write_json("signatures", sid, rec)
                broadcast(channel("signature", sid), "status", {"request": public_signature(rec)})
            return self.send_json({"ok": True, "status": signer["status"]})

        m = re.match(r"^/api/signatures/([^/]+)/sign$", path)
        if m:
            sid = m.group(1)
            rec = read_json("signatures", sid)
            if not rec:
                return self.send_error_json(404, "signature request not found")
            signer = next((s for s in rec["signers"] if s["id"] == body.get("signer")), None)
            token = body.get("token")
            if not signer or not isinstance(token, str) or not secrets.compare_digest(str(signer.get("token") or ""), token):
                return self.send_error_json(403, "invalid signer credentials")
            if signer["status"] == "signed":
                return self.send_error_json(409, "already signed")
            if not body.get("consent"):
                return self.send_error_json(400, "consent required")
            pdf = decode_b64(body.get("signedPdfBase64", ""))
            if not pdf.startswith(b"%PDF"):
                return self.send_error_json(400, "signedPdfBase64 must contain a PDF")
            write_bytes("signatures", sid, "signed.pdf", pdf)
            signer["status"] = "signed"
            signer["signedAt"] = now_ms()
            signer["signature"] = body.get("signatureData")
            if not signer["viewedAt"]:
                signer["viewedAt"] = now_ms()
            rec["audit"].append({
                "ts": now_ms(), "event": "signed", "actor": signer["name"], "signer": signer["id"],
                "ip": self.client_ip(), "ua": self.headers.get("User-Agent", ""),
                "method": body.get("method") or "drawn",
                "consent": True,
            })
            rec["updated"] = now_ms()
            write_json("signatures", sid, rec)
            broadcast(channel("signature", sid), "status", {"request": public_signature(rec)})
            return self.send_json({"ok": True, "request": public_signature(rec)})

        if path == "/api/captures":
            cid = new_id()
            rec = {"id": cid, "created": now_ms(), "images": []}
            write_json("captures", cid, rec)
            return self.send_json({"id": cid, "url": f"/capture/{cid}"})

        m = re.match(r"^/api/captures/([^/]+)/images$", path)
        if m:
            cid = m.group(1)
            rec = read_json("captures", cid)
            if not rec:
                return self.send_error_json(404, "capture session not found")
            data = decode_b64(body.get("imageBase64", ""))
            if not data:
                return self.send_error_json(400, "imageBase64 required")
            img_id = new_id(6)
            write_bytes("captures", f"{cid}-{img_id}", "bin", data)
            rec["images"].append({"id": img_id, "ts": now_ms(), "size": len(data)})
            write_json("captures", cid, rec)
            broadcast(channel("capture", cid), "image", {"id": img_id, "ts": now_ms()})
            return self.send_json({"ok": True, "id": img_id})

        if path == "/api/proxy":
            url = (body.get("url") or "").strip()
            if not url:
                return self.send_error_json(400, "url required")
            try:
                return self.send_json(proxy_page(url))
            except Exception as e:
                return self.send_error_json(502, f"could not fetch page: {e}")

        return self.send_error_json(404, "unknown endpoint")

    # -- PUT API ------------------------------------------------------------
    def api_put(self, path, parsed):
        body = self.read_body()
        m = re.match(r"^/api/reviews/([^/]+)/annotations$", path)
        if m:
            rid = m.group(1)
            rev = read_json("reviews", rid)
            if not rev:
                return self.send_error_json(404, "review not found")
            incoming = body.get("annotations") or []
            author = body.get("author") or "Guest"
            # merge by id, newest updatedAt wins; deletions are explicit
            deleted = set(body.get("deleted") or [])
            by_id = {a["id"]: a for a in rev.get("annotations", []) if a.get("id")}
            for a in incoming:
                if not isinstance(a, dict) or not a.get("id"):
                    continue
                prev = by_id.get(a["id"])
                if prev and (prev.get("updatedAt") or 0) > (a.get("updatedAt") or 0):
                    continue
                a = dict(a)
                a.setdefault("author", author)
                by_id[a["id"]] = a
            for did in deleted:
                by_id.pop(did, None)
            rev["annotations"] = list(by_id.values())
            rev["updated"] = now_ms()
            write_json("reviews", rid, rev)
            broadcast(channel("review", rid), "annotations", {"annotations": rev["annotations"], "deleted": list(deleted), "by": author})
            return self.send_json({"ok": True, "count": len(rev["annotations"])})

        m = re.match(r"^/api/reviews/([^/]+)/comments/([^/]+)$", path)
        if m:
            rid, cid = m.group(1), m.group(2)
            rev = read_json("reviews", rid)
            if not rev:
                return self.send_error_json(404, "review not found")
            for c in rev["comments"]:
                if c["id"] == cid:
                    if "resolved" in body:
                        c["resolved"] = bool(body["resolved"])
                    if "text" in body and body["text"].strip():
                        c["text"] = body["text"].strip()[:8000]
            rev["updated"] = now_ms()
            write_json("reviews", rid, rev)
            broadcast(channel("review", rid), "comments", rev["comments"])
            return self.send_json({"ok": True})

        return self.send_error_json(404, "unknown endpoint")

    def api_delete(self, path, parsed):
        m = re.match(r"^/api/reviews/([^/]+)/comments/([^/]+)$", path)
        if m:
            rid, cid = m.group(1), m.group(2)
            rev = read_json("reviews", rid)
            if not rev:
                return self.send_error_json(404, "review not found")
            rev["comments"] = [c for c in rev["comments"] if c["id"] != cid and c.get("parentId") != cid]
            rev["updated"] = now_ms()
            write_json("reviews", rid, rev)
            broadcast(channel("review", rid), "comments", rev["comments"])
            return self.send_json({"ok": True})
        return self.send_error_json(404, "unknown endpoint")


class QuietServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            try:
                self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            except OSError:
                pass
        socketserver.TCPServer.server_bind(self)
        host, port = self.server_address[:2]
        self.server_name = host
        self.server_port = port

    def handle_error(self, request, client_address):
        exc = sys.exc_info()[1]
        if isinstance(exc, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError, TimeoutError)):
            return
        if FROZEN or os.environ.get("PDFE_QUIET"):
            return
        super().handle_error(request, client_address)


def make_server(host, port):
    return QuietServer((host, port), Handler)


def main():
    ap = argparse.ArgumentParser(description="PDF OP local server")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--host", default=None, help="bind address (default 127.0.0.1)")
    ap.add_argument("--lan", action="store_true", help="listen on all interfaces for phone capture / LAN review links")
    ap.add_argument("--local", action="store_true", help="bind to 127.0.0.1 only (the default)")
    args = ap.parse_args()
    host = args.host or ("0.0.0.0" if args.lan else "127.0.0.1")
    try:
        httpd = make_server(host, args.port)
    except OSError as e:
        print(f"Could not listen on port {args.port}: {e}")
        print("Try another port, e.g.  python server.py --port 8766")
        sys.exit(1)
    print("PDF OP running:")
    print(f"  Local:   http://localhost:{args.port}/")
    if host == "0.0.0.0":
        for ip in lan_ips():
            print(f"  Network: http://{ip}:{args.port}/  (phone camera capture, shared review links)")
    print("Press Ctrl+C to stop.")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")


if __name__ == "__main__":
    main()
