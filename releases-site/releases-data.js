window.RELEASES_DATA = {
  "generatedAt": "2026-12-30T11:14:08Z",
  "repos": [
    {
      "owner": "ganidusandeepa",
      "repo": "PDF_OP",
      "releases": [
        {
          "name": "PDF OP v1.3.0",
          "tag": "v1.3.0",
          "published": "2026-12-30T11:11:21Z",
          "url": "https://github.com/ganidusandeepa/PDF_OP/releases/tag/v1.3.0",
          "prerelease": false,
          "body": "## PDF OP v1.3.0\n\nRelease of PDF OP 1.3.0 (build 30 / Android versionCode 1030) with GitHub-powered in-app updates for Windows, Linux, and Android.\n\n### Highlights\n- **Check for updates in-app** — Settings → Updates checks the `continuous` release on GitHub, verifies the SHA-256 checksum, and installs the new build.\n- **Windows** — installed builds run the new setup silently; portable builds replace `PDF-OP.exe` and restart.\n- **Linux** — portable builds swap the app folder while keeping `PDFStudio-data`; `.deb` installs update via `pkexec dpkg -i`.\n- **Android** — downloads the new APK and opens the system package installer.\n- **Release assets** — Windows setup and portable, Linux tarball and `.deb`, Android APK, plus per-platform update manifests (`update-windows.json`, `update-linux.json`, `update-android.json`).\n\n### Verification\n- Version: `1.3.0` (desktop build `30`, Android versionCode `1030`)\n- Commit: `b2ba959105d8`\n- `PDF-OP-Setup.exe` SHA-256: `5104e531e1f707f483be40034d6f44215093e06a516bf6c9cc8a1c6f8c7a2ffe`\n- `PDF-OP.exe` SHA-256: `b2c3750f80cf09a19a670de5578ae80dae3d99e07d6157501e56efeaad8b4fb2`\n- `PDF-OP-Linux-x86_64.tar.gz` SHA-256: `e85f81664deaa9e99240b059aaffcfd84e8be3903680d9196e7be0664e1d9297`\n- `pdf-op_1.3.0_amd64.deb` SHA-256: `5129d916bafc7d5af15bf7b710f89b81c6c3759e4d8d32470cd5baab3a898dc7`\n- `PDF-OP-Android.apk` SHA-256: `565a80398ea59cbbf2ab7749b5da1aadb098406c32337e9aefa293d29a34c1d6`\n",
          "assets": [
            {
              "name": "PDF-OP-Setup.exe",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.3.0/PDF-OP-Setup.exe",
              "downloads": 0,
              "size": 28182486
            },
            {
              "name": "PDF-OP.exe",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.3.0/PDF-OP.exe",
              "downloads": 0,
              "size": 21528012
            },
            {
              "name": "PDF-OP-Linux-x86_64.tar.gz",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.3.0/PDF-OP-Linux-x86_64.tar.gz",
              "downloads": 0,
              "size": 272131282
            },
            {
              "name": "pdf-op_1.3.0_amd64.deb",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.3.0/pdf-op_1.3.0_amd64.deb",
              "downloads": 0,
              "size": 196395216
            },
            {
              "name": "PDF-OP-Android.apk",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.3.0/PDF-OP-Android.apk",
              "downloads": 0,
              "size": 66248175
            }
          ]
        },
        {
          "name": "PDF OP v1.2.0",
          "tag": "v1.2.0",
          "published": "2026-12-29T11:03:21Z",
          "url": "https://github.com/ganidusandeepa/PDF_OP/releases/tag/v1.2.0",
          "prerelease": false,
          "body": "## PDF OP v1.2.0\n\nAndroid release of PDF OP with native text and image editing, release signing, and refreshed visuals.\n\n### Highlights\n- **Native Edit Text and Edit Images** — edit PDF text and replace, crop, resize & rotate, or remove images without opening the web editor.\n- **PDF OP branding** — the app is now named PDF OP.\n- **Appearance controls** — choose System default, Light, or Dark theme.\n- **Cloud drive fixes** — desktop-only synced-folder providers are filtered out on Android, and sign-in uses the native OAuth flow.\n- **Updated tool icons** and smoother continuous scrolling.\n- **Release-signed APK** — RSA 4096 signing with R8 minification and resource shrinking.\n\n### Downloads\n- **Android APK** (`PDF-OP-Android.apk`) — Android 8.0+ (API 26+), 63.4 MB. Direct download is hosted on Cloudflare.\n\n### Verification\n- Version: `1.2.0` (versionCode `3`)\n- Signer: `CN=PDF OP, OU=Mobile, O=PDF OP, L=Colombo, ST=Western, C=LK`\n- `PDF-OP-Android.apk` SHA-256: `3d272660e37edcca31664daebfb9a7678eb2198d68076143cd8d143fe4ba05c9`\n",
          "assets": [
            {
              "name": "PDF-OP-Android.apk",
              "url": "https://pdf-op-downloads.ganidusandeepaa8.workers.dev/v1.2.0/PDF-OP-Android.apk",
              "downloads": 0,
              "size": 63398192
            }
          ]
        },
        {
          "name": "PDF OP v1.1.0",
          "tag": "v1.1.0",
          "published": "2026-12-27T14:28:56Z",
          "url": "https://github.com/ganidusandeepa/PDF_OP/releases/tag/v1.1.0",
          "prerelease": false,
          "body": "## PDF OP v1.1.0\n\nWindows build of PDF OP 1.1.0 from `main` (`6feb59b`), including the selectable Anime theme, the custom Windows title bar with window controls, and the updated native Android app.\n\n### What's new\n- **Custom Windows title bar** — the native title bar is replaced with an in-app title bar and custom minimize / maximize / close controls, double-click-to-maximize on the drag region, and top-edge resize handling.\n- **Anime theme** — selectable in Settings → Appearance (dark purple/pink palette) and persisted across restarts.\n- **Native Android app** — rebuilt as a native Material 3 PDF editor with home library, native PDF viewer, and ink/text annotation canvas.\n- **Windows build fixes** — `build_portable.bat` keeps the branded NSIS setup wizard instead of overwriting it with the fallback installer, and the Windows smoke test verifies the Anime theme and custom title bar assets in the bundled JS and CSS.\n- Version bumped to 1.1.0.\n\n### Assets\n- **Windows Setup** (`PDF-OP-Setup.exe`) — branded NSIS Modern UI setup wizard. Installs per-user to `%LOCALAPPDATA%\\Programs\\PDF OP`, creates Desktop and Start Menu shortcuts, and registers an uninstaller.\n- **Windows Portable** (`PDF-OP.exe`) — one-file portable Windows app.\n\n### Verification\n- Unit tests: 6 passed.\n- Headless smoke test on Windows 11 and locally: `/api/health` returned 200, index page OK, Anime theme present in bundled JS and CSS, `/js/window.js` served with `native-window` and window control handlers, `win-controls` present in `index.html` and CSS.\n- SHA-256:\n  - `PDF-OP.exe` — `1d6a6776a527260003516ff8923a418a29e876413340575ce4d808b7c6cfc580`\n  - `PDF-OP-Setup.exe` — `250b8f4a7e11997a076fcb8d48415ae4570fb26e68c7d5dc26be9fb9e8293593`\n\nThe Windows executables are unsigned, so Windows SmartScreen may show a warning.\n",
          "assets": [
            {
              "name": "PDF-OP-Setup.exe",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.1.0/PDF-OP-Setup.exe",
              "downloads": 0,
              "size": 20541190
            },
            {
              "name": "PDF-OP.exe",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.1.0/PDF-OP.exe",
              "downloads": 0,
              "size": 25698253
            }
          ]
        },
        {
          "name": "PDF OP v1.0.0",
          "tag": "v1.0.0",
          "published": "2026-12-27T05:07:26Z",
          "url": "https://github.com/ganidusandeepa/PDF_OP/releases/tag/v1.0.0",
          "prerelease": false,
          "body": "## PDF OP v1.0.0\n\nFirst public release of PDF OP for Windows, Linux, and Android, including the security hardening from the source review.\n\n### Highlights\n- Path traversal protection for stored documents, signatures, captures, and static files\n- SSRF protection for web page import/proxy (public http/https URLs only, redirects re-validated)\n- Allowlist HTML sanitization and strict Content Security Policy for HTML-to-PDF conversion\n- Safe form-calculation parser (no dynamic code execution)\n- Server binds to `127.0.0.1` by default; LAN/phone capture is opt-in with `--lan`\n- Per-signer tokens required for e-signature view/sign links; audit IPs come from the socket\n- README updated to describe network/privacy behavior accurately\n\n### Assets\n- **Windows Setup** (`PDF-OP-Setup.exe`) — branded Windows setup wizard (NSIS Modern UI) with custom PDF OP artwork: Welcome, Install Location, Components (Desktop and Start Menu shortcuts), Installing, and Finish with a **Launch PDF OP** checkbox. Installs per-user to `%LOCALAPPDATA%\\Programs\\PDF OP` and registers an uninstaller.\n- **Windows Portable** (`PDF-OP.exe`) — portable one-file Windows app.\n- **Linux Setup** (`pdf-op_1.0.0_amd64.deb`) — Debian/Ubuntu package. Installs to `/opt/pdfstudio`, adds a `pdfstudio` command and desktop entry, and stores data in `$XDG_DATA_HOME/PDFStudio/data` (usually `~/.local/share/PDFStudio/data`).\n- **Linux Portable** (`PDF-OP-Linux-x86_64.tar.gz`) — portable Linux app folder (x86_64). Extract it and run `./PDFStudio`. Runtime data is stored in `PDFStudio-data` beside the executable, or in `$XDG_DATA_HOME/PDFStudio/data` if that folder is read-only.\n- **Android APK** (`PDF-OP-Android.apk`) - native Android app (version 1.1.0, Android 8.0+, API 26+) with a Samsung Notes-style Material 3 interface: home library with thumbnails, search, sort, favorites and file actions; native PDF viewer with pen, highlighter, eraser, text notes, undo/redo, text search and page tools (rotate, reorder, duplicate, delete, add blank); create, scan and import flows; and the full PDF OP web editor bundled for advanced tools (OCR, translate, forms, protect, watermark, compress, e-sign and more). Supports `arm64-v8a`, `armeabi-v7a`, and `x86_64`; exports save to Downloads and app data stays in private app storage.\n\n### Linux requirements\n- Linux x86_64 with glibc 2.36+ (for example Debian 12 or Ubuntu 24.04 or newer) and a desktop session.\n- The `.deb` declares its runtime library dependencies. For the portable tarball, install `libgl1`, `libegl1`, `libxkbcommon-x11-0`, `libxcb-cursor0`, `libxcb-image0`, `libxcb-keysyms1`, `libxcb-render-util0`, `libxcb-icccm4`, `libnss3`, and `libdbus-1-3`.\n- The native Linux window uses bundled Qt WebEngine and falls back to the default browser if it cannot start; pass `--browser` to force browser mode.\n\n### Android requirements\n- Android 8.0+ (API 26) on `arm64-v8a`, `armeabi-v7a`, or `x86_64`. Allow installation from your browser or file manager the first time you open the APK. Version 1.1.0 replaces the earlier WebView-only build with the native app.\n- No desktop app or internet connection is required for normal editing; translation, web-page import, and Cloud Drives need internet when used.\n\n### Notes\n- Windows binaries are unsigned; Windows SmartScreen may show a warning until signed with an Authenticode certificate. The Linux packages are also unsigned. The Android APK is release-signed using APK Signature Scheme v2.\n- E-signature links created before this release (without a signer token) must be recreated and resent.\n- `PDF-OP-Setup.exe` SHA-256: `9C66C3CBE4D973E1C76B0165AF8EBCBC59D7D6DAD35C49685F455343091C5C02`\n- `PDF-OP.exe` SHA-256: `CA2AA60A2366D05759A94B29855DAF6015E35CD45E977B1866C0CA84C2E50171`\n- `PDF-OP-Linux-x86_64.tar.gz` SHA-256: `f9a960a9a6fd0787bde7a8d80fe46b846994967ced9f252caf4651b8fc7efd53`\n- `pdf-op_1.0.0_amd64.deb` SHA-256: `477184aba09eadc303454ba6ea20f9aff02650f653f6d90955e36be6250c79ad`\n- `PDF-OP-Android.apk` SHA-256: `87dd8a1da54ec3e2a555ff1835f210e785bf9c270a7e560eb1b5c4971df53dfc`\n",
          "assets": [
            {
              "name": "PDF-OP-Android.apk",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.0.0/PDF-OP-Android.apk",
              "downloads": 0,
              "size": 66197454
            },
            {
              "name": "PDF-OP-Linux-x86_64.tar.gz",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.0.0/PDF-OP-Linux-x86_64.tar.gz",
              "downloads": 0,
              "size": 255309231
            },
            {
              "name": "PDF-OP-Setup.exe",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.0.0/PDF-OP-Setup.exe",
              "downloads": 0,
              "size": 31270778
            },
            {
              "name": "PDF-OP.exe",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.0.0/PDF-OP.exe",
              "downloads": 0,
              "size": 40078271
            },
            {
              "name": "pdf-op_1.0.0_amd64.deb",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.0.0/pdf-op_1.0.0_amd64.deb",
              "downloads": 0,
              "size": 184728424
            }
          ]
        }
      ],
      "error": null
    }
  ]
};
