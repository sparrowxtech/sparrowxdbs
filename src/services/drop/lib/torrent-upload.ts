// ============================================================================
// SparrowX Drop — BitTorrent-Style Resilient Piece Upload Engine
// ============================================================================
// Splits uploads into fixed-size verified pieces, uploads multiple pieces in
// parallel with adaptive concurrency (AIMD), verifies every piece with SHA-256,
// survives disconnects / Wi-Fi↔5G handoffs / 502s / tab switches, and resumes
// strictly from the server-verified piece bitfield with zero lost progress.
// ============================================================================

export const TORRENT_MIN_CONCURRENCY = 1;
export const TORRENT_MAX_CONCURRENCY = 4;
export const TORRENT_MAX_PIECE_RETRIES = 50;

export type PieceBucketState = "done" | "active" | "retrying" | "partial" | "pending";

export interface TorrentPieceBounds {
  index: number;
  start: number;
  end: number;
  size: number;
}

export interface TorrentSwarmSnapshot {
  pieceCount: number;
  pieceSizeBytes: number;
  verifiedPiecesCount: number;
  verifiedBytes: number;
  inFlightBytes: number;
  totalSentBytes: number;
  activeWorkers: number;
  targetConcurrency: number;
  retryingPiecesCount: number;
  totalRetries: number;
  buckets: PieceBucketState[];
  statusMessage?: string | undefined;
  isDegraded?: boolean | undefined;
}

export interface TorrentUploadError extends Error {
  status?: number | undefined;
  receivedBytes?: number | undefined;
  retryAfterSec?: number | undefined;
  missingPieces?: number[] | undefined;
  verifiedPieces?: number[] | undefined;
  bitfield?: string | undefined;
}

/**
 * Picks a resilient piece size based on total file size (just like BitTorrent):
 * - <= 256 MB  -> 2 MB pieces (fast recovery on mobile / high-latency links)
 * - <= 4 GB    -> 4 MB pieces (sweet spot for speed + resilience)
 * - >  4 GB    -> 8 MB pieces (keeps metadata tiny up to 60 GB)
 */
export function chooseTorrentPieceSize(totalBytes: number): number {
  const MiB = 1024 * 1024;
  if (!Number.isFinite(totalBytes) || totalBytes <= 256 * MiB) {
    return 2 * MiB;
  }
  if (totalBytes <= 4 * 1024 * MiB) {
    return 4 * MiB;
  }
  return 8 * MiB;
}

export function getPieceCount(totalBytes: number, pieceSizeBytes: number): number {
  const safePieceSize = Math.max(1, Math.floor(pieceSizeBytes));
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return 1;
  return Math.ceil(totalBytes / safePieceSize);
}

export function getPieceBounds(
  pieceIndex: number,
  totalBytes: number,
  pieceSizeBytes: number,
): TorrentPieceBounds {
  const safeTotal = Math.max(0, Math.floor(totalBytes));
  const safePieceSize = Math.max(1, Math.floor(pieceSizeBytes));
  const start = Math.min(safeTotal, Math.max(0, pieceIndex) * safePieceSize);
  const end = Math.min(safeTotal, start + safePieceSize);
  return {
    index: pieceIndex,
    start,
    end,
    size: Math.max(0, end - start),
  };
}

export function buildFileFingerprint(file: {
  name: string;
  size: number;
  lastModified?: number;
}): string {
  const name = String(file.name || "file").trim().slice(0, 200);
  const size = Number.isFinite(file.size) ? Math.max(0, Math.floor(file.size)) : 0;
  const mod = Number.isFinite(file.lastModified) ? Math.floor(file.lastModified || 0) : 0;
  return `${name}|${size}|${mod}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Encodes verified piece indices into a compact BitTorrent-style MSB-first bitfield (base64).
 */
export function encodeBitfieldBase64(
  verifiedPieces: Iterable<number>,
  pieceCount: number,
): string {
  const count = Math.max(0, Math.floor(pieceCount));
  const byteLen = Math.ceil(count / 8);
  const buf = new Uint8Array(byteLen);
  for (const idx of verifiedPieces) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= count) continue;
    const byteIdx = idx >> 3;
    const bitMask = 1 << (7 - (idx & 7));
    buf[byteIdx] = (buf[byteIdx] ?? 0) | bitMask;
  }
  return bytesToBase64(buf);
}

/**
 * Decodes a base64 BitTorrent-style MSB-first bitfield into a Set of verified piece indices.
 */
export function decodeBitfieldBase64(
  bitfieldBase64: string | null | undefined,
  pieceCount: number,
): Set<number> {
  const out = new Set<number>();
  if (!bitfieldBase64 || pieceCount <= 0) return out;
  try {
    const buf = base64ToBytes(bitfieldBase64);
    const maxPieces = Math.min(pieceCount, buf.length * 8);
    for (let idx = 0; idx < maxPieces; idx += 1) {
      const byteVal = buf[idx >> 3] ?? 0;
      const bitMask = 1 << (7 - (idx & 7));
      if ((byteVal & bitMask) !== 0) {
        out.add(idx);
      }
    }
  } catch {
    // Malformed bitfield -> fall back safely to empty set
  }
  return out;
}

export function computeVerifiedBytes(
  verifiedPieces: Iterable<number>,
  totalBytes: number,
  pieceSizeBytes: number,
): number {
  const count = getPieceCount(totalBytes, pieceSizeBytes);
  let sum = 0;
  const seen = new Set<number>();
  for (const idx of verifiedPieces) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= count || seen.has(idx)) continue;
    seen.add(idx);
    sum += getPieceBounds(idx, totalBytes, pieceSizeBytes).size;
  }
  return Math.min(Math.max(0, totalBytes), sum);
}

/**
 * Aggregates N pieces into <= maxBuckets visual cells for the Torrent Piece Map UI.
 */
export function buildVisualPieceMap(
  pieceCount: number,
  verifiedPieces: Set<number>,
  activePieces: Set<number>,
  retryingPieces: Set<number>,
  maxBuckets = 48,
): PieceBucketState[] {
  const safeCount = Math.max(1, Math.floor(pieceCount));
  const bucketsCount = Math.min(safeCount, Math.max(1, Math.floor(maxBuckets)));
  const result: PieceBucketState[] = new Array(bucketsCount);

  for (let b = 0; b < bucketsCount; b += 1) {
    const startIdx = Math.floor((b * safeCount) / bucketsCount);
    const endIdx = Math.max(startIdx + 1, Math.floor(((b + 1) * safeCount) / bucketsCount));
    let done = 0;
    let active = 0;
    let retrying = 0;
    const span = endIdx - startIdx;
    for (let i = startIdx; i < endIdx; i += 1) {
      if (verifiedPieces.has(i)) done += 1;
      else if (retryingPieces.has(i)) retrying += 1;
      else if (activePieces.has(i)) active += 1;
    }
    if (done === span) result[b] = "done";
    else if (retrying > 0) result[b] = "retrying";
    else if (active > 0) result[b] = "active";
    else if (done > 0) result[b] = "partial";
    else result[b] = "pending";
  }

  return result;
}

/**
 * Computes SHA-256 hex digest for a piece Blob using Web Crypto API (or returns null if unavailable).
 */
export async function computeBlobSha256Hex(blob: Blob): Promise<string | null> {
  try {
    const subtle = typeof globalThis !== "undefined" ? globalThis.crypto?.subtle : undefined;
    if (!subtle || typeof subtle.digest !== "function") return null;
    const arrayBuffer = await blob.arrayBuffer();
    const hashBuf = await subtle.digest("SHA-256", arrayBuffer);
    const hashBytes = new Uint8Array(hashBuf);
    let hex = "";
    for (let i = 0; i < hashBytes.length; i += 1) {
      hex += hashBytes[i]!.toString(16).padStart(2, "0");
    }
    return hex;
  } catch {
    return null;
  }
}

/**
 * AIMD (Additive Increase / Multiplicative Decrease) concurrency controller.
 * Ramps parallel piece streams up on clean networks and immediately throttles
 * down to 1-2 streams during congestion, Wi-Fi instability, or rate limits.
 */
export class AdaptiveSwarmController {
  private current: number;
  private readonly min: number;
  private readonly max: number;
  private cleanStreak = 0;

  constructor(
    pieceCount: number,
    options?: { initial?: number | undefined; min?: number | undefined; max?: number | undefined },
  ) {
    this.min = Math.max(1, options?.min ?? TORRENT_MIN_CONCURRENCY);
    this.max = Math.max(this.min, Math.min(pieceCount, options?.max ?? TORRENT_MAX_CONCURRENCY));
    const defaultInit = pieceCount <= 1 ? 1 : pieceCount === 2 ? 2 : 3;
    this.current = Math.max(this.min, Math.min(this.max, options?.initial ?? defaultInit));
  }

  get concurrency(): number {
    return this.current;
  }

  onPieceSuccess(): number {
    this.cleanStreak += 1;
    if (this.cleanStreak >= 4 && this.current < this.max) {
      this.current += 1;
      this.cleanStreak = 0;
    }
    return this.current;
  }

  onCongestion(severe = false): number {
    this.cleanStreak = 0;
    if (severe) {
      this.current = this.min;
    } else {
      this.current = Math.max(this.min, Math.floor(this.current / 2));
    }
    return this.current;
  }

  getRetryDelayMs(attempt: number, retryAfterSec?: number): number {
    if (typeof retryAfterSec === "number" && Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
      return Math.min(30_000, Math.round(retryAfterSec * 1000) + Math.floor(Math.random() * 500));
    }
    const exp = Math.min(20_000, 800 * Math.pow(1.6, Math.min(attempt, 10)));
    const jitter = Math.floor(Math.random() * 650);
    return Math.round(exp + jitter);
  }
}

export function isFatalUploadStatus(status?: number): boolean {
  return status === 401 || status === 403 || status === 404 || status === 413 || status === 507;
}

export interface RunTorrentSwarmParams {
  totalBytes: number;
  pieceSizeBytes: number;
  initialVerifiedPieces?: Iterable<number> | undefined;
  maxRetriesPerPiece?: number | undefined;
  initialConcurrency?: number | undefined;
  maxConcurrency?: number | undefined;
  uploadPiece: (
    piece: TorrentPieceBounds,
    attempt: number,
    onBytesProgress: (loadedBytes: number) => void,
  ) => Promise<{
    verified?: boolean | undefined;
    skippedDuplicate?: boolean | undefined;
    receivedBytes?: number | undefined;
    bitfield?: string | undefined;
    smartStatus?: { mode?: "full_speed" | "smart_mode" | undefined; activeTransfers?: number | undefined; estimatedUploadSeconds?: number | undefined } | undefined;
  }>;
  syncServerStatus?: () => Promise<{
    verifiedPieces?: Iterable<number> | undefined;
    bitfield?: string | undefined;
    receivedBytes?: number | undefined;
  } | null>;
  waitForOnline?: () => Promise<void>;
  isOnline?: () => boolean;
  isPaused: () => boolean;
  sleep?: (ms: number) => Promise<void>;
  onSnapshot?: (snapshot: TorrentSwarmSnapshot) => void;
  onSmartStatus?: (smartStatus: { mode?: "full_speed" | "smart_mode" | undefined; activeTransfers?: number | undefined; estimatedUploadSeconds?: number | undefined }) => void;
}

export interface RunTorrentSwarmResult {
  verifiedPieces: Set<number>;
  verifiedBytes: number;
  pieceCount: number;
  totalRetries: number;
}

/**
 * Runs a parallel BitTorrent-style piece upload swarm until every piece is verified
 * on the server, paused by the user, or aborted by a non-retryable fatal error.
 */
export async function runTorrentPieceSwarm(
  params: RunTorrentSwarmParams,
): Promise<RunTorrentSwarmResult> {
  const {
    totalBytes,
    pieceSizeBytes,
    uploadPiece,
    syncServerStatus,
    waitForOnline,
    isOnline = () => (typeof navigator === "undefined" ? true : navigator.onLine !== false),
    isPaused,
    sleep = (ms) => new Promise<void>((r) => setTimeout(r, ms)),
    onSnapshot,
    onSmartStatus,
  } = params;

  const pieceCount = getPieceCount(totalBytes, pieceSizeBytes);
  const maxRetries = Math.max(1, params.maxRetriesPerPiece ?? TORRENT_MAX_PIECE_RETRIES);

  const verifiedPieces = new Set<number>();
  if (params.initialVerifiedPieces) {
    for (const idx of params.initialVerifiedPieces) {
      if (Number.isInteger(idx) && idx >= 0 && idx < pieceCount) {
        verifiedPieces.add(idx);
      }
    }
  }

  const pendingQueue: number[] = [];
  for (let i = 0; i < pieceCount; i += 1) {
    if (!verifiedPieces.has(i)) pendingQueue.push(i);
  }

  const activePieces = new Set<number>();
  const retryingPieces = new Set<number>();
  const inFlightBytesByPiece = new Map<number, number>();
  const attemptsByPiece = new Map<number, number>();

  const controller = new AdaptiveSwarmController(Math.max(1, pendingQueue.length), {
    initial: params.initialConcurrency,
    max: params.maxConcurrency ?? TORRENT_MAX_CONCURRENCY,
  });

  let verifiedBytes = computeVerifiedBytes(verifiedPieces, totalBytes, pieceSizeBytes);
  let totalRetries = 0;
  let fatalError: TorrentUploadError | null = null;
  let lastStatusMessage: string | undefined;
  let isDegraded = false;
  let syncingPromise: Promise<void> | null = null;

  const emitSnapshot = () => {
    if (!onSnapshot) return;
    let inFlightBytes = 0;
    for (const b of inFlightBytesByPiece.values()) inFlightBytes += b;
    const totalSentBytes = Math.min(totalBytes, verifiedBytes + inFlightBytes);
    onSnapshot({
      pieceCount,
      pieceSizeBytes,
      verifiedPiecesCount: verifiedPieces.size,
      verifiedBytes,
      inFlightBytes,
      totalSentBytes,
      activeWorkers: activePieces.size,
      targetConcurrency: controller.concurrency,
      retryingPiecesCount: retryingPieces.size,
      totalRetries,
      buckets: buildVisualPieceMap(pieceCount, verifiedPieces, activePieces, retryingPieces),
      statusMessage: lastStatusMessage,
      isDegraded,
    });
  };

  const mergeServerVerified = (serverPieces?: Iterable<number>, bitfield?: string) => {
    let added = 0;
    if (bitfield) {
      const decoded = decodeBitfieldBase64(bitfield, pieceCount);
      for (const idx of decoded) {
        if (!verifiedPieces.has(idx)) {
          verifiedPieces.add(idx);
          added += 1;
        }
      }
    }
    if (serverPieces) {
      for (const idx of serverPieces) {
        if (Number.isInteger(idx) && idx >= 0 && idx < pieceCount && !verifiedPieces.has(idx)) {
          verifiedPieces.add(idx);
          added += 1;
        }
      }
    }
    if (added > 0) {
      verifiedBytes = computeVerifiedBytes(verifiedPieces, totalBytes, pieceSizeBytes);
    }
    return added;
  };

  const syncOnceWithServer = async () => {
    if (!syncServerStatus) return;
    if (syncingPromise) {
      await syncingPromise;
      return;
    }
    syncingPromise = (async () => {
      try {
        const st = await syncServerStatus();
        if (st) {
          mergeServerVerified(st.verifiedPieces, st.bitfield);
        }
      } catch {
        // Non-fatal probe failure; workers will retry normally
      } finally {
        syncingPromise = null;
      }
    })();
    await syncingPromise;
  };

  emitSnapshot();

  if (pendingQueue.length === 0) {
    return {
      verifiedPieces,
      verifiedBytes,
      pieceCount,
      totalRetries: 0,
    };
  }

  let runningWorkers = 0;

  await new Promise<void>((resolveAll, rejectAll) => {
    const checkDone = () => {
      if (fatalError) {
        if (runningWorkers === 0) rejectAll(fatalError);
        return;
      }
      if (isPaused()) {
        if (runningWorkers === 0) {
          const pauseErr = new Error("UPLOAD_PAUSED") as TorrentUploadError;
          pauseErr.status = -1;
          rejectAll(pauseErr);
        }
        return;
      }
      if (verifiedPieces.size >= pieceCount && runningWorkers === 0) {
        resolveAll();
        return;
      }
      if (pendingQueue.length === 0 && runningWorkers === 0) {
        // Re-scan in case any piece wasn't verified yet
        for (let i = 0; i < pieceCount; i += 1) {
          if (!verifiedPieces.has(i) && !activePieces.has(i)) {
            pendingQueue.push(i);
          }
        }
        if (pendingQueue.length === 0) {
          resolveAll();
          return;
        }
      }
      pump();
    };

    const runPieceWorker = async (pieceIdx: number) => {
      runningWorkers += 1;
      activePieces.add(pieceIdx);
      retryingPieces.delete(pieceIdx);
      inFlightBytesByPiece.set(pieceIdx, 0);
      emitSnapshot();

      try {
        if (verifiedPieces.has(pieceIdx)) return;

        // Wait seamlessly if browser went offline
        if (!isOnline() && waitForOnline) {
          isDegraded = true;
          lastStatusMessage = `Internet disconnected — paused at ${verifiedPieces.size}/${pieceCount} verified pieces, auto-resuming when back online...`;
          emitSnapshot();
          await waitForOnline();
          if (isPaused() || fatalError) return;
          lastStatusMessage = "Connection restored — syncing verified pieces with server...";
          emitSnapshot();
          await syncOnceWithServer();
          if (verifiedPieces.has(pieceIdx) || isPaused() || fatalError) return;
        }

        const bounds = getPieceBounds(pieceIdx, totalBytes, pieceSizeBytes);
        const attempt = attemptsByPiece.get(pieceIdx) ?? 0;

        const res = await uploadPiece(bounds, attempt, (loadedBytes) => {
          inFlightBytesByPiece.set(pieceIdx, Math.min(bounds.size, Math.max(0, loadedBytes)));
          emitSnapshot();
        });

        // Piece succeeded & verified on server!
        inFlightBytesByPiece.delete(pieceIdx);
        attemptsByPiece.delete(pieceIdx);
        retryingPieces.delete(pieceIdx);

        if (!verifiedPieces.has(pieceIdx)) {
          verifiedPieces.add(pieceIdx);
          verifiedBytes = computeVerifiedBytes(verifiedPieces, totalBytes, pieceSizeBytes);
        }
        if (res?.bitfield) {
          mergeServerVerified(undefined, res.bitfield);
        }
        if (res?.smartStatus && onSmartStatus) {
          onSmartStatus(res.smartStatus);
        }
        controller.onPieceSuccess();
        isDegraded = retryingPieces.size > 0;
        if (!isDegraded) {
          lastStatusMessage = undefined;
        }
        emitSnapshot();
      } catch (rawErr) {
        inFlightBytesByPiece.delete(pieceIdx);
        const err = (rawErr instanceof Error ? rawErr : new Error(String(rawErr))) as TorrentUploadError;

        if (isPaused() || err.message === "UPLOAD_PAUSED" || err.status === -1) {
          return;
        }

        if (isFatalUploadStatus(err.status)) {
          fatalError = err;
          return;
        }

        // Transient failure (disconnect, 502/503/504, timeout, 429, 422 checksum mismatch)
        const prevAttempts = attemptsByPiece.get(pieceIdx) ?? 0;
        const nextAttempt = prevAttempts + 1;
        totalRetries += 1;

        const isSevere =
          err.status === 0 ||
          err.status === 408 ||
          err.status === 429 ||
          err.status === 502 ||
          err.status === 503 ||
          err.status === 504;
        controller.onCongestion(isSevere);
        isDegraded = true;

        if (nextAttempt >= maxRetries) {
          fatalError = err;
          return;
        }

        attemptsByPiece.set(pieceIdx, nextAttempt);
        retryingPieces.add(pieceIdx);

        const delayMs = controller.getRetryDelayMs(prevAttempts, err.retryAfterSec);
        const waitSec = Math.max(1, Math.round(delayMs / 1000));
        const reason =
          err.status === 422
            ? "Piece checksum mismatch"
            : err.status === 429
              ? "Rate-limited — pacing streams"
              : err.message || "Connection drop";
        lastStatusMessage = `${reason} on piece #${pieceIdx + 1} — auto-retrying in ${waitSec}s (${nextAttempt}/${maxRetries}). ${verifiedPieces.size}/${pieceCount} pieces safe.`;
        emitSnapshot();

        await sleep(delayMs);

        if (isPaused() || fatalError) return;

        // If browser went offline during backoff, wait until back online before probing
        if (!isOnline() && waitForOnline) {
          lastStatusMessage = `Waiting for internet connection... (${verifiedPieces.size}/${pieceCount} pieces saved on server)`;
          emitSnapshot();
          await waitForOnline();
          if (isPaused() || fatalError) return;
        }

        // Reconcile with server bitfield (the piece might have actually succeeded before a 502!)
        await syncOnceWithServer();
        if (!verifiedPieces.has(pieceIdx)) {
          // Put back at front of queue so missing pieces finish promptly
          pendingQueue.unshift(pieceIdx);
        } else {
          retryingPieces.delete(pieceIdx);
          attemptsByPiece.delete(pieceIdx);
        }
      } finally {
        activePieces.delete(pieceIdx);
        inFlightBytesByPiece.delete(pieceIdx);
        runningWorkers -= 1;
        emitSnapshot();
        checkDone();
      }
    };

    const pump = () => {
      if (fatalError || isPaused()) return;
      while (runningWorkers < controller.concurrency && pendingQueue.length > 0) {
        const nextIdx = pendingQueue.shift();
        if (nextIdx === undefined) break;
        if (verifiedPieces.has(nextIdx) || activePieces.has(nextIdx)) continue;
        void runPieceWorker(nextIdx);
      }
    };

    pump();
  });

  return {
    verifiedPieces,
    verifiedBytes,
    pieceCount,
    totalRetries,
  };
}
