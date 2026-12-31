package com.pdfop.app;

import android.content.Context;
import android.content.res.ColorStateList;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/** Grid/list adapter for the document library. */
public class DocumentAdapter extends RecyclerView.Adapter<RecyclerView.ViewHolder> {
    public interface Listener {
        void onOpen(Document doc);

        void onMenu(Document doc, View anchor);

        void onFavorite(Document doc);
    }

    private static final int TYPE_LIST = 0;
    private static final int TYPE_GRID = 1;

    private final Context context;
    private final Listener listener;
    private final List<Document> items = new ArrayList<>();
    private boolean grid = true;

    public DocumentAdapter(Context context, Listener listener) {
        this.context = context;
        this.listener = listener;
    }

    public void setItems(List<Document> docs) {
        items.clear();
        if (docs != null) items.addAll(docs);
        notifyDataSetChanged();
    }

    public void setGrid(boolean grid) {
        if (this.grid == grid) return;
        this.grid = grid;
        notifyDataSetChanged();
    }

    public boolean isGrid() {
        return grid;
    }

    @Override
    public int getItemViewType(int position) {
        return grid ? TYPE_GRID : TYPE_LIST;
    }

    @NonNull
    @Override
    public RecyclerView.ViewHolder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        int layout = viewType == TYPE_GRID ? R.layout.item_document_grid : R.layout.item_document_list;
        View v = LayoutInflater.from(parent.getContext()).inflate(layout, parent, false);
        return new DocHolder(v);
    }

    @Override
    public void onBindViewHolder(@NonNull RecyclerView.ViewHolder holder, int position) {
        Document d = items.get(position);
        DocHolder h = (DocHolder) holder;
        h.title.setText(d.title);
        h.meta.setText(grid ? FormatUtils.documentMetaShort(context, d) : FormatUtils.documentMeta(context, d));
        boolean fav = d.favorite;
        h.favorite.setImageResource(fav ? R.drawable.ic_star : R.drawable.ic_star_border);
        h.favorite.setImageTintList(ColorStateList.valueOf(
                Themes.color(context, fav ? R.attr.pdfFavorite : R.attr.pdfInkMuted)));
        h.favorite.setContentDescription(context.getString(fav ? R.string.unfavorite : R.string.favorite));
        File file = new File(new File(context.getFilesDir(), "library"), d.fileName);
        String key = d.id + ":" + d.modifiedAt + ":0";
        ThumbnailLoader.loadPage(file, 0, key, h.thumb);
        h.card.setOnClickListener(v -> {
            Document current = itemAt(h);
            if (current != null) listener.onOpen(current);
        });
        h.more.setOnClickListener(v -> {
            Document current = itemAt(h);
            if (current != null) listener.onMenu(current, v);
        });
        h.favorite.setOnClickListener(v -> {
            Document current = itemAt(h);
            if (current != null) listener.onFavorite(current);
        });
    }

    private Document itemAt(DocHolder holder) {
        int position = holder.getBindingAdapterPosition();
        if (position == RecyclerView.NO_POSITION || position >= items.size()) return null;
        return items.get(position);
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static class DocHolder extends RecyclerView.ViewHolder {
        final View card;
        final ImageView thumb;
        final TextView title;
        final TextView meta;
        final ImageButton favorite;
        final ImageButton more;

        DocHolder(@NonNull View itemView) {
            super(itemView);
            GlassUI.enhanceTree(itemView);
            card = itemView.findViewById(R.id.card_root);
            card.setClipToOutline(true);
            thumb = itemView.findViewById(R.id.doc_thumb);
            title = itemView.findViewById(R.id.doc_title);
            meta = itemView.findViewById(R.id.doc_meta);
            favorite = itemView.findViewById(R.id.doc_favorite);
            more = itemView.findViewById(R.id.doc_more);
        }
    }
}
