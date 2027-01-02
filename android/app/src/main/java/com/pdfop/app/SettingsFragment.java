package com.pdfop.app;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.content.res.Resources;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.util.TypedValue;
import android.transition.AutoTransition;
import android.transition.TransitionManager;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import androidx.fragment.app.Fragment;

/** Appearance, default app, storage and about settings. */
public class SettingsFragment extends Fragment {
    private static final String KEY_CUSTOMIZE_EXPANDED = "customize_expanded";

    private LinearLayout themeGroup;
    private LinearLayout customizePanel;
    private View rowCustomize;
    private View customizeSwatch;
    private TextView customizeSubtitle;
    private ImageView customizeChevron;
    private TextView storageSummary;
    private TextView storageDetail;
    private TextView versionValue;
    private boolean customizeExpanded;

    @Nullable
    @Override
    public View onCreateView(@NonNull LayoutInflater inflater, @Nullable ViewGroup container,
                             @Nullable Bundle savedInstanceState) {
        return inflater.inflate(R.layout.fragment_settings, container, false);
    }

    @Override
    public void onViewCreated(@NonNull View view, @Nullable Bundle savedInstanceState) {
        super.onViewCreated(view, savedInstanceState);
        PdfStudioApplication app = PdfStudioApplication.get(requireContext());
        themeGroup = view.findViewById(R.id.theme_group);
        customizePanel = view.findViewById(R.id.customize_panel);
        rowCustomize = view.findViewById(R.id.row_customize);
        customizeSwatch = view.findViewById(R.id.customize_swatch);
        customizeSubtitle = view.findViewById(R.id.customize_subtitle);
        customizeChevron = view.findViewById(R.id.customize_chevron);
        storageSummary = view.findViewById(R.id.storage_summary);
        storageDetail = view.findViewById(R.id.storage_detail);
        versionValue = view.findViewById(R.id.version_value);

        SharedPreferences prefs = requireContext()
                .getSharedPreferences(PdfStudioApplication.PREFS, Context.MODE_PRIVATE);
        customizeExpanded = prefs.getBoolean(KEY_CUSTOMIZE_EXPANDED, false);
        applyExpandedState(customizeExpanded, false);
        rowCustomize.setOnClickListener(v -> setCustomizeExpanded(!customizeExpanded, true));

        populateThemes();
        updateCustomizeHeader();

        View defaultAppRow = view.findViewById(R.id.row_default_app);
        defaultAppRow.setOnClickListener(v -> {
            if (getActivity() != null) ToolLauncher.openDefaultAppSettings(getActivity());
        });

        View updatesRow = view.findViewById(R.id.row_check_updates);
        updatesRow.setOnClickListener(v -> {
            if (getActivity() != null) UpdateManager.checkAndPrompt(getActivity());
        });

        View clearButton = view.findViewById(R.id.btn_clear_library);
        clearButton.setOnClickListener(v -> {
            Activity activity = getActivity();
            if (activity == null) return;
            GlassUI.showAlert(new MaterialAlertDialogBuilder(requireContext())
                    .setTitle(R.string.clear_library)
                    .setMessage(R.string.clear_library_confirm)
                    .setPositiveButton(R.string.delete, (dialog, which) -> {
                        app.getRepository().clearAll();
                        updateStorage();
                    })
                    .setNegativeButton(R.string.cancel, null), activity);
        });

        String version = "";
        try {
            version = requireContext().getPackageManager()
                    .getPackageInfo(requireContext().getPackageName(), 0).versionName;
        } catch (Exception ignored) {
        }
        versionValue.setText(getString(R.string.version_label, version == null ? "" : version));
        updateStorage();
    }

    @Override
    public void onResume() {
        super.onResume();
        updateStorage();
        updateCustomizeHeader();
    }

    /** Expand the Customize section (used by the native Customize tool shortcut). */
    public void expandCustomize() {
        setCustomizeExpanded(true, true);
    }

    private void setCustomizeExpanded(boolean expanded, boolean animate) {
        if (customizePanel == null) return;
        if (customizeExpanded == expanded && customizePanel.getVisibility() ==
                (expanded ? View.VISIBLE : View.GONE)) {
            return;
        }
        customizeExpanded = expanded;
        persistExpanded(expanded);
        applyExpandedState(expanded, animate);
    }

    private void applyExpandedState(boolean expanded, boolean animate) {
        if (customizePanel == null) return;
        if (animate && customizePanel.getParent() instanceof ViewGroup) {
            AutoTransition transition = new AutoTransition();
            transition.setDuration(220);
            TransitionManager.beginDelayedTransition((ViewGroup) customizePanel.getParent(), transition);
        }
        customizePanel.setVisibility(expanded ? View.VISIBLE : View.GONE);
        if (customizeChevron != null) {
            customizeChevron.animate()
                    .rotation(expanded ? 180f : 0f)
                    .setDuration(animate ? 220 : 0)
                    .start();
        }
    }

    private void persistExpanded(boolean expanded) {
        if (getContext() == null) return;
        getContext().getSharedPreferences(PdfStudioApplication.PREFS, Context.MODE_PRIVATE)
                .edit().putBoolean(KEY_CUSTOMIZE_EXPANDED, expanded).apply();
    }

    private void updateCustomizeHeader() {
        if (getContext() == null || customizeSubtitle == null) return;
        Themes.Option option = Themes.find(Themes.currentKey(requireContext()));
        customizeSubtitle.setText(getString(R.string.customize_current_theme,
                getString(option.labelRes)));
        if (customizeSwatch != null) {
            GradientDrawable gd = new GradientDrawable();
            gd.setShape(GradientDrawable.OVAL);
            gd.setColor(option.swatch);
            gd.setStroke(Math.max(1, FormatUtils.dp(requireContext(), 1)),
                    Themes.color(requireContext(), R.attr.pdfInkMuted));
            customizeSwatch.setBackground(gd);
        }
    }

    private void populateThemes() {
        if (themeGroup == null || getContext() == null) return;
        themeGroup.removeAllViews();
        String current = Themes.currentKey(requireContext());
        int ink = Themes.color(requireContext(), R.attr.pdfInk);
        int brand = Themes.color(requireContext(), R.attr.pdfBrand);
        int brandDark = Themes.color(requireContext(), R.attr.pdfBrandDark);
        int size = FormatUtils.dp(requireContext(), 20);
        int padH = FormatUtils.dp(requireContext(), 12);
        int padV = FormatUtils.dp(requireContext(), 10);
        int checkSize = FormatUtils.dp(requireContext(), 22);
        for (Themes.Option option : Themes.all()) {
            boolean selected = option.key.equals(current);
            LinearLayout row = new LinearLayout(requireContext());
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(padH, padV, padH, padV);
            row.setClickable(true);
            row.setFocusable(true);
            row.setBackgroundResource(R.drawable.bg_theme_row);
            row.setSelected(selected);
            TypedValue ripple = new TypedValue();
            if (requireContext().getTheme().resolveAttribute(
                    android.R.attr.selectableItemBackground, ripple, true)) {
                row.setForeground(ContextCompat.getDrawable(requireContext(), ripple.resourceId));
            }

            View swatch = new View(requireContext());
            GradientDrawable gd = new GradientDrawable();
            gd.setShape(GradientDrawable.OVAL);
            gd.setColor(option.swatch);
            gd.setStroke(Math.max(1, FormatUtils.dp(requireContext(), 1)),
                    Themes.color(requireContext(), R.attr.pdfInkMuted));
            swatch.setBackground(gd);
            LinearLayout.LayoutParams swLp = new LinearLayout.LayoutParams(size, size);
            swLp.setMarginEnd(FormatUtils.dp(requireContext(), 12));
            row.addView(swatch, swLp);

            TextView label = new TextView(requireContext());
            label.setText(option.labelRes);
            label.setTextColor(selected ? brandDark : ink);
            label.setTextSize(15f);
            if (selected) {
                label.setTypeface(android.graphics.Typeface.create(
                        "sans-serif-medium", android.graphics.Typeface.NORMAL));
            }
            row.addView(label, new LinearLayout.LayoutParams(0,
                    ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

            ImageView check = new ImageView(requireContext());
            check.setImageResource(R.drawable.ic_check);
            check.setImageTintList(ColorStateList.valueOf(brand));
            check.setAlpha(selected ? 1f : 0f);
            row.addView(check, new LinearLayout.LayoutParams(checkSize, checkSize));

            row.setOnClickListener(v -> applyThemeOption(option));
            themeGroup.addView(row);
        }
    }

    private void applyThemeOption(Themes.Option option) {
        Activity activity = getActivity();
        if (activity == null || getContext() == null) return;
        if (option.key.equals(Themes.currentKey(requireContext()))) return;
        int currentNight = getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK;
        int systemNight = Resources.getSystem().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK;
        boolean targetDark = "system".equals(option.key)
                ? systemNight == Configuration.UI_MODE_NIGHT_YES
                : option.dark;
        int targetNight = targetDark
                ? Configuration.UI_MODE_NIGHT_YES : Configuration.UI_MODE_NIGHT_NO;
        // Keep the Customize section open across the theme recreation.
        persistExpanded(true);
        PdfStudioApplication.get(requireContext()).setThemeKey(option.key);
        // Changing the resolved night mode already recreates started activities.
        // When only the theme overlay changes (or a forced dark/light theme matches
        // the current system mode) recreate explicitly so the overlay is applied.
        if (currentNight == targetNight) activity.recreate();
    }

    private void updateStorage() {
        if (getContext() == null || storageSummary == null) return;
        LibraryRepository repo = PdfStudioApplication.get(requireContext()).getRepository();
        int count = repo.list().size();
        storageSummary.setText(getString(R.string.storage_summary, count, FormatUtils.formatSize(repo.totalSize())));
    }
}
