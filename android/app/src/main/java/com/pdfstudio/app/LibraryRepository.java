package com.pdfstudio.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.database.Cursor;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Stores the user's PDF library in app-private storage with JSON metadata. */
public class LibraryRepository {
    private static final String PREFS = "pdfstudio_library";
    private static final String KEY_DOCS = "documents";

    private final Context context;
    private final File libraryDir;
    private final SharedPreferences prefs;
    private final List<Document> docs = new ArrayList<>();

    public LibraryRepository(Context context) {
        this.context = context.getApplicationContext();
        this.libraryDir = new File(this.context.getFilesDir(), "library");
        if (!libraryDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            libraryDir.mkdirs();
        }
        this.prefs = this.context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        load();
    }

    private synchronized void load() {
        docs.clear();
        String raw = prefs.getString(KEY_DOCS, "[]");
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                Document d = Document.fromJson(o);
                if (d.id.isEmpty() || d.fileName.isEmpty()) continue;
                if (!new File(libraryDir, d.fileName).isFile()) continue;
                docs.add(d);
            }
        } catch (Exception ignored) {
        }
    }

    private void persist() {
        JSONArray arr = new JSONArray();
        for (Document d : docs) {
            try {
                arr.put(d.toJson());
            } catch (Exception ignored) {
            }
        }
        prefs.edit().putString(KEY_DOCS, arr.toString()).apply();
    }

    public synchronized List<Document> list() {
        return new ArrayList<>(docs);
    }

    public synchronized Document get(String id) {
        if (id == null) return null;
        for (Document d : docs) {
            if (id.equals(d.id)) return d;
        }
        return null;
    }

    public synchronized File getFile(String id) {
        Document d = get(id);
        if (d == null) return null;
        return new File(libraryDir, d.fileName);
    }

    public synchronized long totalSize() {
        long total = 0;
        for (Document d : docs) total += d.size;
        return total;
    }

    public synchronized Document importFromUri(Uri uri) throws IOException {
        String title = "Document";
        try (Cursor cursor = context.getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = cursor.getString(idx);
                    if (name != null && !name.trim().isEmpty()) title = name;
                }
            }
        } catch (Exception ignored) {
        }
        InputStream in = context.getContentResolver().openInputStream(uri);
        if (in == null) throw new IOException("Could not open file");
        File tmp = File.createTempFile("import", ".pdf", context.getCacheDir());
        try {
            try (InputStream input = in; OutputStream out = new FileOutputStream(tmp)) {
                FileSaver.copy(input, out);
            }
            return addFromTemp(tmp, stripPdfExtension(title), "pdf");
        } finally {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    public synchronized Document importFromPath(File source, String title) throws IOException {
        File tmp = File.createTempFile("import", ".pdf", context.getCacheDir());
        try {
            FileSaver.copyFile(source, tmp);
            return addFromTemp(tmp, stripPdfExtension(title == null ? source.getName() : title), "pdf");
        } finally {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    public synchronized Document createBlank() throws IOException {
        File tmp = File.createTempFile("blank", ".pdf", context.getCacheDir());
        try {
            PdfCreator.createBlank(tmp);
            return addFromTemp(tmp, "Untitled", "note");
        } finally {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    public synchronized Document createFromText(String title, String text) throws IOException {
        File tmp = File.createTempFile("text", ".pdf", context.getCacheDir());
        try {
            String safeTitle = (title == null || title.trim().isEmpty()) ? "Untitled" : title.trim();
            PdfCreator.createFromText(tmp, safeTitle, text);
            return addFromTemp(tmp, safeTitle, "note");
        } finally {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    public synchronized Document createFromImages(List<Uri> uris) throws IOException {
        File tmp = File.createTempFile("images", ".pdf", context.getCacheDir());
        try {
            PdfCreator.createFromUris(context, tmp, uris);
            return addFromTemp(tmp, "Images", "note");
        } finally {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    public synchronized Document createFromImageFiles(List<File> files, String title) throws IOException {
        File tmp = File.createTempFile("scan", ".pdf", context.getCacheDir());
        try {
            PdfCreator.createFromImageFiles(tmp, files);
            String safeTitle = (title == null || title.trim().isEmpty()) ? "Scanned document" : title.trim();
            return addFromTemp(tmp, safeTitle, "note");
        } finally {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    private Document addFromTemp(File tmp, String title, String kind) throws IOException {
        if (tmp.length() < 5) throw new IOException("File is empty");
        byte[] header = new byte[5];
        try (InputStream in = new FileInputStream(tmp)) {
            int read = in.read(header);
            if (read < 5) throw new IOException("File is too small");
        }
        if (header[0] != '%' || header[1] != 'P' || header[2] != 'D' || header[3] != 'F' || header[4] != '-') {
            throw new IOException("Not a valid PDF");
        }
        String safeTitle = sanitizeTitle(title);
        String fileName = uniqueFileName(safeTitle + ".pdf");
        File target = new File(libraryDir, fileName);
        FileSaver.copyFile(tmp, target);
        Document d = new Document();
        d.id = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        d.title = safeTitle;
        d.fileName = fileName;
        d.kind = kind == null ? "pdf" : kind;
        d.favorite = false;
        d.createdAt = System.currentTimeMillis();
        d.modifiedAt = d.createdAt;
        d.size = target.length();
        d.pageCount = PdfCreator.countPages(target);
        docs.add(0, d);
        persist();
        return d;
    }

    public synchronized Document importBytes(String name, byte[] data, String replaceId) throws IOException {
        if (data == null || data.length < 5) throw new IOException("Empty file");
        if (data[0] != '%' || data[1] != 'P' || data[2] != 'D' || data[3] != 'F' || data[4] != '-') {
            throw new IOException("Not a valid PDF");
        }
        File tmp = File.createTempFile("web", ".pdf", context.getCacheDir());
        try {
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(data);
            }
            if (replaceId != null) {
                Document existing = get(replaceId);
                if (existing != null) {
                    File target = new File(libraryDir, existing.fileName);
                    replaceFileAtomic(tmp, target);
                    existing.size = target.length();
                    existing.modifiedAt = System.currentTimeMillis();
                    existing.pageCount = PdfCreator.countPages(target);
                    persist();
                    return existing;
                }
            }
            return addFromTemp(tmp, stripPdfExtension(name == null ? "Document" : name), "pdf");
        } finally {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    public synchronized Document replaceFile(String id, File source) throws IOException {
        Document d = get(id);
        if (d == null) throw new IOException("Document not found");
        File target = new File(libraryDir, d.fileName);
        replaceFileAtomic(source, target);
        d.size = target.length();
        d.modifiedAt = System.currentTimeMillis();
        d.pageCount = PdfCreator.countPages(target);
        persist();
        return d;
    }

    private void replaceFileAtomic(File source, File target) throws IOException {
        File tmp = new File(target.getParentFile(), target.getName() + ".tmp");
        FileSaver.copyFile(source, tmp);
        if (!tmp.renameTo(target)) {
            FileSaver.copyFile(tmp, target);
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }

    public synchronized boolean rename(String id, String newTitle) {
        Document d = get(id);
        if (d == null) return false;
        String safeTitle = sanitizeTitle(newTitle);
        if (safeTitle.isEmpty()) return false;
        File oldFile = new File(libraryDir, d.fileName);
        String newFileName = uniqueFileNameFor(safeTitle + ".pdf", d.fileName);
        File newFile = new File(libraryDir, newFileName);
        if (!oldFile.equals(newFile)) {
            if (oldFile.renameTo(newFile)) {
                d.fileName = newFileName;
            }
        }
        d.title = safeTitle;
        d.modifiedAt = System.currentTimeMillis();
        persist();
        return true;
    }

    public synchronized Document duplicate(String id) {
        Document d = get(id);
        if (d == null) return null;
        File source = new File(libraryDir, d.fileName);
        String title = d.title + " copy";
        String fileName = uniqueFileName(sanitizeTitle(title) + ".pdf");
        File target = new File(libraryDir, fileName);
        try {
            FileSaver.copyFile(source, target);
        } catch (IOException e) {
            return null;
        }
        Document copy = new Document();
        copy.id = UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        copy.title = sanitizeTitle(title);
        copy.fileName = fileName;
        copy.kind = d.kind;
        copy.favorite = false;
        copy.createdAt = System.currentTimeMillis();
        copy.modifiedAt = copy.createdAt;
        copy.size = target.length();
        copy.pageCount = d.pageCount;
        docs.add(0, copy);
        persist();
        return copy;
    }

    public synchronized boolean delete(String id) {
        Document d = get(id);
        if (d == null) return false;
        File file = new File(libraryDir, d.fileName);
        //noinspection ResultOfMethodCallIgnored
        file.delete();
        docs.remove(d);
        persist();
        return true;
    }

    public synchronized boolean toggleFavorite(String id) {
        Document d = get(id);
        if (d == null) return false;
        d.favorite = !d.favorite;
        persist();
        return d.favorite;
    }

    public synchronized void clearAll() {
        for (Document d : docs) {
            //noinspection ResultOfMethodCallIgnored
            new File(libraryDir, d.fileName).delete();
        }
        docs.clear();
        persist();
    }

    private String uniqueFileName(String name) {
        return uniqueFileNameFor(name, null);
    }

    private String uniqueFileNameFor(String name, String ignoreName) {
        String candidate = name;
        if (candidate.equals(ignoreName) || !new File(libraryDir, candidate).exists()) {
            return candidate;
        }
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int i = 2; i < 10000; i++) {
            candidate = stem + " (" + i + ")" + ext;
            if (candidate.equals(ignoreName) || !new File(libraryDir, candidate).exists()) {
                return candidate;
            }
        }
        return System.currentTimeMillis() + "-" + name;
    }

    public static String sanitizeTitle(String raw) {
        String title = raw == null ? "" : raw.trim();
        if (title.toLowerCase().endsWith(".pdf")) title = title.substring(0, title.length() - 4).trim();
        title = title.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (title.isEmpty()) title = "Untitled";
        if (title.length() > 80) title = title.substring(0, 80).trim();
        return title;
    }

    public static String stripPdfExtension(String name) {
        String n = name == null ? "" : name.trim();
        if (n.toLowerCase().endsWith(".pdf")) n = n.substring(0, n.length() - 4);
        return n;
    }
}
