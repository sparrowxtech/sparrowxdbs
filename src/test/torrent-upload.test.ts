import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AdaptiveSwarmController,
  buildFileFingerprint,
  buildVisualPieceMap,
  chooseTorrentPieceSize,
  computeVerifiedBytes,
  decodeBitfieldBase64,
  encodeBitfieldBase64,
  getPieceBounds,
  getPieceCount,
  runTorrentPieceSwarm,
  type TorrentUploadError,
} from "@/services/drop/lib/torrent-upload";

const root = process.cwd();

describe("SparrowX Drop Torrent-Style Resilient Piece Upload Engine", () => {
  it("chooses optimal piece sizes across file tiers (2 MB -> 4 MB -> 8 MB)", () => {
    const MiB = 1024 * 1024;
    expect(chooseTorrentPieceSize(10 * MiB)).toBe(2 * MiB);
    expect(chooseTorrentPieceSize(256 * MiB)).toBe(2 * MiB);
    expect(chooseTorrentPieceSize(512 * MiB)).toBe(4 * MiB);
    expect(chooseTorrentPieceSize(4096 * MiB)).toBe(4 * MiB);
    expect(chooseTorrentPieceSize(10 * 1024 * MiB)).toBe(8 * MiB);
  });

  it("encodes and decodes MSB-first piece bitfields accurately for sparse out-of-order pieces", () => {
    const pieceCount = 25;
    const verified = [0, 3, 7, 8, 12, 19, 24];
    const encoded = encodeBitfieldBase64(verified, pieceCount);
    const decoded = decodeBitfieldBase64(encoded, pieceCount);

    expect(Array.from(decoded).sort((a, b) => a - b)).toEqual(verified);
    expect(decoded.has(1)).toBe(false);
    expect(decoded.has(23)).toBe(false);

    // 24 full pieces of 100 bytes + final partial piece of 50 bytes = 2450 total
    expect(computeVerifiedBytes(decoded, 2450, 100)).toBe(6 * 100 + 50);
    expect(getPieceBounds(24, 2450, 100)).toEqual({ index: 24, start: 2400, end: 2450, size: 50 });
    expect(getPieceCount(0, 2 * 1024 * 1024)).toBe(1);
    expect(buildFileFingerprint({ name: "backup.tar.gz", size: 9999, lastModified: 1700000 })).toBe(
      "backup.tar.gz|9999|1700000",
    );
  });

  it("scales concurrency with AIMD and backs off immediately on network drops", () => {
    const ctrl = new AdaptiveSwarmController(20);
    expect(ctrl.concurrency).toBe(3);

    // 4 clean pieces ramp up to max 4
    ctrl.onPieceSuccess();
    ctrl.onPieceSuccess();
    ctrl.onPieceSuccess();
    expect(ctrl.concurrency).toBe(3);
    ctrl.onPieceSuccess();
    expect(ctrl.concurrency).toBe(4);

    // Mild congestion halves concurrency
    expect(ctrl.onCongestion(false)).toBe(2);
    // Severe drop drops straight to 1 stream to avoid choking flaky links
    expect(ctrl.onCongestion(true)).toBe(1);

    // Honors server Retry-After header
    const delay = ctrl.getRetryDelayMs(0, 5);
    expect(delay).toBeGreaterThanOrEqual(5000);
    expect(delay).toBeLessThanOrEqual(5600);
  });

  it("uploads pieces in parallel, survives mid-upload disconnects & checksum mismatches, and skips already-verified pieces", async () => {
    const totalBytes = 10 * 1000; // 10 pieces of 1000 bytes
    const pieceSize = 1000;
    const preVerified = [0, 2, 5]; // Simulate resuming from partial bitfield
    const uploadedAttempts = new Map<number, number>();
    let inFlightNow = 0;
    let maxConcurrentSeen = 0;
    const serverVerified = new Set<number>(preVerified);
    let simulatedOffline = false;

    const result = await runTorrentPieceSwarm({
      totalBytes,
      pieceSizeBytes: pieceSize,
      initialVerifiedPieces: preVerified,
      initialConcurrency: 3,
      maxConcurrency: 4,
      isPaused: () => false,
      isOnline: () => !simulatedOffline,
      waitForOnline: async () => {
        simulatedOffline = false;
      },
      sleep: async () => {},
      syncServerStatus: async () => ({
        bitfield: encodeBitfieldBase64(serverVerified, 10),
      }),
      uploadPiece: async (piece, _attempt, onProgress) => {
        inFlightNow += 1;
        maxConcurrentSeen = Math.max(maxConcurrentSeen, inFlightNow);
        const count = (uploadedAttempts.get(piece.index) || 0) + 1;
        uploadedAttempts.set(piece.index, count);
        onProgress(Math.floor(piece.size / 2));

        await Promise.resolve();
        inFlightNow -= 1;

        // Simulate disconnect midway on piece #4 and checksum corruption on piece #7
        if (piece.index === 4 && count <= 2) {
          simulatedOffline = count === 1;
          const err = new Error("Network connection dropped") as TorrentUploadError;
          err.status = 0;
          throw err;
        }
        if (piece.index === 7 && count === 1) {
          const err = new Error("Piece checksum mismatch") as TorrentUploadError;
          err.status = 422;
          throw err;
        }

        // Simulate 502 after server actually wrote piece #8 (server bitfield sync should skip re-upload!)
        if (piece.index === 8 && count === 1) {
          serverVerified.add(8);
          const err = new Error("Bad Gateway") as TorrentUploadError;
          err.status = 502;
          throw err;
        }

        serverVerified.add(piece.index);
        onProgress(piece.size);
        return {
          verified: true,
          bitfield: encodeBitfieldBase64(serverVerified, 10),
        };
      },
    });

    // Pre-verified pieces were never re-uploaded
    expect(uploadedAttempts.has(0)).toBe(false);
    expect(uploadedAttempts.has(2)).toBe(false);
    expect(uploadedAttempts.has(5)).toBe(false);

    // Ran in parallel (>1 concurrent worker)
    expect(maxConcurrentSeen).toBeGreaterThanOrEqual(2);

    // Piece #4 retried and succeeded; piece #7 recovered from 422; piece #8 reconciled from server bitfield without 2nd upload
    expect(uploadedAttempts.get(4)).toBe(3);
    expect(uploadedAttempts.get(7)).toBe(2);
    expect(uploadedAttempts.get(8)).toBe(1);

    expect(result.verifiedPieces.size).toBe(10);
    expect(result.verifiedBytes).toBe(totalBytes);
    expect(result.totalRetries).toBe(4);
  });

  it("aborts immediately on fatal auth/quota errors without wasting retries", async () => {
    let calls = 0;
    await expect(
      runTorrentPieceSwarm({
        totalBytes: 4000,
        pieceSizeBytes: 1000,
        isPaused: () => false,
        sleep: async () => {},
        uploadPiece: async () => {
          calls += 1;
          const err = new Error("Storage quota exceeded") as TorrentUploadError;
          err.status = 507;
          throw err;
        },
      }),
    ).rejects.toThrow("Storage quota exceeded");
    expect(calls).toBeLessThanOrEqual(3);
  });

  it("builds accurate visual piece map buckets for UI rendering", () => {
    const map = buildVisualPieceMap(
      4,
      new Set([0]),
      new Set([1]),
      new Set([2]),
      4,
    );
    expect(map).toEqual(["done", "active", "retrying", "pending"]);
  });

  it("enforces piece SHA-256 verification, out-of-order writes, idempotent complete, and unbuffered Nginx upload proxy", () => {
    const nodeSrv = fs.readFileSync(path.join(root, "ovh/node-server.mjs"), "utf8");
    expect(nodeSrv).toContain("x-piece-sha256");
    expect(nodeSrv).toContain("PIECE_CHECKSUM_MISMATCH");
    expect(nodeSrv).toContain("CLIENT_DISCONNECTED");
    expect(nodeSrv).toContain("MISSING_PIECES");
    expect(nodeSrv).toContain("completedUploadCache");
    expect(nodeSrv).toContain("server.keepAliveTimeout = 75_000;");
    expect(nodeSrv).toContain("findResumableUploadSession");

    for (const file of ["ovh/nginx.conf", "update.sh", "fix.sh"]) {
      const content = fs.readFileSync(path.join(root, file), "utf8");
      expect(content).toContain("location ^~ /api/storage/upload/");
      expect(content).toContain("proxy_request_buffering off;");
      expect(content).toContain("client_body_timeout 300s;");
      expect(content).toContain("proxy_read_timeout 300s;");
    }
  });
});
