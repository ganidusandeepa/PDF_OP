package com.pdfop.app;

import android.content.Context;

import com.chaquo.python.PyObject;
import com.chaquo.python.Python;

import org.json.JSONArray;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/**
 * Serialized access to the embedded Chaquopy Python bridge. All calls block the
 * calling thread, so callers must invoke these methods from a background thread.
 */
public class PdfEngine {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Object serverLock = new Object();
    private volatile PyObject bridge;
    private volatile int serverPort = -1;

    private PyObject bridge() {
        PyObject local = bridge;
        if (local == null) {
            synchronized (this) {
                local = bridge;
                if (local == null) {
                    local = Python.getInstance().getModule("android_bridge");
                    bridge = local;
                }
            }
        }
        return local;
    }

    private <T> T submit(Callable<T> task) {
        try {
            Future<T> future = executor.submit(task);
            return future.get();
        } catch (Exception e) {
            Throwable cause = e.getCause() != null ? e.getCause() : e;
            throw new RuntimeException(cause.getMessage() == null ? cause.toString() : cause.getMessage(), cause);
        }
    }

    public int startServer(Context context) {
        if (serverPort > 0) return serverPort;
        // Dedicated lock: the submitted task calls bridge(), which synchronizes on `this`.
        synchronized (serverLock) {
            if (serverPort > 0) return serverPort;
            final Context app = context.getApplicationContext();
            Integer port = submit(() -> {
                File webDir = AssetSync.syncWebAssets(app);
                File dataDir = new File(app.getFilesDir(), "pdfstudio-data");
                if (!dataDir.exists() && !dataDir.mkdirs()) {
                    throw new RuntimeException("Could not create app data directory");
                }
                return bridge().callAttr(
                        "start_server",
                        webDir.getAbsolutePath(),
                        dataDir.getAbsolutePath()
                ).toJava(Integer.class);
            });
            serverPort = port == null ? 8765 : port;
            return serverPort;
        }
    }

    public void stopServer() {
        try {
            submit(() -> {
                if (bridge != null) {
                    bridge.callAttr("stop_server");
                }
                return null;
            });
        } catch (Throwable ignored) {
        }
    }

    public void setPendingOpen(File file) {
        submit(() -> {
            bridge().callAttr("set_pending_open", file.getAbsolutePath());
            return null;
        });
    }

    public String readAnnotations(File file) {
        return submit(() -> bridge().callAttr("read_annotations", file.getAbsolutePath()).toString());
    }

    public void saveAnnotations(File src, File dst, String annotationsJson) {
        submit(() -> {
            bridge().callAttr(
                    "save_annotations",
                    src.getAbsolutePath(),
                    dst.getAbsolutePath(),
                    annotationsJson == null ? "[]" : annotationsJson
            );
            return null;
        });
    }

    public int applyPageOp(File src, File dst, String op, int pageIndex) {
        Integer count = submit(() -> bridge().callAttr(
                "apply_page_op",
                src.getAbsolutePath(),
                dst.getAbsolutePath(),
                op,
                pageIndex
        ).toJava(Integer.class));
        return count == null ? 0 : count;
    }

    public String getPageTextElements(File file, int pageIndex) {
        return submit(() -> bridge().callAttr(
                "get_page_text_elements",
                file.getAbsolutePath(),
                pageIndex
        ).toString());
    }

    public String getPageImages(File file, int pageIndex) {
        return submit(() -> bridge().callAttr(
                "get_page_images",
                file.getAbsolutePath(),
                pageIndex
        ).toString());
    }

    public String getPageContent(File file, int pageIndex) {
        return submit(() -> bridge().callAttr(
                "get_page_content",
                file.getAbsolutePath(),
                pageIndex
        ).toString());
    }

    public void applyTextEdit(File src, File dst, int pageIndex, String elementJson,
                              String newText, String optsJson) {
        submit(() -> {
            bridge().callAttr(
                    "apply_text_edit",
                    src.getAbsolutePath(),
                    dst.getAbsolutePath(),
                    pageIndex,
                    elementJson == null ? "{}" : elementJson,
                    newText == null ? "" : newText,
                    optsJson == null ? "{}" : optsJson
            );
            return null;
        });
    }

    public void applyImageOp(File src, File dst, int pageIndex, String opJson, String optsJson) {
        submit(() -> {
            bridge().callAttr(
                    "apply_image_op",
                    src.getAbsolutePath(),
                    dst.getAbsolutePath(),
                    pageIndex,
                    opJson == null ? "{}" : opJson,
                    optsJson == null ? "{}" : optsJson
            );
            return null;
        });
    }

    public List<String> extractText(File file) {
        return submit(() -> {
            String json = bridge().callAttr("extract_text", file.getAbsolutePath()).toString();
            List<String> pages = new ArrayList<>();
            try {
                JSONArray arr = new JSONArray(json);
                for (int i = 0; i < arr.length(); i++) {
                    pages.add(arr.optString(i, ""));
                }
            } catch (Exception ignored) {
            }
            return pages;
        });
    }

    public int mergePdfs(File dst, List<File> files) {
        Integer count = submit(() -> {
            JSONArray paths = new JSONArray();
            for (File f : files) paths.put(f.getAbsolutePath());
            return bridge().callAttr(
                    "merge_pdfs",
                    dst.getAbsolutePath(),
                    paths.toString()
            ).toJava(Integer.class);
        });
        return count == null ? 0 : count;
    }

    public void applyTextStamp(File src, File dst, String optsJson) {
        submit(() -> {
            bridge().callAttr(
                    "apply_text_stamp",
                    src.getAbsolutePath(),
                    dst.getAbsolutePath(),
                    optsJson == null ? "{}" : optsJson
            );
            return null;
        });
    }

    public void compressPdf(File src, File dst) {
        submit(() -> {
            bridge().callAttr("compress_pdf", src.getAbsolutePath(), dst.getAbsolutePath());
            return null;
        });
    }

    public void protectPdf(File src, File dst, String password, String ownerPassword) {
        submit(() -> {
            bridge().callAttr(
                    "protect_pdf",
                    src.getAbsolutePath(),
                    dst.getAbsolutePath(),
                    password == null ? "" : password,
                    ownerPassword == null ? "" : ownerPassword
            );
            return null;
        });
    }

    public void unprotectPdf(File src, File dst, String password) {
        submit(() -> {
            bridge().callAttr(
                    "unprotect_pdf",
                    src.getAbsolutePath(),
                    dst.getAbsolutePath(),
                    password == null ? "" : password
            );
            return null;
        });
    }

    public String getBookmarks(File file) {
        return submit(() -> bridge().callAttr("get_bookmarks", file.getAbsolutePath()).toString());
    }

    public void setBookmarks(File src, File dst, String bookmarksJson) {
        submit(() -> {
            bridge().callAttr(
                    "set_bookmarks",
                    src.getAbsolutePath(),
                    dst.getAbsolutePath(),
                    bookmarksJson == null ? "[]" : bookmarksJson
            );
            return null;
        });
    }

    public String getFormFields(File file) {
        return submit(() -> bridge().callAttr("get_form_fields", file.getAbsolutePath()).toString());
    }

    public int setFormFields(File src, File dst, String valuesJson) {
        Integer count = submit(() -> bridge().callAttr(
                "set_form_fields",
                src.getAbsolutePath(),
                dst.getAbsolutePath(),
                valuesJson == null ? "{}" : valuesJson
        ).toJava(Integer.class));
        return count == null ? 0 : count;
    }

    public void stampImage(File src, File dst, int pageIndex, File imagePath,
                           int imageWidth, int imageHeight,
                           float x, float y, float drawWidth, float drawHeight) {
        submit(() -> {
            bridge().callAttr(
                    "stamp_image",
                    src.getAbsolutePath(),
                    dst.getAbsolutePath(),
                    pageIndex,
                    imagePath.getAbsolutePath(),
                    imageWidth,
                    imageHeight,
                    x,
                    y,
                    drawWidth,
                    drawHeight
            );
            return null;
        });
    }

    public int addOcrTextLayer(File src, File dst, int pageIndex, String blocksJson) {
        Integer count = submit(() -> bridge().callAttr(
                "add_ocr_text_layer",
                src.getAbsolutePath(),
                dst.getAbsolutePath(),
                pageIndex,
                blocksJson == null ? "[]" : blocksJson
        ).toJava(Integer.class));
        return count == null ? 0 : count;
    }

    public void shutdown() {
        executor.shutdown();
    }
}
