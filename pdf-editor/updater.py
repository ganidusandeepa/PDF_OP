"""Update manifest helpers shared by the PDF OP local server and tests."""

import json
import os
import re
import urllib.parse

UPDATE_REPO = "ganidusandeepa/PDF_OP"
UPDATE_CHANNEL = "continuous"
UPDATE_BASE_URL = f"https://github.com/{UPDATE_REPO}/releases/download/{UPDATE_CHANNEL}"
RELEASE_API_URL = f"https://api.github.com/repos/{UPDATE_REPO}/releases/tags/{UPDATE_CHANNEL}"
DEFAULT_VERSION = "1.3.0"
MAX_NOTES = 4000
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_SAFE_NAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,120}$")


PRIMARY_ASSETS = {
    "windows": "PDF-OP-Setup.exe",
    "linux": "PDF-OP-Linux-x86_64.tar.gz",
    "android": "PDF-OP-Android.apk",
}
ALT_ASSETS = {"windows": "PDF-OP.exe"}


def release_url():
    return RELEASE_API_URL


def manifest_url(platform):
    if platform not in PRIMARY_ASSETS:
        raise ValueError("invalid platform")
    return f"{UPDATE_BASE_URL}/update-{platform}.json"


def _release_metadata(body):
    meta = {}
    for line in str(body or "").splitlines():
        m = re.match(r"^\s*(Version|Build|Android-VersionCode|Commit|Published)\s*:\s*(.+?)\s*$", line)
        if m:
            meta[m.group(1).lower()] = m.group(2)
    return meta


def _release_asset(assets, name):
    for asset in assets:
        if isinstance(asset, dict) and asset.get("name") == name:
            return asset
    return None


def _asset_sha256(asset):
    digest = asset.get("digest")
    if isinstance(digest, str) and digest.lower().startswith("sha256:"):
        sha = digest.split(":", 1)[1].strip().lower()
        if _SHA256_RE.fullmatch(sha):
            return sha
    raise ValueError(f"release asset {asset.get('name')!r} is missing a SHA-256 digest")


def parse_release(raw, platform):
    """Turn a GitHub release API response into a validated update manifest."""
    if platform not in PRIMARY_ASSETS:
        raise ValueError("invalid platform")
    if not isinstance(raw, dict):
        raise ValueError("GitHub release response is not an object")
    if raw.get("draft"):
        raise ValueError("GitHub release is a draft")
    meta = _release_metadata(raw.get("body"))
    version = (meta.get("version") or "").strip()
    if not version:
        raise ValueError("release notes are missing Version")
    try:
        base_build = int(meta.get("build", ""))
    except (TypeError, ValueError):
        raise ValueError("release notes are missing Build")
    if platform == "android":
        try:
            build = int(meta.get("android-versioncode", ""))
        except (TypeError, ValueError):
            build = base_build + 1000
    else:
        build = base_build
    commit = (meta.get("commit") or "")[:64]
    published = (meta.get("published") or raw.get("published_at") or "")[:64]
    assets = raw.get("assets")
    if not isinstance(assets, list):
        raise ValueError("GitHub release has no assets")
    primary_name = PRIMARY_ASSETS[platform]
    primary = _release_asset(assets, primary_name)
    if primary is None:
        raise ValueError(f"release is missing {primary_name}")
    manifest = {
        "platform": platform,
        "version": version[:40],
        "build": build,
        "commit": commit,
        "publishedAt": published,
        "notes": f"PDF OP {version} (build {build}) from commit {commit}.",
        "downloadUrl": primary.get("browser_download_url"),
        "sha256": _asset_sha256(primary),
        "size": max(0, int(primary.get("size") or 0)),
        "fileName": primary_name,
    }
    if platform == "linux":
        alt = next((a for a in assets if isinstance(a, dict)
                    and isinstance(a.get("name"), str)
                    and a["name"].lower().endswith(".deb")), None)
    elif platform in ALT_ASSETS:
        alt = _release_asset(assets, ALT_ASSETS[platform])
    else:
        alt = None
    if alt is not None:
        manifest.update({
            "altDownloadUrl": alt.get("browser_download_url"),
            "altSha256": _asset_sha256(alt),
            "altSize": max(0, int(alt.get("size") or 0)),
            "altFileName": _safe_name(alt.get("name")),
        })
    return validate_manifest(manifest, platform)


def evaluate_release(raw_release, local_info, platform):
    return evaluate(parse_release(raw_release, platform), local_info, platform)


def load_build_info(root=None):
    """Read bundled build_info.json; fall back to source-tree defaults."""
    base = root or os.path.dirname(os.path.abspath(__file__))
    info = {"app": "PDF OP", "version": DEFAULT_VERSION, "build": 0, "commit": "", "builtAt": ""}
    try:
        with open(os.path.join(base, "build_info.json"), "r", encoding="utf-8") as f:
            raw = json.load(f)
        if isinstance(raw, dict):
            if isinstance(raw.get("version"), str) and raw["version"].strip():
                info["version"] = raw["version"].strip()[:40]
            try:
                info["build"] = max(0, int(raw.get("build", 0)))
            except (TypeError, ValueError):
                pass
            if isinstance(raw.get("commit"), str):
                info["commit"] = raw["commit"][:64]
            if isinstance(raw.get("builtAt"), str):
                info["builtAt"] = raw["builtAt"][:64]
    except Exception:
        pass
    return info


def version_tuple(value):
    parts = []
    for piece in str(value or "").split("."):
        m = re.match(r"^(\d+)", piece.strip())
        if not m:
            break
        parts.append(int(m.group(1)))
    return tuple(parts) or (0,)


def is_newer(remote, local):
    """True when remote build/version is newer than the local build."""
    try:
        rb = int(remote.get("build", 0))
    except (TypeError, ValueError):
        rb = 0
    try:
        lb = int(local.get("build", 0))
    except (TypeError, ValueError):
        lb = 0
    if rb != lb:
        return rb > lb
    return version_tuple(remote.get("version")) > version_tuple(local.get("version"))


def _safe_name(value):
    if not isinstance(value, str) or not _SAFE_NAME_RE.fullmatch(value):
        raise ValueError("invalid update asset name")
    return value


def _asset_url(url, expected_name=None):
    if not isinstance(url, str) or not url.startswith("https://"):
        raise ValueError("update download URL must use HTTPS")
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" or parsed.hostname != "github.com":
        raise ValueError("update download URL must point to GitHub")
    if not parsed.path.startswith(f"/{UPDATE_REPO}/releases/download/"):
        raise ValueError("update download URL points to an unexpected repository")
    if expected_name and os.path.basename(parsed.path) != expected_name:
        raise ValueError("update download URL does not match asset name")
    return url


def validate_manifest(raw, platform):
    """Validate an update manifest from GitHub and return a normalized copy."""
    if not isinstance(raw, dict):
        raise ValueError("update manifest is not an object")
    if raw.get("platform") != platform:
        raise ValueError("update manifest is for a different platform")
    version = raw.get("version")
    if not isinstance(version, str) or not version.strip():
        raise ValueError("update manifest is missing a version")
    try:
        build = int(raw.get("build"))
    except (TypeError, ValueError):
        raise ValueError("update manifest is missing a build number")
    if build < 0:
        raise ValueError("invalid build number")
    name = _safe_name(raw.get("fileName"))
    sha = raw.get("sha256")
    if not isinstance(sha, str) or not _SHA256_RE.fullmatch(sha.lower()):
        raise ValueError("update manifest has an invalid SHA-256")
    out = {
        "platform": platform,
        "version": version.strip()[:40],
        "build": build,
        "commit": str(raw.get("commit") or "")[:64],
        "publishedAt": str(raw.get("publishedAt") or "")[:64],
        "notes": str(raw.get("notes") or "")[:MAX_NOTES],
        "downloadUrl": _asset_url(raw.get("downloadUrl"), name),
        "sha256": sha.lower(),
        "size": max(0, int(raw.get("size") or 0)),
        "fileName": name,
    }
    alt_url = raw.get("altDownloadUrl")
    if alt_url:
        alt_name = _safe_name(raw.get("altFileName"))
        alt_sha = raw.get("altSha256")
        if not isinstance(alt_sha, str) or not _SHA256_RE.fullmatch(alt_sha.lower()):
            raise ValueError("update manifest has an invalid alternate SHA-256")
        out.update({
            "altDownloadUrl": _asset_url(alt_url, alt_name),
            "altSha256": alt_sha.lower(),
            "altSize": max(0, int(raw.get("altSize") or 0)),
            "altFileName": alt_name,
        })
    return out


def evaluate(raw_manifest, local_info, platform):
    manifest = validate_manifest(raw_manifest, platform)
    return {
        "available": is_newer(manifest, local_info),
        "platform": platform,
        "current": {
            "version": local_info.get("version", DEFAULT_VERSION),
            "build": int(local_info.get("build", 0) or 0),
            "commit": local_info.get("commit", ""),
        },
        "latest": manifest,
    }
