package com.pdfop.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;

import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Hosts the full PDF OP web editor inside a WebView. The embedded Python
 * server serves the bundled assets and the native bridge imports saved PDFs
 * back into the on-device library.
 */
public class WebEditorActivity extends AppCompatActivity {
    public static final String EXTRA_DOC_ID = "doc_id";
    public static final String EXTRA_TOOL = "tool";
    public static final String EXTRA_TOOL_LABEL = "tool_label";

    private static final String TAG = "PDFStudioWeb";
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final int CAMERA_PERMISSION_REQUEST = 1002;

    private WebView webView;
    private ProgressBar progressBar;
    private View progressCard;
    private TextView errorView;
    private ValueCallback<Uri[]> pendingFileChooser;
    private PermissionRequest pendingPermissionRequest;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final android.os.Handler handler = new android.os.Handler(android.os.Looper.getMainLooper());

    private String docId;
    private String toolId;
    private String toolLabel;
    private boolean toolRan;
    private volatile boolean pendingOpenSet;
    private long pageFinishedAt;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        Themes.applyOverlay(this);
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_web_editor);
        Themes.applyWindow(this);
        GlassUI.install(this);
        GlassUI.enhanceTree(findViewById(android.R.id.content));

        docId = getIntent().getStringExtra(EXTRA_DOC_ID);
        toolId = getIntent().getStringExtra(EXTRA_TOOL);
        toolLabel = getIntent().getStringExtra(EXTRA_TOOL_LABEL);

        webView = findViewById(R.id.webview);
        progressBar = findViewById(R.id.progress);
        progressCard = findViewById(R.id.progress_card);
        errorView = findViewById(R.id.error_view);
        configureWebView();

        progressBar.setVisibility(View.VISIBLE);
        if (progressCard != null) progressCard.setVisibility(View.VISIBLE);
        errorView.setVisibility(View.GONE);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    finish();
                }
            }
        });

        final PdfStudioApplication app = PdfStudioApplication.get(this);
        executor.execute(() -> {
            try {
                File docFile = null;
                if (docId != null) {
                    docFile = app.getRepository().getFile(docId);
                }
                int port = app.getEngine().startServer(WebEditorActivity.this);
                if (docFile != null && docFile.isFile()) {
                    app.getEngine().setPendingOpen(docFile);
                    pendingOpenSet = true;
                }
                final String url = "http://127.0.0.1:" + port + "/";
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    webView.loadUrl(url);
                });
            } catch (Throwable t) {
                Log.e(TAG, "PDF OP failed to start", t);
                runOnUiThread(() -> showError(t));
            }
        });
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        webView.setBackgroundColor(Themes.color(this, R.attr.pdfSurface));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        webView.addJavascriptInterface(new AndroidBridge(), "PDFStudioAndroid");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                return handleUrl(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUrl(Uri.parse(url));
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                progressBar.setVisibility(View.GONE);
                if (progressCard != null) progressCard.setVisibility(View.GONE);
                pageFinishedAt = System.currentTimeMillis();
                if (toolId != null && !toolId.isEmpty() && !toolRan) {
                    handler.postDelayed(WebEditorActivity.this::maybeRunTool, 400);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (pendingFileChooser != null) {
                    pendingFileChooser.onReceiveValue(null);
                }
                pendingFileChooser = callback;
                Intent intent;
                try {
                    intent = params.createIntent();
                } catch (Exception e) {
                    intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                }
                if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                try {
                    startActivityForResult(Intent.createChooser(intent, "Choose a file"), FILE_CHOOSER_REQUEST);
                    return true;
                } catch (Exception e) {
                    pendingFileChooser = null;
                    callback.onReceiveValue(null);
                    Toast.makeText(WebEditorActivity.this, "No file picker available", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                boolean wantsVideo = false;
                for (String resource : request.getResources()) {
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) {
                        wantsVideo = true;
                        break;
                    }
                }
                if (!wantsVideo) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                } else {
                    if (pendingPermissionRequest != null) {
                        pendingPermissionRequest.deny();
                    }
                    pendingPermissionRequest = request;
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA_PERMISSION_REQUEST);
                }
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingPermissionRequest == request) {
                    pendingPermissionRequest = null;
                }
            }
        });
    }

    private boolean handleUrl(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(java.util.Locale.US);
        String host = uri.getHost();
        if (("http".equals(scheme) || "https".equals(scheme))
                && ("127.0.0.1".equals(host) || "localhost".equals(host))) {
            return false;
        }
        if ("http".equals(scheme) || "https".equals(scheme) || "mailto".equals(scheme) || "tel".equals(scheme)) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (Exception e) {
                Log.w(TAG, "Could not open external URL", e);
            }
        }
        // Never hand internal schemes (javascript:, blob:, file:, data:, intent:) to other apps.
        return true;
    }

    /** Polls the web app until PDFE is ready, then triggers the requested tool. */
    private void maybeRunTool() {
        if (toolRan || webView == null || isFinishing() || isDestroyed()) return;
        boolean needsBytes = pendingOpenSet;
        String probe = "(function(){try{if(!window.PDFE||!PDFE.state)return 'wait';"
                + "if(PDFE.state.bytes)return 'ready';"
                + "return '" + (needsBytes ? "wait" : "nobytes") + "';}catch(e){return 'wait';}})()";
        webView.evaluateJavascript(probe, value -> {
            if (toolRan) return;
            String v = value == null ? "" : value.replace("\"", "").trim();
            if ("ready".equals(v) || "nobytes".equals(v)) {
                runToolAction();
            } else if (System.currentTimeMillis() - pageFinishedAt < 25000) {
                handler.postDelayed(this::maybeRunTool, 500);
            } else {
                runToolAction();
            }
        });
    }

    private void runToolAction() {
        if (toolRan || webView == null) return;
        toolRan = true;
        String action = toolAction(toolId);
        String script = "(function(){try{var P=window.PDFE;if(!P)return 'no';"
                + action + "return 'ok';}catch(e){return 'err:'+e.message;}})()";
        webView.evaluateJavascript(script, value -> {
            if (!action.isEmpty() && toolLabel != null && !toolLabel.isEmpty()
                    && value != null && value.contains("ok")) {
                toast(getString(R.string.tool_ready, toolLabel), Toast.LENGTH_SHORT);
            }
        });
    }

    private static String toolAction(String tool) {
        if (tool == null) return "";
        switch (tool) {
            case "create":
                return "P.create.openCreate();";
            case "combine":
                return "P.create.openCombine();";
            case "scan":
                return "P.ocr.openScan();";
            case "ocr":
                return "P.ocr.open();";
            case "translate":
                return "P.translate.open();";
            case "forms":
                return "P.forms.openFormsMenu();";
            case "fill-sign":
                return "P.forms.openFillSign();";
            case "organize":
                return "P.pages.open();";
            case "header":
                return "P.extras.openHeaderFooter('hf');";
            case "pagenumbers":
                return "P.extras.openHeaderFooter('pn');";
            case "bates":
                return "P.extras.openHeaderFooter('bates');";
            case "watermark":
                return "P.extras.openWatermark();";
            case "compress":
                return "P.extras.openCompress();";
            case "protect":
                return "P.protect.open();";
            case "share":
                return "P.collab.openShare();";
            case "send-sign":
                return "P.sign.openSend();";
            case "export":
                return "P.export.open();";
            case "read":
                return "P.viewer.startReadAloud();";
            case "theme":
                return "P.extras.toggleTheme();";
            case "customize":
                return "P.extras.openAccessibility('access');";
            case "cloud":
                return "P.cloud.open();";
            case "default-app":
                return "P.extras.setDefaultApp();";
            case "bookmarks":
                return "P.ui.showPanel('bookmarks');";
            case "signature":
                return "P.sign.openSignaturePad();";
            case "new-comment":
                return "P.collab.openCommentComposer();";
            case "add-bookmark":
                return "P.extras.addBookmark();";
            case "fill-mode":
                return "P.annotations.setFillMode(true);";
            case "save":
                return "P.save();";
            case "editor":
            default:
                return "";
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQUEST) {
            if (pendingFileChooser != null) {
                Uri[] result = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
                pendingFileChooser.onReceiveValue(result);
                pendingFileChooser = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == CAMERA_PERMISSION_REQUEST && pendingPermissionRequest != null) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                pendingPermissionRequest.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            } else {
                pendingPermissionRequest.deny();
            }
            pendingPermissionRequest = null;
        }
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (pendingFileChooser != null) {
            try {
                pendingFileChooser.onReceiveValue(null);
            } catch (Exception ignored) {
            }
            pendingFileChooser = null;
        }
        if (pendingPermissionRequest != null) {
            try {
                pendingPermissionRequest.deny();
            } catch (Exception ignored) {
            }
            pendingPermissionRequest = null;
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        executor.shutdownNow();
        super.onDestroy();
    }

    private void toast(String message, int duration) {
        if (isFinishing() || isDestroyed()) return;
        Toast.makeText(this, message, duration).show();
    }

    private void showError(Throwable t) {
        if (progressBar != null) progressBar.setVisibility(View.GONE);
        if (progressCard != null) progressCard.setVisibility(View.GONE);
        if (errorView != null) {
            String message = t.getMessage();
            if (message == null || message.isEmpty()) message = t.getClass().getSimpleName();
            errorView.setText("PDF OP could not start.\n\n" + message);
            errorView.setVisibility(View.VISIBLE);
        }
    }

    private class AndroidBridge {
        @JavascriptInterface
        public void saveBase64(String name, String mime, String base64) {
            try {
                executor.execute(() -> saveBase64Blocking(name, mime, base64));
            } catch (java.util.concurrent.RejectedExecutionException e) {
                Log.w(TAG, "Save ignored after editor closed", e);
            }
        }

        private void saveBase64Blocking(String name, String mime, String base64) {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                String saved = FileSaver.saveBytesToDownloads(WebEditorActivity.this, name, mime, data);
                boolean isPdf = data.length >= 5
                        && data[0] == '%' && data[1] == 'P' && data[2] == 'D' && data[3] == 'F' && data[4] == '-';
                String extra = "";
                if (isPdf) {
                    LibraryRepository repo = PdfStudioApplication.get(WebEditorActivity.this).getRepository();
                    String replaceId = null;
                    if (docId != null) {
                        Document current = repo.get(docId);
                        if (current != null) {
                            String savedTitle = LibraryRepository.stripPdfExtension(FileSaver.sanitizeName(name));
                            if (savedTitle.equalsIgnoreCase(current.title)) replaceId = docId;
                        }
                    }
                    repo.importBytes(name, data, replaceId);
                    extra = replaceId != null ? " and updated the library" : " and added it to the library";
                }
                final String msg = "Saved to " + saved + extra;
                runOnUiThread(() -> toast(msg, Toast.LENGTH_LONG));
            } catch (Throwable t) {
                Log.e(TAG, "Could not save download", t);
                runOnUiThread(() -> toast("Could not save file: " + t.getMessage(), Toast.LENGTH_LONG));
            }
        }

        @JavascriptInterface
        public void checkForUpdates() {
            runOnUiThread(() -> UpdateManager.checkAndPrompt(WebEditorActivity.this));
        }

        @JavascriptInterface
        public void openDefaultAppsSettings() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS));
                } catch (Exception e) {
                    try {
                        startActivity(new Intent(
                                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.parse("package:" + getPackageName())
                        ));
                    } catch (Exception ignored) {
                        toast("Open Android Settings to choose default apps", Toast.LENGTH_LONG);
                    }
                }
            });
        }
    }
}
