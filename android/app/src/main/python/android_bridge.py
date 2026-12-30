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
    """Return native PDF OP annotations as a JSON list in displayed coordinates."""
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
    res = _resolve_obj(page.get("/Resources"))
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


def _string_bytes(value):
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
    if isinstance(value, (bytes, bytearray)):
        try:
            return bytes(value).decode("latin-1", "replace")
        except Exception:
            return ""
    try:
        return str(value)
    except Exception:
        return ""


def _color_hex_from_state(fill):
    return _rgb_to_hex([fill[0], fill[1], fill[2]])


def _analyze_page_content(page):
    """Analyze page content ops and return (ops, text_ops, images, dims)."""
    from pypdf.generic import ArrayObject

    ops = _page_ops(page)
    w, h, dw, dh, rot = _page_dims(page)
    res = _page_resources(page)
    fonts = None
    xobjects = None
    if isinstance(res, dict):
        fonts = _resolve_obj(res.get("/Font"))
        xobjects = _resolve_obj(res.get("/XObject"))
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
        info = (fd, widths, default)
        font_cache[key] = info
        return info

    ctm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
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
    stack = []
    text_ops = []
    images = []

    for idx, entry in enumerate(ops):
        try:
            operands, op_raw = entry
        except Exception:
            continue
        op = _op_name(op_raw)
        a = operands if isinstance(operands, (list, tuple)) else []

        if op == "q":
            stack.append({
                "ctm": list(ctm), "tm": list(tm), "tlm": list(tlm),
                "font": state["font"], "fontSize": state["fontSize"],
                "leading": state["leading"], "hScale": state["hScale"],
                "rise": state["rise"], "charSpace": state["charSpace"],
                "wordSpace": state["wordSpace"], "tr": state["tr"],
                "fill": list(state["fill"]),
            })
        elif op == "Q":
            if stack:
                saved = stack.pop()
                ctm = saved["ctm"]
                tm = saved["tm"]
                tlm = saved["tlm"]
                state.update({k: saved[k] for k in (
                    "font", "fontSize", "leading", "hScale", "rise",
                    "charSpace", "wordSpace", "tr", "fill")})
        elif op == "cm" and len(a) >= 6:
            ctm = _mat_mul(ctm, [_num(v) for v in a[:6]])
        elif op == "BT":
            tm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
            tlm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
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
            fd, widths, default = get_font(state["font"])
            trm = _mat_mul(ctm, _mat_mul(tm, [fs * hs, 0, 0, fs, 0, state["rise"]]))
            size = math.hypot(trm[2], trm[3]) or abs(fs) or 12.0
            rot_ang = math.atan2(trm[1], trm[0])
            origin = [trm[4], trm[5]]
            text_parts = []
            adv = 0.0
            for kind, val in parts:
                if kind == "n":
                    adv -= val / 1000.0 * fs * hs
                    continue
                text_parts.append(_string_text(val))
                raw = _string_bytes(val)
                for code in raw:
                    w0 = widths.get(code, default) / 1000.0
                    adv += w0 * fs * hs + state["charSpace"]
                    if code == 32:
                        adv += state["wordSpace"]
            text = "".join(text_parts)
            base = _mat_mul(ctm, tm)
            sx = math.hypot(base[0], base[1]) or 1.0
            sy = math.hypot(base[2], base[3]) or 1.0
            user_adv = adv * sx
            dirx = base[0] / sx
            diry = base[1] / sx
            # Approximate glyph height in user space (use y-scale of ctm).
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
            disp = [_to_display(cx, cy, w, h, rot) for cx, cy in corners]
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
                    "text": text,
                    "origin": origin,
                    "size": size,
                    "rot": rot_ang,
                    "displayRot": rot_ang - math.radians(rot),
                    "color": _color_hex_from_state(state["fill"]),
                    "fontRes": state["font"],
                    "fontDict": fd,
                    "fontFamily": family,
                    "bold": bold,
                    "italic": italic,
                    "userAdvance": user_adv,
                    "userSize": user_size,
                    "dir": [dirx, diry],
                    "rect": drect,
                    "tr": state["tr"],
                })
            if adv:
                tm = _mat_mul(tm, [1, 0, 0, 1, adv, 0])
        elif op == "Do" and a:
            name = str(a[0])
            xobj = _resolve_obj(xobjects.get(name))
            if isinstance(xobj, dict):
                subtype = str(xobj.get("/Subtype", ""))
                if subtype == "/Image":
                    corners = [_apply_mat(ctm, x, y) for x, y in ((0, 0), (1, 0), (0, 1), (1, 1))]
                    xs = [p[0] for p in corners]
                    ys = [p[1] for p in corners]
                    rect = _rect_to_display(
                        [min(xs), min(ys), max(xs), max(ys)], w, h, rot)
                    if rect[2] - rect[0] > 1 and rect[3] - rect[1] > 1:
                        images.append({
                            "opIndex": idx,
                            "kind": "xobject",
                            "name": name,
                            "ctm": list(ctm),
                            "rect": rect,
                        })
        elif op == "INLINE IMAGE":
            corners = [_apply_mat(ctm, x, y) for x, y in ((0, 0), (1, 0), (0, 1), (1, 1))]
            xs = [p[0] for p in corners]
            ys = [p[1] for p in corners]
            rect = _rect_to_display(
                [min(xs), min(ys), max(xs), max(ys)], w, h, rot)
            if rect[2] - rect[0] > 1 and rect[3] - rect[1] > 1:
                images.append({
                    "opIndex": idx,
                    "kind": "inline",
                    "name": "",
                    "ctm": list(ctm),
                    "rect": rect,
                })

    return ops, text_ops, images, (w, h, dw, dh, rot)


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
                abs(_angle_diff(t["rot"], prev["rot"])) <= 0.02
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
            "_advance": t["userAdvance"],
            "tr": t["tr"],
        })
    for el in elements:
        el.pop("_advance", None)
    return elements


def get_page_text_elements(path, page_index):
    """Return text runs with displayed rects and content-stream op indices."""
    from pypdf import PdfReader

    reader = PdfReader(path)
    i = max(0, min(int(page_index), len(reader.pages) - 1))
    page = reader.pages[i]
    _, text_ops, _, _ = _analyze_page_content(page)
    elements = _build_text_elements(text_ops)
    return json.dumps(elements)


def get_page_images(path, page_index):
    """Return images placed on the page with displayed rects."""
    from pypdf import PdfReader

    reader = PdfReader(path)
    i = max(0, min(int(page_index), len(reader.pages) - 1))
    page = reader.pages[i]
    _, _, images, _ = _analyze_page_content(page)
    out = []
    for img in images:
        out.append({
            "opIndex": img["opIndex"],
            "kind": img["kind"],
            "name": img["name"],
            "ctm": img["ctm"],
            "rect": img["rect"],
        })
    return json.dumps(out)


def _write_page_ops(writer, page_index, ops, pdf_for_stream):
    from pypdf.generic import ContentStream, DecodedStreamObject, NameObject

    cs = ContentStream(None, pdf_for_stream)
    cs.operations = ops
    data = cs.get_data()
    stream = DecodedStreamObject()
    stream.set_data(data)
    writer.pages[page_index][NameObject("/Contents")] = writer._add_object(stream)


def _ensure_font_resource(page, family, bold, italic):
    from pypdf.generic import DictionaryObject, NameObject

    res = _resolve_obj(page.get("/Resources"))
    if not isinstance(res, dict):
        res = DictionaryObject()
        page[NameObject("/Resources")] = res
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
    while name in fonts:
        n += 1
        name = "/PDFOpFont%d" % n
    font = DictionaryObject()
    font[NameObject("/Type")] = NameObject("/Font")
    font[NameObject("/Subtype")] = NameObject("/Type1")
    font[NameObject("/BaseFont")] = NameObject("/" + base)
    font[NameObject("/Encoding")] = NameObject("/WinAnsiEncoding")
    fonts[NameObject(name)] = font
    return name


def apply_text_edit(src, dst, page_index, element_json, new_text, opts_json):
    """Replace a text run in the page content stream with new text."""
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import ByteStringObject, FloatObject, NameObject, NumberObject

    reader = PdfReader(src)
    writer = PdfWriter(clone_from=reader)
    n = len(writer.pages)
    if n == 0:
        raise ValueError("Document has no pages")
    i = max(0, min(int(page_index), n - 1))
    page = writer.pages[i]
    ops, text_ops, _, (w, h, dw, dh, rot) = _analyze_page_content(page)
    elem = json.loads(element_json or "{}")
    opts = json.loads(opts_json or "{}")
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

    # Locate target info from analysis for style/position fallback.
    target_info = None
    for t in text_ops:
        if t["opIndex"] in target_indices:
            target_info = t
            break
    origin = list(target_info["origin"]) if target_info else [
        _num((elem.get("origin") or [0, 0])[0]),
        _num((elem.get("origin") or [0, 0])[1]),
    ]
    size = _num(opts.get("fontSize"), 0.0)
    if size <= 0:
        size = _num(elem.get("size"), 12.0) or 12.0
    rot_ang = _num(elem.get("rot"), 0.0)
    color_hex = str(opts.get("color") or elem.get("color") or "#111827")
    color = _hex_to_rgb(color_hex)
    family = str(opts.get("family") or "sans")
    bold = bool(opts.get("bold", False))
    italic = bool(opts.get("italic", False))
    font_name = _ensure_font_resource(page, family, bold, italic)

    for idx in sorted(set(target_indices), reverse=True):
        if 0 <= idx < len(ops):
            del ops[idx]

    text = str(new_text if new_text is not None else "")
    c = math.cos(rot_ang)
    s = math.sin(rot_ang)
    lh = size * 1.25
    added = False
    for line_idx, line in enumerate(text.replace("\r\n", "\n").replace("\r", "\n").split("\n")):
        if not line:
            continue
        if not added:
            ops.append(([], b"q"))
            added = True
        x = origin[0] + line_idx * lh * s
        y = origin[1] - line_idx * lh * c
        ops.append(([], b"BT"))
        ops.append(([NameObject(font_name), NumberObject(round(size, 2))], b"Tf"))
        ops.append(([FloatObject(round(color[0], 4)), FloatObject(round(color[1], 4)),
                     FloatObject(round(color[2], 4))], b"rg"))
        ops.append(([FloatObject(round(c, 5)), FloatObject(round(s, 5)),
                     FloatObject(round(-s, 5)), FloatObject(round(c, 5)),
                     FloatObject(round(x, 2)), FloatObject(round(y, 2))], b"Tm"))
        try:
            encoded = line.encode("cp1252")
        except UnicodeEncodeError:
            raise ValueError("This text contains characters the editor cannot encode")
        ops.append(([ByteStringObject(encoded)], b"Tj"))
        ops.append(([], b"ET"))
    if added:
        ops.append(([], b"Q"))

    _write_page_ops(writer, i, ops, reader)
    with open(dst, "wb") as f:
        writer.write(f)
    return True


def _ensure_xobject_resource(page, writer, jpeg_path, width, height):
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
    res = _resolve_obj(page.get("/Resources"))
    if not isinstance(res, dict):
        res = DictionaryObject()
        page[NameObject("/Resources")] = res
    xobjs = _resolve_obj(res.get("/XObject"))
    if not isinstance(xobjs, dict):
        xobjs = DictionaryObject()
        res[NameObject("/XObject")] = xobjs
    name = "/PDFOpImage"
    n = 1
    while name in xobjs:
        n += 1
        name = "/PDFOpImage%d" % n
    xobjs[NameObject(name)] = img_ref
    return name


def apply_image_op(src, dst, page_index, op_json, opts_json):
    """Replace, rotate or remove an image in the page content stream."""
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import FloatObject, NameObject

    reader = PdfReader(src)
    writer = PdfWriter(clone_from=reader)
    n = len(writer.pages)
    if n == 0:
        raise ValueError("Document has no pages")
    i = max(0, min(int(page_index), n - 1))
    page = writer.pages[i]
    ops, _, images, _ = _analyze_page_content(page)
    op_info = json.loads(op_json or "{}")
    opts = json.loads(opts_json or "{}")
    target = None
    want_index = op_info.get("opIndex")
    want_rect = op_info.get("rect")
    for img in images:
        if want_index is not None and img["opIndex"] == int(want_index):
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

    if 0 <= target["opIndex"] < len(ops):
        del ops[target["opIndex"]]

    if not opts.get("remove"):
        rotation = _num(opts.get("rotation"), 0.0)
        image_path = opts.get("imagePath")
        if image_path:
            width = int(_num(opts.get("width"), 1))
            height = int(_num(opts.get("height"), 1))
            if width <= 0 or height <= 0:
                raise ValueError("Invalid replacement image size")
            name = _ensure_xobject_resource(page, writer, image_path, width, height)
            ctm = target["ctm"]
            ops.append(([], b"q"))
            ops.append(([FloatObject(round(_num(v), 5)) for v in ctm], b"cm"))
            ops.append(([NameObject(name)], b"Do"))
            ops.append(([], b"Q"))
        elif abs(rotation) > 0.001:
            if target["kind"] != "xobject" or not target["name"]:
                raise ValueError("Cannot rotate inline image")
            ctm = target["ctm"]
            cx, cy = _apply_mat(ctm, 0.5, 0.5)
            theta = math.radians(rotation)
            cs = math.cos(theta)
            sn = math.sin(theta)
            t1 = [1, 0, 0, 1, cx, cy]
            rmat = [cs, sn, -sn, cs, 0, 0]
            t2 = [1, 0, 0, 1, -cx, -cy]
            new_ctm = _mat_mul(t1, _mat_mul(rmat, _mat_mul(t2, ctm)))
            ops.append(([], b"q"))
            ops.append(([FloatObject(round(_num(v), 5)) for v in new_ctm], b"cm"))
            ops.append(([NameObject(target["name"])], b"Do"))
            ops.append(([], b"Q"))

    _write_page_ops(writer, i, ops, reader)
    with open(dst, "wb") as f:
        writer.write(f)
    return True
