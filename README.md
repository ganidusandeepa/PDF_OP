# PDF Studio

**A local-first PDF editor, converter, OCR tool, and e-signature workspace for Windows.**

PDF Studio combines a complete browser-based PDF workbench with a small local Python server and a native desktop window (via WebView2). View, review, edit, create, convert, organize, compress, OCR, fill, sign, and collaborate on PDFs — with no account and no build step. Documents stay on your computer unless you use an online feature (translation, web-page conversion, or Cloud Drives).

[Download the latest release](https://github.com/Pramudithapasanjith/PDF_Studio/releases/latest) · [Full documentation](pdf-editor/README.md)

## Download

| File | Description |
| --- | --- |
| `PDFStudio-Setup.exe` | Windows setup installer for the current user (no administrator rights needed). Installs to `%LOCALAPPDATA%\Programs\PDF Studio`, creates Desktop and Start Menu shortcuts, and registers an uninstaller. |
| `PDFStudio.exe` | Portable one-file app. Runtime data is stored in a `PDFStudio-data` folder beside the exe, or in `%LOCALAPPDATA%\PDFStudio\data` if that folder is read-only. |

Requirements: Windows 10/11 with the Edge WebView2 runtime (the app falls back to your default browser if it is missing). Both binaries are currently **unsigned**, so Windows SmartScreen may show a warning until they are signed with an Authenticode certificate.

## Features

- **View & review** — continuous, single-page, and two-page layouts; zoom, thumbnails, bookmarks, search with highlighting, read-aloud, and accessibility options. Add highlights, underlines, notes, freehand drawings, shapes, callouts, links, and images, and save them as real PDF objects.
- **Edit & organize** — edit text and images directly in the PDF, reorder/rotate/delete/duplicate/extract pages, add headers and footers, Bates numbering, watermarks, links, and bookmarks.
- **Create & convert** — create PDFs from Office files, images, text/HTML, or a live web page; combine multiple files; export to Word, Excel, PowerPoint, images, RTF, HTML, or plain text.
- **Scan & OCR** — import scans, build PDFs from phone photos, and add a searchable text layer with bundled Tesseract OCR (English).
- **Forms & fill** — build forms with text fields, checkboxes, dropdowns, radio groups, and calculation fields; fill forms and save AcroForm values into the PDF.
- **Sign & e-signature tracking** — draw or type a signature and save it into the PDF; send per-signer links with status tracking (sent / viewed / signed) and an audit trail.
- **Compress & protect** — rasterizing compression, plus AES-256, AES-128, and RC4-128 password protection with permissions.
- **Translate** — translate selected PDF or OCR text through an online translation service.
- **Cloud drives** — connect WebDAV/Nextcloud, Google Drive, Dropbox, or OneDrive directly, or browse folders synced by your desktop cloud app. Tokens and passwords are encrypted with Windows DPAPI.
- **Customize** — themes (Light, Dark, System, Sepia, Midnight, Ocean), accent colors, interface scale, accessibility options, layout defaults, and keyboard shortcuts.

## Run from source

Requires Python 3.8+ and a modern browser. Install `pywebview` (`pip install pywebview`) to open the native app window from source.

```powershell
cd pdf-editor
python app.py          # native app window (falls back to browser)
python server.py       # local server only
```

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
- **Local data** — shared reviews, e-signature requests, phone captures, and cloud account data live under `data/` (or `%LOCALAPPDATA%\PDFStudio\data` for installed builds). Cloud tokens, client secrets, and WebDAV passwords are encrypted with Windows DPAPI.
- **Hardening** — input validation and path containment, SSRF protection for URL fetching, allowlist HTML sanitization and a strict Content Security Policy, per-signer e-signature tokens, Host/Origin/JSON request checks, and a safe form-calculation parser.
- **Upgrading from pre-1.0.0 source builds** — e-signature links created without a signer token must be recreated and resent.

Run the security regression suite from `pdf-editor/`:

```powershell
python -m unittest discover -s tests -v
```

See [`pdf-editor/SECURITY_FIXES.md`](pdf-editor/SECURITY_FIXES.md) for the full list of fixes and how they were verified.

## Project layout

- `pdf-editor/` — application source: local server (`server.py`), launcher (`app.py`), web UI (`index.html`, `js/`, `css/`), vendored libraries, tests, and Windows build files.
- `pdf-editor/README.md` — full feature documentation, keyboard shortcuts, architecture, and limitations.
- `pdf-editor/dist/` — built Windows binaries (`PDFStudio-Setup.exe` and `PDFStudio.exe`).
- `pdf-editor/tests/` — Python `unittest` security regression tests.

## Notes & limitations

- Compression works by rasterizing pages, so text in compressed output is no longer selectable.
- Direct text editing matches standard PDF fonts and bundled DejaVu fonts; other fonts map to the closest standard font.
- OCR language data is English; accuracy depends on scan quality.
- E-signatures record consent and an audit trail but are not a qualified certificate-based eIDAS/ESIGN implementation.
- Phone capture and shared review links over a network require starting the app with `--lan`.
- Google Drive, Dropbox, and OneDrive sign-in requires your own OAuth client ID, created once in the provider's developer console; the Connect dialog shows the steps and redirect URI.
