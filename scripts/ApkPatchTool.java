import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.zip.GZIPInputStream;
import java.util.zip.GZIPOutputStream;

/**
 * Builds and applies incremental APK patches in the PDFOPDELTA1 format.
 *
 * Usage:
 *   java scripts/ApkPatchTool.java diff  OLD.apk NEW.apk PATCH.patch.gz
 *   java scripts/ApkPatchTool.java apply OLD.apk PATCH.patch.gz OUT.apk
 *
 * The patch stores COPY instructions into the old APK for unchanged content
 * (found with content-defined chunking, so shifted ZIP entries still match)
 * and ADD instructions for changed bytes. The whole patch is gzip-compressed
 * and carries the SHA-256 of both the old and the new APK.
 */
public final class ApkPatchTool {
    private static final byte[] MAGIC = "PDFOPDELTA1\n".getBytes(StandardCharsets.US_ASCII);
    private static final int CMD_END = 0;
    private static final int CMD_COPY = 1;
    private static final int CMD_ADD = 2;

    private static final int MIN_CHUNK = 2 * 1024;
    private static final int MAX_CHUNK = 64 * 1024;
    private static final int CHUNK_MASK = 8191; // average chunk size ~8 KiB
    private static final long[] GEAR = buildGearTable();

    private ApkPatchTool() {}

    private static long[] buildGearTable() {
        long[] table = new long[256];
        long state = 0x9E3779B97F4A7C15L;
        for (int i = 0; i < 256; i++) {
            state += 0x9E3779B97F4A7C15L;
            long z = state;
            z = (z ^ (z >>> 30)) * 0xBF58476D1CE4E5B9L;
            z = (z ^ (z >>> 27)) * 0x94D049BB133111EBL;
            table[i] = z ^ (z >>> 31);
        }
        return table;
    }

    private static final class ChunkKey {
        final long h1;
        final long h2;
        final int length;

        ChunkKey(byte[] digest, int length) {
            this.h1 = readLong(digest, 0);
            this.h2 = readLong(digest, 8);
            this.length = length;
        }

        @Override
        public boolean equals(Object other) {
            if (!(other instanceof ChunkKey)) return false;
            ChunkKey k = (ChunkKey) other;
            return h1 == k.h1 && h2 == k.h2 && length == k.length;
        }

        @Override
        public int hashCode() {
            long x = h1 ^ Long.rotateLeft(h2, 23) ^ ((long) length * 0x9E3779B97F4A7C15L);
            return (int) (x ^ (x >>> 32));
        }
    }

    private static long readLong(byte[] b, int off) {
        return ((long) (b[off] & 0xff) << 56)
                | ((long) (b[off + 1] & 0xff) << 48)
                | ((long) (b[off + 2] & 0xff) << 40)
                | ((long) (b[off + 3] & 0xff) << 32)
                | ((long) (b[off + 4] & 0xff) << 24)
                | ((long) (b[off + 5] & 0xff) << 16)
                | ((long) (b[off + 6] & 0xff) << 8)
                | ((long) (b[off + 7] & 0xff));
    }

    private static byte[] sha256(byte[] data) throws Exception {
        return MessageDigest.getInstance("SHA-256").digest(data);
    }

    private static byte[] sha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] buffer = new byte[64 * 1024];
        try (InputStream in = new BufferedInputStream(new FileInputStream(file))) {
            int n;
            while ((n = in.read(buffer)) != -1) digest.update(buffer, 0, n);
        }
        return digest.digest();
    }

    private static int nextChunkEnd(byte[] data, int start) {
        int end = Math.min(data.length, start + MAX_CHUNK);
        int minEnd = Math.min(end, start + MIN_CHUNK);
        long hash = 0;
        for (int i = start; i < end; i++) {
            hash = (hash << 1) + GEAR[data[i] & 0xff];
            if (i + 1 >= minEnd && ((hash & CHUNK_MASK) == 0 || i + 1 == end)) {
                return i + 1;
            }
        }
        return end;
    }

    private static int diff(String oldPath, String newPath, String outPath) throws Exception {
        byte[] oldData = Files.readAllBytes(new File(oldPath).toPath());
        byte[] newData = Files.readAllBytes(new File(newPath).toPath());
        MessageDigest chunkDigest = MessageDigest.getInstance("SHA-256");

        Map<ChunkKey, Integer> oldChunks = new HashMap<>();
        int oldCount = 0;
        for (int pos = 0; pos < oldData.length; ) {
            int end = nextChunkEnd(oldData, pos);
            chunkDigest.reset();
            chunkDigest.update(oldData, pos, end - pos);
            ChunkKey key = new ChunkKey(chunkDigest.digest(), end - pos);
            if (!oldChunks.containsKey(key)) oldChunks.put(key, pos);
            oldCount++;
            pos = end;
        }

        long copyBytes = 0;
        long addBytes = 0;
        int newCount = 0;
        int copyCommands = 0;
        int addCommands = 0;
        try (DataOutputStream out = new DataOutputStream(new BufferedOutputStream(
                new GZIPOutputStream(new FileOutputStream(outPath))))) {
            out.write(MAGIC);
            out.writeLong(oldData.length);
            out.writeLong(newData.length);
            out.write(sha256(oldData));
            out.write(sha256(newData));
            for (int pos = 0; pos < newData.length; ) {
                int end = nextChunkEnd(newData, pos);
                int len = end - pos;
                chunkDigest.reset();
                chunkDigest.update(newData, pos, len);
                ChunkKey key = new ChunkKey(chunkDigest.digest(), len);
                Integer oldPos = oldChunks.get(key);
                if (oldPos != null) {
                    out.writeByte(CMD_COPY);
                    out.writeLong(oldPos);
                    out.writeInt(len);
                    copyBytes += len;
                    copyCommands++;
                } else {
                    out.writeByte(CMD_ADD);
                    out.writeInt(len);
                    out.write(newData, pos, len);
                    addBytes += len;
                    addCommands++;
                }
                newCount++;
                pos = end;
            }
            out.writeByte(CMD_END);
        }
        long patchSize = new File(outPath).length();
        System.out.printf(
                "patch: old=%d (%d chunks) new=%d (%d chunks) copy=%d add=%d patch=%d bytes (%.1f%% of new)%n",
                oldData.length, oldCount, newData.length, newCount, copyBytes, addBytes, patchSize,
                newData.length == 0 ? 0.0 : (patchSize * 100.0 / newData.length));
        System.out.printf("commands: %d copy, %d add%n", copyCommands, addCommands);
        return 0;
    }

    private static int apply(String oldPath, String patchPath, String outPath) throws Exception {
        File oldFile = new File(oldPath);
        long oldSize = oldFile.length();
        byte[] oldSha = sha256(oldFile);
        long newSize;
        byte[] newSha;
        long copyBytes = 0;
        long addBytes = 0;
        try (DataInputStream in = new DataInputStream(new BufferedInputStream(
                new GZIPInputStream(new FileInputStream(patchPath))))) {
            byte[] magic = new byte[MAGIC.length];
            in.readFully(magic);
            if (!Arrays.equals(magic, MAGIC)) throw new IOException("bad patch magic");
            long headerOldSize = in.readLong();
            newSize = in.readLong();
            byte[] headerOldSha = new byte[32];
            newSha = new byte[32];
            in.readFully(headerOldSha);
            in.readFully(newSha);
            if (headerOldSize != oldSize || !Arrays.equals(headerOldSha, oldSha)) {
                throw new IOException("old APK does not match patch");
            }
            try (RandomAccessFile old = new RandomAccessFile(oldFile, "r");
                 OutputStream out = new BufferedOutputStream(new FileOutputStream(outPath))) {
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                byte[] buffer = new byte[64 * 1024];
                long written = 0;
                while (true) {
                    int cmd = in.read();
                    if (cmd == -1 || cmd == CMD_END) break;
                    if (cmd == CMD_COPY) {
                        long offset = in.readLong();
                        int len = in.readInt();
                        old.seek(offset);
                        int remaining = len;
                        while (remaining > 0) {
                            int n = old.read(buffer, 0, Math.min(buffer.length, remaining));
                            if (n == -1) throw new IOException("truncated old APK");
                            out.write(buffer, 0, n);
                            digest.update(buffer, 0, n);
                            remaining -= n;
                            written += n;
                        }
                        copyBytes += len;
                    } else if (cmd == CMD_ADD) {
                        int len = in.readInt();
                        int remaining = len;
                        while (remaining > 0) {
                            int n = in.read(buffer, 0, Math.min(buffer.length, remaining));
                            if (n == -1) throw new IOException("truncated patch");
                            out.write(buffer, 0, n);
                            digest.update(buffer, 0, n);
                            remaining -= n;
                            written += n;
                        }
                        addBytes += len;
                    } else {
                        throw new IOException("unknown patch command " + cmd);
                    }
                }
                if (written != newSize) throw new IOException("size mismatch");
                if (!Arrays.equals(newSha, digest.digest())) {
                    throw new IOException("new APK checksum mismatch");
                }
            }
        }
        System.out.printf("applied: %d bytes (copy=%d add=%d) -> %s%n",
                newSize, copyBytes, addBytes, outPath);
        return 0;
    }

    public static void main(String[] args) {
        if (args.length < 1) {
            System.err.println("usage: ApkPatchTool diff OLD.apk NEW.apk PATCH.patch.gz | apply OLD.apk PATCH.patch.gz OUT.apk");
            System.exit(2);
        }
        try {
            int code;
            if ("diff".equals(args[0]) && args.length == 4) {
                code = diff(args[1], args[2], args[3]);
            } else if ("apply".equals(args[0]) && args.length == 4) {
                code = apply(args[1], args[2], args[3]);
            } else {
                System.err.println("invalid arguments");
                code = 2;
            }
            System.exit(code);
        } catch (Exception e) {
            System.err.println("error: " + e.getMessage());
            System.exit(1);
        }
    }
}
