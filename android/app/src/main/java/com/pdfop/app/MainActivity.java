package com.pdfop.app;

import android.Manifest;
import android.content.ContentResolver;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.text.InputType;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.FileProvider;
import androidx.lifecycle.Lifecycle;
import androidx.fragment.app.Fragment;
import androidx.fragment.app.FragmentManager;
import androidx.fragment.app.FragmentTransaction;

import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.bottomsheet.BottomSheetDialog;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Native home screen: document library, favorites, tools and settings. */
public class MainActivity extends AppCompatActivity {
    private static final int REQ_PICK_PDF = 2001;
    private static final int REQ_PICK_IMAGES = 2002;
    private static final int REQ_SCAN = 2003;
    private static final int REQ_PICK_PDF_FOR_TOOL = 2004;
    private static final int REQ_CAMERA_PERMISSION = 2005;
    private static final int REQ_PICK_COMBINE = 2006;
    private static final int REQ_CREATE_CLOUD_DOC = 2007;
    private static final String STATE_TAB = "tab";
    private static final String STATE_TOOL_ID = "pending_tool_id";
    private static final String STATE_TOOL_LABEL = "pending_tool_label";
    private static final String STATE_CAMERA_FILE = "pending_camera_file";
    private static final String STATE_SCAN_PAGES = "scan_pages";
    private static final String STATE_CLOUD_DOC_ID = "pending_cloud_doc_id";
    private static final String[] TAGS = {"home", "favorites", "tools", "settings"};

    private BottomNavigationView bottomNav;
    private View progressOverlay;
    private TextView progressText;
    private int currentTab = R.id.nav_home;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final List<File> scanPages = new ArrayList<>();
    private File pendingCameraFile;
    private String pendingToolId;
    private String pendingToolLabel;
    private String pendingCloudDocId;
    private boolean autoCheckReady;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        Themes.applyOverlay(this);
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        Themes.applyWindow(this);
        GlassUI.install(this);
        GlassUI.enhanceTree(findViewById(android.R.id.content));
        bottomNav = findViewById(R.id.bottom_nav);
        bottomNav.setClipToOutline(true);
        progressOverlay = findViewById(R.id.progress_overlay);
        progressText = findViewById(R.id.progress_text);

        if (savedInstanceState != null) {
            currentTab = savedInstanceState.getInt(STATE_TAB, R.id.nav_home);
            pendingToolId = savedInstanceState.getString(STATE_TOOL_ID);
            pendingToolLabel = savedInstanceState.getString(STATE_TOOL_LABEL);
            pendingCloudDocId = savedInstanceState.getString(STATE_CLOUD_DOC_ID);
            String cameraPath = savedInstanceState.getString(STATE_CAMERA_FILE);
            if (cameraPath != null) {
                File cameraFile = new File(cameraPath);
                if (cameraFile.exists()) pendingCameraFile = cameraFile;
            }
            ArrayList<String> savedScans = savedInstanceState.getStringArrayList(STATE_SCAN_PAGES);
            if (savedScans != null) {
                for (String path : savedScans) {
                    File f = new File(path);
                    if (f.isFile()) scanPages.add(f);
                }
            }
        }
        bottomNav.setOnItemSelectedListener(item -> {
            switchTab(item.getItemId());
            return true;
        });
        bottomNav.getMenu().findItem(currentTab).setChecked(true);
        switchTab(currentTab);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (ToolsOnboarding.isShowing(MainActivity.this)) {
                    ToolsOnboarding.dismiss(MainActivity.this);
                    return;
                }
                if (currentTab != R.id.nav_home) {
                    bottomNav.setSelectedItemId(R.id.nav_home);
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                }
            }
        });

        final boolean fresh = savedInstanceState == null;
        final boolean openedFile = fresh && handleIncomingIntent(getIntent());
        View root = findViewById(android.R.id.content);
        root.post(() -> {
            if (isFinishing() || isDestroyed()) return;
            autoCheckReady = true;
            boolean onboarding = !openedFile
                    && ToolsOnboarding.maybeShow(this, bottomNav,
                    () -> UpdateManager.autoCheck(this));
            if (!openedFile && !onboarding) {
                UpdateManager.autoCheck(this);
            }
            if (!scanPages.isEmpty() && pendingCameraFile == null) {
                askAddAnotherPage();
            }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (autoCheckReady && !ToolsOnboarding.isShowing(this)) {
            UpdateManager.autoCheck(this);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putInt(STATE_TAB, currentTab);
        outState.putString(STATE_TOOL_ID, pendingToolId);
        outState.putString(STATE_TOOL_LABEL, pendingToolLabel);
        outState.putString(STATE_CLOUD_DOC_ID, pendingCloudDocId);
        outState.putString(STATE_CAMERA_FILE,
                pendingCameraFile == null ? null : pendingCameraFile.getAbsolutePath());
        ArrayList<String> paths = new ArrayList<>();
        for (File f : scanPages) paths.add(f.getAbsolutePath());
        outState.putStringArrayList(STATE_SCAN_PAGES, paths);
    }

    private String tagFor(int id) {
        if (id == R.id.nav_favorites) return "favorites";
        if (id == R.id.nav_tools) return "tools";
        if (id == R.id.nav_settings) return "settings";
        return "home";
    }

    private Fragment createFragment(int id) {
        if (id == R.id.nav_favorites) return LibraryFragment.newInstance(true);
        if (id == R.id.nav_tools) return new ToolsFragment();
        if (id == R.id.nav_settings) return new SettingsFragment();
        return LibraryFragment.newInstance(false);
    }

    private void switchTab(int id) {
        String tag = tagFor(id);
        FragmentManager fm = getSupportFragmentManager();
        FragmentTransaction tx = fm.beginTransaction();
        for (String t : TAGS) {
            Fragment f = fm.findFragmentByTag(t);
            if (f != null && !t.equals(tag)) {
                tx.hide(f);
                tx.setMaxLifecycle(f, Lifecycle.State.STARTED);
            }
        }
        Fragment target = fm.findFragmentByTag(tag);
        if (target == null) {
            target = createFragment(id);
            tx.add(R.id.fragment_container, target, tag);
        } else {
            tx.show(target);
            tx.setMaxLifecycle(target, Lifecycle.State.RESUMED);
        }
        tx.commitAllowingStateLoss();
        currentTab = id;
    }

    /** Switch to Settings and open the expandable Customize theme section. */
    public void showCustomize() {
        getSharedPreferences(PdfStudioApplication.PREFS, MODE_PRIVATE)
                .edit().putBoolean("customize_expanded", true).apply();
        if (currentTab != R.id.nav_settings) {
            bottomNav.setSelectedItemId(R.id.nav_settings);
        }
        getSupportFragmentManager().executePendingTransactions();
        Fragment fragment = getSupportFragmentManager().findFragmentByTag("settings");
        if (fragment instanceof SettingsFragment) {
            ((SettingsFragment) fragment).expandCustomize();
        }
    }

    private boolean handleIncomingIntent(Intent intent) {
        if (intent == null) return false;
        String action = intent.getAction();
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(action)) {
            uri = intent.getData();
        } else if (Intent.ACTION_SEND.equals(action)) {
            uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (uri == null) uri = intent.getData();
        }
        if (uri == null) return false;
        importUriAndOpen(uri, null, null);
        return true;
    }

    public void showNewSheet() {
        BottomSheetDialog sheet = new BottomSheetDialog(this);
        View view = LayoutInflater.from(this).inflate(R.layout.sheet_new_document, null);
        sheet.setContentView(view);
        LinearLayout options = view.findViewById(R.id.new_options);
        LayoutInflater inflater = LayoutInflater.from(this);
        addSheetOption(inflater, options, R.drawable.ic_scan, R.string.scan_document,
                R.string.tool_scan_subtitle, () -> {
                    sheet.dismiss();
                    startScan();
                });
        addSheetOption(inflater, options, R.drawable.ic_folder, R.string.import_pdf,
                R.string.tool_import_subtitle, () -> {
                    sheet.dismiss();
                    pickPdf();
                });
        addSheetOption(inflater, options, R.drawable.ic_blank, R.string.blank_pdf,
                R.string.tool_blank_subtitle, () -> {
                    sheet.dismiss();
                    createBlank();
                });
        addSheetOption(inflater, options, R.drawable.ic_text, R.string.text_to_pdf,
                R.string.tool_text_subtitle, () -> {
                    sheet.dismiss();
                    showTextDialog();
                });
        addSheetOption(inflater, options, R.drawable.ic_image, R.string.images_to_pdf,
                R.string.tool_images_subtitle, () -> {
                    sheet.dismiss();
                    pickImages();
                });
        addSheetOption(inflater, options, R.drawable.ic_open_new, R.string.open_full_editor,
                R.string.tool_editor_subtitle, () -> {
                    sheet.dismiss();
                    pickPdfForTool("editor", getString(R.string.full_editor));
                });
        GlassUI.enhanceTree(view);
        sheet.show();
        GlassUI.styleSheet(sheet, this, view);
    }

    private void addSheetOption(LayoutInflater inflater, LinearLayout parent, int iconRes,
                                int titleRes, int subtitleRes, Runnable onClick) {
        View row = inflater.inflate(R.layout.item_sheet_option, parent, false);
        GlassUI.enhanceTree(row);
        ImageView icon = row.findViewById(R.id.option_icon);
        icon.setImageResource(iconRes);
        TextView title = row.findViewById(R.id.option_title);
        title.setText(titleRes);
        TextView subtitle = row.findViewById(R.id.option_subtitle);
        subtitle.setText(subtitleRes);
        subtitle.setVisibility(View.VISIBLE);
        row.setOnClickListener(v -> onClick.run());
        parent.addView(row);
    }

    public void pickPdf() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/pdf");
        try {
            startActivityForResult(intent, REQ_PICK_PDF);
        } catch (Exception e) {
            toast(getString(R.string.import_failed));
        }
    }

    public void pickPdfForTool(String toolId, String toolLabel) {
        pendingToolId = toolId;
        pendingToolLabel = toolLabel;
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/pdf");
        try {
            startActivityForResult(intent, REQ_PICK_PDF_FOR_TOOL);
        } catch (Exception e) {
            pendingToolId = null;
            pendingToolLabel = null;
            toast(getString(R.string.import_failed));
        }
    }

    public void pickImages() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("image/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
            startActivityForResult(intent, REQ_PICK_IMAGES);
        } catch (Exception e) {
            toast(getString(R.string.import_failed));
        }
    }

    public void startScan() {
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA_PERMISSION);
            return;
        }
        launchCamera();
    }

    private void launchCamera() {
        File dir = new File(getCacheDir(), "scans");
        if (!dir.exists() && !dir.mkdirs()) {
            toast(getString(R.string.no_camera));
            return;
        }
        File out = new File(dir, "scan_" + System.currentTimeMillis() + ".jpg");
        try {
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".files", out);
            Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            intent.putExtra(MediaStore.EXTRA_OUTPUT, uri);
            intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            pendingCameraFile = out;
            startActivityForResult(intent, REQ_SCAN);
        } catch (Exception e) {
            pendingCameraFile = null;
            toast(getString(R.string.no_camera));
        }
    }

    private void askAddAnotherPage() {
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.add_another_page)
                .setMessage(getString(R.string.scan_page_number, scanPages.size()))
                .setPositiveButton(R.string.add_page, (dialog, which) -> launchCamera())
                .setNegativeButton(R.string.finish, (dialog, which) -> finishScan())
                .setCancelable(false), this);
    }

    private void finishScan() {
        if (scanPages.isEmpty()) return;
        final List<File> files = new ArrayList<>(scanPages);
        scanPages.clear();
        showBusy(getString(R.string.loading));
        io.execute(() -> {
            try {
                Document d = PdfStudioApplication.get(this).getRepository().createFromImageFiles(files, null);
                runOnUiThread(() -> {
                    hideBusy();
                    if (isFinishing() || isDestroyed()) return;
                    openDocument(d.id);
                });
            } catch (Throwable t) {
                runOnUiThread(() -> {
                    hideBusy();
                    toast(getString(R.string.import_failed) + ": " + message(t));
                });
            } finally {
                for (File f : files) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        });
    }

    public void createBlank() {
        showBusy(getString(R.string.loading));
        io.execute(() -> {
            try {
                Document d = PdfStudioApplication.get(this).getRepository().createBlank();
                runOnUiThread(() -> {
                    hideBusy();
                    if (isFinishing() || isDestroyed()) return;
                    openDocument(d.id);
                });
            } catch (Throwable t) {
                runOnUiThread(() -> {
                    hideBusy();
                    toast(getString(R.string.import_failed) + ": " + message(t));
                });
            }
        });
    }

    public void showTextDialog() {
        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        int pad = FormatUtils.dp(this, 20);
        container.setPadding(pad, FormatUtils.dp(this, 8), pad, 0);

        EditText titleInput = new EditText(this);
        titleInput.setHint(R.string.document_title);
        titleInput.setSingleLine(true);
        titleInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        container.addView(titleInput);

        EditText bodyInput = new EditText(this);
        bodyInput.setHint(R.string.document_text);
        bodyInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        bodyInput.setMinLines(6);
        bodyInput.setGravity(Gravity.TOP | Gravity.START);
        container.addView(bodyInput);

        AlertDialog dialog = new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.create_from_text)
                .setView(container)
                .setPositiveButton(R.string.create, null)
                .setNegativeButton(R.string.cancel, null)
                .create();
        dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                .setOnClickListener(v -> {
                    String title = titleInput.getText().toString().trim();
                    String body = bodyInput.getText().toString();
                    if (body.trim().isEmpty()) {
                        bodyInput.setError(getString(R.string.document_text_required));
                        bodyInput.requestFocus();
                        return;
                    }
                    dialog.dismiss();
                    createFromText(title, body);
                }));
        GlassUI.showAlert(dialog, this);
    }

    private void createFromText(String title, String body) {
        showBusy(getString(R.string.loading));
        io.execute(() -> {
            try {
                Document d = PdfStudioApplication.get(this).getRepository().createFromText(title, body);
                runOnUiThread(() -> {
                    hideBusy();
                    if (isFinishing() || isDestroyed()) return;
                    openDocument(d.id);
                });
            } catch (Throwable t) {
                runOnUiThread(() -> {
                    hideBusy();
                    toast(getString(R.string.import_failed) + ": " + message(t));
                });
            }
        });
    }

    public void openDocument(String docId) {
        openDocument(docId, null);
    }

    public void openDocument(String docId, String toolId) {
        openDocument(docId, toolId, null);
    }

    public void openDocument(String docId, String toolId, String toolLabel) {
        if (ToolLauncher.isWebTool(toolId)) {
            ToolLauncher.launchWebEditor(this, docId, toolId, toolLabel);
            return;
        }
        Intent intent = new Intent(this, ViewerActivity.class);
        intent.putExtra(ViewerActivity.EXTRA_DOC_ID, docId);
        if (toolId != null) {
            intent.putExtra(ViewerActivity.EXTRA_TOOL, toolId);
        }
        startActivity(intent);
    }

    public void pickCombine() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/pdf");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
            startActivityForResult(intent, REQ_PICK_COMBINE);
        } catch (Exception e) {
            toast(getString(R.string.import_failed));
        }
    }

    public void showCloudSheet() {
        BottomSheetDialog sheet = new BottomSheetDialog(this);
        View view = LayoutInflater.from(this).inflate(R.layout.sheet_new_document, null);
        sheet.setContentView(view);
        LinearLayout options = view.findViewById(R.id.new_options);
        LayoutInflater inflater = LayoutInflater.from(this);
        addSheetOption(inflater, options, R.drawable.ic_cloud, R.string.cloud_import,
                R.string.tool_cloud_subtitle, () -> {
                    sheet.dismiss();
                    pickPdf();
                });
        addSheetOption(inflater, options, R.drawable.ic_export, R.string.cloud_export,
                R.string.tool_cloud_subtitle, () -> {
                    sheet.dismiss();
                    pickDocumentForCloudExport();
                });
        GlassUI.enhanceTree(view);
        sheet.show();
        GlassUI.styleSheet(sheet, this, view);
    }

    private void pickDocumentForCloudExport() {
        final List<Document> docs = PdfStudioApplication.get(this).getRepository().list();
        if (docs.isEmpty()) {
            toast(getString(R.string.empty_title));
            return;
        }
        String[] titles = new String[docs.size()];
        for (int i = 0; i < docs.size(); i++) titles[i] = docs.get(i).title;
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.choose_document)
                .setItems(titles, (dialog, which) -> {
                    Document d = docs.get(which);
                    pendingCloudDocId = d.id;
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("application/pdf");
                    intent.putExtra(Intent.EXTRA_TITLE, FileSaver.sanitizeName(d.title + ".pdf"));
                    try {
                        startActivityForResult(intent, REQ_CREATE_CLOUD_DOC);
                    } catch (Exception e) {
                        pendingCloudDocId = null;
                        toast(getString(R.string.cloud_export_failed));
                    }
                }), this);
    }

    private void combineUris(List<Uri> uris) {
        if (uris.size() < 2) {
            toast(getString(R.string.combine_none));
            return;
        }
        showBusy(getString(R.string.combine_running));
        io.execute(() -> {
            List<File> temps = new ArrayList<>();
            File out = null;
            try {
                for (Uri uri : uris) {
                    File tmp = File.createTempFile("combine", ".pdf", getCacheDir());
                    try (InputStream in = getContentResolver().openInputStream(uri);
                         FileOutputStream fos = new FileOutputStream(tmp)) {
                        if (in == null) throw new IllegalStateException("Could not open file");
                        FileSaver.copy(in, fos);
                    }
                    temps.add(tmp);
                }
                out = new File(getCacheDir(), "combined_" + System.nanoTime() + ".pdf");
                int pages = PdfStudioApplication.get(this).getEngine().mergePdfs(out, temps);
                Document d = PdfStudioApplication.get(this).getRepository()
                        .importFromPath(out, "Combined");
                final int pageCount = pages;
                runOnUiThread(() -> {
                    hideBusy();
                    if (isFinishing() || isDestroyed()) return;
                    toast(getString(R.string.combine_done, pageCount));
                    openDocument(d.id);
                });
            } catch (Throwable t) {
                runOnUiThread(() -> {
                    hideBusy();
                    toast(getString(R.string.import_failed) + ": " + message(t));
                });
            } finally {
                for (File f : temps) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
                if (out != null) {
                    //noinspection ResultOfMethodCallIgnored
                    out.delete();
                }
            }
        });
    }

    private void importUriAndOpen(Uri uri, String toolId, String toolLabel) {
        showBusy(getString(R.string.loading));
        io.execute(() -> {
            try {
                Document d = PdfStudioApplication.get(this).getRepository().importFromUri(uri);
                runOnUiThread(() -> {
                    hideBusy();
                    if (isFinishing() || isDestroyed()) return;
                    openDocument(d.id, toolId, toolLabel);
                });
            } catch (Throwable t) {
                runOnUiThread(() -> {
                    hideBusy();
                    toast(getString(R.string.import_failed) + ": " + message(t));
                });
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_PICK_PDF) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                importUriAndOpen(data.getData(), null, null);
            }
            return;
        }
        if (requestCode == REQ_PICK_PDF_FOR_TOOL) {
            String toolId = pendingToolId;
            String toolLabel = pendingToolLabel;
            pendingToolId = null;
            pendingToolLabel = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                importUriAndOpen(data.getData(), toolId, toolLabel);
            }
            return;
        }
        if (requestCode == REQ_PICK_IMAGES) {
            if (resultCode != RESULT_OK || data == null) return;
            final List<Uri> uris = new ArrayList<>();
            if (data.getClipData() != null) {
                for (int i = 0; i < data.getClipData().getItemCount(); i++) {
                    uris.add(data.getClipData().getItemAt(i).getUri());
                }
            } else if (data.getData() != null) {
                uris.add(data.getData());
            }
            if (uris.isEmpty()) return;
            showBusy(getString(R.string.loading));
            io.execute(() -> {
                try {
                    Document d = PdfStudioApplication.get(this).getRepository().createFromImages(uris);
                    runOnUiThread(() -> {
                        hideBusy();
                        if (isFinishing() || isDestroyed()) return;
                        openDocument(d.id);
                    });
                } catch (Throwable t) {
                    runOnUiThread(() -> {
                        hideBusy();
                        toast(getString(R.string.import_failed) + ": " + message(t));
                    });
                }
            });
            return;
        }
        if (requestCode == REQ_PICK_COMBINE) {
            if (resultCode != RESULT_OK || data == null) return;
            final List<Uri> uris = new ArrayList<>();
            if (data.getClipData() != null) {
                for (int i = 0; i < data.getClipData().getItemCount(); i++) {
                    uris.add(data.getClipData().getItemAt(i).getUri());
                }
            } else if (data.getData() != null) {
                uris.add(data.getData());
            }
            combineUris(uris);
            return;
        }
        if (requestCode == REQ_CREATE_CLOUD_DOC) {
            final String docId = pendingCloudDocId;
            pendingCloudDocId = null;
            if (resultCode != RESULT_OK || data == null || data.getData() == null || docId == null) return;
            final Uri target = data.getData();
            showBusy(getString(R.string.cloud_export_running));
            io.execute(() -> {
                try {
                    File source = PdfStudioApplication.get(this).getRepository().getFile(docId);
                    if (source == null || !source.isFile()) throw new IllegalStateException("Document missing");
                    ContentResolver resolver = getContentResolver();
                    try (InputStream in = new java.io.FileInputStream(source);
                         OutputStream out = resolver.openOutputStream(target)) {
                        if (out == null) throw new IllegalStateException("Could not open destination");
                        FileSaver.copy(in, out);
                    }
                    runOnUiThread(() -> {
                        hideBusy();
                        toast(getString(R.string.cloud_export_done));
                    });
                } catch (Throwable t) {
                    final String msg = message(t);
                    runOnUiThread(() -> {
                        hideBusy();
                        toast(getString(R.string.cloud_export_failed) + ": " + msg);
                    });
                }
            });
            return;
        }
        if (requestCode == REQ_SCAN) {
            File captured = pendingCameraFile;
            pendingCameraFile = null;
            if (resultCode == RESULT_OK && captured != null && captured.isFile() && captured.length() > 0) {
                scanPages.add(captured);
                askAddAnotherPage();
            } else {
                if (captured != null) {
                    //noinspection ResultOfMethodCallIgnored
                    captured.delete();
                }
                if (!scanPages.isEmpty()) {
                    askAddAnotherPage();
                } else {
                    toast(getString(R.string.scan_cancelled));
                }
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions,
                                           @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_CAMERA_PERMISSION) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                launchCamera();
            } else {
                toast(getString(R.string.camera_permission_needed));
            }
        }
    }

    private void showBusy(String text) {
        if (progressText != null) progressText.setText(text);
        if (progressOverlay != null) progressOverlay.setVisibility(View.VISIBLE);
    }

    private void hideBusy() {
        if (progressOverlay != null) progressOverlay.setVisibility(View.GONE);
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    private static String message(Throwable t) {
        String m = t == null ? null : t.getMessage();
        return (m == null || m.isEmpty()) ? (t == null ? "Unknown error" : t.getClass().getSimpleName()) : m;
    }

    @Override
    protected void onDestroy() {
        io.shutdownNow();
        super.onDestroy();
    }
}
