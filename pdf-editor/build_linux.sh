#!/usr/bin/env bash
# Build PDF Studio for Linux: onedir app, portable tarball and .deb package.
# Requirements: Python 3 with PyInstaller, pywebview, pypdf, cryptography,
# PyGObject (gi) + GTK 3 + WebKit2GTK, dpkg-deb and tar.
set -euo pipefail
cd "$(dirname "$0")"

PYTHON="${PYTHON:-python3}"
VERSION="$(sed -n "s/.*StringStruct('FileVersion', '\([^']*\)').*/\1/p" version_app.txt | head -n 1)"
VERSION="${VERSION:-1.0.0}"
MACHINE="$(uname -m)"
case "$MACHINE" in
  x86_64|amd64) ARCH="amd64" ;;
  aarch64|arm64) ARCH="arm64" ;;
  *) ARCH="$MACHINE" ;;
esac

if ! "$PYTHON" -c "import PyInstaller, webview" >/dev/null 2>&1; then
  echo "Missing PyInstaller or pywebview. Install them first: $PYTHON -m pip install pyinstaller pywebview pypdf cryptography" >&2
  exit 1
fi

rm -rf build dist/PDFStudio dist/linux-pkg

"$PYTHON" -m PyInstaller --noconfirm --clean --onedir --name PDFStudio \
  --collect-all webview \
  --hidden-import gi --hidden-import tkinter \
  --hidden-import pypdf --hidden-import cryptography \
  --add-data "index.html:." --add-data "capture.html:." \
  --add-data "app.ico:." --add-data "app.png:." \
  --add-data "css:css" --add-data "js:js" --add-data "vendor:vendor" \
  --add-data "README.md:." app.py

STAGE="dist/linux-pkg"
mkdir -p "$STAGE"

# Portable tarball (runtime data stays in PDFStudio-data beside the executable).
cp -a dist/PDFStudio "$STAGE/PDFStudio"
cat > "$STAGE/PDFStudio/README-Linux.txt" <<EOF
PDF Studio ${VERSION} for Linux (${MACHINE})

Run ./PDFStudio to open the app. If the native GTK/WebKit2GTK window cannot
start, PDF Studio falls back to your default browser with a small control
window. Use --headless to run the local server only, or --browser to force
browser mode. Runtime data is stored in PDFStudio-data beside the executable
(or in \$XDG_DATA_HOME/PDFStudio/data if that folder is read-only).
EOF
tar -C "$STAGE" -czf "dist/PDFStudio-Linux-${MACHINE}.tar.gz" PDFStudio

# Debian package (installs under /opt/pdfstudio with desktop integration).
if command -v dpkg-deb >/dev/null 2>&1; then
  DEB="$STAGE/deb"
  mkdir -p "$DEB/DEBIAN" "$DEB/opt/pdfstudio" "$DEB/usr/bin" \
    "$DEB/usr/share/applications" "$DEB/usr/share/icons/hicolor/256x256/apps" \
    "$DEB/usr/share/doc/pdfstudio"
  cp -a dist/PDFStudio/. "$DEB/opt/pdfstudio/"
  : > "$DEB/opt/pdfstudio/installed.flag"
  ln -s /opt/pdfstudio/PDFStudio "$DEB/usr/bin/pdfstudio"
  cp app.png "$DEB/usr/share/icons/hicolor/256x256/apps/pdfstudio.png"
  cp README.md "$DEB/usr/share/doc/pdfstudio/README.md"
  cat > "$DEB/usr/share/applications/pdfstudio.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=PDF Studio
Comment=PDF editor, converter, OCR, forms and e-sign
Exec=/opt/pdfstudio/PDFStudio %F
Icon=pdfstudio
Terminal=false
Categories=Office;Graphics;
MimeType=application/pdf;
StartupWMClass=PDFStudio
EOF
  SIZE_KB="$(du -sk "$DEB/opt/pdfstudio" | cut -f1)"
  if dpkg-query -W -f='${Status}' libgtk-3-0t64 2>/dev/null | grep -q "install ok installed"; then
    GTK_DEP="libgtk-3-0t64"
  else
    GTK_DEP="libgtk-3-0"
  fi
  if "$PYTHON" -c "import gi; gi.require_version('WebKit2', '4.1')" >/dev/null 2>&1; then
    WEBKIT_DEP="libwebkit2gtk-4.1-0"
    GIR_WEBKIT_DEP="gir1.2-webkit2-4.1"
  else
    WEBKIT_DEP="libwebkit2gtk-4.0-37"
    GIR_WEBKIT_DEP="gir1.2-webkit2-4.0"
  fi
  if dpkg-query -W -f='${Status}' libgirepository-2.0-0 2>/dev/null | grep -q "install ok installed"; then
    GIREPO_DEP="libgirepository-2.0-0"
  else
    GIREPO_DEP="libgirepository-1.0-1"
  fi
  cat > "$DEB/DEBIAN/control" <<EOF
Package: pdfstudio
Version: ${VERSION}
Section: office
Priority: optional
Architecture: ${ARCH}
Depends: ${GTK_DEP}, ${WEBKIT_DEP}, ${GIR_WEBKIT_DEP}, ${GIREPO_DEP}
Installed-Size: ${SIZE_KB}
Maintainer: PDF Studio
Description: Local-first PDF editor, converter, OCR tool and e-signature workspace
 PDF Studio lets you view, edit, annotate, create, convert, compress, OCR,
 fill, sign and protect PDFs in a native desktop window. Documents stay on
 your computer unless you use an online feature.
EOF
  (cd "$DEB" && find . -type f -print0 | xargs -0 md5sum > DEBIAN/md5sums)
  dpkg-deb --build --root-owner-group "$DEB" "dist/pdfstudio_${VERSION}_${ARCH}.deb" >/dev/null
else
  echo "dpkg-deb not found - skipping .deb package" >&2
fi

rm -rf "$STAGE" build

echo "Built Linux packages:"
ls -lh dist/PDFStudio-Linux-*.tar.gz dist/pdfstudio_*_*.deb 2>/dev/null || true
