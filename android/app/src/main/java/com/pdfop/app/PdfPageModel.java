package com.pdfop.app;

import java.io.File;

/** Glide model describing one rendered PDF page thumbnail. */
final class PdfPageModel {
    final File file;
    final int pageIndex;
    final int width;
    final String key;

    PdfPageModel(File file, int pageIndex, int width, String cacheKey) {
        this.file = file;
        this.pageIndex = pageIndex;
        this.width = width;
        String path = file == null ? "" : file.getAbsolutePath();
        long length = file == null ? 0L : file.length();
        long modified = file == null ? 0L : file.lastModified();
        String stableKey = cacheKey == null ? "" : cacheKey;
        this.key = stableKey + "|" + path + "|" + length + "|" + modified
                + "|" + pageIndex + "|" + width;
    }

    @Override
    public boolean equals(Object o) {
        if (this == o) return true;
        if (!(o instanceof PdfPageModel)) return false;
        return key.equals(((PdfPageModel) o).key);
    }

    @Override
    public int hashCode() {
        return key.hashCode();
    }
}
