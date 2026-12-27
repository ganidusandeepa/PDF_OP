"""Python bridge for the PDF Studio Android app.

Starts the existing PDF Studio HTTP server inside the Chaquopy runtime and
provides small PDF helpers (text extraction, annotations and page operations)
used by the native Android viewer.
"""

import json
import os
import re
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
    httpd = None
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


def set_pending_open(path):
    """Queue a PDF for the web editor to pick up through /api/launch-file/raw."""
    import server

    server.set_pending_open(os.path.abspath(path))


# ---------------------------------------------------------------------------
# Native viewer helpers
# ---------------------------------------------------------------------------

def _hex_to_rgb(color):
    s = str(color or "#000000").strip().lstrip("#")
    if len(s) == 8:
        s = s[2:]
    if len(s) != 6:
        s = "000000"
    try:
        return [int(s[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    except ValueError:
        return [0.0, 0.0, 0.0]


def _rgb_to_hex(rgb):
    try:
        vals = [max(0, min(255, int(round(float(v) * 255)))) for v in list(rgb)[:3]]
        if len(vals) < 3:
            return "#000000"
        return "#%02X%02X%02X" % tuple(vals)
    except Exception:
        return "#000000"


def _page_dims(page):
    box = page.mediabox
    w = float(box.width)
    h = float(box.height)
    try:
        rot = int(page.rotation or 0) % 360
    except Exception:
        rot = 0
    if rot not in (0, 90, 180, 270):
        rot = 0
    if rot in (90, 270):
        return w, h, h, w, rot
    return w, h, w, h, rot


def _to_display(x, y, w, h, rot):
    """Map unrotated PDF coordinates to displayed (rotated) page coordinates."""
    if rot == 90:
        return y, w - x
    if rot == 180:
        return w - x, h - y
    if rot == 270:
        return h - y, x
    return x, y


def _from_display(x, y, w, h, rot):
    """Map displayed (rotated) page coordinates back to unrotated PDF space."""
    if rot == 90:
        return w - y, x
    if rot == 180:
        return w - x, h - y
    if rot == 270:
        return y, h - x
    return x, y


def _rect_to_display(rect, w, h, rot):
    x1, y1, x2, y2 = [float(v) for v in rect]
    p1 = _to_display(x1, y1, w, h, rot)
    p2 = _to_display(x2, y2, w, h, rot)
    return [min(p1[0], p2[0]), min(p1[1], p2[1]), max(p1[0], p2[0]), max(p1[1], p2[1])]


def _rect_from_display(rect, w, h, rot):
    x1, y1, x2, y2 = [float(v) for v in rect]
    p1 = _from_display(x1, y1, w, h, rot)
    p2 = _from_display(x2, y2, w, h, rot)
    return [min(p1[0], p2[0]), min(p1[1], p2[1]), max(p1[0], p2[0]), max(p1[1], p2[1])]


def read_annotations(path):
    """Return native PDF Studio annotations as a JSON list in displayed coordinates."""
    from pypdf import PdfReader

    reader = PdfReader(path)
    out = []
    for idx, page in enumerate(reader.pages):
        annots = page.annotations
        if not annots:
            continue
        w, h, dw, dh, rot = _page_dims(page)
        for ref in annots:
            try:
                obj = ref.get_object()
            except Exception:
                continue
            if not isinstance(obj, dict):
                continue
            if not obj.get("/PDFStudioNative"):
                continue
            subtype = str(obj.get("/Subtype", ""))
            if subtype == "/Ink":
                try:
                    color = _rgb_to_hex(obj.get("/C", [0, 0, 0]))
                except Exception:
                    color = "#000000"
                try:
                    opacity = float(obj.get("/CA", 1.0))
                except Exception:
                    opacity = 1.0
                border = obj.get("/Border") or []
                try:
                    width = float(border[2]) if len(border) > 2 else 2.0
                except Exception:
                    width = 2.0
                ink = obj.get("/InkList") or []
                strokes = []
                for stroke in ink:
                    try:
                        vals = [float(v) for v in stroke]
                    except Exception:
                        continue
                    pts = []
                    for i in range(0, len(vals) - 1, 2):
                        dx, dy = _to_display(vals[i], vals[i + 1], w, h, rot)
                        pts.append([round(dx, 2), round(dy, 2)])
                    if pts:
                        strokes.append(pts)
                if not strokes:
                    continue
                typ = "highlight" if opacity < 0.9 else "ink"
                out.append({
                    "page": idx,
                    "type": typ,
                    "color": color,
                    "opacity": opacity,
                    "width": width,
                    "strokes": strokes,
                })
            elif subtype == "/FreeText":
                rect = obj.get("/Rect")
                if not rect:
                    continue
                try:
                    drect = _rect_to_display(rect, w, h, rot)
                except Exception:
                    continue
                text = str(obj.get("/Contents", ""))
                ds = str(obj.get("/DS", ""))
                da = str(obj.get("/DA", ""))
                color = None
                m = re.search(r"color:\s*#?([0-9a-fA-F]{6})", ds)
                if m:
                    color = "#" + m.group(1).upper()
                if not color:
                    try:
                        color = _rgb_to_hex(obj.get("/C", [0, 0, 0]))
                    except Exception:
                        color = "#111827"
                fs = 12.0
                m = re.search(r"([0-9.]+)\s*pt", ds)
                if not m:
                    m = re.search(r"([0-9.]+)\s+Tf", da)
                if m:
                    try:
                        fs = float(m.group(1))
                    except Exception:
                        fs = 12.0
                out.append({
                    "page": idx,
                    "type": "text",
                    "color": color,
                    "opacity": 1.0,
                    "width": 1.0,
                    "text": text,
                    "rect": [round(v, 2) for v in drect],
                    "fontSize": fs,
                })
    return json.dumps(out)


def _strip_native_annotations(writer):
    from pypdf.generic import ArrayObject, DictionaryObject, NameObject

    for page in writer.pages:
        annots = page.get("/Annots")
        if not annots:
            continue
        try:
            arr = annots.get_object()
        except Exception:
            continue
        if not isinstance(arr, list):
            continue
        kept = ArrayObject()
        for ref in arr:
            try:
                obj = ref.get_object()
            except Exception:
                obj = ref
            if isinstance(obj, DictionaryObject) and obj.get("/PDFStudioNative"):
                continue
            kept.append(ref)
        if len(kept) == 0:
            try:
                del page[NameObject("/Annots")]
            except Exception:
                pass
        else:
            page[NameObject("/Annots")] = kept


def save_annotations(src, dst, annotations_json):
    """Write the native annotation list into a copy of src, replacing old native ones."""
    from pypdf import PdfReader, PdfWriter
    from pypdf.annotations import FreeText
    from pypdf.generic import (
        ArrayObject,
        BooleanObject,
        DictionaryObject,
        FloatObject,
        NameObject,
        NumberObject,
    )

    items = json.loads(annotations_json or "[]")
    reader = PdfReader(src)
    writer = PdfWriter(clone_from=reader)
    _strip_native_annotations(writer)

    for item in items:
        try:
            page_idx = int(item.get("page", 0))
        except Exception:
            continue
        if page_idx < 0 or page_idx >= len(writer.pages):
            continue
        page = writer.pages[page_idx]
        w, h, dw, dh, rot = _page_dims(page)
        typ = str(item.get("type", "ink"))
        color = _hex_to_rgb(item.get("color", "#000000"))
        try:
            opacity = float(item.get("opacity", 1.0))
        except Exception:
            opacity = 1.0
        try:
            width = float(item.get("width", 2.0))
        except Exception:
            width = 2.0

        if typ in ("ink", "highlight"):
            strokes_disp = item.get("strokes") or []
            ink_list = ArrayObject()
            minx = miny = 1e12
            maxx = maxy = -1e12
            for stroke in strokes_disp:
                arr = ArrayObject()
                for pt in stroke:
                    try:
                        x, y = _from_display(float(pt[0]), float(pt[1]), w, h, rot)
                    except Exception:
                        continue
                    arr.append(FloatObject(round(x, 2)))
                    arr.append(FloatObject(round(y, 2)))
                    minx = min(minx, x)
                    maxx = max(maxx, x)
                    miny = min(miny, y)
                    maxy = max(maxy, y)
                if len(arr) >= 2:
                    ink_list.append(arr)
            if len(ink_list) == 0:
                continue
            pad = max(width, 1.0)
            ann = DictionaryObject()
            ann[NameObject("/Type")] = NameObject("/Annot")
            ann[NameObject("/Subtype")] = NameObject("/Ink")
            ann[NameObject("/Rect")] = ArrayObject([
                FloatObject(round(minx - pad, 2)),
                FloatObject(round(miny - pad, 2)),
                FloatObject(round(maxx + pad, 2)),
                FloatObject(round(maxy + pad, 2)),
            ])
            ann[NameObject("/InkList")] = ink_list
            ann[NameObject("/C")] = ArrayObject([FloatObject(c) for c in color])
            ann[NameObject("/CA")] = FloatObject(opacity)
            ann[NameObject("/Border")] = ArrayObject([
                NumberObject(0),
                NumberObject(0),
                FloatObject(width),
            ])
            ann[NameObject("/F")] = NumberObject(4)
            if typ == "highlight":
                ann[NameObject("/BM")] = NameObject("/Multiply")
            ann[NameObject("/PDFStudioNative")] = BooleanObject(True)
            writer.add_annotation(page_idx, ann)
        elif typ == "text":
            rect_disp = item.get("rect") or [0, 0, 100, 30]
            try:
                rect = _rect_from_display(rect_disp, w, h, rot)
            except Exception:
                continue
            text = str(item.get("text", ""))
            try:
                fs = float(item.get("fontSize", 12.0))
            except Exception:
                fs = 12.0
            hexc = "%02x%02x%02x" % tuple(int(round(c * 255)) for c in color)
            ann = FreeText(
                text=text,
                rect=tuple(rect),
                font_size=f"{fs}pt",
                font_color=hexc,
                background_color="fff7cc",
                border_color="f59e0b",
            )
            ann[NameObject("/PDFStudioNative")] = BooleanObject(True)
            if rot:
                ann[NameObject("/Rotate")] = NumberObject(rot)
            writer.add_annotation(page_idx, ann)

    with open(dst, "wb") as f:
        writer.write(f)
    return True


def apply_page_op(src, dst, op, page_index):
    """Apply a page operation and write the result to dst. Returns the new page count."""
    from pypdf import PdfReader, PdfWriter

    reader = PdfReader(src)
    writer = PdfWriter(clone_from=reader)
    n = len(writer.pages)
    if n == 0:
        raise ValueError("Document has no pages")
    i = max(0, min(int(page_index), n - 1))
    op = str(op)

    if op == "rotate_right":
        writer.pages[i].rotate(90)
    elif op == "rotate_left":
        writer.pages[i].rotate(-90)
    elif op == "delete":
        if n > 1:
            writer.remove_page(i)
    elif op == "move_left":
        if i > 0:
            page = writer.pages[i]
            writer.remove_page(i)
            writer.insert_page(page, i - 1)
    elif op == "move_right":
        if i < n - 1:
            page = writer.pages[i]
            writer.remove_page(i)
            writer.insert_page(page, i + 1)
    elif op == "duplicate":
        writer.add_page(reader.pages[i])
    elif op == "add_blank_after":
        box = writer.pages[i].mediabox
        writer.insert_blank_page(width=float(box.width), height=float(box.height), index=i + 1)
    elif op == "add_blank_end":
        box = writer.pages[-1].mediabox
        writer.add_blank_page(width=float(box.width), height=float(box.height))
    else:
        raise ValueError(f"Unknown page operation: {op}")

    with open(dst, "wb") as f:
        writer.write(f)
    return len(writer.pages)


def extract_text(path):
    """Return a JSON list with the extracted text of every page."""
    from pypdf import PdfReader

    reader = PdfReader(path)
    out = []
    for page in reader.pages:
        try:
            out.append(page.extract_text() or "")
        except Exception:
            out.append("")
    return json.dumps(out)


def merge_pdfs(dst, paths_json):
    """Merge PDF files listed in a JSON array into dst. Returns the page count."""
    from pypdf import PdfWriter

    paths = json.loads(paths_json or "[]")
    writer = PdfWriter()
    for path in paths:
        writer.append(str(path))
    with open(dst, "wb") as f:
        writer.write(f)
    return len(writer.pages)
