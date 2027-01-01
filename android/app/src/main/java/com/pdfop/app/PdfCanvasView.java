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
import android.view.VelocityTracker;
import android.view.View;
import android.widget.OverScroller;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native PDF canvas with continuous vertical page scrolling, pinch zoom and
 * pen, highlighter, eraser and text note annotations.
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

    private static class PageSlot {
        int index;
        float width = 595f;
        float height = 842f;
        float top = 0f;
        Bitmap bitmap;
        boolean loading;
        boolean failed;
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
    private static final float PAGE_GAP = 12f;

    private final ExecutorService renderExecutor = Executors.newSingleThreadExecutor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private Listener listener;
    private File file;
    private int pageCount;
    private int currentPage;
    private volatile int renderGeneration;
    private final List<PageSlot> pages = new ArrayList<>();
    private float maxPageWidth = 595f;
    private float totalHeight = 842f;
    private float scale = 1f;
    private float fitScale = 1f;
    private float tx;
    private float ty;
    private boolean needsFit = true;
    private float lastViewportWidth;
    private float lastViewportHeight;

    private final List<Annotation> annotations = new ArrayList<>();
    private final Map<Integer, List<float[]>> pageTextRects = new HashMap<>();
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
    private int activePage;
    private boolean eraseChanged;
    private float pinchStartDist = 1f;
    private float pinchStartScale = 1f;
    private float pinchDocX;
    private float pinchDocY;
    private long lastTapTime;
    private float lastTapX;
    private float lastTapY;

    private OverScroller scroller;
    private VelocityTracker velocityTracker;
    private int lastFlingX;
    private int lastFlingY;
    private boolean pinched;
    private boolean atFitWidth = true;
    private volatile int renderWindowMin = 0;
    private volatile int renderWindowMax = 0;

    // Owned exclusively by renderExecutor's single worker thread.
    private PdfRenderer workerRenderer;
    private ParcelFileDescriptor workerPfd;
    private int workerGeneration = -1;

    // Origin of the page currently being drawn (pixels).
    private float originX;
    private float originY;
    private float originPageHeight;

    private final Paint pagePaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final Paint shadowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint placeholderPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint strokePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint noteBgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint noteBorderPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF drawPageRect = new RectF();
    private final Path strokePath = new Path();
    private int rangeFirst = 0;
    private int rangeLast = -1;
    private final int viewerBg;
    private final int touchSlop;

    public PdfCanvasView(Context context) {
        this(context, null);
    }

    public PdfCanvasView(Context context, AttributeSet attrs) {
        super(context, attrs);
        viewerBg = Themes.color(context, R.attr.pdfViewerBg);
        touchSlop = FormatUtils.dp(context, 6);
        scroller = new OverScroller(context);
        shadowPaint.setColor(0x22000000);
        shadowPaint.setStyle(Paint.Style.FILL);
        placeholderPaint.setColor(0xFFFFFFFF);
        placeholderPaint.setStyle(Paint.Style.FILL);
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
        recycleAllPages();
        pages.clear();
        annotations.clear();
        pageTextRects.clear();
        undoStack.clear();
        redoStack.clear();
        activeStroke = null;
        touchMode = MODE_NONE;
        pinched = false;
        if (scroller != null) scroller.abortAnimation();
        if (velocityTracker != null) {
            velocityTracker.recycle();
            velocityTracker = null;
        }
        currentPage = 0;
        pageCount = 0;
        needsFit = true;
        atFitWidth = true;
        maxPageWidth = 595f;
        totalHeight = 842f;
        lastViewportWidth = 0f;
        lastViewportHeight = 0f;
        renderWindowMin = 0;
        renderWindowMax = 0;

        ParcelFileDescriptor pfd = null;
        PdfRenderer renderer = null;
        try {
            pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
            renderer = new PdfRenderer(pfd);
            pageCount = renderer.getPageCount();
            for (int i = 0; i < pageCount; i++) {
                PageSlot slot = new PageSlot();
                slot.index = i;
                PdfRenderer.Page page = renderer.openPage(i);
                try {
                    slot.width = Math.max(1f, page.getWidth());
                    slot.height = Math.max(1f, page.getHeight());
                } finally {
                    page.close();
                }
                pages.add(slot);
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
        recomputeLayout();
        if (getWidth() > 0 && getHeight() > 0) {
            fitWidth();
            needsFit = false;
            lastViewportWidth = getWidth();
            lastViewportHeight = getHeight();
        }
        if (listener != null) listener.onPageChanged(0, pageCount);
        ensureVisibleRendered();
        invalidate();
        return true;
    }

    private void recomputeLayout() {
        maxPageWidth = 1f;
        float y = 0f;
        for (int i = 0; i < pages.size(); i++) {
            PageSlot slot = pages.get(i);
            slot.top = y;
            maxPageWidth = Math.max(maxPageWidth, slot.width);
            y += slot.height;
            if (i < pages.size() - 1) y += PAGE_GAP;
        }
        totalHeight = Math.max(1f, y);
    }

    private void recycleAllPages() {
        for (PageSlot slot : pages) {
            if (slot.bitmap != null) {
                slot.bitmap.recycle();
                slot.bitmap = null;
            }
            slot.loading = false;
            slot.failed = false;
        }
    }

    public int getPageCount() {
        return pageCount;
    }

    public int getCurrentPage() {
        return currentPage;
    }

    public float getPageDisplayWidth(int index) {
        PageSlot slot = pageAt(index);
        return slot == null ? 0f : slot.width;
    }

    public float getPageDisplayHeight(int index) {
        PageSlot slot = pageAt(index);
        return slot == null ? 0f : slot.height;
    }

    public void goToPage(int index) {
        if (index < 0 || index >= pageCount) return;
        if (scroller != null) scroller.abortAnimation();
        PageSlot slot = pages.get(index);
        ty = dp(10f) - slot.top * scale;
        clampTranslation();
        setCurrentPage(index, true);
        ensureVisibleRendered();
        invalidate();
    }

    private void setCurrentPage(int index, boolean notify) {
        if (index < 0 || index >= pageCount) return;
        if (index == currentPage) return;
        currentPage = index;
        evictDistantPages();
        if (notify && listener != null) listener.onPageChanged(currentPage, pageCount);
    }

    private void evictDistantPages() {
        if (pages.isEmpty()) return;
        updateVisibleRange();
        int keepMin = Math.max(0, Math.min(rangeFirst, currentPage) - 2);
        int keepMax = Math.min(pages.size() - 1, Math.max(rangeLast, currentPage) + 2);
        for (PageSlot slot : pages) {
            boolean keep = slot.index >= keepMin && slot.index <= keepMax;
            if (!keep) {
                if (slot.bitmap != null) {
                    slot.bitmap.recycle();
                    slot.bitmap = null;
                }
                if (slot.failed) slot.failed = false;
            }
        }
    }

    private void ensureWorkerRenderer(File source, int gen) throws java.io.IOException {
        if (workerRenderer != null && workerGeneration == gen) return;
        closeWorkerRenderer();
        ParcelFileDescriptor pfd = ParcelFileDescriptor.open(source, ParcelFileDescriptor.MODE_READ_ONLY);
        try {
            PdfRenderer renderer = new PdfRenderer(pfd);
            workerPfd = pfd;
            workerRenderer = renderer;
            workerGeneration = gen;
        } catch (Throwable t) {
            try {
                pfd.close();
            } catch (Exception ignored) {
            }
            if (t instanceof RuntimeException) throw (RuntimeException) t;
            throw new java.io.IOException("Could not open PDF renderer", t);
        }
    }

    private void closeWorkerRenderer() {
        if (workerRenderer != null) {
            try {
                workerRenderer.close();
            } catch (Exception ignored) {
            }
            workerRenderer = null;
        }
        if (workerPfd != null) {
            try {
                workerPfd.close();
            } catch (Exception ignored) {
            }
            workerPfd = null;
        }
        workerGeneration = -1;
    }

    private boolean isInRenderWindow(int index) {
        return index >= renderWindowMin - 1 && index <= renderWindowMax + 1;
    }

    private void requestRender(int index) {
        if (file == null || index < 0 || index >= pages.size()) return;
        final PageSlot slot = pages.get(index);
        if (slot.bitmap != null || slot.loading || slot.failed) return;
        slot.loading = true;
        final int gen = renderGeneration;
        int targetWidth = getWidth() > 0 ? Math.round(getWidth() * 1.5f) : 1200;
        targetWidth = Math.max(900, Math.min(1600, targetWidth));
        final int renderWidth = targetWidth;
        final File source = file;
        final int pageIndex = index;
        final Runnable clearLoading = () -> {
            if (pageIndex >= 0 && pageIndex < pages.size() && pages.get(pageIndex) == slot) {
                slot.loading = false;
                // If the page re-entered the render window while this stale
                // task was finishing, queue it again now that loading is clear.
                if (gen == renderGeneration && isInRenderWindow(pageIndex)
                        && slot.bitmap == null && !slot.failed) {
                    requestRender(pageIndex);
                }
            }
        };
        try {
            renderExecutor.execute(() -> {
                if (gen != renderGeneration || !isInRenderWindow(pageIndex)) {
                    mainHandler.post(clearLoading);
                    return;
                }
                Bitmap bmp = null;
                float w = 0f;
                float h = 0f;
                try {
                    ensureWorkerRenderer(source, gen);
                    if (pageIndex < workerRenderer.getPageCount()) {
                        PdfRenderer.Page page = workerRenderer.openPage(pageIndex);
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
                    }
                } catch (Throwable t) {
                    bmp = null;
                    closeWorkerRenderer();
                }
                final Bitmap result = bmp;
                final float fw = w;
                final float fh = h;
                mainHandler.post(() -> {
                    if (gen != renderGeneration || !isInRenderWindow(pageIndex)) {
                        if (result != null) result.recycle();
                        clearLoading.run();
                        return;
                    }
                    if (pageIndex >= 0 && pageIndex < pages.size() && pages.get(pageIndex) == slot) {
                        PageSlot current = pages.get(pageIndex);
                        current.loading = false;
                        if (result == null) {
                            current.failed = true;
                            return;
                        }
                        if (current.bitmap != null) current.bitmap.recycle();
                        current.bitmap = result;
                        if (fw > 0 && fh > 0 && (Math.abs(current.width - fw) > 0.01f
                                || Math.abs(current.height - fh) > 0.01f)) {
                            current.width = fw;
                            current.height = fh;
                            recomputeLayout();
                        }
                    } else if (result != null) {
                        result.recycle();
                    }
                    invalidate();
                });
            });
        } catch (RuntimeException e) {
            slot.loading = false;
        }
    }

    private void updateVisibleRange() {
        int size = pages.size();
        if (size == 0 || getHeight() <= 0) {
            rangeFirst = 0;
            rangeLast = -1;
            return;
        }
        float topDoc = (-ty) / Math.max(0.001f, scale);
        float bottomDoc = (getHeight() - ty) / Math.max(0.001f, scale);
        // Page slots are laid out top to bottom, so both bounds are binary searches.
        int lo = 0, hi = size;
        while (lo < hi) {
            int mid = (lo + hi) >>> 1;
            PageSlot slot = pages.get(mid);
            if (slot.top + slot.height < topDoc) lo = mid + 1;
            else hi = mid;
        }
        int first = lo;
        lo = 0;
        hi = size;
        while (lo < hi) {
            int mid = (lo + hi) >>> 1;
            PageSlot slot = pages.get(mid);
            if (slot.top <= bottomDoc) lo = mid + 1;
            else hi = mid;
        }
        int last = lo - 1;
        if (first >= size || last < 0 || first > last) {
            first = Math.max(0, Math.min(size - 1, currentPage));
            last = first;
        }
        rangeFirst = first;
        rangeLast = last;
    }

    private void ensureVisibleRendered() {
        if (file == null || pages.isEmpty()) return;
        updateVisibleRange();
        renderWindowMin = rangeFirst;
        renderWindowMax = rangeLast;
        for (int i = rangeFirst; i <= rangeLast; i++) requestRender(i);
        int before = Math.max(0, rangeFirst - 1);
        int after = Math.min(pages.size() - 1, rangeLast + 1);
        requestRender(before);
        requestRender(after);
    }

    /* ------------------------------------------------------------------ */
    /* Tools and style                                                    */
    /* ------------------------------------------------------------------ */

    /** Text run rectangles (displayed page coords) used to snap highlights to text. */
    public void setPageTextRects(List<float[]> rects) {
        if (rects == null || rects.isEmpty()) {
            pageTextRects.remove(currentPage);
        } else {
            pageTextRects.put(currentPage, new ArrayList<>(rects));
        }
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
        PageSlot slot = pageAt(currentPage);
        if (slot == null) return;
        pushUndo();
        Annotation a = new Annotation();
        a.page = currentPage;
        a.type = "text";
        a.color = textColor;
        a.opacity = 1f;
        a.width = 1f;
        a.text = trimmed;
        a.fontSize = 12f;
        a.rect = computeTextRect(x, y, trimmed, a.fontSize, slot.width, slot.height);
        annotations.add(a);
        notifyChanged();
        invalidate();
    }

    public void updateTextNote(Annotation annotation, String text) {
        if (annotation == null) return;
        String trimmed = text == null ? "" : text.trim();
        if (trimmed.isEmpty()) return;
        PageSlot slot = pageAt(annotation.page);
        float w = slot == null ? maxPageWidth : slot.width;
        float h = slot == null ? 842f : slot.height;
        pushUndo();
        annotation.text = trimmed;
        float left = annotation.rect[0];
        float top = annotation.rect[3];
        float[] rect = computeTextRect(left, top, trimmed, annotation.fontSize, w, h);
        annotation.rect = rect;
        notifyChanged();
        invalidate();
    }

    private float[] computeTextRect(float x, float y, String text, float fontSize,
                                    float pageW, float pageH) {
        Paint measure = new Paint(Paint.ANTI_ALIAS_FLAG);
        measure.setTextSize(fontSize);
        measure.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL));
        float maxTextWidth = NOTE_WIDTH - NOTE_PADDING * 2f;
        List<String> lines = wrapText(text, measure, maxTextWidth);
        float height = Math.max(30f, lines.size() * fontSize * NOTE_LINE_SPACING + NOTE_PADDING * 2f);
        float left = Math.max(0f, Math.min(x, Math.max(0f, pageW - NOTE_WIDTH)));
        float top = Math.max(height, Math.min(y, pageH));
        float bottom = Math.max(0f, top - height);
        return new float[]{left, bottom, left + NOTE_WIDTH, top};
    }

    private Annotation hitTestText(int page, float px, float py) {
        for (int i = annotations.size() - 1; i >= 0; i--) {
            Annotation a = annotations.get(i);
            if (a.page != page || !"text".equals(a.type) || a.rect == null) continue;
            if (px >= a.rect[0] && px <= a.rect[2] && py >= a.rect[1] && py <= a.rect[3]) return a;
        }
        return null;
    }

    private void eraseAt(int page, float px, float py) {
        List<Annotation> hits = new ArrayList<>();
        float radius = Math.max(eraserWidth * 0.5f, 6f);
        for (Annotation a : annotations) {
            if (a.page != page) continue;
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

    private PageSlot pageAt(int index) {
        if (index < 0 || index >= pages.size()) return null;
        return pages.get(index);
    }

    private float pageLeft(int index) {
        PageSlot slot = pageAt(index);
        if (slot == null) return tx;
        return tx + (maxPageWidth - slot.width) * 0.5f * scale;
    }

    private float pageTopPx(int index) {
        PageSlot slot = pageAt(index);
        if (slot == null) return ty;
        return ty + slot.top * scale;
    }

    private void fitWidth() {
        if (getWidth() <= 0 || getHeight() <= 0 || maxPageWidth <= 0) return;
        float pad = dp(10f);
        float availW = Math.max(1f, getWidth() - pad * 2f);
        fitScale = availW / maxPageWidth;
        scale = fitScale;
        atFitWidth = true;
        tx = (getWidth() - maxPageWidth * scale) / 2f;
        ty = pad;
        clampTranslation();
        invalidate();
    }

    private void clampTranslation() {
        float contentW = maxPageWidth * scale;
        float contentH = totalHeight * scale;
        if (contentW <= getWidth()) {
            tx = (getWidth() - contentW) / 2f;
        } else {
            tx = Math.min(0f, Math.max(getWidth() - contentW, tx));
        }
        if (contentH <= getHeight()) {
            ty = (getHeight() - contentH) / 2f;
        } else {
            ty = Math.min(0f, Math.max(getHeight() - contentH, ty));
        }
    }

    private void zoomTo(float newScale, float focusX, float focusY) {
        if (fitScale <= 0) return;
        float minScale = fitScale * 0.7f;
        float maxScale = fitScale * 8f;
        newScale = Math.max(minScale, Math.min(maxScale, newScale));
        float docX = (focusX - tx) / scale;
        float docY = (focusY - ty) / scale;
        scale = newScale;
        atFitWidth = Math.abs(scale - fitScale) < 0.001f;
        tx = focusX - docX * scale;
        ty = focusY - docY * scale;
        clampTranslation();
        updateCurrentPageFromScroll();
        ensureVisibleRendered();
        invalidate();
    }

    private int pageAtScreen(float screenY) {
        if (pages.isEmpty()) return -1;
        float docY = (screenY - ty) / Math.max(0.001f, scale);
        int nearest = 0;
        float nearestDist = Float.MAX_VALUE;
        for (int i = 0; i < pages.size(); i++) {
            PageSlot slot = pages.get(i);
            if (docY >= slot.top && docY <= slot.top + slot.height) return i;
            float dist = docY < slot.top ? slot.top - docY : docY - (slot.top + slot.height);
            if (dist < nearestDist) {
                nearestDist = dist;
                nearest = i;
            }
        }
        return nearest;
    }

    private float toPageX(float screenX, int page) {
        return (screenX - pageLeft(page)) / scale;
    }

    private float toPageY(float screenY, int page) {
        PageSlot slot = pageAt(page);
        float h = slot == null ? 842f : slot.height;
        return h - (screenY - pageTopPx(page)) / scale;
    }

    private boolean insidePage(float screenX, float screenY, int page) {
        PageSlot slot = pageAt(page);
        if (slot == null) return false;
        float left = pageLeft(page);
        float top = pageTopPx(page);
        return screenX >= left && screenX <= left + slot.width * scale
                && screenY >= top && screenY <= top + slot.height * scale;
    }

    private void updateCurrentPageFromScroll() {
        if (pages.isEmpty() || getHeight() <= 0) return;
        int page = pageAtScreen(getHeight() * 0.5f);
        if (page >= 0 && page != currentPage) {
            currentPage = page;
            evictDistantPages();
            if (listener != null) listener.onPageChanged(currentPage, pageCount);
        }
    }

    @Override
    protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        super.onSizeChanged(w, h, oldw, oldh);
        if (needsFit && maxPageWidth > 0 && w > 0 && h > 0) {
            fitWidth();
            needsFit = false;
            lastViewportWidth = w;
            lastViewportHeight = h;
            ensureVisibleRendered();
        } else if (w > 0 && h > 0) {
            // Keep the current reading position and re-fit width on rotation.
            float prevW = lastViewportWidth > 0 ? lastViewportWidth : oldw;
            float prevH = lastViewportHeight > 0 ? lastViewportHeight : oldh;
            float oldScale = scale > 0 ? scale : fitScale;
            float pad = dp(10f);
            float newFitScale = Math.max(1f, w - pad * 2f) / Math.max(1f, maxPageWidth);
            float centerDocX = prevW > 0 ? (prevW / 2f - tx) / oldScale : 0f;
            float centerDocY = prevH > 0 ? (prevH / 2f - ty) / oldScale : 0f;
            boolean wasFit = atFitWidth || Math.abs(oldScale - fitScale) < 0.001f;
            fitScale = newFitScale;
            if (wasFit) {
                scale = fitScale;
                atFitWidth = true;
            } else {
                scale = Math.max(fitScale * 0.7f, Math.min(fitScale * 8f, oldScale));
                atFitWidth = Math.abs(scale - fitScale) < 0.001f;
            }
            tx = w / 2f - centerDocX * scale;
            ty = h / 2f - centerDocY * scale;
            clampTranslation();
            updateCurrentPageFromScroll();
            ensureVisibleRendered();
            invalidate();
            lastViewportWidth = w;
            lastViewportHeight = h;
        }
    }

    /* ------------------------------------------------------------------ */
    /* Drawing                                                            */
    /* ------------------------------------------------------------------ */

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        canvas.drawColor(viewerBg);
        if (pages.isEmpty() || scale <= 0) return;
        ensureVisibleRendered();
        updateVisibleRange();
        float shadow = dp(3f);
        for (int i = rangeFirst; i <= rangeLast; i++) {
            PageSlot slot = pages.get(i);
            float left = pageLeft(i);
            float top = pageTopPx(i);
            drawPageRect.set(left, top, left + slot.width * scale,
                    top + slot.height * scale);
            canvas.drawRect(drawPageRect.left + shadow, drawPageRect.top + shadow,
                    drawPageRect.right + shadow, drawPageRect.bottom + shadow, shadowPaint);
            if (slot.bitmap != null) {
                canvas.drawBitmap(slot.bitmap, null, drawPageRect, pagePaint);
            } else {
                canvas.drawRect(drawPageRect, placeholderPaint);
            }

            originX = left;
            originY = top;
            originPageHeight = slot.height;
            for (Annotation a : annotations) {
                if (a.page != i) continue;
                drawAnnotation(canvas, a);
            }
            if (activeStroke != null && !activeStroke.isEmpty() && activePage == i) {
                drawStroke(canvas, activeStroke, toolColor(), toolOpacity(), toolWidth());
            }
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
            float sx = originX + p.x * scale;
            float sy = originY + (originPageHeight - p.y) * scale;
            strokePaint.setStyle(Paint.Style.FILL);
            canvas.drawCircle(sx, sy, Math.max(1f, widthPt * scale * 0.5f), strokePaint);
            strokePaint.setStyle(Paint.Style.STROKE);
            return;
        }
        strokePath.reset();
        float sx0 = originX + stroke.get(0).x * scale;
        float sy0 = originY + (originPageHeight - stroke.get(0).y) * scale;
        strokePath.moveTo(sx0, sy0);
        for (int i = 1; i < stroke.size() - 1; i++) {
            PointF cur = stroke.get(i);
            PointF next = stroke.get(i + 1);
            float cx = originX + cur.x * scale;
            float cy = originY + (originPageHeight - cur.y) * scale;
            float mx = (cx + originX + next.x * scale) * 0.5f;
            float my = (cy + originY + (originPageHeight - next.y) * scale) * 0.5f;
            strokePath.quadTo(cx, cy, mx, my);
        }
        PointF last = stroke.get(stroke.size() - 1);
        strokePath.lineTo(originX + last.x * scale, originY + (originPageHeight - last.y) * scale);
        canvas.drawPath(strokePath, strokePaint);
    }

    private void drawTextAnnotation(Canvas canvas, Annotation a) {
        if (a.rect == null || a.rect.length < 4) return;
        float left = originX + a.rect[0] * scale;
        float right = originX + a.rect[2] * scale;
        float top = originY + (originPageHeight - a.rect[3]) * scale;
        float bottom = originY + (originPageHeight - a.rect[1]) * scale;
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
        if (pageCount == 0 || pages.isEmpty()) return false;
        int action = event.getActionMasked();
        switch (action) {
            case MotionEvent.ACTION_DOWN: {
                downX = lastX = event.getX();
                downY = lastY = event.getY();
                moved = false;
                pinched = false;
                eraseChanged = false;
                if (scroller != null && !scroller.isFinished()) {
                    scroller.abortAnimation();
                }
                if (velocityTracker == null) velocityTracker = VelocityTracker.obtain();
                else velocityTracker.clear();
                velocityTracker.addMovement(event);
                if ("pan".equals(tool)) {
                    touchMode = MODE_PAN;
                } else if ("eraser".equals(tool)) {
                    int page = pageAtScreen(downY);
                    if (page >= 0 && insidePage(downX, downY, page)) {
                        touchMode = MODE_ERASE;
                        if (page != currentPage) setCurrentPage(page, true);
                        eraseAt(page, toPageX(downX, page), toPageY(downY, page));
                    } else {
                        touchMode = MODE_PAN;
                    }
                } else if ("pen".equals(tool) || "highlight".equals(tool)) {
                    int page = pageAtScreen(downY);
                    if (page >= 0 && insidePage(downX, downY, page)) {
                        touchMode = MODE_DRAW;
                        activePage = page;
                        if (page != currentPage) setCurrentPage(page, true);
                        activeStroke = new ArrayList<>();
                        activeStroke.add(new PointF(toPageX(downX, page), toPageY(downY, page)));
                        invalidate();
                    } else {
                        touchMode = MODE_PAN;
                    }
                } else {
                    // Text/image tools still allow dragging to scroll; a short tap is
                    // handled on ACTION_UP once movement stays within touch slop.
                    touchMode = MODE_PAN;
                }
                return true;
            }
            case MotionEvent.ACTION_POINTER_DOWN: {
                if (event.getPointerCount() >= 2) {
                    activeStroke = null;
                    eraseChanged = false;
                    pinched = true;
                    if (scroller != null && !scroller.isFinished()) {
                        scroller.abortAnimation();
                    }
                    if (velocityTracker != null) velocityTracker.clear();
                    startPinch(event);
                }
                return true;
            }
            case MotionEvent.ACTION_MOVE: {
                if (velocityTracker != null) velocityTracker.addMovement(event);
                if (event.getPointerCount() >= 2) {
                    if (touchMode != MODE_PINCH) {
                        activeStroke = null;
                        eraseChanged = false;
                        pinched = true;
                        if (scroller != null && !scroller.isFinished()) scroller.abortAnimation();
                        if (velocityTracker != null) velocityTracker.clear();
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
                    updateCurrentPageFromScroll();
                    ensureVisibleRendered();
                    invalidate();
                } else if (touchMode == MODE_DRAW && activeStroke != null) {
                    float px = toPageX(x, activePage);
                    float py = toPageY(y, activePage);
                    PointF last = activeStroke.get(activeStroke.size() - 1);
                    float minDist = 1.5f / Math.max(0.01f, scale);
                    if (dist(px, py, last.x, last.y) >= minDist) {
                        activeStroke.add(new PointF(px, py));
                        invalidate();
                    }
                } else if (touchMode == MODE_ERASE) {
                    int page = pageAtScreen(y);
                    if (page >= 0 && insidePage(x, y, page)) {
                        if (page != currentPage) setCurrentPage(page, true);
                        eraseAt(page, toPageX(x, page), toPageY(y, page));
                    }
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
                    pinched = true;
                    if (velocityTracker != null) velocityTracker.clear();
                }
                return true;
            }
            case MotionEvent.ACTION_UP: {
                float x = event.getX();
                float y = event.getY();
                if (velocityTracker != null) velocityTracker.addMovement(event);
                if (touchMode == MODE_DRAW && activeStroke != null && !activeStroke.isEmpty()) {
                    pushUndo();
                    Annotation a = null;
                    if ("highlight".equals(tool)) a = buildSnappedHighlight(activeStroke, activePage);
                    if (a == null) {
                        a = new Annotation();
                        a.page = activePage;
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
                    if ("text".equals(tool)) {
                        handleTextTap(x, y);
                    } else if ("editText".equals(tool) || "image".equals(tool)) {
                        int page = pageAtScreen(y);
                        if (page >= 0 && insidePage(x, y, page) && listener != null) {
                            float px = toPageX(x, page);
                            float py = toPageY(y, page);
                            if (page != currentPage) setCurrentPage(page, true);
                            if ("editText".equals(tool)) {
                                Annotation note = hitTestText(page, px, py);
                                if (note != null) listener.onEditTextNote(note);
                                else listener.onEditTextTap(px, py);
                            } else {
                                listener.onImageTap(px, py);
                            }
                        }
                    } else {
                        handleTap(x, y);
                    }
                } else if (touchMode == MODE_PAN && moved && !pinched && velocityTracker != null) {
                    velocityTracker.computeCurrentVelocity(1000);
                    float vx = velocityTracker.getXVelocity();
                    float vy = velocityTracker.getYVelocity();
                    if (Math.abs(vy) > dp(350f) || Math.abs(vx) > dp(350f)) {
                        float contentW = maxPageWidth * scale;
                        float contentH = totalHeight * scale;
                        int minX;
                        int maxX;
                        if (contentW <= getWidth()) {
                            minX = maxX = Math.round((getWidth() - contentW) / 2f);
                        } else {
                            minX = Math.round(getWidth() - contentW);
                            maxX = 0;
                        }
                        int minY;
                        int maxY;
                        if (contentH <= getHeight()) {
                            minY = maxY = Math.round((getHeight() - contentH) / 2f);
                        } else {
                            minY = Math.round(getHeight() - contentH);
                            maxY = 0;
                        }
                        lastFlingX = Math.round(tx);
                        lastFlingY = Math.round(ty);
                        // tx/ty translate the content (negative when scrolled forward),
                        // so the fling velocity keeps the same sign as the drag velocity.
                        scroller.fling(lastFlingX, lastFlingY, Math.round(vx), Math.round(vy),
                                minX, maxX, minY, maxY, 0, 0);
                        postInvalidateOnAnimation();
                    }
                }
                if (velocityTracker != null) {
                    velocityTracker.recycle();
                    velocityTracker = null;
                }
                activeStroke = null;
                eraseChanged = false;
                touchMode = MODE_NONE;
                return true;
            }
            case MotionEvent.ACTION_CANCEL: {
                if (velocityTracker != null) {
                    velocityTracker.recycle();
                    velocityTracker = null;
                }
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

    @Override
    public void computeScroll() {
        if (scroller != null && scroller.computeScrollOffset()) {
            tx = scroller.getCurrX();
            ty = scroller.getCurrY();
            clampTranslation();
            updateCurrentPageFromScroll();
            ensureVisibleRendered();
            invalidate();
            if (!scroller.isFinished()) postInvalidateOnAnimation();
        }
    }

    private void handleTap(float x, float y) {
        long now = System.currentTimeMillis();
        if (now - lastTapTime < 320 && dist(x, y, lastTapX, lastTapY) < dp(28f)) {
            lastTapTime = 0;
            if (scale > fitScale * 1.5f) {
                zoomTo(fitScale, x, y);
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
    private Annotation buildSnappedHighlight(List<PointF> stroke, int page) {
        List<float[]> rects = pageTextRects.get(page);
        if (rects == null || rects.isEmpty() || stroke == null || stroke.isEmpty()) return null;
        List<float[]> hits = new ArrayList<>();
        float maxThickness = 0f;
        for (float[] r : rects) {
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
        a.page = page;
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
        int page = pageAtScreen(y);
        if (page < 0 || !insidePage(x, y, page)) return;
        float px = toPageX(x, page);
        float py = toPageY(y, page);
        if (page != currentPage) setCurrentPage(page, true);
        Annotation hit = hitTestText(page, px, py);
        if (hit != null) {
            if (listener != null) listener.onEditTextNote(hit);
        } else if (listener != null) {
            listener.onAddTextNote(px, py);
        }
    }

    private void startPinch(MotionEvent event) {
        touchMode = MODE_PINCH;
        pinched = true;
        float x0 = event.getX(0);
        float y0 = event.getY(0);
        float x1 = event.getX(1);
        float y1 = event.getY(1);
        float focusX = (x0 + x1) * 0.5f;
        float focusY = (y0 + y1) * 0.5f;
        pinchStartDist = Math.max(1f, dist(x0, y0, x1, y1));
        pinchStartScale = scale;
        pinchDocX = (focusX - tx) / scale;
        pinchDocY = (focusY - ty) / scale;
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
        atFitWidth = Math.abs(scale - fitScale) < 0.001f;
        tx = focusX - pinchDocX * scale;
        ty = focusY - pinchDocY * scale;
        clampTranslation();
        updateCurrentPageFromScroll();
        ensureVisibleRendered();
        invalidate();
    }

    @Override
    public boolean onGenericMotionEvent(MotionEvent event) {
        if (pageCount > 0 && !pages.isEmpty()
                && event.getAction() == MotionEvent.ACTION_SCROLL) {
            float v = event.getAxisValue(MotionEvent.AXIS_VSCROLL);
            float h = event.getAxisValue(MotionEvent.AXIS_HSCROLL);
            if (Math.abs(v) > 0.001f || Math.abs(h) > 0.001f) {
                if (scroller != null) scroller.abortAnimation();
                float step = dp(90f);
                tx += h * step;
                ty += v * step;
                clampTranslation();
                updateCurrentPageFromScroll();
                ensureVisibleRendered();
                invalidate();
                return true;
            }
        }
        return super.onGenericMotionEvent(event);
    }

    @Override
    protected void onDetachedFromWindow() {
        super.onDetachedFromWindow();
        renderGeneration++;
        if (velocityTracker != null) {
            velocityTracker.recycle();
            velocityTracker = null;
        }
        if (!renderExecutor.isShutdown()) {
            try {
                renderExecutor.execute(this::closeWorkerRenderer);
            } catch (RuntimeException ignored) {
            }
            renderExecutor.shutdown();
        }
        recycleAllPages();
    }
}
