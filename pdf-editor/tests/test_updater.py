import hashlib
import http.client
import json
import os
import tempfile
import threading
import unittest

import server
import updater

SHA = "a" * 64
BASE = "https://github.com/Pramudithapasanjith/PDF_OP/releases/download/continuous"


def manifest(platform="windows", **overrides):
    data = {
        "platform": platform,
        "version": "1.3.0",
        "build": 42,
        "commit": "abc123",
        "publishedAt": "2026-01-01T00:00:00Z",
        "notes": "Bug fixes",
        "downloadUrl": f"{BASE}/PDF-OP-Setup.exe",
        "sha256": SHA,
        "size": 1234,
        "fileName": "PDF-OP-Setup.exe",
    }
    data.update(overrides)
    return data


class UpdaterUnitTests(unittest.TestCase):
    def test_manifest_urls(self):
        self.assertEqual(
            updater.manifest_url("windows"),
            f"{BASE}/update-windows.json",
        )
        self.assertEqual(
            updater.manifest_url("linux"),
            f"{BASE}/update-linux.json",
        )
        self.assertEqual(
            updater.manifest_url("android"),
            f"{BASE}/update-android.json",
        )
        with self.assertRaises(ValueError):
            updater.manifest_url("macos")

    def test_validate_manifest_accepts_valid_and_alt_asset(self):
        raw = manifest(
            platform="linux",
            downloadUrl=f"{BASE}/PDF-OP-Linux-x86_64.tar.gz",
            fileName="PDF-OP-Linux-x86_64.tar.gz",
            altDownloadUrl=f"{BASE}/pdf-op_1.3.0_amd64.deb",
            altFileName="pdf-op_1.3.0_amd64.deb",
            altSha256="b" * 64,
            altSize=4321,
        )
        out = updater.validate_manifest(raw, "linux")
        self.assertEqual(out["build"], 42)
        self.assertEqual(out["altFileName"], "pdf-op_1.3.0_amd64.deb")
        self.assertEqual(out["altSha256"], "b" * 64)

    def test_validate_manifest_rejects_untrusted_or_malformed(self):
        with self.assertRaises(ValueError):
            updater.validate_manifest(manifest(platform="linux"), "windows")
        bad_cases = [
            manifest(downloadUrl="http://github.com/Pramudithapasanjith/PDF_OP/releases/download/continuous/PDF-OP-Setup.exe"),
            manifest(downloadUrl="https://evil.example/PDF-OP-Setup.exe"),
            manifest(downloadUrl="https://github.com/other/repo/releases/download/continuous/PDF-OP-Setup.exe"),
            manifest(sha256="xyz"),
            manifest(fileName="../evil.exe", downloadUrl=f"{BASE}/evil.exe"),
            manifest(build=-1),
            manifest(version=""),
            manifest(downloadUrl=f"{BASE}/other.exe"),
        ]
        for raw in bad_cases:
            with self.assertRaises(ValueError, msg=json.dumps(raw)):
                updater.validate_manifest(raw, raw.get("platform") or "windows")

    def test_is_newer_uses_build_then_version(self):
        self.assertTrue(updater.is_newer({"build": 43, "version": "1.3.0"}, {"build": 42, "version": "1.3.0"}))
        self.assertFalse(updater.is_newer({"build": 42, "version": "1.3.0"}, {"build": 42, "version": "1.3.0"}))
        self.assertFalse(updater.is_newer({"build": 41, "version": "9.9.9"}, {"build": 42, "version": "1.3.0"}))
        self.assertTrue(updater.is_newer({"build": 42, "version": "1.3.1"}, {"build": 42, "version": "1.3.0"}))
        self.assertFalse(updater.is_newer({"build": 42, "version": "1.2.9"}, {"build": 42, "version": "1.3.0"}))

    def test_load_build_info(self):
        with tempfile.TemporaryDirectory() as tmp:
            with open(os.path.join(tmp, "build_info.json"), "w", encoding="utf-8") as f:
                json.dump({"version": "1.3.0", "build": 55, "commit": "deadbeef"}, f)
            info = updater.load_build_info(tmp)
            self.assertEqual(info["build"], 55)
            self.assertEqual(info["commit"], "deadbeef")
            self.assertEqual(info["version"], "1.3.0")
        fallback = updater.load_build_info(os.path.join(tempfile.gettempdir(), "missing-pdf-op-dir"))
        self.assertEqual(fallback["build"], 0)
        self.assertEqual(fallback["version"], updater.DEFAULT_VERSION)

    def test_evaluate_available_flag(self):
        local = {"version": "1.3.0", "build": 42, "commit": "old"}
        result = updater.evaluate(manifest(build=42), local, "windows")
        self.assertFalse(result["available"])
        result = updater.evaluate(manifest(build=43), local, "windows")
        self.assertTrue(result["available"])
        self.assertEqual(result["latest"]["build"], 43)


class UpdateEndpointTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.old_data = server.DATA
        cls.old_fetch = server._fetch
        server.DATA = os.path.join(cls.tmp.name, "data")
        os.makedirs(server.DATA, exist_ok=True)
        cls.httpd = server.make_server("127.0.0.1", 0)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        server._fetch = cls.old_fetch
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=5)
        server.DATA = cls.old_data
        cls.tmp.cleanup()

    def request(self, method, path, body=None, headers=None, raw_body=None):
        con = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        h = {"Host": f"127.0.0.1:{self.port}"}
        data = None
        if raw_body is not None:
            data = raw_body
        elif body is not None:
            data = json.dumps(body).encode("utf-8")
            h["Content-Type"] = "application/json"
        if headers:
            h.update(headers)
        con.request(method, path, body=data, headers=h)
        res = con.getresponse()
        payload = res.read()
        ctype = res.getheader("Content-Type", "")
        con.close()
        parsed = json.loads(payload.decode("utf-8")) if "application/json" in ctype and payload else None
        return res, parsed

    def test_update_check_reports_available_from_manifest(self):
        raw = manifest(platform=server.update_platform(), build=99999).copy()
        name = "PDF-OP-Setup.exe" if os.name == "nt" else "PDF-OP-Linux-x86_64.tar.gz"
        raw.update({
            "downloadUrl": f"{BASE}/{name}",
            "fileName": name,
            "sha256": hashlib.sha256(b"x").hexdigest(),
        })
        calls = []

        def fake_fetch(url, timeout=12, limit=6 * 1024 * 1024, ua=None):
            calls.append(url)
            return json.dumps(raw).encode("utf-8"), "application/json"

        server._fetch = fake_fetch
        res, data = self.request("GET", "/api/update/check")
        self.assertEqual(res.status, 200)
        self.assertTrue(data["available"])
        self.assertEqual(data["latest"]["build"], 99999)
        self.assertEqual(calls[0], updater.manifest_url(server.update_platform()))

    def test_update_check_surfaces_manifest_errors(self):
        server._fetch = lambda *a, **k: (b"not json", "text/plain")
        res, data = self.request("GET", "/api/update/check")
        self.assertEqual(res.status, 502)
        self.assertIn("Could not check GitHub", data["error"])

    def test_update_install_requires_same_origin_json_and_packaged_build(self):
        res, _ = self.request("POST", "/api/update/install", body={}, headers={"Origin": "http://evil.example"})
        self.assertEqual(res.status, 403)
        res, _ = self.request("POST", "/api/update/install", raw_body=b"{}", headers={"Content-Type": "text/plain"})
        self.assertEqual(res.status, 415)
        res, data = self.request("POST", "/api/update/install", body={}, headers={"Origin": f"http://127.0.0.1:{self.port}"})
        self.assertEqual(res.status, 400)
        self.assertIn("packaged", data["error"])

    def test_download_update_verifies_hash_and_size(self):
        payload = b"update-bytes"
        good = hashlib.sha256(payload).hexdigest()

        class FakeResponse:
            def __init__(self, data):
                self._data = data
                self.headers = {"Content-Length": str(len(data))}

            def read(self, n=-1):
                if not self._data:
                    return b""
                out, self._data = self._data[:n], self._data[n:]
                return out

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

        class FakeOpener:
            def __init__(self, data):
                self.data = data

            def open(self, req, timeout=60):
                return FakeResponse(self.data)

        old_opener = server._SAFE_OPENER
        old_validate = server._validate_public_url
        try:
            server._validate_public_url = lambda url: None
            server._SAFE_OPENER = FakeOpener(payload)
            with tempfile.TemporaryDirectory() as tmp:
                dest = os.path.join(tmp, "update.bin")
                server._download_update(f"{BASE}/file.bin", dest, good)
                with open(dest, "rb") as f:
                    self.assertEqual(f.read(), payload)
                with self.assertRaises(ValueError):
                    server._download_update(f"{BASE}/file.bin", dest, "0" * 64)
        finally:
            server._SAFE_OPENER = old_opener
            server._validate_public_url = old_validate


if __name__ == "__main__":
    unittest.main()
