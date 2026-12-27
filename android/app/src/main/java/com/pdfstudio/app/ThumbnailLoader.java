package com.pdfstudio.app;

import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.util.LruCache;
import android.widget.ImageView;

import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Renders and caches page thumbnails for the library and page panels. */
public final class ThumbnailLoader {
    private static final LruCache<String, Bitmap> CACHE = new LruCache<String, Bitmap>(32 * 1024 * 1024) {
        @Override
        protected int sizeOf(String key, Bitmap value) {
            return value.getByteCount();
        }
    };
    private static final ExecutorService EXECUTOR = Executors.newFixedThreadPool(2);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private ThumbnailLoader() {
    }

    public static void load(File file, String key, ImageView target) {
        loadPage(file, 0, key, target);
    }

    public static void loadPage(File file, int pageIndex, String key, ImageView target) {
        target.setTag(key);
        Bitmap cached = CACHE.get(key);
        if (cached != null && !cached.isRecycled()) {
            target.setImageBitmap(cached);
            return;
        }
        target.setImageDrawable(null);
        target.setBackgroundColor(Color.WHITE);
        EXECUTOR.execute(() -> {
            Bitmap bmp = renderPage(file, pageIndex, 360);
            if (bmp != null) CACHE.put(key, bmp);
            MAIN.post(() -> {
                if (bmp == null) return;
                Object tag = target.getTag();
                if (key.equals(tag)) {
                    target.setImageBitmap(bmp);
                }
            });
        });
    }

    public static Bitmap render(File file, int targetWidth) {
        return renderPage(file, 0, targetWidth);
    }

    public static Bitmap renderPage(File file, int pageIndex, int targetWidth) {
        ParcelFileDescriptor pfd = null;
        PdfRenderer renderer = null;
        try {
            pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
            renderer = new PdfRenderer(pfd);
            if (pageIndex < 0 || pageIndex >= renderer.getPageCount()) return null;
            PdfRenderer.Page page = renderer.openPage(pageIndex);
            try {
                int width = Math.max(64, targetWidth);
                int height = Math.max(64, Math.round(width * (float) page.getHeight() / Math.max(1, page.getWidth())));
                Bitmap bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
                bmp.eraseColor(Color.WHITE);
                page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                return bmp;
            } finally {
                page.close();
            }
        } catch (Throwable t) {
            return null;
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
    }
}
