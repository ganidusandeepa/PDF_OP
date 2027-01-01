"""Python bridge for the PDF OP Android app.

Starts the existing PDF OP HTTP server inside the Chaquopy runtime and
provides small PDF helpers (text extraction, annotations and page operations)
used by the native Android viewer.
"""

import json
import math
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


def _page_box(page):
    """Return (origin_x, origin_y, width, height) of the visible CropBox."""
    box = None
    try:
        box = page.cropbox
    except Exception:
        box = None
    if box is None:
        try:
            box = page.mediabox
        except Exception:
            box = None
    try:
        x0 = float(box.left)
        y0 = float(box.bottom)
        x1 = float(box.right)
        y1 = float(box.top)
        w = x1 - x0
        h = y1 - y0
        if w <= 0 or h <= 0:
            raise ValueError("empty page box")
    except Exception:
        try:
            mbox = page.mediabox
            x0 = float(mbox.left)
            y0 = float(mbox.bottom)
            w = float(mbox.width)
            h = float(mbox.height)
        except Exception:
            x0 = y0 = 0.0
            w, h = 595.0, 842.0
    return x0, y0, max(1.0, w), max(1.0, h)


def _page_dims(page):
    _, _, w, h = _page_box(page)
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
    """Return native PDF OP annotations as a JSON list in displayed coordinates."""
    from pypdf import PdfReader

    reader = PdfReader(path)
    out = []
    for idx, page in enumerate(reader.pages):
        annots = page.annotations
        if not annots:
            continue
        w, h, dw, dh, rot = _page_dims(page)
        ox, oy, _, _ = _page_box(page)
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
                        dx, dy = _to_display(vals[i] - ox, vals[i + 1] - oy, w, h, rot)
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
                    raw_rect = [float(v) for v in rect]
                    rel_rect = [raw_rect[0] - ox, raw_rect[1] - oy,
                                raw_rect[2] - ox, raw_rect[3] - oy]
                    drect = _rect_to_display(rel_rect, w, h, rot)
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
        ox, oy, _, _ = _page_box(page)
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
                        x += ox
                        y += oy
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
                rel = _rect_from_display(rect_disp, w, h, rot)
                rect = [rel[0] + ox, rel[1] + oy, rel[2] + ox, rel[3] + oy]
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


# ---------------------------------------------------------------------------
# Content-stream text and image editing
# ---------------------------------------------------------------------------

def _resolve_obj(obj):
    try:
        if hasattr(obj, "get_object"):
            return obj.get_object()
    except Exception:
        pass
    return obj


def _num(value, default=0.0):
    try:
        return float(value)
    except Exception:
        return float(default)


def _mat_mul(m, n):
    return [
        m[0] * n[0] + m[2] * n[1],
        m[1] * n[0] + m[3] * n[1],
        m[0] * n[2] + m[2] * n[3],
        m[1] * n[2] + m[3] * n[3],
        m[0] * n[4] + m[2] * n[5] + m[4],
        m[1] * n[4] + m[3] * n[5] + m[5],
    ]


def _apply_mat(m, x, y):
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]


def _op_name(op):
    if isinstance(op, bytes):
        return op.decode("latin-1", "replace")
    return str(op)


def _page_ops(page):
    try:
        contents = page.get_contents()
    except Exception:
        return []
    if contents is None:
        return []
    try:
        return list(contents.operations)
    except Exception:
        try:
            from pypdf.generic import ContentStream
            return list(ContentStream(contents, None).operations)
        except Exception:
            return []


def _page_resources(page):
    try:
        res = page.get_inherited("/Resources")
    except Exception:
        res = page.get("/Resources")
    res = _resolve_obj(res)
    return res if isinstance(res, dict) else None


def _font_widths(font):
    font = _resolve_obj(font)
    if not isinstance(font, dict):
        return {}, 500.0
    widths = {}
    try:
        first = int(font.get("/FirstChar", 0))
    except Exception:
        first = 0
    arr = _resolve_obj(font.get("/Widths"))
    if isinstance(arr, (list, tuple)):
        for i, w in enumerate(arr):
            widths[first + i] = _num(w, 500.0)
    if not widths:
        try:
            desc = _resolve_obj(font.get("/DescendantFonts"))
            if isinstance(desc, (list, tuple)) and desc:
                d0 = _resolve_obj(desc[0])
                if isinstance(d0, dict):
                    dw = _num(d0.get("/DW", 1000.0), 1000.0) or 1000.0
                    w_arr = _resolve_obj(d0.get("/W"))
                    if isinstance(w_arr, (list, tuple)):
                        i = 0
                        while i < len(w_arr):
                            c1 = int(_num(w_arr[i]))
                            if i + 1 < len(w_arr) and isinstance(_resolve_obj(w_arr[i + 1]), (list, tuple)):
                                ws = _resolve_obj(w_arr[i + 1])
                                for j, w in enumerate(ws):
                                    widths[c1 + j] = _num(w, dw)
                                i += 2
                            elif i + 2 < len(w_arr):
                                c2 = int(_num(w_arr[i + 1]))
                                w = _num(w_arr[i + 2], dw)
                                for c in range(c1, min(c2, c1 + 65535) + 1):
                                    widths[c] = w
                                i += 3
                            else:
                                break
                    return widths, dw
        except Exception:
            pass
        return {}, 500.0
    return widths, _num(font.get("/MissingWidth", 500.0), 500.0) or 500.0


def _font_object(fd):
    if not isinstance(fd, dict):
        return None
    try:
        from pypdf.generic._font import Font
        return Font.from_font_resource(fd)
    except Exception:
        return None


def _string_bytes(value):
    if hasattr(value, "original_bytes"):
        try:
            raw = value.original_bytes
            if isinstance(raw, (bytes, bytearray)):
                return bytes(raw)
        except Exception:
            pass
    if hasattr(value, "get_original_bytes"):
        try:
            return bytes(value.get_original_bytes())
        except Exception:
            pass
    if isinstance(value, (bytes, bytearray)):
        return bytes(value)
    try:
        return str(value).encode("latin-1", "replace")
    except Exception:
        return b""


def _string_text(value):
    raw = _string_bytes(value)
    if raw.startswith(b"\xfe\xff"):
        try:
            return raw[2:].decode("utf-16-be", "replace")
        except Exception:
            pass
    if raw.startswith(b"\xff\xfe"):
        try:
            return raw[2:].decode("utf-16-le", "replace")
        except Exception:
            pass
    try:
        return raw.decode("latin-1", "replace")
    except Exception:
        return ""


def _decode_shown_string(value, font_obj, widths, default, fs, hs, char_space, word_space):
    """Return (unicode text, advance in unscaled text space units)."""
    raw = _string_bytes(value)
    if font_obj is not None:
        try:
            codes = font_obj.decode(raw)
            chars = font_obj.get_unicode_characters(codes)
            text = "".join(chars)
            adv = font_obj.get_advance(
                codes,
                font_size=fs,
                character_spacing=char_space,
                word_spacing=word_space,
                horizontal_scaling=hs,
            ) / 1000.0
            return text, adv
        except Exception:
            pass
    text = _string_text(raw)
    adv = 0.0
    for code in raw:
        w0 = widths.get(code, default) / 1000.0
        step = w0 * fs + char_space
        if code == 32:
            step += word_space
        adv += step * hs
    return text, adv


def _encode_with_font(font_obj, text):
    """Encode text with an existing font's encoding. Returns bytes or None.

    ``Font.decode`` returns one character per character code: for simple fonts
    that is ``chr(byte)``; for composite fonts it is the decoded code string
    (usually UTF-16BE). ``character_map`` maps those decoded code characters to
    Unicode text. We build the inverse map from both sources so editing keeps
    the original font, including Type0/ToUnicode fonts.
    """
    if font_obj is None or text is None:
        return None
    try:
        encoding = getattr(font_obj, "encoding", None)
        cmap = getattr(font_obj, "character_map", None)
        if not isinstance(cmap, dict):
            cmap = {}
        if isinstance(encoding, dict):
            reverse = {}
            for key, value in cmap.items():
                if isinstance(value, str) and len(value) == 1:
                    if isinstance(key, int):
                        code = chr(key)
                    else:
                        code = str(key)
                    if len(code) == 1:
                        reverse.setdefault(value, code)
            for code, value in encoding.items():
                if isinstance(value, str) and len(value) == 1:
                    try:
                        code_char = chr(int(code))
                    except Exception:
                        continue
                    reverse.setdefault(value, code_char)
            if not reverse:
                return None
            out = bytearray()
            for ch in text:
                code = reverse.get(ch)
                if code is None:
                    return None
                value = ord(code)
                if value > 255:
                    return None
                out.append(value)
            return bytes(out)
        # Composite / multi-byte font. Keys in character_map are decoded code
        # strings (see Font.decode); encode them back with the font encoding.
        if not isinstance(encoding, str):
            return None
        reverse = {}
        for key, value in cmap.items():
            if isinstance(value, str) and len(value) == 1 and isinstance(key, str):
                reverse.setdefault(value, key)
        if not reverse:
            return None
        out = bytearray()
        for ch in text:
            code = reverse.get(ch)
            if code is None:
                return None
            try:
                out.extend(code.encode(encoding, "surrogatepass"))
            except Exception:
                return None
        return bytes(out)
    except Exception:
        return None


def _color_hex_from_state(fill):
    return _rgb_to_hex([fill[0], fill[1], fill[2]])


def _analyze_page_content(page):
    """Analyze page content (including Form XObjects).

    Returns (ops, text_ops, images, dims, streams). ``streams`` holds the
    mutable operation lists and owner objects for the page and every form
    XObject that was traversed.
    """
    from pypdf.generic import ArrayObject, ContentStream

    w, h, dw, dh, rot = _page_dims(page)
    ox, oy, _, _ = _page_box(page)
    pdf = getattr(page, "pdf", None)
    page_res = _page_resources(page) or {}
    streams = []
    text_ops = []
    images = []
    active_forms = set()

    def new_stream(owner, resources, resource_dict=None, resource_name=None):
        node = {
            "owner": owner,
            "resources": resources if isinstance(resources, dict) else {},
            "resource_dict": resource_dict,
            "resource_name": resource_name,
            "ops": [],
        }
        streams.append(node)
        return len(streams) - 1

    def get_ops_for(owner, top_level):
        if top_level:
            return _page_ops(page)
        try:
            return list(ContentStream(owner, pdf).operations)
        except Exception:
            try:
                data = owner.get_data()
                return list(ContentStream(ContentStream(None, pdf), pdf).operations) if False else []
            except Exception:
                return []

    top_id = new_stream(None, page_res)
    streams[top_id]["ops"] = get_ops_for(None, True)
    initial_ops = streams[top_id]["ops"]

    def walk(stream_id, base_ctm, inherited_state):
        node = streams[stream_id]
        ops = node["ops"]
        resources = node["resources"]
        fonts = _resolve_obj(resources.get("/Font")) if isinstance(resources, dict) else {}
        xobjects = _resolve_obj(resources.get("/XObject")) if isinstance(resources, dict) else {}
        if not isinstance(fonts, dict):
            fonts = {}
        if not isinstance(xobjects, dict):
            xobjects = {}
        font_cache = {}

        def get_font(name):
            key = str(name or "")
            if key in font_cache:
                return font_cache[key]
            fd = _resolve_obj(fonts.get(key)) if key else None
            widths, default = _font_widths(fd)
            info = (fd, widths, default, _font_object(fd))
            font_cache[key] = info
            return info

        local_ctm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
        tm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
        tlm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
        state = {
            "font": None,
            "fontSize": 0.0,
            "leading": 0.0,
            "hScale": 1.0,
            "rise": 0.0,
            "charSpace": 0.0,
            "wordSpace": 0.0,
            "tr": 0,
            "fill": [0.0, 0.0, 0.0],
        }
        if inherited_state:
            for k in ("font", "fontSize", "leading", "hScale", "rise",
                      "charSpace", "wordSpace", "tr"):
                if k in inherited_state:
                    state[k] = inherited_state[k]
            state["fill"] = list(inherited_state.get("fill", [0.0, 0.0, 0.0]))
        stack = []
        in_text = False
        block_id = 0

        def save_state():
            return {
                "ctm": list(local_ctm), "tm": list(tm), "tlm": list(tlm),
                "inText": in_text,
                "font": state["font"], "fontSize": state["fontSize"],
                "leading": state["leading"], "hScale": state["hScale"],
                "rise": state["rise"], "charSpace": state["charSpace"],
                "wordSpace": state["wordSpace"], "tr": state["tr"],
                "fill": list(state["fill"]),
            }

        def restore_state(saved):
            nonlocal local_ctm, tm, tlm, in_text
            local_ctm = saved["ctm"]
            tm = saved["tm"]
            tlm = saved["tlm"]
            in_text = saved["inText"]
            state.update({k: saved[k] for k in (
                "font", "fontSize", "leading", "hScale", "rise",
                "charSpace", "wordSpace", "tr", "fill")})

        for idx, entry in enumerate(ops):
            try:
                operands, op_raw = entry
            except Exception:
                continue
            op = _op_name(op_raw)
            a = operands if isinstance(operands, (list, tuple)) else []

            if op == "q":
                stack.append(save_state())
            elif op == "Q":
                if stack:
                    restore_state(stack.pop())
            elif op == "cm" and len(a) >= 6:
                local_ctm = _mat_mul(local_ctm, [_num(v) for v in a[:6]])
            elif op == "BT":
                tm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
                tlm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
                in_text = True
                block_id += 1
            elif op == "ET":
                in_text = False
            elif op == "Tf" and len(a) >= 2:
                state["font"] = str(a[0])
                state["fontSize"] = _num(a[1], 12.0)
            elif op == "Tm" and len(a) >= 6:
                tm = [_num(v) for v in a[:6]]
                tlm = list(tm)
            elif op == "Td" and len(a) >= 2:
                tlm = _mat_mul(tlm, [1, 0, 0, 1, _num(a[0]), _num(a[1])])
                tm = list(tlm)
            elif op == "TD" and len(a) >= 2:
                state["leading"] = -_num(a[1])
                tlm = _mat_mul(tlm, [1, 0, 0, 1, _num(a[0]), _num(a[1])])
                tm = list(tlm)
            elif op == "T*":
                tlm = _mat_mul(tlm, [1, 0, 0, 1, 0, -state["leading"]])
                tm = list(tlm)
            elif op == "TL" and a:
                state["leading"] = _num(a[0])
            elif op == "Tz" and a:
                state["hScale"] = _num(a[0], 100.0) / 100.0
            elif op == "Ts" and a:
                state["rise"] = _num(a[0])
            elif op == "Tc" and a:
                state["charSpace"] = _num(a[0])
            elif op == "Tw" and a:
                state["wordSpace"] = _num(a[0])
            elif op == "Tr" and a:
                state["tr"] = int(_num(a[0]))
            elif op == "rg" and len(a) >= 3:
                state["fill"] = [_num(a[0]), _num(a[1]), _num(a[2])]
            elif op == "g" and a:
                v = _num(a[0])
                state["fill"] = [v, v, v]
            elif op == "k" and len(a) >= 4:
                c, m, y, k = [_num(v) for v in a[:4]]
                state["fill"] = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)]
            elif op in ("sc", "scn"):
                vals = [_num(v) for v in a if isinstance(v, (int, float))]
                if len(vals) == 3:
                    state["fill"] = vals
                elif len(vals) == 1:
                    state["fill"] = [vals[0]] * 3
                elif len(vals) == 4:
                    c, m, y, k = vals
                    state["fill"] = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)]
            elif op in ("Tj", "TJ", "'", '"'):
                if op == "'":
                    tlm = _mat_mul(tlm, [1, 0, 0, 1, 0, -state["leading"]])
                    tm = list(tlm)
                elif op == '"':
                    if len(a) >= 3:
                        state["wordSpace"] = _num(a[0])
                        state["charSpace"] = _num(a[1])
                    tlm = _mat_mul(tlm, [1, 0, 0, 1, 0, -state["leading"]])
                    tm = list(tlm)
                parts = []
                if op in ("Tj", "'", '"'):
                    if a:
                        parts.append(("s", a[-1]))
                elif op == "TJ":
                    if a:
                        arr = _resolve_obj(a[-1])
                        if isinstance(arr, (list, tuple, ArrayObject)):
                            for item in arr:
                                if isinstance(item, (int, float)):
                                    parts.append(("n", float(item)))
                                else:
                                    parts.append(("s", item))
                fs = state["fontSize"]
                hs = state["hScale"]
                fd, widths, default, font_obj = get_font(state["font"])
                global_ctm = _mat_mul(base_ctm, local_ctm)
                trm = _mat_mul(global_ctm, _mat_mul(tm, [fs * hs, 0, 0, fs, 0, state["rise"]]))
                size = math.hypot(trm[2], trm[3]) or abs(fs) or 12.0
                rot_ang = math.atan2(trm[1], trm[0])
                origin = [trm[4], trm[5]]
                text_parts = []
                adv = 0.0
                for kind, val in parts:
                    if kind == "n":
                        adv -= val / 1000.0 * fs * hs
                        continue
                    piece, piece_adv = _decode_shown_string(
                        val, font_obj, widths, default, fs, hs,
                        state["charSpace"], state["wordSpace"])
                    text_parts.append(piece)
                    adv += piece_adv
                text = "".join(text_parts)
                base = _mat_mul(global_ctm, tm)
                sx = math.hypot(base[0], base[1]) or 1.0
                sy = math.hypot(base[2], base[3]) or 1.0
                user_adv = adv * sx
                dirx = base[0] / sx
                diry = base[1] / sx
                user_size = abs(fs) * sy or size
                upx = -diry * user_size
                upy = dirx * user_size
                corners = [
                    [origin[0] - upx * 0.25, origin[1] - upy * 0.25],
                    [origin[0] + dirx * user_adv - upx * 0.25,
                     origin[1] + diry * user_adv - upy * 0.25],
                    [origin[0] + dirx * user_adv + upx * 0.85,
                     origin[1] + diry * user_adv + upy * 0.85],
                    [origin[0] + upx * 0.85, origin[1] + upy * 0.85],
                ]
                disp = [_to_display(cx - ox, cy - oy, w, h, rot) for cx, cy in corners]
                xs = [p[0] for p in disp]
                ys = [p[1] for p in disp]
                drect = [min(xs), min(ys), max(xs), max(ys)]
                if text and state["tr"] != 3:
                    base_font = ""
                    if isinstance(fd, dict):
                        base_font = str(fd.get("/BaseFont", ""))
                    font_lower = base_font.lower()
                    family = "sans"
                    if "times" in font_lower or "serif" in font_lower:
                        family = "serif"
                    elif "courier" in font_lower or "mono" in font_lower:
                        family = "mono"
                    bold = ("bold" in font_lower or "black" in font_lower
                            or "heavy" in font_lower or "semibold" in font_lower)
                    italic = "italic" in font_lower or "oblique" in font_lower
                    text_ops.append({
                        "opIndex": idx,
                        "stream": stream_id,
                        "text": text,
                        "origin": origin,
                        "size": size,
                        "rot": rot_ang,
                        "displayRot": rot_ang - math.radians(rot),
                        "color": _color_hex_from_state(state["fill"]),
                        "fontRes": state["font"],
                        "fontDict": fd,
                        "fontObj": font_obj,
                        "fontFamily": family,
                        "bold": bold,
                        "italic": italic,
                        "userAdvance": user_adv,
                        "userSize": user_size,
                        "dir": [dirx, diry],
                        "rect": drect,
                        "tr": state["tr"],
                        "fontSize": fs,
                        "hScale": hs,
                        "charSpace": state["charSpace"],
                        "wordSpace": state["wordSpace"],
                        "rise": state["rise"],
                        "tm": list(tm),
                        "tlm": list(tlm),
                        "advance": adv,
                        "inText": in_text,
                        "block": (stream_id, block_id),
                    })
                if adv:
                    tm = _mat_mul(tm, [1, 0, 0, 1, adv, 0])
            elif op == "Do" and a:
                name = str(a[0])
                xobj = _resolve_obj(xobjects.get(name))
                if isinstance(xobj, dict):
                    subtype = str(xobj.get("/Subtype", ""))
                    global_ctm = _mat_mul(base_ctm, local_ctm)
                    if subtype == "/Image":
                        corners = [_apply_mat(global_ctm, x, y)
                                   for x, y in ((0, 0), (1, 0), (0, 1), (1, 1))]
                        xs = [p[0] for p in corners]
                        ys = [p[1] for p in corners]
                        rect = _rect_to_display(
                            [min(xs) - ox, min(ys) - oy,
                             max(xs) - ox, max(ys) - oy], w, h, rot)
                        if rect[2] - rect[0] > 1 and rect[3] - rect[1] > 1:
                            images.append({
                                "opIndex": idx,
                                "stream": stream_id,
                                "kind": "xobject",
                                "name": name,
                                "ctm": list(global_ctm),
                                "localCtm": list(local_ctm),
                                "rect": rect,
                            })
                    elif subtype == "/Form":
                        xid = id(xobj)
                        if xid in active_forms or len(streams) > 64:
                            continue
                        matrix = xobj.get("/Matrix")
                        try:
                            if isinstance(matrix, (list, tuple)) and len(matrix) >= 6:
                                form_mat = [_num(v) for v in matrix[:6]]
                            else:
                                form_mat = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
                        except Exception:
                            form_mat = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
                        form_res = _resolve_obj(xobj.get("/Resources"))
                        if not isinstance(form_res, dict):
                            form_res = resources
                        form_id = new_stream(xobj, form_res, xobjects, name)
                        streams[form_id]["ops"] = get_ops_for(xobj, False)
                        form_base = _mat_mul(global_ctm, form_mat)
                        active_forms.add(xid)
                        try:
                            walk(form_id, form_base, dict(state))
                        finally:
                            active_forms.discard(xid)
            elif op == "INLINE IMAGE":
                global_ctm = _mat_mul(base_ctm, local_ctm)
                corners = [_apply_mat(global_ctm, x, y)
                           for x, y in ((0, 0), (1, 0), (0, 1), (1, 1))]
                xs = [p[0] for p in corners]
                ys = [p[1] for p in corners]
                rect = _rect_to_display(
                    [min(xs) - ox, min(ys) - oy,
                     max(xs) - ox, max(ys) - oy], w, h, rot)
                if rect[2] - rect[0] > 1 and rect[3] - rect[1] > 1:
                    images.append({
                        "opIndex": idx,
                        "stream": stream_id,
                        "kind": "inline",
                        "name": "",
                        "ctm": list(global_ctm),
                        "localCtm": list(local_ctm),
                        "rect": rect,
                    })

    walk(top_id, [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], None)

    # Count show operators per text block so edits/removals can preserve
    # text-matrix advance for following runs in the same BT/ET block.
    counts = {}
    for t in text_ops:
        counts[t["block"]] = counts.get(t["block"], 0) + 1
    for t in text_ops:
        t["blockShowCount"] = counts.get(t["block"], 1)

    return initial_ops, text_ops, images, (w, h, dw, dh, rot), streams


def _angle_diff(a, b):
    d = a - b
    while d > math.pi:
        d -= 2 * math.pi
    while d < -math.pi:
        d += 2 * math.pi
    return d


def _color_close(c1, c2):
    return c1 == c2


def _build_text_elements(text_ops):
    elements = []
    for t in text_ops:
        text = t["text"]
        if not text:
            continue
        prev = elements[-1] if elements else None
        merged = False
        if prev is not None:
            same_style = (
                t.get("stream", 0) == prev.get("stream", 0)
                and abs(_angle_diff(t["rot"], prev["rot"])) <= 0.02
                and abs(t["size"] - prev["size"]) <= max(0.35, prev["size"] * 0.12)
                and _color_close(t["color"], prev["color"])
                and t["tr"] == prev["tr"]
            )
            if same_style:
                dx = t["origin"][0] - prev["origin"][0]
                dy = t["origin"][1] - prev["origin"][1]
                c = math.cos(prev["rot"])
                s = math.sin(prev["rot"])
                along = dx * c + dy * s
                perp = -dx * s + dy * c
                gap = along - prev["_advance"]
                tol_perp = max(0.75, prev["size"] * 0.15)
                if (abs(perp) <= tol_perp
                        and gap >= -max(2.0, prev["size"] * 0.5)
                        and gap <= max(6.0, prev["size"] * 0.9)):
                    sep = ""
                    if gap > max(1.5, prev["size"] * 0.12):
                        if not prev["text"].endswith(" ") and not text.startswith(" "):
                            sep = " "
                    prev["text"] += sep + text
                    prev["ops"].append(t["opIndex"])
                    prev["opInfos"].append(t)
                    prev["_advance"] = along + t["userAdvance"]
                    r = t["rect"]
                    pr = prev["rect"]
                    prev["rect"] = [
                        min(pr[0], r[0]), min(pr[1], r[1]),
                        max(pr[2], r[2]), max(pr[3], r[3]),
                    ]
                    merged = True
        if merged:
            continue
        elements.append({
            "text": text,
            "rect": list(t["rect"]),
            "origin": list(t["origin"]),
            "size": t["size"],
            "rot": t["rot"],
            "displayRot": t.get("displayRot", t["rot"]),
            "color": t["color"],
            "fontRes": t["fontRes"],
            "family": t.get("fontFamily", "sans"),
            "bold": bool(t.get("bold", False)),
            "italic": bool(t.get("italic", False)),
            "ops": [t["opIndex"]],
            "opInfos": [t],
            "stream": t.get("stream", 0),
            "_advance": t["userAdvance"],
            "tr": t["tr"],
        })
    for el in elements:
        el.pop("_advance", None)
    return elements


def _public_elements(elements):
    out = []
    for el in elements:
        out.append({
            "text": el["text"],
            "rect": el["rect"],
            "origin": el["origin"],
            "size": el["size"],
            "rot": el["rot"],
            "displayRot": el.get("displayRot", el["rot"]),
            "color": el["color"],
            "fontRes": el["fontRes"],
            "family": el.get("family", "sans"),
            "bold": bool(el.get("bold", False)),
            "italic": bool(el.get("italic", False)),
            "ops": el["ops"],
            "stream": el.get("stream", 0),
            "tr": el["tr"],
        })
    return out


def get_page_text_elements(path, page_index):
    """Return text runs with displayed rects and content-stream op indices."""
    from pypdf import PdfReader

    reader = PdfReader(path)
    i = max(0, min(int(page_index), len(reader.pages) - 1))
    page = reader.pages[i]
    _, text_ops, _, _, _ = _analyze_page_content(page)
    elements = _build_text_elements(text_ops)
    return json.dumps(_public_elements(elements))


def get_page_images(path, page_index):
    """Return images placed on the page with displayed rects."""
    from pypdf import PdfReader

    reader = PdfReader(path)
    i = max(0, min(int(page_index), len(reader.pages) - 1))
    page = reader.pages[i]
    _, _, images, _, _ = _analyze_page_content(page)
    out = []
    for img in images:
        out.append({
            "opIndex": img["opIndex"],
            "stream": img.get("stream", 0),
            "kind": img["kind"],
            "name": img["name"],
            "ctm": img["ctm"],
            "rect": img["rect"],
        })
    return json.dumps(out)


def get_page_content(path, page_index):
    """Return text runs and placed images for one page in a single analysis pass."""
    from pypdf import PdfReader

    reader = PdfReader(path)
    i = max(0, min(int(page_index), len(reader.pages) - 1))
    page = reader.pages[i]
    _, text_ops, images, _, _ = _analyze_page_content(page)
    elements = _build_text_elements(text_ops)
    image_out = []
    for img in images:
        image_out.append({
            "opIndex": img["opIndex"],
            "stream": img.get("stream", 0),
            "kind": img["kind"],
            "name": img["name"],
            "ctm": img["ctm"],
            "rect": img["rect"],
        })
    return json.dumps({
        "text": _public_elements(elements),
        "images": image_out,
    })


def _write_stream_ops(writer, page_index, node, ops, pdf_for_stream):
    from pypdf.generic import ContentStream, DecodedStreamObject, NameObject

    cs = ContentStream(None, pdf_for_stream)
    cs.operations = ops
    data = cs.get_data()
    if node["owner"] is None:
        stream = DecodedStreamObject()
        stream.set_data(data)
        writer.pages[page_index][NameObject("/Contents")] = writer._add_object(stream)
        return
    owner = node["owner"]
    try:
        owner.set_data(data)
        return
    except Exception:
        pass
    stream = DecodedStreamObject()
    stream.set_data(data)
    for key, value in owner.items():
        if str(key) in ("/Filter", "/DecodeParms", "/Length", "/DL"):
            continue
        stream[key] = value
    ref = writer._add_object(stream)
    if node.get("resource_dict") is not None and node.get("resource_name"):
        node["resource_dict"][NameObject(node["resource_name"])] = ref
    else:
        owner.clear()
        owner.update(stream)


def _ensure_resources_dict(owner, fallback=None):
    from pypdf.generic import DictionaryObject, NameObject

    res = None
    if owner is not None:
        try:
            if hasattr(owner, "get_inherited"):
                res = owner.get_inherited("/Resources")
            else:
                res = owner.get("/Resources")
        except Exception:
            res = owner.get("/Resources")
    res = _resolve_obj(res)
    if not isinstance(res, dict):
        res = DictionaryObject()
        if isinstance(fallback, dict):
            for key, value in fallback.items():
                res[key] = value
        if owner is not None:
            owner[NameObject("/Resources")] = res
    return res


def _ensure_font_resource(holder, family, bold, italic, fallback_resources=None):
    from pypdf.generic import DictionaryObject, NameObject

    res = _ensure_resources_dict(holder, fallback_resources)
    fonts = _resolve_obj(res.get("/Font"))
    if not isinstance(fonts, dict):
        fonts = DictionaryObject()
        res[NameObject("/Font")] = fonts
    base = {
        "sans": "Helvetica",
        "serif": "Times-Roman",
        "mono": "Courier",
    }.get(str(family or "sans"), "Helvetica")
    if bold and italic:
        base = {"Helvetica": "Helvetica-BoldOblique",
                "Times-Roman": "Times-BoldItalic",
                "Courier": "Courier-BoldOblique"}.get(base, base)
    elif bold:
        base = {"Helvetica": "Helvetica-Bold",
                "Times-Roman": "Times-Bold",
                "Courier": "Courier-Bold"}.get(base, base)
    elif italic:
        base = {"Helvetica": "Helvetica-Oblique",
                "Times-Roman": "Times-Italic",
                "Courier": "Courier-Oblique"}.get(base, base)
    name = "/PDFOpFont"
    n = 1
    while NameObject(name) in fonts:
        n += 1
        name = "/PDFOpFont%d" % n
    font = DictionaryObject()
    font[NameObject("/Type")] = NameObject("/Font")
    font[NameObject("/Subtype")] = NameObject("/Type1")
    font[NameObject("/BaseFont")] = NameObject("/" + base)
    font[NameObject("/Encoding")] = NameObject("/WinAnsiEncoding")
    fonts[NameObject(name)] = font
    return name


def _replacement_ops(font_name, size, color, text, tm, in_text, h_scale,
                     char_space, word_space, rise):
    from pypdf.generic import ByteStringObject, FloatObject, NameObject, NumberObject

    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    encoded_lines = []
    for line in lines:
        try:
            encoded_lines.append(line.encode("cp1252"))
        except UnicodeEncodeError:
            raise ValueError("This text contains characters the editor cannot encode")
    out = [([], b"q")]
    if not in_text:
        out.append(([], b"BT"))
    out.append(([NameObject(font_name), NumberObject(round(size, 2))], b"Tf"))
    out.append(([FloatObject(round(color[0], 4)), FloatObject(round(color[1], 4)),
                 FloatObject(round(color[2], 4))], b"rg"))
    if abs(h_scale - 1.0) > 1e-4:
        out.append(([NumberObject(round(h_scale * 100.0, 2))], b"Tz"))
    if abs(char_space) > 1e-4:
        out.append(([FloatObject(round(char_space, 3))], b"Tc"))
    if abs(word_space) > 1e-4:
        out.append(([FloatObject(round(word_space, 3))], b"Tw"))
    if abs(rise) > 1e-4:
        out.append(([FloatObject(round(rise, 3))], b"Ts"))
    out.append(([FloatObject(round(_num(v), 5)) for v in tm], b"Tm"))
    lh = size * 1.25
    for line_idx, encoded in enumerate(encoded_lines):
        if line_idx > 0:
            out.append(([NumberObject(0), FloatObject(round(-lh, 2))], b"Td"))
        if encoded:
            out.append(([ByteStringObject(encoded)], b"Tj"))
    if not in_text:
        out.append(([], b"ET"))
    out.append(([], b"Q"))
    return out


def _replacement_advance(holder, font_name, size, text, h_scale,
                         char_space, word_space):
    """Approximate unscaled advance of replacement text in the last line."""
    from pypdf.generic import NameObject

    res = _ensure_resources_dict(holder)
    fonts = _resolve_obj(res.get("/Font")) if isinstance(res, dict) else None
    fd = None
    if isinstance(fonts, dict):
        fd = _resolve_obj(fonts.get(NameObject(font_name)))
    font_obj = _font_object(fd)
    lines = str(text).replace("\r\n", "\n").replace("\r", "\n").split("\n")
    last = lines[-1] if lines else ""
    if font_obj is not None:
        try:
            raw = last.encode("cp1252", "replace")
            codes = font_obj.decode(raw)
            return font_obj.get_advance(
                codes,
                font_size=size,
                character_spacing=char_space,
                word_spacing=word_space,
                horizontal_scaling=h_scale,
            ) / 1000.0
        except Exception:
            pass
    widths, default = _font_widths(fd)
    adv = 0.0
    for b in last.encode("cp1252", "replace"):
        step = widths.get(b, default) / 1000.0 * size + char_space
        if b == 32:
            step += word_space
        adv += step * h_scale
    return adv


def _advance_preserve_op(advance, fs, hs):
    from pypdf.generic import ArrayObject, FloatObject

    denom = fs * hs
    if abs(denom) < 1e-6:
        return None
    num = -advance * 1000.0 / denom
    if abs(num) < 1e-4:
        return None
    return ([ArrayObject([FloatObject(round(num, 4))])], b"TJ")


def apply_text_edit(src, dst, page_index, element_json, new_text, opts_json):
    """Replace a text run in the page or form content stream with new text."""
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import ByteStringObject, FloatObject, NameObject, NumberObject

    reader = PdfReader(src)
    writer = PdfWriter(clone_from=reader)
    n = len(writer.pages)
    if n == 0:
        raise ValueError("Document has no pages")
    i = max(0, min(int(page_index), n - 1))
    page = writer.pages[i]
    ops, text_ops, _, _, streams = _analyze_page_content(page)
    elem = json.loads(element_json or "{}")
    opts = json.loads(opts_json or "{}")
    stream_id = int(_num(elem.get("stream", 0), 0))
    if stream_id < 0 or stream_id >= len(streams):
        stream_id = 0
    node = streams[stream_id]
    ops = list(node["ops"])

    target_indices = []
    for v in (elem.get("ops") or []):
        try:
            target_indices.append(int(v))
        except Exception:
            continue
    if not target_indices:
        elements = _build_text_elements(text_ops)
        want_text = str(elem.get("text", ""))
        want_origin = elem.get("origin") or [0, 0]
        best = None
        best_score = 1e9
        for candidate in elements:
            if candidate.get("stream", 0) != stream_id:
                continue
            if candidate["text"] != want_text:
                continue
            d = math.hypot(candidate["origin"][0] - _num(want_origin[0]),
                           candidate["origin"][1] - _num(want_origin[1]))
            if d < best_score:
                best_score = d
                best = candidate
        if best is None or best_score > 2.0:
            raise ValueError("Text element not found in the PDF content")
        target_indices = [int(v) for v in best["ops"]]

    target_infos = [t for t in text_ops
                    if t.get("stream", 0) == stream_id and t["opIndex"] in target_indices]
    target_infos.sort(key=lambda t: target_indices.index(t["opIndex"]))
    if not target_infos:
        raise ValueError("Text element not found in the PDF content")
    target_info = target_infos[0]

    text = str(new_text if new_text is not None else "")
    size = _num(target_info.get("fontSize"), 0.0)
    if size <= 0:
        size = _num(opts.get("fontSize"), 0.0)
    if size <= 0:
        size = _num(elem.get("size"), 12.0) or 12.0
    color_hex = str(opts.get("color") or elem.get("color") or target_info.get("color") or "#111827")
    color = _hex_to_rgb(color_hex)
    family = str(opts.get("family") or elem.get("family") or target_info.get("fontFamily") or "sans")
    bold = bool(opts.get("bold", elem.get("bold", target_info.get("bold", False))))
    italic = bool(opts.get("italic", elem.get("italic", target_info.get("italic", False))))
    font_name = _ensure_font_resource(
        page if node["owner"] is None else node["owner"], family, bold, italic,
        node.get("resources"))

    target_set = set(target_indices)
    first_index = min(target_indices)
    last_index = max(target_indices)
    later_show = any(
        t.get("stream", 0) == stream_id
        and t["opIndex"] > last_index
        and t.get("block") == target_info.get("block")
        for t in text_ops
    )

    # Fast path: replace the original show operand in place, preserving the
    # exact font, position, clip and z-order. This handles the common case
    # where the edited text stays on one line and fits the original font.
    direct = False
    encoded = None
    new_adv = None
    font_obj = target_info.get("fontObj")
    if (text and "\n" not in text and "\r" not in text
            and len(target_infos) >= 1 and target_info["opIndex"] == first_index):
        encoded = _encode_with_font(font_obj, text)
        color_same = _hex_to_rgb(target_info.get("color", "#000000")) == color
        size_same = abs(size - _num(target_info.get("fontSize"), size)) < 0.01
        if encoded is not None and color_same and size_same:
            try:
                codes = font_obj.decode(encoded)
                new_adv = font_obj.get_advance(
                    codes,
                    font_size=_num(target_info.get("fontSize"), size),
                    character_spacing=_num(target_info.get("charSpace"), 0.0),
                    word_spacing=_num(target_info.get("wordSpace"), 0.0),
                    horizontal_scaling=_num(target_info.get("hScale"), 1.0),
                ) / 1000.0
                direct = True
            except Exception:
                direct = False

    new_ops = []
    inserted_replacement = False
    for idx, entry in enumerate(ops):
        if idx not in target_set:
            new_ops.append(entry)
            continue
        op_name = _op_name(entry[1])
        if not inserted_replacement:
            if direct:
                if op_name in ("Tj", "'", '"'):
                    operands = list(entry[0])
                    if operands:
                        operands[-1] = ByteStringObject(encoded)
                        new_ops.append((operands, entry[1]))
                    else:
                        new_ops.append(entry)
                else:  # TJ
                    new_ops.append(([ByteStringObject(encoded)], b"Tj"))
                inserted_replacement = True
                if later_show:
                    orig_adv = _num(target_info.get("advance"), 0.0)
                    preserve = _advance_preserve_op(
                        orig_adv - (new_adv or 0.0),
                        _num(target_info.get("fontSize"), size),
                        _num(target_info.get("hScale"), 1.0))
                    if preserve is not None:
                        new_ops.append(preserve)
                continue
            if text:
                replacement = _replacement_ops(
                    font_name, size, color, text, target_info["tm"],
                    bool(target_info.get("inText", False)),
                    _num(target_info.get("hScale"), 1.0),
                    _num(target_info.get("charSpace"), 0.0),
                    _num(target_info.get("wordSpace"), 0.0),
                    _num(target_info.get("rise"), 0.0))
                new_ops.extend(replacement)
                if later_show:
                    rep_adv = _replacement_advance(
                        page if node["owner"] is None else node["owner"],
                        font_name, size, text,
                        _num(target_info.get("hScale"), 1.0),
                        _num(target_info.get("charSpace"), 0.0),
                        _num(target_info.get("wordSpace"), 0.0))
                    preserve = _advance_preserve_op(
                        _num(target_info.get("advance"), 0.0) - rep_adv,
                        _num(target_info.get("fontSize"), size),
                        _num(target_info.get("hScale"), 1.0))
                    if preserve is not None:
                        new_ops.append(preserve)
                inserted_replacement = True
                continue
        # Target op is being removed (or was already replaced at first index).
        if op_name == "'":
            new_ops.append(([], b"T*"))
        elif op_name == '"':
            operands = entry[0]
            if len(operands) >= 2:
                new_ops.append(([operands[0]], b"Tw"))
                new_ops.append(([operands[1]], b"Tc"))
            new_ops.append(([], b"T*"))
        if later_show:
            info = next((t for t in target_infos if t["opIndex"] == idx), None)
            if info is not None:
                preserve = _advance_preserve_op(
                    _num(info.get("advance"), 0.0),
                    _num(info.get("fontSize"), size),
                    _num(info.get("hScale"), 1.0))
                if preserve is not None:
                    new_ops.append(preserve)

    _write_stream_ops(writer, i, node, new_ops, reader)
    with open(dst, "wb") as f:
        writer.write(f)
    return True


def _invert_mat(m):
    det = m[0] * m[3] - m[1] * m[2]
    if abs(det) < 1e-12:
        return [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
    inv = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, 0.0, 0.0]
    inv[4] = -(inv[0] * m[4] + inv[2] * m[5])
    inv[5] = -(inv[1] * m[4] + inv[3] * m[5])
    return inv


def _rotation_about_unit_center(rotation, placement_ctm=None):
    """Return a matrix to append with ``cm`` that rotates the placed image.

    The current CTM maps the unit image square to the page. To rotate the
    already placed rectangle around its center in page space, the matrix
    appended to the CTM must be ``C^-1 * P * C`` where ``P`` rotates around the
    page-space center. With no placement CTM this is a rotation about (0.5,0.5)
    in the unit square.
    """
    theta = math.radians(rotation)
    cs = math.cos(theta)
    sn = math.sin(theta)
    if not placement_ctm:
        t1 = [1.0, 0.0, 0.0, 1.0, 0.5, 0.5]
        rmat = [cs, sn, -sn, cs, 0.0, 0.0]
        t2 = [1.0, 0.0, 0.0, 1.0, -0.5, -0.5]
        return _mat_mul(t1, _mat_mul(rmat, t2))
    cx, cy = _apply_mat(placement_ctm, 0.5, 0.5)
    p = _mat_mul([1.0, 0.0, 0.0, 1.0, cx, cy],
                 _mat_mul([cs, sn, -sn, cs, 0.0, 0.0],
                          [1.0, 0.0, 0.0, 1.0, -cx, -cy]))
    inv = _invert_mat(placement_ctm)
    return _mat_mul(inv, _mat_mul(p, placement_ctm))


def _ensure_xobject_resource(holder, writer, jpeg_path, width, height, fallback_resources=None):
    from pypdf.generic import (
        DictionaryObject, NameObject, NumberObject, StreamObject,
    )

    with open(jpeg_path, "rb") as f:
        data = f.read()
    img = StreamObject()
    img._data = data
    img.update({
        NameObject("/Type"): NameObject("/XObject"),
        NameObject("/Subtype"): NameObject("/Image"),
        NameObject("/Width"): NumberObject(int(width)),
        NameObject("/Height"): NumberObject(int(height)),
        NameObject("/ColorSpace"): NameObject("/DeviceRGB"),
        NameObject("/BitsPerComponent"): NumberObject(8),
        NameObject("/Filter"): NameObject("/DCTDecode"),
    })
    img_ref = writer._add_object(img)
    res = _ensure_resources_dict(holder, fallback_resources)
    xobjs = _resolve_obj(res.get("/XObject"))
    if not isinstance(xobjs, dict):
        xobjs = DictionaryObject()
        res[NameObject("/XObject")] = xobjs
    name = "/PDFOpImage"
    n = 1
    while NameObject(name) in xobjs:
        n += 1
        name = "/PDFOpImage%d" % n
    xobjs[NameObject(name)] = img_ref
    return name


def apply_image_op(src, dst, page_index, op_json, opts_json):
    """Replace, rotate or remove an image in the page or form content stream."""
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import FloatObject, NameObject

    reader = PdfReader(src)
    writer = PdfWriter(clone_from=reader)
    n = len(writer.pages)
    if n == 0:
        raise ValueError("Document has no pages")
    i = max(0, min(int(page_index), n - 1))
    page = writer.pages[i]
    _, _, images, dims, streams = _analyze_page_content(page)
    op_info = json.loads(op_json or "{}")
    opts = json.loads(opts_json or "{}")
    want_stream = int(_num(op_info.get("stream", 0), 0))
    target = None
    want_index = op_info.get("opIndex")
    want_rect = op_info.get("rect")
    for img in images:
        if want_index is not None and img["opIndex"] == int(want_index) \
                and img.get("stream", 0) == want_stream:
            target = img
            break
    if target is None and isinstance(want_rect, (list, tuple)) and len(want_rect) >= 4:
        for img in images:
            r = img["rect"]
            if all(abs(_num(r[k]) - _num(want_rect[k])) < 1.5 for k in range(4)):
                target = img
                break
    if target is None:
        raise ValueError("Image not found in the PDF content")
    stream_id = target.get("stream", 0)
    if stream_id < 0 or stream_id >= len(streams):
        stream_id = 0
    node = streams[stream_id]
    ops = list(node["ops"])
    target_index = target["opIndex"]
    if target_index < 0 or target_index >= len(ops):
        raise ValueError("Image not found in the PDF content")
    original_op = ops[target_index]
    replacement = []

    # Optional resize/reposition: opts["rect"] is the desired displayed rect
    # in the same coordinate space as get_page_images(). Build a matrix M to
    # append to the current placement CTM (C) so that the placed image moves
    # and scales to the new rect while preserving any existing rotation/flip.
    resize_matrix = None
    want_rect = opts.get("rect")
    if not opts.get("remove") and isinstance(want_rect, (list, tuple)) and len(want_rect) >= 4:
        try:
            nr = [float(v) for v in want_rect[:4]]
        except Exception:
            raise ValueError("Invalid image rect")
        old_rect = target.get("rect") or []
        if len(old_rect) < 4:
            raise ValueError("Image placement is missing")
        old_w = abs(_num(old_rect[2]) - _num(old_rect[0]))
        old_h = abs(_num(old_rect[3]) - _num(old_rect[1]))
        new_x1, new_x2 = sorted((nr[0], nr[2]))
        new_y1, new_y2 = sorted((nr[1], nr[3]))
        new_w = new_x2 - new_x1
        new_h = new_y2 - new_y1
        if old_w < 0.01 or old_h < 0.01 or new_w < 0.01 or new_h < 0.01:
            raise ValueError("Invalid image size")
        sx = new_w / old_w
        sy = new_h / old_h
        ow, oh, _, _, rot = dims
        ox, oy, _, _ = _page_box(page)
        old_display_tx = (_num(old_rect[0]) + _num(old_rect[2])) / 2.0
        old_display_ty = (_num(old_rect[1]) + _num(old_rect[3])) / 2.0
        new_display_tx = (new_x1 + new_x2) / 2.0
        new_display_ty = (new_y1 + new_y2) / 2.0
        old_ux, old_uy = _from_display(old_display_tx, old_display_ty, ow, oh, rot)
        new_ux, new_uy = _from_display(new_display_tx, new_display_ty, ow, oh, rot)
        old_ux += ox
        old_uy += oy
        new_ux += ox
        new_uy += oy
        if rot in (90, 270):
            ux_scale, uy_scale = sy, sx
        else:
            ux_scale, uy_scale = sx, sy
        a_mat = [
            ux_scale, 0.0, 0.0, uy_scale,
            new_ux - ux_scale * old_ux,
            new_uy - uy_scale * old_uy,
        ]
        ctm = target.get("ctm") or [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
        desired_ctm = _mat_mul(a_mat, ctm)
        resize_matrix = _mat_mul(_invert_mat(ctm), desired_ctm)

    if not opts.get("remove"):
        rotation = _num(opts.get("rotation"), 0.0)
        image_path = opts.get("imagePath")
        if image_path:
            width = int(_num(opts.get("width"), 1))
            height = int(_num(opts.get("height"), 1))
            if width <= 0 or height <= 0:
                raise ValueError("Invalid replacement image size")
            holder = page if node["owner"] is None else node["owner"]
            name = _ensure_xobject_resource(
                holder, writer, image_path, width, height, node.get("resources"))
            # The current graphics state at this op already contains the
            # original placement CTM; draw in the same unit image square.
            replacement.append(([], b"q"))
            if resize_matrix is not None:
                replacement.append(([FloatObject(round(_num(v), 5)) for v in resize_matrix], b"cm"))
            elif abs(rotation) > 0.001:
                new_ctm = _rotation_about_unit_center(
                    rotation, target.get("localCtm") or target.get("ctm"))
                replacement.append(([FloatObject(round(_num(v), 5)) for v in new_ctm], b"cm"))
            replacement.append(([NameObject(name)], b"Do"))
            replacement.append(([], b"Q"))
        elif abs(rotation) > 0.001 or resize_matrix is not None:
            # Rotate or resize the existing image around its placement.
            # The placement CTM is already active at this point in the stream.
            replacement.append(([], b"q"))
            if resize_matrix is not None:
                replacement.append(([FloatObject(round(_num(v), 5)) for v in resize_matrix], b"cm"))
            else:
                new_ctm = _rotation_about_unit_center(
                    rotation, target.get("localCtm") or target.get("ctm"))
                replacement.append(([FloatObject(round(_num(v), 5)) for v in new_ctm], b"cm"))
            if target["kind"] == "xobject" and target["name"]:
                replacement.append(([NameObject(target["name"])], b"Do"))
            else:
                replacement.append(original_op)
                original_op = None
            replacement.append(([], b"Q"))
    ops[target_index:target_index + 1] = replacement

    _write_stream_ops(writer, i, node, ops, reader)
    with open(dst, "wb") as f:
        writer.write(f)
    return True


# ---------------------------------------------------------------------------
# Native tool operations: stamps, compress, protect, bookmarks, forms, OCR
# ---------------------------------------------------------------------------

def _pdf_text_bytes(text):
    raw = str(text if text is not None else "").encode("cp1252", "replace")
    out = bytearray()
    for b in raw:
        if b == 0x5C:
            out += b"\\\\"
        elif b == 0x28:
            out += b"\\("
        elif b == 0x29:
            out += b"\\)"
        elif b < 32 or b > 126:
            out += ("\\%03o" % b).encode("ascii")
        else:
            out.append(b)
    return bytes(out)


def _approx_text_width(text, size):
    narrow = set("il.,'|!:;()[] ")
    wide = set("mwMW@")
    units = 0.0
    for ch in str(text):
        if ch in narrow:
            units += 0.28
        elif ch in wide:
            units += 0.85
        elif ch.isupper():
            units += 0.66
        else:
            units += 0.52
    return units * float(size)


def _append_page_ops(writer, page, extra):
    from pypdf.generic import DecodedStreamObject

    existing = b""
    try:
        contents = page.get_contents()
        if contents is not None:
            existing = contents.get_data()
    except Exception:
        existing = b""
    stream = DecodedStreamObject()
    stream.set_data(b"q\n" + existing + b"\nQ\n" + extra)
    page.replace_contents(stream)


def _ensure_extgstate(page, ca, CA):
    from pypdf.generic import DictionaryObject, FloatObject, NameObject

    res = _ensure_resources_dict(page)
    states = _resolve_obj(res.get("/ExtGState"))
    if not isinstance(states, dict):
        states = DictionaryObject()
        res[NameObject("/ExtGState")] = states
    key = "/PDFOpGS%d" % int(round(float(ca) * 100))
    if NameObject(key) not in states:
        gs = DictionaryObject()
        gs[NameObject("/Type")] = NameObject("/ExtGState")
        gs[NameObject("/ca")] = FloatObject(float(ca))
        gs[NameObject("/CA")] = FloatObject(float(CA))
        states[NameObject(key)] = gs
    return key


def _draw_text_op(font_name, size, color, text, x, y, rotation=0.0, opacity=1.0,
                  mode=0):
    r, g, b = color
    parts = [b"q"]
    if opacity < 0.999:
        parts.append(("/GS0 gs" % ()).encode("ascii") if False else b"")
    parts.append(("%.4f %.4f %.4f rg" % (r, g, b)).encode("ascii"))
    if abs(rotation) > 0.001:
        rad = math.radians(rotation)
        cos_v = math.cos(rad)
        sin_v = math.sin(rad)
        parts.append(("%.5f %.5f %.5f %.5f %.3f %.3f cm" % (
            cos_v, sin_v, -sin_v, cos_v, x, y)).encode("ascii"))
    else:
        parts.append(("1 0 0 1 %.3f %.3f cm" % (x, y)).encode("ascii"))
    parts.append(b"BT")
    parts.append(("/%s %.3f Tf" % (font_name.lstrip("/"), size)).encode("ascii"))
    if mode:
        parts.append(("%d Tr" % int(mode)).encode("ascii"))
    parts.append(b"(" + _pdf_text_bytes(text) + b") Tj")
    parts.append(b"ET Q\n")
    return b" ".join(parts) + b"\n"


def _parse_hex_color(value, default=(0.1, 0.12, 0.15)):
    try:
        return _hex_to_rgb(value or "#111827")
    except Exception:
        return default


def _page_wh(page):
    box = page.mediabox
    return float(box.width), float(box.height)


def apply_text_stamp(src, dst, opts_json):
    """Stamp headers, footers, page numbers and watermarks on pages."""
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import NameObject

    opts = json.loads(opts_json or "{}")
    reader = PdfReader(src)
    writer = PdfWriter(clone_from=reader)
    pages = writer.pages
    total = len(pages)
    if total == 0:
        raise ValueError("Document has no pages")
    selected = opts.get("pages")
    if isinstance(selected, list) and selected:
        indices = sorted({int(v) for v in selected if 0 <= int(v) < total})
    else:
        indices = list(range(total))
    skip_first = bool(opts.get("skipFirst", False))
    header = opts.get("header") or {}
    footer = opts.get("footer") or {}
    numbers = opts.get("pageNumbers") or {}
    watermark = opts.get("watermark") or {}
    margin = float(_num(opts.get("margin"), 28.0))
    font_size = float(_num(opts.get("fontSize"), 10.0))
    color = _parse_hex_color(opts.get("color") or "#111827")
    number_start = int(_num(numbers.get("start"), 1)) if numbers else 1
    number_format = str(numbers.get("format") or "{n} / {total}") if numbers else "{n} / {total}"
    number_position = str(numbers.get("position") or "bottom-center")
    wm_text = str(watermark.get("text") or "")
    wm_size = float(_num(watermark.get("fontSize"), 54.0))
    wm_color = _parse_hex_color(watermark.get("color") or "#94a3b8")
    wm_opacity = float(_num(watermark.get("opacity"), 0.18))
    wm_rotation = float(_num(watermark.get("rotation"), 45.0))

    for idx in indices:
        if skip_first and idx == 0:
            continue
        page = pages[idx]
        try:
            page.transfer_rotation_to_content()
        except Exception:
            pass
        width, height = _page_wh(page)
        font_name = _ensure_font_resource(page, "sans", False, False)
        extra = bytearray()

        def add_line(text, slot, top):
            text = str(text or "")
            if not text.strip():
                return
            tw = _approx_text_width(text, font_size)
            if slot == "left":
                x = margin
            elif slot == "right":
                x = width - margin - tw
            else:
                x = (width - tw) / 2.0
            y = (height - margin - font_size * 0.8) if top else (margin - font_size * 0.15)
            extra.extend(_draw_text_op(font_name, font_size, color, text, x, y))

        if header:
            add_line(header.get("left"), "left", True)
            add_line(header.get("center"), "center", True)
            add_line(header.get("right"), "right", True)
        if footer:
            add_line(footer.get("left"), "left", False)
            add_line(footer.get("center"), "center", False)
            add_line(footer.get("right"), "right", False)
        if numbers:
            label = number_format.replace("{n}", str(number_start + idx)).replace("{total}", str(total))
            slot = number_position.split("-")[-1] if "-" in number_position else "center"
            top = number_position.startswith("top")
            add_line(label, slot, top)
        if wm_text.strip():
            tw = _approx_text_width(wm_text, wm_size)
            rad = math.radians(wm_rotation)
            # Center the rotated text around the page center.
            cx, cy = width / 2.0, height / 2.0
            tx = cx - (tw / 2.0) * math.cos(rad)
            ty = cy - (tw / 2.0) * math.sin(rad) - wm_size * 0.35
            gs_name = None
            if wm_opacity < 0.999:
                gs_name = _ensure_extgstate(page, wm_opacity, wm_opacity)
            r, g, b = wm_color
            extra.extend(b"q ")
            if gs_name:
                extra.extend(("/%s gs " % gs_name.lstrip("/")).encode("ascii"))
            extra.extend(("%.4f %.4f %.4f rg " % (r, g, b)).encode("ascii"))
            extra.extend(("%.5f %.5f %.5f %.5f %.3f %.3f cm BT /%s %.3f Tf (%s) Tj ET Q\n" % (
                math.cos(rad), math.sin(rad), -math.sin(rad), math.cos(rad),
                tx, ty, font_name.lstrip("/"), wm_size,
                _pdf_text_bytes(wm_text).decode("latin-1"))).encode("latin-1"))
        if extra:
            _append_page_ops(writer, page, bytes(extra))

    with open(dst, "wb") as f:
        writer.write(f)
    return True


def compress_pdf(src, dst):
    """Recompress page content streams and drop duplicate objects."""
    from pypdf import PdfReader, PdfWriter

    reader = PdfReader(src)
    writer = PdfWriter(clone_from=reader)
    for page in writer.pages:
        try:
            page.compress_content_streams(level=9)
        except Exception:
            pass
    try:
        writer.compress_identical_objects(remove_identicals=True, remove_orphans=True)
    except Exception:
        pass
    with open(dst, "wb") as f:
        writer.write(f)
    return True


def protect_pdf(src, dst, password, owner_password=None):
    from pypdf import PdfReader, PdfWriter

    if not password:
        raise ValueError("A password is required")
    reader = PdfReader(src)
    writer = PdfWriter(clone_from=reader)
    writer.encrypt(user_password=str(password),
                   owner_password=str(owner_password or password),
                   algorithm="AES-256")
    with open(dst, "wb") as f:
        writer.write(f)
    return True


def unprotect_pdf(src, dst, password):
    from pypdf import PdfReader, PdfWriter

    reader = PdfReader(src)
    if reader.is_encrypted:
        try:
            result = reader.decrypt(str(password or ""))
        except Exception as exc:
            raise ValueError("Incorrect password") from exc
        if not result:
            raise ValueError("Incorrect password")
    writer = PdfWriter(clone_from=reader)
    with open(dst, "wb") as f:
        writer.write(f)
    return True


def get_bookmarks(path):
    """Return a JSON list of {title, page, level} outline items."""
    from pypdf import PdfReader

    reader = PdfReader(path)
    out = []

    def walk(items, level):
        for item in items:
            if isinstance(item, list):
                walk(item, level + 1)
                continue
            try:
                title = str(item.title or "")
                page = int(reader.get_destination_page_number(item))
            except Exception:
                continue
            out.append({"title": title, "page": page, "level": level})

    try:
        walk(reader.outline, 0)
    except Exception:
        pass
    return json.dumps(out)


def set_bookmarks(src, dst, bookmarks_json):
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import NameObject

    items = json.loads(bookmarks_json or "[]")
    reader = PdfReader(src)
    writer = PdfWriter(clone_from=reader)
    total = len(writer.pages)
    root = writer._root_object
    if NameObject("/Outlines") in root:
        del root[NameObject("/Outlines")]
    if hasattr(writer, "_outline"):
        writer._outline = None
    parents = []
    for item in items:
        title = str(item.get("title") or "Bookmark").strip() or "Bookmark"
        page = max(0, min(int(_num(item.get("page"), 0)), max(0, total - 1)))
        level = max(0, int(_num(item.get("level"), 0)))
        while len(parents) > level:
            parents.pop()
        parent = parents[-1] if parents else None
        ref = writer.add_outline_item(title, page, parent=parent)
        if level >= len(parents):
            parents.append(ref)
    with open(dst, "wb") as f:
        writer.write(f)
    return True


def _field_type(field):
    ft = field.get("/FT")
    if ft is None and field.get("/Parent") is not None:
        parent = _resolve_obj(field.get("/Parent"))
        if isinstance(parent, dict):
            ft = parent.get("/FT")
    return str(_resolve_obj(ft) or "").lstrip("/")


def _field_name(field):
    parts = []
    node = field
    seen = set()
    while isinstance(node, dict) and id(node) not in seen:
        seen.add(id(node))
        t = node.get("/T")
        if t is not None:
            parts.append(str(t))
        parent = node.get("/Parent")
        node = _resolve_obj(parent) if parent is not None else None
    return ".".join(reversed(parts))


def _field_value(field):
    node = field
    val = None
    while isinstance(node, dict):
        if "/V" in node:
            val = _resolve_obj(node.get("/V"))
            break
        parent = node.get("/Parent")
        node = _resolve_obj(parent) if parent is not None else None
    if val is None:
        return ""
    if hasattr(val, "get_object"):
        val = val.get_object()
    return str(val)


def get_form_fields(path):
    """Return a JSON list of AcroForm fields with page, type and value."""
    from pypdf import PdfReader

    reader = PdfReader(path)
    out = []
    seen = set()
    for p_idx, page in enumerate(reader.pages):
        annots = _resolve_obj(page.get("/Annots"))
        if not isinstance(annots, list):
            continue
        for ref in annots:
            annot = _resolve_obj(ref)
            if not isinstance(annot, dict):
                continue
            subtype = str(_resolve_obj(annot.get("/Subtype")) or "")
            if subtype != "/Widget":
                continue
            name = _field_name(annot)
            if not name or name in seen:
                continue
            seen.add(name)
            ftype = _field_type(annot)
            value = _field_value(annot)
            if value.startswith("/"):
                value = value.lstrip("/")
            rect = _resolve_obj(annot.get("/Rect"))
            rect_vals = [float(_num(v)) for v in rect] if isinstance(rect, list) and len(rect) >= 4 else [0, 0, 0, 0]
            options = []
            node = annot
            while isinstance(node, dict):
                opt = _resolve_obj(node.get("/Opt"))
                if isinstance(opt, list) and opt:
                    options = [str(_resolve_obj(o)) for o in opt]
                    break
                parent = node.get("/Parent")
                node = _resolve_obj(parent) if parent is not None else None
            kind = {"Tx": "text", "Btn": "checkbox", "Ch": "choice", "Sig": "signature"}.get(ftype, "text")
            if ftype == "Btn":
                ff = int(_num(annot.get("/Ff"), 0))
                if ff & (1 << 15):
                    kind = "radio"
                elif ff & (1 << 16):
                    kind = "pushbutton"
            out.append({
                "name": name,
                "type": kind,
                "value": value,
                "page": p_idx,
                "rect": rect_vals,
                "options": options,
            })
    return json.dumps(out)


def set_form_fields(src, dst, values_json):
    """Fill AcroForm widget values from a JSON object of field name -> value."""
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import ArrayObject, BooleanObject, DictionaryObject, NameObject, NumberObject, TextStringObject

    values = json.loads(values_json or "{}")
    reader = PdfReader(src)
    writer = PdfWriter(clone_from=reader)
    filled = 0
    for page in writer.pages:
        annots = _resolve_obj(page.get("/Annots"))
        if not isinstance(annots, list):
            continue
        for ref in annots:
            annot = _resolve_obj(ref)
            if not isinstance(annot, dict):
                continue
            subtype = str(_resolve_obj(annot.get("/Subtype")) or "")
            if subtype != "/Widget":
                continue
            name = _field_name(annot)
            if name not in values:
                continue
            raw = values.get(name)
            ftype = _field_type(annot)
            holder = annot
            parent = _resolve_obj(annot.get("/Parent"))
            if isinstance(parent, dict) and "/V" in parent:
                holder = parent
            if ftype == "Tx":
                holder[NameObject("/V")] = TextStringObject("" if raw is None else str(raw))
            elif ftype == "Ch":
                text = "" if raw is None else str(raw)
                holder[NameObject("/V")] = TextStringObject(text)
                opt = _resolve_obj(annot.get("/Opt"))
                if isinstance(opt, list):
                    for i, o in enumerate(opt):
                        if str(_resolve_obj(o)) == text:
                            holder[NameObject("/I")] = ArrayObject([NumberObject(i)])
                            break
            elif ftype == "Btn":
                if isinstance(raw, bool):
                    state = "/Yes" if raw else "/Off"
                else:
                    raw_str = "" if raw is None else str(raw).strip()
                    low = raw_str.lower()
                    if low in ("", "false", "0", "no", "off", "/off"):
                        state = "/Off"
                    elif low in ("true", "1", "yes", "on", "checked"):
                        state = "/Yes"
                    else:
                        state = "/" + raw_str.lstrip("/")
                holder[NameObject("/V")] = NameObject(state)
                annot[NameObject("/AS")] = NameObject(state)
                try:
                    ap = _resolve_obj(annot.get("/AP"))
                    normal = _resolve_obj(ap.get("/N")) if isinstance(ap, dict) else None
                    if isinstance(normal, dict) and state.lstrip("/") not in [str(k).lstrip("/") for k in normal.keys()]:
                        # Radio groups keep their on-state in sibling widgets.
                        for sib_ref in annots:
                            sib = _resolve_obj(sib_ref)
                            if not isinstance(sib, dict):
                                continue
                            if _field_name(sib) != name:
                                continue
                            sap = _resolve_obj(sib.get("/AP"))
                            sn = _resolve_obj(sap.get("/N")) if isinstance(sap, dict) else None
                            if isinstance(sn, dict) and state.lstrip("/") in [str(k).lstrip("/") for k in sn.keys()]:
                                sib[NameObject("/AS")] = NameObject(state)
                                break
                except Exception:
                    pass
            filled += 1
    try:
        root = writer._root_object
        acro = _resolve_obj(root.get("/AcroForm"))
        if isinstance(acro, dict):
            acro[NameObject("/NeedAppearances")] = BooleanObject(True)
    except Exception:
        pass
    with open(dst, "wb") as f:
        writer.write(f)
    return filled


def stamp_image(src, dst, page_index, image_path, image_w, image_h, x, y, draw_w, draw_h):
    """Stamp a JPEG image onto a page at (x, y) in PDF points."""
    from pypdf import PdfReader, PdfWriter

    reader = PdfReader(src)
    writer = PdfWriter(clone_from=reader)
    n = len(writer.pages)
    if n == 0:
        raise ValueError("Document has no pages")
    i = max(0, min(int(page_index), n - 1))
    page = writer.pages[i]
    try:
        page.transfer_rotation_to_content()
    except Exception:
        pass
    px, py, pw, ph = float(x), float(y), float(draw_w), float(draw_h)
    if pw <= 0 or ph <= 0:
        raise ValueError("Invalid image size")
    img_w = int(_num(image_w, 1))
    img_h = int(_num(image_h, 1))
    if img_w <= 0 or img_h <= 0:
        raise ValueError("Invalid image dimensions")
    name = _ensure_xobject_resource(page, writer, image_path, img_w, img_h)
    extra = ("q %.4f 0 0 %.4f %.3f %.3f cm /%s Do Q\n" % (
        pw, ph, px, py, name.lstrip("/"))).encode("ascii")
    _append_page_ops(writer, page, extra)
    with open(dst, "wb") as f:
        writer.write(f)
    return True


def add_ocr_text_layer(src, dst, page_index, blocks_json):
    """Add invisible (render mode 3) searchable text blocks to a page."""
    from pypdf import PdfReader, PdfWriter

    blocks = json.loads(blocks_json or "[]")
    reader = PdfReader(src)
    writer = PdfWriter(clone_from=reader)
    n = len(writer.pages)
    if n == 0:
        raise ValueError("Document has no pages")
    i = max(0, min(int(page_index), n - 1))
    page = writer.pages[i]
    try:
        page.transfer_rotation_to_content()
    except Exception:
        pass
    font_name = _ensure_font_resource(page, "sans", False, False)
    extra = bytearray()
    for block in blocks:
        text = str(block.get("text") or "").strip()
        if not text:
            continue
        x = float(_num(block.get("x"), 0))
        y = float(_num(block.get("y"), 0))
        w = float(_num(block.get("width"), 0))
        h = float(_num(block.get("height"), 12))
        size = float(_num(block.get("fontSize"), max(6.0, h * 0.85)))
        if w > 0 and len(text) > 0:
            # Scale the invisible text horizontally so selection aligns with the image.
            natural = max(1.0, _approx_text_width(text, size))
            h_scale = max(0.1, min(8.0, w / natural))
        else:
            h_scale = 1.0
        extra.extend(("q 0 0 0 rg BT /%s %.3f Tf 3 Tr %.4f 0 0 %.4f %.3f %.3f Tm (%s) Tj ET Q\n" % (
            font_name.lstrip("/"), size, h_scale, 1.0, x, y,
            _pdf_text_bytes(text).decode("latin-1"))).encode("latin-1"))
    if extra:
        _append_page_ops(writer, page, bytes(extra))
    with open(dst, "wb") as f:
        writer.write(f)
    return len(blocks)
