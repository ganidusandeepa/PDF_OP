package com.pdfop.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Matrix;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.pdf.PdfDocument;
import android.graphics.pdf.PdfRenderer;
import androidx.exifinterface.media.ExifInterface;
import android.net.Uri;
import android.os.ParcelFileDescriptor;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.List;

/** Creates simple PDFs with Android's platform PdfDocument API. */
public final class PdfCreator {
    public static final int PAGE_WIDTH = 595;
    public static final int PAGE_HEIGHT = 842;

    private PdfCreator() {
    }

    public static void createBlank(File out) throws IOException {
        PdfDocument doc = new PdfDocument();
        try {
            PdfDocument.PageInfo info = new PdfDocument.PageInfo.Builder(PAGE_WIDTH, PAGE_HEIGHT, 1).create();
            PdfDocument.Page page = doc.startPage(info);
            page.getCanvas().drawColor(Color.WHITE);
            doc.finishPage(page);
            write(doc, out);
        } finally {
            doc.close();
        }
    }

    public static void createFromText(File out, String title, String text) throws IOException {
        PdfDocument doc = new PdfDocument();
        try {
            int pageNumber = 1;
            PdfDocument.PageInfo info = new PdfDocument.PageInfo.Builder(PAGE_WIDTH, PAGE_HEIGHT, pageNumber).create();
            PdfDocument.Page page = doc.startPage(info);
            Canvas canvas = page.getCanvas();
            canvas.drawColor(Color.WHITE);

            float margin = 56f;
            float maxWidth = PAGE_WIDTH - margin * 2;
            float y = margin;

            Paint titlePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            titlePaint.setColor(Color.rgb(15, 23, 42));
            titlePaint.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD));
            titlePaint.setTextSize(20f);

            Paint bodyPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
            bodyPaint.setColor(Color.rgb(30, 41, 59));
            bodyPaint.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL));
            bodyPaint.setTextSize(12f);

            String safeTitle = title == null ? "" : title.trim();
            if (!safeTitle.isEmpty()) {
                y += 22f;
                canvas.drawText(safeTitle, margin, y, titlePaint);
                y += 14f;
                Paint linePaint = new Paint();
                linePaint.setColor(Color.rgb(203, 213, 225));
                linePaint.setStrokeWidth(1f);
                canvas.drawLine(margin, y, PAGE_WIDTH - margin, y, linePaint);
                y += 22f;
            } else {
                y += 6f;
            }

            float lineHeight = 17f;
            float bottomLimit = PAGE_HEIGHT - margin;
            String body = text == null ? "" : text.replace("\r\n", "\n").replace('\r', '\n');
            String[] paragraphs = body.split("\n", -1);
            for (String paragraph : paragraphs) {
                if (paragraph.isEmpty()) {
                    if (y + lineHeight > bottomLimit) {
                        doc.finishPage(page);
                        pageNumber++;
                        info = new PdfDocument.PageInfo.Builder(PAGE_WIDTH, PAGE_HEIGHT, pageNumber).create();
                        page = doc.startPage(info);
                        canvas = page.getCanvas();
                        canvas.drawColor(Color.WHITE);
                        y = margin;
                    }
                    y += lineHeight;
                    continue;
                }
                String remaining = paragraph;
                while (!remaining.isEmpty()) {
                    if (y + lineHeight > bottomLimit) {
                        doc.finishPage(page);
                        pageNumber++;
                        info = new PdfDocument.PageInfo.Builder(PAGE_WIDTH, PAGE_HEIGHT, pageNumber).create();
                        page = doc.startPage(info);
                        canvas = page.getCanvas();
                        canvas.drawColor(Color.WHITE);
                        y = margin;
                    }
                    int count = bodyPaint.breakText(remaining, true, maxWidth, null);
                    if (count <= 0) count = 1;
                    String line = remaining.substring(0, count);
                    remaining = remaining.substring(count);
                    canvas.drawText(line, margin, y, bodyPaint);
                    y += lineHeight;
                }
            }
            doc.finishPage(page);
            write(doc, out);
        } finally {
            doc.close();
        }
    }

    public static void createFromImageFiles(File out, List<File> files) throws IOException {
        PdfDocument doc = new PdfDocument();
        boolean ok = false;
        try {
            int pageNumber = 1;
            for (File file : files) {
                Bitmap bmp = null;
                try {
                    bmp = decodeFile(file, 2400);
                    if (bmp == null) continue;
                    addImagePage(doc, bmp, pageNumber++);
                } finally {
                    if (bmp != null && !bmp.isRecycled()) bmp.recycle();
                }
            }
            if (pageNumber == 1) throw new IOException("No readable images");
            write(doc, out);
            ok = true;
        } finally {
            doc.close();
            if (!ok) {
                //noinspection ResultOfMethodCallIgnored
                out.delete();
            }
        }
    }

    public static void createFromUris(Context context, File out, List<Uri> uris) throws IOException {
        PdfDocument doc = new PdfDocument();
        boolean ok = false;
        try {
            int pageNumber = 1;
            for (Uri uri : uris) {
                Bitmap bmp = null;
                try {
                    bmp = decodeUri(context, uri, 2400);
                    if (bmp == null) continue;
                    addImagePage(doc, bmp, pageNumber++);
                } finally {
                    if (bmp != null && !bmp.isRecycled()) bmp.recycle();
                }
            }
            if (pageNumber == 1) throw new IOException("No readable images");
            write(doc, out);
            ok = true;
        } finally {
            doc.close();
            if (!ok) {
                //noinspection ResultOfMethodCallIgnored
                out.delete();
            }
        }
    }

    private static void addImagePage(PdfDocument doc, Bitmap bmp, int pageNumber) {
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setFilterBitmap(true);
        PdfDocument.PageInfo info = new PdfDocument.PageInfo.Builder(PAGE_WIDTH, PAGE_HEIGHT, pageNumber).create();
        PdfDocument.Page page = doc.startPage(info);
        Canvas canvas = page.getCanvas();
        canvas.drawColor(Color.WHITE);
        float margin = 10f;
        float availW = PAGE_WIDTH - margin * 2;
        float availH = PAGE_HEIGHT - margin * 2;
        float scale = Math.min(availW / bmp.getWidth(), availH / bmp.getHeight());
        float drawW = bmp.getWidth() * scale;
        float drawH = bmp.getHeight() * scale;
        float left = (PAGE_WIDTH - drawW) / 2f;
        float top = (PAGE_HEIGHT - drawH) / 2f;
        canvas.drawBitmap(bmp, null, new RectF(left, top, left + drawW, top + drawH), paint);
        doc.finishPage(page);
    }

    private static int sampleSize(int width, int height, int maxDim) {
        int sample = 1;
        int largest = Math.max(width, height);
        while (largest / sample > maxDim) sample *= 2;
        return sample;
    }

    private static Bitmap decodeFile(File file, int maxDim) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(file.getAbsolutePath(), bounds);
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;
        int sample = sampleSize(bounds.outWidth, bounds.outHeight, maxDim);
        for (int attempt = 0; attempt < 2; attempt++) {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
            try {
                Bitmap bmp = BitmapFactory.decodeFile(file.getAbsolutePath(), opts);
                if (bmp == null) return null;
                return applyExif(new ExifInterface(file.getAbsolutePath()), bmp);
            } catch (OutOfMemoryError e) {
                sample *= 2;
            } catch (IOException e) {
                return null;
            }
        }
        return null;
    }

    private static Bitmap decodeUri(Context context, Uri uri, int maxDim) {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        try (InputStream in = context.getContentResolver().openInputStream(uri)) {
            if (in == null) return null;
            BitmapFactory.decodeStream(in, null, bounds);
        } catch (IOException | OutOfMemoryError e) {
            return null;
        }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null;
        int sample = sampleSize(bounds.outWidth, bounds.outHeight, maxDim);
        for (int attempt = 0; attempt < 2; attempt++) {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
            try (InputStream in = context.getContentResolver().openInputStream(uri)) {
                if (in == null) return null;
                Bitmap bmp = BitmapFactory.decodeStream(in, null, opts);
                if (bmp == null) return null;
                try (InputStream exifIn = context.getContentResolver().openInputStream(uri)) {
                    return applyExif(exifIn == null ? null : new ExifInterface(exifIn), bmp);
                } catch (IOException e) {
                    return bmp;
                }
            } catch (OutOfMemoryError e) {
                sample *= 2;
            } catch (IOException e) {
                return null;
            }
        }
        return null;
    }

    private static Bitmap applyExif(ExifInterface exif, Bitmap bmp) {
        if (exif == null) return bmp;
        try {
            int orientation = exif.getAttributeInt(
                    ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
            Matrix matrix = new Matrix();
            switch (orientation) {
                case ExifInterface.ORIENTATION_ROTATE_90:
                    matrix.postRotate(90);
                    break;
                case ExifInterface.ORIENTATION_ROTATE_180:
                    matrix.postRotate(180);
                    break;
                case ExifInterface.ORIENTATION_ROTATE_270:
                    matrix.postRotate(270);
                    break;
                case ExifInterface.ORIENTATION_FLIP_HORIZONTAL:
                    matrix.postScale(-1f, 1f);
                    break;
                case ExifInterface.ORIENTATION_FLIP_VERTICAL:
                    matrix.postScale(1f, -1f);
                    break;
                case ExifInterface.ORIENTATION_TRANSPOSE:
                    matrix.postRotate(90);
                    matrix.postScale(-1f, 1f);
                    break;
                case ExifInterface.ORIENTATION_TRANSVERSE:
                    matrix.postRotate(270);
                    matrix.postScale(-1f, 1f);
                    break;
                default:
                    return bmp;
            }
            Bitmap rotated = Bitmap.createBitmap(bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), matrix, true);
            if (rotated != bmp) bmp.recycle();
            return rotated;
        } catch (Throwable ignored) {
            return bmp;
        }
    }

    private static void write(PdfDocument doc, File out) throws IOException {
        File parent = out.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();
        try (FileOutputStream stream = new FileOutputStream(out)) {
            doc.writeTo(stream);
        }
    }

    public static int countPages(File file) {
        ParcelFileDescriptor pfd = null;
        PdfRenderer renderer = null;
        try {
            pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
            renderer = new PdfRenderer(pfd);
            return renderer.getPageCount();
        } catch (Exception e) {
            return 0;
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
