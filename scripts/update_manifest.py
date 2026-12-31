#!/usr/bin/env python3
"""Build metadata and GitHub release update manifest helper for PDF OP.

Subcommands:
  build-info     Write build_info.json (version, monotonic build number, commit).
  release-notes  Write the continuous release notes with build metadata.
  manifest       Write update-<platform>.json describing release assets and hashes.
  patches        Write the unlisted Android incremental patch manifest.
  version        Print the version from version_app.txt.
"""

import argparse
import datetime
import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.parse

REPO = "ganidusandeepa/PDF_OP"
CHANNEL = "continuous"
BASE_URL = f"https://github.com/{REPO}/releases/download/{CHANNEL}"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VERSION_FILE = os.path.join(ROOT, "pdf-editor", "version_app.txt")


def read_version():
    with open(VERSION_FILE, "r", encoding="utf-8") as f:
        text = f.read()
    m = re.search(r"StringStruct\('FileVersion', '([^']+)'\)", text)
    if not m:
        raise SystemExit("Could not read FileVersion from version_app.txt")
    return m.group(1)


def git(*args):
    try:
        out = subprocess.check_output(["git", *args], cwd=ROOT, stderr=subprocess.DEVNULL)
        return out.decode("utf-8", "replace").strip()
    except Exception:
        return ""


def build_number():
    env = (os.environ.get("PDFSTUDIO_BUILD_NUMBER") or "").strip()
    if env:
        return int(env)
    count = git("rev-list", "--count", "HEAD")
    if count.isdigit():
        return int(count)
    return 0


def commit_sha():
    env = (os.environ.get("GITHUB_SHA") or "").strip()
    if env:
        return env[:12]
    return git("rev-parse", "--short=12", "HEAD") or "unknown"


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def asset_info(path):
    name = os.path.basename(path)
    return {
        "fileName": name,
        "url": f"{BASE_URL}/{urllib.parse.quote(name)}",
        "sha256": sha256_file(path),
        "size": os.path.getsize(path),
    }


def cmd_build_info(args):
    info = {
        "app": "PDF OP",
        "version": args.version or read_version(),
        "build": args.build if args.build is not None else build_number(),
        "commit": commit_sha(),
        "builtAt": datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
    }
    out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(info, f, indent=2)
        f.write("\n")
    print(json.dumps(info))


def cmd_manifest(args):
    with open(args.build_info, "r", encoding="utf-8") as f:
        info = json.load(f)
    if not args.primary or not os.path.isfile(args.primary):
        raise SystemExit(f"primary asset not found: {args.primary}")
    primary = asset_info(args.primary)
    build = int(info["build"])
    if args.platform == "android":
        build += 1000
    manifest = {
        "platform": args.platform,
        "version": info["version"],
        "build": build,
        "commit": info.get("commit", ""),
        "publishedAt": datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "notes": args.notes or os.environ.get("UPDATE_NOTES") or f"PDF OP {info['version']} (build {build}) from commit {info.get('commit', '')}.",
        "downloadUrl": primary["url"],
        "sha256": primary["sha256"],
        "size": primary["size"],
        "fileName": primary["fileName"],
    }
    if args.alt:
        if not os.path.isfile(args.alt):
            raise SystemExit(f"alternate asset not found: {args.alt}")
        alt = asset_info(args.alt)
        manifest.update({
            "altDownloadUrl": alt["url"],
            "altSha256": alt["sha256"],
            "altSize": alt["size"],
            "altFileName": alt["fileName"],
        })
    out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")
    print(json.dumps(manifest, indent=2))


def cmd_patches(args):
    directory = os.path.abspath(args.dir)
    base = args.base_url.rstrip("/")
    patches = []
    if os.path.isdir(directory):
        for name in sorted(os.listdir(directory)):
            m = re.match(r"^PDF-OP-Android-from-(\d+)-to-(\d+)\.patch\.gz$", name)
            if not m:
                continue
            path = os.path.join(directory, name)
            if not os.path.isfile(path):
                continue
            src = int(m.group(1))
            dst = int(m.group(2))
            if src <= 0 or dst <= src:
                continue
            patches.append({
                "name": name,
                "from": src,
                "to": dst,
                "url": f"{base}/{urllib.parse.quote(name)}",
                "sha256": sha256_file(path),
                "size": os.path.getsize(path),
            })
    patches.sort(key=lambda item: (item["to"], item["from"], item["name"]))
    manifest = {
        "generatedAt": datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "patches": patches,
    }
    out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")
    print(f"wrote {len(patches)} patches to {out}")


def cmd_release_notes(args):
    with open(args.build_info, "r", encoding="utf-8") as f:
        info = json.load(f)
    build = int(info["build"])
    version = info["version"]
    commit = info.get("commit", "")
    published = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    lines = [
        "Latest PDF OP builds published automatically from pushes to main. Installed apps check this release for updates.",
        "",
        f"Version: {version}",
        f"Build: {build}",
        f"Android-VersionCode: {build + 1000}",
        f"Commit: {commit}",
        f"Published: {published}",
        "",
    ]
    out = os.path.abspath(args.out)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    print(f"wrote release notes to {out}")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("version")
    p.set_defaults(func=lambda a: print(read_version()))

    p = sub.add_parser("build-info")
    p.add_argument("--out", default=os.path.join(ROOT, "pdf-editor", "build_info.json"))
    p.add_argument("--version", default=None)
    p.add_argument("--build", type=int, default=None)
    p.set_defaults(func=cmd_build_info)

    p = sub.add_parser("release-notes")
    p.add_argument("--build-info", default=os.path.join(ROOT, "pdf-editor", "build_info.json"))
    p.add_argument("--out", required=True)
    p.set_defaults(func=cmd_release_notes)

    p = sub.add_parser("manifest")
    p.add_argument("--platform", required=True, choices=["windows", "linux", "android"])
    p.add_argument("--build-info", default=os.path.join(ROOT, "pdf-editor", "build_info.json"))
    p.add_argument("--primary", required=True)
    p.add_argument("--alt", default=None)
    p.add_argument("--out", required=True)
    p.add_argument("--notes", default=None)
    p.set_defaults(func=cmd_manifest)

    p = sub.add_parser("patches")
    p.add_argument("--dir", default=os.path.join(ROOT, "releases-site", "patches"))
    p.add_argument("--base-url", default="https://pdf-op-releases.pages.dev/patches")
    p.add_argument("--out", default=os.path.join(ROOT, "releases-site", "patches.json"))
    p.set_defaults(func=cmd_patches)

    args = ap.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
