# PDF OP

A complete, browser-based PDF editor that runs locally. View, review, edit, create, convert, organize, compress, OCR, fill, sign, and collaborate on PDFs — no build step, no required account, and documents stay on your computer unless you use an online feature (translation, web-page conversion, or Cloud Drives).

Everything is plain HTML/CSS/JavaScript with vendored libraries, served by a small Python standard-library server that adds shared review, e-signature tracking, phone capture, and web-page fetching.

## Install as a Windows app

`dist\PDF-OP-Setup.exe` is a standard Windows installer wizard (NSIS) that installs PDF OP as a normal per-user application - no administrator rights needed. The wizard walks through:

1. **Welcome** → **Choose Install Location** (defaults to `%LOCALAPPDATA%\Programs\PDF OP`, with Browse…),
2. **Choose Components** — Desktop shortcut and Start Menu shortcut (both on by default),
3. **Installing** — copies the app, writes the uninstaller, registers it in Windows Settings → Apps → Installed apps,
4. **Finish** — with a **Launch PDF OP** checkbox.

It also adds an **Uninstall PDF OP** shortcut to the Start Menu. Uninstalling removes the app, shortcuts and registry entry, and asks whether to also delete your PDF OP data (silent uninstall keeps the data).

The installed app opens in its own native desktop window (title bar, taskbar icon, no browser tabs or address bar) using the Edge WebView2 runtime that ships with Windows 11 and current Windows 10. Only one window runs at a time — launching the shortcut again brings the open window to the front. Closing the window stops the local server and exits.

Installed-app data (shared reviews, e-signature requests, phone captures, window settings) lives in `%LOCALAPPDATA%\PDFStudio\data`.

## Portable app (Windows .exe)

`dist\PDF-OP.exe` is the same app as a self-contained portable executable - no Python or install needed. Double-click it and it:

1. starts the local PDF OP server (picks the next free port if 8765 is busy),
2. opens the app in its own native desktop window (title bar, taskbar icon, no browser tabs or address bar),
3. closing the window stops the server and exits the app.

If the WebView2 runtime is missing, the app falls back to opening in the default browser plus a small control window with **Open in Browser**, **Copy link** (plus the LAN addresses for phone capture / shared links) and **Quit**. Pass `--browser` to force that mode.

Everything is bundled inside the single executable (~29 MB). Runtime data (shared reviews, e-signature requests, phone captures, window settings) is stored in a `PDFStudio-data` folder created next to the exe, so the app is fully portable — copy the exe anywhere, and copy the `PDFStudio-data` folder alongside it to move your review/e-sign history. If the exe's folder is read-only, data falls back to `%LOCALAPPDATA%\PDFStudio\data`.

Command-line options for the exe: `--port 8765`, `--lan` (listen on your network for phone capture / LAN sharing — off by default), `--local` (bind `127.0.0.1` only — the default; no firewall prompt), `--host <addr>`, `--browser` (open in the default browser instead of the app window), `--no-browser`, `--headless` (server only; for scripts).

To rebuild the executables after changing the app, run `build_portable.bat` (needs Python + PyInstaller + pywebview, plus NSIS for the standard wizard installer - if NSIS is missing it falls back to the PyInstaller installer; outputs `dist\PDF-OP.exe` and `dist\PDF-OP-Setup.exe`).

## Linux app and packages

`build_linux.sh` builds the same app for Linux (x86_64, glibc 2.36+) using PyInstaller and packages two outputs in `dist/`:

- `PDF-OP-Linux-x86_64.tar.gz` - extract and run `./PDFStudio`. Runtime data is stored in `PDFStudio-data` beside the executable, or in `$XDG_DATA_HOME/PDFStudio/data` if the folder is read-only.
- `pdf-op_1.1.0_amd64.deb` - installs to `/opt/pdfstudio`, adds the `pdfstudio` command and a desktop entry (including `.pdf` MIME association), and stores runtime data in `$XDG_DATA_HOME/PDFStudio/data` (usually `~/.local/share/PDFStudio/data`).

The Linux desktop window uses the bundled Qt WebEngine (PySide6 + QtPy + pywebview), so the packages do not depend on system WebKit2GTK libraries. Both packages need these system libraries: `libgl1`, `libegl1`, `libxkbcommon-x11-0`, `libxcb-cursor0`, `libxcb-image0`, `libxcb-keysyms1`, `libxcb-render-util0`, `libxcb-icccm4`, `libnss3`, `libdbus-1-3` (the `.deb` declares them as dependencies). On Debian 12 / Ubuntu 24.04, install the build dependencies and run the script:

```bash
sudo apt-get install python3 python3-dev python3-pip libgl1 libegl1 libxkbcommon-x11-0 \
  libxcb-cursor0 libxcb-image0 libxcb-keysyms1 libxcb-render-util0 libxcb-icccm4 \
  libnss3 libdbus-1-3
python3 -m pip install --break-system-packages pyinstaller pywebview PySide6 QtPy pypdf cryptography
cd pdf-editor
bash build_linux.sh
```

If the Qt window cannot start, the app falls back to the default browser. The GitHub Actions workflow `.github/workflows/build-linux.yml` runs the tests, builds both packages, and smoke-tests the bundled server and native window under Xvfb.

## Android app

`android/build_android.sh` builds `pdf-editor/dist/PDF-OP-Android.apk`: a native Android WebView app (Android 8.0+, API 26+) with the web interface and a Chaquopy-embedded Python runtime running `server.py` on `127.0.0.1` inside the app. See [`../android/README.md`](../android/README.md) for requirements, signing options, and install steps.

The Android app bundles Python 3.11, `pypdf`, and `cryptography`, supports `arm64-v8a`, `armeabi-v7a`, and `x86_64`, saves exports to Downloads, uses the Android document picker for PDF/image import, and stores app data in private internal storage. It needs no desktop app or internet connection for normal editing.

## Run from source

Requires Python 3.8+ and a modern browser (Chrome, Edge, Firefox, Safari). To open the native app window from source, also install `pywebview` (`pip install pywebview`), plus `PySide6` and `QtPy` on Linux (`pip install PySide6 QtPy`).

```bash
cd pdf-editor
python app.py          # native app window (falls back to browser)
python server.py       # server only
```

Then open <http://localhost:8765/> if you started the server only.

Options:

| Flag | Effect |
| --- | --- |
| `--port 8765` | Port to listen on (default `8765`). |
| `--lan` | Listen on all interfaces (`0.0.0.0`) so a phone on the same Wi-Fi can use the QR capture page or shared review links. Off by default. |
| `--local` | Bind to `127.0.0.1` only (the default). |
| `--host <addr>` | Explicit bind address (overrides `--lan`/`--local`). |
| `PDFE_QUIET=1` | Suppress per-request logging. |

The app must be served over HTTP (not opened as a `file://` URL) so web workers, fonts, and the API work. Any static server works for the single-user editor; `server.py` is required for shared review, e-signatures, phone capture, and web-page conversion.

No internet connection is needed for normal editing. Fetching a web page in **Create → Web Page** requires the machine running `server.py` to have internet access.

## Cloudflare Pages hosting

The `pdf-editor/` folder can also be deployed as a static Cloudflare Pages site without a build step. It includes a public landing page (`home.html`), support and privacy pages, Pages route rules (`_redirects`), and response security headers (`_headers`). The root route serves the landing page; `/index.html` opens the browser editor and `/editor` redirects to it. Deploy only the static website files (`scripts/deploy_pages.sh` stages them in a clean directory) so Python sources, tests, and build outputs are not published; the script also mirrors `index.html` into the staged `editor/index.html` needed by the `/index.html` rewrite.

The hosted version supports the browser-based PDF tools, which process documents on the visitor's device. Pages does not run `server.py`, so shared reviews, e-signature requests, phone capture uploads, cloud-drive APIs, translation, web-page fetching, and server-side PDF password encryption require the local/desktop app instead.

## Features

### View & review
- Continuous, single-page, and two-page layouts; zoom, fit-width, page thumbnails, outline/bookmarks panel, search with highlighted matches, read-aloud, and accessibility toggles (high contrast, larger text).
- Annotations: highlight, underline, strikethrough, sticky notes, freehand drawing, shapes (rectangle, ellipse, line, arrow), text boxes, callouts with pointers, hyperlinks, and inserted images.
- Select, move, resize, rotate, restyle, duplicate, delete, and nudge annotations; undo/redo history (Ctrl+Z / Ctrl+Y); arrow keys nudge, Shift+arrow moves 10 pt.
- Annotations, notes, links, and bookmarks are written into the saved PDF as real PDF objects (Text, Link, and outline entries), so other PDF readers see them.

### Customize
- **One-click access:** palette button in the top bar opens **Customize & Settings** (also **More → Customize & settings**), with tabs: Appearance, Layout & defaults, Accessibility, Read aloud, Shortcuts.
- **Themes:** Light, Dark, System (follows Windows), Sepia, Midnight, Ocean, Anime — toggle Light/Dark quickly with the moon/sun button in the top bar.
- **Accent color:** eight presets (blue, indigo, violet, teal, green, rose, orange, slate) or any custom color — buttons, highlights, active tools and focus rings follow it.
- **Interface scale:** 85%–125% slider; **Compact** (tighter spacing), **Larger** text and buttons, **High contrast** mode; hide tool labels (icons only) and hide the status bar.
- **Page background:** Default, White, Dark or Sepia behind the PDF pages.
- **Defaults for new documents:** page layout (continuous, single page, two-page spread, spread with cover), zoom (fit width, fit page, 100%), startup sidebar panel, default highlight color, translation language and author name.
- Everything is saved on this computer and restored on the next launch; **Reset to defaults** brings back the stock look.

### Translate
- Select text on a PDF page (or in OCR output) → a **Translate** pill appears next to the selection → opens the Translate dialog with that text.
- Dialog: From (Auto-detect + 28 languages), To (defaults to your saved target language), **Translate**, **Swap**, **Copy result**, detected-language note; Ctrl+Enter translates.
- **OCR → Translate:** after OCR finishes, click **Translate** in the result actions to translate the recognized text.
- **More → Translate text…** opens the dialog manually. Translation runs through the local server (`/api/translate`, Google Translate endpoint with MyMemory fallback, chunked for long text) — no API key needed; requires internet.

### Create & convert
- **Create PDF** from Office files (`.docx`, `.xlsx`/`.csv`, `.pptx`), images, text/HTML, or a live web page (fetched and inlined by the local server).
- **Combine Files** merges any mix of PDFs, Office files, images, and text into one ordered PDF, optionally appending to the open document.
- **Export** the open document to Word (`.docx`), Excel (`.xlsx`), PowerPoint (`.pptx`), PNG images (`.zip`), rich text (`.rtf`), HTML, or plain text.

### Direct editing
- **Edit Text**: click any text element on the page to edit it in place. Each element (line or text run) is edited separately: the original text is removed from the PDF content stream and your replacement is written in its place — no overlay patch is left on top of the old text. The replacement uses the same font as the PDF (standard PDF fonts such as Helvetica, Times and Courier are matched exactly; embedded DejaVu fonts are reused; other fonts map to the closest match), with the original size, color and rotation preserved. Works on page content and Form XObjects, including `TJ` arrays, rotated text and multi-run lines.
- **Edit Image**: click an embedded image to replace it, crop it, resize/rotate it, or remove it. The change is applied directly to the PDF content — the original image is removed or replaced, not covered by an overlay.

### Pages
- Organize pages: reorder by drag, rotate, delete, duplicate, extract, and insert blank pages; apply changes back to the document.

### Extras
- Headers and footers with page-number tokens.
- Bates numbering.
- Watermarks (text, opacity, angle, color, tile/repeat).
- Hyperlinks and bookmarks (saved as PDF outline entries).

### Compress
- Rasterize pages to JPEG at a chosen quality/DPI, with optional grayscale. Reports the before/after size honestly, including when the result would be larger than the original.

### Scan & OCR
- Import scans from files or a phone camera, crop/rotate, and build a PDF.
- OCR with Tesseract (bundled worker, WASM core, and English language data) adds an invisible, searchable text layer over scanned pages.

### Forms & fill
- Form builder: add text fields, checkboxes, dropdowns, radio groups, and calculation fields (JavaScript expressions such as `qty * price`).
- Fill mode for completing forms; values and calculation JavaScript are saved into the PDF as AcroForm fields with a calculation order.

### Sign & e-signature tracking
- Draw or type a signature, place it on the page, and save it into the PDF.
- Send for signature: place signature and date fields, then share per-signer links (`/s/<id>?signer=<sid>`). Signers review, consent, and sign; the tracker shows status (sent / viewed / signed) and an audit trail.

### Password protection
- **Protect** button in the top bar opens the password dialog: set a password to open, an optional owner password (for permissions/removal), encryption (**AES-256** default, AES-128, RC4-128 for legacy readers) and permissions (printing, copying, editing, annotations/forms).
- Protection is applied when the PDF is built for saving — **Save**, **Save to Cloud** and **Protect & Save** all write an encrypted PDF, and further edits stay protected. The Protect button shows an active state while protection is on; reopen the dialog to change it or **Remove password**.
- Opening a password-protected PDF prompts for the password (wrong passwords are rejected with a retry). Once unlocked, the document is decrypted in memory so editing works normally, and saving re-encrypts it with the same password.
- Encryption runs locally on your computer through the local server (`pypdf` + `cryptography`); passwords are never stored or sent anywhere.

### Collaborate
- Share a review link (`/r/<id>`) for a document. Participants join with a name, add comments and threaded replies, and see annotations sync live between browsers (server-sent events).

### Capture from phone
- Scan modal shows a QR code linking to `/capture/<id>`; a phone on the same network can take a photo, which arrives in the desktop session live and can be turned into a PDF page.

### Cloud drives
- **Cloud** button in the top bar (and **Open from Cloud** on the start screen) opens the Cloud Drives browser: pick an account or folder, browse, and open a file. PDFs open directly; Word, Excel, PowerPoint, images, text and HTML files are converted to PDF on open.
- **Save to Cloud** (Cloud modal → *Save to cloud*, or the button in the document panel) builds the current PDF and writes it into the chosen cloud folder; **Upload file** copies any file from your computer into the current cloud folder; **New folder** creates a folder there.
- **Direct accounts — no desktop cloud app needed.** Click **Connect account…** and choose:
  - **WebDAV / Nextcloud** — enter the server URL (e.g. `https://your-server/remote.php/dav/files/USERNAME`), username and an app password. Works immediately; `https://` is required for non-local servers.
  - **Google Drive**, **Dropbox**, **OneDrive** — sign in through your normal browser (OAuth 2.0 Authorization Code + PKCE). The app never sees your password. These providers require a one-time OAuth client ID from the provider's developer console; the Connect dialog walks you through it with direct links and a **Copy redirect URI** button, then stores the client ID and starts sign-in. Tokens refresh automatically.
- **Synced folders** — if you already use OneDrive, Google Drive, Dropbox, iCloud Drive, Box or Nextcloud desktop sync, those folders are detected automatically and listed under *Synced folders*; **Add folder…** adds any folder or network drive (with a native folder picker).
- **Security:** OAuth tokens, client secrets and WebDAV passwords are encrypted with Windows DPAPI (per-user) on Windows, or a per-user key file (`secret.key`, permissions 0600) with Fernet on Linux when `cryptography` is installed, in `data/cloud_accounts.json`; sign-in happens in your system browser; all `/api/cloud/*` and `/oauth/*` endpoints only answer requests from this computer (loopback); OAuth flows use a random `state` and PKCE `S256` challenge, and pending flows expire.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| Ctrl+O | Open file |
| Ctrl+S | Save PDF |
| Ctrl+F | Search |
| Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) | Undo / redo |
| Ctrl+= / Ctrl+- / Ctrl+0 | Zoom in / out / fit width |
| PageUp / PageDown | Previous / next page |
| Delete / Backspace | Delete selected annotation |
| Arrow keys (Shift+arrows) | Nudge selected annotation 1 pt (10 pt) |
| Esc | Cancel tool / deselect |
| V, H, T, I, U, N, D, X, C, S, L, P, G | Select, Hand, Edit Text, Edit Image, Highlight, Note, Draw, Text, Callout, Shape, Link, Image, Signature |

## Project layout

```
index.html          Main app shell
capture.html        Phone camera capture page
server.py           Local server: static files, shared review, e-sign, capture, web proxy, SSE, cloud API
cloud_accounts.py   Direct cloud accounts: OAuth (Google Drive, Dropbox, OneDrive), WebDAV, DPAPI/Fernet token storage
app.py              App launcher (server + native app window, browser fallback); entry point for the exe/Linux binary
installer.nsi       NSIS installer script (standard setup wizard + uninstaller)
installer.py        Fallback installer / uninstaller (used when NSIS is not installed)
app.ico             Application icon (Windows)
app.png             Application icon (Linux window/desktop)
version_app.txt     Windows version metadata for PDF-OP.exe
version_setup.txt   Windows version metadata for the fallback installer
build_portable.bat  Rebuilds dist\PDF-OP.exe and dist\PDF-OP-Setup.exe (NSIS, or PyInstaller fallback)
build_linux.sh      Builds the Linux app, portable tarball and .deb package
dist/PDF-OP.exe  Self-contained portable Windows app
dist/PDF-OP-Setup.exe  Windows installer for PDF OP
android/            Android Gradle project (WebView + Chaquopy Python server) and build_android.sh
dist/PDF-OP-Android.apk  Installable Android app built by android/build_android.sh
css/app.css         Styles
js/
  utils.js          DOM helpers, formatting, image/canvas utilities
  api.js            Client for the server API
  state.js          Document state, undo/redo history, PDF save pipeline
  viewer.js         pdf.js rendering, layouts, zoom, search, read-aloud
  annotations.js    Annotation rendering, editing, properties panel
  pdftext.js        PDF content-stream analysis and in-place text/image editing engine
  edit.js           Direct text and image editing UI (element-by-element, same-font text edits)
  pages.js          Page organizer
  extras.js         Headers/footers, Bates, watermark, links, bookmarks
  create.js         Create PDF, Combine Files, file conversion
  export.js         Export to Office/image/text formats
  ocr.js            Scan import, OCR, phone capture
  forms.js          Form builder and fill mode
  sign.js           Signature pad, signing, e-signature sending and tracking
  collab.js         Shared review and live sync
  cloud.js          Cloud Drives browser (direct accounts + synced folders; connect dialog, open/save/upload)
  protect.js        PDF password protection (encrypt on save, remove password, password prompt on open)
  translate.js      Translate selected PDF/OCR text (selection pill, dialog, language list)
  ui.js             Toolbar, panels, modals, shortcuts
  app.js            Bootstrap
vendor/             pdf.js, pdf-lib, fontkit, JSZip, SheetJS, mammoth, docx, PptxGenJS,
                    html2canvas, tesseract.js, qrcode-generator, DejaVu fonts
data/               Runtime data created by the server (reviews, signatures, captures)
```

## Data & privacy

- Documents are processed in your browser and by the local server. Translation sends selected text to an online translation service; **Create → Web Page** fetches the URL you enter on the server; Cloud Drives upload/download only when you use them. Nothing else is uploaded. PDF password protection encrypts locally on this computer (the password is used only to encrypt the file and is never stored or transmitted).
- The local server stores shared-review sessions, e-signature requests, and phone captures under `data/` on this machine (or in private app storage on Android). Deleting those folders clears the history.
- Cloud Drives: connected-account tokens, client secrets and WebDAV passwords are encrypted with Windows DPAPI (bound to your Windows user) on Windows, or a per-user key file with Fernet on Linux and Android when `cryptography` is installed, in `data/cloud_accounts.json`; OAuth sign-in happens in your system browser, so PDF OP never sees your cloud password. All cloud and OAuth endpoints only answer loopback requests whose `Host` is localhost/127.0.0.1 (blocks DNS-rebinding), reject cross-origin POSTs and non-JSON bodies, and send no wildcard CORS headers, so other websites cannot read your cloud files through the local server. OAuth flows use a single-use random `state` + PKCE `S256` and expire after 15 minutes; the callback page is CSP-locked and no-referrer. WebDAV requires `https://` for non-local servers, refuses credential-in-URL and insecure or cross-host redirects, and rejects `..` paths. Disconnecting an account revokes the token at the provider (Google/Dropbox) and deletes its stored credentials. Synced-folder mode reads and writes only inside the detected or user-added folders, and uploads go through your own cloud sync app.
- The web-page converter fetches the requested URL server-side and inlines its stylesheets and images; scripts are stripped.

## Notes and limitations

- Compression works by rasterizing pages, so text becomes non-selectable in the compressed output. The UI reports the resulting size and warns when the output would be larger than the original.
- Direct text editing rewrites the PDF content stream: the original text run is removed and the replacement is drawn with the matching font. Standard PDF fonts (Helvetica, Times, Courier) and DejaVu fonts are matched exactly; other fonts (e.g. Calibri, Arial, Georgia) are mapped to the closest standard font, and text with characters outside that font's encoding falls back to an embedded DejaVu font. Text drawn as vector outlines or inside scanned images is not editable as text.
- OCR accuracy depends on scan quality; the bundled language data is English.
- E-signatures record signer consent and an audit trail (sent, viewed, signed) but are not a qualified certificate-based eIDAS/ESIGN implementation.
- Read-aloud uses the browser's speech synthesis voices, which vary by OS and browser.
- Phone capture and shared review require the other device to reach this machine on the network (same Wi-Fi or LAN); start with `--lan` to enable network binding (off by default).
- Google Drive, Dropbox and OneDrive sign-in requires your own OAuth client ID (created once in the provider's developer console — the Connect dialog shows the exact steps and redirect URI). WebDAV/Nextcloud needs no setup beyond the server URL and an app password. Google Drive access is limited to files created or opened by the app (the `drive` scope); Dropbox needs the four file/account scopes listed in the dialog.
