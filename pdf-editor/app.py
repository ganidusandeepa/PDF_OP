#!/usr/bin/env python3
"""PDF OP portable app launcher.

Starts the local PDF OP server and opens the app in its own native
window (pywebview / Edge WebView2). Falls back to the default browser plus a
small control window when the native webview is unavailable.

Frozen with PyInstaller this becomes PDF-OP.exe on Windows, PDFStudio on Linux,
or the installer's internal PDFStudio.exe.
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
                    if buf.value == "PDF OP":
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


_WIN_CAPTION_SUBCLASS = {}


def _install_windows_caption_subclass(hwnd):
    """Give the top resize border to the client area and keep maximize inside the work area."""
    import ctypes
    from ctypes import wintypes

    if _WIN_CAPTION_SUBCLASS.get("hwnd") == hwnd and _WIN_CAPTION_SUBCLASS.get("proc") is not None:
        return

    user32 = ctypes.windll.user32
    comctl32 = ctypes.windll.comctl32

    class _NCCALCSIZE_PARAMS(ctypes.Structure):
        _fields_ = [("rgrc", wintypes.RECT * 3), ("lppos", ctypes.c_void_p)]

    class _MINMAXINFO(ctypes.Structure):
        _fields_ = [
            ("ptReserved", wintypes.POINT),
            ("ptMaxSize", wintypes.POINT),
            ("ptMaxPosition", wintypes.POINT),
            ("ptMinTrackSize", wintypes.POINT),
            ("ptMaxTrackSize", wintypes.POINT),
        ]

    class _MONITORINFO(ctypes.Structure):
        _fields_ = [
            ("cbSize", wintypes.DWORD),
            ("rcMonitor", wintypes.RECT),
            ("rcWork", wintypes.RECT),
            ("dwFlags", wintypes.DWORD),
        ]

    subclass_proc = ctypes.WINFUNCTYPE(
        ctypes.c_ssize_t,
        wintypes.HWND,
        wintypes.UINT,
        wintypes.WPARAM,
        wintypes.LPARAM,
        ctypes.c_size_t,
        ctypes.c_size_t,
    )
    comctl32.SetWindowSubclass.restype = wintypes.BOOL
    comctl32.SetWindowSubclass.argtypes = [
        wintypes.HWND, subclass_proc, ctypes.c_size_t, ctypes.c_size_t,
    ]
    comctl32.RemoveWindowSubclass.restype = wintypes.BOOL
    comctl32.RemoveWindowSubclass.argtypes = [wintypes.HWND, subclass_proc, ctypes.c_size_t]
    comctl32.DefSubclassProc.restype = ctypes.c_ssize_t
    comctl32.DefSubclassProc.argtypes = [
        wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM,
    ]
    user32.IsZoomed.restype = wintypes.BOOL
    user32.IsZoomed.argtypes = [wintypes.HWND]
    user32.MonitorFromWindow.restype = wintypes.HANDLE
    user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
    user32.GetMonitorInfoW.restype = wintypes.BOOL
    user32.GetMonitorInfoW.argtypes = [wintypes.HANDLE, ctypes.c_void_p]
    user32.GetWindowLongW.restype = ctypes.c_long
    user32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]

    WM_NCCALCSIZE = 0x0083
    WM_GETMINMAXINFO = 0x0024
    WM_NCDESTROY = 0x0082
    GWL_STYLE = -16
    WS_THICKFRAME = 0x00040000
    subclass_id = 0x5053

    def proc(h, msg, wparam, lparam, uid, refdata):
        if msg == WM_NCCALCSIZE and wparam:
            params = _NCCALCSIZE_PARAMS.from_address(lparam)
            top = params.rgrc[0].top
            result = comctl32.DefSubclassProc(h, msg, wparam, lparam)
            if not user32.IsZoomed(h):
                params.rgrc[0].top = top
            return result
        if msg == WM_GETMINMAXINFO and (user32.GetWindowLongW(h, GWL_STYLE) & WS_THICKFRAME):
            result = comctl32.DefSubclassProc(h, msg, wparam, lparam)
            info = _MONITORINFO()
            info.cbSize = ctypes.sizeof(_MONITORINFO)
            monitor = user32.MonitorFromWindow(h, 2)
            if user32.GetMonitorInfoW(monitor, ctypes.byref(info)):
                mmi = _MINMAXINFO.from_address(lparam)
                border_x, border_y = -mmi.ptMaxPosition.x, -mmi.ptMaxPosition.y
                work, bounds = info.rcWork, info.rcMonitor
                mmi.ptMaxPosition.x = work.left - bounds.left - border_x
                mmi.ptMaxPosition.y = work.top - bounds.top - border_y
                mmi.ptMaxSize.x = work.right - work.left + 2 * border_x
                mmi.ptMaxSize.y = work.bottom - work.top + 2 * border_y
            return result
        if msg == WM_NCDESTROY:
            comctl32.RemoveWindowSubclass(h, callback, subclass_id)
        return comctl32.DefSubclassProc(h, msg, wparam, lparam)

    callback = subclass_proc(proc)
    _WIN_CAPTION_SUBCLASS.update(hwnd=hwnd, proc=callback)
    comctl32.SetWindowSubclass(hwnd, callback, subclass_id, 0)


def _strip_windows_caption(window):
    """Remove the native Windows title bar while keeping the resize frame, shadow and snap."""
    if not sys.platform.startswith("win"):
        return False
    try:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        hwnd = window.native.Handle.ToInt32()
        GWL_STYLE = -16
        WS_CAPTION = 0x00C00000
        WS_THICKFRAME = 0x00040000
        WS_SYSMENU = 0x00080000
        WS_MINIMIZEBOX = 0x00020000
        WS_MAXIMIZEBOX = 0x00010000
        SWP_FRAMECHANGED = 0x0020
        SWP_NOACTIVATE = 0x0010
        SWP_NOZORDER = 0x0004
        SWP_NOMOVE = 0x0002
        SWP_NOSIZE = 0x0001

        user32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
        user32.GetWindowLongW.restype = ctypes.c_long
        user32.SetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_long]
        user32.SetWindowLongW.restype = ctypes.c_long
        user32.SetWindowPos.argtypes = [
            wintypes.HWND, wintypes.HWND,
            ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
            ctypes.c_uint,
        ]
        user32.SetWindowPos.restype = wintypes.BOOL

        _install_windows_caption_subclass(hwnd)

        style = user32.GetWindowLongW(hwnd, GWL_STYLE)
        new_style = (style & ~WS_CAPTION) | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_THICKFRAME
        if new_style != style:
            user32.SetWindowLongW(hwnd, GWL_STYLE, new_style)
            user32.SetWindowPos(
                hwnd, None, 0, 0, 0, 0,
                SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOMOVE | SWP_NOSIZE,
            )

        # Hide the thin DWM border on Windows 11 where supported.
        try:
            dwmapi = ctypes.windll.dwmapi
            DWMWA_BORDER_COLOR = 34
            DWMWA_COLOR_NONE = 0xFFFFFFFE
            color = ctypes.c_uint(DWMWA_COLOR_NONE)
            dwmapi.DwmSetWindowAttribute.argtypes = [
                wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD,
            ]
            dwmapi.DwmSetWindowAttribute.restype = ctypes.c_long
            dwmapi.DwmSetWindowAttribute(
                hwnd, DWMWA_BORDER_COLOR, ctypes.byref(color), ctypes.sizeof(color)
            )
        except Exception:
            pass
        return True
    except Exception:
        return False


class _WindowControls:
    """JS bridge for the custom title bar on Windows."""

    def __init__(self):
        self._window = None
        self._custom_titlebar = False

    def _apply(self):
        if self._window is not None:
            self._custom_titlebar = _strip_windows_caption(self._window)

    def custom_titlebar(self):
        return self._custom_titlebar

    def is_maximized(self):
        try:
            import ctypes
            from ctypes import wintypes

            user32 = ctypes.windll.user32
            user32.IsZoomed.argtypes = [wintypes.HWND]
            user32.IsZoomed.restype = wintypes.BOOL
            return bool(user32.IsZoomed(self._window.native.Handle.ToInt32()))
        except Exception:
            return False

    def minimize(self):
        self._window.minimize()

    def start_resize(self, edge="top"):
        """Start a native resize loop for an edge given to the client area."""
        try:
            import ctypes
            from ctypes import wintypes

            user32 = ctypes.windll.user32
            hwnd = self._window.native.Handle.ToInt32()
            hits = {
                "left": 10, "right": 11, "top": 12, "top-left": 13,
                "top-right": 14, "bottom": 15, "bottom-left": 16, "bottom-right": 17,
            }
            hit = hits.get(str(edge), 12)
            user32.ReleaseCapture.argtypes = []
            user32.ReleaseCapture.restype = wintypes.BOOL
            user32.SendMessageW.argtypes = [
                wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM,
            ]
            user32.SendMessageW.restype = ctypes.c_ssize_t

            def _resize():
                user32.ReleaseCapture()
                user32.SendMessageW(hwnd, 0x00A1, hit, 0)

            from System import Action
            self._window.native.BeginInvoke(Action(_resize))
        except Exception:
            pass

    def toggle_maximize(self):
        if self.is_maximized():
            self._window.restore()
        else:
            self._window.maximize()
        return self.is_maximized()

    def close(self):
        self._window.destroy()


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

    controls = _WindowControls() if sys.platform.startswith("win") else None
    window = webview.create_window(
        "PDF OP",
        url,
        width=1440,
        height=920,
        min_size=(1024, 700),
        background_color="#f1f5f9",
        text_select=True,
        js_api=controls,
    )
    if controls is not None:
        controls._window = window
        window.events.before_show += controls._apply
        window.events.shown += controls._apply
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
        print(f"PDF OP running at {url}")
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
        return

    root = tk.Tk()
    root.title("PDF OP")
    root.geometry("430x250")
    root.resizable(False, False)
    try:
        root.iconbitmap(default=os.path.join(server.ROOT, "app.ico"))
    except Exception:
        pass

    frame = tk.Frame(root, padx=18, pady=16)
    frame.pack(fill="both", expand=True)
    tk.Label(frame, text="PDF OP is running", font=("Segoe UI", 14, "bold")).pack(anchor="w")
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
    ap = argparse.ArgumentParser(description="PDF OP portable app")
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
