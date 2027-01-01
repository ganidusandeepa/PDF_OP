package com.pdfop.app;

import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.os.ParcelFileDescriptor;
import android.widget.ImageView;

import com.bumptech.glide.Glide;
import com.bumptech.glide.load.engine.DiskCacheStrategy;
import com.bumptech.glide.load.resource.bitmap.DownsampleStrategy;
import com.bumptech.glide.request.RequestOptions;

import java.io.File;

/**
 * Renders PDF page thumbnails. Glide handles request deduplication, view
 * recycling cancellation, lifecycle pausing and memory caching; this class
 * provides the PdfRenderer-backed model loader plumbing and render helper.
 */
public final class ThumbnailLoader {
    private static final int THUMB_WIDTH = 360;
    private static final RequestOptions OPTIONS = new RequestOptions()
            .diskCacheStrategy(DiskCacheStrategy.NONE)
            .dontTransform()
            .dontAnimate()
            .downsample(DownsampleStrategy.NONE)
            .placeholder(android.R.color.white)
            .error(android.R.color.white);

    private ThumbnailLoader() {
    }

    public static void load(File file, String key, ImageView target) {
        loadPage(file, 0, key, target);
    }

    public static void loadPage(File file, int pageIndex, String key, ImageView target) {
        if (target == null) return;
        target.setBackgroundColor(Color.WHITE);
        if (file == null || !file.isFile()) {
            try {
                Glide.with(target).clear(target);
            } catch (Throwable ignored) {
            }
            target.setImageDrawable(null);
            return;
        }
        try {
            Glide.with(target)
                    .asBitmap()
                    .load(new PdfPageModel(file, pageIndex, THUMB_WIDTH, key))
                    .apply(OPTIONS)
                    .into(target);
        } catch (Throwable ignored) {
            target.setImageDrawable(null);
        }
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
