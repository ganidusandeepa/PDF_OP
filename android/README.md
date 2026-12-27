# PDF Studio for Android

The Android build packages PDF Studio as a native Android app with a Samsung Notes-style Material 3 interface. The home screen is a native library (thumbnails, search, sort, filters, favorites, rename, duplicate, share, delete), and documents open in a native PDF viewer with a custom canvas for pen, highlighter, eraser, and text-note annotations, undo/redo, text search, and page tools (rotate, reorder, duplicate, delete, add blank). Create, scan, and import flows are native as well. Advanced tools (OCR, translate, forms, protect, watermark, compress, e-sign, export, and more) open the bundled full PDF Studio editor in a WebView, while a small embedded Python runtime (Chaquopy) runs `server.py` on `127.0.0.1` and handles PDF annotations, text extraction, merging, and page operations with `pypdf`. The app bundles the HTML/CSS/JS and vendored libraries, so normal PDF editing works offline without a separate computer.

## Behavior

- Native Material 3 library, PDF viewer, annotation canvas, and create/scan/import flows; the bundled full editor is used for advanced tools.
- Native annotations are saved as standard PDF annotations (`Ink` and `FreeText`) that other PDF readers can display; annotations made in the full editor are preserved.
- Generated files (saved PDFs, exports, images, text) are written to **Downloads/PDF Studio** on Android 10+; on Android 8–9 they are saved in the app's Downloads folder. PDFs saved from the full editor are also added to the in-app library.
- The Android document picker supplies files to the PDF and image open controls.
- Camera access is requested when the Scan to PDF camera is used.
- Settings include light/dark/system theme and an Android-specific **Set as default PDF app** action that opens Android's default-app settings.
- App data (library, settings, reviews, signatures, captures, encrypted cloud credentials) stays in the app's private internal storage and is removed when the app is uninstalled.

## Install

Build output: `pdf-editor/dist/PDFStudio-Android.apk`.

1. Copy the APK to an Android device (Android 8.0 / API 26 or newer).
2. Open it and allow installation from the browser/file manager when prompted.
3. Launch **PDF Studio**.

The APK supports `arm64-v8a` (current phones), `armeabi-v7a` (older 32-bit phones), and `x86_64` (emulators).

## Build

Requirements:

- JDK 17+
- Gradle 8.9+ (or use the Gradle wrapper if present)
- Android SDK with `platforms;android-35` and `build-tools;35.0.0`
- Python 3.11 (Chaquopy build Python; matches the embedded Python version)
- Internet access on the first build for Gradle and Chaquopy dependencies

```bash
export JAVA_HOME=/path/to/jdk17
export ANDROID_HOME=/path/to/android-sdk
export PDFSTUDIO_BUILD_PYTHON=/path/to/python3.11
# Optional: use a persistent release key instead of the debug key
export PDFSTUDIO_KEYSTORE=/path/to/pdfstudio-release.jks
export PDFSTUDIO_KEYSTORE_PASSWORD=...
export PDFSTUDIO_KEY_ALIAS=pdfstudio
export PDFSTUDIO_KEY_PASSWORD=...
bash android/build_android.sh
```

Gradle copies `index.html`, `capture.html`, `css/`, `js/`, `vendor/`, and the Python backend files from `pdf-editor/` into the Android build automatically, so there is no duplicate copy of the web app to maintain.

Without the `PDFSTUDIO_KEYSTORE` variables the release APK is signed with the standard Android debug key for local testing. For a release APK that can be updated in place, keep the same release keystore and credentials for future builds.

The GitHub Actions workflow `.github/workflows/build-android.yml` builds the APK on Ubuntu when Actions is available; on this account Actions is disabled, so builds can be run on a Linux runner or locally with `android/build_android.sh`.
