package com.pdfop.app;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.StyleSpan;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.ArrayAdapter;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupMenu;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.recyclerview.widget.GridLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.google.android.gms.tasks.Tasks;
import com.google.android.material.bottomsheet.BottomSheetDialog;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.button.MaterialButton;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Native PDF viewer and ink annotation editor. */
public class ViewerActivity extends AppCompatActivity {
    public static final String EXTRA_DOC_ID = "doc_id";
    public static final String EXTRA_TOOL = "tool";

    private static final String[] TOOL_IDS = {
            "pan", "pen", "highlight", "eraser", "text", "editText", "image"
    };
    private static final String[] COLORS = {
            "#111827", "#2563EB", "#DC2626", "#059669", "#F59E0B", "#7C3AED", "#DB2777"
    };
    private static final float[] PEN_WIDTHS = {1.5f, 2.5f, 4.5f};
    private static final float[] HIGHLIGHT_WIDTHS = {8f, 14f, 22f};
    private static final float[] ERASER_WIDTHS = {8f, 14f, 24f};

    private PdfStudioApplication app;
    private LibraryRepository repo;
    private String docId;
    private Document doc;
    private File file;
    private long loadedStamp;

    private PdfCanvasView canvas;
    private TextView titleView;
    private TextView pageIndicator;
    private TextView progressText;
    private View progressOverlay;
    private View optionsBar;
    private HorizontalScrollView optionsScroll;
    private LinearLayout optionsContent;
    private Runnable optionsFadeUpdate;
    private LinearLayout toolBar;
    private final Map<String, View> toolViews = new HashMap<>();
    private View undoView;
    private View redoView;
    private String currentTool = "pan";

    private boolean dirty;
    private boolean saving;
    private final List<Runnable> pendingAfterSave = new ArrayList<>();
    private int annotationRevision;

    private BottomSheetDialog pagesSheet;
    private PagesAdapter pagesAdapter;

    private JSONArray textElements = new JSONArray();
    private JSONArray imageElements = new JSONArray();
    private String contentKey = "";
    private volatile int contentToken;
    private int contentLoadedToken = -1;
    private String pendingTapKind;
    private int pendingTapPage = -1;
    private float pendingTapX;
    private float pendingTapY;
    private String pendingImageOpJson;
    private int pendingImageOpPage = -1;
    private String pendingTool;
    private TextToSpeech tts;
    private boolean ttsReady;
    private boolean ttsSpeaking;
    private String pendingReadText;
    private Bitmap pendingSignatureBitmap;

    private final ActivityResultLauncher<String> signatureImagePickerLauncher =
            registerForActivityResult(new ActivityResultContracts.GetContent(), uri -> {
                if (uri == null) return;
                try (InputStream in = getContentResolver().openInputStream(uri)) {
                    Bitmap bmp = BitmapFactory.decodeStream(in);
                    if (bmp == null) {
                        toast(getString(R.string.image_pick_failed));
                        return;
                    }
                    stampSignature(bmp);
                } catch (Throwable t) {
                    toast(getString(R.string.image_pick_failed));
                }
            });

    private final ActivityResultLauncher<String[]> unprotectPicker =
            registerForActivityResult(new ActivityResultContracts.OpenDocument(), uri -> {
                if (uri != null) promptUnprotect(uri);
            });

    private final ActivityResultLauncher<String> imagePickerLauncher =
            registerForActivityResult(new ActivityResultContracts.GetContent(), uri -> {
                if (uri == null) {
                    pendingImageOpJson = null;
                    pendingImageOpPage = -1;
                    return;
                }
                handleReplacementImage(uri);
            });

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable autoSaveRunnable = () -> {
        if (dirty && !saving && !isFinishing() && !isDestroyed()) saveThen(false, null);
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        Themes.applyOverlay(this);
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_viewer);
        Themes.applyWindow(this);
        GlassUI.install(this);
        GlassUI.enhanceTree(findViewById(android.R.id.content));

        app = PdfStudioApplication.get(this);
        repo = app.getRepository();
        docId = getIntent().getStringExtra(EXTRA_DOC_ID);
        pendingTool = getIntent().getStringExtra(EXTRA_TOOL);
        doc = repo.get(docId);
        file = repo.getFile(docId);
        if (doc == null || file == null || !file.isFile()) {
            toast(getString(R.string.open_failed));
            finish();
            return;
        }

        titleView = findViewById(R.id.viewer_title);
        pageIndicator = findViewById(R.id.page_indicator);
        progressOverlay = findViewById(R.id.viewer_progress);
        progressText = findViewById(R.id.viewer_progress_text);
        optionsBar = findViewById(R.id.options_bar);
        optionsScroll = findViewById(R.id.options_scroll);
        optionsContent = findViewById(R.id.options_content);
        toolBar = findViewById(R.id.tool_bar);
        optionsFadeUpdate = setupToolFade(optionsScroll);
        HorizontalScrollView toolScroll = findViewById(R.id.tool_scroll);
        if (toolScroll != null) {
            toolScroll.setClipToOutline(true);
            setupToolFade(toolScroll);
        }
        canvas = findViewById(R.id.pdf_canvas);
        updateTitle();

        canvas.setListener(new PdfCanvasView.Listener() {
            @Override
            public void onPageChanged(int pageIndex, int pageCount) {
                updatePageIndicator();
                if (pagesAdapter != null) pagesAdapter.notifyDataSetChanged();
                loadPageContentData();
            }

            @Override
            public void onAnnotationsChanged() {
                annotationRevision++;
                dirty = true;
                updateTitle();
                updateToolStates();
                scheduleAutoSave();
            }

            @Override
            public void onAddTextNote(float x, float y) {
                showTextNoteDialog(null, x, y);
            }

            @Override
            public void onEditTextNote(PdfCanvasView.Annotation annotation) {
                showTextNoteDialog(annotation, 0f, 0f);
            }

            @Override
            public void onEditTextTap(float x, float y) {
                handleEditTextTap(x, y);
            }

            @Override
            public void onImageTap(float x, float y) {
                handleImageTap(x, y);
            }
        });

        findViewById(R.id.btn_back).setOnClickListener(v -> handleBack());
        findViewById(R.id.btn_search).setOnClickListener(v -> showSearchSheet());
        findViewById(R.id.btn_pages).setOnClickListener(v -> showPagesSheet());
        findViewById(R.id.btn_more).setOnClickListener(this::showMoreMenu);
        findViewById(R.id.btn_save).setOnClickListener(v -> {
            if (!dirty) {
                toast(getString(R.string.document_saved));
                return;
            }
            saveThen(true, () -> {
                updateTitle();
                toast(getString(R.string.document_saved));
            });
        });
        findViewById(R.id.btn_editor).setOnClickListener(v -> openFullEditor());
        pageIndicator.setOnClickListener(v -> showPagesSheet());

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleBack();
            }
        });

        buildToolBar();
        selectTool("pan");
        openDocument(0);
        UpdateManager.autoCheck(this);
    }

    /* ------------------------------------------------------------------ */
    /* Loading and saving                                                 */
    /* ------------------------------------------------------------------ */

    private void openDocument(int targetPage) {
        contentKey = "";
        contentLoadedToken = -1;
        pendingTapKind = null;
        pendingTapPage = -1;
        final int openToken = ++contentToken;
        textElements = new JSONArray();
        imageElements = new JSONArray();
        if (canvas != null) canvas.setPageTextRects(null);
        showProgress(getString(R.string.loading));
        final File source = file;
        io.execute(() -> {
            String json = "[]";
            try {
                json = app.getEngine().readAnnotations(source);
            } catch (Throwable ignored) {
            }
            final String annotationsJson = json;
            runOnUiThread(() -> {
                if (openToken != contentToken || isFinishing() || isDestroyed()) return;
                boolean ok = canvas.openDocument(source);
                hideProgress();
                if (!ok) {
                    toast(getString(R.string.open_failed));
                    finish();
                    return;
                }
                canvas.loadAnnotationsJson(annotationsJson);
                loadedStamp = source.lastModified();
                dirty = false;
                annotationRevision = 0;
                updateTitle();
                if (targetPage > 0) {
                    canvas.goToPage(Math.min(targetPage, canvas.getPageCount() - 1));
                }
                updatePageIndicator();
                updateToolStates();
                updateOptionsBar();
                loadPageContentData();
                if (pendingTool != null) {
                    String tool = pendingTool;
                    pendingTool = null;
                    handler.post(() -> {
                        if (!isFinishing() && !isDestroyed()) dispatchTool(tool);
                    });
                }
            });
        });
    }

    private void saveThen(boolean showUi, Runnable onSaved) {
        if (!dirty) {
            if (onSaved != null) onSaved.run();
            return;
        }
        if (onSaved != null) pendingAfterSave.add(onSaved);
        if (saving) {
            if (showUi) showProgress(getString(R.string.saving));
            return;
        }
        saving = true;
        final int rev = annotationRevision;
        final String json = canvas.annotationsJson();
        final File source = file;
        if (showUi) showProgress(getString(R.string.saving));
        io.execute(() -> {
            File tmp = null;
            try {
                tmp = new File(getCacheDir(), "annotations_" + System.nanoTime() + ".pdf");
                app.getEngine().saveAnnotations(source, tmp, json);
                repo.replaceFile(docId, tmp);
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
                tmp = null;
                runOnUiThread(() -> {
                    saving = false;
                    if (annotationRevision == rev) dirty = false;
                    loadedStamp = source.lastModified();
                    doc = repo.get(docId);
                    updateTitle();
                    if (showUi) hideProgress();
                    if (annotationRevision != rev && dirty) {
                        // Newer edits arrived while saving; persist them before running
                        // any queued actions so those actions see the latest document.
                        saveThen(false, null);
                        return;
                    }
                    List<Runnable> actions = new ArrayList<>(pendingAfterSave);
                    pendingAfterSave.clear();
                    for (Runnable action : actions) {
                        action.run();
                    }
                    if (annotationRevision != rev && dirty) scheduleAutoSave();
                });
            } catch (Throwable t) {
                final String msg = message(t);
                if (tmp != null) {
                    //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
                }
                runOnUiThread(() -> {
                    saving = false;
                    pendingAfterSave.clear();
                    if (showUi) hideProgress();
                    toast(getString(R.string.save_failed) + ": " + msg);
                });
            }
        });
    }

    private void scheduleAutoSave() {
        handler.removeCallbacks(autoSaveRunnable);
        handler.postDelayed(autoSaveRunnable, 1800);
    }

    private void handleBack() {
        if (!dirty) {
            finish();
            return;
        }
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.save_changes_title)
                .setMessage(R.string.save_changes_message)
                .setPositiveButton(R.string.save, (dialog, which) -> saveThen(true, this::finish))
                .setNegativeButton(R.string.discard, (dialog, which) -> {
                    dirty = false;
                    finish();
                })
                .setNeutralButton(R.string.cancel, null)
                , this);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (file != null && file.isFile() && loadedStamp > 0
                && file.lastModified() != loadedStamp && !dirty && !saving) {
            openDocument(canvas.getCurrentPage());
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        handler.removeCallbacks(autoSaveRunnable);
        if (dirty && !saving && !isFinishing()) saveThen(false, null);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception ignored) {
            }
            tts = null;
        }
        io.shutdown();
        super.onDestroy();
    }

    /* ------------------------------------------------------------------ */
    /* Toolbar and options                                                */
    /* ------------------------------------------------------------------ */

    /**
     * Fade the trailing edge of the scrolling tool strip into the bar surface
     * when more tools sit off-screen, so the next item never reads as clipped.
     */
    private Runnable setupToolFade(HorizontalScrollView scroll) {
        int surface = Themes.color(this, R.attr.pdfSurface);
        int rgb = surface & 0x00FFFFFF;
        GradientDrawable fade = new GradientDrawable(
                GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{Color.TRANSPARENT, Color.TRANSPARENT,
                        (140 << 24) | rgb, (216 << 24) | rgb,
                        (250 << 24) | rgb, (255 << 24) | rgb});
        fade.setShape(GradientDrawable.RECTANGLE);
        fade.setGradientType(GradientDrawable.LINEAR_GRADIENT);
        float corner = 28f * getResources().getDisplayMetrics().density;
        fade.setCornerRadii(new float[]{0f, 0f, corner, corner,
                corner, corner, 0f, 0f});
        fade.setColors(new int[]{Color.TRANSPARENT, Color.TRANSPARENT,
                        (140 << 24) | rgb, (216 << 24) | rgb,
                        (250 << 24) | rgb, (255 << 24) | rgb},
                new float[]{0f, 0.936f, 0.946f, 0.962f, 0.982f, 1f});
        Runnable update = () -> {
            boolean needed = scroll.canScrollHorizontally(1);
            Drawable current = scroll.getForeground();
            if (needed) {
                if (current != fade) scroll.setForeground(fade);
            } else if (current == fade) {
                scroll.setForeground(null);
            }
        };
        scroll.setOnScrollChangeListener((v, scrollX, scrollY, oldScrollX, oldScrollY)
                -> update.run());
        scroll.post(update);
        return update;
    }

    private void buildToolBar() {
        toolBar.removeAllViews();
        toolViews.clear();
        LayoutInflater inflater = LayoutInflater.from(this);
        addToolButton(inflater, "pan", R.string.tool_pan, R.drawable.ic_pan);
        addToolButton(inflater, "pen", R.string.tool_pen, R.drawable.ic_draw);
        addToolButton(inflater, "highlight", R.string.tool_highlighter, R.drawable.ic_highlight);
        addToolButton(inflater, "eraser", R.string.tool_eraser, R.drawable.ic_eraser);
        addToolButton(inflater, "text", R.string.tool_text, R.drawable.ic_text);
        addToolButton(inflater, "editText", R.string.edit_pdf_text, R.drawable.ic_edit_text);
        addToolButton(inflater, "image", R.string.tool_image, R.drawable.ic_edit_image);
        undoView = addActionButton(inflater, R.string.undo, R.drawable.ic_undo, v -> canvas.undo());
        redoView = addActionButton(inflater, R.string.redo, R.drawable.ic_redo, v -> canvas.redo());
    }

    private void addToolButton(LayoutInflater inflater, String id, int labelRes, int iconRes) {
        View item = inflater.inflate(R.layout.item_viewer_tool, toolBar, false);
        GlassUI.enhanceTree(item);
        ImageView icon = item.findViewById(R.id.tool_icon);
        TextView label = item.findViewById(R.id.tool_label);
        icon.setImageResource(iconRes);
        label.setText(labelRes);
        item.setOnClickListener(v -> selectTool(id));
        toolBar.addView(item);
        toolViews.put(id, item);
    }

    private View addActionButton(LayoutInflater inflater, int labelRes, int iconRes,
                                 View.OnClickListener click) {
        View item = inflater.inflate(R.layout.item_viewer_tool, toolBar, false);
        GlassUI.enhanceTree(item);
        ImageView icon = item.findViewById(R.id.tool_icon);
        TextView label = item.findViewById(R.id.tool_label);
        icon.setImageResource(iconRes);
        label.setText(labelRes);
        item.setOnClickListener(click);
        toolBar.addView(item);
        return item;
    }

    private void selectTool(String id) {
        currentTool = id;
        canvas.setTool(id);
        updateToolStates();
        updateOptionsBar();
        if (needsPageContent()) loadPageContentData();
    }

    private boolean needsPageContent() {
        return "highlight".equals(currentTool) || "editText".equals(currentTool)
                || "image".equals(currentTool);
    }

    private void updateToolStates() {
        int ink = Themes.color(this, R.attr.pdfInk);
        int blue = Themes.color(this, R.attr.pdfBrand);
        for (String id : TOOL_IDS) {
            View item = toolViews.get(id);
            if (item == null) continue;
            boolean selected = id.equals(currentTool);
            GlassUI.enhanceTree(item);
            GlassUI.setSelectedGlass(item, selected);
            ImageView icon = item.findViewById(R.id.tool_icon);
            TextView label = item.findViewById(R.id.tool_label);
            icon.setImageTintList(ColorStateList.valueOf(selected ? blue : ink));
            label.setTextColor(selected ? blue : ink);
        }
        styleHistoryButton(undoView, canvas.canUndo(), ink);
        styleHistoryButton(redoView, canvas.canRedo(), ink);
    }

    private void styleHistoryButton(View item, boolean enabled, int ink) {
        if (item == null) return;
        item.setEnabled(enabled);
        item.setAlpha(enabled ? 1f : 0.35f);
        ImageView icon = item.findViewById(R.id.tool_icon);
        TextView label = item.findViewById(R.id.tool_label);
        icon.setImageTintList(ColorStateList.valueOf(ink));
        label.setTextColor(ink);
    }

    private void updateOptionsBar() {
        if ("pan".equals(currentTool)) {
            optionsBar.setVisibility(View.GONE);
            return;
        }
        optionsBar.setVisibility(View.VISIBLE);
        optionsContent.removeAllViews();
        if (optionsFadeUpdate != null) optionsScroll.post(optionsFadeUpdate);

        if ("editText".equals(currentTool) || "image".equals(currentTool)) {
            TextView hint = new TextView(this);
            hint.setText("editText".equals(currentTool)
                    ? R.string.tap_text_hint : R.string.tap_image_hint);
            hint.setTextSize(13f);
            hint.setTextColor(Themes.color(this, R.attr.pdfInkMuted));
            int padV = FormatUtils.dp(this, 6);
            hint.setPadding(FormatUtils.dp(this, 6), padV, FormatUtils.dp(this, 6), padV);
            optionsContent.addView(hint);
            if (optionsFadeUpdate != null) optionsScroll.post(optionsFadeUpdate);
            return;
        }

        if (!"eraser".equals(currentTool)) {
            int selectedColor;
            if ("highlight".equals(currentTool)) selectedColor = canvas.getHighlightColor();
            else if ("text".equals(currentTool)) selectedColor = canvas.getTextColor();
            else selectedColor = canvas.getPenColor();
            for (String hex : COLORS) {
                final int color = Color.parseColor(hex);
                optionsContent.addView(makeSwatch(color, color == selectedColor, () -> {
                    if ("highlight".equals(currentTool)) canvas.setHighlightColor(color);
                    else if ("text".equals(currentTool)) canvas.setTextColor(color);
                    else canvas.setPenColor(color);
                    updateOptionsBar();
                }));
            }
            addOptionDivider();
        }

        if ("pen".equals(currentTool)) {
            addWidthOptions(PEN_WIDTHS,
                    new int[]{R.string.size_thin, R.string.size_medium, R.string.size_thick},
                    canvas.getPenWidth(), w -> {
                        canvas.setPenWidth(w);
                        updateOptionsBar();
                    });
        } else if ("highlight".equals(currentTool)) {
            addWidthOptions(HIGHLIGHT_WIDTHS,
                    new int[]{R.string.size_thin, R.string.size_medium, R.string.size_thick},
                    canvas.getHighlightWidth(), w -> {
                        canvas.setHighlightWidth(w);
                        updateOptionsBar();
                    });
        } else if ("eraser".equals(currentTool)) {
            addWidthOptions(ERASER_WIDTHS,
                    new int[]{R.string.size_small, R.string.size_medium, R.string.size_large},
                    canvas.getEraserWidth(), w -> {
                        canvas.setEraserWidth(w);
                        updateOptionsBar();
                    });
        }
        if (optionsFadeUpdate != null) optionsScroll.post(optionsFadeUpdate);
    }

    private View makeSwatch(int color, boolean selected, Runnable onClick) {
        FrameLayout frame = new FrameLayout(this);
        int size = FormatUtils.dp(this, 36);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(size, size);
        lp.setMarginEnd(FormatUtils.dp(this, 4));
        frame.setLayoutParams(lp);
        GlassUI.enhance(frame, LiquidGlassDrawable.STYLE_SWATCH);
        GlassUI.setSelectedGlass(frame, selected);
        int pad = FormatUtils.dp(this, 4);
        frame.setPadding(pad, pad, pad, pad);
        View dot = new View(this);
        GradientDrawable gd = new GradientDrawable();
        gd.setShape(GradientDrawable.OVAL);
        gd.setColor(color);
        dot.setBackground(gd);
        frame.addView(dot, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        frame.setOnClickListener(v -> onClick.run());
        return frame;
    }

    private void addOptionDivider() {
        View divider = new View(this);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                FormatUtils.dp(this, 1), FormatUtils.dp(this, 24));
        lp.setMarginStart(FormatUtils.dp(this, 4));
        lp.setMarginEnd(FormatUtils.dp(this, 10));
        divider.setLayoutParams(lp);
        divider.setBackgroundColor(Themes.color(this, R.attr.pdfDivider));
        optionsContent.addView(divider);
    }

    private interface FloatConsumer {
        void accept(float value);
    }

    private void addWidthOptions(float[] widths, int[] labels, float selectedWidth,
                                 FloatConsumer onPick) {
        for (int i = 0; i < widths.length; i++) {
            final float width = widths[i];
            boolean selected = Math.abs(width - selectedWidth) < 0.01f;
            TextView pill = new TextView(this);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.setMarginEnd(FormatUtils.dp(this, 8));
            pill.setLayoutParams(lp);
            int padH = FormatUtils.dp(this, 12);
            int padV = FormatUtils.dp(this, 6);
            pill.setPadding(padH, padV, padH, padV);
            pill.setText(labels[i]);
            pill.setTextSize(13f);
            pill.setTextColor(selected ? Themes.color(this, R.attr.pdfBrand) : Themes.color(this, R.attr.pdfInk));
            GlassUI.enhance(pill, LiquidGlassDrawable.STYLE_PILL);
            GlassUI.setSelectedGlass(pill, selected);
            pill.setOnClickListener(v -> onPick.accept(width));
            optionsContent.addView(pill);
        }
    }

    private void updatePageIndicator() {
        int count = canvas.getPageCount();
        if (count <= 0) {
            pageIndicator.setVisibility(View.GONE);
            return;
        }
        pageIndicator.setVisibility(View.VISIBLE);
        pageIndicator.setText(getString(R.string.page_of, canvas.getCurrentPage() + 1, count));
    }

    /* ------------------------------------------------------------------ */
    /* Pages sheet and page operations                                    */
    /* ------------------------------------------------------------------ */

    private void showPagesSheet() {
        if (canvas.getPageCount() <= 0) return;
        pagesSheet = new BottomSheetDialog(this);
        View view = LayoutInflater.from(this).inflate(R.layout.sheet_pages, null);
        pagesSheet.setContentView(view);
        RecyclerView recycler = view.findViewById(R.id.pages_recycler);
        recycler.setLayoutManager(new GridLayoutManager(this, 3));
        pagesAdapter = new PagesAdapter();
        recycler.setAdapter(pagesAdapter);
        TextView actionsBtn = view.findViewById(R.id.btn_page_actions);
        actionsBtn.setOnClickListener(this::showPageActionsMenu);
        pagesSheet.setOnDismissListener(dialog -> {
            pagesSheet = null;
            pagesAdapter = null;
        });
        GlassUI.enhanceTree(view);
        pagesSheet.show();
        GlassUI.styleSheet(pagesSheet, this, view);
    }

    private class PagesAdapter extends RecyclerView.Adapter<PagesAdapter.Holder> {
        @NonNull
        @Override
        public Holder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
            View v = LayoutInflater.from(parent.getContext())
                    .inflate(R.layout.item_page_thumb, parent, false);
            GlassUI.enhanceTree(v);
            return new Holder(v);
        }

        @Override
        public void onBindViewHolder(@NonNull Holder holder, int position) {
            boolean selected = position == canvas.getCurrentPage();
            GlassUI.setSelectedGlass(holder.card, selected);
            holder.number.setText(String.valueOf(position + 1));
            holder.number.setTextColor(selected
                    ? Themes.color(ViewerActivity.this, R.attr.pdfBrand)
                    : Themes.color(ViewerActivity.this, R.attr.pdfInkMuted));
            String key = docId + ":" + doc.modifiedAt + ":" + position;
            ThumbnailLoader.loadPage(file, position, key, holder.thumb);
            holder.itemView.setOnClickListener(v -> {
                if (pagesSheet != null) pagesSheet.dismiss();
                canvas.goToPage(position);
                updatePageIndicator();
            });
        }

        @Override
        public int getItemCount() {
            return canvas.getPageCount();
        }

        class Holder extends RecyclerView.ViewHolder {
            final FrameLayout card;
            final ImageView thumb;
            final TextView number;

            Holder(@NonNull View itemView) {
                super(itemView);
                card = itemView.findViewById(R.id.page_card);
                thumb = itemView.findViewById(R.id.page_thumb);
                number = itemView.findViewById(R.id.page_number);
            }
        }
    }

    private void showPageActionsMenu(View anchor) {
        final int pageIndex = canvas.getCurrentPage();
        final int count = canvas.getPageCount();
        PopupMenu popup = new PopupMenu(this, anchor);
        popup.getMenu().add(0, 1, 0, R.string.rotate_left).setIcon(R.drawable.ic_rotate_left);
        popup.getMenu().add(0, 2, 1, R.string.rotate_right).setIcon(R.drawable.ic_rotate_right);
        popup.getMenu().add(0, 3, 2, R.string.move_left).setIcon(R.drawable.ic_arrow_back);
        popup.getMenu().add(0, 4, 3, R.string.move_right).setIcon(R.drawable.ic_arrow_forward);
        popup.getMenu().add(0, 5, 4, R.string.duplicate_page).setIcon(R.drawable.ic_copy);
        popup.getMenu().add(0, 6, 5, R.string.add_blank_page).setIcon(R.drawable.ic_add_page);
        popup.getMenu().add(0, 7, 6, R.string.delete_page).setIcon(R.drawable.ic_delete);
        popup.getMenu().findItem(3).setEnabled(pageIndex > 0);
        popup.getMenu().findItem(4).setEnabled(pageIndex < count - 1);
        popup.getMenu().findItem(7).setEnabled(count > 1);
        popup.setOnMenuItemClickListener(item -> {
            switch (item.getItemId()) {
                case 1:
                    applyPageOp("rotate_left", pageIndex);
                    return true;
                case 2:
                    applyPageOp("rotate_right", pageIndex);
                    return true;
                case 3:
                    applyPageOp("move_left", pageIndex);
                    return true;
                case 4:
                    applyPageOp("move_right", pageIndex);
                    return true;
                case 5:
                    applyPageOp("duplicate", pageIndex);
                    return true;
                case 6:
                    applyPageOp("add_blank_after", pageIndex);
                    return true;
                case 7:
                    confirmDeletePage(pageIndex);
                    return true;
                default:
                    return false;
            }
        });
        popup.show();
    }

    private void confirmDeletePage(int pageIndex) {
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.delete_page_confirm_title)
                .setMessage(getString(R.string.delete_page_confirm_message, pageIndex + 1))
                .setPositiveButton(R.string.delete, (dialog, which) -> applyPageOp("delete", pageIndex))
                .setNegativeButton(R.string.cancel, null)
                , this);
    }

    private void applyPageOp(String op, int pageIndex) {
        saveThen(true, () -> {
            showProgress(getString(R.string.loading));
            final File source = file;
            io.execute(() -> {
                File tmp = null;
                try {
                    tmp = new File(getCacheDir(), "pageop_" + System.nanoTime() + ".pdf");
                    int newCount = app.getEngine().applyPageOp(source, tmp, op, pageIndex);
                    repo.replaceFile(docId, tmp);
                    //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
                    tmp = null;
                    final int count = newCount;
                    runOnUiThread(() -> {
                        hideProgress();
                        if (isFinishing() || isDestroyed()) return;
                        int target;
                        switch (op) {
                            case "delete":
                                target = Math.min(pageIndex, Math.max(0, count - 1));
                                break;
                            case "move_left":
                                target = Math.max(0, pageIndex - 1);
                                break;
                            case "move_right":
                                target = Math.min(Math.max(0, count - 1), pageIndex + 1);
                                break;
                            case "add_blank_after":
                                target = Math.min(Math.max(0, count - 1), pageIndex + 1);
                                break;
                            case "add_blank_end":
                                target = Math.max(0, count - 1);
                                break;
                            default:
                                target = Math.min(pageIndex, Math.max(0, count - 1));
                                break;
                        }
                        doc = repo.get(docId);
                        openDocument(target);
                        if (pagesAdapter != null) pagesAdapter.notifyDataSetChanged();
                    });
                } catch (Throwable t) {
                    final String msg = message(t);
                    if (tmp != null) {
                        //noinspection ResultOfMethodCallIgnored
                        tmp.delete();
                    }
                    runOnUiThread(() -> {
                        hideProgress();
                        toast(getString(R.string.page_op_failed) + ": " + msg);
                    });
                }
            });
        });
    }

    /* ------------------------------------------------------------------ */
    /* Search                                                             */
    /* ------------------------------------------------------------------ */

    private void showSearchSheet() {
        BottomSheetDialog sheet = new BottomSheetDialog(this);
        View view = LayoutInflater.from(this).inflate(R.layout.sheet_search, null);
        sheet.setContentView(view);
        EditText input = view.findViewById(R.id.search_doc_input);
        TextView searchBtn = view.findViewById(R.id.btn_do_search);
        TextView status = view.findViewById(R.id.search_status);
        LinearLayout results = view.findViewById(R.id.search_results);
        Runnable doSearch = () -> {
            String query = input.getText().toString().trim();
            if (query.isEmpty()) return;
            hideKeyboard(input);
            status.setText(R.string.searching);
            results.removeAllViews();
            final File source = file;
            io.execute(() -> {
                List<String> pages;
                try {
                    pages = app.getEngine().extractText(source);
                } catch (Throwable t) {
                    pages = new ArrayList<>();
                }
                final List<String> extracted = pages;
                runOnUiThread(() -> {
                    if (sheet.isShowing()) {
                        populateSearchResults(extracted, query, status, results, sheet);
                    }
                });
            });
        };
        searchBtn.setOnClickListener(v -> doSearch.run());
        input.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_SEARCH) {
                doSearch.run();
                return true;
            }
            return false;
        });
        GlassUI.enhanceTree(view);
        sheet.show();
        GlassUI.styleSheet(sheet, this, view);
        input.requestFocus();
    }

    private void populateSearchResults(List<String> pages, String query, TextView status,
                                       LinearLayout results, BottomSheetDialog sheet) {
        String needle = query.toLowerCase(Locale.ROOT);
        List<int[]> matches = new ArrayList<>();
        List<String> snippets = new ArrayList<>();
        for (int p = 0; p < pages.size() && matches.size() < 80; p++) {
            String text = pages.get(p);
            if (text == null) continue;
            String lower = text.toLowerCase(Locale.ROOT);
            int from = 0;
            while (matches.size() < 80) {
                int idx = lower.indexOf(needle, from);
                if (idx < 0) break;
                matches.add(new int[]{p, idx});
                int start = Math.max(0, idx - 40);
                int end = Math.min(text.length(), idx + query.length() + 60);
                String snippet = text.substring(start, end).replace('\n', ' ').replace('\r', ' ').trim();
                if (start > 0) snippet = "…" + snippet;
                if (end < text.length()) snippet = snippet + "…";
                snippets.add(snippet);
                from = idx + Math.max(1, needle.length());
            }
        }
        if (matches.isEmpty()) {
            status.setText(R.string.no_results);
            return;
        }
        status.setText(matches.size() == 1
                ? getString(R.string.search_results_count_one)
                : getString(R.string.search_results_count, matches.size()));
        for (int i = 0; i < matches.size(); i++) {
            final int pageIndex = matches.get(i)[0];
            TextView row = new TextView(this);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.topMargin = FormatUtils.dp(this, 4);
            lp.bottomMargin = FormatUtils.dp(this, 4);
            row.setLayoutParams(lp);
            int pad = FormatUtils.dp(this, 10);
            row.setPadding(pad, pad, pad, pad);
            GlassUI.enhance(row, LiquidGlassDrawable.STYLE_ROW);
            String header = getString(R.string.search_result_page, pageIndex + 1);
            SpannableString span = new SpannableString(header + "\n" + snippets.get(i));
            span.setSpan(new StyleSpan(Typeface.BOLD), 0, header.length(),
                    Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            row.setText(span);
            row.setTextColor(Themes.color(this, R.attr.pdfInk));
            row.setTextSize(13f);
            row.setLineSpacing(0f, 1.15f);
            row.setOnClickListener(v -> {
                sheet.dismiss();
                canvas.goToPage(pageIndex);
                updatePageIndicator();
            });
            results.addView(row);
        }
    }

    private void hideKeyboard(View view) {
        InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (imm != null) imm.hideSoftInputFromWindow(view.getWindowToken(), 0);
    }

    /* ------------------------------------------------------------------ */
    /* More menu, export and share                                        */
    /* ------------------------------------------------------------------ */

    private void showMoreMenu(View anchor) {
        PopupMenu popup = new PopupMenu(this, anchor);
        popup.getMenuInflater().inflate(R.menu.menu_viewer, popup.getMenu());
        popup.setOnMenuItemClickListener(item -> {
            int id = item.getItemId();
            if (id == R.id.action_full_editor) {
                openFullEditor();
                return true;
            }
            if (id == R.id.action_save) {
                saveThen(true, () -> toast(getString(R.string.document_saved)));
                return true;
            }
            if (id == R.id.action_export) {
                exportPdf(doc.title + ".pdf");
                return true;
            }
            if (id == R.id.action_save_copy) {
                exportPdf(doc.title + " copy.pdf");
                return true;
            }
            if (id == R.id.action_share) {
                sharePdf();
                return true;
            }
            if (id == R.id.action_page_actions) {
                showPagesSheet();
                return true;
            }
            if (id == R.id.action_add_blank) {
                applyPageOp("add_blank_after", canvas.getCurrentPage());
                return true;
            }
            return false;
        });
        popup.show();
    }

    private void openFullEditor() {
        saveThen(true, () -> {
            ToolLauncher.launchWebEditor(this, docId, "editor", getString(R.string.full_editor));
        });
    }

    private void exportPdf(String fileName) {
        saveThen(true, () -> {
            showProgress(getString(R.string.exporting));
            final File source = file;
            final String name = FileSaver.sanitizeName(fileName);
            io.execute(() -> {
                try {
                    String saved = FileSaver.saveFileToDownloads(this, name, "application/pdf", source);
                    runOnUiThread(() -> {
                        hideProgress();
                        toast(getString(R.string.saved_to_path, saved));
                    });
                } catch (Throwable t) {
                    final String msg = message(t);
                    runOnUiThread(() -> {
                        hideProgress();
                        toast(getString(R.string.export_failed) + ": " + msg);
                    });
                }
            });
        });
    }

    private void sharePdf() {
        saveThen(true, () -> {
            showProgress(getString(R.string.exporting));
            final File source = file;
            final String title = doc.title;
            io.execute(() -> {
                try {
                    File cached = FileSaver.copyToCacheExport(this, source, title + ".pdf");
                    runOnUiThread(() -> {
                        hideProgress();
                        try {
                            FileSaver.shareFile(this, cached, "application/pdf", title);
                        } catch (Throwable t) {
                            toast(getString(R.string.export_failed));
                        }
                    });
                } catch (Throwable t) {
                    final String msg = message(t);
                    runOnUiThread(() -> {
                        hideProgress();
                        toast(getString(R.string.export_failed) + ": " + msg);
                    });
                }
            });
        });
    }

    /* ------------------------------------------------------------------ */
    /* Text notes                                                         */
    /* ------------------------------------------------------------------ */

    private void showTextNoteDialog(PdfCanvasView.Annotation existing, float x, float y) {
        EditText input = new EditText(this);
        input.setHint(R.string.text_note_hint);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        input.setMinLines(3);
        input.setGravity(Gravity.TOP | Gravity.START);
        if (existing != null) {
            input.setText(existing.text);
            input.setSelection(input.getText().length());
        }
        FrameLayout container = new FrameLayout(this);
        int padH = FormatUtils.dp(this, 20);
        int padV = FormatUtils.dp(this, 8);
        container.setPadding(padH, padV, padH, 0);
        container.addView(input, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(existing == null ? R.string.add_text_note : R.string.edit_text_note)
                .setView(container)
                .setPositiveButton(R.string.save, (dialog, which) -> {
                    String text = input.getText().toString().trim();
                    if (text.isEmpty()) return;
                    if (existing != null) canvas.updateTextNote(existing, text);
                    else canvas.addTextNote(x, y, text);
                })
                .setNegativeButton(R.string.cancel, null)
                , this);
    }

    /* ------------------------------------------------------------------ */
    /* Native PDF text and image editing                                  */
    /* ------------------------------------------------------------------ */

    private void loadPageContentData() {
        if (!needsPageContent()) return;
        final File source = file;
        if (source == null || canvas.getPageCount() <= 0) return;
        final int page = canvas.getCurrentPage();
        final String key = source.getAbsolutePath() + ":" + source.lastModified() + ":" + page;
        if (key.equals(contentKey)) {
            if (contentLoadedToken != contentToken) return;
            dispatchPendingTap(page);
            return;
        }
        contentKey = key;
        contentLoadedToken = -1;
        final int token = ++contentToken;
        textElements = new JSONArray();
        imageElements = new JSONArray();
        canvas.setPageTextRects(null);
        io.execute(() -> {
            if (token != contentToken) return;
            String contentJson = "{}";
            try {
                contentJson = app.getEngine().getPageContent(source, page);
            } catch (Throwable ignored) {
            }
            if (token != contentToken) return;
            final String cj = contentJson;
            runOnUiThread(() -> {
                if (token != contentToken || isFinishing() || isDestroyed()) return;
                if (page != canvas.getCurrentPage()) return;
                try {
                    JSONObject content = new JSONObject(cj);
                    JSONArray text = content.optJSONArray("text");
                    JSONArray images = content.optJSONArray("images");
                    textElements = text == null ? new JSONArray() : text;
                    imageElements = images == null ? new JSONArray() : images;
                } catch (Exception e) {
                    textElements = new JSONArray();
                    imageElements = new JSONArray();
                }
                List<float[]> rects = new ArrayList<>();
                for (int i = 0; i < textElements.length(); i++) {
                    JSONObject o = textElements.optJSONObject(i);
                    JSONArray r = o == null ? null : o.optJSONArray("rect");
                    if (r == null || r.length() < 4) continue;
                    double angle = o.optDouble("displayRot", o.optDouble("rot", 0));
                    float orientation = Math.abs(Math.cos(angle)) >= Math.abs(Math.sin(angle))
                            ? 0f : 1f;
                    rects.add(new float[]{
                            (float) r.optDouble(0, 0),
                            (float) r.optDouble(1, 0),
                            (float) r.optDouble(2, 0),
                            (float) r.optDouble(3, 0),
                            orientation
                    });
                }
                canvas.setPageTextRects(rects);
                contentLoadedToken = token;
                dispatchPendingTap(page);
            });
        });
    }

    private void dispatchPendingTap(int page) {
        if (pendingTapKind == null || pendingTapPage != page) return;
        final String kind = pendingTapKind;
        final float x = pendingTapX;
        final float y = pendingTapY;
        pendingTapKind = null;
        pendingTapPage = -1;
        handler.post(() -> {
            if (isFinishing() || isDestroyed() || canvas.getCurrentPage() != page) return;
            if ("editText".equals(kind)) handleEditTextTap(x, y);
            else handleImageTap(x, y);
        });
    }

    private void queuePendingTap(String kind, float x, float y) {
        pendingTapKind = kind;
        pendingTapPage = canvas.getCurrentPage();
        pendingTapX = x;
        pendingTapY = y;
        loadPageContentData();
    }

    private static boolean rectContains(JSONArray rect, float x, float y, float pad) {
        if (rect == null || rect.length() < 4) return false;
        float left = (float) Math.min(rect.optDouble(0, 0), rect.optDouble(2, 0));
        float right = (float) Math.max(rect.optDouble(0, 0), rect.optDouble(2, 0));
        float bottom = (float) Math.min(rect.optDouble(1, 0), rect.optDouble(3, 0));
        float top = (float) Math.max(rect.optDouble(1, 0), rect.optDouble(3, 0));
        return x >= left - pad && x <= right + pad && y >= bottom - pad && y <= top + pad;
    }

    private JSONObject findTextElement(float x, float y) {
        JSONObject best = null;
        double bestArea = Double.MAX_VALUE;
        for (int i = 0; i < textElements.length(); i++) {
            JSONObject o = textElements.optJSONObject(i);
            if (o == null) continue;
            JSONArray r = o.optJSONArray("rect");
            if (!rectContains(r, x, y, 2f)) continue;
            double area = Math.abs(r.optDouble(2, 0) - r.optDouble(0, 0))
                    * Math.abs(r.optDouble(3, 0) - r.optDouble(1, 0));
            if (area < bestArea) {
                bestArea = area;
                best = o;
            }
        }
        return best;
    }

    private JSONObject findImageElement(float x, float y) {
        for (int i = imageElements.length() - 1; i >= 0; i--) {
            JSONObject o = imageElements.optJSONObject(i);
            if (o == null) continue;
            if (rectContains(o.optJSONArray("rect"), x, y, 1f)) return o;
        }
        return null;
    }

    private void handleEditTextTap(float x, float y) {
        if (contentLoadedToken != contentToken) {
            queuePendingTap("editText", x, y);
            return;
        }
        JSONObject element = findTextElement(x, y);
        if (element == null) {
            showTextNoteDialog(null, x, y);
            return;
        }
        showPdfTextEditor(element);
    }

    private void showPdfTextEditor(JSONObject element) {
        final String original = element.optString("text", "");
        EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        input.setMinLines(2);
        input.setGravity(Gravity.TOP | Gravity.START);
        input.setText(original);
        input.setSelection(input.getText().length());
        FrameLayout container = new FrameLayout(this);
        int padH = FormatUtils.dp(this, 20);
        int padV = FormatUtils.dp(this, 8);
        container.setPadding(padH, padV, padH, 0);
        container.addView(input, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.edit_pdf_text)
                .setView(container)
                .setPositiveButton(R.string.save, (dialog, which) -> {
                    String text = input.getText().toString();
                    if (text.trim().isEmpty()) {
                        applyPdfTextEdit(element, "", true);
                    } else if (!text.equals(original)) {
                        applyPdfTextEdit(element, text, false);
                    }
                })
                .setNeutralButton(R.string.remove_text, (dialog, which) ->
                        applyPdfTextEdit(element, "", true))
                .setNegativeButton(R.string.cancel, null)
                , this);
    }

    private void applyPdfTextEdit(JSONObject element, String newText, boolean removed) {
        final String elementJson = element.toString();
        final String optsJson;
        try {
            JSONObject opts = new JSONObject();
            // Keep the element's original font size; only pass formatting that was
            // explicitly present so the bridge preserves the PDF's own text size.
            opts.put("color", element.optString("color", "#111827"));
            opts.put("family", element.optString("family", "sans"));
            opts.put("bold", element.optBoolean("bold", false));
            opts.put("italic", element.optBoolean("italic", false));
            optsJson = opts.toString();
        } catch (Exception e) {
            toast(getString(R.string.text_edit_failed));
            return;
        }
        final int pageIndex = canvas.getCurrentPage();
        saveThen(true, () -> {
            showProgress(getString(R.string.loading));
            final File source = file;
            io.execute(() -> {
                File tmp = null;
                try {
                    tmp = new File(getCacheDir(), "textedit_" + System.nanoTime() + ".pdf");
                    app.getEngine().applyTextEdit(source, tmp, pageIndex, elementJson, newText, optsJson);
                    repo.replaceFile(docId, tmp);
                    //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
                    tmp = null;
                    runOnUiThread(() -> {
                        hideProgress();
                        if (isFinishing() || isDestroyed()) return;
                        doc = repo.get(docId);
                        openDocument(pageIndex);
                        toast(getString(removed ? R.string.text_removed : R.string.text_updated));
                    });
                } catch (Throwable t) {
                    final String msg = message(t);
                    if (tmp != null) {
                        //noinspection ResultOfMethodCallIgnored
                        tmp.delete();
                    }
                    runOnUiThread(() -> {
                        hideProgress();
                        toast(getString(R.string.text_edit_failed) + ": " + msg);
                    });
                }
            });
        });
    }

    private void handleImageTap(float x, float y) {
        if (contentLoadedToken != contentToken) {
            queuePendingTap("image", x, y);
            return;
        }
        JSONObject element = findImageElement(x, y);
        if (element == null) {
            toast(getString(imageElements.length() == 0
                    ? R.string.no_images_on_page : R.string.tap_image_hint));
            return;
        }
        showImageActions(element);
    }

    private void showImageActions(JSONObject element) {
        String[] actions = {
                getString(R.string.replace_image),
                getString(R.string.resize_image),
                getString(R.string.rotate_image),
                getString(R.string.rotate_image_180),
                getString(R.string.rotate_image_left),
                getString(R.string.download_image),
                getString(R.string.remove_image)
        };
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.image_edit_title)
                .setItems(actions, (dialog, which) -> {
                    if (which == 0) {
                        pendingImageOpJson = element.toString();
                        pendingImageOpPage = canvas.getCurrentPage();
                        try {
                            imagePickerLauncher.launch("image/*");
                        } catch (Exception e) {
                            pendingImageOpJson = null;
                            pendingImageOpPage = -1;
                            toast(getString(R.string.image_pick_failed));
                        }
                    } else if (which == 1) {
                        showResizeImageDialog(element);
                    } else if (which == 2) {
                        applyPdfImageOp(element.toString(), "{\"rotation\":90}", false);
                    } else if (which == 3) {
                        applyPdfImageOp(element.toString(), "{\"rotation\":180}", false);
                    } else if (which == 4) {
                        applyPdfImageOp(element.toString(), "{\"rotation\":-90}", false);
                    } else if (which == 5) {
                        downloadPdfImage(element);
                    } else {
                        applyPdfImageOp(element.toString(), "{\"remove\":true}", true);
                    }
                })
                , this);
    }

    private void showResizeImageDialog(JSONObject element) {
        JSONArray rect = element.optJSONArray("rect");
        if (rect == null || rect.length() < 4) {
            toast(getString(R.string.image_edit_failed));
            return;
        }
        float left = (float) Math.min(rect.optDouble(0, 0), rect.optDouble(2, 0));
        float right = (float) Math.max(rect.optDouble(0, 0), rect.optDouble(2, 0));
        float bottom = (float) Math.min(rect.optDouble(1, 0), rect.optDouble(3, 0));
        float top = (float) Math.max(rect.optDouble(1, 0), rect.optDouble(3, 0));
        final float origW = Math.max(1f, right - left);
        final float origH = Math.max(1f, top - bottom);
        final float centerX = (left + right) / 2f;
        final float centerY = (bottom + top) / 2f;

        LinearLayout col = dialogColumn();
        final EditText widthInput = labeledInput(col, getString(R.string.image_width),
                String.format(Locale.US, "%.1f", origW),
                InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        final EditText heightInput = labeledInput(col, getString(R.string.image_height),
                String.format(Locale.US, "%.1f", origH),
                InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        final CheckBox lock = new CheckBox(this);
        lock.setText(R.string.lock_aspect_ratio);
        lock.setChecked(true);
        LinearLayout.LayoutParams lockLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lockLp.topMargin = FormatUtils.dp(this, 12);
        lock.setLayoutParams(lockLp);
        col.addView(lock);

        final boolean[] syncing = {false};
        widthInput.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
            }

            @Override
            public void afterTextChanged(Editable s) {
                if (syncing[0] || !lock.isChecked()) return;
                float w = parsePositiveFloat(s.toString());
                if (w <= 0f) return;
                syncing[0] = true;
                heightInput.setText(String.format(Locale.US, "%.1f", w * origH / origW));
                heightInput.setSelection(heightInput.getText().length());
                syncing[0] = false;
            }
        });
        heightInput.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
            }

            @Override
            public void afterTextChanged(Editable s) {
                if (syncing[0] || !lock.isChecked()) return;
                float h = parsePositiveFloat(s.toString());
                if (h <= 0f) return;
                syncing[0] = true;
                widthInput.setText(String.format(Locale.US, "%.1f", h * origW / origH));
                widthInput.setSelection(widthInput.getText().length());
                syncing[0] = false;
            }
        });

        AlertDialog dialog = new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.resize_image)
                .setView(scrollWrap(col))
                .setPositiveButton(R.string.resize_image, null)
                .setNegativeButton(R.string.cancel, null)
                .create();
        dialog.setOnShowListener(d -> dialog.getButton(DialogInterface.BUTTON_POSITIVE)
                .setOnClickListener(v -> {
                    float newW = parsePositiveFloat(widthInput.getText().toString());
                    float newH = parsePositiveFloat(heightInput.getText().toString());
                    if (newW <= 0f || newH <= 0f) {
                        toast(getString(R.string.resize_image_invalid));
                        return;
                    }
                    try {
                        JSONArray newRect = new JSONArray();
                        newRect.put(centerX - newW / 2f);
                        newRect.put(centerY - newH / 2f);
                        newRect.put(centerX + newW / 2f);
                        newRect.put(centerY + newH / 2f);
                        JSONObject opts = new JSONObject();
                        opts.put("rect", newRect);
                        dialog.dismiss();
                        applyPdfImageOp(element.toString(), opts.toString(), false);
                    } catch (Exception e) {
                        toast(getString(R.string.image_edit_failed));
                    }
                }));
        GlassUI.showAlert(dialog, this);
    }

    private static float parsePositiveFloat(String raw) {
        try {
            float v = Float.parseFloat(raw.trim());
            return Float.isFinite(v) && v > 0f ? v : -1f;
        } catch (Exception e) {
            return -1f;
        }
    }

    private void downloadPdfImage(JSONObject element) {
        JSONArray rect = element.optJSONArray("rect");
        if (rect == null || rect.length() < 4) {
            toast(getString(R.string.image_download_failed));
            return;
        }
        final float left = (float) Math.min(rect.optDouble(0, 0), rect.optDouble(2, 0));
        final float right = (float) Math.max(rect.optDouble(0, 0), rect.optDouble(2, 0));
        final float bottom = (float) Math.min(rect.optDouble(1, 0), rect.optDouble(3, 0));
        final float top = (float) Math.max(rect.optDouble(1, 0), rect.optDouble(3, 0));
        final int pageIndex = canvas.getCurrentPage();
        saveThen(false, () -> {
            showProgress(getString(R.string.exporting));
            final File source = file;
            final String base = doc == null || doc.title == null || doc.title.trim().isEmpty()
                    ? "PDF-OP" : doc.title.trim().replaceAll("(?i)\\.pdf$", "");
            final String name = FileSaver.sanitizeName(base + "-image-" + (pageIndex + 1) + ".jpg");
            final float displayW = Math.max(1f, canvas.getPageDisplayWidth(pageIndex));
            final float displayH = Math.max(1f, canvas.getPageDisplayHeight(pageIndex));
            io.execute(() -> {
                ParcelFileDescriptor pfd = null;
                PdfRenderer renderer = null;
                PdfRenderer.Page page = null;
                Bitmap pageBmp = null;
                Bitmap cropped = null;
                File jpg = null;
                try {
                    pfd = ParcelFileDescriptor.open(source, ParcelFileDescriptor.MODE_READ_ONLY);
                    renderer = new PdfRenderer(pfd);
                    if (pageIndex < 0 || pageIndex >= renderer.getPageCount()) {
                        throw new IllegalArgumentException("Page not found");
                    }
                    page = renderer.openPage(pageIndex);
                    int pw = Math.max(1, page.getWidth());
                    int ph = Math.max(1, page.getHeight());
                    float renderScale = Math.min(4f, Math.max(1.5f, 2400f / Math.max(pw, ph)));
                    int bw = Math.max(1, Math.round(pw * renderScale));
                    int bh = Math.max(1, Math.round(ph * renderScale));
                    pageBmp = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888);
                    pageBmp.eraseColor(Color.WHITE);
                    page.render(pageBmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);

                    float fx1 = clamp01(left / displayW);
                    float fx2 = clamp01(right / displayW);
                    float fyTop = clamp01(1f - top / displayH);
                    float fyBottom = clamp01(1f - bottom / displayH);
                    int x1 = Math.max(0, Math.min(bw - 1, Math.round(fx1 * bw)));
                    int x2 = Math.max(x1 + 1, Math.min(bw, Math.round(fx2 * bw)));
                    int y1 = Math.max(0, Math.min(bh - 1, Math.round(fyTop * bh)));
                    int y2 = Math.max(y1 + 1, Math.min(bh, Math.round(fyBottom * bh)));
                    if (x1 == x2 || y1 == y2) throw new IllegalArgumentException("Empty image area");
                    cropped = Bitmap.createBitmap(pageBmp, x1, y1, x2 - x1, y2 - y1);
                    jpg = new File(getCacheDir(), "img_" + System.nanoTime() + ".jpg");
                    try (FileOutputStream out = new FileOutputStream(jpg)) {
                        if (!cropped.compress(Bitmap.CompressFormat.JPEG, 92, out)) {
                            throw new java.io.IOException("Could not encode image");
                        }
                    }
                    String saved = FileSaver.saveFileToDownloads(this, name, "image/jpeg", jpg);
                    runOnUiThread(() -> {
                        hideProgress();
                        if (isFinishing() || isDestroyed()) return;
                        toast(getString(R.string.saved_to_path, saved));
                    });
                } catch (Throwable t) {
                    final String msg = message(t);
                    runOnUiThread(() -> {
                        hideProgress();
                        toast(getString(R.string.image_download_failed) + ": " + msg);
                    });
                } finally {
                    if (page != null) {
                        try {
                            page.close();
                        } catch (Exception ignored) {
                        }
                    }
                    if (renderer != null) {
                        try {
                            renderer.close();
                        } catch (Exception ignored) {
                        }
                    }
                    if (pfd != null) {
                        try {
                            pfd.close();
                        } catch (Exception ignored) {
                        }
                    }
                    if (cropped != null && !cropped.isRecycled()) cropped.recycle();
                    if (pageBmp != null && !pageBmp.isRecycled()) pageBmp.recycle();
                    if (jpg != null) {
                        //noinspection ResultOfMethodCallIgnored
                        jpg.delete();
                    }
                }
            });
        });
    }

    private static float clamp01(float v) {
        return Math.max(0f, Math.min(1f, v));
    }

    private void applyPdfImageOp(String opJson, String optsJson, boolean removed) {
        final int pageIndex = canvas.getCurrentPage();
        saveThen(true, () -> {
            showProgress(getString(R.string.loading));
            final File source = file;
            io.execute(() -> {
                File tmp = null;
                try {
                    tmp = new File(getCacheDir(), "imageop_" + System.nanoTime() + ".pdf");
                    app.getEngine().applyImageOp(source, tmp, pageIndex, opJson, optsJson);
                    repo.replaceFile(docId, tmp);
                    //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
                    tmp = null;
                    runOnUiThread(() -> {
                        hideProgress();
                        if (isFinishing() || isDestroyed()) return;
                        doc = repo.get(docId);
                        openDocument(pageIndex);
                        toast(getString(R.string.image_updated));
                    });
                } catch (Throwable t) {
                    final String msg = message(t);
                    if (tmp != null) {
                        //noinspection ResultOfMethodCallIgnored
                        tmp.delete();
                    }
                    runOnUiThread(() -> {
                        hideProgress();
                        toast(getString(R.string.image_edit_failed) + ": " + msg);
                    });
                }
            });
        });
    }

    private void handleReplacementImage(Uri uri) {
        final String opJson = pendingImageOpJson;
        final int pageIndex = pendingImageOpPage >= 0
                ? pendingImageOpPage : canvas.getCurrentPage();
        pendingImageOpJson = null;
        pendingImageOpPage = -1;
        if (opJson == null) return;
        saveThen(true, () -> {
            showProgress(getString(R.string.loading));
            final File source = file;
            io.execute(() -> {
                File jpg = null;
                File tmp = null;
                Bitmap decoded = null;
                Bitmap flat = null;
                try {
                    BitmapFactory.Options bounds = new BitmapFactory.Options();
                    bounds.inJustDecodeBounds = true;
                    try (InputStream in = getContentResolver().openInputStream(uri)) {
                        BitmapFactory.decodeStream(in, null, bounds);
                    }
                    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
                        throw new IllegalArgumentException("Unsupported image");
                    }
                    int sample = 1;
                    while (Math.max(bounds.outWidth, bounds.outHeight) / sample > 2048) sample *= 2;
                    BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
                    decodeOpts.inSampleSize = sample;
                    try (InputStream in = getContentResolver().openInputStream(uri)) {
                        decoded = BitmapFactory.decodeStream(in, null, decodeOpts);
                    }
                    if (decoded == null) throw new IllegalArgumentException("Unsupported image");
                    flat = Bitmap.createBitmap(decoded.getWidth(), decoded.getHeight(),
                            Bitmap.Config.ARGB_8888);
                    android.graphics.Canvas c = new android.graphics.Canvas(flat);
                    c.drawColor(Color.WHITE);
                    c.drawBitmap(decoded, 0, 0, null);
                    jpg = new File(getCacheDir(), "replace_" + System.nanoTime() + ".jpg");
                    try (FileOutputStream out = new FileOutputStream(jpg)) {
                        flat.compress(Bitmap.CompressFormat.JPEG, 90, out);
                    }
                    JSONObject opts = new JSONObject();
                    opts.put("imagePath", jpg.getAbsolutePath());
                    opts.put("width", flat.getWidth());
                    opts.put("height", flat.getHeight());
                    tmp = new File(getCacheDir(), "imageop_" + System.nanoTime() + ".pdf");
                    app.getEngine().applyImageOp(source, tmp, pageIndex, opJson, opts.toString());
                    repo.replaceFile(docId, tmp);
                    //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
                    tmp = null;
                    //noinspection ResultOfMethodCallIgnored
                    jpg.delete();
                    jpg = null;
                    runOnUiThread(() -> {
                        hideProgress();
                        if (isFinishing() || isDestroyed()) return;
                        doc = repo.get(docId);
                        openDocument(pageIndex);
                        toast(getString(R.string.image_updated));
                    });
                } catch (Throwable t) {
                    final String msg = message(t);
                    if (tmp != null) {
                        //noinspection ResultOfMethodCallIgnored
                        tmp.delete();
                    }
                    if (jpg != null) {
                        //noinspection ResultOfMethodCallIgnored
                        jpg.delete();
                    }
                    runOnUiThread(() -> {
                        hideProgress();
                        toast(getString(R.string.image_edit_failed) + ": " + msg);
                    });
                } finally {
                    if (decoded != null && !decoded.isRecycled()) decoded.recycle();
                    if (flat != null && !flat.isRecycled()) flat.recycle();
                }
            });
        });
    }

    /* ------------------------------------------------------------------ */
    /* Native tool flows                                                  */
    /* ------------------------------------------------------------------ */

    private void dispatchTool(String tool) {
        if (tool == null || doc == null) return;
        switch (tool) {
            case "organize":
                showPagesSheet();
                break;
            case "forms":
            case "fill-mode":
            case "fill-sign":
                showFormsDialog();
                break;
            case "ocr":
                showOcrDialog();
                break;
            case "translate":
                showTranslateDialog();
                break;
            case "header":
                showHeaderFooterDialog();
                break;
            case "pagenumbers":
                showPageNumbersDialog();
                break;
            case "watermark":
                showWatermarkDialog();
                break;
            case "compress":
                confirmCompress();
                break;
            case "protect":
                showProtectDialog();
                break;
            case "read":
                toggleReadAloud();
                break;
            case "bookmarks":
                showBookmarksDialog();
                break;
            case "signature":
                showSignatureDialog();
                break;
            case "new-comment":
                selectTool("text");
                toast(getString(R.string.comment_tool_hint));
                break;
            case "share":
            case "send-sign":
                sharePdf();
                break;
            case "export":
                exportPdf(doc.title + ".pdf");
                break;
            case "editor":
            default:
                break;
        }
    }

    private interface PdfMutator {
        void mutate(File src, File dst) throws Exception;
    }

    private void mutateDocument(String progressLabel, PdfMutator mutator,
                                Runnable onDone, String failPrefix) {
        final int pageIndex = canvas.getCurrentPage();
        saveThen(true, () -> {
            showProgress(progressLabel);
            final File source = file;
            io.execute(() -> {
                File tmp = null;
                try {
                    tmp = new File(getCacheDir(), "tool_" + System.nanoTime() + ".pdf");
                    mutator.mutate(source, tmp);
                    repo.replaceFile(docId, tmp);
                    //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
                    tmp = null;
                    runOnUiThread(() -> {
                        hideProgress();
                        if (isFinishing() || isDestroyed()) return;
                        doc = repo.get(docId);
                        openDocument(pageIndex);
                        if (onDone != null) onDone.run();
                    });
                } catch (Throwable t) {
                    final String msg = message(t);
                    if (tmp != null) {
                        //noinspection ResultOfMethodCallIgnored
                        tmp.delete();
                    }
                    runOnUiThread(() -> {
                        hideProgress();
                        toast(failPrefix + ": " + msg);
                    });
                }
            });
        });
    }

    private EditText labeledInput(LinearLayout parent, String hint, String value, int inputType) {
        EditText input = new EditText(this);
        input.setHint(hint);
        input.setInputType(inputType);
        input.setText(value == null ? "" : value);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = FormatUtils.dp(this, 4);
        input.setLayoutParams(lp);
        parent.addView(input);
        return input;
    }

    private LinearLayout dialogColumn() {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        int pad = FormatUtils.dp(this, 20);
        col.setPadding(pad, FormatUtils.dp(this, 8), pad, 0);
        return col;
    }

    private ScrollView scrollWrap(LinearLayout col) {
        ScrollView scroll = new ScrollView(this);
        scroll.addView(col);
        return scroll;
    }

    /* --- Forms -------------------------------------------------------- */

    private void showFormsDialog() {
        showProgress(getString(R.string.loading));
        final File source = file;
        io.execute(() -> {
            String json = "[]";
            try {
                json = app.getEngine().getFormFields(source);
            } catch (Throwable ignored) {
            }
            final String fieldsJson = json;
            runOnUiThread(() -> {
                hideProgress();
                if (isFinishing() || isDestroyed()) return;
                JSONArray fields;
                try {
                    fields = new JSONArray(fieldsJson);
                } catch (Exception e) {
                    fields = new JSONArray();
                }
                if (fields.length() == 0) {
                    toast(getString(R.string.no_form_fields));
                    return;
                }
                buildFormsDialog(fields);
            });
        });
    }

    private void buildFormsDialog(JSONArray fields) {
        LinearLayout col = dialogColumn();
        List<View> inputs = new ArrayList<>();
        List<String> names = new ArrayList<>();
        List<String> types = new ArrayList<>();
        List<JSONArray> optionLists = new ArrayList<>();
        for (int i = 0; i < fields.length(); i++) {
            JSONObject f = fields.optJSONObject(i);
            if (f == null) continue;
            String name = f.optString("name", "");
            if (name.isEmpty()) continue;
            String type = f.optString("type", "text");
            if ("signature".equals(type) || "pushbutton".equals(type)) continue;
            TextView label = new TextView(this);
            label.setText(name);
            label.setTextSize(12f);
            label.setTextColor(Themes.color(this, R.attr.pdfInkMuted));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.topMargin = FormatUtils.dp(this, 10);
            label.setLayoutParams(lp);
            col.addView(label);
            String value = f.optString("value", "");
            if ("checkbox".equals(type)) {
                CheckBox cb = new CheckBox(this);
                cb.setText(name);
                cb.setChecked("Yes".equalsIgnoreCase(value) || "true".equalsIgnoreCase(value)
                        || "on".equalsIgnoreCase(value));
                col.addView(cb);
                inputs.add(cb);
                names.add(name);
                types.add("checkbox");
                optionLists.add(new JSONArray());
            } else if (("choice".equals(type) || "radio".equals(type))
                    && f.optJSONArray("options") != null
                    && f.optJSONArray("options").length() > 0) {
                JSONArray opts = f.optJSONArray("options");
                List<String> labels = new ArrayList<>();
                for (int j = 0; j < opts.length(); j++) labels.add(opts.optString(j, ""));
                Spinner spinner = new Spinner(this);
                ArrayAdapter<String> adapter = new ArrayAdapter<>(this,
                        android.R.layout.simple_spinner_item, labels);
                adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
                spinner.setAdapter(adapter);
                int sel = labels.indexOf(value);
                if (sel >= 0) spinner.setSelection(sel);
                col.addView(spinner);
                inputs.add(spinner);
                names.add(name);
                types.add("choice");
                optionLists.add(opts);
            } else {
                EditText input = labeledInput(col, name, value,
                        InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
                inputs.add(input);
                names.add(name);
                types.add("text");
                optionLists.add(new JSONArray());
            }
        }
        if (inputs.isEmpty()) {
            toast(getString(R.string.no_form_fields));
            return;
        }
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.form_fields_title)
                .setView(scrollWrap(col))
                .setPositiveButton(R.string.save, (dialog, which) -> {
                    try {
                        JSONObject values = new JSONObject();
                        for (int i = 0; i < inputs.size(); i++) {
                            String type = types.get(i);
                            String name = names.get(i);
                            if ("checkbox".equals(type)) {
                                values.put(name, ((CheckBox) inputs.get(i)).isChecked());
                            } else if ("choice".equals(type)) {
                                Spinner sp = (Spinner) inputs.get(i);
                                JSONArray opts = optionLists.get(i);
                                int pos = sp.getSelectedItemPosition();
                                values.put(name, pos >= 0 && pos < opts.length()
                                        ? opts.optString(pos, "") : "");
                            } else {
                                values.put(name, ((EditText) inputs.get(i)).getText().toString());
                            }
                        }
                        final String valuesJson = values.toString();
                        mutateDocument(getString(R.string.loading),
                                (src, dst) -> app.getEngine().setFormFields(src, dst, valuesJson),
                                () -> toast(getString(R.string.form_saved)),
                                getString(R.string.save_failed));
                    } catch (Exception e) {
                        toast(getString(R.string.save_failed));
                    }
                })
                .setNegativeButton(R.string.cancel, null)
                , this);
    }

    /* --- OCR ---------------------------------------------------------- */

    private void showOcrDialog() {
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.ocr_title)
                .setMessage(R.string.ocr_prompt)
                .setPositiveButton(R.string.ocr_all_pages, (d, w) -> runOcr(true))
                .setNeutralButton(R.string.ocr_this_page, (d, w) -> runOcr(false))
                .setNegativeButton(R.string.cancel, null)
                , this);
    }

    private void runOcr(boolean allPages) {
        final int startPage = canvas.getCurrentPage();
        saveThen(true, () -> {
            showProgress(getString(R.string.ocr_running));
            final File source = file;
            io.execute(() -> {
                List<File> temps = new ArrayList<>();
                File current = source;
                int recognizedPages = 0;
                try {
                    TextRecognizer recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
                    try (ParcelFileDescriptor pfd = ParcelFileDescriptor.open(
                            source, ParcelFileDescriptor.MODE_READ_ONLY);
                         PdfRenderer renderer = new PdfRenderer(pfd)) {
                        int count = renderer.getPageCount();
                        int from = allPages ? 0 : Math.min(startPage, Math.max(0, count - 1));
                        int to = allPages ? count : Math.min(count, from + 1);
                        for (int i = from; i < to; i++) {
                            String blocksJson = recognizePage(renderer, i, recognizer);
                            if (blocksJson == null) continue;
                            File next = new File(getCacheDir(), "ocr_" + System.nanoTime() + ".pdf");
                            temps.add(next);
                            app.getEngine().addOcrTextLayer(current, next, i, blocksJson);
                            current = next;
                            recognizedPages++;
                        }
                    } finally {
                        recognizer.close();
                    }
                    if (recognizedPages == 0) {
                        runOnUiThread(() -> {
                            hideProgress();
                            toast(getString(R.string.ocr_empty));
                        });
                        return;
                    }
                    repo.replaceFile(docId, current);
                    final int donePages = recognizedPages;
                    runOnUiThread(() -> {
                        hideProgress();
                        if (isFinishing() || isDestroyed()) return;
                        doc = repo.get(docId);
                        openDocument(startPage);
                        toast(getString(R.string.ocr_done, donePages));
                    });
                } catch (Throwable t) {
                    final String msg = message(t);
                    runOnUiThread(() -> {
                        hideProgress();
                        toast(getString(R.string.ocr_failed) + ": " + msg);
                    });
                } finally {
                    for (File f : temps) {
                        //noinspection ResultOfMethodCallIgnored
                        f.delete();
                    }
                }
            });
        });
    }

    private String recognizePage(PdfRenderer renderer, int pageIndex,
                                 TextRecognizer recognizer) throws Exception {
        PdfRenderer.Page page = renderer.openPage(pageIndex);
        Bitmap bmp = null;
        try {
            float scale = 2.0f;
            int pw = Math.max(1, Math.round(page.getWidth() * scale));
            int ph = Math.max(1, Math.round(page.getHeight() * scale));
            bmp = Bitmap.createBitmap(pw, ph, Bitmap.Config.ARGB_8888);
            bmp.eraseColor(Color.WHITE);
            page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
            Text result = Tasks.await(recognizer.process(InputImage.fromBitmap(bmp, 0)));
            JSONArray blocks = new JSONArray();
            for (Text.TextBlock block : result.getTextBlocks()) {
                for (Text.Line line : block.getLines()) {
                    String txt = line.getText();
                    Rect box = line.getBoundingBox();
                    if (txt == null || txt.trim().isEmpty() || box == null) continue;
                    float x = box.left / scale;
                    float w = box.width() / scale;
                    float h = box.height() / scale;
                    float y = page.getHeight() - box.bottom / scale;
                    JSONObject b = new JSONObject();
                    b.put("text", txt);
                    b.put("x", x);
                    b.put("y", y);
                    b.put("width", w);
                    b.put("height", h);
                    b.put("fontSize", Math.max(6.0, h * 0.85));
                    blocks.put(b);
                }
            }
            if (blocks.length() == 0) return null;
            return blocks.toString();
        } finally {
            if (bmp != null) bmp.recycle();
            page.close();
        }
    }

    /* --- Translate ---------------------------------------------------- */

    private static final String[] TRANSLATE_CODES = {
            "en", "es", "fr", "de", "it", "pt", "nl", "sv", "pl", "tr",
            "ru", "uk", "ar", "hi", "zh-CN", "ja", "ko"
    };
    private static final String[] TRANSLATE_NAMES = {
            "English", "Spanish", "French", "German", "Italian", "Portuguese",
            "Dutch", "Swedish", "Polish", "Turkish", "Russian", "Ukrainian",
            "Arabic", "Hindi", "Chinese (Simplified)", "Japanese", "Korean"
    };

    private void showTranslateDialog() {
        LinearLayout col = dialogColumn();
        TextView fromLabel = new TextView(this);
        fromLabel.setText(R.string.translate_from);
        col.addView(fromLabel);
        Spinner fromSpin = new Spinner(this);
        fromSpin.setAdapter(languageAdapter());
        fromSpin.setSelection(0);
        col.addView(fromSpin);
        TextView toLabel = new TextView(this);
        toLabel.setText(R.string.translate_to);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = FormatUtils.dp(this, 10);
        toLabel.setLayoutParams(lp);
        col.addView(toLabel);
        Spinner toSpin = new Spinner(this);
        toSpin.setAdapter(languageAdapter());
        toSpin.setSelection(1);
        col.addView(toSpin);
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.translate_title)
                .setView(scrollWrap(col))
                .setPositiveButton(R.string.translate_run, (d, w) ->
                        translateCurrentPage(TRANSLATE_CODES[fromSpin.getSelectedItemPosition()],
                                TRANSLATE_CODES[toSpin.getSelectedItemPosition()]))
                .setNegativeButton(R.string.cancel, null)
                , this);
    }

    private ArrayAdapter<String> languageAdapter() {
        List<String> labels = new ArrayList<>();
        for (int i = 0; i < TRANSLATE_CODES.length; i++) {
            labels.add(TRANSLATE_NAMES[i] + " (" + TRANSLATE_CODES[i] + ")");
        }
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this,
                android.R.layout.simple_spinner_item, labels);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        return adapter;
    }

    private void translateCurrentPage(String from, String to) {
        showProgress(getString(R.string.translate_running));
        final File source = file;
        final int pageIndex = canvas.getCurrentPage();
        io.execute(() -> {
            try {
                List<String> pages = app.getEngine().extractText(source);
                String text = pageIndex < pages.size() && pages.get(pageIndex) != null
                        ? pages.get(pageIndex).trim() : "";
                if (text.isEmpty()) {
                    runOnUiThread(() -> {
                        hideProgress();
                        toast(getString(R.string.translate_empty));
                    });
                    return;
                }
                String translated = translateText(text, from, to);
                runOnUiThread(() -> {
                    hideProgress();
                    if (isFinishing() || isDestroyed()) return;
                    showTranslationResult(translated);
                });
            } catch (Throwable t) {
                final String msg = message(t);
                runOnUiThread(() -> {
                    hideProgress();
                    toast(getString(R.string.translate_failed) + ": " + msg);
                });
            }
        });
    }

    private String translateText(String text, String from, String to) throws Exception {
        StringBuilder out = new StringBuilder();
        String normalized = text.replaceAll("\\s+", " ").trim();
        int index = 0;
        while (index < normalized.length()) {
            int end = Math.min(normalized.length(), index + 450);
            if (end < normalized.length()) {
                int space = normalized.lastIndexOf(' ', end);
                if (space > index + 100) end = space;
            }
            String chunk = normalized.substring(index, end).trim();
            index = end;
            if (chunk.isEmpty()) continue;
            String url = "https://api.mymemory.translated.net/get?q="
                    + URLEncoder.encode(chunk, StandardCharsets.UTF_8.name())
                    + "&langpair=" + URLEncoder.encode(from + "|" + to, StandardCharsets.UTF_8.name());
            HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(25000);
            conn.setRequestProperty("User-Agent", "PDFOP-Android/1.3");
            try {
                int code = conn.getResponseCode();
                InputStream stream = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                if (stream == null) throw new IllegalStateException("HTTP " + code);
                StringBuilder body = new StringBuilder();
                try (BufferedReader reader = new BufferedReader(
                        new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) body.append(line);
                }
                if (code >= 400) throw new IllegalStateException("HTTP " + code);
                JSONObject json = new JSONObject(body.toString());
                JSONObject data = json.optJSONObject("responseData");
                String translated = data == null
                        ? json.optString("responseData", "")
                        : data.optString("translatedText", "");
                if (translated.isEmpty()) throw new IllegalStateException("Empty response");
                if (out.length() > 0) out.append(' ');
                out.append(translated);
            } finally {
                conn.disconnect();
            }
        }
        return out.toString();
    }

    private void showTranslationResult(String translated) {
        TextView view = new TextView(this);
        int pad = FormatUtils.dp(this, 20);
        view.setPadding(pad, FormatUtils.dp(this, 8), pad, FormatUtils.dp(this, 8));
        view.setText(translated);
        view.setTextSize(15f);
        view.setTextIsSelectable(true);
        view.setTextColor(Themes.color(this, R.attr.pdfInk));
        ScrollView scroll = new ScrollView(this);
        scroll.addView(view);
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.translate_title)
                .setView(scroll)
                .setPositiveButton(R.string.translate_copy, (d, w) -> {
                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("translation", translated));
                    toast(getString(R.string.translate_copied));
                })
                .setNegativeButton(R.string.close, null)
                , this);
    }

    /* --- Header, page numbers, watermark ------------------------------ */

    private void showHeaderFooterDialog() {
        LinearLayout col = dialogColumn();
        EditText hl = labeledInput(col, getString(R.string.header_left), "", InputType.TYPE_CLASS_TEXT);
        EditText hc = labeledInput(col, getString(R.string.header_center), "", InputType.TYPE_CLASS_TEXT);
        EditText hr = labeledInput(col, getString(R.string.header_right), "", InputType.TYPE_CLASS_TEXT);
        EditText fl = labeledInput(col, getString(R.string.footer_left), "", InputType.TYPE_CLASS_TEXT);
        EditText fc = labeledInput(col, getString(R.string.footer_center), "", InputType.TYPE_CLASS_TEXT);
        EditText fr = labeledInput(col, getString(R.string.footer_right), "", InputType.TYPE_CLASS_TEXT);
        CheckBox skip = new CheckBox(this);
        skip.setText(R.string.skip_first_page);
        col.addView(skip);
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.header_title)
                .setView(scrollWrap(col))
                .setPositiveButton(R.string.save, (d, w) -> {
                    try {
                        JSONObject opts = new JSONObject();
                        JSONObject header = new JSONObject();
                        header.put("left", hl.getText().toString());
                        header.put("center", hc.getText().toString());
                        header.put("right", hr.getText().toString());
                        JSONObject footer = new JSONObject();
                        footer.put("left", fl.getText().toString());
                        footer.put("center", fc.getText().toString());
                        footer.put("right", fr.getText().toString());
                        opts.put("header", header);
                        opts.put("footer", footer);
                        opts.put("skipFirst", skip.isChecked());
                        final String optsJson = opts.toString();
                        mutateDocument(getString(R.string.stamp_running),
                                (src, dst) -> app.getEngine().applyTextStamp(src, dst, optsJson),
                                () -> toast(getString(R.string.stamp_applied)),
                                getString(R.string.save_failed));
                    } catch (Exception e) {
                        toast(getString(R.string.save_failed));
                    }
                })
                .setNegativeButton(R.string.cancel, null)
                , this);
    }

    private void showPageNumbersDialog() {
        LinearLayout col = dialogColumn();
        EditText format = labeledInput(col, getString(R.string.page_numbers_format),
                "{n} / {total}", InputType.TYPE_CLASS_TEXT);
        EditText start = labeledInput(col, getString(R.string.page_numbers_start),
                "1", InputType.TYPE_CLASS_NUMBER);
        TextView posLabel = new TextView(this);
        posLabel.setText(R.string.page_numbers_position);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = FormatUtils.dp(this, 10);
        posLabel.setLayoutParams(lp);
        col.addView(posLabel);
        String[] positions = {"bottom-center", "bottom-left", "bottom-right",
                "top-center", "top-left", "top-right"};
        Spinner pos = new Spinner(this);
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this,
                android.R.layout.simple_spinner_item, positions);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        pos.setAdapter(adapter);
        col.addView(pos);
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.page_numbers_title)
                .setView(scrollWrap(col))
                .setPositiveButton(R.string.save, (d, w) -> {
                    try {
                        int startNum = 1;
                        try {
                            startNum = Integer.parseInt(start.getText().toString().trim());
                        } catch (Exception ignored) {
                        }
                        JSONObject numbers = new JSONObject();
                        String fmt = format.getText().toString();
                        numbers.put("format", fmt.isEmpty() ? "{n} / {total}" : fmt);
                        numbers.put("start", startNum);
                        numbers.put("position", positions[pos.getSelectedItemPosition()]);
                        JSONObject opts = new JSONObject();
                        opts.put("pageNumbers", numbers);
                        final String optsJson = opts.toString();
                        mutateDocument(getString(R.string.stamp_running),
                                (src, dst) -> app.getEngine().applyTextStamp(src, dst, optsJson),
                                () -> toast(getString(R.string.stamp_applied)),
                                getString(R.string.save_failed));
                    } catch (Exception e) {
                        toast(getString(R.string.save_failed));
                    }
                })
                .setNegativeButton(R.string.cancel, null)
                , this);
    }

    private void showWatermarkDialog() {
        LinearLayout col = dialogColumn();
        EditText text = labeledInput(col, getString(R.string.watermark_text), "",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS);
        EditText opacity = labeledInput(col, getString(R.string.watermark_opacity), "0.2",
                InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        EditText rotation = labeledInput(col, getString(R.string.watermark_rotation), "45",
                InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        EditText color = labeledInput(col, getString(R.string.watermark_color), "#94a3b8",
                InputType.TYPE_CLASS_TEXT);
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.watermark_title)
                .setView(scrollWrap(col))
                .setPositiveButton(R.string.save, (d, w) -> {
                    String wmText = text.getText().toString().trim();
                    if (wmText.isEmpty()) return;
                    try {
                        double op = 0.2;
                        try {
                            op = Double.parseDouble(opacity.getText().toString().trim());
                        } catch (Exception ignored) {
                        }
                        op = Math.max(0.02, Math.min(1.0, op));
                        double rot = 45;
                        try {
                            rot = Double.parseDouble(rotation.getText().toString().trim());
                        } catch (Exception ignored) {
                        }
                        String colHex = color.getText().toString().trim();
                        if (!colHex.startsWith("#")) colHex = "#" + colHex;
                        JSONObject wm = new JSONObject();
                        wm.put("text", wmText);
                        wm.put("opacity", op);
                        wm.put("rotation", rot);
                        wm.put("color", colHex);
                        JSONObject opts = new JSONObject();
                        opts.put("watermark", wm);
                        final String optsJson = opts.toString();
                        mutateDocument(getString(R.string.stamp_running),
                                (src, dst) -> app.getEngine().applyTextStamp(src, dst, optsJson),
                                () -> toast(getString(R.string.stamp_applied)),
                                getString(R.string.save_failed));
                    } catch (Exception e) {
                        toast(getString(R.string.save_failed));
                    }
                })
                .setNegativeButton(R.string.cancel, null)
                , this);
    }

    /* --- Compress ----------------------------------------------------- */

    private static String formatSize(long bytes) {
        if (bytes < 1024) return bytes + " B";
        double kb = bytes / 1024.0;
        if (kb < 1024) return String.format(Locale.US, "%.1f KB", kb);
        return String.format(Locale.US, "%.2f MB", kb / 1024.0);
    }

    private void confirmCompress() {
        final long before = file.length();
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.compress_title)
                .setMessage(getString(R.string.compress_confirm, formatSize(before)))
                .setPositiveButton(R.string.compress, (d, w) -> {
                    final long[] sizes = new long[]{before, before};
                    mutateDocument(getString(R.string.compress_running),
                            (src, dst) -> {
                                app.getEngine().compressPdf(src, dst);
                                sizes[1] = dst.length();
                            },
                            () -> toast(getString(R.string.compress_done,
                                    formatSize(sizes[0]), formatSize(sizes[1]))),
                            getString(R.string.compress_title));
                })
                .setNegativeButton(R.string.cancel, null)
                , this);
    }

    /* --- Protect ------------------------------------------------------ */

    private void showProtectDialog() {
        String[] actions = {
                getString(R.string.protect_with_password),
                getString(R.string.remove_password)
        };
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.protect_title)
                .setItems(actions, (d, which) -> {
                    if (which == 0) promptProtect();
                    else unprotectPicker.launch(new String[]{"application/pdf"});
                })
                , this);
    }

    private void promptProtect() {
        LinearLayout col = dialogColumn();
        EditText pw = labeledInput(col, getString(R.string.password), "",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        EditText confirm = labeledInput(col, getString(R.string.confirm_password), "",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.protect_title)
                .setView(scrollWrap(col))
                .setPositiveButton(R.string.protect_title, (d, w) -> {
                    String password = pw.getText().toString();
                    String confirmText = confirm.getText().toString();
                    if (password.isEmpty()) {
                        toast(getString(R.string.password_required));
                        return;
                    }
                    if (!password.equals(confirmText)) {
                        toast(getString(R.string.password_mismatch));
                        return;
                    }
                    protectCurrent(password);
                })
                .setNegativeButton(R.string.cancel, null)
                , this);
    }

    private void protectCurrent(String password) {
        saveThen(true, () -> {
            showProgress(getString(R.string.protect_running));
            final File source = file;
            final String title = doc.title;
            io.execute(() -> {
                File tmp = null;
                try {
                    tmp = new File(getCacheDir(), "protect_" + System.nanoTime() + ".pdf");
                    app.getEngine().protectPdf(source, tmp, password, password);
                    Document created = repo.importFromPath(tmp, title + " (protected)");
                    //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
                    tmp = null;
                    runOnUiThread(() -> {
                        hideProgress();
                        if (isFinishing() || isDestroyed()) return;
                        toast(getString(R.string.protect_done));
                        openDocumentById(created.id);
                    });
                } catch (Throwable t) {
                    final String msg = message(t);
                    if (tmp != null) {
                        //noinspection ResultOfMethodCallIgnored
                        tmp.delete();
                    }
                    runOnUiThread(() -> {
                        hideProgress();
                        toast(getString(R.string.protect_title) + ": " + msg);
                    });
                }
            });
        });
    }

    private void promptUnprotect(Uri uri) {
        LinearLayout col = dialogColumn();
        EditText pw = labeledInput(col, getString(R.string.password), "",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.remove_password)
                .setView(scrollWrap(col))
                .setPositiveButton(R.string.ok, (d, w) -> unprotectUri(uri, pw.getText().toString()))
                .setNegativeButton(R.string.cancel, null)
                , this);
    }

    private void unprotectUri(Uri uri, String password) {
        showProgress(getString(R.string.unprotect_running));
        io.execute(() -> {
            File src = null;
            File tmp = null;
            try {
                src = File.createTempFile("locked", ".pdf", getCacheDir());
                try (InputStream in = getContentResolver().openInputStream(uri);
                     FileOutputStream out = new FileOutputStream(src)) {
                    if (in == null) throw new IllegalStateException("Could not open file");
                    FileSaver.copy(in, out);
                }
                tmp = new File(getCacheDir(), "unlock_" + System.nanoTime() + ".pdf");
                app.getEngine().unprotectPdf(src, tmp, password);
                Document created = repo.importFromPath(tmp, "Unlocked PDF");
                runOnUiThread(() -> {
                    hideProgress();
                    if (isFinishing() || isDestroyed()) return;
                    toast(getString(R.string.unprotect_done));
                    openDocumentById(created.id);
                });
            } catch (Throwable t) {
                final String msg = message(t);
                runOnUiThread(() -> {
                    hideProgress();
                    toast(getString(R.string.unprotect_failed) + ": " + msg);
                });
            } finally {
                if (src != null) {
                    //noinspection ResultOfMethodCallIgnored
                    src.delete();
                }
                if (tmp != null) {
                    //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
                }
            }
        });
    }

    private void openDocumentById(String id) {
        Intent intent = new Intent(this, ViewerActivity.class);
        intent.putExtra(EXTRA_DOC_ID, id);
        startActivity(intent);
        finish();
    }

    /* --- Read aloud --------------------------------------------------- */

    private void toggleReadAloud() {
        if (tts != null && ttsSpeaking) {
            try {
                tts.stop();
            } catch (Exception ignored) {
            }
            ttsSpeaking = false;
            toast(getString(R.string.read_stopped));
            return;
        }
        showProgress(getString(R.string.loading));
        final File source = file;
        final int pageIndex = canvas.getCurrentPage();
        io.execute(() -> {
            String text = "";
            try {
                List<String> pages = app.getEngine().extractText(source);
                if (pageIndex < pages.size() && pages.get(pageIndex) != null) {
                    text = pages.get(pageIndex).trim();
                }
            } catch (Throwable ignored) {
            }
            final String readText = text;
            runOnUiThread(() -> {
                hideProgress();
                if (isFinishing() || isDestroyed()) return;
                if (readText.isEmpty()) {
                    toast(getString(R.string.read_empty));
                    return;
                }
                speakText(readText);
            });
        });
    }

    private void speakText(String text) {
        if (tts == null) {
            pendingReadText = text;
            tts = new TextToSpeech(this, status -> {
                ttsReady = status == TextToSpeech.SUCCESS;
                if (tts == null || isDestroyed()) return;
                if (!ttsReady) {
                    pendingReadText = null;
                    ttsSpeaking = false;
                    return;
                }
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override
                    public void onStart(String utteranceId) {
                        handler.post(() -> ttsSpeaking = true);
                    }

                    @Override
                    public void onDone(String utteranceId) {
                        handler.post(() -> ttsSpeaking = false);
                    }

                    @Override
                    public void onError(String utteranceId) {
                        handler.post(() -> ttsSpeaking = false);
                    }
                });
                tts.setLanguage(Locale.getDefault());
                String pending = pendingReadText;
                pendingReadText = null;
                if (pending != null) speakNow(pending);
            });
        } else if (ttsReady) {
            speakNow(text);
        } else {
            pendingReadText = text;
        }
    }

    private void speakNow(String text) {
        if (tts == null) return;
        try {
            int result = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "pdfop-read");
            ttsSpeaking = result != TextToSpeech.ERROR;
            if (ttsSpeaking) toast(getString(R.string.reading));
            else toast(getString(R.string.read_empty));
        } catch (Exception e) {
            ttsSpeaking = false;
            toast(getString(R.string.read_empty));
        }
    }

    /* --- Bookmarks ---------------------------------------------------- */

    private void showBookmarksDialog() {
        showProgress(getString(R.string.loading));
        final File source = file;
        final int pageIndex = canvas.getCurrentPage();
        io.execute(() -> {
            String json = "[]";
            try {
                json = app.getEngine().getBookmarks(source);
            } catch (Throwable ignored) {
            }
            final String bookmarksJson = json;
            runOnUiThread(() -> {
                hideProgress();
                if (isFinishing() || isDestroyed()) return;
                JSONArray items;
                try {
                    items = new JSONArray(bookmarksJson);
                } catch (Exception e) {
                    items = new JSONArray();
                }
                buildBookmarksDialog(items, pageIndex);
            });
        });
    }

    private void buildBookmarksDialog(JSONArray items, int pageIndex) {
        LinearLayout col = dialogColumn();
        MaterialButton add = new MaterialButton(this);
        add.setText(getString(R.string.bookmark_add, pageIndex + 1));
        add.setOnClickListener(v -> promptAddBookmark(items, pageIndex));
        col.addView(add);
        if (items.length() == 0) {
            TextView empty = new TextView(this);
            empty.setText(R.string.no_bookmarks);
            empty.setTextColor(Themes.color(this, R.attr.pdfInkMuted));
            int pad = FormatUtils.dp(this, 8);
            empty.setPadding(pad, pad, pad, pad);
            col.addView(empty);
        }
        for (int i = 0; i < items.length(); i++) {
            final int index = i;
            final JSONObject b = items.optJSONObject(i);
            if (b == null) continue;
            String title = b.optString("title", "Bookmark");
            int page = b.optInt("page", 0);
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            LinearLayout.LayoutParams rlp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            rlp.topMargin = FormatUtils.dp(this, 6);
            row.setLayoutParams(rlp);
            TextView label = new TextView(this);
            label.setText(getString(R.string.page_of, page + 1, canvas.getPageCount()) + "  " + title);
            label.setTextColor(Themes.color(this, R.attr.pdfInk));
            label.setTextSize(14f);
            LinearLayout.LayoutParams llp = new LinearLayout.LayoutParams(
                    0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            label.setLayoutParams(llp);
            label.setOnClickListener(v -> {
                if (pagesSheet != null) pagesSheet.dismiss();
                canvas.goToPage(Math.max(0, page));
                updatePageIndicator();
            });
            row.addView(label);
            TextView remove = new TextView(this);
            remove.setText(R.string.remove_bookmark);
            remove.setTextColor(Themes.color(this, R.attr.pdfBrand));
            remove.setTextSize(12f);
            int pad = FormatUtils.dp(this, 8);
            remove.setPadding(pad, pad, pad, pad);
            remove.setOnClickListener(v -> removeBookmark(items, index, pageIndex));
            row.addView(remove);
            col.addView(row);
        }
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.bookmarks_title)
                .setView(scrollWrap(col))
                .setNegativeButton(R.string.close, null)
                , this);
    }

    private void promptAddBookmark(JSONArray items, int pageIndex) {
        EditText input = new EditText(this);
        input.setHint(R.string.bookmark_title_hint);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        input.setText(getString(R.string.page_of, pageIndex + 1, canvas.getPageCount()));
        FrameLayout container = new FrameLayout(this);
        int padH = FormatUtils.dp(this, 20);
        container.setPadding(padH, FormatUtils.dp(this, 8), padH, 0);
        container.addView(input, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        GlassUI.showAlert(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.bookmarks_title)
                .setView(container)
                .setPositiveButton(R.string.save, (d, w) -> {
                    String title = input.getText().toString().trim();
                    if (title.isEmpty()) return;
                    try {
                        JSONObject item = new JSONObject();
                        item.put("title", title);
                        item.put("page", pageIndex);
                        item.put("level", 0);
                        items.put(item);
                        saveBookmarks(items, pageIndex);
                    } catch (Exception e) {
                        toast(getString(R.string.save_failed));
                    }
                })
                .setNegativeButton(R.string.cancel, null)
                , this);
    }

    private void removeBookmark(JSONArray items, int index, int pageIndex) {
        JSONArray next = new JSONArray();
        for (int i = 0; i < items.length(); i++) {
            if (i == index) continue;
            JSONObject o = items.optJSONObject(i);
            if (o != null) next.put(o);
        }
        saveBookmarks(next, pageIndex);
    }

    private void saveBookmarks(JSONArray items, int pageIndex) {
        final String json = items.toString();
        mutateDocument(getString(R.string.loading),
                (src, dst) -> app.getEngine().setBookmarks(src, dst, json),
                () -> toast(getString(R.string.bookmarks_saved)),
                getString(R.string.save_failed));
    }

    /* --- Signature ---------------------------------------------------- */

    private static class SignaturePadView extends View {
        private final Path path = new Path();
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private boolean hasStroke;

        SignaturePadView(Context context) {
            super(context);
            paint.setColor(Color.BLACK);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(4f);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
            setBackgroundColor(Color.WHITE);
        }

        void clearPad() {
            path.reset();
            hasStroke = false;
            invalidate();
        }

        boolean hasStroke() {
            return hasStroke;
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            canvas.drawPath(path, paint);
        }

        @Override
        public boolean onTouchEvent(MotionEvent event) {
            float x = event.getX();
            float y = event.getY();
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    if (getParent() != null) {
                        getParent().requestDisallowInterceptTouchEvent(true);
                    }
                    path.moveTo(x, y);
                    hasStroke = true;
                    break;
                case MotionEvent.ACTION_MOVE:
                    path.lineTo(x, y);
                    break;
                case MotionEvent.ACTION_UP:
                    if (getParent() != null) {
                        getParent().requestDisallowInterceptTouchEvent(false);
                    }
                    path.lineTo(x, y);
                    break;
                case MotionEvent.ACTION_CANCEL:
                    if (getParent() != null) {
                        getParent().requestDisallowInterceptTouchEvent(false);
                    }
                    break;
                default:
                    return super.onTouchEvent(event);
            }
            invalidate();
            return true;
        }
    }

    private void showSignatureDialog() {
        LinearLayout col = dialogColumn();
        TextView hint = new TextView(this);
        hint.setText(R.string.signature_hint);
        hint.setTextColor(Themes.color(this, R.attr.pdfInkMuted));
        col.addView(hint);
        SignaturePadView pad = new SignaturePadView(this);
        GradientDrawable border = new GradientDrawable();
        border.setColor(Color.WHITE);
        border.setStroke(FormatUtils.dp(this, 1), Themes.color(this, R.attr.pdfDivider));
        border.setCornerRadius(FormatUtils.dp(this, 10));
        pad.setBackground(border);
        LinearLayout.LayoutParams plp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, FormatUtils.dp(this, 180));
        plp.topMargin = FormatUtils.dp(this, 6);
        pad.setLayoutParams(plp);
        col.addView(pad);
        MaterialButton clear = new MaterialButton(this);
        clear.setText(R.string.signature_clear);
        clear.setOnClickListener(v -> pad.clearPad());
        col.addView(clear);
        AlertDialog dialog = new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.signature_title)
                .setView(scrollWrap(col))
                .setPositiveButton(R.string.place_signature, null)
                .setNeutralButton(R.string.signature_image, (d, w) ->
                        signatureImagePickerLauncher.launch("image/*"))
                .setNegativeButton(R.string.cancel, null)
                .create();
        dialog.setOnShowListener(d -> dialog.getButton(DialogInterface.BUTTON_POSITIVE)
                .setOnClickListener(v -> {
                    if (!pad.hasStroke()) {
                        toast(getString(R.string.signature_empty));
                        return;
                    }
                    Bitmap bmp = Bitmap.createBitmap(
                            Math.max(1, pad.getWidth()), Math.max(1, pad.getHeight()),
                            Bitmap.Config.ARGB_8888);
                    Canvas c = new Canvas(bmp);
                    c.drawColor(Color.WHITE);
                    pad.draw(c);
                    stampSignature(bmp);
                    dialog.dismiss();
                }));
        GlassUI.showAlert(dialog, this);
    }

    private void stampSignature(Bitmap bitmap) {
        if (bitmap == null) return;
        final int pageIndex = canvas.getCurrentPage();
        saveThen(true, () -> {
            showProgress(getString(R.string.signature_stamping));
            final File source = file;
            final Bitmap sourceBitmap = bitmap;
            io.execute(() -> {
                File jpg = null;
                File tmp = null;
                try {
                    int w = sourceBitmap.getWidth();
                    int h = sourceBitmap.getHeight();
                    if (w <= 0 || h <= 0) throw new IllegalArgumentException("Empty signature");
                    Bitmap flat = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                    Canvas c = new Canvas(flat);
                    c.drawColor(Color.WHITE);
                    c.drawBitmap(sourceBitmap, 0, 0, null);
                    jpg = new File(getCacheDir(), "signature_" + System.nanoTime() + ".jpg");
                    try (FileOutputStream out = new FileOutputStream(jpg)) {
                        flat.compress(Bitmap.CompressFormat.JPEG, 92, out);
                    }
                    int pageW = 612;
                    int pageH = 792;
                    try (ParcelFileDescriptor pfd = ParcelFileDescriptor.open(
                            source, ParcelFileDescriptor.MODE_READ_ONLY);
                         PdfRenderer renderer = new PdfRenderer(pfd)) {
                        if (renderer.getPageCount() > 0) {
                            PdfRenderer.Page pg = renderer.openPage(
                                    Math.min(pageIndex, renderer.getPageCount() - 1));
                            try {
                                pageW = pg.getWidth();
                                pageH = pg.getHeight();
                            } finally {
                                pg.close();
                            }
                        }
                    } catch (Exception ignored) {
                    }
                    float drawW = Math.min(pageW * 0.35f, 190f);
                    float drawH = drawW * (float) h / (float) w;
                    float x = Math.max(24f, pageW - drawW - 48f);
                    float y = Math.max(24f, pageH * 0.12f);
                    tmp = new File(getCacheDir(), "signature_op_" + System.nanoTime() + ".pdf");
                    app.getEngine().stampImage(source, tmp, pageIndex, jpg, w, h, x, y, drawW, drawH);
                    repo.replaceFile(docId, tmp);
                    //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
                    tmp = null;
                    //noinspection ResultOfMethodCallIgnored
                    jpg.delete();
                    jpg = null;
                    runOnUiThread(() -> {
                        hideProgress();
                        if (isFinishing() || isDestroyed()) return;
                        doc = repo.get(docId);
                        openDocument(pageIndex);
                        toast(getString(R.string.signature_done));
                    });
                } catch (Throwable t) {
                    final String msg = message(t);
                    if (tmp != null) {
                        //noinspection ResultOfMethodCallIgnored
                        tmp.delete();
                    }
                    if (jpg != null) {
                        //noinspection ResultOfMethodCallIgnored
                        jpg.delete();
                    }
                    runOnUiThread(() -> {
                        hideProgress();
                        toast(getString(R.string.signature_title) + ": " + msg);
                    });
                }
            });
        });
    }

    /* ------------------------------------------------------------------ */
    /* Helpers                                                            */
    /* ------------------------------------------------------------------ */

    private void updateTitle() {
        if (titleView == null || doc == null) return;
        titleView.setText(dirty ? doc.title + " •" : doc.title);
    }

    private void showProgress(String text) {
        if (progressText != null) progressText.setText(text);
        if (progressOverlay != null) {
            progressOverlay.setVisibility(View.VISIBLE);
            progressOverlay.setAlpha(0f);
            progressOverlay.animate().alpha(1f).setDuration(140).start();
        }
    }

    private void hideProgress() {
        if (progressOverlay != null) {
            progressOverlay.animate().alpha(0f).setDuration(120)
                    .withEndAction(() -> {
                        if (progressOverlay != null) progressOverlay.setVisibility(View.GONE);
                    }).start();
        }
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    private static String message(Throwable t) {
        String m = t == null ? null : t.getMessage();
        return (m == null || m.isEmpty())
                ? (t == null ? "Unknown error" : t.getClass().getSimpleName()) : m;
    }
}
