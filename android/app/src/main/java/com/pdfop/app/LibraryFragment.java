package com.pdfop.app;

import android.content.Context;
import android.graphics.Rect;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.PopupMenu;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.Fragment;
import androidx.recyclerview.widget.GridLayoutManager;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import com.google.android.material.chip.Chip;
import com.google.android.material.chip.ChipGroup;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.floatingactionbutton.ExtendedFloatingActionButton;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/** Native document library with search, filters, sorting and document actions. */
public class LibraryFragment extends Fragment implements DocumentAdapter.Listener {
    private static final String ARG_FAVORITES = "favorites";
    private static final String STATE_QUERY = "query";
    private static final String STATE_FILTER = "filter";
    private static final String STATE_SORT = "sort";
    private static final String STATE_GRID = "grid";

    private boolean favoritesOnly;
    private String query = "";
    private String filter = "all";
    private String sort = "modified";
    private boolean grid = true;

    private final List<Document> allDocs = new ArrayList<>();
    private final List<Document> shownDocs = new ArrayList<>();

    private TextView titleView;
    private TextView subtitleView;
    private EditText searchInput;
    private ImageButton clearSearch;
    private ImageButton sortButton;
    private ImageButton viewButton;
    private ChipGroup filterRow;
    private Chip filterAll;
    private Chip filterPdfs;
    private Chip filterNotes;
    private Chip filterFavorites;
    private RecyclerView recycler;
    private View emptyView;
    private TextView emptyTitle;
    private TextView emptySubtitle;
    private View emptyAction;
    private DocumentAdapter adapter;

    public static LibraryFragment newInstance(boolean favorites) {
        LibraryFragment fragment = new LibraryFragment();
        Bundle args = new Bundle();
        args.putBoolean(ARG_FAVORITES, favorites);
        fragment.setArguments(args);
        return fragment;
    }

    @Override
    public void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (getArguments() != null) favoritesOnly = getArguments().getBoolean(ARG_FAVORITES, false);
        if (favoritesOnly) filter = "favorites";
        if (savedInstanceState != null) {
            query = savedInstanceState.getString(STATE_QUERY, "");
            filter = savedInstanceState.getString(STATE_FILTER, filter);
            sort = savedInstanceState.getString(STATE_SORT, sort);
            grid = savedInstanceState.getBoolean(STATE_GRID, grid);
            if (favoritesOnly) filter = "favorites";
        }
    }

    @Override
    public void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putString(STATE_QUERY, query);
        outState.putString(STATE_FILTER, filter);
        outState.putString(STATE_SORT, sort);
        outState.putBoolean(STATE_GRID, grid);
    }

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container,
                             @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_library, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        titleView = view.findViewById(R.id.library_title);
        subtitleView = view.findViewById(R.id.library_subtitle);
        searchInput = view.findViewById(R.id.search_input);
        clearSearch = view.findViewById(R.id.btn_clear_search);
        sortButton = view.findViewById(R.id.btn_sort);
        viewButton = view.findViewById(R.id.btn_view);
        filterRow = view.findViewById(R.id.filter_row);
        filterAll = view.findViewById(R.id.filter_all);
        filterPdfs = view.findViewById(R.id.filter_pdfs);
        filterNotes = view.findViewById(R.id.filter_notes);
        filterFavorites = view.findViewById(R.id.filter_favorites);
        recycler = view.findViewById(R.id.library_recycler);
        emptyView = view.findViewById(R.id.empty_view);
        emptyTitle = view.findViewById(R.id.empty_title);
        emptySubtitle = view.findViewById(R.id.empty_subtitle);
        emptyAction = view.findViewById(R.id.empty_action);

        adapter = new DocumentAdapter(requireContext(), this);
        adapter.setGrid(grid);
        recycler.setLayoutManager(grid
                ? new GridLayoutManager(requireContext(), 2)
                : new LinearLayoutManager(requireContext()));
        recycler.setAdapter(adapter);

        titleView.setText(favoritesOnly ? R.string.favorites_title : R.string.home_title);
        if (favoritesOnly) {
            filterRow.setVisibility(View.GONE);
        }

        searchInput.setText(query);
        searchInput.setSelection(searchInput.getText().length());
        clearSearch.setVisibility(query.isEmpty() ? View.GONE : View.VISIBLE);
        searchInput.addTextChangedListener(new TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {
            }

            @Override
            public void onTextChanged(CharSequence s, int start, int before, int count) {
            }

            @Override
            public void afterTextChanged(Editable s) {
                query = s == null ? "" : s.toString().trim();
                clearSearch.setVisibility(query.isEmpty() ? View.GONE : View.VISIBLE);
                refresh();
            }
        });
        clearSearch.setOnClickListener(v -> searchInput.setText(""));

        filterRow.setSelectionRequired(true);
        filterAll.setOnClickListener(v -> setFilter("all"));
        filterPdfs.setOnClickListener(v -> setFilter("pdfs"));
        filterNotes.setOnClickListener(v -> setFilter("notes"));
        filterFavorites.setOnClickListener(v -> setFilter("favorites"));

        sortButton.setOnClickListener(this::showSortMenu);
        viewButton.setOnClickListener(v -> toggleView());

        View fab = view.findViewById(R.id.fab_new);
        fab.setOnClickListener(v -> {
            if (getActivity() instanceof MainActivity) ((MainActivity) getActivity()).showNewSheet();
        });
        view.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
            Rect visible = new Rect();
            view.getWindowVisibleDisplayFrame(visible);
            int screenHeight = view.getRootView().getHeight();
            boolean imeVisible = screenHeight > 0
                    && screenHeight - visible.bottom > screenHeight * 0.15f;
            int target = imeVisible ? View.GONE : View.VISIBLE;
            if (fab.getVisibility() != target) fab.setVisibility(target);
        });
        emptyAction.setOnClickListener(v -> {
            if (getActivity() instanceof MainActivity) ((MainActivity) getActivity()).pickPdf();
        });

        updateFilterPills();
        updateViewButton();
        refresh();
    }

    @Override
    public void onResume() {
        super.onResume();
        refresh();
    }

    @Override
    public void onHiddenChanged(boolean hidden) {
        super.onHiddenChanged(hidden);
        if (!hidden) refresh();
    }

    private void setFilter(String value) {
        if (favoritesOnly) return;
        filter = value;
        updateFilterPills();
        refresh();
    }

    private void updateFilterPills() {
        setChipChecked(filterAll, "all".equals(filter));
        setChipChecked(filterPdfs, "pdfs".equals(filter));
        setChipChecked(filterNotes, "notes".equals(filter));
        setChipChecked(filterFavorites, "favorites".equals(filter));
    }

    private void setChipChecked(Chip chip, boolean checked) {
        if (chip != null && chip.isChecked() != checked) chip.setChecked(checked);
    }

    private void toggleView() {
        grid = !grid;
        adapter.setGrid(grid);
        recycler.setLayoutManager(grid
                ? new GridLayoutManager(requireContext(), 2)
                : new LinearLayoutManager(requireContext()));
        recycler.scheduleLayoutAnimation();
        updateViewButton();
    }

    private void updateViewButton() {
        viewButton.setImageResource(grid ? R.drawable.ic_list : R.drawable.ic_grid);
        viewButton.setContentDescription(getString(grid ? R.string.list_view : R.string.grid_view));
    }

    private void showSortMenu(View anchor) {
        PopupMenu popup = new PopupMenu(requireContext(), anchor);
        popup.getMenuInflater().inflate(R.menu.menu_sort, popup.getMenu());
        popup.setOnMenuItemClickListener(item -> {
            int id = item.getItemId();
            if (id == R.id.sort_name) sort = "name";
            else if (id == R.id.sort_modified) sort = "modified";
            else if (id == R.id.sort_created) sort = "created";
            else if (id == R.id.sort_size) sort = "size";
            refresh();
            return true;
        });
        popup.show();
    }

    private void refresh() {
        if (getContext() == null || adapter == null) return;
        PdfStudioApplication app = PdfStudioApplication.get(requireContext());
        allDocs.clear();
        allDocs.addAll(app.getRepository().list());

        shownDocs.clear();
        String q = query.toLowerCase(Locale.US);
        for (Document d : allDocs) {
            if (favoritesOnly && !d.favorite) continue;
            if (!favoritesOnly) {
                if ("favorites".equals(filter) && !d.favorite) continue;
                if ("pdfs".equals(filter) && !"pdf".equals(d.kind)) continue;
                if ("notes".equals(filter) && !"note".equals(d.kind)) continue;
            }
            if (!q.isEmpty() && !d.title.toLowerCase(Locale.US).contains(q)) continue;
            shownDocs.add(d);
        }

        Collections.sort(shownDocs, (a, b) -> {
            switch (sort) {
                case "name":
                    return a.title.compareToIgnoreCase(b.title);
                case "created":
                    return Long.compare(b.createdAt, a.createdAt);
                case "size":
                    return Long.compare(b.size, a.size);
                case "modified":
                default:
                    return Long.compare(b.modifiedAt, a.modifiedAt);
            }
        });

        adapter.setItems(shownDocs);
        int count = shownDocs.size();
        subtitleView.setText(count == 1
                ? getString(R.string.library_count_one)
                : getString(R.string.library_count, count));

        if (shownDocs.isEmpty()) {
            emptyView.setVisibility(View.VISIBLE);
            boolean showingFavorites = favoritesOnly || "favorites".equals(filter);
            if (showingFavorites && q.isEmpty()) {
                emptyTitle.setText(R.string.empty_favorites_title);
                emptySubtitle.setText(R.string.empty_favorites_subtitle);
                emptyAction.setVisibility(View.GONE);
            } else if (allDocs.isEmpty()) {
                emptyTitle.setText(R.string.empty_title);
                emptySubtitle.setText(R.string.empty_subtitle);
                emptyAction.setVisibility(favoritesOnly ? View.GONE : View.VISIBLE);
            } else {
                emptyTitle.setText(R.string.no_results);
                emptySubtitle.setText("");
                emptyAction.setVisibility(View.GONE);
            }
        } else {
            emptyView.setVisibility(View.GONE);
        }
    }

    @Override
    public void onOpen(Document doc) {
        if (getActivity() instanceof MainActivity) ((MainActivity) getActivity()).openDocument(doc.id);
    }

    @Override
    public void onFavorite(Document doc) {
        PdfStudioApplication.get(requireContext()).getRepository().toggleFavorite(doc.id);
        refresh();
    }

    @Override
    public void onMenu(Document doc, View anchor) {
        PopupMenu popup = new PopupMenu(requireContext(), anchor);
        popup.getMenuInflater().inflate(R.menu.menu_document, popup.getMenu());
        popup.getMenu().findItem(R.id.action_favorite)
                .setTitle(doc.favorite ? R.string.unfavorite : R.string.favorite);
        popup.setOnMenuItemClickListener(item -> {
            int id = item.getItemId();
            if (id == R.id.action_rename) {
                showRenameDialog(doc);
                return true;
            }
            if (id == R.id.action_duplicate) {
                PdfStudioApplication.get(requireContext()).getRepository().duplicate(doc.id);
                refresh();
                return true;
            }
            if (id == R.id.action_favorite) {
                PdfStudioApplication.get(requireContext()).getRepository().toggleFavorite(doc.id);
                refresh();
                return true;
            }
            if (id == R.id.action_share) {
                shareDocument(doc);
                return true;
            }
            if (id == R.id.action_delete) {
                confirmDelete(doc);
                return true;
            }
            return false;
        });
        popup.show();
    }

    private void showRenameDialog(Document doc) {
        Context context = requireContext();
        android.app.Activity activity = getActivity();
        if (activity == null) return;
        EditText input = new EditText(context);
        input.setSingleLine(true);
        input.setText(doc.title);
        input.setSelection(input.getText().length());
        int pad = FormatUtils.dp(context, 20);
        input.setPadding(pad, input.getPaddingTop(), pad, input.getPaddingBottom());
        GlassUI.showAlert(new MaterialAlertDialogBuilder(context)
                .setTitle(R.string.rename)
                .setView(input)
                .setPositiveButton(R.string.save, (dialog, which) -> {
                    String value = input.getText().toString().trim();
                    if (!value.isEmpty()) {
                        PdfStudioApplication.get(context).getRepository().rename(doc.id, value);
                        refresh();
                    }
                })
                .setNegativeButton(R.string.cancel, null), activity);
    }

    private void confirmDelete(Document doc) {
        Context context = requireContext();
        android.app.Activity activity = getActivity();
        if (activity == null) return;
        GlassUI.showAlert(new MaterialAlertDialogBuilder(context)
                .setTitle(R.string.delete_confirm_title)
                .setMessage(R.string.delete_confirm_message)
                .setPositiveButton(R.string.delete, (dialog, which) -> {
                    PdfStudioApplication.get(context).getRepository().delete(doc.id);
                    refresh();
                })
                .setNegativeButton(R.string.cancel, null), activity);
    }

    private void shareDocument(Document doc) {
        final androidx.fragment.app.FragmentActivity activity = getActivity();
        if (activity == null) return;
        final Context appContext = activity.getApplicationContext();
        File file = PdfStudioApplication.get(appContext).getRepository().getFile(doc.id);
        if (file == null || !file.isFile()) return;
        final String title = doc.title;
        new Thread(() -> {
            try {
                File cached = FileSaver.copyToCacheExport(appContext, file, title + ".pdf");
                activity.runOnUiThread(() -> {
                    if (activity.isFinishing() || activity.isDestroyed()) return;
                    try {
                        FileSaver.shareFile(activity, cached, "application/pdf", title);
                    } catch (Throwable t) {
                        Toast.makeText(activity, R.string.export_failed, Toast.LENGTH_LONG).show();
                    }
                });
            } catch (Throwable t) {
                activity.runOnUiThread(() -> {
                    if (activity.isFinishing() || activity.isDestroyed()) return;
                    Toast.makeText(activity, R.string.export_failed, Toast.LENGTH_LONG).show();
                });
            }
        }).start();
    }
}
