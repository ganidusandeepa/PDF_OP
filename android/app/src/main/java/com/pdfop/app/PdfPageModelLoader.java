package com.pdfop.app;

import android.graphics.Bitmap;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.bumptech.glide.Priority;
import com.bumptech.glide.load.DataSource;
import com.bumptech.glide.load.Options;
import com.bumptech.glide.load.data.DataFetcher;
import com.bumptech.glide.load.model.ModelLoader;
import com.bumptech.glide.load.model.ModelLoaderFactory;
import com.bumptech.glide.load.model.MultiModelLoaderFactory;
import com.bumptech.glide.signature.ObjectKey;

import java.io.IOException;
import java.util.concurrent.CancellationException;

/** Glide ModelLoader that renders a PDF page with Android's PdfRenderer. */
final class PdfPageModelLoader implements ModelLoader<PdfPageModel, Bitmap> {
    @Nullable
    @Override
    public LoadData<Bitmap> buildLoadData(@NonNull PdfPageModel model, int width,
                                          int height, @NonNull Options options) {
        if (model.file == null || !model.file.isFile()) return null;
        return new LoadData<>(new ObjectKey(model.key), new PdfPageDataFetcher(model));
    }

    @Override
    public boolean handles(@NonNull PdfPageModel model) {
        return true;
    }

    static final class Factory implements ModelLoaderFactory<PdfPageModel, Bitmap> {
        @NonNull
        @Override
        public ModelLoader<PdfPageModel, Bitmap> build(@NonNull MultiModelLoaderFactory multiFactory) {
            return new PdfPageModelLoader();
        }

        @Override
        public void teardown() {
        }
    }

    private static final class PdfPageDataFetcher implements DataFetcher<Bitmap> {
        private final PdfPageModel model;
        private volatile boolean cancelled;

        PdfPageDataFetcher(PdfPageModel model) {
            this.model = model;
        }

        @Override
        public void loadData(@NonNull Priority priority, @NonNull DataCallback<? super Bitmap> callback) {
            if (cancelled) {
                callback.onLoadFailed(new CancellationException("Cancelled"));
                return;
            }
            Bitmap bitmap = ThumbnailLoader.renderPage(model.file, model.pageIndex, model.width);
            if (cancelled) {
                if (bitmap != null && !bitmap.isRecycled()) bitmap.recycle();
                callback.onLoadFailed(new CancellationException("Cancelled"));
                return;
            }
            if (bitmap == null) {
                callback.onLoadFailed(new IOException("Could not render PDF page"));
            } else {
                callback.onDataReady(bitmap);
            }
        }

        @Override
        public void cleanup() {
        }

        @Override
        public void cancel() {
            cancelled = true;
        }

        @NonNull
        @Override
        public Class<Bitmap> getDataClass() {
            return Bitmap.class;
        }

        @NonNull
        @Override
        public DataSource getDataSource() {
            return DataSource.LOCAL;
        }
    }
}
