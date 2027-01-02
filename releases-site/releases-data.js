window.RELEASES_DATA = {
  "generatedAt": "2027-01-02T09:55:02Z",
  "repos": [
    {
      "owner": "ganidusandeepa",
      "repo": "PDF_OP",
      "releases": [
        {
          "name": "PDF OP 1.3.0",
          "tag": "v1.3.0",
          "published": "2026-12-30T11:11:21Z",
          "url": "https://github.com/ganidusandeepa/PDF_OP/releases/tag/v1.3.0",
          "prerelease": false,
          "body": "## PDF OP v1.3.0\n\nRelease of PDF OP 1.3.0 (desktop build 71, Android versionCode 1073, commit b34c0052b908) with GitHub-powered in-app updates for Windows, Linux, and Android, and every PDF OP tool running inside one Android app.\n\n### Highlights\n- **Fresh native Material 3 Expressive Android UI** — replaced the main-screen liquid glass surfaces with a clean Material 3 Expressive design: tonal surfaces and cards, chip filters, Material bottom navigation, restyled library, Tools, Settings, viewer, sheets, dialogs and onboarding, all 18 themes verified, and the New button hides while the keyboard is open; update prompts keep their liquid-glass look.\n- **Fixed Windows installer** — rebuilt `PDF-OP-Setup.exe` as the standard NSIS setup wizard, fixing the `No module named 'tkinter'` crash; the fallback installer now uses native Windows dialogs when Tk is unavailable.\n- **Fixed web and desktop themes** — glass surfaces now follow the selected theme instead of staying white, added Mint, Lavender, Arctic, Sunset, Cyber and Espresso themes to match Android, styled the remaining theme top bars, and applied the chosen theme before first paint.\n- **Material 3 Expressive Android UI** — upgraded to Material Components 1.14.0 with the Material 3 Expressive theme, Material alert dialogs across the app, and AndroidX DynamicAnimation spring press feedback on liquid-glass controls.\n- **Faster, smoother Android rendering** — Glide-powered thumbnails with request deduplication, view-recycling cancellation and bounded memory caches; page text and image analysis batched into a single bridge call; binary-search visible page range with reused draw objects for lower per-frame overhead.\n- **More reliable image handling** — AndroidX ExifInterface provides consistent photo orientation handling when creating PDFs from images.\n- **All-in-one editor in the Android app** — every tool now runs inside PDF OP: Export, Share & review, Send for signature, Comments, Accessibility and the Full Editor open in the embedded full editor, while native tools stay one tap away in the viewer and Tools grid.\n- **Reliable viewer saves** — queued save actions no longer overwrite each other, edits made while a save is running are re-saved before actions run, and save failures are reported instead of silently dropped.\n- **Accurate page targeting** — text edits, image edits, OCR, page operations and signatures now capture the page you tapped, even if you switch pages while a dialog or picker is open.\n- **Tap-to-edit works across pages** — tapping text or an image on another page now waits for that page's content data to load instead of reporting that no text or images were found.\n- **Smoother document loading** — stale load callbacks are ignored after reopening a document, and the viewer tracks the captured source file correctly.\n- **Better signature pad** — drawing no longer scrolls the dialog, cancelled touches no longer leave stray strokes, and an empty signature keeps the dialog open with a hint.\n- **Safer scanning** — scanned pages are restored after rotation, failed scans clean up temporary images, and cancelling an additional camera capture keeps the pages you already scanned.\n- **Sturdier library, onboarding and downloads** — library search/filter/sort/grid state survives rotation, sharing reports errors instead of failing silently, the Tools tour restores its step and dismisses cleanly, and progress works when a server omits Content-Length.\n- **Image-to-PDF improvements** — images are decoded one at a time with EXIF orientation applied, avoiding out-of-memory failures on large batches.\n- **Incremental Android updates** — in-app updates now download only the changed data (a few MB instead of the ~94 MB APK), apply a verified binary patch to the installed APK, and install the exact new signed package; full-APK download stays as an automatic fallback; incremental patches are served from an unlisted manifest so release pages and the website show only installable packages.\n- **Liquid glass Android update dialogs** — the reusable glass engine (live backdrop blur and refraction, pointer-following specular highlights, press glow and scaling, animated sheen and caustic light) is retained for update prompts, while the main app surfaces use clean Material 3 tonal styling.\n- **Refined Android UI details** — cleaner surfaces, a unified tool style with trailing edge fades on scrolling viewer toolbars, centered tool labels, de-nested Settings rows, compact action pills, fully expanded picker sheets, and a fixed empty-library layout that wraps text and clears the New button in every theme.\n- **Liquid glass Android update dialogs** — update prompts now render over a live blurred backdrop with a translucent liquid-glass card, specular highlights, a bright rim light and brand caustic; the redesign also includes the haloed update icon, circular progress ring with percentage in the centre, secure-update badge, version details and a clear primary action.\n- **Fixed Android translation output** — the native Translate tool now reads the translated text from the MyMemory response object instead of showing the raw JSON payload, so translated pages render as readable text.\n- **Fixed Android new-document button** — the `New` button on the Home screen now keeps its icon and label readable in every theme instead of blending into the button colour.\n- **Fixed Android library cards** — grid cards on the Home screen now show a compact `pages · size` line, so the document details no longer cut off mid-word on narrow cards.\n- **Fixed Android read-aloud state** — the viewer now tracks the speech engine's utterance progress, so the reading indicator clears when narration finishes or fails, and a failed narration no longer reports \"reading\".\n- **Modernized Android UI** — floating glass bottom navigation, ambient gradient backdrops, rounded cards and sheets, refreshed Library, Tools, Settings, viewer, dialogs and onboarding, plus accessible contrast across all themes.\n- **Automatic update checks** — PDF OP silently checks GitHub Releases on launch (throttled) and prompts when a newer build is available, with Download & install or Later. Manual checks remain in Settings → Updates.\n- **First-launch Tools tour** — a two-step animated spotlight tour introduces the Tools tab and then the tools grid, with Skip, Show me and Done actions.\n- **Android image resize & download** — resize images from the viewer with width/height and aspect-ratio lock, and download the selected image region as a JPEG.\n- **Web image download** — added Download image to the image editor actions.\n- **Android scrolling fix** — corrected continuous scroll fling direction so swipes keep momentum in the intended direction, with smooth page rendering.\n- **Animated round download bar** — circular progress rings with sweep, spin and glow animation in the Android update dialog and the web/desktop Updates pane.\n- **Check for updates in-app** — Settings → Updates reads the `continuous` release from the GitHub Releases API, verifies the SHA-256 checksum, and installs the new build.\n- **Windows** — installed builds run the new setup silently; portable builds replace `PDF-OP.exe` and restart.\n- **Linux** — portable builds swap the app folder while keeping `PDFStudio-data`; `.deb` installs update via `pkexec dpkg -i`.\n- **Android** — downloads only an incremental patch when available (falling back to the full APK) and opens the system package installer.\n- **Android package** — `com.pdfop.app`.\n- **Android themes** — 18 appearance options including Sepia, Sakura, Mint, Lavender, Arctic, Sunset, Midnight, Ocean, Nord, Forest, Ember, Royal, Anime, Cyber, and Espresso, with swatches in Settings.\n- **Native Android tools** — create, combine, cloud, customize, forms, OCR, translate, header/footer, page numbers, watermark, compress, protect/unprotect, read aloud, bookmarks, signature, export, and share run natively.\n- **Native Android text and image editing** — edit PDF text and replace, resize, rotate, download, or remove images directly in the viewer.\n- **Text-aware highlighting** — highlights snap to detected text lines, and fall back to free highlighting when no text is found.\n- **Glass UI** — frosted, Apple-style glass surfaces across the desktop app, web app, marketing site, and Android app.\n- **Continuous scrolling** — Android pages scroll as one vertical stack with fling, page tracking, and smooth rendering.\n- **Save and share** — quick save/share actions in the Android viewer with unsaved-change indicator.\n\n### Verification\n- Version: `1.3.0` (desktop build `71`, Android versionCode `1073`)\n- Commit: `b34c0052b908`\n- `PDF-OP-Setup.exe` SHA-256: `4a5daaa0dcc48ece38a1e54b715c39bf39bd00cf13676e6cac67556d35bbc96b`\n- `PDF-OP.exe` SHA-256: `7b9fef1231b9a8322a9e242cc4f3dafe55e93884e5932daa2b7ef4d05bf2fc63`\n- `PDF-OP-Linux-x86_64.tar.gz` SHA-256: `29714bbfcd2a9361d1f4d35e8acffc630e2894bcdf6bc003612bfbdd7f9adb86`\n- `pdf-op_1.3.0_amd64.deb` SHA-256: `708ef5e5e2b88d76e28895335eccb28c982f0450309aa8b8da58822fa54a2fe8`\n- `PDF-OP-Android.apk` SHA-256: `10216bdce07c07957c6a9d83dcbbb969d42be9170af84fa490c52f5d54dd74c7`\n\nVersion: 1.3.0\nBuild: 71\nAndroid-VersionCode: 1073\nCommit: b34c0052b908\nPublished: 2027-01-02T09:54:19Z\n\n\n\n",
          "assets": [
            {
              "name": "PDF-OP-Android.apk",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.3.0/PDF-OP-Android.apk",
              "downloads": 0,
              "size": 99241964
            },
            {
              "name": "PDF-OP-Linux-x86_64.tar.gz",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.3.0/PDF-OP-Linux-x86_64.tar.gz",
              "downloads": 0,
              "size": 272167435
            },
            {
              "name": "PDF-OP-Setup.exe",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.3.0/PDF-OP-Setup.exe",
              "downloads": 0,
              "size": 17617150
            },
            {
              "name": "PDF-OP.exe",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.3.0/PDF-OP.exe",
              "downloads": 0,
              "size": 21536846
            },
            {
              "name": "pdf-op_1.3.0_amd64.deb",
              "url": "https://github.com/ganidusandeepa/PDF_OP/releases/download/v1.3.0/pdf-op_1.3.0_amd64.deb",
              "downloads": 0,
              "size": 196397884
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
