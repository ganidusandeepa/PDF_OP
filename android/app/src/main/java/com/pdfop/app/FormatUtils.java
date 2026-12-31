package com.pdfop.app;

import android.content.Context;

import java.text.DateFormat;
import java.util.Date;
import java.util.Locale;

/** Small formatting helpers shared by the native screens. */
public final class FormatUtils {
    private FormatUtils() {
    }

    public static int dp(Context context, float value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    public static String formatSize(long bytes) {
        if (bytes < 1024) return bytes + " B";
        double kb = bytes / 1024.0;
        if (kb < 1024) return String.format(Locale.US, "%.0f KB", kb);
        double mb = kb / 1024.0;
        if (mb < 1024) return String.format(Locale.US, "%.1f MB", mb);
        return String.format(Locale.US, "%.2f GB", mb / 1024.0);
    }

    public static String formatDate(long millis) {
        if (millis <= 0) return "";
        return DateFormat.getDateInstance(DateFormat.MEDIUM).format(new Date(millis));
    }

    public static String pageLabel(Context context, int pages) {
        if (pages == 1) return context.getString(R.string.page_count_one);
        return context.getString(R.string.pages_count, Math.max(0, pages));
    }

    public static String documentMeta(Context context, Document d) {
        return pageLabel(context, d.pageCount) + " · " + formatSize(d.size) + " · " + formatDate(d.modifiedAt);
    }

    /** Compact meta for narrow grid cards: pages and size only (the date does not fit). */
    public static String documentMetaShort(Context context, Document d) {
        return pageLabel(context, d.pageCount) + " · " + formatSize(d.size);
    }
}
