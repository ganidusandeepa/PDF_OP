package com.pdfop.app;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.res.AssetManager;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** Extracts the bundled web editor assets into app-private storage. */
public final class AssetSync {
    private AssetSync() {
    }

    public static File syncWebAssets(Context context) throws IOException {
        File destination = new File(context.getFilesDir(), "web");
        String version = "unknown";
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            long code = android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P
                    ? info.getLongVersionCode() : info.versionCode;
            version = code + ":" + (info.versionName == null ? "" : info.versionName)
                    + ":" + info.lastUpdateTime;
        } catch (Exception ignored) {
        }
        File stampFile = new File(destination, "web.stamp");
        if (new File(destination, "index.html").isFile() && stampFile.isFile()) {
            try {
                String existing = new String(Files.readAllBytes(stampFile.toPath()), StandardCharsets.UTF_8).trim();
                if (version.equals(existing)) return destination;
            } catch (IOException ignored) {
            }
        }
        deleteRecursive(destination);
        if (!destination.mkdirs() && !destination.isDirectory()) {
            throw new IOException("Could not create web asset directory");
        }
        copyAssetDir(context.getAssets(), "web", destination);
        try (FileOutputStream out = new FileOutputStream(stampFile)) {
            out.write(version.getBytes(StandardCharsets.UTF_8));
        }
        return destination;
    }

    public static void deleteRecursive(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) deleteRecursive(child);
        }
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }

    private static void copyAssetDir(AssetManager assets, String path, File destination) throws IOException {
        String[] entries = assets.list(path);
        if (entries == null) return;
        for (String entry : entries) {
            String childPath = path + "/" + entry;
            String[] childEntries = assets.list(childPath);
            if (childEntries != null && childEntries.length > 0) {
                File childDir = new File(destination, entry);
                if (!childDir.mkdirs() && !childDir.isDirectory()) {
                    throw new IOException("Could not create asset directory: " + entry);
                }
                copyAssetDir(assets, childPath, childDir);
            } else {
                File target = new File(destination, entry);
                File parent = target.getParentFile();
                if (parent != null && !parent.exists()) parent.mkdirs();
                try (InputStream in = assets.open(childPath);
                     OutputStream out = new FileOutputStream(target)) {
                    byte[] buffer = new byte[8192];
                    int read;
                    while ((read = in.read(buffer)) > 0) {
                        out.write(buffer, 0, read);
                    }
                }
            }
        }
    }
}
