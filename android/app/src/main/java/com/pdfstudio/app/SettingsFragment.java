package com.pdfstudio.app;

import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.RadioGroup;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AlertDialog;
import androidx.fragment.app.Fragment;

/** Appearance, default app, storage and about settings. */
public class SettingsFragment extends Fragment {
    private RadioGroup themeGroup;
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

        int mode = app.prefs().getInt(PdfStudioApplication.KEY_THEME_MODE, 0);
        if (mode == 1) themeGroup.check(R.id.theme_light);
        else if (mode == 2) themeGroup.check(R.id.theme_dark);
        else themeGroup.check(R.id.theme_system);

        themeGroup.setOnCheckedChangeListener((group, checkedId) -> {
            int newMode = 0;
            if (checkedId == R.id.theme_light) newMode = 1;
            else if (checkedId == R.id.theme_dark) newMode = 2;
            if (newMode != app.prefs().getInt(PdfStudioApplication.KEY_THEME_MODE, 0)) {
                app.setThemeMode(newMode);
            }
        });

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

    private void updateStorage() {
        if (getContext() == null || storageSummary == null) return;
        LibraryRepository repo = PdfStudioApplication.get(requireContext()).getRepository();
        int count = repo.list().size();
        storageSummary.setText(getString(R.string.storage_summary, count, FormatUtils.formatSize(repo.totalSize())));
    }
}
