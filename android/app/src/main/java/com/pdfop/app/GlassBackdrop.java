package com.pdfop.app;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.view.View;

/**
 * Captures the current activity into a small, heavily blurred bitmap that the
 * glass dialogs show behind their frosted cards (works on every API level, no
 * RenderEffect required).
 */
public final class GlassBackdrop {
    private static final int TARGET_MAX_PX = 180;
    private static final int BLUR_RADIUS = 2;
    private static final int BLUR_PASSES = 3;

    private GlassBackdrop() {}

    public static Bitmap captureBlurred(Activity activity) {
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return null;
        try {
            View root = activity.getWindow().getDecorView();
            int w = root.getWidth();
            int h = root.getHeight();
            if (w <= 0 || h <= 0) return null;

            float scale = Math.min(1f, TARGET_MAX_PX / (float) Math.max(w, h));
            int sw = Math.max(1, Math.round(w * scale));
            int sh = Math.max(1, Math.round(h * scale));
            Bitmap small = Bitmap.createBitmap(sw, sh, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(small);
            canvas.scale(sw / (float) w, sh / (float) h);
            root.draw(canvas);
            boxBlur(small, BLUR_RADIUS, BLUR_PASSES);
            return small;
        } catch (Throwable ignored) {
            return null;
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
