#!/usr/bin/env bash
set -euo pipefail

# Deploy both PDF OP static sites to Cloudflare Pages.
# Requires CLOUDFLARE_API_TOKEN in the environment (never pass it as an argument).
#
# Usage: CLOUDFLARE_API_TOKEN=... bash scripts/deploy_pages.sh

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WRANGLER="${WRANGLER:-npx --yes wrangler@4.177.0}"

if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  echo "CLOUDFLARE_API_TOKEN is not set" >&2
  exit 1
fi

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

# Main site: copy only public static files so Python sources, tests, and
# build artifacts under pdf-editor/ are never uploaded to Cloudflare Pages.
mkdir -p "$STAGE/pdf-op"
cd "$ROOT/pdf-editor"
cp 404.html _headers _redirects home.html index.html privacy.html support.html \
   robots.txt sitemap.xml editor-preview.png "$STAGE/pdf-op/"
cp -R css js vendor "$STAGE/pdf-op/"
# Cloudflare Pages redirects /index.html to / unless a rewrite rule handles it.
# The /index.html rewrite targets /editor/, so mirror the editor shell there.
mkdir -p "$STAGE/pdf-op/editor"
cp index.html "$STAGE/pdf-op/editor/index.html"

# Cloudflare Pages can keep removed files cached for up to seven days. Upload
# harmless placeholders at old source paths so previously cached Python source
# is replaced instead of staying downloadable.
cp 404.html "$STAGE/pdf-op/server.py"
cp 404.html "$STAGE/pdf-op/app.py"

export WRANGLER_HIDE_BANNER=true
$WRANGLER pages deploy "$STAGE/pdf-op" \
  --project-name=pdf-op --branch=main --commit-dirty=true

# Releases site: the whole directory is static.
$WRANGLER pages deploy "$ROOT/releases-site" \
  --project-name=pdf-op-releases --branch=main --commit-dirty=true
