package com.pdfop.app;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.drawable.ColorDrawable;
import android.util.TypedValue;

import androidx.appcompat.app.AppCompatDelegate;
import androidx.core.view.WindowCompat;

import java.util.ArrayList;
import java.util.List;

/** Available appearance themes and helpers to apply them. */
public final class Themes {
    private Themes() {
    }

    public static final class Option {
        public final String key;
        public final int labelRes;
        public final boolean dark;
        public final int styleRes;
        public final int swatch;

        Option(String key, int labelRes, boolean dark, int styleRes, int swatch) {
            this.key = key;
            this.labelRes = labelRes;
            this.dark = dark;
            this.styleRes = styleRes;
            this.swatch = swatch;
        }
    }

    private static List<Option> options;

    public static synchronized List<Option> all() {
        if (options != null) return options;
        List<Option> list = new ArrayList<>();
        list.add(new Option("system", R.string.theme_system, false, 0, 0xFF64748B));
        list.add(new Option("light", R.string.theme_light, false, 0, 0xFFF6F8FC));
        list.add(new Option("dark", R.string.theme_dark, true, 0, 0xFF0F141B));
        list.add(new Option("sepia", R.string.theme_sepia, false, R.style.ThemeOverlay_PDFStudio_Sepia, 0xFFEFE4CF));
        list.add(new Option("sakura", R.string.theme_sakura, false, R.style.ThemeOverlay_PDFStudio_Sakura, 0xFFFFF1F5));
        list.add(new Option("mint", R.string.theme_mint, false, R.style.ThemeOverlay_PDFStudio_Mint, 0xFFEEFAF4));
        list.add(new Option("lavender", R.string.theme_lavender, false, R.style.ThemeOverlay_PDFStudio_Lavender, 0xFFF5F1FF));
        list.add(new Option("arctic", R.string.theme_arctic, false, R.style.ThemeOverlay_PDFStudio_Arctic, 0xFFEEF7FC));
        list.add(new Option("sunset", R.string.theme_sunset, false, R.style.ThemeOverlay_PDFStudio_Sunset, 0xFFFFF3EA));
        list.add(new Option("midnight", R.string.theme_midnight, true, R.style.ThemeOverlay_PDFStudio_Midnight, 0xFF05070C));
        list.add(new Option("ocean", R.string.theme_ocean, true, R.style.ThemeOverlay_PDFStudio_Ocean, 0xFF0A1620));
        list.add(new Option("nord", R.string.theme_nord, true, R.style.ThemeOverlay_PDFStudio_Nord, 0xFF242933));
        list.add(new Option("forest", R.string.theme_forest, true, R.style.ThemeOverlay_PDFStudio_Forest, 0xFF07130D));
        list.add(new Option("ember", R.string.theme_ember, true, R.style.ThemeOverlay_PDFStudio_Ember, 0xFF180D08));
        list.add(new Option("royal", R.string.theme_royal, true, R.style.ThemeOverlay_PDFStudio_Royal, 0xFF0A0A1F));
        list.add(new Option("anime", R.string.theme_anime, true, R.style.ThemeOverlay_PDFStudio_Anime, 0xFF140B24));
        list.add(new Option("cyber", R.string.theme_cyber, true, R.style.ThemeOverlay_PDFStudio_Cyber, 0xFF060B14));
        list.add(new Option("espresso", R.string.theme_espresso, true, R.style.ThemeOverlay_PDFStudio_Espresso, 0xFF140F0C));
        options = list;
        return options;
    }

    public static Option find(String key) {
        if (key != null) {
            for (Option o : all()) {
                if (o.key.equals(key)) return o;
            }
        }
        return all().get(0);
    }

    public static String currentKey(Context context) {
        SharedPreferences prefs = context.getApplicationContext()
                .getSharedPreferences(PdfStudioApplication.PREFS, Context.MODE_PRIVATE);
        String key = prefs.getString(PdfStudioApplication.KEY_THEME, null);
        if (key == null) {
            int legacy = prefs.getInt(PdfStudioApplication.KEY_THEME_MODE, 0);
            key = legacy == 1 ? "light" : legacy == 2 ? "dark" : "system";
        }
        return find(key).key;
    }

    public static void applyNightMode(String key) {
        Option option = find(key);
        int nightMode;
        if ("system".equals(option.key)) {
            nightMode = AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM;
        } else if (option.dark) {
            nightMode = AppCompatDelegate.MODE_NIGHT_YES;
        } else {
            nightMode = AppCompatDelegate.MODE_NIGHT_NO;
        }
        AppCompatDelegate.setDefaultNightMode(nightMode);
    }

    public static boolean isDark(Context context) {
        Option option = find(currentKey(context));
        if ("system".equals(option.key)) {
            int mode = context.getResources().getConfiguration().uiMode
                    & Configuration.UI_MODE_NIGHT_MASK;
            return mode == Configuration.UI_MODE_NIGHT_YES;
        }
        return option.dark;
    }

    /** Apply the selected theme overlay before calling super.onCreate(). */
    public static void applyOverlay(Activity activity) {
        Option option = find(currentKey(activity));
        if (option.styleRes != 0) {
            activity.getTheme().applyStyle(option.styleRes, true);
        }
    }

    /** Apply window background and system bar icon colors after setContentView(). */
    public static void applyWindow(Activity activity) {
        boolean dark = isDark(activity);
        int backgroundAttr = activity instanceof ViewerActivity
                ? R.attr.pdfViewerBg : R.attr.pdfSurface;
        activity.getWindow().setBackgroundDrawable(new ColorDrawable(
                color(activity, backgroundAttr)));
        WindowCompat.getInsetsController(activity.getWindow(), activity.getWindow().getDecorView())
                .setAppearanceLightStatusBars(!dark);
        WindowCompat.getInsetsController(activity.getWindow(), activity.getWindow().getDecorView())
                .setAppearanceLightNavigationBars(!dark);
    }

    public static int color(Context context, int attr) {
        TypedValue value = new TypedValue();
        if (context.getTheme().resolveAttribute(attr, value, true)) {
            if (value.resourceId != 0) return context.getColor(value.resourceId);
            return value.data;
        }
        return 0xFF000000;
    }
}
