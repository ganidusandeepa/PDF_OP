package com.pdfop.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.google.android.material.bottomsheet.BottomSheetDialog;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/** Maps every PDF OP tool to either a native flow or the embedded full editor. */
public final class ToolLauncher {
    private ToolLauncher() {
    }

    public static class Tool {
        public final String id;
        public final int labelRes;
        public final int iconRes;
        public final int subtitleRes;
        public final boolean requiresDoc;
        public final boolean nativeTool;

        Tool(String id, int labelRes, int iconRes, int subtitleRes, boolean requiresDoc, boolean nativeTool) {
            this.id = id;
            this.labelRes = labelRes;
            this.iconRes = iconRes;
            this.subtitleRes = subtitleRes;
            this.requiresDoc = requiresDoc;
            this.nativeTool = nativeTool;
        }
    }

    public static class Section {
        public final int titleRes;
        public final List<Tool> tools;

        Section(int titleRes, List<Tool> tools) {
            this.titleRes = titleRes;
            this.tools = tools;
        }
    }

    private static List<Section> sections;

    public static synchronized List<Section> sections() {
        if (sections != null) return sections;
        List<Section> list = new ArrayList<>();

        List<Tool> create = new ArrayList<>();
        create.add(new Tool("scan", R.string.scan_document, R.drawable.ic_scan, R.string.tool_scan_subtitle, false, true));
        create.add(new Tool("blank", R.string.blank_pdf, R.drawable.ic_blank, R.string.tool_blank_subtitle, false, true));
        create.add(new Tool("text", R.string.text_to_pdf, R.drawable.ic_text, R.string.tool_text_subtitle, false, true));
        create.add(new Tool("images", R.string.images_to_pdf, R.drawable.ic_image, R.string.tool_images_subtitle, false, true));
        create.add(new Tool("import", R.string.import_pdf, R.drawable.ic_folder, R.string.tool_import_subtitle, false, true));
        create.add(new Tool("create", R.string.create, R.drawable.ic_create, R.string.tool_create_subtitle, false, true));
        create.add(new Tool("combine", R.string.combine, R.drawable.ic_combine, R.string.tool_combine_subtitle, false, true));
        list.add(new Section(R.string.section_create, create));

        List<Tool> edit = new ArrayList<>();
        edit.add(new Tool("organize", R.string.organize, R.drawable.ic_pages, R.string.tool_organize_subtitle, true, false));
        edit.add(new Tool("forms", R.string.fill_sign, R.drawable.ic_fill_sign, R.string.tool_forms_subtitle, true, false));
        edit.add(new Tool("ocr", R.string.ocr, R.drawable.ic_ocr, R.string.tool_ocr_subtitle, true, false));
        edit.add(new Tool("translate", R.string.translate, R.drawable.ic_translate, R.string.tool_translate_subtitle, true, false));
        edit.add(new Tool("header", R.string.header_footer, R.drawable.ic_header, R.string.tool_header_subtitle, true, false));
        edit.add(new Tool("pagenumbers", R.string.page_numbers, R.drawable.ic_page, R.string.tool_header_subtitle, true, false));
        edit.add(new Tool("watermark", R.string.watermark, R.drawable.ic_watermark, R.string.tool_watermark_subtitle, true, false));
        edit.add(new Tool("compress", R.string.compress, R.drawable.ic_compress, R.string.tool_compress_subtitle, true, false));
        edit.add(new Tool("protect", R.string.protect, R.drawable.ic_protect, R.string.tool_protect_subtitle, true, false));
        edit.add(new Tool("read", R.string.read_aloud, R.drawable.ic_read, R.string.tool_read_subtitle, true, false));
        edit.add(new Tool("bookmarks", R.string.bookmarks, R.drawable.ic_bookmark, R.string.tool_bookmarks_subtitle, true, false));
        edit.add(new Tool("signature", R.string.signature, R.drawable.ic_sign, R.string.tool_signature_subtitle, true, false));
        edit.add(new Tool("new-comment", R.string.comments, R.drawable.ic_note, R.string.tool_comments_subtitle, true, false));
        edit.add(new Tool("fill-mode", R.string.fill_fields, R.drawable.ic_edit_text, R.string.tool_forms_subtitle, true, false));
        list.add(new Section(R.string.section_edit, edit));

        List<Tool> more = new ArrayList<>();
        more.add(new Tool("share", R.string.share_review, R.drawable.ic_share, R.string.tool_share_subtitle, true, false));
        more.add(new Tool("send-sign", R.string.send_sign, R.drawable.ic_send, R.string.tool_send_sign_subtitle, true, false));
        more.add(new Tool("export", R.string.export, R.drawable.ic_export, R.string.tool_export_subtitle, true, false));
        more.add(new Tool("cloud", R.string.cloud_storage, R.drawable.ic_cloud, R.string.tool_cloud_subtitle, false, true));
        more.add(new Tool("customize", R.string.accessibility, R.drawable.ic_palette, R.string.tool_customize_subtitle, false, false));
        more.add(new Tool("default-app", R.string.default_pdf_app, R.drawable.ic_default_app, R.string.tool_default_app_subtitle, false, true));
        more.add(new Tool("editor", R.string.full_editor, R.drawable.ic_open_new, R.string.tool_editor_subtitle, true, false));
        list.add(new Section(R.string.section_more, more));

        sections = list;
        return sections;
    }

    /** Tools that run in the embedded full editor because they need its richer UI. */
    public static boolean isWebTool(String toolId) {
        if (toolId == null) return false;
        switch (toolId) {
            case "editor":
            case "export":
            case "share":
            case "send-sign":
            case "new-comment":
            case "customize":
                return true;
            default:
                return false;
        }
    }



    public static void launch(Activity activity, Tool tool) {
        if (tool.nativeTool) {
            if (!(activity instanceof MainActivity)) return;
            MainActivity main = (MainActivity) activity;
            switch (tool.id) {
                case "scan":
                    main.startScan();
                    break;
                case "blank":
                    main.createBlank();
                    break;
                case "text":
                    main.showTextDialog();
                    break;
                case "images":
                    main.pickImages();
                    break;
                case "import":
                    main.pickPdf();
                    break;
                case "default-app":
                    openDefaultAppSettings(activity);
                    break;
                case "customize":
                    main.showCustomize();
                    break;
                case "create":
                    main.showNewSheet();
                    break;
                case "combine":
                    main.pickCombine();
                    break;
                case "cloud":
                    main.showCloudSheet();
                    break;
                default:
                    break;
            }
            return;
        }
        String label = activity.getString(tool.labelRes);
        if (tool.requiresDoc) {
            showDocumentPicker(activity, tool.id, label);
        } else {
            launchViewer(activity, null, tool.id, label);
        }
    }

    public static void launchViewer(Activity activity, String docId, String toolId) {
        launchViewer(activity, docId, toolId, null);
    }

    public static void launchViewer(Activity activity, String docId, String toolId, String toolLabel) {
        if (isWebTool(toolId)) {
            launchWebEditor(activity, docId, toolId, toolLabel);
            return;
        }
        Intent intent = new Intent(activity, ViewerActivity.class);
        if (docId != null) intent.putExtra(ViewerActivity.EXTRA_DOC_ID, docId);
        if (toolId != null) {
            intent.putExtra(ViewerActivity.EXTRA_TOOL, toolId);
        }
        activity.startActivity(intent);
    }

    public static void launchWebEditor(Activity activity, String docId, String toolId, String toolLabel) {
        Intent intent = new Intent(activity, WebEditorActivity.class);
        if (docId != null) intent.putExtra(WebEditorActivity.EXTRA_DOC_ID, docId);
        if (toolId != null) intent.putExtra(WebEditorActivity.EXTRA_TOOL, toolId);
        if (toolLabel != null) intent.putExtra(WebEditorActivity.EXTRA_TOOL_LABEL, toolLabel);
        activity.startActivity(intent);
    }

    private static void showDocumentPicker(Activity activity, String toolId, String toolLabel) {
        BottomSheetDialog sheet = new BottomSheetDialog(activity);
        View view = LayoutInflater.from(activity).inflate(R.layout.sheet_document_picker, null);
        sheet.setContentView(view);
        RecyclerView list = view.findViewById(R.id.picker_list);
        View empty = view.findViewById(R.id.picker_empty);
        list.setLayoutManager(new LinearLayoutManager(activity));
        List<Document> docs = PdfStudioApplication.get(activity).getRepository().list();
        if (docs.isEmpty()) {
            list.setVisibility(View.GONE);
            empty.setVisibility(View.VISIBLE);
        } else {
            list.setVisibility(View.VISIBLE);
            empty.setVisibility(View.GONE);
            list.setAdapter(new PickerAdapter(activity, docs, doc -> {
                sheet.dismiss();
                launchViewer(activity, doc.id, toolId, toolLabel);
            }));
        }
        view.findViewById(R.id.picker_import).setOnClickListener(v -> {
            sheet.dismiss();
            if (activity instanceof MainActivity) {
                ((MainActivity) activity).pickPdfForTool(toolId, toolLabel);
            }
        });
        GlassUI.enhanceTree(view);
        sheet.show();
        GlassUI.styleSheet(sheet, activity, view);
    }

    public static void openDefaultAppSettings(Activity activity) {
        try {
            activity.startActivity(new Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS));
        } catch (Exception e) {
            try {
                activity.startActivity(new Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + activity.getPackageName())
                ));
            } catch (Exception ignored) {
                Toast.makeText(activity, "Open Android Settings to choose default apps", Toast.LENGTH_LONG).show();
            }
        }
    }

    private interface OnPick {
        void onPick(Document doc);
    }

    private static class PickerAdapter extends RecyclerView.Adapter<PickerAdapter.Holder> {
        private final Context context;
        private final List<Document> docs;
        private final OnPick callback;

        PickerAdapter(Context context, List<Document> docs, OnPick callback) {
            this.context = context;
            this.docs = docs;
            this.callback = callback;
        }

        @NonNull
        @Override
        public Holder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
            View v = LayoutInflater.from(parent.getContext()).inflate(R.layout.item_picker_document, parent, false);
            GlassUI.enhanceTree(v);
            return new Holder(v);
        }

        @Override
        public void onBindViewHolder(@NonNull Holder holder, int position) {
            Document d = docs.get(position);
            holder.title.setText(d.title);
            holder.meta.setText(FormatUtils.documentMeta(context, d));
            File file = new File(new File(context.getFilesDir(), "library"), d.fileName);
            ThumbnailLoader.loadPage(file, 0, d.id + ":" + d.modifiedAt + ":0", holder.thumb);
            holder.itemView.setOnClickListener(v -> callback.onPick(d));
        }

        @Override
        public int getItemCount() {
            return docs.size();
        }

        static class Holder extends RecyclerView.ViewHolder {
            final ImageView thumb;
            final TextView title;
            final TextView meta;

            Holder(@NonNull View itemView) {
                super(itemView);
                thumb = itemView.findViewById(R.id.pick_thumb);
                title = itemView.findViewById(R.id.pick_title);
                meta = itemView.findViewById(R.id.pick_meta);
            }
        }
    }
}
