package com.pdfop.app;

import android.animation.ObjectAnimator;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.LayoutInflater;
import android.view.View;
import android.view.animation.LinearInterpolator;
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
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Checks GitHub Releases for a newer APK, downloads it, verifies SHA-256 and opens the installer. */
public final class UpdateManager {
    public static final String RELEASE_URL =
            "https://api.github.com/repos/ganidusandeepa/PDF_OP/releases/tags/continuous";
    private static final String REPO_PREFIX = "/ganidusandeepa/PDF_OP/releases/download/";
    private static final String APK_NAME = "PDF-OP-Android.apk";
    private static final int MAX_RELEASE_BYTES = 1024 * 1024;
    private static final long MAX_APK_BYTES = 700L * 1024L * 1024L;
    private static final long AUTO_CHECK_INTERVAL_MS = 12L * 60L * 60L * 1000L;
    private static final String PREF_LAST_AUTO_CHECK = "update_last_auto_check";
    private static final String PREF_SKIPPED_BUILD = "update_skipped_build";

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static boolean autoCheckRunning;

    private UpdateManager() {}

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
                result = info;
            } catch (Exception e) {
                error = e.getMessage() == null ? "Could not check for updates" : e.getMessage();
            }
            final UpdateInfo out = result;
            final String err = error;
            MAIN.post(() -> callback.onUpdateChecked(out, err));
        });
    }

    private static ObjectAnimator spinIcon(View icon) {
        ObjectAnimator spin = ObjectAnimator.ofFloat(icon, View.ROTATION, 0f, 360f);
        spin.setDuration(1100);
        spin.setInterpolator(new LinearInterpolator());
        spin.setRepeatCount(ValueAnimator.INFINITE);
        spin.start();
        return spin;
    }

    private static AlertDialog showUpdateDialog(Activity activity, int titleRes, int statusRes,
                                                boolean indeterminate, ObjectAnimator[] spinOut) {
        View view = LayoutInflater.from(activity).inflate(R.layout.dialog_update, null);
        ImageView icon = view.findViewById(R.id.update_icon);
        TextView title = view.findViewById(R.id.update_title);
        TextView status = view.findViewById(R.id.update_status);
        ProgressBar progress = view.findViewById(R.id.update_progress);
        title.setText(titleRes);
        status.setText(statusRes);
        progress.setIndeterminate(indeterminate);
        AlertDialog dialog = new AlertDialog.Builder(activity)
                .setView(view)
                .setCancelable(false)
                .create();
        dialog.show();
        spinOut[0] = spinIcon(icon);
        dialog.setOnDismissListener(d -> {
            if (spinOut[0] != null) spinOut[0].cancel();
        });
        return dialog;
    }

    private static void showAvailableDialog(Activity activity, UpdateInfo info, Runnable onLater) {
        String message = activity.getString(R.string.update_available_message, info.version, info.build);
        if (info.notes != null && !info.notes.trim().isEmpty()) {
            message += "\n\n" + info.notes.trim();
        }
        new AlertDialog.Builder(activity)
                .setTitle(R.string.update_available_title)
                .setMessage(message)
                .setPositiveButton(R.string.update_download, (d, w) -> downloadAndInstall(activity, info))
                .setNegativeButton(R.string.update_later, (d, w) -> {
                    if (onLater != null) onLater.run();
                })
                .show();
    }

    public static void checkAndPrompt(Activity activity) {
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) return;
        ObjectAnimator[] spin = new ObjectAnimator[1];
        AlertDialog checking = showUpdateDialog(activity, R.string.update_checking,
                R.string.update_checking_message, true, spin);
        check(activity, (info, error) -> {
            if (checking.isShowing()) checking.dismiss();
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
            if (error != null || info == null) return;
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
        AlertDialog dialog = new AlertDialog.Builder(activity)
                .setView(view)
                .setCancelable(false)
                .create();
        dialog.show();
        final ObjectAnimator spin = spinIcon(icon);
        dialog.setOnDismissListener(d -> spin.cancel());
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
                downloadApk(info.downloadUrl, tmp, info.sha256, info.size, percent ->
                        MAIN.post(() -> {
                            if (!dialog.isShowing() || percent == lastPercent[0]) return;
                            lastPercent[0] = percent;
                            if (progress.isIndeterminate()) {
                                progress.setIndeterminate(false);
                                progress.setProgress(0, false);
                            }
                            progress.setProgress(percent, true);
                            percentView.setText(activity.getString(R.string.update_download_progress, percent));
                            status.animate().alpha(0.55f).setDuration(90).withEndAction(() -> {
                                status.setText(R.string.update_downloading_message);
                                status.animate().alpha(1f).setDuration(140).start();
                            }).start();
                        }));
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
                    if (dialog.isShowing()) dialog.dismiss();
                    return;
                }
                if (err != null) {
                    if (dialog.isShowing()) dialog.dismiss();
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
                    if (dialog.isShowing()) dialog.dismiss();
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

    private static void downloadApk(String url, File dest, String expectedSha256, long expectedSize,
                                    ProgressListener listener) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(20000);
        conn.setReadTimeout(60000);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestProperty("User-Agent", "PDF-OP-Android-Updater");
        conn.setRequestProperty("Accept", "application/octet-stream");
        int code = conn.getResponseCode();
        if (code != HttpURLConnection.HTTP_OK) {
            throw new IOException("Download server returned HTTP " + code);
        }
        long length = conn.getContentLengthLong();
        if (length > MAX_APK_BYTES) {
            throw new IOException("Update package is too large");
        }
        if (expectedSize > 0 && length > 0 && length != expectedSize) {
            throw new IOException("Update package size does not match the manifest");
        }
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        long total = 0;
        long lastReported = -1;
        byte[] buffer = new byte[64 * 1024];
        try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(dest)) {
            int read;
            while ((read = in.read(buffer)) != -1) {
                total += read;
                if (total > MAX_APK_BYTES) {
                    throw new IOException("Update package is too large");
                }
                digest.update(buffer, 0, read);
                out.write(buffer, 0, read);
                if (length > 0) {
                    int percent = (int) Math.min(100, (total * 100L) / length);
                    if (percent != lastReported) {
                        lastReported = percent;
                        listener.onProgress(percent);
                    }
                }
            }
        } finally {
            conn.disconnect();
        }
        String actual = toHex(digest.digest());
        if (!actual.equalsIgnoreCase(expectedSha256)) {
            //noinspection ResultOfMethodCallIgnored
            dest.delete();
            throw new IOException("Update package failed SHA-256 verification");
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

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b));
        }
        return sb.toString();
    }
}
