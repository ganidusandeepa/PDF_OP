package com.pdfop.app;

import android.app.Application;
import android.content.Context;
import android.content.SharedPreferences;

import androidx.appcompat.app.AppCompatDelegate;

import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;

public class PdfStudioApplication extends Application {
    public static final String PREFS = "pdfstudio_prefs";
    public static final String KEY_THEME_MODE = "theme_mode";
    public static final String KEY_THEME = "theme_key";

    private static PdfStudioApplication instance;
    private LibraryRepository repository;
    private PdfEngine engine;

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        if (!Python.isStarted()) {
            Python.start(new AndroidPlatform(this));
        }
        applyTheme();
        repository = new LibraryRepository(this);
        engine = new PdfEngine();
    }

    public static PdfStudioApplication get(Context context) {
        if (context.getApplicationContext() instanceof PdfStudioApplication) {
            return (PdfStudioApplication) context.getApplicationContext();
        }
        return instance;
    }

    public LibraryRepository getRepository() {
        return repository;
    }

    public PdfEngine getEngine() {
        return engine;
    }

    public SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    public void applyTheme() {
        Themes.applyNightMode(Themes.currentKey(this));
    }

    public void setThemeMode(int mode) {
        String key = mode == 1 ? "light" : mode == 2 ? "dark" : "system";
        prefs().edit()
                .putInt(KEY_THEME_MODE, mode)
                .putString(KEY_THEME, key)
                .apply();
        applyTheme();
    }

    public void setThemeKey(String key) {
        String resolved = Themes.find(key).key;
        prefs().edit().putString(KEY_THEME, resolved).apply();
        Themes.applyNightMode(resolved);
    }
}
