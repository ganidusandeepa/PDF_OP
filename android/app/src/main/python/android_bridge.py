"""Start the existing PDF Studio HTTP server inside the Chaquopy runtime."""

import os
import sys
import threading

_server = None


def start_server(web_root, data_dir, port=8765):
    """Configure the app directories, bind a loopback port and serve in a thread."""
    global _server

    web_root = os.path.abspath(web_root)
    data_dir = os.path.abspath(data_dir)
    os.makedirs(data_dir, exist_ok=True)
    os.environ["PDFSTUDIO_ROOT"] = web_root
    os.environ["PDFSTUDIO_DATA_DIR"] = data_dir
    os.environ["PDFSTUDIO_ANDROID"] = "1"
    os.environ.setdefault("PDFE_QUIET", "1")

    # Import after setting the environment so server.ROOT and server.DATA use
    # Android's extracted asset directory and private app storage.
    import server

    if _server is not None:
        return _server.server_address[1]

    last_error = None
    for candidate in range(int(port), int(port) + 20):
        try:
            httpd = server.make_server("127.0.0.1", candidate)
            break
        except OSError as exc:
            last_error = exc
            httpd = None
    if httpd is None:
        raise RuntimeError(f"Could not bind a local port: {last_error}")

    actual_port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, name="PDFStudioServer", daemon=True).start()
    _server = httpd
    try:
        with open(os.path.join(server.DATA, "port.txt"), "w", encoding="utf-8") as f:
            f.write(str(actual_port))
    except Exception:
        pass
    return actual_port


def stop_server():
    """Stop the in-process server when the activity is destroyed."""
    global _server
    if _server is not None:
        try:
            _server.shutdown()
            _server.server_close()
        except Exception:
            pass
        _server = None
