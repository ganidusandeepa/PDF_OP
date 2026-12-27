import base64
import http.client
import json
import os
import socket
import tempfile
import threading
import unittest
import urllib.parse

import cloud_accounts
import server


class SecurityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.old_data = server.DATA
        server.DATA = os.path.join(cls.tmp.name, "data")
        os.makedirs(server.DATA, exist_ok=True)
        for sub in ("reviews", "signatures", "captures"):
            os.makedirs(os.path.join(server.DATA, sub), exist_ok=True)
        cloud_accounts.init(server.DATA)
        cls.httpd = server.make_server("127.0.0.1", 0)
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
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
        return res, payload, parsed

    def test_invalid_ids_rejected_and_traversal_returns_404(self):
        with self.assertRaises(ValueError):
            server.store_path("reviews", r"..\..\secret")
        with self.assertRaises(ValueError):
            server.store_path("reviews", "C:\\Windows\\win")
        with self.assertRaises(ValueError):
            server.store_path("reviews", "abc/def")
        with open(os.path.join(server.DATA, "secret.json"), "w", encoding="utf-8") as f:
            json.dump({"apiKey": "do-not-read"}, f)
        res, _, data = self.request("GET", "/api/reviews/..%5csecret")
        self.assertEqual(res.status, 404)
        self.assertNotIn("do-not-read", json.dumps(data))

    def test_static_traversal_and_security_headers(self):
        res, _, _ = self.request("GET", "/..%2fREADME.md")
        self.assertEqual(res.status, 404)
        res, payload, _ = self.request("GET", "/")
        self.assertEqual(res.status, 200)
        csp = res.getheader("Content-Security-Policy", "")
        self.assertIn("script-src 'self'", csp)
        self.assertNotIn("'unsafe-inline'", csp.split("script-src", 1)[1].split(";", 1)[0])
        self.assertEqual(res.getheader("X-Frame-Options"), "DENY")
        self.assertEqual(res.getheader("X-Content-Type-Options"), "nosniff")
        self.assertIn(b"js/base.js", payload)
        self.assertNotIn(b"<script>if (/^\\/(r|s)\\/", payload)
        res, capture, _ = self.request("GET", "/capture/abc123")
        self.assertEqual(res.status, 200)
        self.assertIn(b'/js/capture.js', capture)
        self.assertNotIn(b"<script>", capture)
        res, shared, _ = self.request("GET", "/s/abc123")
        self.assertEqual(res.status, 200)
        self.assertIn(b'src="/js/base.js"', shared)

    def test_host_validation_blocks_rebinding(self):
        res, _, data = self.request("GET", "/api/health", headers={"Host": "evil.example:8765"})
        self.assertEqual(res.status, 403)
        self.assertIn("Host", data["error"])
        res, _, data = self.request("GET", "/api/info")
        self.assertEqual(res.status, 200)
        self.assertEqual(data["lan"], [])

    def test_csrf_guard_requires_same_origin_json(self):
        res, _, _ = self.request("POST", "/api/reviews", raw_body=b'{"title":"x"}',
                                 headers={"Content-Type": "text/plain", "Origin": f"http://127.0.0.1:{self.port}"})
        self.assertEqual(res.status, 415)
        res, _, _ = self.request("POST", "/api/reviews", body={"title": "x"},
                                 headers={"Origin": "http://evil.example"})
        self.assertEqual(res.status, 403)
        pdf = base64.b64encode(b"%PDF-1.4\n%%EOF\n").decode("ascii")
        res, _, data = self.request("POST", "/api/reviews", body={"title": "ok", "pdfBase64": pdf},
                                    headers={"Origin": f"http://127.0.0.1:{self.port}"})
        self.assertEqual(res.status, 200)
        self.assertTrue(data["id"])

    def test_ssrf_validation(self):
        for url in ("http://127.0.0.1:8765/api/cloud/accounts",
                    "http://localhost:8765/",
                    "http://169.254.169.254/latest/meta-data/",
                    "http://10.0.0.1/",
                    "file:///C:/Windows/win.ini",
                    "http://user:pass@example.com/"):
            with self.assertRaises(ValueError, msg=url):
                server._validate_public_url(url)

        orig = server.socket.getaddrinfo

        def fake_public(host, port, *args, **kwargs):
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", port))]

        def fake_private(host, port, *args, **kwargs):
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("192.168.1.10", port))]

        try:
            server.socket.getaddrinfo = fake_public
            parsed = server._validate_public_url("https://example.com/page")
            self.assertEqual(parsed.hostname, "example.com")
            server.socket.getaddrinfo = fake_private
            with self.assertRaises(ValueError):
                server._validate_public_url("https://rebind.example/page")
        finally:
            server.socket.getaddrinfo = orig

        res, _, _ = self.request("POST", "/api/proxy", body={"url": "http://127.0.0.1:8765/api/cloud/accounts"})
        self.assertEqual(res.status, 502)

    def test_signature_tokens_and_audit_ip(self):
        pdf = base64.b64encode(b"%PDF-1.4\n%%EOF\n").decode("ascii")
        res, _, created = self.request(
            "POST", "/api/signatures",
            body={"title": "Contract", "signers": [{"name": "Alice"}, {"name": "Bob"}], "pdfBase64": pdf},
            headers={"X-Forwarded-For": "203.0.113.9"},
        )
        self.assertEqual(res.status, 200)
        sid = created["id"]
        request = created["request"]
        self.assertNotIn("token", request["signers"][0])
        self.assertEqual(request["audit"][0]["ip"], "127.0.0.1")

        alice, bob = created["links"]
        a_token = urllib.parse.parse_qs(urllib.parse.urlparse(alice["url"]).query)["token"][0]
        b_token = urllib.parse.parse_qs(urllib.parse.urlparse(bob["url"]).query)["token"][0]
        self.assertNotEqual(a_token, b_token)

        res, _, rec = self.request("GET", f"/api/signatures/{sid}")
        self.assertEqual(res.status, 200)
        for signer in rec["signers"]:
            self.assertNotIn("token", signer)

        res, _, _ = self.request("POST", f"/api/signatures/{sid}/view", body={"signer": alice["signer"]})
        self.assertEqual(res.status, 403)
        res, _, _ = self.request("POST", f"/api/signatures/{sid}/view", body={"signer": bob["signer"], "token": a_token})
        self.assertEqual(res.status, 403)
        res, _, _ = self.request("POST", f"/api/signatures/{sid}/view", body={"signer": alice["signer"], "token": a_token})
        self.assertEqual(res.status, 200)
        res, _, _ = self.request("POST", f"/api/signatures/{sid}/sign", body={
            "signer": bob["signer"], "token": a_token, "consent": True, "signedPdfBase64": pdf,
        })
        self.assertEqual(res.status, 403)
        res, _, signed = self.request("POST", f"/api/signatures/{sid}/sign", body={
            "signer": alice["signer"], "token": a_token, "consent": True, "signedPdfBase64": pdf,
        })
        self.assertEqual(res.status, 200)
        alice_state = next(s for s in signed["request"]["signers"] if s["id"] == alice["signer"])
        self.assertEqual(alice_state["status"], "signed")
        self.assertNotIn("token", alice_state)


if __name__ == "__main__":
    unittest.main()
