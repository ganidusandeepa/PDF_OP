"""Register PDF Studio as a PDF handler and open the Windows default-apps page.

Per-user registration (HKCU only, no admin rights needed):
  * ProgID  HKCU\\Software\\Classes\\PDFStudio.pdf  (icon + open command)
  * Capabilities  HKCU\\Software\\PDFStudio\\Capabilities  (FileAssociations\\.pdf)
  * RegisteredApplications  PDFStudio = Software\\PDFStudio\\Capabilities
  * OpenWithProgids on .pdf so PDF Studio shows in Explorer's "Open with"

Windows 10/11 protect the user's default-app choice, so the final switch is
made by the person in Settings, which we open straight on the PDF Studio page.
"""

import os
import subprocess
import sys

PROGID = "PDFStudio.pdf"
APP_KEY = "PDFStudio"
CAPABILITIES = r"Software\PDFStudio\Capabilities"
REGISTERED_NAME = "PDFStudio"
DESKTOP_NAME = "pdfstudio.desktop"


def app_command():
    """Command line that opens a PDF in this app (frozen exe or dev script)."""
    if getattr(sys, "frozen", False):
        return '"' + os.path.abspath(sys.executable) + '" "%1"'
    script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "app.py")
    return '"' + os.path.abspath(sys.executable) + '" "' + script + '" "%1"'


def app_icon():
    if getattr(sys, "frozen", False):
        return os.path.abspath(sys.executable) + ",0"
    icon = os.path.join(os.path.dirname(os.path.abspath(__file__)), "app.ico")
    return icon + ",0"


def _is_android():
    return sys.platform == "android" or os.environ.get("PDFSTUDIO_ANDROID") == "1"


def register_pdf_handler():
    """Register the PDF handler for the current user. Returns True on success."""
    if _is_android():
        return False
    if sys.platform.startswith("linux"):
        return _register_linux_handler()
    try:
        import winreg
    except ImportError:
        return False
    try:
        def setval(root, key, name, value, kind=winreg.REG_SZ):
            with winreg.CreateKey(root, key) as k:
                winreg.SetValueEx(k, name, 0, kind, value)

        setval(winreg.HKEY_CURRENT_USER, r"Software\Classes" + "\\" + PROGID, None, "PDF Document")
        setval(winreg.HKEY_CURRENT_USER, r"Software\Classes" + "\\" + PROGID, "FriendlyTypeName", "PDF Document")
        setval(winreg.HKEY_CURRENT_USER, r"Software\Classes" + "\\" + PROGID + r"\DefaultIcon", None, app_icon())
        setval(winreg.HKEY_CURRENT_USER, r"Software\Classes" + "\\" + PROGID + r"\shell\open\command", None, app_command())
        setval(winreg.HKEY_CURRENT_USER, CAPABILITIES, "ApplicationName", "PDF Studio")
        setval(winreg.HKEY_CURRENT_USER, CAPABILITIES, "ApplicationDescription", "PDF Studio — PDF editor, OCR, converter and e-sign")
        setval(winreg.HKEY_CURRENT_USER, CAPABILITIES, "ApplicationIcon", app_icon())
        setval(winreg.HKEY_CURRENT_USER, CAPABILITIES + r"\FileAssociations", ".pdf", PROGID)
        setval(winreg.HKEY_CURRENT_USER, r"Software\RegisteredApplications", REGISTERED_NAME, CAPABILITIES)
        setval(winreg.HKEY_CURRENT_USER, r"Software\Classes\.pdf\OpenWithProgids", PROGID, b"", winreg.REG_NONE)
        return True
    except OSError:
        return False


def _register_linux_handler():
    try:
        base = os.environ.get("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share")
        apps_dir = os.path.join(base, "applications")
        os.makedirs(apps_dir, exist_ok=True)
        here = os.path.dirname(os.path.abspath(__file__))
        root = getattr(sys, "_MEIPASS", here)
        icon = os.path.join(root, "app.png")
        if getattr(sys, "frozen", False):
            exec_line = '"' + os.path.abspath(sys.executable) + '" %F'
        else:
            exec_line = '"' + os.path.abspath(sys.executable) + '" "' + os.path.join(here, "app.py") + '" %F'
        entry = "\n".join([
            "[Desktop Entry]",
            "Type=Application",
            "Name=PDF Studio",
            "Comment=PDF editor, converter, OCR, forms and e-sign",
            "Exec=" + exec_line,
            "Icon=" + icon,
            "Terminal=false",
            "Categories=Office;Graphics;",
            "MimeType=application/pdf;",
            "StartupWMClass=PDFStudio",
            "",
        ])
        desktop_path = os.path.join(apps_dir, DESKTOP_NAME)
        with open(desktop_path, "w", encoding="utf-8") as f:
            f.write(entry)
        try:
            subprocess.run(["xdg-mime", "default", DESKTOP_NAME, "application/pdf"],
                           capture_output=True, timeout=10)
        except Exception:
            pass
        try:
            subprocess.run(["update-desktop-database", apps_dir], capture_output=True, timeout=10)
        except Exception:
            pass
        return True
    except Exception:
        return False


def open_default_apps_settings():
    """Open Windows Settings on the PDF Studio default-apps page."""
    if _is_android() or sys.platform.startswith("linux"):
        return False
    uri = "ms-settings:defaultapps?registeredAppUser=" + REGISTERED_NAME
    try:
        os.startfile(uri)
        return True
    except OSError:
        pass
    try:
        subprocess.Popen(["cmd", "/c", "start", "", "ms-settings:defaultapps"], creationflags=0x08000000)
        return True
    except OSError:
        return False


def set_as_default(open_settings=True):
    registered = register_pdf_handler()
    opened = open_default_apps_settings() if (registered and open_settings) else False
    return {"ok": registered, "registered": registered, "opened": opened, "platform": sys.platform}
