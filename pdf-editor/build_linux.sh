#!/usr/bin/env bash
# Build PDF OP for Linux: onedir app, portable tarball and .deb package.
# Requirements: Python 3 with PyInstaller, pywebview, PySide6, QtPy, pypdf,
# cryptography, dpkg-deb and tar.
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

if ! "$PYTHON" -c "import PyInstaller, webview, PySide6, qtpy" >/dev/null 2>&1; then
  echo "Missing build dependencies. Install them first: $PYTHON -m pip install pyinstaller pywebview PySide6 QtPy pypdf cryptography" >&2
  exit 1
fi

rm -rf build dist/PDFStudio dist/linux-pkg

"$PYTHON" ../scripts/update_manifest.py build-info --out build_info.json >/dev/null

"$PYTHON" -m PyInstaller --noconfirm --clean --onedir --name PDFStudio \
  --collect-submodules webview \
  --hidden-import PySide6.QtWebEngineWidgets \
  --hidden-import PySide6.QtWebEngineCore \
  --hidden-import PySide6.QtWebChannel \
  --hidden-import PySide6.QtNetwork \
  --hidden-import pypdf --hidden-import cryptography \
  --add-data "index.html:." --add-data "capture.html:." \
  --add-data "app.ico:." --add-data "app.png:." \
  --add-data "css:css" --add-data "js:js" --add-data "vendor:vendor" \
  --add-data "README.md:." --add-data "build_info.json:." app.py
rm -f PDFStudio.spec

STAGE="dist/linux-pkg"
mkdir -p "$STAGE"

# Portable tarball (runtime data stays in PDFStudio-data beside the executable).
cp -a dist/PDFStudio "$STAGE/PDFStudio"
cat > "$STAGE/PDFStudio/README-Linux.txt" <<EOF
PDF OP ${VERSION} for Linux (${MACHINE})

Run ./PDFStudio to open the app. If the bundled Qt WebEngine window cannot
start, PDF OP falls back to your default browser. Use --headless to run
the local server only, or --browser to force browser mode. Runtime data is
stored in PDFStudio-data beside the executable (or in
\$XDG_DATA_HOME/PDFStudio/data if that folder is read-only).

System libraries required: libgl1, libegl1, libxkbcommon-x11-0,
libxcb-cursor0, libxcb-image0, libxcb-keysyms1, libxcb-render-util0,
libxcb-icccm4, libnss3, libdbus-1-3.
EOF
tar -C "$STAGE" -czf "dist/PDF-OP-Linux-${MACHINE}.tar.gz" PDFStudio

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
Name=PDF OP
Comment=PDF editor, converter, OCR, forms and e-sign
Exec=/opt/pdfstudio/PDFStudio %F
Icon=pdfstudio
Terminal=false
Categories=Office;Graphics;
MimeType=application/pdf;
StartupWMClass=PDFStudio
EOF
  SIZE_KB="$(du -sk "$DEB/opt/pdfstudio" | cut -f1)"
  cat > "$DEB/DEBIAN/control" <<EOF
Package: pdfstudio
Version: ${VERSION}
Section: office
Priority: optional
Architecture: ${ARCH}
Depends: libgl1, libegl1, libxkbcommon-x11-0, libxcb-cursor0, libxcb-image0, libxcb-keysyms1, libxcb-render-util0, libxcb-icccm4, libnss3, libdbus-1-3
Installed-Size: ${SIZE_KB}
Maintainer: PDF OP
Description: Local-first PDF editor, converter, OCR tool and e-signature workspace
 PDF OP lets you view, edit, annotate, create, convert, compress, OCR,
 fill, sign and protect PDFs in a native desktop window. Documents stay on
 your computer unless you use an online feature.
EOF
  (cd "$DEB" && find . -type f -print0 | xargs -0 md5sum > DEBIAN/md5sums)
  dpkg-deb --build --root-owner-group "$DEB" "dist/pdf-op_${VERSION}_${ARCH}.deb" >/dev/null
else
  echo "dpkg-deb not found - skipping .deb package" >&2
fi

rm -rf "$STAGE" build

echo "Built Linux packages:"
ls -lh dist/PDF-OP-Linux-*.tar.gz dist/pdf-op_*_*.deb 2>/dev/null || true
