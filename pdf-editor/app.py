#!/usr/bin/env python3
"""PDF Studio portable app launcher.

Starts the local PDF Studio server and opens the app in its own native
window (pywebview / Edge WebView2). Falls back to the default browser plus a
small control window when the native webview is unavailable.

Frozen with PyInstaller this becomes PDFStudio.exe.
"""

import argparse
import os
import socket
import sys
import threading
import time
import webbrowser

import server


def _set_app_id():
    try:
        import ctypes
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("PDFStudio.App")
    except Exception:
        pass


def _focus_existing_window():
    try:
        import ctypes
        from ctypes import wintypes
        user32 = ctypes.windll.user32
        found = []

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def cb(hwnd, lparam):
            if user32.IsWindowVisible(hwnd):
                n = user32.GetWindowTextLengthW(hwnd)
                if n:
                    buf = ctypes.create_unicode_buffer(n + 1)
                    user32.GetWindowTextW(hwnd, buf, n + 1)
                    if buf.value == "PDF Studio":
                        found.append(hwnd)
            return True

        user32.EnumWindows(cb, 0)
        if found:
            hwnd = found[0]
            user32.ShowWindow(hwnd, 9)
            user32.SetForegroundWindow(hwnd)
            return True
    except Exception:
        pass
    return False


def _already_running():
    if not getattr(sys, "frozen", False):
        return False
    try:
        import ctypes
        kernel32 = ctypes.windll.kernel32
        kernel32.CreateMutexW.restype = ctypes.c_void_p
        kernel32.CreateMutexW.argtypes = [ctypes.c_void_p, ctypes.c_bool, ctypes.c_wchar_p]
        handle = kernel32.CreateMutexW(None, False, "Local\\PDFStudio_SingleInstance")
        if not handle:
            return False
        if kernel32.GetLastError() == 183:
            _focus_existing_window()
            return True
    except Exception:
        pass
    return False


def _forward_open(path):
    try:
        import json
        import urllib.request
        port = 8765
        try:
            with open(os.path.join(server.DATA, "port.txt"), "r", encoding="utf-8") as f:
                port = int(f.read().strip() or "8765")
        except Exception:
            pass
        data = json.dumps({"path": path}).encode("utf-8")
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/open-file",
            data=data,
            headers={"Content-Type": "application/json", "Origin": f"http://127.0.0.1:{port}"},
        )
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(req, timeout=3) as r:
            r.read()
        return True
    except Exception:
        return False


def port_in_use(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.3):
            return True
    except OSError:
        return False


def find_free_port(start):
    for port in range(start, start + 50):
        if port_in_use(port):
            continue
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    return 0


def _install_permission_hook():
    try:
        from webview.platforms import edgechromium
        from Microsoft.Web.WebView2.Core import CoreWebView2PermissionKind, CoreWebView2PermissionState
    except Exception:
        return
    original = edgechromium.EdgeChrome.on_webview_ready
    original_download = edgechromium.EdgeChrome.on_download_starting

    def patched_download(self, sender, args):
        original_download(self, sender, args)
        try:
            args.Handled = True
        except Exception:
            pass

    edgechromium.EdgeChrome.on_download_starting = patched_download

    def patched(self, sender, args):
        original(self, sender, args)
        try:
            if not args.IsSuccess:
                return

            def on_permission(s, a):
                try:
                    if a.PermissionKind == CoreWebView2PermissionKind.MultipleAutomaticDownloads:
                        a.State = CoreWebView2PermissionState.Allow
                except Exception:
                    pass

            sender.CoreWebView2.PermissionRequested += on_permission
        except Exception:
            pass

    edgechromium.EdgeChrome.on_webview_ready = patched


def run_native_window(url, icon_path, storage_path):
    if sys.platform.startswith("linux"):
        # Bundled QtWebEngine cannot use the setuid sandbox; allow unprivileged
        # user namespaces are also restricted on newer Ubuntu releases.
        os.environ.setdefault("QTWEBENGINE_DISABLE_SANDBOX", "1")
    import webview

    webview.settings["ALLOW_DOWNLOADS"] = True
    debug_port = os.environ.get("PDFSTUDIO_DEBUG_PORT")
    if debug_port:
        try:
            webview.settings["REMOTE_DEBUGGING_PORT"] = int(debug_port)
        except ValueError:
            pass
    _install_permission_hook()

    webview.create_window(
        "PDF Studio",
        url,
        width=1440,
        height=920,
        min_size=(1024, 700),
        background_color="#f1f5f9",
        text_select=True,
    )
    kwargs = {"private_mode": False, "storage_path": storage_path}
    if sys.platform.startswith("linux"):
        kwargs["gui"] = "qt"
    if icon_path and os.path.isfile(icon_path):
        kwargs["icon"] = icon_path
    webview.start(**kwargs)


def run_browser_control(url, lan):
    try:
        import tkinter as tk
    except Exception:
        print(f"PDF Studio running at {url}")
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
        return

    root = tk.Tk()
    root.title("PDF Studio")
    root.geometry("430x250")
    root.resizable(False, False)
    try:
        root.iconbitmap(default=os.path.join(server.ROOT, "app.ico"))
    except Exception:
        pass

    frame = tk.Frame(root, padx=18, pady=16)
    frame.pack(fill="both", expand=True)
    tk.Label(frame, text="PDF Studio is running", font=("Segoe UI", 14, "bold")).pack(anchor="w")
    tk.Label(frame, text="Open the app in your browser:", font=("Segoe UI", 9)).pack(anchor="w", pady=(8, 2))
    url_var = tk.StringVar(value=url)
    entry = tk.Entry(frame, textvariable=url_var, font=("Consolas", 10), state="readonly", readonlybackground="#f1f5f9", relief="flat")
    entry.pack(fill="x", pady=(0, 10))
    if lan:
        tk.Label(frame, text="Phone capture / shared links on this network:", font=("Segoe UI", 9)).pack(anchor="w")
        tk.Label(frame, text="\n".join(lan), font=("Consolas", 9), fg="#334155", justify="left").pack(anchor="w", pady=(0, 8))
    else:
        tk.Label(frame, text="Local only — phone capture and LAN sharing are off.", font=("Segoe UI", 9), fg="#64748b").pack(anchor="w", pady=(0, 8))

    btns = tk.Frame(frame)
    btns.pack(fill="x", pady=(8, 0))

    def open_browser():
        try:
            webbrowser.open(url)
        except Exception:
            pass

    def copy_link():
        try:
            root.clipboard_clear()
            root.clipboard_append(url)
            root.update()
            copy_btn.config(text="Copied!")
            root.after(1200, lambda: copy_btn.config(text="Copy link"))
        except Exception:
            pass

    def quit_app():
        root.destroy()

    tk.Button(btns, text="Open in Browser", command=open_browser, width=16).pack(side="left")
    copy_btn = tk.Button(btns, text="Copy link", command=copy_link, width=10)
    copy_btn.pack(side="left", padx=6)
    tk.Button(btns, text="Quit", command=quit_app, width=8).pack(side="right")

    root.protocol("WM_DELETE_WINDOW", quit_app)
    root.mainloop()


def main():
    ap = argparse.ArgumentParser(description="PDF Studio portable app")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--local", action="store_true", help="bind to 127.0.0.1 only (the default)")
    ap.add_argument("--lan", action="store_true", help="listen on your network for phone capture / shared links")
    ap.add_argument("--host", default=None, help="explicit bind address (overrides --lan/--local)")
    ap.add_argument("--browser", action="store_true", help="open in the default browser instead of the app window")
    ap.add_argument("--no-browser", action="store_true", help="do not open the browser in --browser mode")
    ap.add_argument("--headless", action="store_true", help="run the server only (no window, no browser)")
    ap.add_argument("file", nargs="?", default=None, help="PDF file to open")
    args = ap.parse_args()

    _set_app_id()
    target = None
    if args.file:
        try:
            candidate = os.path.abspath(args.file)
            if os.path.isfile(candidate):
                target = candidate
        except Exception:
            target = None
    if not args.headless and not args.browser and _already_running():
        if target:
            _forward_open(target)
        return
    if target:
        server.set_pending_open(target)

    if not args.browser and not args.headless:
        os.environ["PDFSTUDIO_NATIVE"] = "1"
    host = args.host or ("0.0.0.0" if args.lan else "127.0.0.1")
    port = args.port
    if port_in_use(port):
        port = find_free_port(port + 1)
    try:
        httpd = server.make_server(host, port)
    except OSError:
        port = find_free_port(port + 1)
        httpd = server.make_server(host, port)

    actual_port = httpd.server_address[1]
    url = f"http://localhost:{actual_port}/"
    lan = [f"http://{ip}:{actual_port}/" for ip in server.lan_ips()] if host == "0.0.0.0" else []

    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    try:
        with open(os.path.join(server.DATA, "port.txt"), "w", encoding="utf-8") as f:
            f.write(str(actual_port))
    except Exception:
        pass

    if args.headless:
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
        httpd.shutdown()
        return

    icon_path = os.path.join(server.ROOT, "app.png" if os.name != "nt" else "app.ico")
    storage_path = os.path.join(server.DATA, "webview")

    if not args.browser:
        try:
            run_native_window(url, icon_path, storage_path)
            httpd.shutdown()
            return
        except Exception as e:
            sys.stderr.write(f"native window failed, falling back to browser: {e}\n")

    if not args.no_browser:
        try:
            webbrowser.open(url)
        except Exception:
            pass
    run_browser_control(url, lan)
    httpd.shutdown()


if __name__ == "__main__":
    main()
