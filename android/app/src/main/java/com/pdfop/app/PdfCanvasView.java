package com.pdfop.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PointF;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.pdf.PdfRenderer;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.util.AttributeSet;
import android.view.MotionEvent;
import android.view.View;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native PDF page canvas: renders pages with {@link PdfRenderer} and supports
 * pan/zoom plus pen, highlighter, eraser and text note annotations.
 *
 * Annotation coordinates are stored in displayed page space (PDF points,
 * origin bottom-left, y up) which matches the Python bridge.
 */
public class PdfCanvasView extends View {
    public interface Listener {
        void onPageChanged(int pageIndex, int pageCount);

        void onAnnotationsChanged();

        void onAddTextNote(float x, float y);

        void onEditTextNote(Annotation annotation);

        void onEditTextTap(float x, float y);

        void onImageTap(float x, float y);
    }

    public static class Annotation {
        public int page;
        public String type = "ink";
        public int color = Color.BLACK;
        public float opacity = 1f;
        public float width = 2f;
        public List<List<PointF>> strokes = new ArrayList<>();
        public String text = "";
        public float[] rect = new float[]{0f, 0f, 0f, 0f};
        public float fontSize = 12f;

        Annotation copy() {
            Annotation c = new Annotation();
            c.page = page;
            c.type = type;
            c.color = color;
            c.opacity = opacity;
            c.width = width;
            c.text = text;
            c.fontSize = fontSize;
            c.rect = rect == null ? null : rect.clone();
            c.strokes = new ArrayList<>();
            for (List<PointF> stroke : strokes) {
                List<PointF> copy = new ArrayList<>(stroke.size());
                for (PointF p : stroke) copy.add(new PointF(p.x, p.y));
                c.strokes.add(copy);
            }
            return c;
        }
    }

    private static final int MODE_NONE = 0;
    private static final int MODE_PAN = 1;
    private static final int MODE_DRAW = 2;
    private static final int MODE_ERASE = 3;
    private static final int MODE_PINCH = 4;

    private static final float NOTE_WIDTH = 180f;
    private static final float NOTE_PADDING = 6f;
    private static final float NOTE_LINE_SPACING = 1.35f;
    private static final float HIGHLIGHT_OPACITY = 0.35f;

    private final ExecutorService renderExecutor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private Listener listener;
    private File file;
    private int pageCount;
    private int currentPage;
    private volatile int renderGeneration;
    private Bitmap pageBitmap;
    private float pageWidth = 595f;
    private float pageHeight = 842f;
    private float scale = 1f;
    private float fitScale = 1f;
    private float tx;
    private float ty;
    private boolean needsFit = true;

    private final List<Annotation> annotations = new ArrayList<>();
    private final List<float[]> pageTextRects = new ArrayList<>();
    private final Deque<List<Annotation>> undoStack = new ArrayDeque<>();
    private final Deque<List<Annotation>> redoStack = new ArrayDeque<>();

    private String tool = "pan";
    private int penColor = 0xFF111827;
    private float penWidth = 2.5f;
    private int highlightColor = 0xFFFACC15;
    private float highlightWidth = 14f;
    private int textColor = 0xFF111827;
    private float eraserWidth = 14f;

    private int touchMode = MODE_NONE;
    private float downX;
    private float downY;
    private float lastX;
    private float lastY;
    private boolean moved;
    private List<PointF> activeStroke;
    private boolean eraseChanged;
    private float pinchStartDist = 1f;
    private float pinchStartScale = 1f;
    private float pinchPageX;
    private float pinchPageY;
    private long lastTapTime;
    private float lastTapX;
    private float lastTapY;

    private final Paint pagePaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final Paint shadowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint strokePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint noteBgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint noteBorderPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final int viewerBg;
    private final int touchSlop;

    public PdfCanvasView(Context context) {
        this(context, null);
    }

    public PdfCanvasView(Context context, AttributeSet attrs) {
        super(context, attrs);
        viewerBg = Themes.color(context, R.attr.pdfViewerBg);
        touchSlop = FormatUtils.dp(context, 6);
        shadowPaint.setColor(0x22000000);
        shadowPaint.setStyle(Paint.Style.FILL);
        strokePaint.setStyle(Paint.Style.STROKE);
        strokePaint.setStrokeCap(Paint.Cap.ROUND);
        strokePaint.setStrokeJoin(Paint.Join.ROUND);
        noteBgPaint.setColor(0xFFFFF7CC);
        noteBgPaint.setStyle(Paint.Style.FILL);
        noteBorderPaint.setColor(0xFFF59E0B);
        noteBorderPaint.setStyle(Paint.Style.STROKE);
        textPaint.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL));
        setFocusable(true);
    }

    public void setListener(Listener listener) {
        this.listener = listener;
    }

    /* ------------------------------------------------------------------ */
    /* Document and page loading                                          */
    /* ------------------------------------------------------------------ */

    public boolean openDocument(File file) {
        this.file = file;
        renderGeneration++;
        pageBitmap = null;
        annotations.clear();
        pageTextRects.clear();
        undoStack.clear();
        redoStack.clear();
        activeStroke = null;
        touchMode = MODE_NONE;
        currentPage = 0;
        pageCount = 0;
        needsFit = true;

        ParcelFileDescriptor pfd = null;
        PdfRenderer renderer = null;
        try {
            pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
            renderer = new PdfRenderer(pfd);
            pageCount = renderer.getPageCount();
            if (pageCount > 0) {
                PdfRenderer.Page page = renderer.openPage(0);
                try {
                    pageWidth = Math.max(1f, page.getWidth());
                    pageHeight = Math.max(1f, page.getHeight());
                } finally {
                    page.close();
                }
            }
        } catch (Throwable t) {
            pageCount = 0;
        } finally {
            if (renderer != null) {
                try {
                    renderer.close();
                } catch (Exception ignored) {
                }
            }
            if (pfd != null) {
                try {
                    pfd.close();
                } catch (Exception ignored) {
                }
            }
        }
        if (pageCount <= 0) {
            invalidate();
            return false;
        }
        loadPage(0);
        return true;
    }

    public int getPageCount() {
        return pageCount;
    }

    public int getCurrentPage() {
        return currentPage;
    }

    public void goToPage(int index) {
        if (index < 0 || index >= pageCount || index == currentPage) return;
        loadPage(index);
    }

    private void loadPage(int index) {
        if (file == null || index < 0 || index >= pageCount) return;
        currentPage = index;
        pageBitmap = null;
        pageTextRects.clear();
        activeStroke = null;
        touchMode = MODE_NONE;
        needsFit = true;
        final int gen = ++renderGeneration;
        int targetWidth = getWidth() > 0 ? getWidth() * 2 : 1400;
        targetWidth = Math.max(1000, Math.min(2000, targetWidth));
        final int renderWidth = targetWidth;
        final File source = file;
        final int pageIndex = index;

        if (listener != null) listener.onPageChanged(currentPage, pageCount);
        invalidate();

        renderExecutor.execute(() -> {
            if (gen != renderGeneration) return;
            Bitmap bmp = null;
            float w = 0f;
            float h = 0f;
            ParcelFileDescriptor pfd = null;
            PdfRenderer renderer = null;
            try {
                pfd = ParcelFileDescriptor.open(source, ParcelFileDescriptor.MODE_READ_ONLY);
                renderer = new PdfRenderer(pfd);
                if (pageIndex >= renderer.getPageCount()) return;
                PdfRenderer.Page page = renderer.openPage(pageIndex);
                try {
                    w = Math.max(1f, page.getWidth());
                    h = Math.max(1f, page.getHeight());
                    int bw = Math.max(64, renderWidth);
                    int bh = Math.max(64, Math.round(bw * h / w));
                    bmp = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888);
                    bmp.eraseColor(Color.WHITE);
                    page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                } finally {
                    page.close();
                }
            } catch (Throwable t) {
                bmp = null;
            } finally {
                if (renderer != null) {
                    try {
                        renderer.close();
                    } catch (Exception ignored) {
                    }
                }
                if (pfd != null) {
                    try {
                        pfd.close();
                    } catch (Exception ignored) {
                    }
                }
            }
            final Bitmap result = bmp;
            final float fw = w;
            final float fh = h;
            mainHandler.post(() -> {
                if (gen != renderGeneration) return;
                if (result == null) return;
                pageBitmap = result;
                pageWidth = fw;
                pageHeight = fh;
                if (needsFit && getWidth() > 0 && getHeight() > 0) {
                    fitPage();
                    needsFit = false;
                }
                invalidate();
            });
        });
    }

    /* ------------------------------------------------------------------ */
    /* Tools and style                                                    */
    /* ------------------------------------------------------------------ */

    /** Text run rectangles (displayed page coords) used to snap highlights to text. */
    public void setPageTextRects(List<float[]> rects) {
        pageTextRects.clear();
        if (rects != null) pageTextRects.addAll(rects);
    }

    public String getTool() {
        return tool;
    }

    public void setTool(String newTool) {
        tool = newTool == null ? "pan" : newTool;
        activeStroke = null;
        touchMode = MODE_NONE;
        invalidate();
    }

    public int getPenColor() {
        return penColor;
    }

    public void setPenColor(int color) {
        penColor = color;
    }

    public float getPenWidth() {
        return penWidth;
    }

    public void setPenWidth(float width) {
        penWidth = width;
    }

    public int getHighlightColor() {
        return highlightColor;
    }

    public void setHighlightColor(int color) {
        highlightColor = color;
    }

    public float getHighlightWidth() {
        return highlightWidth;
    }

    public void setHighlightWidth(float width) {
        highlightWidth = width;
    }

    public int getTextColor() {
        return textColor;
    }

    public void setTextColor(int color) {
        textColor = color;
    }

    public float getEraserWidth() {
        return eraserWidth;
    }

    public void setEraserWidth(float width) {
        eraserWidth = width;
    }

    private int toolColor() {
        if ("highlight".equals(tool)) return highlightColor;
        if ("text".equals(tool)) return textColor;
        return penColor;
    }

    private float toolOpacity() {
        return "highlight".equals(tool) ? HIGHLIGHT_OPACITY : 1f;
    }

    private float toolWidth() {
        if ("highlight".equals(tool)) return highlightWidth;
        if ("eraser".equals(tool)) return eraserWidth;
        return penWidth;
    }

    /* ------------------------------------------------------------------ */
    /* Annotations API                                                    */
    /* ------------------------------------------------------------------ */

    public boolean canUndo() {
        return !undoStack.isEmpty();
    }

    public boolean canRedo() {
        return !redoStack.isEmpty();
    }

    public void undo() {
        if (undoStack.isEmpty()) return;
        redoStack.push(copyList(annotations));
        List<Annotation> restored = undoStack.pop();
        annotations.clear();
        annotations.addAll(restored);
        activeStroke = null;
        notifyChanged();
        invalidate();
    }

    public void redo() {
        if (redoStack.isEmpty()) return;
        undoStack.push(copyList(annotations));
        List<Annotation> restored = redoStack.pop();
        annotations.clear();
        annotations.addAll(restored);
        activeStroke = null;
        notifyChanged();
        invalidate();
    }

    private void pushUndo() {
        undoStack.push(copyList(annotations));
        while (undoStack.size() > 60) undoStack.removeLast();
        redoStack.clear();
    }

    private void notifyChanged() {
        if (listener != null) listener.onAnnotationsChanged();
    }

    private static List<Annotation> copyList(List<Annotation> source) {
        List<Annotation> out = new ArrayList<>(source.size());
        for (Annotation a : source) out.add(a.copy());
        return out;
    }

    public void addTextNote(float x, float y, String text) {
        if (text == null) text = "";
        String trimmed = text.trim();
        if (trimmed.isEmpty()) return;
        pushUndo();
        Annotation a = new Annotation();
        a.page = currentPage;
        a.type = "text";
        a.color = textColor;
        a.opacity = 1f;
        a.width = 1f;
        a.text = trimmed;
        a.fontSize = 12f;
        a.rect = computeTextRect(x, y, trimmed, a.fontSize);
        annotations.add(a);
        notifyChanged();
        invalidate();
    }

    public void updateTextNote(Annotation annotation, String text) {
        if (annotation == null) return;
        String trimmed = text == null ? "" : text.trim();
        if (trimmed.isEmpty()) return;
        pushUndo();
        annotation.text = trimmed;
        float left = annotation.rect[0];
        float top = annotation.rect[3];
        float[] rect = computeTextRect(left, top, trimmed, annotation.fontSize);
        annotation.rect = rect;
        notifyChanged();
        invalidate();
    }

    private float[] computeTextRect(float x, float y, String text, float fontSize) {
        Paint measure = new Paint(Paint.ANTI_ALIAS_FLAG);
        measure.setTextSize(fontSize);
        measure.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL));
        float maxTextWidth = NOTE_WIDTH - NOTE_PADDING * 2f;
        List<String> lines = wrapText(text, measure, maxTextWidth);
        float height = Math.max(30f, lines.size() * fontSize * NOTE_LINE_SPACING + NOTE_PADDING * 2f);
        float left = Math.max(0f, Math.min(x, Math.max(0f, pageWidth - NOTE_WIDTH)));
        float top = Math.max(height, Math.min(y, pageHeight));
        float bottom = Math.max(0f, top - height);
        return new float[]{left, bottom, left + NOTE_WIDTH, top};
    }

    private Annotation hitTestText(float px, float py) {
        for (int i = annotations.size() - 1; i >= 0; i--) {
            Annotation a = annotations.get(i);
            if (a.page != currentPage || !"text".equals(a.type) || a.rect == null) continue;
            if (px >= a.rect[0] && px <= a.rect[2] && py >= a.rect[1] && py <= a.rect[3]) return a;
        }
        return null;
    }

    private void eraseAt(float px, float py) {
        List<Annotation> hits = new ArrayList<>();
        float radius = Math.max(eraserWidth * 0.5f, 6f);
        for (Annotation a : annotations) {
            if (a.page != currentPage) continue;
            if ("text".equals(a.type)) {
                if (a.rect != null && px >= a.rect[0] - 4f && px <= a.rect[2] + 4f
                        && py >= a.rect[1] - 4f && py <= a.rect[3] + 4f) {
                    hits.add(a);
                }
            } else {
                float threshold = Math.max(radius, a.width * 0.5f + 4f);
                boolean hit = false;
                for (List<PointF> stroke : a.strokes) {
                    if (stroke.isEmpty()) continue;
                    if (stroke.size() == 1) {
                        PointF p = stroke.get(0);
                        if (dist(px, py, p.x, p.y) <= threshold) {
                            hit = true;
                            break;
                        }
                    }
                    for (int i = 1; i < stroke.size(); i++) {
                        PointF p1 = stroke.get(i - 1);
                        PointF p2 = stroke.get(i);
                        if (distToSegment(px, py, p1.x, p1.y, p2.x, p2.y) <= threshold) {
                            hit = true;
                            break;
                        }
                    }
                    if (hit) break;
                }
                if (hit) hits.add(a);
            }
        }
        if (hits.isEmpty()) return;
        if (!eraseChanged) {
            pushUndo();
            eraseChanged = true;
        }
        annotations.removeAll(hits);
        notifyChanged();
        invalidate();
    }

    private static float dist(float x1, float y1, float x2, float y2) {
        float dx = x1 - x2;
        float dy = y1 - y2;
        return (float) Math.sqrt(dx * dx + dy * dy);
    }

    private static float distToSegment(float px, float py, float x1, float y1, float x2, float y2) {
        float dx = x2 - x1;
        float dy = y2 - y1;
        float lenSq = dx * dx + dy * dy;
        if (lenSq <= 0.0001f) return dist(px, py, x1, y1);
        float t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
        t = Math.max(0f, Math.min(1f, t));
        return dist(px, py, x1 + t * dx, y1 + t * dy);
    }

    public String annotationsJson() {
        JSONArray arr = new JSONArray();
        for (Annotation a : annotations) {
            try {
                JSONObject o = new JSONObject();
                o.put("page", a.page);
                o.put("type", a.type);
                o.put("color", String.format(Locale.US, "#%06X", a.color & 0xFFFFFF));
                o.put("opacity", round2(a.opacity));
                o.put("width", round2(a.width));
                if ("text".equals(a.type)) {
                    o.put("text", a.text);
                    JSONArray rect = new JSONArray();
                    if (a.rect != null) {
                        for (float v : a.rect) rect.put(round2(v));
                    }
                    o.put("rect", rect);
                    o.put("fontSize", round2(a.fontSize));
                } else {
                    JSONArray strokesArr = new JSONArray();
                    for (List<PointF> stroke : a.strokes) {
                        JSONArray s = new JSONArray();
                        for (PointF p : stroke) {
                            JSONArray pt = new JSONArray();
                            pt.put(round2(p.x));
                            pt.put(round2(p.y));
                            s.put(pt);
                        }
                        strokesArr.put(s);
                    }
                    o.put("strokes", strokesArr);
                }
                arr.put(o);
            } catch (Exception ignored) {
            }
        }
        return arr.toString();
    }

    public void loadAnnotationsJson(String json) {
        annotations.clear();
        undoStack.clear();
        redoStack.clear();
        if (json != null && !json.trim().isEmpty()) {
            try {
                JSONArray arr = new JSONArray(json);
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o == null) continue;
                    Annotation a = new Annotation();
                    a.page = o.optInt("page", 0);
                    a.type = o.optString("type", "ink");
                    try {
                        a.color = Color.parseColor(o.optString("color", "#000000"));
                    } catch (Exception e) {
                        a.color = Color.BLACK;
                    }
                    a.opacity = (float) o.optDouble("opacity", 1.0);
                    a.width = (float) o.optDouble("width", 2.0);
                    if ("text".equals(a.type)) {
                        a.text = o.optString("text", "");
                        JSONArray rect = o.optJSONArray("rect");
                        if (rect == null || rect.length() < 4) continue;
                        a.rect = new float[]{
                                (float) rect.optDouble(0, 0),
                                (float) rect.optDouble(1, 0),
                                (float) rect.optDouble(2, 0),
                                (float) rect.optDouble(3, 0)
                        };
                        a.fontSize = (float) o.optDouble("fontSize", 12.0);
                    } else {
                        JSONArray strokesArr = o.optJSONArray("strokes");
                        if (strokesArr == null) continue;
                        for (int s = 0; s < strokesArr.length(); s++) {
                            JSONArray strokeArr = strokesArr.optJSONArray(s);
                            if (strokeArr == null) continue;
                            List<PointF> stroke = new ArrayList<>();
                            for (int p = 0; p < strokeArr.length(); p++) {
                                JSONArray pt = strokeArr.optJSONArray(p);
                                if (pt == null || pt.length() < 2) continue;
                                stroke.add(new PointF(
                                        (float) pt.optDouble(0, 0),
                                        (float) pt.optDouble(1, 0)
                                ));
                            }
                            if (!stroke.isEmpty()) a.strokes.add(stroke);
                        }
                        if (a.strokes.isEmpty()) continue;
                    }
                    annotations.add(a);
                }
            } catch (Exception ignored) {
            }
        }
        invalidate();
    }

    private static double round2(double v) {
        return Math.round(v * 100.0) / 100.0;
    }

    /* ------------------------------------------------------------------ */
    /* View geometry                                                      */
    /* ------------------------------------------------------------------ */

    private float dp(float value) {
        return value * getResources().getDisplayMetrics().density;
    }

    private void fitPage() {
        if (getWidth() <= 0 || getHeight() <= 0 || pageWidth <= 0 || pageHeight <= 0) return;
        float pad = dp(10f);
        float availW = Math.max(1f, getWidth() - pad * 2f);
        float availH = Math.max(1f, getHeight() - pad * 2f);
        fitScale = Math.min(availW / pageWidth, availH / pageHeight);
        scale = fitScale;
        tx = (getWidth() - pageWidth * scale) / 2f;
        ty = (getHeight() - pageHeight * scale) / 2f;
        invalidate();
    }

    private void clampTranslation() {
        float pw = pageWidth * scale;
        float ph = pageHeight * scale;
        if (pw <= getWidth()) {
            tx = (getWidth() - pw) / 2f;
        } else {
            tx = Math.min(0f, Math.max(getWidth() - pw, tx));
        }
        if (ph <= getHeight()) {
            ty = (getHeight() - ph) / 2f;
        } else {
            ty = Math.min(0f, Math.max(getHeight() - ph, ty));
        }
    }

    private void zoomTo(float newScale, float focusX, float focusY) {
        float minScale = fitScale * 0.7f;
        float maxScale = fitScale * 8f;
        newScale = Math.max(minScale, Math.min(maxScale, newScale));
        float pageX = (focusX - tx) / scale;
        float pageY = pageHeight - (focusY - ty) / scale;
        scale = newScale;
        tx = focusX - pageX * scale;
        ty = focusY - (pageHeight - pageY) * scale;
        clampTranslation();
        invalidate();
    }

    private float toPageX(float screenX) {
        return (screenX - tx) / scale;
    }

    private float toPageY(float screenY) {
        return pageHeight - (screenY - ty) / scale;
    }

    @Override
    protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        super.onSizeChanged(w, h, oldw, oldh);
        if (needsFit && pageWidth > 0 && pageHeight > 0 && w > 0 && h > 0) {
            fitPage();
            needsFit = false;
        } else {
            clampTranslation();
        }
    }

    /* ------------------------------------------------------------------ */
    /* Drawing                                                            */
    /* ------------------------------------------------------------------ */

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        canvas.drawColor(viewerBg);
        if (pageBitmap == null || pageWidth <= 0 || pageHeight <= 0) return;

        RectF pageRect = new RectF(tx, ty, tx + pageWidth * scale, ty + pageHeight * scale);
        float shadow = dp(3f);
        canvas.drawRect(pageRect.left + shadow, pageRect.top + shadow,
                pageRect.right + shadow, pageRect.bottom + shadow, shadowPaint);
        canvas.drawBitmap(pageBitmap, null, pageRect, pagePaint);

        for (Annotation a : annotations) {
            if (a.page != currentPage) continue;
            drawAnnotation(canvas, a);
        }
        if (activeStroke != null && !activeStroke.isEmpty()) {
            drawStroke(canvas, activeStroke, toolColor(), toolOpacity(), toolWidth());
        }
    }

    private void drawAnnotation(Canvas canvas, Annotation a) {
        if ("text".equals(a.type)) {
            drawTextAnnotation(canvas, a);
        } else {
            for (List<PointF> stroke : a.strokes) {
                drawStroke(canvas, stroke, a.color, a.opacity, a.width);
            }
        }
    }

    private void drawStroke(Canvas canvas, List<PointF> stroke, int color, float opacity, float widthPt) {
        if (stroke == null || stroke.isEmpty()) return;
        int alpha = Math.round(Math.max(0f, Math.min(1f, opacity)) * 255f);
        strokePaint.setColor((color & 0x00FFFFFF) | (alpha << 24));
        strokePaint.setStrokeWidth(Math.max(1f, widthPt * scale));
        if (stroke.size() == 1) {
            PointF p = stroke.get(0);
            float sx = tx + p.x * scale;
            float sy = ty + (pageHeight - p.y) * scale;
            strokePaint.setStyle(Paint.Style.FILL);
            canvas.drawCircle(sx, sy, Math.max(1f, widthPt * scale * 0.5f), strokePaint);
            strokePaint.setStyle(Paint.Style.STROKE);
            return;
        }
        Path path = new Path();
        float sx0 = tx + stroke.get(0).x * scale;
        float sy0 = ty + (pageHeight - stroke.get(0).y) * scale;
        path.moveTo(sx0, sy0);
        for (int i = 1; i < stroke.size() - 1; i++) {
            PointF cur = stroke.get(i);
            PointF next = stroke.get(i + 1);
            float cx = tx + cur.x * scale;
            float cy = ty + (pageHeight - cur.y) * scale;
            float mx = (cx + tx + next.x * scale) * 0.5f;
            float my = (cy + ty + (pageHeight - next.y) * scale) * 0.5f;
            path.quadTo(cx, cy, mx, my);
        }
        PointF last = stroke.get(stroke.size() - 1);
        path.lineTo(tx + last.x * scale, ty + (pageHeight - last.y) * scale);
        canvas.drawPath(path, strokePaint);
    }

    private void drawTextAnnotation(Canvas canvas, Annotation a) {
        if (a.rect == null || a.rect.length < 4) return;
        float left = tx + a.rect[0] * scale;
        float right = tx + a.rect[2] * scale;
        float top = ty + (pageHeight - a.rect[3]) * scale;
        float bottom = ty + (pageHeight - a.rect[1]) * scale;
        if (right <= left || bottom <= top) return;
        float radius = Math.max(dp(3f), 4f * scale);
        RectF rect = new RectF(left, top, right, bottom);
        canvas.drawRoundRect(rect, radius, radius, noteBgPaint);
        noteBorderPaint.setStrokeWidth(Math.max(1f, 1f * scale));
        canvas.drawRoundRect(rect, radius, radius, noteBorderPaint);

        textPaint.setColor(a.color);
        textPaint.setTextSize(Math.max(6f, a.fontSize * scale));
        textPaint.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL));
        float pad = Math.max(2f, NOTE_PADDING * scale);
        float lineHeight = a.fontSize * NOTE_LINE_SPACING * scale;
        float maxWidth = Math.max(1f, right - left - pad * 2f);
        List<String> lines = wrapText(a.text == null ? "" : a.text, textPaint, maxWidth);
        int save = canvas.save();
        canvas.clipRect(rect);
        float baseline = top + pad + textPaint.getTextSize();
        for (String line : lines) {
            if (baseline - textPaint.getTextSize() > bottom) break;
            canvas.drawText(line, left + pad, baseline, textPaint);
            baseline += lineHeight;
        }
        canvas.restoreToCount(save);
    }

    private static List<String> wrapText(String text, Paint paint, float maxWidth) {
        List<String> lines = new ArrayList<>();
        if (text == null) return lines;
        String normalized = text.replace("\r\n", "\n").replace('\r', '\n');
        String[] paragraphs = normalized.split("\n", -1);
        for (String paragraph : paragraphs) {
            if (paragraph.isEmpty()) {
                lines.add("");
                continue;
            }
            String remaining = paragraph;
            while (!remaining.isEmpty()) {
                int count = paint.breakText(remaining, true, maxWidth, null);
                if (count <= 0) count = 1;
                if (count < remaining.length()) {
                    int space = remaining.lastIndexOf(' ', count);
                    if (space > 0) count = space + 1;
                }
                lines.add(remaining.substring(0, count));
                remaining = remaining.substring(count);
            }
        }
        return lines;
    }

    /* ------------------------------------------------------------------ */
    /* Touch handling                                                     */
    /* ------------------------------------------------------------------ */

    @Override
    public boolean onTouchEvent(MotionEvent event) {
        if (pageBitmap == null && pageCount == 0) return false;
        int action = event.getActionMasked();
        switch (action) {
            case MotionEvent.ACTION_DOWN: {
                downX = lastX = event.getX();
                downY = lastY = event.getY();
                moved = false;
                eraseChanged = false;
                if ("pan".equals(tool)) {
                    touchMode = MODE_PAN;
                } else if ("eraser".equals(tool)) {
                    touchMode = MODE_ERASE;
                    eraseAt(toPageX(downX), toPageY(downY));
                } else if ("pen".equals(tool) || "highlight".equals(tool)) {
                    touchMode = MODE_DRAW;
                    activeStroke = new ArrayList<>();
                    activeStroke.add(new PointF(toPageX(downX), toPageY(downY)));
                    invalidate();
                } else {
                    touchMode = MODE_NONE;
                }
                return true;
            }
            case MotionEvent.ACTION_POINTER_DOWN: {
                if (event.getPointerCount() >= 2) {
                    activeStroke = null;
                    eraseChanged = false;
                    startPinch(event);
                }
                return true;
            }
            case MotionEvent.ACTION_MOVE: {
                if (event.getPointerCount() >= 2) {
                    if (touchMode != MODE_PINCH) {
                        activeStroke = null;
                        eraseChanged = false;
                        startPinch(event);
                    }
                    updatePinch(event);
                    return true;
                }
                float x = event.getX();
                float y = event.getY();
                float dx = x - lastX;
                float dy = y - lastY;
                lastX = x;
                lastY = y;
                if (dist(x, y, downX, downY) > touchSlop) moved = true;
                if (touchMode == MODE_PAN) {
                    tx += dx;
                    ty += dy;
                    clampTranslation();
                    invalidate();
                } else if (touchMode == MODE_DRAW && activeStroke != null) {
                    float px = toPageX(x);
                    float py = toPageY(y);
                    PointF last = activeStroke.get(activeStroke.size() - 1);
                    float minDist = 1.5f / Math.max(0.01f, scale);
                    if (dist(px, py, last.x, last.y) >= minDist) {
                        activeStroke.add(new PointF(px, py));
                        invalidate();
                    }
                } else if (touchMode == MODE_ERASE) {
                    eraseAt(toPageX(x), toPageY(y));
                }
                return true;
            }
            case MotionEvent.ACTION_POINTER_UP: {
                if (touchMode == MODE_PINCH) {
                    int remainingIndex = event.getActionIndex() == 0 ? 1 : 0;
                    if (remainingIndex < event.getPointerCount()) {
                        lastX = event.getX(remainingIndex);
                        lastY = event.getY(remainingIndex);
                    }
                    touchMode = MODE_PAN;
                    moved = true;
                }
                return true;
            }
            case MotionEvent.ACTION_UP: {
                float x = event.getX();
                float y = event.getY();
                if (touchMode == MODE_DRAW && activeStroke != null && !activeStroke.isEmpty()) {
                    pushUndo();
                    Annotation a = null;
                    if ("highlight".equals(tool)) a = buildSnappedHighlight(activeStroke);
                    if (a == null) {
                        a = new Annotation();
                        a.page = currentPage;
                        a.type = "highlight".equals(tool) ? "highlight" : "ink";
                        a.color = toolColor();
                        a.opacity = toolOpacity();
                        a.width = toolWidth();
                        a.strokes.add(activeStroke);
                    }
                    annotations.add(a);
                    activeStroke = null;
                    notifyChanged();
                    invalidate();
                } else if (touchMode == MODE_PAN && !moved) {
                    handleTap(x, y);
                } else if ("text".equals(tool) && !moved) {
                    handleTextTap(x, y);
                } else if (("editText".equals(tool) || "image".equals(tool)) && !moved) {
                    float px = toPageX(x);
                    float py = toPageY(y);
                    if (px >= 0 && px <= pageWidth && py >= 0 && py <= pageHeight && listener != null) {
                        if ("editText".equals(tool)) {
                            Annotation note = hitTestText(px, py);
                            if (note != null) listener.onEditTextNote(note);
                            else listener.onEditTextTap(px, py);
                        } else {
                            listener.onImageTap(px, py);
                        }
                    }
                }
                activeStroke = null;
                eraseChanged = false;
                touchMode = MODE_NONE;
                return true;
            }
            case MotionEvent.ACTION_CANCEL: {
                activeStroke = null;
                eraseChanged = false;
                touchMode = MODE_NONE;
                invalidate();
                return true;
            }
            default:
                return super.onTouchEvent(event);
        }
    }

    private void handleTap(float x, float y) {
        long now = System.currentTimeMillis();
        if (now - lastTapTime < 320 && dist(x, y, lastTapX, lastTapY) < dp(28f)) {
            lastTapTime = 0;
            if (scale > fitScale * 1.5f) {
                fitPage();
            } else {
                zoomTo(fitScale * 2.5f, x, y);
            }
        } else {
            lastTapTime = now;
            lastTapX = x;
            lastTapY = y;
        }
    }

    /**
     * Build a highlight snapped to any detected text runs touched by the drag.
     * Returns null when no text is detectable under the stroke so the caller
     * can keep the freehand highlight.
     */
    private Annotation buildSnappedHighlight(List<PointF> stroke) {
        if (pageTextRects.isEmpty() || stroke == null || stroke.isEmpty()) return null;
        float minX = Float.MAX_VALUE;
        float minY = Float.MAX_VALUE;
        float maxX = -Float.MAX_VALUE;
        float maxY = -Float.MAX_VALUE;
        for (PointF p : stroke) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
        }
        List<float[]> hits = new ArrayList<>();
        float maxThickness = 0f;
        for (float[] r : pageTextRects) {
            if (r == null || r.length < 4) continue;
            float left = Math.min(r[0], r[2]);
            float right = Math.max(r[0], r[2]);
            float bottom = Math.min(r[1], r[3]);
            float top = Math.max(r[1], r[3]);
            if (right - left < 1f || top - bottom < 1f) continue;
            float orientation = r.length > 4 && r[4] > 0.5f ? 1f : 0f;
            float thickness = orientation > 0.5f ? right - left : top - bottom;
            float padX = Math.max(2f, thickness * 0.25f);
            float padY = Math.max(2f, thickness * 0.25f);
            if (strokeTouchesRect(stroke, left - padX, bottom - padY,
                    right + padX, top + padY)) {
                hits.add(new float[]{left, bottom, right, top, orientation});
                maxThickness = Math.max(maxThickness, thickness);
            }
        }
        if (hits.isEmpty()) return null;
        Annotation a = new Annotation();
        a.page = currentPage;
        a.type = "highlight";
        a.color = highlightColor;
        a.opacity = HIGHLIGHT_OPACITY;
        a.width = Math.max(6f, Math.min(32f, maxThickness * 0.95f));
        for (float[] r : hits) {
            List<PointF> bar = new ArrayList<>();
            if (r[4] > 0.5f) {
                float midX = (r[0] + r[2]) * 0.5f;
                float pad = Math.min(1.5f, (r[3] - r[1]) * 0.1f);
                bar.add(new PointF(midX, r[1] + pad));
                bar.add(new PointF(midX, r[3] - pad));
            } else {
                float midY = (r[1] + r[3]) * 0.5f;
                float pad = Math.min(1.5f, (r[2] - r[0]) * 0.1f);
                bar.add(new PointF(r[0] + pad, midY));
                bar.add(new PointF(r[2] - pad, midY));
            }
            a.strokes.add(bar);
        }
        return a;
    }

    private static boolean strokeTouchesRect(List<PointF> stroke, float left, float bottom,
                                             float right, float top) {
        if (stroke == null || stroke.isEmpty()) return false;
        if (stroke.size() == 1) {
            PointF p = stroke.get(0);
            return p.x >= left && p.x <= right && p.y >= bottom && p.y <= top;
        }
        for (int i = 1; i < stroke.size(); i++) {
            PointF a = stroke.get(i - 1);
            PointF b = stroke.get(i);
            if (segmentTouchesRect(a.x, a.y, b.x, b.y, left, bottom, right, top)) return true;
        }
        return false;
    }

    private static boolean segmentTouchesRect(float x1, float y1, float x2, float y2,
                                              float left, float bottom, float right, float top) {
        // Liang-Barsky clipping test.
        float dx = x2 - x1;
        float dy = y2 - y1;
        float[] p = {-dx, dx, -dy, dy};
        float[] q = {x1 - left, right - x1, y1 - bottom, top - y1};
        float t0 = 0f;
        float t1 = 1f;
        for (int i = 0; i < 4; i++) {
            if (Math.abs(p[i]) < 1e-6f) {
                if (q[i] < 0f) return false;
            } else {
                float t = q[i] / p[i];
                if (p[i] < 0f) {
                    if (t > t1) return false;
                    if (t > t0) t0 = t;
                } else {
                    if (t < t0) return false;
                    if (t < t1) t1 = t;
                }
            }
        }
        return true;
    }

    private void handleTextTap(float x, float y) {
        float px = toPageX(x);
        float py = toPageY(y);
        if (px < 0 || px > pageWidth || py < 0 || py > pageHeight) return;
        Annotation hit = hitTestText(px, py);
        if (hit != null) {
            if (listener != null) listener.onEditTextNote(hit);
        } else if (listener != null) {
            listener.onAddTextNote(px, py);
        }
    }

    private void startPinch(MotionEvent event) {
        touchMode = MODE_PINCH;
        float x0 = event.getX(0);
        float y0 = event.getY(0);
        float x1 = event.getX(1);
        float y1 = event.getY(1);
        float focusX = (x0 + x1) * 0.5f;
        float focusY = (y0 + y1) * 0.5f;
        pinchStartDist = Math.max(1f, dist(x0, y0, x1, y1));
        pinchStartScale = scale;
        pinchPageX = (focusX - tx) / scale;
        pinchPageY = pageHeight - (focusY - ty) / scale;
    }

    private void updatePinch(MotionEvent event) {
        if (event.getPointerCount() < 2) return;
        float x0 = event.getX(0);
        float y0 = event.getY(0);
        float x1 = event.getX(1);
        float y1 = event.getY(1);
        float focusX = (x0 + x1) * 0.5f;
        float focusY = (y0 + y1) * 0.5f;
        float dist = Math.max(1f, dist(x0, y0, x1, y1));
        float minScale = fitScale * 0.7f;
        float maxScale = fitScale * 8f;
        float newScale = pinchStartScale * (dist / pinchStartDist);
        newScale = Math.max(minScale, Math.min(maxScale, newScale));
        scale = newScale;
        tx = focusX - pinchPageX * scale;
        ty = focusY - (pageHeight - pinchPageY) * scale;
        clampTranslation();
        invalidate();
    }

    @Override
    protected void onDetachedFromWindow() {
        super.onDetachedFromWindow();
        renderGeneration++;
        mainHandler.removeCallbacksAndMessages(null);
        renderExecutor.shutdownNow();
    }
}
