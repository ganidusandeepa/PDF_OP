import os
import sys
import types
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import installer


class InstallerFallbackTests(unittest.TestCase):
    def test_installer_ui_falls_back_without_tkinter(self):
        with mock.patch.dict(sys.modules, {"tkinter": None, "tkinter.ttk": None}):
            with mock.patch.object(installer, "do_install", return_value=r"C:\fake\PDF OP.exe") as install, \
                 mock.patch.object(installer, "_message_box", side_effect=[installer.IDOK, 7]) as box:
                self.assertEqual(installer.run_installer_ui(), r"C:\fake\PDF OP.exe")
        install.assert_called_once_with()
        self.assertEqual(box.call_count, 2)

    def test_installer_ui_falls_back_when_tk_init_fails(self):
        fake_tk = types.ModuleType("tkinter")
        fake_tk.Tk = mock.Mock(side_effect=RuntimeError("no tcl"))
        fake_ttk = types.ModuleType("tkinter.ttk")
        fake_tk.ttk = fake_ttk
        with mock.patch.dict(sys.modules, {"tkinter": fake_tk, "tkinter.ttk": fake_ttk}):
            with mock.patch.object(installer, "do_install", return_value=r"C:\fake\PDF OP.exe"), \
                 mock.patch.object(installer, "_message_box", side_effect=[installer.IDOK, 7]):
                self.assertEqual(installer.run_installer_ui(), r"C:\fake\PDF OP.exe")

    def test_uninstaller_ui_falls_back_without_tkinter(self):
        with mock.patch.dict(sys.modules, {"tkinter": None, "tkinter.ttk": None}):
            with mock.patch.object(installer, "do_uninstall", return_value=r"C:\fake") as uninstall, \
                 mock.patch.object(installer, "_message_box", side_effect=[installer.IDOK, 7, installer.IDOK]) as box:
                self.assertEqual(installer.run_uninstaller_ui(), r"C:\fake")
        uninstall.assert_called_once_with(False)
        self.assertEqual(box.call_count, 3)


if __name__ == "__main__":
    unittest.main()
