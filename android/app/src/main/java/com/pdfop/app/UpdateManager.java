package com.pdfop.app;

import android.animation.ObjectAnimator;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.Dialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.LinearInterpolator;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.lifecycle.Lifecycle;
import androidx.lifecycle.LifecycleOwner;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Checks GitHub Releases for a newer APK, downloads it, verifies SHA-256 and opens the installer. */
public final class UpdateManager {
    public static final String RELEASE_URL =
            "https://api.github.com/repos/ganidusandeepa/PDF_OP/releases/tags/continuous";
    private static final String REPO_PREFIX = "/ganidusandeepa/PDF_OP/releases/download/";
    private static final String PATCHES_URL =
            "https://pdf-op-releases.pages.dev/patches.json";
    private static final String PATCH_HOST = "pdf-op-releases.pages.dev";
    private static final String PATCH_PATH_PREFIX = "/patches/";
    private static final String APK_NAME = "PDF-OP-Android.apk";
    private static final Pattern PATCH_NAME = Pattern.compile(
            "^PDF-OP-Android-from-(\\d+)-to-(\\d+)\\.patch\\.gz$");
    private static final int MAX_RELEASE_BYTES = 1024 * 1024;
    private static final long MAX_APK_BYTES = 700L * 1024L * 1024L;
    private static final long MAX_PATCH_BYTES = 100L * 1024L * 1024L;
    private static final int MAX_PATCH_CHAIN = 16;
    private static final long AUTO_CHECK_INTERVAL_MS = 12L * 60L * 60L * 1000L;
    private static final String PREF_LAST_AUTO_CHECK = "update_last_auto_check";
    private static final String PREF_SKIPPED_BUILD = "update_skipped_build";

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static boolean autoCheckRunning;

    private UpdateManager() {}

    public static final class PatchAsset {
        public int fromBuild = 0;
        public int toBuild = 0;
        public String downloadUrl = "";
        public String sha256 = "";
        public String fileName = "";
        public long size = 0;
    }

    public static final class UpdateInfo {
        public String version = "";
        public int build = 0;
        public String notes = "";
        public String commit = "";
        public String downloadUrl = "";
        public String sha256 = "";
        public String fileName = "";
        public long size = 0;
        public boolean available = false;
        public final List<PatchAsset> patches = new ArrayList<>();
    }

    public interface CheckCallback {
        void onUpdateChecked(UpdateInfo info, String error);
    }

    public static long currentVersionCode(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return info.getLongVersionCode();
            }
            return info.versionCode;
        } catch (Exception e) {
            return 0;
        }
    }

    public static void check(Context context, CheckCallback callback) {
        final Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            UpdateInfo result = null;
            String error = null;
            try {
                JSONObject release = new JSONObject(fetchText(RELEASE_URL, MAX_RELEASE_BYTES));
                if (release.optBoolean("draft", false)) {
                    throw new IOException("GitHub release is a draft");
                }
                String body = release.optString("body", "");
                String version = metaValue(body, "Version");
                int baseBuild = parseMetaInt(body, "Build");
                int androidBuild = parseMetaInt(body, "Android-VersionCode");
                int build = androidBuild >= 0 ? androidBuild : (baseBuild >= 0 ? baseBuild + 1000 : -1);
                String commit = metaValue(body, "Commit");
                if (version.isEmpty() || build < 0) {
                    throw new IOException("GitHub release is missing version information");
                }
                JSONArray assets = release.optJSONArray("assets");
                JSONObject apk = null;
                if (assets != null) {
                    for (int i = 0; i < assets.length(); i++) {
                        JSONObject asset = assets.optJSONObject(i);
                        if (asset != null && APK_NAME.equals(asset.optString("name"))) {
                            apk = asset;
                            break;
                        }
                    }
                }
                if (apk == null) {
                    throw new IOException("GitHub release is missing " + APK_NAME);
                }
                String digest = apk.optString("digest", "").trim().toLowerCase(Locale.US);
                if (!digest.startsWith("sha256:")) {
                    throw new IOException("GitHub release asset is missing a SHA-256 digest");
                }
                UpdateInfo info = new UpdateInfo();
                info.version = version;
                info.build = build;
                info.commit = commit;
                info.notes = "PDF OP " + version + " (build " + build + ") from commit " + commit + ".";
                info.downloadUrl = apk.optString("browser_download_url", "");
                info.sha256 = digest.substring("sha256:".length());
                info.fileName = APK_NAME;
                info.size = apk.optLong("size", 0);
                if (!isValidAssetUrl(info.downloadUrl, info.fileName)) {
                    throw new IOException("GitHub release has an invalid download URL");
                }
                if (!info.sha256.matches("[0-9a-f]{64}")) {
                    throw new IOException("GitHub release has an invalid checksum");
                }
                long current = currentVersionCode(app);
                info.available = info.build > current;
                if (info.available) {
                    loadPatches(info);
                }
                result = info;
            } catch (Exception e) {
                error = e.getMessage() == null ? "Could not check for updates" : e.getMessage();
            }
            final UpdateInfo out = result;
            final String err = error;
            MAIN.post(() -> callback.onUpdateChecked(out, err));
        });
    }

    /**
     * Patches are listed in an unlisted update manifest rather than in the
     * GitHub release assets so the release page and website only show
     * installable packages. Missing or invalid patch metadata is non-fatal:
     * the updater simply falls back to the full APK.
     */
    private static void loadPatches(UpdateInfo info) {
        try {
            JSONObject manifest = new JSONObject(fetchText(PATCHES_URL, MAX_RELEASE_BYTES));
            JSONArray patches = manifest.optJSONArray("patches");
            if (patches == null) return;
            for (int i = 0; i < patches.length(); i++) {
                JSONObject entry = patches.optJSONObject(i);
                if (entry == null) continue;
                String assetName = entry.optString("name", "");
                Matcher matcher = PATCH_NAME.matcher(assetName);
                if (!matcher.matches()) continue;
                int from;
                int to;
                try {
                    from = Integer.parseInt(matcher.group(1));
                    to = Integer.parseInt(matcher.group(2));
                } catch (Exception e) {
                    continue;
                }
                if (entry.optInt("from", -1) != from || entry.optInt("to", -1) != to) continue;
                if (from <= 0 || to <= from || to > info.build) continue;
                String patchSha = entry.optString("sha256", "").trim().toLowerCase(Locale.US);
                if (!patchSha.matches("[0-9a-f]{64}")) continue;
                long patchSize = entry.optLong("size", 0);
                if (patchSize <= 0 || patchSize > MAX_PATCH_BYTES) continue;
                String patchUrl = entry.optString("url", "");
                if (!isValidPatchUrl(patchUrl, assetName)) continue;
                PatchAsset patch = new PatchAsset();
                patch.fromBuild = from;
                patch.toBuild = to;
                patch.downloadUrl = patchUrl;
                patch.sha256 = patchSha;
                patch.fileName = assetName;
                patch.size = patchSize;
                info.patches.add(patch);
            }
        } catch (Exception ignored) {
            // Patches are optional; the full APK download remains available.
        }
    }

    private static ObjectAnimator spinIcon(View icon) {
        ObjectAnimator spin = ObjectAnimator.ofFloat(icon, View.ROTATION, 0f, 360f);
        spin.setDuration(1100);
        spin.setInterpolator(new LinearInterpolator());
        spin.setRepeatCount(ValueAnimator.INFINITE);
        spin.start();
        return spin;
    }

    private static Dialog createCardDialog(Activity activity, View card) {
        Dialog dialog = new Dialog(activity);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);

        FrameLayout container = new FrameLayout(activity);
        container.setId(R.id.dialog_glass_root);

        ImageView backdrop = new ImageView(activity);
        backdrop.setId(R.id.dialog_glass_backdrop);
        backdrop.setScaleType(ImageView.ScaleType.CENTER_CROP);
        container.addView(backdrop, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        View scrim = new View(activity);
        scrim.setBackgroundColor(0x660B1220);
        container.addView(scrim, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        DisplayMetrics metrics = activity.getResources().getDisplayMetrics();
        int margin = Math.round(24 * metrics.density);
        int maxWidth = Math.round(380 * metrics.density);
        int width = Math.max(Math.round(240 * metrics.density),
                Math.min(maxWidth, metrics.widthPixels - margin * 2));
        card.setClickable(true);
        container.addView(card, new FrameLayout.LayoutParams(
                width, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        dialog.setContentView(container);
        dialog.setCancelable(false);
        dialog.setCanceledOnTouchOutside(false);
        return dialog;
    }

    private static void showCardDialog(Dialog dialog, Activity activity, View card,
                                       boolean dismissOnBackdrop) {
        View root = dialog.findViewById(R.id.dialog_glass_root);
        ImageView backdrop = dialog.findViewById(R.id.dialog_glass_backdrop);
        if (backdrop != null) {
            Bitmap blurred = GlassBackdrop.captureBlurred(activity);
            if (blurred != null) backdrop.setImageBitmap(blurred);
        }
        if (root != null && dismissOnBackdrop) {
            root.setOnClickListener(v -> dialog.dismiss());
        }
        if (card != null) {
            card.setAlpha(0f);
            card.setScaleX(0.94f);
            card.setScaleY(0.94f);
        }
        dialog.show();
        Window window = dialog.getWindow();
        if (window == null) return;
        window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        window.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        window.setDimAmount(0f);
        window.addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false);
        }
        window.getDecorView().setPadding(0, 0, 0, 0);
        window.setLayout(WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT);
        if (card != null) {
            card.animate().alpha(1f).scaleX(1f).scaleY(1f)
                    .setDuration(220)
                    .setInterpolator(new DecelerateInterpolator())
                    .start();
        }
    }

    private static Dialog showUpdateDialog(Activity activity, int titleRes, int statusRes,
                                           boolean indeterminate, ObjectAnimator[] spinOut) {
        View view = LayoutInflater.from(activity).inflate(R.layout.dialog_update, null);
        ImageView icon = view.findViewById(R.id.update_icon);
        TextView title = view.findViewById(R.id.update_title);
        TextView status = view.findViewById(R.id.update_status);
        ProgressBar progress = view.findViewById(R.id.update_progress);
        title.setText(titleRes);
        status.setText(statusRes);
        progress.setIndeterminate(indeterminate);
        Dialog dialog = createCardDialog(activity, view);
        spinOut[0] = spinIcon(icon);
        dialog.setOnDismissListener(d -> {
            if (spinOut[0] != null) spinOut[0].cancel();
        });
        showCardDialog(dialog, activity, view, false);
        return dialog;
    }

    private static void showAvailableDialog(Activity activity, UpdateInfo info, Runnable onLater) {
        View view = LayoutInflater.from(activity).inflate(R.layout.dialog_update_available, null);
        TextView subtitle = view.findViewById(R.id.update_available_subtitle);
        TextView notes = view.findViewById(R.id.update_available_notes);
        TextView install = view.findViewById(R.id.update_install_button);
        TextView later = view.findViewById(R.id.update_later_button);
        subtitle.setText(activity.getString(R.string.update_available_message, info.version, info.build));
        String noteText = info.notes == null ? "" : info.notes.trim();
        if (noteText.isEmpty()) {
            notes.setVisibility(View.GONE);
        } else {
            notes.setText(noteText);
        }
        Dialog dialog = createCardDialog(activity, view);
        dialog.setCancelable(true);
        dialog.setCanceledOnTouchOutside(true);
        install.setOnClickListener(v -> {
            dialog.dismiss();
            downloadAndInstall(activity, info);
        });
        later.setOnClickListener(v -> {
            dialog.dismiss();
            if (onLater != null) onLater.run();
        });
        showCardDialog(dialog, activity, view, true);
    }

    public static void checkAndPrompt(Activity activity) {
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
        ObjectAnimator[] spin = new ObjectAnimator[1];
        Dialog checking = showUpdateDialog(activity, R.string.update_checking,
                R.string.update_checking_message, true, spin);
        check(activity, (info, error) -> {
            dismissSafely(checking);
            if (activity.isFinishing() || activity.isDestroyed()) return;
            if (error != null) {
                Toast.makeText(activity, activity.getString(R.string.update_check_failed, error), Toast.LENGTH_LONG).show();
                return;
            }
            if (info == null || !info.available) {
                Toast.makeText(activity, R.string.update_up_to_date, Toast.LENGTH_SHORT).show();
                return;
            }
            showAvailableDialog(activity, info, null);
        });
    }

    /**
     * Silently checks for updates on app launch at most once per interval.
     * Up-to-date results and network failures are silent; an available update
     * shows the same prompt as the manual check. Choosing "Later" remembers
     * that build so the user is not nagged about it again.
     */
    public static void autoCheck(Activity activity) {
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
        final Context app = activity.getApplicationContext();
        final SharedPreferences prefs = app.getSharedPreferences(
                PdfStudioApplication.PREFS, Context.MODE_PRIVATE);
        long last = prefs.getLong(PREF_LAST_AUTO_CHECK, 0L);
        if (System.currentTimeMillis() - last < AUTO_CHECK_INTERVAL_MS) return;
        synchronized (UpdateManager.class) {
            if (autoCheckRunning) return;
            autoCheckRunning = true;
        }
        check(activity, (info, error) -> {
            synchronized (UpdateManager.class) {
                autoCheckRunning = false;
            }
            if (error != null || info == null) {
                prefs.edit().putLong(PREF_LAST_AUTO_CHECK, System.currentTimeMillis()).apply();
                return;
            }
            if (!info.available) {
                prefs.edit().putLong(PREF_LAST_AUTO_CHECK, System.currentTimeMillis()).apply();
                return;
            }
            if (prefs.getInt(PREF_SKIPPED_BUILD, -1) == info.build) {
                prefs.edit().putLong(PREF_LAST_AUTO_CHECK, System.currentTimeMillis()).apply();
                return;
            }
            if (activity.isFinishing() || activity.isDestroyed()) return;
            if (activity instanceof LifecycleOwner && !((LifecycleOwner) activity)
                    .getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) {
                return;
            }
            prefs.edit().putLong(PREF_LAST_AUTO_CHECK, System.currentTimeMillis()).apply();
            showAvailableDialog(activity, info, () -> prefs.edit()
                    .putInt(PREF_SKIPPED_BUILD, info.build)
                    .apply());
        });
    }

    public static void downloadAndInstall(Activity activity, UpdateInfo info) {
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PackageManager pm = activity.getPackageManager();
            if (!pm.canRequestPackageInstalls()) {
                Toast.makeText(activity, R.string.update_install_permission, Toast.LENGTH_LONG).show();
                try {
                    Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + activity.getPackageName()));
                    activity.startActivity(intent);
                } catch (Exception ignored) {
                }
                return;
            }
        }
        View view = LayoutInflater.from(activity).inflate(R.layout.dialog_update, null);
        ImageView icon = view.findViewById(R.id.update_icon);
        TextView title = view.findViewById(R.id.update_title);
        TextView status = view.findViewById(R.id.update_status);
        ProgressBar progress = view.findViewById(R.id.update_progress);
        TextView percentView = view.findViewById(R.id.update_percent);
        title.setText(R.string.update_downloading);
        status.setText(R.string.update_downloading_message);
        progress.setIndeterminate(true);
        Dialog dialog = createCardDialog(activity, view);
        final ObjectAnimator spin = spinIcon(icon);
        dialog.setOnDismissListener(d -> spin.cancel());
        showCardDialog(dialog, activity, view, false);
        final int[] lastPercent = {-1};

        final Context app = activity.getApplicationContext();
        EXECUTOR.execute(() -> {
            File apk = null;
            String error = null;
            try {
                File dir = new File(app.getCacheDir(), "updates");
                if (!dir.exists() && !dir.mkdirs()) {
                    throw new IOException("Could not create update folder");
                }
                String name = info.fileName.replaceAll("[^A-Za-z0-9._-]", "_");
                if (name.isEmpty()) name = "PDF-OP-Android.apk";
                apk = new File(dir, name);
                File tmp = new File(dir, name + ".part");
                boolean patched = false;
                List<PatchAsset> chain = buildPatchChain(info, currentVersionCode(app));
                if (!chain.isEmpty()) {
                    try {
                        applyPatchChain(app, info, chain, dir, tmp, new PatchCallbacks() {
                            @Override
                            public void onDownloadStart() {
                                postStatus(activity, dialog, status, R.string.update_downloading_changes);
                            }

                            @Override
                            public void onApplyStart() {
                                postStatus(activity, dialog, status, R.string.update_applying);
                            }

                            @Override
                            public void onProgress(int percent) {
                                postProgress(activity, dialog, progress, percentView, percent, lastPercent);
                            }
                        });
                        patched = true;
                    } catch (Exception patchError) {
                        // The installed package may not match the patch, or the
                        // network may have dropped; fall back to the full APK.
                        //noinspection ResultOfMethodCallIgnored
                        tmp.delete();
                        cleanupPatchFiles(dir);
                        patched = false;
                    }
                }
                if (!patched) {
                    postStatus(activity, dialog, status, R.string.update_downloading_message);
                    MAIN.post(() -> {
                        lastPercent[0] = -1;
                        if (!dialog.isShowing() || activity.isFinishing() || activity.isDestroyed()) return;
                        progress.setIndeterminate(true);
                        progress.setProgress(0, false);
                        percentView.setText("");
                    });
                    downloadApk(info.downloadUrl, tmp, info.sha256, info.size, percent ->
                            postProgress(activity, dialog, progress, percentView, percent, lastPercent));
                }
                MAIN.post(() -> {
                    if (dialog.isShowing()) {
                        status.setText(R.string.update_verifying);
                        percentView.setText("100%");
                    }
                });
                if (apk.exists() && !apk.delete()) {
                    throw new IOException("Could not replace previous update file");
                }
                if (!tmp.renameTo(apk)) {
                    throw new IOException("Could not finalize update file");
                }
            } catch (Exception e) {
                error = e.getMessage() == null ? "Download failed" : e.getMessage();
            }
            final File finalApk = apk;
            final String err = error;
            MAIN.post(() -> {
                if (activity.isFinishing() || activity.isDestroyed()) {
                    dismissSafely(dialog);
                    return;
                }
                if (err != null) {
                    dismissSafely(dialog);
                    Toast.makeText(activity, activity.getString(R.string.update_download_failed, err), Toast.LENGTH_LONG).show();
                    return;
                }
                if (dialog.isShowing()) {
                    title.setText(R.string.update_install_title);
                    status.setText(R.string.update_ready);
                    progress.setIndeterminate(false);
                    progress.setProgress(100, true);
                    percentView.setText("100%");
                }
                // Let the verification/ready state animate briefly before the installer opens.
                MAIN.postDelayed(() -> {
                    dismissSafely(dialog);
                    if (activity.isFinishing() || activity.isDestroyed()) return;
                    try {
                        Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".files", finalApk);
                        Intent intent = new Intent(Intent.ACTION_VIEW);
                        intent.setDataAndType(uri, "application/vnd.android.package-archive");
                        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                        activity.startActivity(intent);
                    } catch (Exception e) {
                        Toast.makeText(activity, activity.getString(R.string.update_install_failed, e.getMessage()), Toast.LENGTH_LONG).show();
                    }
                }, 420);
            });
        });
    }

    private interface ProgressListener {
        void onProgress(int percent);
    }

    private interface PatchCallbacks {
        void onDownloadStart();

        void onApplyStart();

        void onProgress(int percent);
    }

    private static void dismissSafely(Dialog dialog) {
        if (dialog == null) return;
        try {
            if (dialog.isShowing()) dialog.dismiss();
        } catch (IllegalArgumentException | IllegalStateException ignored) {
            // The host window was already torn down.
        }
    }

    private static void postProgress(Activity activity, Dialog dialog, ProgressBar progress,
                                     TextView percentView, int percent, int[] lastPercent) {
        MAIN.post(() -> {
            if (!dialog.isShowing() || activity.isFinishing() || activity.isDestroyed()) return;
            if (percent == lastPercent[0]) return;
            lastPercent[0] = percent;
            if (progress.isIndeterminate()) {
                progress.setIndeterminate(false);
                progress.setProgress(0, false);
            }
            progress.setProgress(percent, true);
            percentView.setText(activity.getString(R.string.update_percent_value, percent));
        });
    }

    private static void postStatus(Activity activity, Dialog dialog, TextView status, int resId) {
        MAIN.post(() -> {
            if (dialog.isShowing() && !activity.isFinishing() && !activity.isDestroyed()) {
                status.setText(resId);
            }
        });
    }

    private static List<PatchAsset> buildPatchChain(UpdateInfo info, long currentVersion) {
        List<PatchAsset> chain = new ArrayList<>();
        if (currentVersion <= 0 || currentVersion >= info.build) return chain;
        Map<Integer, PatchAsset> byFrom = new HashMap<>();
        for (PatchAsset patch : info.patches) {
            PatchAsset existing = byFrom.get(patch.fromBuild);
            if (existing == null || patch.toBuild > existing.toBuild) {
                byFrom.put(patch.fromBuild, patch);
            }
        }
        int current = (int) currentVersion;
        for (int i = 0; i < MAX_PATCH_CHAIN && current != info.build; i++) {
            PatchAsset next = byFrom.get(current);
            if (next == null || next.toBuild <= current || next.toBuild > info.build) {
                return new ArrayList<>();
            }
            chain.add(next);
            current = next.toBuild;
        }
        return current == info.build ? chain : new ArrayList<>();
    }

    private static void cleanupPatchFiles(File dir) {
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File file : files) {
            if (file.getName().startsWith("update-step-")) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
        }
    }

    private static void applyPatchChain(Context app, UpdateInfo info, List<PatchAsset> chain,
                                        File dir, File finalTmp, PatchCallbacks callbacks) throws Exception {
        String sourceDir = app.getApplicationInfo().sourceDir;
        File base = sourceDir == null ? null : new File(sourceDir);
        if (base == null || !base.isFile() || !base.canRead()) {
            throw new IOException("Installed app package is unavailable");
        }
        int steps = chain.size();
        File input = base;
        List<File> intermediates = new ArrayList<>();
        try {
            for (int i = 0; i < steps; i++) {
                final int stepIndex = i;
                final int totalSteps = steps;
                PatchAsset patch = chain.get(i);
                boolean last = i == steps - 1;
                File patchFile = new File(dir, "update-step-" + i + ".patch");
                File output = last ? finalTmp : new File(dir, "update-step-" + i + ".apk");
                //noinspection ResultOfMethodCallIgnored
                patchFile.delete();
                //noinspection ResultOfMethodCallIgnored
                output.delete();
                try {
                    callbacks.onDownloadStart();
                    downloadFile(patch.downloadUrl, patchFile, patch.sha256, patch.size,
                            MAX_PATCH_BYTES, percent -> {
                                int stepPercent = (int) (percent * 0.7);
                                int overall = (int) ((stepIndex * 100.0 + stepPercent) / totalSteps);
                                callbacks.onProgress(overall);
                            });
                    callbacks.onApplyStart();
                    ApkPatcher.apply(input, patchFile, output, percent -> {
                        int stepPercent = 70 + (int) (percent * 0.3);
                        int overall = (int) ((stepIndex * 100.0 + stepPercent) / totalSteps);
                        callbacks.onProgress(overall);
                    });
                } finally {
                    //noinspection ResultOfMethodCallIgnored
                    patchFile.delete();
                }
                if (!last) {
                    intermediates.add(output);
                    input = output;
                } else if (!info.sha256.equalsIgnoreCase(ApkPatcher.sha256Hex(output))) {
                    throw new IOException("Updated package failed SHA-256 verification");
                }
            }
        } finally {
            for (File file : intermediates) {
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
        }
    }

    private static void downloadApk(String url, File dest, String expectedSha256, long expectedSize,
                                    ProgressListener listener) throws Exception {
        downloadFile(url, dest, expectedSha256, expectedSize, MAX_APK_BYTES, listener);
    }

    private static void downloadFile(String url, File dest, String expectedSha256, long expectedSize,
                                     long maxBytes, ProgressListener listener) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(20000);
        conn.setReadTimeout(60000);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestProperty("User-Agent", "PDF-OP-Android-Updater");
        conn.setRequestProperty("Accept", "application/octet-stream");
        try {
            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) {
                throw new IOException("Download server returned HTTP " + code);
            }
            long length = conn.getContentLengthLong();
            if (length > maxBytes) {
                throw new IOException("Update package is too large");
            }
            if (expectedSize > 0 && length > 0 && length != expectedSize) {
                throw new IOException("Update package size does not match the manifest");
            }
            long progressTotal = length > 0 ? length : expectedSize;
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long total = 0;
            long lastReported = -1;
            byte[] buffer = new byte[64 * 1024];
            try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(dest)) {
                int read;
                while ((read = in.read(buffer)) != -1) {
                    total += read;
                    if (total > maxBytes) {
                        throw new IOException("Update package is too large");
                    }
                    digest.update(buffer, 0, read);
                    out.write(buffer, 0, read);
                    if (progressTotal > 0) {
                        int percent = (int) Math.min(100, (total * 100L) / progressTotal);
                        if (percent != lastReported) {
                            lastReported = percent;
                            listener.onProgress(percent);
                        }
                    }
                }
            }
            if (expectedSize > 0 && total != expectedSize) {
                throw new IOException("Update package size does not match the manifest");
            }
            String actual = toHex(digest.digest());
            if (!actual.equalsIgnoreCase(expectedSha256)) {
                throw new IOException("Update package failed SHA-256 verification");
            }
        } catch (Exception e) {
            //noinspection ResultOfMethodCallIgnored
            dest.delete();
            throw e;
        } finally {
            conn.disconnect();
        }
    }

    private static String fetchText(String url, int limit) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(20000);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestProperty("User-Agent", "PDF-OP-Android-Updater");
        conn.setRequestProperty("Accept", "application/json");
        int code = conn.getResponseCode();
        if (code != HttpURLConnection.HTTP_OK) {
            throw new IOException("GitHub returned HTTP " + code);
        }
        StringBuilder sb = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
            char[] buf = new char[4096];
            int n;
            while ((n = reader.read(buf)) != -1) {
                if (sb.length() + n > limit) {
                    throw new IOException("GitHub release response is too large");
                }
                sb.append(buf, 0, n);
            }
        } finally {
            conn.disconnect();
        }
        return sb.toString();
    }

    private static String metaValue(String body, String key) {
        if (body == null) return "";
        String prefix = key.toLowerCase(Locale.US) + ":";
        for (String line : body.split("\\r?\\n")) {
            String trimmed = line.trim();
            if (trimmed.toLowerCase(Locale.US).startsWith(prefix)) {
                return trimmed.substring(prefix.length()).trim();
            }
        }
        return "";
    }

    private static int parseMetaInt(String body, String key) {
        try {
            String value = metaValue(body, key);
            return value.isEmpty() ? -1 : Integer.parseInt(value);
        } catch (Exception e) {
            return -1;
        }
    }

    private static boolean isValidAssetUrl(String url, String fileName) {
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
        if (!"github.com".equalsIgnoreCase(uri.getHost())) return false;
        String path = uri.getPath();
        if (path == null || !path.startsWith(REPO_PREFIX)) return false;
        if (fileName == null || !fileName.matches("[A-Za-z0-9._-]{1,120}")) return false;
        return path.endsWith("/" + fileName);
    }

    private static boolean isValidPatchUrl(String url, String fileName) {
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
        if (!PATCH_HOST.equalsIgnoreCase(uri.getHost())) return false;
        String path = uri.getPath();
        if (path == null || !path.startsWith(PATCH_PATH_PREFIX)) return false;
        if (fileName == null || !fileName.matches("[A-Za-z0-9._-]{1,120}")) return false;
        return path.equals(PATCH_PATH_PREFIX + fileName);
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b));
        }
        return sb.toString();
    }
}
