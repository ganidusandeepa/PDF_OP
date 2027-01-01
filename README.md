# PDF OP

**A local-first PDF editor, converter, OCR tool, and e-signature workspace for Windows, Linux, and Android.**

PDF OP is a complete desktop app for working with PDFs. It opens in its own native desktop window and lets you view, review, edit, create, convert, organize, compress, OCR, fill, sign, protect, and collaborate on documents — with no account and no internet connection required for normal editing. Documents stay on your computer unless you use an online feature (translation, web-page conversion, or Cloud Drives).

[Open the browser editor](https://pdf-op.pages.dev/) · [Downloads and releases](https://pdf-op-releases.pages.dev/) · [Latest GitHub release](https://github.com/ganidusandeepa/PDF_OP/releases/latest) · [Full documentation](pdf-editor/README.md)

## Download

| File | Description |
| --- | --- |
| `PDF-OP-Setup.exe` | **Windows Setup** - installer for the current user (no administrator rights needed). Installs to `%LOCALAPPDATA%\Programs\PDF OP`, creates Desktop and Start Menu shortcuts, and registers an uninstaller. |
| `PDF-OP.exe` | **Windows Portable** - one-file Windows app. Runtime data is stored in a `PDFStudio-data` folder beside the exe, or in `%LOCALAPPDATA%\PDFStudio\data` if that folder is read-only. |
| `pdf-op_1.3.0_amd64.deb` | **Linux Setup** - Debian/Ubuntu package. Installs to `/opt/pdfstudio`, adds a `pdfstudio` command and a desktop entry, and stores data in `$XDG_DATA_HOME/PDFStudio/data` (usually `~/.local/share/PDFStudio/data`). |
| `PDF-OP-Linux-x86_64.tar.gz` | **Linux Portable** - app folder. Extract it, then run `./PDFStudio`. Runtime data is stored in `PDFStudio-data` beside the executable, or in `$XDG_DATA_HOME/PDFStudio/data` if that folder is read-only. |
| `PDF-OP-Android.apk` | **Android APK** — native Android app (version 1.3.0, Android 8.0+) with a Samsung Notes-style home library and PDF viewer, plus the full PDF OP editor and Python backend bundled inside, so no desktop app is needed. Exports are saved to Downloads; app data stays in private app storage. |

**Requirements:** Windows 10/11, Linux x86_64 (glibc 2.36+, e.g. Debian 12 or Ubuntu 24.04 or newer) with a desktop session, or Android 8.0+ (API 26) on `arm64-v8a`, `armeabi-v7a`, or `x86_64`. On Windows the app displays its interface in an embedded Edge WebView2 window (the WebView2 runtime is included with Windows 11 and current Windows 10) — no external browser window is opened. On Linux the native window uses the bundled Qt WebEngine; if it cannot start, the app falls back to your default browser. On Android the app is a native Material 3 app with a home library, native PDF viewer and ink/text annotation canvas, and an embedded local Python server; advanced tools open the bundled full editor. Pass `--browser` to force browser mode on Windows or Linux. The `.deb` declares the Linux runtime libraries it needs; if you use the portable tarball, install `libgl1`, `libegl1`, `libxkbcommon-x11-0`, `libxcb-cursor0`, `libxcb-image0`, `libxcb-keysyms1`, `libxcb-render-util0`, `libxcb-icccm4`, `libnss3`, and `libdbus-1-3` first. The Windows installer is currently **unsigned**, so Windows SmartScreen may show a warning until it is signed with an Authenticode certificate. The Android APK is signed and can be installed directly after allowing installs from your browser or file manager.

## Features

### View & review
- Continuous, single-page, two-page, and two-page-with-cover layouts; zoom, fit-width, fit-page, page thumbnails, and outline/bookmarks panel.
- Search with highlighted matches, read-aloud, and accessibility toggles (high contrast, larger text).
- Annotations: highlight, underline, strikethrough, sticky notes, freehand drawing, shapes (rectangle, ellipse, line, arrow), text boxes, callouts with pointers, hyperlinks, and inserted images.
- Select, move, resize, rotate, restyle, duplicate, delete, and nudge annotations; undo/redo history. Annotations, notes, links, and bookmarks are saved as real PDF objects that other readers can see.

### Edit, create & organize
- **Direct text editing** — click text on a page to edit it in place. The original text is replaced in the PDF content stream, preserving font, size, color, and rotation; standard PDF fonts and bundled DejaVu fonts are matched.
- **Direct image editing** — click an embedded image to replace, crop, resize, rotate, or remove it directly in the PDF content.
- **Create PDFs** — build PDFs from Office files (`.docx`, `.xlsx`/`.csv`, `.pptx`), images, text/HTML, or a live web page.
- **Combine files** — merge PDFs, Office files, images, and text into one ordered PDF, optionally appending to the open document.
- **Export** — save the open document as Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`), PNG images (`.zip`), rich text (`.rtf`), HTML, or plain text.
- **Pages** — reorder by drag, rotate, delete, duplicate, extract, and insert blank pages.
- **Extras** — headers and footers with page-number tokens, Bates numbering, watermarks (text, opacity, angle, color, tile/repeat), hyperlinks, and bookmarks.

### Translate
- Select text in a PDF or OCR output to open the Translate dialog for that text.
- Supports Auto-detect plus 28 languages, swap languages, copy result, and Ctrl+Enter to translate; OCR results can be translated directly. Translation uses an online service and requires internet.

### Scan & OCR
- Import scans or phone photos, crop/rotate them, and build a PDF.
- OCR with bundled Tesseract (WASM worker, English language data) adds an invisible, searchable text layer over scanned pages.

### Forms & fill
- Form builder with text fields, checkboxes, dropdowns, radio groups, and calculation fields (expressions such as `qty * price`).
- Fill mode for completing forms; field values and calculation order are saved into the PDF as AcroForm fields.

### Sign & e-signature tracking
- Draw or type a signature, place it on a page, and save it into the PDF.
- Send for signature by placing signature and date fields and sharing per-signer links. Signers review, consent, and sign; the tracker shows sent / viewed / signed status and an audit trail.

### Compress & protect
- **Compress** — rasterize pages to JPEG at a chosen quality/DPI, optionally in grayscale, with honest before/after size reporting.
- **Password protection** — set an open password, optional owner password, AES-256, AES-128, or RC4-128 encryption, and permissions for printing, copying, editing, and annotations/forms. Encryption runs locally; passwords are never stored or sent anywhere. Protected PDFs prompt for a password when opened.

### Collaborate, capture & cloud
- **Shared review** — share a review link (`/r/<id>`) where participants join with a name, add comments and threaded replies, and see annotations sync live.
- **Phone capture** — scan modal shows a QR code for `/capture/<id>`; a phone on the same network can take a photo that arrives live in the desktop session and can become a PDF page.
- **Cloud drives** — connect WebDAV/Nextcloud, Google Drive, Dropbox, or OneDrive directly (OAuth 2.0 + PKCE) or browse folders synced by your desktop cloud app. Open files, save to cloud, upload files, and create folders. OAuth tokens, client secrets, and WebDAV passwords are encrypted with Windows DPAPI, and cloud endpoints answer loopback requests only.

### Customize
- **Customize & Settings** tabs: Appearance, Layout & defaults, Accessibility, Read aloud, Shortcuts, and Updates.
- Themes (Light, Dark, System, Sepia, Sakura, Mint, Lavender, Arctic, Sunset, Midnight, Ocean, Nord, Forest, Ember, Royal, Anime, Cyber, Espresso), eight accent-color presets or a custom color, animated theme effects toggle, interface scale (85%–125%), compact/larger text, high contrast, hide tool labels/status bar, and page background options.
- Defaults for new documents (layout, zoom, startup sidebar, highlight color, translation language, author name), all saved on this computer with a reset-to-defaults option.

## Updates

PDF OP updates from GitHub Releases. Every push to `main` builds Windows, Linux, and Android packages and publishes them to the rolling `continuous` release. Installed apps read the release metadata and asset SHA-256 digests directly from the GitHub Releases API. Tagged releases (`v*`) also publish normal GitHub Releases.

- **Windows / Linux:** open **Customize & Settings → Updates** and click **Check for updates**. PDF OP compares the published build number with the installed build, downloads the package over HTTPS, verifies its SHA-256 checksum, installs it, and restarts. Installed Windows builds run the updated setup silently; portable builds replace the app executable (or folder on Linux) while keeping your `PDFStudio-data` folder; Linux `.deb` installs update through `pkexec dpkg -i`.
- **Android:** open **Settings → Updates** (or the web editor's Settings → Updates) and tap **Check for updates**. PDF OP downloads the APK to its cache, verifies SHA-256, and opens the Android package installer. Allow "install unknown apps" for PDF OP when prompted.

Android APKs must be signed with the same key across releases for in-place updates. Configure repository secrets `PDFSTUDIO_KEYSTORE_BASE64` (base64 of the PKCS12/JKS keystore), `PDFSTUDIO_KEYSTORE_PASSWORD`, `PDFSTUDIO_KEY_ALIAS`, and `PDFSTUDIO_KEY_PASSWORD` to build signed releases; without them the workflow falls back to a debug signature, which cannot update an already-installed APK signed with a different key.

## Run from source

Requires Python 3.8+. Install `pywebview` (`pip install pywebview`) to open the native desktop window from source; the standard-library server can also be run on its own.

```powershell
cd pdf-editor
python app.py          # native desktop window (browser fallback if no webview backend is available)
python server.py       # local server only
```

On Linux, install `PySide6` and `QtPy` (`pip install pywebview PySide6 QtPy`) for the native Qt WebEngine window, then run the same commands with `python3`. To build the Linux tarball and `.deb` package, see `pdf-editor/README.md`. To build the Android APK, see [`android/README.md`](android/README.md) and run `bash android/build_android.sh`.

Then open <http://localhost:8765/> if you started the server only.

### Command-line options

| Flag | Effect |
| --- | --- |
| `--port 8765` | Port to listen on (default `8765`). |
| `--lan` | Listen on all interfaces (`0.0.0.0`) for phone capture and shared links on your network. Off by default. |
| `--local` | Bind to `127.0.0.1` only (the default). |
| `--host <addr>` | Explicit bind address (overrides `--lan`/`--local`). |
| `--browser` | Open in the default browser instead of the app window. |
| `--no-browser` | Do not open a browser automatically. |
| `--headless` | Run the server only (no window, no browser). |
| `PDFE_QUIET=1` | Suppress per-request logging. |

## Privacy & security

- **Local by default** — the server and desktop app bind to `127.0.0.1`; LAN access is opt-in with `--lan`.
- **Online features only when used** — translation sends selected text to an online translation service, web-page conversion fetches the URL you enter, and Cloud Drives upload or download only when you use them. Nothing else is uploaded.
- **Local data** - shared reviews, e-signature requests, phone captures, and cloud account data live under `data/` (or `%LOCALAPPDATA%\PDFStudio\data` for installed Windows builds, `$XDG_DATA_HOME/PDFStudio/data` on Linux, and private app storage on Android). Cloud tokens, client secrets, and WebDAV passwords are encrypted with Windows DPAPI on Windows, or a per-user key file (`secret.key`, permissions 0600) with Fernet on Linux and Android.
- **Hardening** — input validation and path containment, SSRF protection for URL fetching, allowlist HTML sanitization and a strict Content Security Policy, per-signer e-signature tokens, Host/Origin/JSON request checks, and a safe form-calculation parser.
- **Upgrading from pre-1.0.0 source builds** — e-signature links created without a signer token must be recreated and resent.

Run the security regression suite from `pdf-editor/`:

```powershell
python -m unittest discover -s tests -v
```

See [`pdf-editor/SECURITY_FIXES.md`](pdf-editor/SECURITY_FIXES.md) for the full list of fixes and how they were verified.

## Project layout

- `pdf-editor/` - application source: local server (`server.py`), launcher (`app.py`), web UI (`index.html`, `js/`, `css/`), vendored libraries, tests, and Windows/Linux build files (`build_portable.bat`, `build_linux.sh`).
- `android/` - Android Gradle project (native Material 3 app + Chaquopy embedded Python server) and `build_android.sh`.
- `.github/workflows/build-linux.yml` and `.github/workflows/build-android.yml` - CI workflows that test and package the Linux and Android builds.
- `pdf-editor/README.md` - full feature documentation, keyboard shortcuts, architecture, and limitations.
- `pdf-editor/dist/` - built binaries (`PDF-OP-Setup.exe` and `PDF-OP.exe` for Windows, `PDF-OP-Android.apk` for Android; Linux tarball and `.deb` built by the Linux script).
- `pdf-editor/tests/` - Python `unittest` security regression tests.

The UI is built with plain HTML/CSS/JavaScript and vendored libraries (pdf.js, pdf-lib, Tesseract.js, and others), served by a Python standard-library local server. The desktop launcher uses `pywebview` with Edge WebView2 on Windows and Qt WebEngine on Linux; builds are packaged with PyInstaller. The Android app uses native Android views (Material 3) for the library, viewer, and annotation canvas, a WebView hosting the bundled full editor for advanced tools, and an embedded Chaquopy Python runtime.

## Notes & limitations

- Compression works by rasterizing pages, so text in compressed output is no longer selectable.
- Direct text editing matches standard PDF fonts and bundled DejaVu fonts; other fonts map to the closest standard font.
- OCR language data is English; accuracy depends on scan quality.
- E-signatures record consent and an audit trail but are not a qualified certificate-based eIDAS/ESIGN implementation.
- Phone capture and shared review links over a network require starting the app with `--lan`.
- Google Drive, Dropbox, and OneDrive sign-in requires your own OAuth client ID, created once in the provider's developer console; the Connect dialog shows the steps and redirect URI.
