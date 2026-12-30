package com.pdfop.app;

import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.StyleSpan;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.PopupMenu;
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

import com.google.android.material.bottomsheet.BottomSheetDialog;
import com.google.android.material.button.MaterialButton;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Native PDF viewer and ink annotation editor. */
public class ViewerActivity extends AppCompatActivity {
    public static final String EXTRA_DOC_ID = "doc_id";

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
    private LinearLayout optionsContent;
    private LinearLayout toolBar;
    private final Map<String, View> toolViews = new HashMap<>();
    private View undoView;
    private View redoView;
    private String currentTool = "pan";

    private boolean dirty;
    private boolean saving;
    private boolean pendingSave;
    private Runnable pendingAfterSave;
    private int annotationRevision;

    private BottomSheetDialog pagesSheet;
    private PagesAdapter pagesAdapter;

    private JSONArray textElements = new JSONArray();
    private JSONArray imageElements = new JSONArray();
    private String contentKey = "";
    private int contentToken;
    private String pendingImageOpJson;

    private final ActivityResultLauncher<String> imagePickerLauncher =
            registerForActivityResult(new ActivityResultContracts.GetContent(), uri -> {
                if (uri == null) {
                    pendingImageOpJson = null;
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

        app = PdfStudioApplication.get(this);
        repo = app.getRepository();
        docId = getIntent().getStringExtra(EXTRA_DOC_ID);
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
        optionsContent = findViewById(R.id.options_content);
        toolBar = findViewById(R.id.tool_bar);
        canvas = findViewById(R.id.pdf_canvas);
        titleView.setText(doc.title);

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
    }

    /* ------------------------------------------------------------------ */
    /* Loading and saving                                                 */
    /* ------------------------------------------------------------------ */

    private void openDocument(int targetPage) {
        contentKey = "";
        textElements = new JSONArray();
        imageElements = new JSONArray();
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
                if (isFinishing() || isDestroyed()) return;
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
                if (targetPage > 0) {
                    canvas.goToPage(Math.min(targetPage, canvas.getPageCount() - 1));
                }
                updatePageIndicator();
                updateToolStates();
                updateOptionsBar();
                loadPageContentData();
            });
        });
    }

    private void saveThen(boolean showUi, Runnable onSaved) {
        if (!dirty) {
            if (onSaved != null) onSaved.run();
            return;
        }
        if (saving) {
            pendingSave = true;
            pendingAfterSave = onSaved;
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
                    loadedStamp = file.lastModified();
                    doc = repo.get(docId);
                    if (showUi) hideProgress();
                    if (pendingSave) {
                        pendingSave = false;
                        Runnable next = pendingAfterSave;
                        pendingAfterSave = null;
                        saveThen(false, next);
                    } else if (onSaved != null) {
                        onSaved.run();
                    }
                });
            } catch (Throwable t) {
                final String msg = message(t);
                if (tmp != null) {
                    //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
                }
                runOnUiThread(() -> {
                    saving = false;
                    pendingSave = false;
                    pendingAfterSave = null;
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
        new AlertDialog.Builder(this)
                .setTitle(R.string.save_changes_title)
                .setMessage(R.string.save_changes_message)
                .setPositiveButton(R.string.save, (dialog, which) -> saveThen(true, this::finish))
                .setNegativeButton(R.string.discard, (dialog, which) -> {
                    dirty = false;
                    finish();
                })
                .setNeutralButton(R.string.cancel, null)
                .show();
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
        io.shutdown();
        super.onDestroy();
    }

    /* ------------------------------------------------------------------ */
    /* Toolbar and options                                                */
    /* ------------------------------------------------------------------ */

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
    }

    private void updateToolStates() {
        int ink = Themes.color(this, R.attr.pdfInk);
        int blue = Themes.color(this, R.attr.pdfBrand);
        for (String id : TOOL_IDS) {
            View item = toolViews.get(id);
            if (item == null) continue;
            boolean selected = id.equals(currentTool);
            item.setBackgroundResource(selected ? R.drawable.bg_tool_selected : 0);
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

        if ("editText".equals(currentTool) || "image".equals(currentTool)) {
            TextView hint = new TextView(this);
            hint.setText("editText".equals(currentTool)
                    ? R.string.tap_text_hint : R.string.tap_image_hint);
            hint.setTextSize(13f);
            hint.setTextColor(Themes.color(this, R.attr.pdfInkMuted));
            int padV = FormatUtils.dp(this, 6);
            hint.setPadding(FormatUtils.dp(this, 6), padV, FormatUtils.dp(this, 6), padV);
            optionsContent.addView(hint);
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
    }

    private View makeSwatch(int color, boolean selected, Runnable onClick) {
        FrameLayout frame = new FrameLayout(this);
        int size = FormatUtils.dp(this, 36);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(size, size);
        lp.setMarginEnd(FormatUtils.dp(this, 4));
        frame.setLayoutParams(lp);
        frame.setBackgroundResource(selected ? R.drawable.bg_swatch_selected : R.drawable.bg_swatch);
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
            pill.setBackgroundResource(selected ? R.drawable.bg_pill_selected : R.drawable.bg_pill);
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
        MaterialButton actionsBtn = view.findViewById(R.id.btn_page_actions);
        actionsBtn.setOnClickListener(this::showPageActionsMenu);
        pagesSheet.setOnDismissListener(dialog -> {
            pagesSheet = null;
            pagesAdapter = null;
        });
        pagesSheet.show();
    }

    private class PagesAdapter extends RecyclerView.Adapter<PagesAdapter.Holder> {
        @NonNull
        @Override
        public Holder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
            View v = LayoutInflater.from(parent.getContext())
                    .inflate(R.layout.item_page_thumb, parent, false);
            return new Holder(v);
        }

        @Override
        public void onBindViewHolder(@NonNull Holder holder, int position) {
            boolean selected = position == canvas.getCurrentPage();
            holder.card.setBackgroundResource(selected
                    ? R.drawable.bg_page_selected : R.drawable.bg_page_normal);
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
        new AlertDialog.Builder(this)
                .setTitle(R.string.delete_page_confirm_title)
                .setMessage(getString(R.string.delete_page_confirm_message, pageIndex + 1))
                .setPositiveButton(R.string.delete, (dialog, which) -> applyPageOp("delete", pageIndex))
                .setNegativeButton(R.string.cancel, null)
                .show();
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
        MaterialButton searchBtn = view.findViewById(R.id.btn_do_search);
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
        sheet.show();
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
            row.setBackgroundResource(R.drawable.bg_card);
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
            if (id == R.id.action_full_editor) {
                saveThen(true, () -> ToolLauncher.launchWeb(
                        this, docId, "editor", getString(R.string.full_editor)));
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
        new AlertDialog.Builder(this)
                .setTitle(existing == null ? R.string.add_text_note : R.string.edit_text_note)
                .setView(container)
                .setPositiveButton(R.string.save, (dialog, which) -> {
                    String text = input.getText().toString().trim();
                    if (text.isEmpty()) return;
                    if (existing != null) canvas.updateTextNote(existing, text);
                    else canvas.addTextNote(x, y, text);
                })
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    /* ------------------------------------------------------------------ */
    /* Native PDF text and image editing                                  */
    /* ------------------------------------------------------------------ */

    private void loadPageContentData() {
        final File source = file;
        if (source == null || canvas.getPageCount() <= 0) return;
        final int page = canvas.getCurrentPage();
        final String key = source.getAbsolutePath() + ":" + source.lastModified() + ":" + page;
        if (key.equals(contentKey)) return;
        contentKey = key;
        final int token = ++contentToken;
        textElements = new JSONArray();
        imageElements = new JSONArray();
        canvas.setPageTextRects(null);
        io.execute(() -> {
            String textJson = "[]";
            String imageJson = "[]";
            try {
                textJson = app.getEngine().getPageTextElements(source, page);
            } catch (Throwable ignored) {
            }
            try {
                imageJson = app.getEngine().getPageImages(source, page);
            } catch (Throwable ignored) {
            }
            final String tj = textJson;
            final String ij = imageJson;
            runOnUiThread(() -> {
                if (token != contentToken || isFinishing() || isDestroyed()) return;
                try {
                    textElements = new JSONArray(tj);
                } catch (Exception e) {
                    textElements = new JSONArray();
                }
                try {
                    imageElements = new JSONArray(ij);
                } catch (Exception e) {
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
            });
        });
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
        new AlertDialog.Builder(this)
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
                .show();
    }

    private void applyPdfTextEdit(JSONObject element, String newText, boolean removed) {
        final String elementJson = element.toString();
        final String optsJson;
        try {
            JSONObject opts = new JSONObject();
            opts.put("fontSize", element.optDouble("size", 12.0));
            opts.put("color", element.optString("color", "#111827"));
            opts.put("family", element.optString("family", "sans"));
            opts.put("bold", element.optBoolean("bold", false));
            opts.put("italic", element.optBoolean("italic", false));
            optsJson = opts.toString();
        } catch (Exception e) {
            toast(getString(R.string.text_edit_failed));
            return;
        }
        saveThen(true, () -> {
            showProgress(getString(R.string.loading));
            final File source = file;
            final int pageIndex = canvas.getCurrentPage();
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
                getString(R.string.rotate_image),
                getString(R.string.remove_image)
        };
        new AlertDialog.Builder(this)
                .setTitle(R.string.image_edit_title)
                .setItems(actions, (dialog, which) -> {
                    if (which == 0) {
                        pendingImageOpJson = element.toString();
                        try {
                            imagePickerLauncher.launch("image/*");
                        } catch (Exception e) {
                            pendingImageOpJson = null;
                            toast(getString(R.string.image_pick_failed));
                        }
                    } else if (which == 1) {
                        applyPdfImageOp(element.toString(), "{\"rotation\":90}", false);
                    } else {
                        applyPdfImageOp(element.toString(), "{\"remove\":true}", true);
                    }
                })
                .show();
    }

    private void applyPdfImageOp(String opJson, String optsJson, boolean removed) {
        saveThen(true, () -> {
            showProgress(getString(R.string.loading));
            final File source = file;
            final int pageIndex = canvas.getCurrentPage();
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
        pendingImageOpJson = null;
        if (opJson == null) return;
        saveThen(true, () -> {
            showProgress(getString(R.string.loading));
            final File source = file;
            final int pageIndex = canvas.getCurrentPage();
            io.execute(() -> {
                File jpg = null;
                File tmp = null;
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
                    Bitmap decoded;
                    try (InputStream in = getContentResolver().openInputStream(uri)) {
                        decoded = BitmapFactory.decodeStream(in, null, decodeOpts);
                    }
                    if (decoded == null) throw new IllegalArgumentException("Unsupported image");
                    Bitmap flat = Bitmap.createBitmap(decoded.getWidth(), decoded.getHeight(),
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
                }
            });
        });
    }

    /* ------------------------------------------------------------------ */
    /* Helpers                                                            */
    /* ------------------------------------------------------------------ */

    private void showProgress(String text) {
        if (progressText != null) progressText.setText(text);
        if (progressOverlay != null) progressOverlay.setVisibility(View.VISIBLE);
    }

    private void hideProgress() {
        if (progressOverlay != null) progressOverlay.setVisibility(View.GONE);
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
