package com.pdfstudio.app;

import android.app.Application;
import android.content.Context;
import android.content.SharedPreferences;

import androidx.appcompat.app.AppCompatDelegate;

import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;

public class PdfStudioApplication extends Application {
    public static final String PREFS = "pdfstudio_prefs";
    public static final String KEY_THEME_MODE = "theme_mode";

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
        int mode = prefs().getInt(KEY_THEME_MODE, 0);
        int nightMode;
        if (mode == 1) {
            nightMode = AppCompatDelegate.MODE_NIGHT_NO;
        } else if (mode == 2) {
            nightMode = AppCompatDelegate.MODE_NIGHT_YES;
        } else {
            nightMode = AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM;
        }
        AppCompatDelegate.setDefaultNightMode(nightMode);
    }

    public void setThemeMode(int mode) {
        prefs().edit().putInt(KEY_THEME_MODE, mode).apply();
        applyTheme();
    }
}
