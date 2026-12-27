# Security fixes applied

Fixes applied to this source copy for the issues found in the PDF Studio installer review.

## Fixed

1. **Path traversal / arbitrary `.json` read**
   - Central ID/extension validation and containment checks in `server.py` (`store_path` and callers).
   - Static file serving now uses `realpath` + `commonpath` containment (`serve_static`).
2. **SSRF via `/api/proxy`**
   - `_validate_public_url()` allows only public `http(s)` URLs, rejects credentials, loopback/private/link-local/reserved IPs, and re-validates redirect targets.
3. **XSS in HTML → PDF conversion**
   - Client-side allowlist HTML sanitizer in `js/create.js` (`sanitizeHtml`) used before any untrusted HTML enters the live DOM.
   - Static CSP added (`script-src 'self'`, no inline script) and inline scripts moved to `js/base.js` / `js/capture.js`.
   - Form calculation evaluator in `js/state.js` replaced with a safe arithmetic parser (no `new Function`).
4. **Network exposure & CSRF**
   - Default bind changed from `0.0.0.0` to `127.0.0.1`; LAN mode is now opt-in with `--lan` (`--local` remains accepted as the default).
   - `/api/info` and `/api/health` only report LAN addresses when actually listening on LAN.
   - API requests validate Host (blocks DNS rebinding) and mutating requests require same-origin `Origin` (when present) and `application/json`.
5. **E-signature authorization**
   - Each signer gets a random private `token` in their link (`/s/<request>?signer=<id>&token=...`).
   - `/view` and `/sign` require the matching signer token; tokens are never returned by GET/SSE/responses.
   - Audit client IP comes from the socket, ignoring spoofable `X-Forwarded-For`.
   - Old signing links without a token must be recreated/re-sent.
6. **Privacy documentation**
   - README updated to describe online translation, web-page fetching, and Cloud Drives accurately, and documents `--lan`.

## Changed files

- `server.py`
- `app.py`
- `capture.html`, `index.html`
- `js/api.js`, `js/app.js`, `js/capture.js` (new), `js/base.js` (new), `js/create.js`, `js/ocr.js`, `js/sign.js`, `js/state.js`
- `README.md`
- `tests/test_security.py` (new)

## Verification

Run from this folder:

```powershell
py -3 -m py_compile server.py app.py cloud_accounts.py default_app.py tests\test_security.py
py -3 -m unittest discover -s tests -v
```

Browser checks performed with headless Edge against the local server:
- page boots with strict CSP;
- inline script and inline event handler injection are blocked;
- sanitized HTML neutralizes `<img/src=x/onerror>`, `<svg/onload>`, `<script>`, `javascript:` URLs, and `@import`;
- HTML → PDF conversion still produces a valid `%PDF` without executing injected code;
- form calculation evaluator returns expected values and ignores code injection.

## Not done here

- Original source path was left untouched (lane restriction). Copy the changed files above into your source tree.
- The Windows installer/exe was not rebuilt. Rebuild with the original `build_portable.bat` on a machine with NSIS to produce the per-user `PDFStudio-Setup.exe`. Code signing still requires your own Authenticode certificate.
