#!/usr/bin/env python3
"""PDF OP installer and uninstaller.

Built with PyInstaller as PDF-OP-Setup.exe (embeds PDF-OP.exe). Uses a Tk
interface when available and native Windows dialogs otherwise.
Installs per-user to %LOCALAPPDATA%\\Programs\\PDF OP, creates Desktop
and Start Menu shortcuts, and registers an uninstall entry in Settings > Apps.
The same executable, copied to the install folder as "Uninstall PDF OP.exe",
removes everything again.
"""

import base64
import os
import shutil
import subprocess
import sys
import threading
import time
try:
    import winreg
except ImportError:
    winreg = None

APP_NAME = "PDF OP"
APP_EXE = "PDF OP.exe"
UNINSTALLER = "Uninstall PDF OP.exe"
VERSION = "1.3.0"
UNINSTALL_KEY = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\PDFStudio"
CREATE_NO_WINDOW = 0x08000000
MB_OK = 0x0
MB_OKCANCEL = 0x1
MB_YESNO = 0x4
MB_ICONERROR = 0x10
MB_ICONQUESTION = 0x20
MB_ICONINFORMATION = 0x40
IDOK = 1
IDYES = 6


def _message_box(text, title, flags):
    try:
        import ctypes
        return ctypes.windll.user32.MessageBoxW(None, text, title, flags)
    except Exception:
        return IDOK


def resource(name):
    base = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(base, name)


def local_appdata():
    return os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")


def install_dir():
    return os.path.join(local_appdata(), "Programs", APP_NAME)


def data_dir():
    return os.path.join(local_appdata(), "PDFStudio")


def desktop_dir():
    try:
        import ctypes
        buf = ctypes.create_unicode_buffer(260)
        ctypes.windll.shell32.SHGetFolderPathW(None, 0x0010, None, 0, buf)
        if buf.value:
            return buf.value
    except Exception:
        pass
    return os.path.join(os.path.expanduser("~"), "Desktop")


def start_menu_dir():
    return os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~"), r"Microsoft\Windows\Start Menu\Programs")


def _ps_quote(s):
    return s.replace("'", "''")


def create_shortcut(lnk_path, target, workdir, icon, description):
    script = (
        "$s = (New-Object -ComObject WScript.Shell).CreateShortcut('" + _ps_quote(lnk_path) + "');"
        "$s.TargetPath = '" + _ps_quote(target) + "';"
        "$s.WorkingDirectory = '" + _ps_quote(workdir) + "';"
        "$s.IconLocation = '" + _ps_quote(icon) + "';"
        "$s.Description = '" + _ps_quote(description) + "';"
        "$s.Save()"
    )
    enc = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    subprocess.run(
        ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", enc],
        creationflags=CREATE_NO_WINDOW, timeout=60, check=True,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )


def remove_file(path):
    try:
        os.remove(path)
    except FileNotFoundError:
        pass
    except Exception:
        pass


def kill_running():
    for image in (APP_EXE, "PDF-OP.exe", "PDFStudio.exe"):
        try:
            subprocess.run(
                ["taskkill", "/IM", image, "/F"],
                creationflags=CREATE_NO_WINDOW, timeout=15,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
        except Exception:
            pass


def register_uninstall(target_exe, uninstaller_exe):
    key = winreg.CreateKey(winreg.HKEY_CURRENT_USER, UNINSTALL_KEY)
    try:
        winreg.SetValueEx(key, "DisplayName", 0, winreg.REG_SZ, APP_NAME)
        winreg.SetValueEx(key, "DisplayVersion", 0, winreg.REG_SZ, VERSION)
        winreg.SetValueEx(key, "Publisher", 0, winreg.REG_SZ, APP_NAME)
        winreg.SetValueEx(key, "DisplayIcon", 0, winreg.REG_SZ, target_exe + ",0")
        winreg.SetValueEx(key, "InstallLocation", 0, winreg.REG_SZ, install_dir())
        winreg.SetValueEx(key, "UninstallString", 0, winreg.REG_SZ, f'"{uninstaller_exe}"')
        winreg.SetValueEx(key, "QuietUninstallString", 0, winreg.REG_SZ, f'"{uninstaller_exe}" --silent')
        winreg.SetValueEx(key, "NoModify", 0, winreg.REG_DWORD, 1)
        winreg.SetValueEx(key, "NoRepair", 0, winreg.REG_DWORD, 1)
        try:
            total = 0
            for root, _, files in os.walk(install_dir()):
                for f in files:
                    total += os.path.getsize(os.path.join(root, f))
            winreg.SetValueEx(key, "EstimatedSize", 0, winreg.REG_DWORD, max(1, total // 1024))
        except Exception:
            pass
    finally:
        winreg.CloseKey(key)


def unregister_uninstall():
    try:
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, UNINSTALL_KEY)
    except FileNotFoundError:
        pass
    except Exception:
        pass


def do_install(progress=None):
    def step(msg):
        if progress:
            progress(msg)

    step("Closing any running PDF OP…")
    kill_running()
    time.sleep(0.4)

    target_dir = install_dir()
    os.makedirs(target_dir, exist_ok=True)
    target_exe = os.path.join(target_dir, APP_EXE)
    uninstaller_exe = os.path.join(target_dir, UNINSTALLER)

    step("Copying PDF OP…")
    src_exe = resource("PDF-OP.exe")
    if not os.path.isfile(src_exe):
        raise RuntimeError("Installer is missing its application files.")
    shutil.copyfile(src_exe, target_exe)
    with open(os.path.join(target_dir, "installed.flag"), "w", encoding="utf-8") as f:
        f.write(VERSION)

    step("Creating shortcuts…")
    icon = target_exe + ",0"
    create_shortcut(os.path.join(desktop_dir(), APP_NAME + ".lnk"), target_exe, target_dir, icon, APP_NAME)
    create_shortcut(os.path.join(start_menu_dir(), APP_NAME + ".lnk"), target_exe, target_dir, icon, APP_NAME)

    step("Registering uninstaller…")
    if getattr(sys, "frozen", False):
        try:
            shutil.copyfile(sys.executable, uninstaller_exe)
        except Exception:
            pass
    register_uninstall(target_exe, uninstaller_exe)
    step("Done")
    return target_exe


def do_uninstall(remove_data=False, progress=None):
    def step(msg):
        if progress:
            progress(msg)

    step("Closing PDF OP…")
    kill_running()
    time.sleep(0.4)

    step("Removing shortcuts…")
    remove_file(os.path.join(desktop_dir(), APP_NAME + ".lnk"))
    remove_file(os.path.join(start_menu_dir(), APP_NAME + ".lnk"))

    step("Removing registry entries…")
    unregister_uninstall()

    target_dir = install_dir()
    step("Removing application files…")
    remove_file(os.path.join(target_dir, APP_EXE))
    remove_file(os.path.join(target_dir, "installed.flag"))
    remove_file(os.path.join(target_dir, UNINSTALLER))
    if remove_data:
        shutil.rmtree(data_dir(), ignore_errors=True)
    try:
        os.rmdir(target_dir)
    except Exception:
        pass
    step("Done")
    return target_dir


def schedule_cleanup(target_dir):
    if target_dir and os.path.isdir(target_dir):
        try:
            subprocess.Popen(
                f'cmd /c ping -n 2 127.0.0.1 >nul & rd /s /q "{target_dir}"',
                creationflags=CREATE_NO_WINDOW,
            )
        except Exception:
            pass


def run_installer_fallback():
    if _message_box(
        f"Install {APP_NAME} {VERSION} for your user account?\n\n"
        f"{install_dir()}\n\n"
        "Adds Desktop and Start Menu shortcuts. No administrator rights needed.",
        f"{APP_NAME} Setup",
        MB_OKCANCEL | MB_ICONQUESTION,
    ) != IDOK:
        return None
    try:
        exe = do_install()
    except Exception as exc:
        _message_box(f"Installation failed.\n\n{exc}", f"{APP_NAME} Setup", MB_OK | MB_ICONERROR)
        return None
    if _message_box(
        f"{APP_NAME} is installed.\n\nLaunch it now?",
        f"{APP_NAME} Setup",
        MB_YESNO | MB_ICONINFORMATION,
    ) == IDYES:
        try:
            subprocess.Popen([exe], cwd=os.path.dirname(exe))
        except Exception:
            pass
    return exe


def run_installer_ui():
    import queue
    try:
        import tkinter as tk
        from tkinter import ttk
        root = tk.Tk()
    except Exception:
        return run_installer_fallback()

    q = queue.Queue()
    root.title("PDF OP Setup")
    root.configure(bg="#f1f5f9")
    root.resizable(False, False)
    try:
        root.iconbitmap(default=resource("app.ico"))
    except Exception:
        pass
    W, H = 520, 340
    root.update_idletasks()
    x = (root.winfo_screenwidth() - W) // 2
    y = (root.winfo_screenheight() - H) // 2
    root.geometry(f"{W}x{H}+{x}+{y}")

    header = tk.Frame(root, bg="#0f172a", height=84)
    header.pack(fill="x")
    header.pack_propagate(False)
    tk.Label(header, text="PDF OP", font=("Segoe UI", 20, "bold"), fg="white", bg="#0f172a").pack(anchor="w", padx=24, pady=(14, 0))
    tk.Label(header, text=f"Version {VERSION}  ·  PDF editor, converter, OCR, forms & e-sign", font=("Segoe UI", 9), fg="#94a3b8", bg="#0f172a").pack(anchor="w", padx=24)

    body = tk.Frame(root, bg="#f1f5f9")
    body.pack(fill="both", expand=True, padx=24, pady=16)

    status = tk.Label(body, text="Install PDF OP for your user account.", font=("Segoe UI", 11, "bold"), fg="#0f172a", bg="#f1f5f9")
    status.pack(anchor="w")
    tk.Label(body, text=install_dir(), font=("Consolas", 9), fg="#475569", bg="#f1f5f9").pack(anchor="w", pady=(4, 0))
    tk.Label(body, text="Adds Desktop and Start Menu shortcuts. No administrator rights needed.", font=("Segoe UI", 9), fg="#64748b", bg="#f1f5f9").pack(anchor="w", pady=(2, 0))

    detail = tk.Label(body, text="", font=("Segoe UI", 9), fg="#2563eb", bg="#f1f5f9")
    detail.pack(anchor="w", pady=(14, 4))
    bar = ttk.Progressbar(body, mode="indeterminate")
    bar.pack(fill="x")

    btns = tk.Frame(body, bg="#f1f5f9")
    btns.pack(fill="x", side="bottom")

    state = {"exe": None}

    def start_install():
        install_btn.config(state="disabled")
        cancel_btn.config(state="disabled")
        detail.config(text="Installing…")
        bar.start(12)

        def work():
            try:
                exe = do_install(lambda msg: q.put(("msg", msg)))
                q.put(("ok", exe))
            except Exception as e:
                q.put(("err", str(e)))

        threading.Thread(target=work, daemon=True).start()

    def launch():
        try:
            subprocess.Popen([state["exe"]], cwd=os.path.dirname(state["exe"]))
        except Exception:
            pass
        root.destroy()

    def poll():
        try:
            while True:
                kind, val = q.get_nowait()
                if kind == "msg":
                    detail.config(text=val)
                elif kind == "ok":
                    bar.stop()
                    state["exe"] = val
                    status.config(text="PDF OP is installed.")
                    detail.config(text="Launch it now, or from the Desktop / Start Menu shortcut.", fg="#16a34a")
                    install_btn.config(text="Launch PDF OP", state="normal", command=launch)
                    cancel_btn.config(text="Finish", state="normal", command=root.destroy)
                elif kind == "err":
                    bar.stop()
                    status.config(text="Installation failed.")
                    detail.config(text=val, fg="#dc2626")
                    install_btn.config(state="normal")
                    cancel_btn.config(state="normal")
        except queue.Empty:
            pass
        root.after(100, poll)

    install_btn = tk.Button(
        btns, text="Install", command=start_install, width=18, font=("Segoe UI", 10, "bold"),
        bg="#2563eb", fg="white", activebackground="#1d4ed8", activeforeground="white",
        relief="flat", cursor="hand2", pady=6,
    )
    install_btn.pack(side="right")
    cancel_btn = tk.Button(
        btns, text="Cancel", command=root.destroy, width=10, font=("Segoe UI", 10),
        bg="#e2e8f0", fg="#0f172a", relief="flat", cursor="hand2", pady=6,
    )
    cancel_btn.pack(side="right", padx=(0, 8))

    root.after(100, poll)
    root.mainloop()


def run_uninstaller_fallback():
    if _message_box(
        f"Remove {APP_NAME} from your computer?",
        f"Uninstall {APP_NAME}",
        MB_OKCANCEL | MB_ICONQUESTION,
    ) != IDOK:
        return None
    remove_data = _message_box(
        f"Also delete your {APP_NAME} data (reviews, e-signatures, captures, settings)?",
        f"Uninstall {APP_NAME}",
        MB_YESNO | MB_ICONQUESTION,
    ) == IDYES
    try:
        target_dir = do_uninstall(remove_data)
    except Exception as exc:
        _message_box(f"Uninstall failed.\n\n{exc}", f"Uninstall {APP_NAME}", MB_OK | MB_ICONERROR)
        return None
    _message_box(f"{APP_NAME} has been removed.", f"Uninstall {APP_NAME}", MB_OK | MB_ICONINFORMATION)
    return target_dir


def run_uninstaller_ui():
    import queue
    try:
        import tkinter as tk
        from tkinter import ttk
        root = tk.Tk()
    except Exception:
        return run_uninstaller_fallback()

    q = queue.Queue()
    root.title("Uninstall PDF OP")
    root.configure(bg="#f1f5f9")
    root.resizable(False, False)
    try:
        root.iconbitmap(default=resource("app.ico"))
    except Exception:
        pass
    W, H = 480, 280
    root.update_idletasks()
    x = (root.winfo_screenwidth() - W) // 2
    y = (root.winfo_screenheight() - H) // 2
    root.geometry(f"{W}x{H}+{x}+{y}")

    header = tk.Frame(root, bg="#0f172a", height=72)
    header.pack(fill="x")
    header.pack_propagate(False)
    tk.Label(header, text="Uninstall PDF OP", font=("Segoe UI", 16, "bold"), fg="white", bg="#0f172a").pack(anchor="w", padx=24, pady=(20, 0))

    body = tk.Frame(root, bg="#f1f5f9")
    body.pack(fill="both", expand=True, padx=24, pady=16)
    status = tk.Label(body, text="Remove PDF OP from your computer?", font=("Segoe UI", 11, "bold"), fg="#0f172a", bg="#f1f5f9")
    status.pack(anchor="w")
    keep = tk.BooleanVar(value=False)
    tk.Checkbutton(
        body, text="Also delete my PDF OP data (reviews, e-signatures, captures, settings)",
        variable=keep, bg="#f1f5f9", fg="#334155", activebackground="#f1f5f9",
        font=("Segoe UI", 9), wraplength=420, justify="left",
    ).pack(anchor="w", pady=(10, 0))
    detail = tk.Label(body, text="", font=("Segoe UI", 9), fg="#2563eb", bg="#f1f5f9")
    detail.pack(anchor="w", pady=(12, 4))
    bar = ttk.Progressbar(body, mode="indeterminate")
    bar.pack(fill="x")
    btns = tk.Frame(body, bg="#f1f5f9")
    btns.pack(fill="x", side="bottom")

    result = {"dir": None}

    def start():
        un_btn.config(state="disabled")
        cancel_btn.config(state="disabled")
        bar.start(12)
        remove_data = keep.get()

        def work():
            try:
                target = do_uninstall(remove_data, lambda msg: q.put(("msg", msg)))
                q.put(("ok", target))
            except Exception as e:
                q.put(("err", str(e)))

        threading.Thread(target=work, daemon=True).start()

    def poll():
        try:
            while True:
                kind, val = q.get_nowait()
                if kind == "msg":
                    detail.config(text=val)
                elif kind == "ok":
                    bar.stop()
                    result["dir"] = val
                    status.config(text="PDF OP has been removed.")
                    detail.config(text="", fg="#16a34a")
                    un_btn.pack_forget()
                    cancel_btn.config(text="Close", state="normal", command=root.destroy)
                elif kind == "err":
                    bar.stop()
                    detail.config(text=val, fg="#dc2626")
                    un_btn.config(state="normal")
                    cancel_btn.config(state="normal")
        except queue.Empty:
            pass
        root.after(100, poll)

    un_btn = tk.Button(
        btns, text="Uninstall", command=start, width=14, font=("Segoe UI", 10, "bold"),
        bg="#dc2626", fg="white", activebackground="#b91c1c", activeforeground="white",
        relief="flat", cursor="hand2", pady=6,
    )
    un_btn.pack(side="right")
    cancel_btn = tk.Button(
        btns, text="Cancel", command=root.destroy, width=10, font=("Segoe UI", 10),
        bg="#e2e8f0", fg="#0f172a", relief="flat", cursor="hand2", pady=6,
    )
    cancel_btn.pack(side="right", padx=(0, 8))

    root.after(100, poll)
    root.mainloop()
    return result["dir"]


def main():
    args = sys.argv[1:]
    silent = "--silent" in args or "/S" in args or "/s" in args
    uninstall = "--uninstall" in args or os.path.basename(sys.executable).lower().startswith("uninstall")
    remove_data = "--remove-data" in args
    if uninstall:
        if silent:
            schedule_cleanup(do_uninstall(remove_data))
        else:
            target_dir = run_uninstaller_ui()
            schedule_cleanup(target_dir)
    else:
        if silent:
            do_install()
        else:
            run_installer_ui()


if __name__ == "__main__":
    main()
