package com.pdfop.app;

import android.content.res.Configuration;
import android.content.res.Resources;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.fragment.app.Fragment;

/** Appearance, default app, storage and about settings. */
public class SettingsFragment extends Fragment {
    private LinearLayout themeGroup;
    private TextView storageSummary;
    private TextView storageDetail;
    private TextView versionValue;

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
        storageSummary = view.findViewById(R.id.storage_summary);
        storageDetail = view.findViewById(R.id.storage_detail);
        versionValue = view.findViewById(R.id.version_value);

        populateThemes();

        view.findViewById(R.id.row_default_app).setOnClickListener(v -> {
            if (getActivity() != null) ToolLauncher.openDefaultAppSettings(getActivity());
        });

        view.findViewById(R.id.row_check_updates).setOnClickListener(v -> {
            if (getActivity() != null) UpdateManager.checkAndPrompt(getActivity());
        });

        view.findViewById(R.id.btn_clear_library).setOnClickListener(v -> {
            new AlertDialog.Builder(requireContext())
                    .setTitle(R.string.clear_library)
                    .setMessage(R.string.clear_library_confirm)
                    .setPositiveButton(R.string.delete, (dialog, which) -> {
                        app.getRepository().clearAll();
                        updateStorage();
                    })
                    .setNegativeButton(R.string.cancel, null)
                    .show();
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
    }

    private void populateThemes() {
        if (themeGroup == null || getContext() == null) return;
        themeGroup.removeAllViews();
        String current = Themes.currentKey(requireContext());
        int ink = Themes.color(requireContext(), R.attr.pdfInk);
        int size = FormatUtils.dp(requireContext(), 20);
        int padH = FormatUtils.dp(requireContext(), 10);
        int padV = FormatUtils.dp(requireContext(), 7);
        for (Themes.Option option : Themes.all()) {
            LinearLayout row = new LinearLayout(requireContext());
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(padH, padV, padH, padV);
            row.setBackgroundResource(android.R.drawable.list_selector_background);
            row.setClickable(true);
            row.setFocusable(true);

            View swatch = new View(requireContext());
            GradientDrawable gd = new GradientDrawable();
            gd.setShape(GradientDrawable.OVAL);
            gd.setColor(option.swatch);
            gd.setStroke(Math.max(1, FormatUtils.dp(requireContext(), 1)),
                    Themes.color(requireContext(), R.attr.pdfDivider));
            swatch.setBackground(gd);
            LinearLayout.LayoutParams swLp = new LinearLayout.LayoutParams(size, size);
            swLp.setMarginEnd(FormatUtils.dp(requireContext(), 12));
            row.addView(swatch, swLp);

            TextView label = new TextView(requireContext());
            label.setText(option.labelRes);
            label.setTextColor(ink);
            label.setTextSize(15f);
            row.addView(label, new LinearLayout.LayoutParams(0,
                    ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

            RadioButton radio = new RadioButton(requireContext());
            radio.setClickable(false);
            radio.setFocusable(false);
            radio.setChecked(option.key.equals(current));
            row.addView(radio);

            row.setOnClickListener(v -> {
                if (getActivity() == null) return;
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
                PdfStudioApplication.get(requireContext()).setThemeKey(option.key);
                // Changing the resolved night mode already recreates started activities.
                // When only the theme overlay changes (or a forced dark/light theme matches
                // the current system mode) recreate explicitly so the overlay is applied.
                if (currentNight == targetNight) getActivity().recreate();
            });
            themeGroup.addView(row);
        }
    }

    private void updateStorage() {
        if (getContext() == null || storageSummary == null) return;
        LibraryRepository repo = PdfStudioApplication.get(requireContext()).getRepository();
        int count = repo.list().size();
        storageSummary.setText(getString(R.string.storage_summary, count, FormatUtils.formatSize(repo.totalSize())));
    }
}
