package com.pdfop.app;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Choreographer;
import android.view.View;
import android.view.ViewTreeObserver;

import java.lang.ref.WeakReference;
import java.util.Iterator;
import java.util.WeakHashMap;

/**
 * Captures the current activity into a small, heavily blurred bitmap that the
 * liquid-glass surfaces sample behind their frosted fill. On-screen activities
 * get a periodically refreshed snapshot (so content scrolling under glass bars
 * shows through), while dialogs and bottom sheets reuse an explicit capture of
 * the activity behind them. Works on every API level, no RenderEffect needed.
 */
public final class GlassBackdrop {
    private static final int TARGET_MAX_PX = 120;
    private static final int BLUR_RADIUS = 2;
    private static final int BLUR_PASSES = 2;
    private static final long DEBOUNCE_MS = 90L;
    private static final long MIN_CAPTURE_INTERVAL_MS = 220L;

    /** A blurred snapshot plus the screen-space geometry it was captured from. */
    public static final class Capture {
        public final Bitmap bitmap;
        public final int x;
        public final int y;
        public final int width;
        public final int height;
        public final long time;

        Capture(Bitmap bitmap, int x, int y, int width, int height) {
            this.bitmap = bitmap;
            this.x = x;
            this.y = y;
            this.width = width;
            this.height = height;
            this.time = System.currentTimeMillis();
        }
    }

    private static final WeakHashMap<View, Controller> CONTROLLERS = new WeakHashMap<>();
    private static final WeakHashMap<LiquidGlassDrawable, Boolean> AMBIENT = new WeakHashMap<>();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static boolean ambientRunning;
    private static int captureDepth;
    private static long lastAmbientFrameMs;
    private static final long AMBIENT_FRAME_MS = 66L;

    private static long lastAmbientCallbackMs;
    private static int slowAmbientStreak;
    private static long ambientPauseMs = 20000L;
    private static boolean ambientPaused;

    private static final Choreographer.FrameCallback AMBIENT_FRAME = new Choreographer.FrameCallback() {
        @Override
        public void doFrame(long frameTimeNanos) {
            if (AMBIENT.isEmpty()) {
                ambientRunning = false;
                lastAmbientCallbackMs = 0L;
                return;
            }
            long nowMs = SystemClock.uptimeMillis();
            if (lastAmbientCallbackMs != 0L) {
                long delta = nowMs - lastAmbientCallbackMs;
                if (delta > 240L) {
                    slowAmbientStreak++;
                    if (slowAmbientStreak >= 2) {
                        // Software-rendered or severely janked frames: freeze the
                        // ambient sheen for a while instead of dragging the UI.
                        slowAmbientStreak = 0;
                        lastAmbientCallbackMs = 0L;
                        ambientRunning = false;
                        ambientPaused = true;
                        final long pause = ambientPauseMs;
                        ambientPauseMs = Math.min(600000L, ambientPauseMs * 2);
                        MAIN.postDelayed(() -> {
                            ambientPaused = false;
                            if (!AMBIENT.isEmpty() && !ambientRunning) {
                                ambientRunning = true;
                                Choreographer.getInstance().postFrameCallback(AMBIENT_FRAME);
                            }
                        }, pause);
                        return;
                    }
                } else if (delta < 120L) {
                    slowAmbientStreak = 0;
                }
            }
            lastAmbientCallbackMs = nowMs;
            if (nowMs - lastAmbientFrameMs < AMBIENT_FRAME_MS) {
                Choreographer.getInstance().postFrameCallback(this);
                return;
            }
            lastAmbientFrameMs = nowMs;
            float phase = (nowMs % 14000L) / 14000f * 6.2831853f;
            Iterator<LiquidGlassDrawable> it = AMBIENT.keySet().iterator();
            while (it.hasNext()) {
                LiquidGlassDrawable drawable = it.next();
                if (drawable == null) {
                    it.remove();
                    continue;
                }
                if (drawable.isHostShown()) {
                    drawable.setPhase(phase);
                } else if (!drawable.isHostAttached()) {
                    it.remove();
                }
            }
            if (!AMBIENT.isEmpty()) {
                Choreographer.getInstance().postFrameCallback(this);
            } else {
                ambientRunning = false;
                lastAmbientCallbackMs = 0L;
            }
        }
    };

    private GlassBackdrop() {
    }

    /** True while the hierarchy is being drawn into the blurred snapshot. */
    static boolean isCapturing() {
        return captureDepth > 0;
    }

    /** Attach live backdrop capture to an activity's decor view. */
    public static void install(Activity activity) {
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
        try {
            View decor = activity.getWindow().getDecorView();
            if (decor == null) return;
            Controller controller = CONTROLLERS.get(decor);
            if (controller == null) {
                controller = new Controller(activity, decor);
                CONTROLLERS.put(decor, controller);
            }
            controller.start();
        } catch (Throwable ignored) {
        }
    }

    /** Register a glass view with the live backdrop controller of its window. */
    public static void registerGlass(View view) {
        if (view == null) return;
        try {
            View root = view.getRootView();
            Controller controller = root == null ? null : CONTROLLERS.get(root);
            if (controller != null) controller.register(view);
        } catch (Throwable ignored) {
        }
    }

    /** Unregister a glass view when it leaves its window. */
    public static void unregisterGlass(View view) {
        if (view == null) return;
        try {
            View root = view.getRootView();
            Controller controller = root == null ? null : CONTROLLERS.get(root);
            if (controller != null) controller.unregister(view);
        } catch (Throwable ignored) {
        }
    }

    /** Register a drawable for the shared ambient sheen animation. */
    public static void registerAmbient(LiquidGlassDrawable drawable) {
        if (drawable == null) return;
        try {
            AMBIENT.put(drawable, Boolean.TRUE);
            if (!ambientRunning) {
                ambientRunning = true;
                Choreographer.getInstance().postFrameCallback(AMBIENT_FRAME);
            }
        } catch (Throwable ignored) {
        }
    }

    /** Latest live blurred snapshot for the window hosting {@code host}, if any. */
    public static Capture captureFor(View host) {
        if (host == null) return null;
        try {
            View root = host.getRootView();
            Controller controller = root == null ? null : CONTROLLERS.get(root);
            return controller == null ? null : controller.current;
        } catch (Throwable ignored) {
            return null;
        }
    }

    /** Capture the activity's decor view into a blurred snapshot (for dialogs/sheets). */
    public static Capture capture(Activity activity) {
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return null;
        try {
            View root = activity.getWindow().getDecorView();
            return captureView(root, null);
        } catch (Throwable ignored) {
            return null;
        }
    }

    /** Backwards-compatible helper returning just the blurred bitmap. */
    public static Bitmap captureBlurred(Activity activity) {
        Capture capture = capture(activity);
        return capture == null ? null : capture.bitmap;
    }

    private static Capture captureView(View root, Bitmap reuse) {
        if (root == null || captureDepth > 0) return null;
        int w = root.getWidth();
        int h = root.getHeight();
        if (w <= 0 || h <= 0) return null;
        captureDepth++;
        try {
            float scale = Math.min(1f, TARGET_MAX_PX / (float) Math.max(w, h));
            int sw = Math.max(1, Math.round(w * scale));
            int sh = Math.max(1, Math.round(h * scale));
            Bitmap small;
            if (reuse != null && reuse.getWidth() == sw && reuse.getHeight() == sh
                    && !reuse.isRecycled()) {
                small = reuse;
                small.eraseColor(Color.TRANSPARENT);
            } else {
                small = Bitmap.createBitmap(sw, sh, Bitmap.Config.ARGB_8888);
            }
            Canvas canvas = new Canvas(small);
            canvas.scale(sw / (float) w, sh / (float) h);
            root.draw(canvas);
            boxBlur(small, BLUR_RADIUS, BLUR_PASSES);
            int[] loc = new int[2];
            root.getLocationOnScreen(loc);
            return new Capture(small, loc[0], loc[1], w, h);
        } catch (Throwable ignored) {
            return null;
        } finally {
            captureDepth--;
        }
    }

    private static final class Controller implements View.OnAttachStateChangeListener,
            ViewTreeObserver.OnScrollChangedListener, ViewTreeObserver.OnGlobalLayoutListener {
        private final WeakReference<Activity> activityRef;
        private final View decor;
        private final WeakHashMap<View, Boolean> glassViews = new WeakHashMap<>();
        private Capture current;
        private boolean running;
        private boolean attached;
        private boolean dirty = true;
        private boolean tickPosted;
        private long lastCaptureMs;
        private Bitmap buffer;
        private ViewTreeObserver observer;

        private final Runnable tick = new Runnable() {
            @Override
            public void run() {
                tickPosted = false;
                if (!running || !attached) return;
                if (!dirty) return;
                if (!decor.isShown() || decor.getWindowVisibility() != View.VISIBLE
                        || decor.getWidth() <= 0 || decor.getHeight() <= 0
                        || !hasVisibleGlass()) {
                    return;
                }
                long now = SystemClock.uptimeMillis();
                long wait = MIN_CAPTURE_INTERVAL_MS - (now - lastCaptureMs);
                if (wait > 0) {
                    postTick(wait);
                    return;
                }
                Activity activity = activityRef.get();
                if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
                    stop();
                    return;
                }
                dirty = false;
                Capture capture = captureView(decor, buffer);
                if (capture != null) {
                    buffer = capture.bitmap;
                    current = capture;
                    lastCaptureMs = SystemClock.uptimeMillis();
                    for (View view : glassViews.keySet()) {
                        if (view != null && view.isShown()) view.invalidate();
                    }
                }
            }
        };

        Controller(Activity activity, View decor) {
            this.activityRef = new WeakReference<>(activity);
            this.decor = decor;
            this.attached = decor.isAttachedToWindow();
            decor.addOnAttachStateChangeListener(this);
            attachListeners();
        }

        private void attachListeners() {
            try {
                observer = decor.getViewTreeObserver();
                if (observer != null && observer.isAlive()) {
                    observer.addOnScrollChangedListener(this);
                    observer.addOnGlobalLayoutListener(this);
                }
            } catch (Throwable ignored) {
            }
        }

        private void detachListeners() {
            try {
                ViewTreeObserver vto = observer != null && observer.isAlive()
                        ? observer : decor.getViewTreeObserver();
                if (vto != null && vto.isAlive()) {
                    vto.removeOnScrollChangedListener(this);
                    vto.removeOnGlobalLayoutListener(this);
                }
            } catch (Throwable ignored) {
            }
            observer = null;
        }

        void start() {
            if (running) return;
            running = true;
            dirty = true;
            postTick(DEBOUNCE_MS);
        }

        void stop() {
            running = false;
            MAIN.removeCallbacks(tick);
            tickPosted = false;
        }

        private void postTick(long delay) {
            if (tickPosted) return;
            tickPosted = true;
            MAIN.postDelayed(tick, delay);
        }

        private void markDirty() {
            if (!running) return;
            dirty = true;
            MAIN.removeCallbacks(tick);
            tickPosted = false;
            postTick(DEBOUNCE_MS);
        }

        void register(View view) {
            if (view == null) return;
            glassViews.put(view, Boolean.TRUE);
            if (!running) start();
            else markDirty();
        }

        void unregister(View view) {
            if (view == null) return;
            glassViews.remove(view);
        }

        private boolean hasVisibleGlass() {
            if (glassViews.isEmpty()) return false;
            for (View view : glassViews.keySet()) {
                if (view != null && view.isAttachedToWindow() && view.isShown()) return true;
            }
            return false;
        }

        @Override
        public void onScrollChanged() {
            markDirty();
        }

        @Override
        public void onGlobalLayout() {
            markDirty();
        }

        @Override
        public void onViewAttachedToWindow(View v) {
            attached = true;
            if (running) markDirty();
        }

        @Override
        public void onViewDetachedFromWindow(View v) {
            attached = false;
            stop();
            detachListeners();
            decor.removeOnAttachStateChangeListener(this);
            CONTROLLERS.remove(decor);
        }
    }

    private static void boxBlur(Bitmap bitmap, int radius, int passes) {
        int w = bitmap.getWidth();
        int h = bitmap.getHeight();
        int[] pixels = new int[w * h];
        int[] temp = new int[w * h];
        bitmap.getPixels(pixels, 0, w, 0, 0, w, h);
        for (int pass = 0; pass < passes; pass++) {
            blurHorizontal(pixels, temp, w, h, radius);
            blurVertical(temp, pixels, w, h, radius);
        }
        bitmap.setPixels(pixels, 0, w, 0, 0, w, h);
    }

    private static void blurHorizontal(int[] src, int[] dst, int w, int h, int radius) {
        int div = radius * 2 + 1;
        for (int y = 0; y < h; y++) {
            int row = y * w;
            int a = 0, r = 0, g = 0, b = 0;
            for (int i = -radius; i <= radius; i++) {
                int c = src[row + clamp(i, 0, w - 1)];
                a += (c >>> 24) & 0xFF;
                r += (c >> 16) & 0xFF;
                g += (c >> 8) & 0xFF;
                b += c & 0xFF;
            }
            for (int x = 0; x < w; x++) {
                dst[row + x] = ((a / div) << 24) | ((r / div) << 16)
                        | ((g / div) << 8) | (b / div);
                int out = src[row + clamp(x - radius, 0, w - 1)];
                int in = src[row + clamp(x + radius + 1, 0, w - 1)];
                a += ((in >>> 24) & 0xFF) - ((out >>> 24) & 0xFF);
                r += ((in >> 16) & 0xFF) - ((out >> 16) & 0xFF);
                g += ((in >> 8) & 0xFF) - ((out >> 8) & 0xFF);
                b += (in & 0xFF) - (out & 0xFF);
            }
        }
    }

    private static void blurVertical(int[] src, int[] dst, int w, int h, int radius) {
        int div = radius * 2 + 1;
        for (int x = 0; x < w; x++) {
            int a = 0, r = 0, g = 0, b = 0;
            for (int i = -radius; i <= radius; i++) {
                int c = src[clamp(i, 0, h - 1) * w + x];
                a += (c >>> 24) & 0xFF;
                r += (c >> 16) & 0xFF;
                g += (c >> 8) & 0xFF;
                b += c & 0xFF;
            }
            for (int y = 0; y < h; y++) {
                dst[y * w + x] = ((a / div) << 24) | ((r / div) << 16)
                        | ((g / div) << 8) | (b / div);
                int out = src[clamp(y - radius, 0, h - 1) * w + x];
                int in = src[clamp(y + radius + 1, 0, h - 1) * w + x];
                a += ((in >>> 24) & 0xFF) - ((out >>> 24) & 0xFF);
                r += ((in >> 16) & 0xFF) - ((out >> 16) & 0xFF);
                g += ((in >> 8) & 0xFF) - ((out >> 8) & 0xFF);
                b += (in & 0xFF) - (out & 0xFF);
            }
        }
    }

    private static int clamp(int value, int min, int max) {
        return value < min ? min : (value > max ? max : value);
    }
}
