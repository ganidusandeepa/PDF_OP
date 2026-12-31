package com.pdfop.app;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.zip.GZIPInputStream;

/**
 * Applies an incremental APK patch (PDFOPDELTA1) to the installed package,
 * producing the exact next signed APK. The patch header carries the expected
 * SHA-256 of both the old and new APK, so a mismatched base or corrupted patch
 * is rejected before the result is handed to the installer.
 */
public final class ApkPatcher {
    public interface Progress {
        void onProgress(int percent);
    }

    private static final byte[] MAGIC = "PDFOPDELTA1\n".getBytes(StandardCharsets.US_ASCII);
    private static final int CMD_END = 0;
    private static final int CMD_COPY = 1;
    private static final int CMD_ADD = 2;
    private static final int BUFFER_SIZE = 64 * 1024;
    private static final int MAX_ADD_BYTES = 8 * 1024 * 1024;
    private static final long MAX_APK_BYTES = 700L * 1024L * 1024L;

    private ApkPatcher() {}

    public static void apply(File oldApk, File patchFile, File outApk, Progress progress)
            throws IOException {
        if (oldApk == null || !oldApk.isFile()) {
            throw new IOException("Installed app package is unavailable");
        }
        if (patchFile == null || !patchFile.isFile()) {
            throw new IOException("Update patch is missing");
        }
        if (outApk == null) {
            throw new IOException("Update output is unavailable");
        }
        File parent = outApk.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            throw new IOException("Could not create update folder");
        }
        //noinspection ResultOfMethodCallIgnored
        if (outApk.exists()) outApk.delete();

        RandomAccessFile old = null;
        OutputStream out = null;
        boolean success = false;
        try {
            DataInputStream in = new DataInputStream(
                    new BufferedInputStream(new GZIPInputStream(new FileInputStream(patchFile))));
            try {
                byte[] magic = new byte[MAGIC.length];
                in.readFully(magic);
                if (!java.util.Arrays.equals(magic, MAGIC)) {
                    throw new IOException("Update patch has an unsupported format");
                }
                long oldSize = in.readLong();
                long newSize = in.readLong();
                byte[] oldSha = new byte[32];
                byte[] newSha = new byte[32];
                in.readFully(oldSha);
                in.readFully(newSha);
                if (oldSize <= 0 || newSize <= 0 || newSize > MAX_APK_BYTES) {
                    throw new IOException("Update patch has an invalid size");
                }
                if (oldApk.length() != oldSize) {
                    throw new IOException("Installed app package does not match update patch");
                }
                if (!MessageDigest.isEqual(oldSha, sha256Bytes(oldApk))) {
                    throw new IOException("Installed app package does not match update patch");
                }

                old = new RandomAccessFile(oldApk, "r");
                out = new BufferedOutputStream(new FileOutputStream(outApk));
                MessageDigest digest;
                try {
                    digest = MessageDigest.getInstance("SHA-256");
                } catch (Exception e) {
                    throw new IOException("SHA-256 is unavailable");
                }
                byte[] buffer = new byte[BUFFER_SIZE];
                long written = 0;
                int lastPercent = -1;
                while (true) {
                    int cmd = in.read();
                    if (cmd == -1 || cmd == CMD_END) break;
                    if (cmd == CMD_COPY) {
                        long offset = in.readLong();
                        int length = in.readInt();
                        if (offset < 0 || length <= 0 || offset > oldSize - length
                                || written > newSize - length) {
                            throw new IOException("Update patch is corrupt");
                        }
                        old.seek(offset);
                        int remaining = length;
                        while (remaining > 0) {
                            int n = old.read(buffer, 0, Math.min(buffer.length, remaining));
                            if (n == -1) throw new IOException("Update patch is corrupt");
                            out.write(buffer, 0, n);
                            digest.update(buffer, 0, n);
                            remaining -= n;
                            written += n;
                            if (progress != null) {
                                int percent = (int) Math.min(100, (written * 100L) / newSize);
                                if (percent != lastPercent) {
                                    lastPercent = percent;
                                    progress.onProgress(percent);
                                }
                            }
                        }
                    } else if (cmd == CMD_ADD) {
                        int length = in.readInt();
                        if (length <= 0 || length > MAX_ADD_BYTES || written > newSize - length) {
                            throw new IOException("Update patch is corrupt");
                        }
                        int remaining = length;
                        while (remaining > 0) {
                            int n = in.read(buffer, 0, Math.min(buffer.length, remaining));
                            if (n == -1) throw new IOException("Update patch is corrupt");
                            out.write(buffer, 0, n);
                            digest.update(buffer, 0, n);
                            remaining -= n;
                            written += n;
                            if (progress != null) {
                                int percent = (int) Math.min(100, (written * 100L) / newSize);
                                if (percent != lastPercent) {
                                    lastPercent = percent;
                                    progress.onProgress(percent);
                                }
                            }
                        }
                    } else {
                        throw new IOException("Update patch is corrupt");
                    }
                }
                out.flush();
                if (written != newSize) {
                    throw new IOException("Update patch did not produce the expected package");
                }
                if (!MessageDigest.isEqual(newSha, digest.digest())) {
                    throw new IOException("Updated package failed SHA-256 verification");
                }
                if (progress != null) progress.onProgress(100);
                success = true;
            } finally {
                try {
                    in.close();
                } catch (Exception ignored) {
                }
            }
        } finally {
            if (old != null) {
                try {
                    old.close();
                } catch (Exception ignored) {
                }
            }
            if (out != null) {
                try {
                    out.close();
                } catch (Exception ignored) {
                }
            }
            if (!success) {
                //noinspection ResultOfMethodCallIgnored
                outApk.delete();
            }
        }
    }

    public static String sha256Hex(File file) throws IOException {
        return toHex(sha256Bytes(file));
    }

    private static byte[] sha256Bytes(File file) throws IOException {
        MessageDigest digest;
        try {
            digest = MessageDigest.getInstance("SHA-256");
        } catch (Exception e) {
            throw new IOException("SHA-256 is unavailable");
        }
        byte[] buffer = new byte[BUFFER_SIZE];
        try (InputStream in = new BufferedInputStream(new FileInputStream(file))) {
            int n;
            while ((n = in.read(buffer)) != -1) {
                digest.update(buffer, 0, n);
            }
        }
        return digest.digest();
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b));
        }
        return sb.toString();
    }
}
