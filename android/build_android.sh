#!/usr/bin/env bash
# Build PDF Studio for Android: release APK with bundled Python server.
#
# Requirements:
#   * JDK 17+
#   * Gradle 8.9+ (or use ./gradlew)
#   * Android SDK with platform android-35 and build-tools 35.0.0
#     (set ANDROID_HOME or ANDROID_SDK_ROOT)
#   * Python 3.11 on the build machine (set PDFSTUDIO_BUILD_PYTHON if needed)
#   * Internet access on the first build for Gradle and Chaquopy dependencies
#
# Optional signing variables (without them the APK is debug-signed):
#   PDFSTUDIO_KEYSTORE, PDFSTUDIO_KEYSTORE_PASSWORD,
#   PDFSTUDIO_KEY_ALIAS, PDFSTUDIO_KEY_PASSWORD
set -euo pipefail
cd "$(dirname "$0")"

ROOT="$(cd .. && pwd)"
OUT_DIR="$ROOT/pdf-editor/dist"
APK="$PWD/app/build/outputs/apk/release/app-release.apk"

if [ -z "${JAVA_HOME:-}" ] && ! command -v java >/dev/null 2>&1; then
  echo "JDK 17+ is required. Set JAVA_HOME or add java to PATH." >&2
  exit 1
fi
if [ -n "${JAVA_HOME:-}" ]; then
  export PATH="$JAVA_HOME/bin:$PATH"
fi
if [ -z "${ANDROID_HOME:-}" ] && [ -z "${ANDROID_SDK_ROOT:-}" ]; then
  echo "Android SDK is required. Set ANDROID_HOME (platform android-35, build-tools 35.0.0)." >&2
  exit 1
fi

if [ -n "${GRADLE:-}" ]; then
  GRADLE_CMD="$GRADLE"
elif [ -x "./gradlew" ]; then
  GRADLE_CMD="./gradlew"
elif command -v gradle >/dev/null 2>&1; then
  GRADLE_CMD="gradle"
else
  echo "Gradle 8.9+ is required. Set GRADLE, install gradle, or add the Gradle wrapper." >&2
  exit 1
fi

PYTHON_CMD="${PDFSTUDIO_BUILD_PYTHON:-python3}"
if ! "$PYTHON_CMD" -c 'import sys; raise SystemExit(0 if sys.version_info[:2] == (3, 11) else 1)' 2>/dev/null; then
  echo "Chaquopy is configured for Python 3.11. Set PDFSTUDIO_BUILD_PYTHON to a Python 3.11 command." >&2
  exit 1
fi

"$GRADLE_CMD" --no-daemon --console=plain assembleRelease

mkdir -p "$OUT_DIR"
cp "$APK" "$OUT_DIR/PDFStudio-Android.apk"

SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
APKSIGNER="$SDK_ROOT/build-tools/35.0.0/apksigner"
if [ -x "$APKSIGNER" ]; then
  "$APKSIGNER" verify --verbose "$OUT_DIR/PDFStudio-Android.apk"
fi

echo "Built Android package:"
ls -lh "$OUT_DIR/PDFStudio-Android.apk"
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$OUT_DIR/PDFStudio-Android.apk"
fi
