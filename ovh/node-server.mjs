import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { lookup as dnsLookup, Resolver } from "node:dns/promises";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual as cryptoTimingSafeEqual,
} from "node:crypto";
import { createReadStream, createWriteStream, readFileSync } from "node:fs";
import { readFile, stat, writeFile, mkdir, unlink, rename, readdir, open } from "node:fs/promises";
import { Transform } from "node:stream";
import { extname, join, resolve, sep } from "node:path";

// Load persistent .env, /etc/sparrowx/app.env, and .env.local (if present) without overriding existing non-empty process.env vars
for (const envPath of [resolve(process.cwd(), ".env"), "/etc/sparrowx/app.env", resolve(process.cwd(), ".env.local")]) {
  try {
    const raw = readFileSync(envPath, "utf-8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
      if (key && val && !process.env[key]?.trim()) process.env[key] = val;
    }
  } catch {
    // Optional env file
  }
}

import serverModule from "../.output/server/index.mjs";
import { migrateCloudSupabaseToLocal } from "./migrate-from-supabase.mjs";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const SPARROWX_DOMAIN = (process.env.SPARROWX_DOMAIN || "sparrowx.net").trim().toLowerCase();
const POSTGREST_HOST = process.env.POSTGREST_HOST || "sparrowx-postgrest";
const POSTGREST_PORT = Number(process.env.POSTGREST_PORT || 3001);
const PUBLIC_DIR = resolve(process.cwd(), ".output/public");
const STORAGE_DIR = resolve(process.cwd(), "data/storage");
const STORAGE_INDEX_FILE = resolve(STORAGE_DIR, "index.json");
const TARGET_JOBS_FILE = resolve(STORAGE_DIR, "target-jobs.json");
const MAX_CONCURRENT_TARGET_JOBS = 2;
const TARGET_JOB_RETRY_DELAYS_MS = [5000, 15000, 30000, 60000, 120000];
const MAX_TARGET_JOB_HISTORY = 100;
const SAFE_STORAGE_ID_RE = /^[a-zA-Z0-9_-]{3,96}$/;
const MAX_EPHEMERAL_DROPS = 500;
const MAX_EPHEMERAL_TOTAL_BYTES = 256 * 1024 * 1024; // 256 MB total RAM budget against OOM DoS
const MAX_EPHEMERAL_ITEM_BYTES = 25 * 1024 * 1024; // 25 MB per ephemeral RAM drop
const MAX_STORAGE_FILE_BYTES = 100 * 1024 * 1024;
const SMART_CHUNK_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB max binary piece cap (bypasses 150M proxy limit)
const SMART_MODE_CONCURRENCY_THRESHOLD = 1; // Single upload/download session = 100% full speed; 2+ concurrent sessions = Smart Mode fair-share pacing
const SMART_SERVER_BANDWIDTH_BPS = Math.max(
  10 * 1024 * 1024,
  (Number(process.env.SPARROWX_MAX_BANDWIDTH_MBPS) || 640) * 1024 * 1024 / 8,
); // Default 80 MB/s (640 Mbps) shared budget when Smart Mode engages
const SMART_MIN_STREAM_BPS = 2 * 1024 * 1024; // 2 MB/s floor per stream in Smart Mode
const pendingChunkUploads = new Map();
const activeUploadSessionCounts = new Map(); // uploadId -> in-flight piece requests (so 1 user's parallel pieces count as 1 session)
const uploadSessionLocks = new Map(); // uploadId -> promise chain for atomic bitfield/meta persistence
const completedUploadCache = new Map(); // uploadId -> { ownerKey, record, completedAt } for idempotent /complete retries
const COMPLETED_UPLOAD_CACHE_TTL_MS = 10 * 60 * 1000;
const smartTransferState = {
  activeDownloads: 0,
  activeUploads: 0,
};

function chooseTorrentPieceSizeBytes(totalBytes) {
  const MiB = 1024 * 1024;
  if (!Number.isFinite(totalBytes) || totalBytes <= 256 * MiB) return 2 * MiB;
  if (totalBytes <= 4 * 1024 * MiB) return 4 * MiB;
  return SMART_CHUNK_SIZE_BYTES;
}

function getTorrentPieceCount(totalBytes, pieceSizeBytes) {
  const safeSize = Math.max(1, Math.floor(pieceSizeBytes || SMART_CHUNK_SIZE_BYTES));
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return 1;
  return Math.ceil(totalBytes / safeSize);
}

function getTorrentPieceExpectedLength(pieceIndex, totalBytes, pieceSizeBytes) {
  const start = pieceIndex * pieceSizeBytes;
  if (start >= totalBytes) return totalBytes === 0 && pieceIndex === 0 ? 0 : -1;
  return Math.min(pieceSizeBytes, totalBytes - start);
}

function encodePieceBitfield(verifiedSet, pieceCount) {
  const count = Math.max(0, Math.floor(pieceCount));
  const buf = Buffer.alloc(Math.ceil(count / 8));
  if (verifiedSet) {
    for (const idx of verifiedSet) {
      if (!Number.isInteger(idx) || idx < 0 || idx >= count) continue;
      buf[idx >> 3] |= 1 << (7 - (idx & 7));
    }
  }
  return buf.toString("base64");
}

function decodePieceBitfield(bitfieldBase64, pieceCount) {
  const out = new Set();
  if (!bitfieldBase64 || pieceCount <= 0) return out;
  try {
    const buf = Buffer.from(String(bitfieldBase64), "base64");
    const maxPieces = Math.min(pieceCount, buf.length * 8);
    for (let idx = 0; idx < maxPieces; idx += 1) {
      if ((buf[idx >> 3] & (1 << (7 - (idx & 7)))) !== 0) {
        out.add(idx);
      }
    }
  } catch {
    // Ignore malformed bitfield
  }
  return out;
}

function computeVerifiedPieceBytes(verifiedSet, totalBytes, pieceSizeBytes) {
  const count = getTorrentPieceCount(totalBytes, pieceSizeBytes);
  let sum = 0;
  if (!verifiedSet) return 0;
  for (const idx of verifiedSet) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= count) continue;
    const len = getTorrentPieceExpectedLength(idx, totalBytes, pieceSizeBytes);
    if (len > 0) sum += len;
  }
  return Math.min(Math.max(0, totalBytes), sum);
}

function listMissingPieces(verifiedSet, pieceCount, limit = 500) {
  const missing = [];
  for (let i = 0; i < pieceCount; i += 1) {
    if (!verifiedSet?.has(i)) {
      missing.push(i);
      if (missing.length >= limit) break;
    }
  }
  return missing;
}

function withUploadSessionLock(uploadId, fn) {
  const prev = uploadSessionLocks.get(uploadId) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  uploadSessionLocks.set(uploadId, next);
  const cleanup = () => {
    if (uploadSessionLocks.get(uploadId) === next) {
      uploadSessionLocks.delete(uploadId);
    }
  };
  next.then(cleanup, cleanup);
  return next;
}

function beginActiveUploadSession(uploadId) {
  const prev = activeUploadSessionCounts.get(uploadId) || 0;
  activeUploadSessionCounts.set(uploadId, prev + 1);
  smartTransferState.activeUploads = activeUploadSessionCounts.size;
}

function endActiveUploadSession(uploadId) {
  const prev = activeUploadSessionCounts.get(uploadId) || 0;
  if (prev <= 1) {
    activeUploadSessionCounts.delete(uploadId);
  } else {
    activeUploadSessionCounts.set(uploadId, prev - 1);
  }
  smartTransferState.activeUploads = activeUploadSessionCounts.size;
}

function rememberCompletedUpload(uploadId, ownerKey, record) {
  const now = Date.now();
  completedUploadCache.set(uploadId, { ownerKey, record, completedAt: now });
  for (const [key, val] of completedUploadCache.entries()) {
    if (now - val.completedAt > COMPLETED_UPLOAD_CACHE_TTL_MS) {
      completedUploadCache.delete(key);
    }
  }
}

function getSmartBandwidthStatus(sizeBytes = 0) {
  const activeUploadSessions = Math.max(activeUploadSessionCounts.size, smartTransferState.activeUploads);
  const activeTransfers = smartTransferState.activeDownloads + activeUploadSessions;
  const isBusy = activeTransfers > SMART_MODE_CONCURRENCY_THRESHOLD;
  const mode = isBusy ? "smart_mode" : "full_speed";
  const effectiveConcurrency = Math.max(1, activeTransfers + (isBusy ? 0 : 1));
  const fairShareBytesPerSec = isBusy
    ? Math.max(SMART_MIN_STREAM_BPS, Math.floor(SMART_SERVER_BANDWIDTH_BPS / effectiveConcurrency))
    : SMART_SERVER_BANDWIDTH_BPS;
  const numericSize = Number.isFinite(Number(sizeBytes)) && Number(sizeBytes) > 0 ? Number(sizeBytes) : 0;
  const estimatedUploadSeconds =
    numericSize > 0 ? Math.max(1, Math.ceil(numericSize / fairShareBytesPerSec)) : 0;
  const suggestedDelaySec = isBusy ? Math.min(30, (activeTransfers - SMART_MODE_CONCURRENCY_THRESHOLD) * 3) : 0;
  return {
    mode,
    activeDownloads: smartTransferState.activeDownloads,
    activeUploads: activeUploadSessions,
    activeTransfers,
    smartThreshold: SMART_MODE_CONCURRENCY_THRESHOLD,
    fairShareBytesPerSec,
    serverBandwidthBps: SMART_SERVER_BANDWIDTH_BPS,
    chunkSizeBytes: chooseTorrentPieceSizeBytes(numericSize),
    suggestedDelaySec,
    estimatedUploadSeconds,
  };
}

function createSmartThrottleStream(kind) {
  let bytesInWindow = 0;
  let windowStart = Date.now();
  return new Transform({
    transform(chunk, _encoding, callback) {
      const status = getSmartBandwidthStatus(0);
      if (status.mode !== "smart_mode") {
        // Server is free — pass straight through at full bandwidth with zero overhead
        bytesInWindow = 0;
        windowStart = Date.now();
        callback(null, chunk);
        return;
      }
      const targetBps = status.fairShareBytesPerSec;
      bytesInWindow += chunk.byteLength;
      const elapsedMs = Math.max(1, Date.now() - windowStart);
      const expectedMs = (bytesInWindow / targetBps) * 1000;
      const waitMs = Math.min(250, Math.floor(expectedMs - elapsedMs));
      if (waitMs > 5) {
        setTimeout(() => {
          if (elapsedMs >= 1000) {
            bytesInWindow = 0;
            windowStart = Date.now();
          }
          callback(null, chunk);
        }, waitMs);
      } else {
        if (elapsedMs >= 1000) {
          bytesInWindow = 0;
          windowStart = Date.now();
        }
        callback(null, chunk);
      }
    },
  });
}

async function resolveCallerDropTier(req, isAdmin, claims) {
  const GIB = 1024 * 1024 * 1024;
  const TIB = 1024 * GIB;
  if (isAdmin || claims?.role === "admin") {
    return {
      tier: "drop_vault_60",
      label: "Admin (60 GB Upload · 5 TB Vault)",
      quotaBytes: 5 * TIB,
      maxFileBytes: 60 * GIB,
      unlimitedDownloads: true,
    };
  }
  try {
    const cookie = String(req.headers.cookie || "");
    const ssrHandler = serverModule?.default ?? serverModule;
    if (cookie && typeof ssrHandler?.fetch === "function") {
      const entRes = await ssrHandler.fetch(
        new Request(`https://file.${SPARROWX_DOMAIN}/api/client/entitlements`, {
          headers: { cookie },
        }),
        process.env,
        { waitUntil() {}, passThroughOnException() {} },
      );
      if (entRes.ok) {
        const data = await entRes.json();
        const plan = String(data?.services?.drop?.plan || "").toLowerCase();
        if (data?.isAdmin) {
          return {
            tier: "drop_vault_60",
            label: "Admin (60 GB Upload · 5 TB Vault)",
            quotaBytes: 5 * TIB,
            maxFileBytes: 60 * GIB,
            unlimitedDownloads: true,
          };
        }
        if (data?.services?.drop?.active) {
          if (
            plan.includes("drop-vault-60") ||
            plan.includes("vault 60") ||
            plan.includes("pro max") ||
            /\b60\s*gb\b/.test(plan) ||
            /\b2\s*tb\b/.test(plan) ||
            /\b599\b/.test(plan)
          ) {
            return {
              tier: "drop_vault_60",
              label: "Vault 60 Max (60 GB Upload · 2 TB)",
              quotaBytes: 2 * TIB,
              maxFileBytes: 60 * GIB,
              unlimitedDownloads: true,
            };
          }
          if (
            plan.includes("drop-vault-50") ||
            plan.includes("vault 50") ||
            /\b50\s*gb\b/.test(plan) ||
            /\b499\b/.test(plan)
          ) {
            return {
              tier: "drop_vault_50",
              label: "Vault 50 (50 GB Upload · 1 TB)",
              quotaBytes: 1 * TIB,
              maxFileBytes: 50 * GIB,
              unlimitedDownloads: true,
            };
          }
          if (
            plan.includes("drop-vault-40") ||
            plan.includes("vault 40") ||
            /\b40\s*gb\b/.test(plan) ||
            /\b750\s*gb\b/.test(plan) ||
            /\b399\b/.test(plan)
          ) {
            return {
              tier: "drop_vault_40",
              label: "Vault 40 (40 GB Upload · 750 GB)",
              quotaBytes: 750 * GIB,
              maxFileBytes: 40 * GIB,
              unlimitedDownloads: true,
            };
          }
          if (
            plan.includes("drop-vault-30") ||
            plan.includes("vault 30") ||
            /\b30\s*gb\b/.test(plan) ||
            /\b500\s*gb\b/.test(plan) ||
            plan.includes("pro vault") ||
            plan.includes("drop pro") ||
            /\b299\b/.test(plan)
          ) {
            return {
              tier: "drop_vault_30",
              label: "Vault 30 (30 GB Upload · 500 GB)",
              quotaBytes: 500 * GIB,
              maxFileBytes: 30 * GIB,
              unlimitedDownloads: true,
            };
          }
          if (
            plan.includes("drop-vault-20") ||
            plan.includes("vault 20") ||
            /\b20\s*gb\b/.test(plan) ||
            /\b250\s*gb\b/.test(plan) ||
            /\b199\b/.test(plan)
          ) {
            return {
              tier: "drop_vault_20",
              label: "Vault 20 (20 GB Upload · 250 GB)",
              quotaBytes: 250 * GIB,
              maxFileBytes: 20 * GIB,
              unlimitedDownloads: true,
            };
          }
          if (
            plan.includes("drop-vault-10") ||
            plan.includes("vault 10") ||
            /\b10\s*gb\b/.test(plan) ||
            /\b100\s*gb\b/.test(plan) ||
            /\b99\b/.test(plan)
          ) {
            return {
              tier: "drop_vault_10",
              label: "Vault 10 (10 GB Upload · 100 GB)",
              quotaBytes: 100 * GIB,
              maxFileBytes: 10 * GIB,
              unlimitedDownloads: true,
            };
          }
          // Legacy tier labels (only reached when no explicit Vault 10–50 label matched)
          if (plan.includes("pro max") || /\b1\s*tb\b/.test(plan)) {
            return {
              tier: "drop_vault_60",
              label: "Vault 60 Max (60 GB Upload · 2 TB)",
              quotaBytes: 2 * TIB,
              maxFileBytes: 60 * GIB,
              unlimitedDownloads: true,
            };
          }
          return {
            tier: "drop_vault_10",
            label: "Vault 10 (10 GB Upload · 100 GB)",
            quotaBytes: 100 * GIB,
            maxFileBytes: 10 * GIB,
            unlimitedDownloads: true,
          };
        }
      }
    }
  } catch {
    // Fall back safely to starter tier if entitlement lookup fails
  }
  return {
    tier: "starter",
    label: "10 GB Free Vault",
    quotaBytes: 10 * GIB,
    maxFileBytes: 100 * 1024 * 1024, // 100 MB per file
    unlimitedDownloads: false,
  };
}

function getUploadMetaPath(uploadId) {
  return resolve(STORAGE_DIR, `.upload_${uploadId}.json`);
}

async function persistChunkUploadMeta(session) {
  try {
    const pieceSizeBytes = Number(session.pieceSizeBytes) || chooseTorrentPieceSizeBytes(session.expectedSize);
    const pieceCount = Number(session.pieceCount) || getTorrentPieceCount(session.expectedSize, pieceSizeBytes);
    const verifiedPieces = session.verifiedPieces instanceof Set ? session.verifiedPieces : new Set();
    const meta = {
      uploadId: session.uploadId,
      ownerKey: session.ownerKey,
      filename: session.filename,
      fingerprint: session.fingerprint || null,
      type: session.type,
      expectedSize: session.expectedSize,
      receivedBytes: session.receivedBytes,
      pieceSizeBytes,
      pieceCount,
      verifiedPiecesCount: verifiedPieces.size,
      bitfield: encodePieceBitfield(verifiedPieces, pieceCount),
      tempPath: session.tempPath,
      tier: session.tier,
      unlimitedDownloads: session.unlimitedDownloads,
      maxFileBytes: session.maxFileBytes,
      quotaRemainingBytes: session.quotaRemainingBytes,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    };
    const metaPath = getUploadMetaPath(session.uploadId);
    const tmpMetaPath = `${metaPath}.${randomBytes(4).toString("hex")}.tmp`;
    await writeFile(tmpMetaPath, JSON.stringify(meta), "utf-8");
    await rename(tmpMetaPath, metaPath);
  } catch {
    // Non-fatal: in-memory session continues
  }
}

async function removeChunkUploadMeta(uploadId) {
  await unlink(getUploadMetaPath(uploadId)).catch(() => {});
}

async function loadChunkUploadSession(uploadId) {
  const cached = pendingChunkUploads.get(uploadId);
  if (cached) return cached;
  try {
    const raw = await readFile(getUploadMetaPath(uploadId), "utf-8");
    const meta = JSON.parse(raw);
    if (!meta || meta.uploadId !== uploadId || !meta.tempPath) return null;
    const resolvedTempPath = resolve(String(meta.tempPath));
    if (!resolvedTempPath.startsWith(`${STORAGE_DIR}${sep}`)) return null;
    meta.tempPath = resolvedTempPath;
    let diskBytes = 0;
    try {
      const st = await stat(meta.tempPath);
      diskBytes = st.size;
    } catch {
      diskBytes = 0;
    }
    const expectedSize = Number(meta.expectedSize) || 0;
    const pieceSizeBytes = Number(meta.pieceSizeBytes) || SMART_CHUNK_SIZE_BYTES;
    const pieceCount = Number(meta.pieceCount) || getTorrentPieceCount(expectedSize, pieceSizeBytes);
    let verifiedPieces;
    if (typeof meta.bitfield === "string" && meta.bitfield.length > 0 && diskBytes > 0) {
      verifiedPieces = decodePieceBitfield(meta.bitfield, pieceCount);
    } else if (diskBytes > 0 && expectedSize > 0) {
      // Backward-compatible migration for legacy sequential uploads without bitfield
      verifiedPieces = new Set();
      const wholePieces = Math.min(pieceCount, Math.floor(diskBytes / pieceSizeBytes));
      for (let i = 0; i < wholePieces; i += 1) verifiedPieces.add(i);
      if (diskBytes >= expectedSize) verifiedPieces.add(pieceCount - 1);
    } else {
      verifiedPieces = new Set();
    }
    const verifiedBytes =
      verifiedPieces.size > 0
        ? computeVerifiedPieceBytes(verifiedPieces, expectedSize, pieceSizeBytes)
        : 0;
    const restored = {
      ...meta,
      expectedSize,
      pieceSizeBytes,
      pieceCount,
      verifiedPieces,
      receivedBytes: verifiedBytes,
      hash: null, // Computed from final file on complete after restart/resume
    };
    pendingChunkUploads.set(uploadId, restored);
    return restored;
  } catch {
    return null;
  }
}

async function findResumableUploadSession(ownerKey, filename, totalSize, fingerprint) {
  let best = null;
  try {
    const entries = await readdir(STORAGE_DIR);
    for (const name of entries) {
      if (!name.startsWith(".upload_") || !name.endsWith(".json")) continue;
      const uploadId = name.slice(".upload_".length, -".json".length);
      if (!/^upl_[a-f0-9]+$/.test(uploadId)) continue;
      const session = await loadChunkUploadSession(uploadId);
      if (!session) continue;
      if (session.ownerKey !== ownerKey) continue;
      if (session.expectedSize !== totalSize || session.filename !== filename) continue;
      if (fingerprint && session.fingerprint && session.fingerprint !== fingerprint) continue;
      if (session.verifiedPieces.size >= session.pieceCount && totalSize > 0) continue;
      if (!best || (session.updatedAt || 0) > (best.updatedAt || 0)) {
        best = session;
      }
    }
  } catch {
    // Ignore storage read failure
  }
  return best;
}

async function computeFileSha256(filePath) {
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash("sha256");
    const rs = createReadStream(filePath);
    rs.on("data", (chunk) => hash.update(chunk));
    rs.on("end", () => resolveHash(hash.digest("hex")));
    rs.on("error", rejectHash);
  });
}

// ============================================================================
// AUTOMATIC STORAGE GARBAGE COLLECTOR (purges failed/abandoned/orphan files)
// ============================================================================
const ABANDONED_UPLOAD_TTL_MS = Math.max(
  30 * 60 * 1000,
  (Number(process.env.SPARROWX_UPLOAD_GC_HOURS) || 24) * 60 * 60 * 1000,
); // Default: 24 hours of inactivity so large torrent-style paused uploads survive disconnects overnight
const ORPHAN_GARBAGE_GRACE_MS = 10 * 60 * 1000; // 10 min grace so in-flight writes are never touched
let storageGcRunning = false;

async function sweepStorageGarbage() {
  if (storageGcRunning) {
    return { skipped: true, deletedFiles: 0, freedBytes: 0 };
  }
  storageGcRunning = true;
  let deletedFiles = 0;
  let freedBytes = 0;
  const now = Date.now();
  const abandonedCutoff = now - ABANDONED_UPLOAD_TTL_MS;
  const orphanCutoff = now - ORPHAN_GARBAGE_GRACE_MS;

  const deleteFileCounted = async (fullPath, knownSize = null) => {
    try {
      const size = knownSize !== null ? knownSize : (await stat(fullPath)).size;
      await unlink(fullPath);
      deletedFiles += 1;
      freedBytes += Number(size) || 0;
      return true;
    } catch {
      return false;
    }
  };

  try {
    let entries;
    try {
      entries = await readdir(STORAGE_DIR);
    } catch {
      return { deletedFiles: 0, freedBytes: 0 };
    }

    const entrySet = new Set(entries);
    const liveIds = new Set();
    try {
      const storedFiles = await getStoredFiles();
      for (const rec of storedFiles) {
        if (rec && typeof rec.id === "string") liveIds.add(rec.id);
      }
    } catch {
      // Keep liveIds empty? Safer: skip orphan spx_f_* sweep if index.json failed to parse
      liveIds.add("__INDEX_UNREADABLE__");
    }
    const indexReadable = !liveIds.has("__INDEX_UNREADABLE__");

    // Protect any file currently being streamed by a background target job
    const activeTargetFileIds = new Set();
    if (runningTargetJobs.size > 0) {
      try {
        const jobs = await getTargetJobs();
        for (const job of jobs) {
          if (runningTargetJobs.has(job.id) && job.fileId) {
            activeTargetFileIds.add(job.fileId);
          }
        }
      } catch {
        // Non-fatal
      }
    }

    for (const name of entries) {
      if (name === "index.json" || name === "target-jobs.json") continue;
      const fullPath = resolve(STORAGE_DIR, name);

      // 1. Metadata files for chunked uploads (.upload_upl_<hex>.json)
      if (name.startsWith(".upload_") && name.endsWith(".json")) {
        const uploadId = name.slice(".upload_".length, -".json".length);
        const tmpName = `.tmp_${uploadId}`;
        const tmpPath = resolve(STORAGE_DIR, tmpName);
        const hasTmp = entrySet.has(tmpName);

        let metaStat;
        try {
          metaStat = await stat(fullPath);
        } catch {
          continue;
        }
        let sessionUpdatedAt = metaStat.mtimeMs;
        try {
          const raw = await readFile(fullPath, "utf-8");
          const meta = JSON.parse(raw);
          if (meta && Number.isFinite(Number(meta.updatedAt))) {
            sessionUpdatedAt = Math.max(sessionUpdatedAt, Number(meta.updatedAt));
          }
        } catch {
          // Corrupted JSON metadata: treat as orphan if old enough
          if (metaStat.mtimeMs < orphanCutoff) {
            pendingChunkUploads.delete(uploadId);
            await deleteFileCounted(fullPath, metaStat.size);
          }
          continue;
        }

        const cached = pendingChunkUploads.get(uploadId);
        if (cached && Number.isFinite(Number(cached.updatedAt))) {
          sessionUpdatedAt = Math.max(sessionUpdatedAt, Number(cached.updatedAt));
        }

        if (!hasTmp) {
          // Orphan metadata with no matching .tmp file
          if (sessionUpdatedAt < orphanCutoff) {
            pendingChunkUploads.delete(uploadId);
            await deleteFileCounted(fullPath, metaStat.size);
          }
          continue;
        }

        // Both meta and .tmp exist: delete permanently only if BOTH are older than ABANDONED_UPLOAD_TTL_MS
        let tmpStat;
        try {
          tmpStat = await stat(tmpPath);
        } catch {
          continue;
        }
        const lastActivity = Math.max(sessionUpdatedAt, tmpStat.mtimeMs);
        if (lastActivity < abandonedCutoff) {
          pendingChunkUploads.delete(uploadId);
          await deleteFileCounted(tmpPath, tmpStat.size);
          await deleteFileCounted(fullPath, metaStat.size);
        }
        continue;
      }

      // 2. Orphan temp upload payloads (.tmp_upl_<hex> with no matching .upload_<id>.json)
      if (name.startsWith(".tmp_upl_")) {
        const uploadId = name.slice(".tmp_".length);
        const metaName = `.upload_${uploadId}.json`;
        if (entrySet.has(metaName)) continue; // Handled alongside its metadata file above
        try {
          const st = await stat(fullPath);
          if (st.mtimeMs < orphanCutoff) {
            pendingChunkUploads.delete(uploadId);
            await deleteFileCounted(fullPath, st.size);
          }
        } catch {
          // Ignore vanished file
        }
        continue;
      }

      // 3. Leftover atomic rename temp files (index.json.*.tmp, target-jobs.json.*.tmp, etc.)
      if (name.endsWith(".tmp")) {
        try {
          const st = await stat(fullPath);
          if (st.mtimeMs < orphanCutoff) {
            await deleteFileCounted(fullPath, st.size);
          }
        } catch {
          // Ignore vanished file
        }
        continue;
      }

      // 4. Orphaned spx_f_* blobs on disk no longer referenced in index.json
      if (indexReadable && name.startsWith("spx_f_") && !liveIds.has(name) && !activeTargetFileIds.has(name)) {
        try {
          const st = await stat(fullPath);
          if (st.mtimeMs < orphanCutoff) {
            await deleteFileCounted(fullPath, st.size);
          }
        } catch {
          // Ignore vanished file
        }
      }
    }

    if (deletedFiles > 0) {
      const freedMb = (freedBytes / (1024 * 1024)).toFixed(2);
      console.log(
        `[SparrowX Storage GC] Permanently deleted ${deletedFiles} garbage file(s), freed ${freedMb} MB`,
      );
    }
    return { deletedFiles, freedBytes };
  } finally {
    storageGcRunning = false;
  }
}

setInterval(() => {
  void sweepStorageGarbage();
}, 10 * 60 * 1000).unref();

const edgeRateBuckets = new Map();

function checkEdgeRateLimit(key, maxRequests, windowMs) {
  const now = Date.now();
  if (edgeRateBuckets.size > 4000) {
    for (const [k, v] of edgeRateBuckets.entries()) {
      if (v.resetAt <= now) edgeRateBuckets.delete(k);
    }
  }
  const existing = edgeRateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    edgeRateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= maxRequests) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)) };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function getEdgeClientIp(req) {
  const trustCf = process.env.SPARROWX_TRUST_CLOUDFLARE === "true";
  const cfIp = String(req.headers["cf-connecting-ip"] || "").trim();
  if (trustCf && cfIp) return cfIp;
  const realIp = String(req.headers["x-real-ip"] || "").trim();
  if (realIp) return realIp;
  const xff = String(req.headers["x-forwarded-for"] || "");
  if (xff) {
    const hops = xff.split(",").map((s) => s.trim()).filter(Boolean);
    if (hops.length > 0) return hops[hops.length - 1];
  }
  return req.socket?.remoteAddress || "127.0.0.1";
}

let storageIndexQueue = Promise.resolve();
function withStorageLock(fn) {
  const run = storageIndexQueue.then(fn, fn);
  storageIndexQueue = run.catch(() => {});
  return run;
}

function resolveSafeStoragePath(fileId) {
  if (!SAFE_STORAGE_ID_RE.test(fileId) || fileId === "index" || fileId === "metadata") {
    return null;
  }
  const candidate = resolve(STORAGE_DIR, fileId);
  const basePrefix = STORAGE_DIR.endsWith(sep) ? STORAGE_DIR : `${STORAGE_DIR}${sep}`;
  if (!candidate.startsWith(basePrefix)) {
    return null;
  }
  return candidate;
}

// Ensure persistent storage directory and index file exist
async function ensureStorageDir() {
  await mkdir(STORAGE_DIR, { recursive: true }).catch(() => {});
  try {
    await stat(STORAGE_INDEX_FILE);
  } catch {
    await writeFile(STORAGE_INDEX_FILE, JSON.stringify([], null, 2));
  }
}
ensureStorageDir().catch(() => {});

async function getStoredFiles() {
  try {
    const raw = await readFile(STORAGE_INDEX_FILE, "utf-8");
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

async function saveStoredFiles(files) {
  const tmp = `${STORAGE_INDEX_FILE}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(files, null, 2), { encoding: "utf-8", mode: 0o600 });
  const { rename } = await import("node:fs/promises");
  await rename(tmp, STORAGE_INDEX_FILE);
}

// ============================================================================
// BACKGROUND TARGET DELIVERY ENGINE (Server-side, survives tab close & restart)
// ============================================================================
let targetJobsQueueLock = Promise.resolve();
function withTargetJobsLock(fn) {
  const run = targetJobsQueueLock.then(fn, fn);
  targetJobsQueueLock = run.catch(() => {});
  return run;
}

const runningTargetJobs = new Map(); // jobId -> { abortController }

function getTargetSecretKey() {
  const seed =
    process.env.SPARROWX_DEPLOY_ENCRYPTION_KEY?.trim() ||
    process.env.SPARROWX_JWT_SECRET?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    process.env.SPARROWX_ADMIN_API_KEY?.trim() ||
    "sparrowx-target-job-ephemeral-key";
  return createHash("sha256").update(`sparrowx:target-jobs:v1:${seed}`).digest();
}

function encryptTargetSecret(plain) {
  if (!plain || typeof plain !== "string") return "";
  if (plain.startsWith("enc:v1:")) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getTargetSecretKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64url")}.${tag.toString("base64url")}.${enc.toString("base64url")}`;
}

function decryptTargetSecret(stored) {
  if (!stored || typeof stored !== "string") return "";
  if (!stored.startsWith("enc:v1:")) return stored;
  try {
    const [ivB64, tagB64, ctB64] = stored.slice("enc:v1:".length).split(".");
    if (!ivB64 || !tagB64 || !ctB64) return "";
    const decipher = createDecipheriv(
      "aes-256-gcm",
      getTargetSecretKey(),
      Buffer.from(ivB64, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(ctB64, "base64url")),
      decipher.final(),
    ]);
    return dec.toString("utf8");
  } catch {
    return "";
  }
}

async function getTargetJobs() {
  try {
    const raw = await readFile(TARGET_JOBS_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((job) =>
      job && typeof job === "object"
        ? {
            ...job,
            ...(typeof job.authHeader === "string" && job.authHeader
              ? { authHeader: decryptTargetSecret(job.authHeader) }
              : {}),
            ...(typeof job.sftpPassword === "string" && job.sftpPassword
              ? { sftpPassword: decryptTargetSecret(job.sftpPassword) }
              : {}),
          }
        : job,
    );
  } catch {
    return [];
  }
}

async function saveTargetJobs(jobs) {
  const sanitizedForDisk = jobs.map((job) => {
    if (!job || typeof job !== "object") return job;
    const terminal = job.status === "completed" || job.status === "cancelled" || job.status === "failed";
    return {
      ...job,
      ...(typeof job.authHeader === "string"
        ? { authHeader: terminal ? "" : encryptTargetSecret(job.authHeader) }
        : {}),
      ...(typeof job.sftpPassword === "string"
        ? { sftpPassword: terminal ? "" : encryptTargetSecret(job.sftpPassword) }
        : {}),
    };
  });
  const tmp = `${TARGET_JOBS_FILE}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(sanitizedForDisk, null, 2), { encoding: "utf-8", mode: 0o600 });
  await rename(tmp, TARGET_JOBS_FILE);
}

function isBlockedIpv4(ip) {
  const parts = String(ip).split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

function isBlockedIpAddress(rawIp) {
  const ip = String(rawIp || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!ip) return true;
  if (ip.includes(".")) {
    // Handle IPv4-mapped IPv6 like ::ffff:127.0.0.1 or 0:0:0:0:0:ffff:127.0.0.1
    const v4Part = ip.replace(/^(?:0{1,4}:){5}ffff:/, "").replace(/^::ffff:/, "");
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4Part)) return isBlockedIpv4(v4Part);
  }
  if (ip === "::1" || ip === "::" || ip === "0:0:0:0:0:0:0:1" || ip === "0:0:0:0:0:0:0:0") return true;
  // IPv6 fc00::/7 (unique local), fe80::/10 (link-local), ff00::/8 (multicast), 64:ff9b::/96 (NAT64), 100::/64 (discard), 2001:db8::/32 (docs)
  if (
    /^(fc|fd|fe[89ab]|ff)[0-9a-f]{2}:/.test(ip) ||
    /^fe[89ab][0-9a-f]?:/.test(ip) ||
    /^64:ff9b(?:1)?:/.test(ip) ||
    /^100::/.test(ip) ||
    /^2001:0?db8:/.test(ip)
  ) {
    return true;
  }
  // IPv4-mapped hex form ::ffff:7f00:1 or 0:0:0:0:0:ffff:7f00:1
  const v4MappedHex = ip.match(/^(?:::ffff:|(?:0{1,4}:){5}ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (v4MappedHex) {
    const hi = parseInt(v4MappedHex[1], 16);
    const lo = parseInt(v4MappedHex[2], 16);
    return isBlockedIpv4(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
  }
  return false;
}

const publicDnsResolver = new Resolver();
publicDnsResolver.setServers(["1.1.1.1", "8.8.8.8", "9.9.9.9"]);

async function resolvePublicHostRecords(hostname) {
  const results = [];
  try {
    const v4 = await publicDnsResolver.resolve4(hostname);
    for (const address of v4) results.push({ address, family: 4 });
  } catch {
    // Ignore missing A record or transient public resolver failure
  }
  try {
    const v6 = await publicDnsResolver.resolve6(hostname);
    for (const address of v6) results.push({ address, family: 6 });
  } catch {
    // Ignore missing AAAA record or transient public resolver failure
  }
  if (results.length > 0) return results;
  // Fallback to OS resolver if outbound UDP/53 to public resolvers is blocked
  const osRecords = await dnsLookup(hostname, { all: true, verbatim: true });
  return [...osRecords].sort((a, b) => (a.family === 4 ? -1 : 1) - (b.family === 4 ? -1 : 1));
}

async function validateSafeTargetUrl(rawUrl) {
  let urlObj;
  try {
    urlObj = new URL(String(rawUrl || "").trim());
  } catch {
    return { ok: false, error: "Invalid target URL format." };
  }
  if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") {
    return { ok: false, error: "Only http:// and https:// target URLs are supported." };
  }
  const hostname = urlObj.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname) {
    return { ok: false, error: "Target URL must include a valid hostname." };
  }
  const blockedExact = new Set([
    "localhost",
    "sparrowx-postgres",
    "sparrowx-postgrest",
    "sparrowx-redis",
    "postgres",
    "postgrest",
    "redis",
    "metadata.google.internal",
  ]);
  if (
    blockedExact.has(hostname) ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".localhost")
  ) {
    return { ok: false, error: "Private or internal target hosts are blocked for security." };
  }
  // Literal IP check
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":")) {
    if (isBlockedIpAddress(hostname)) {
      return { ok: false, error: "Private, loopback, or link-local IP addresses are blocked." };
    }
    return { ok: true, url: urlObj, resolvedAddress: hostname };
  }
  try {
    const records = await resolvePublicHostRecords(hostname);
    if (!records || records.length === 0) {
      return { ok: false, error: "Target hostname could not be resolved." };
    }
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address)) {
        return { ok: false, error: "Target hostname resolves to a blocked private/internal IP address." };
      }
    }
    return { ok: true, url: urlObj, resolvedAddress: records[0].address, resolvedFamily: records[0].family };
  } catch {
    return { ok: false, error: "Failed to resolve target hostname via DNS." };
  }
}

function normalizePterodactylPullTarget(rawUrl) {
  let urlObj;
  try {
    urlObj = new URL(String(rawUrl || "").trim());
  } catch {
    return { ok: false, error: "Invalid Pterodactyl server URL." };
  }
  if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") {
    return { ok: false, error: "Only http:// and https:// Pterodactyl panel URLs are supported." };
  }
  const path = urlObj.pathname;
  // Already a Client API pull endpoint: /api/client/servers/<id>/files/pull
  const apiMatch = path.match(/\/api\/client\/servers\/([a-zA-Z0-9-]+)\/files\/pull\/?$/);
  if (apiMatch) {
    return {
      ok: true,
      url: `${urlObj.origin}/api/client/servers/${apiMatch[1]}/files/pull`,
      serverId: apiMatch[1],
    };
  }
  // Standard panel server page URL: /server/<id>(/files|/console|...)
  const pageMatch = path.match(/\/server\/([a-zA-Z0-9-]+)(?:\/|$)/);
  if (pageMatch) {
    return {
      ok: true,
      url: `${urlObj.origin}/api/client/servers/${pageMatch[1]}/files/pull`,
      serverId: pageMatch[1],
    };
  }
  return {
    ok: false,
    error: "Enter a Pterodactyl server URL (e.g. https://panel.example.com/server/a1b2c3d4) or /api/client/servers/<id>/files/pull.",
  };
}

function sanitizeTargetDirectory(rawDir) {
  let dir = String(rawDir || "/").trim().slice(0, 200);
  if (!dir) return "/";
  if (!dir.startsWith("/")) dir = `/${dir}`;
  if (dir.includes("..") || /[\r\n\0\\]/.test(dir)) {
    return null;
  }
  return dir.replace(/\/{2,}/g, "/");
}

async function validateSafeRemoteHost(rawHostOrUrl, defaultPort) {
  const raw = String(rawHostOrUrl || "").trim();
  if (!raw) {
    return { ok: false, error: "Server host or IP address is required." };
  }
  let hostname = "";
  let port = Number(defaultPort) || 22;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) {
    let urlObj;
    try {
      urlObj = new URL(raw);
    } catch {
      return { ok: false, error: "Invalid server address URL." };
    }
    const proto = urlObj.protocol.toLowerCase();
    if (proto !== "sftp:" && proto !== "ftp:" && proto !== "ftps:" && proto !== "ssh:") {
      return { ok: false, error: "Protocol must be sftp://, ftp://, or ftps://." };
    }
    hostname = urlObj.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (urlObj.port) port = Number(urlObj.port);
  } else {
    // Support plain "host", "host:port", or "[ipv6]:port"
    const ipv6BracketMatch = raw.match(/^\[([^\]]+)\](?::(\d+))?$/);
    if (ipv6BracketMatch) {
      hostname = ipv6BracketMatch[1].toLowerCase();
      if (ipv6BracketMatch[2]) port = Number(ipv6BracketMatch[2]);
    } else {
      const stripped = raw.split("/")[0];
      const colonCount = (stripped.match(/:/g) || []).length;
      if (colonCount === 1) {
        const [h, p] = stripped.split(":");
        hostname = String(h || "").trim().toLowerCase();
        if (p) port = Number(p);
      } else {
        hostname = stripped.trim().toLowerCase();
      }
    }
  }
  if (!hostname) {
    return { ok: false, error: "Server hostname or IP is required." };
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: "Port must be a valid number between 1 and 65535." };
  }
  const blockedExact = new Set([
    "localhost",
    "sparrowx-postgres",
    "sparrowx-postgrest",
    "sparrowx-redis",
    "postgres",
    "postgrest",
    "redis",
    "metadata.google.internal",
  ]);
  if (
    blockedExact.has(hostname) ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".localhost")
  ) {
    return { ok: false, error: "Private or internal hosts are blocked for security." };
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":")) {
    if (isBlockedIpAddress(hostname)) {
      return { ok: false, error: "Private, loopback, or link-local IP addresses are blocked." };
    }
    return {
      ok: true,
      hostname,
      port,
      resolvedAddress: hostname,
      resolvedFamily: hostname.includes(":") ? 6 : 4,
    };
  }
  try {
    const records = await resolvePublicHostRecords(hostname);
    if (!records || records.length === 0) {
      return { ok: false, error: "Remote server hostname could not be resolved." };
    }
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address)) {
        return { ok: false, error: "Remote hostname resolves to a blocked private/internal IP address." };
      }
    }
    return {
      ok: true,
      hostname,
      port,
      resolvedAddress: records[0].address,
      resolvedFamily: records[0].family,
    };
  } catch {
    return { ok: false, error: "Failed to resolve remote server hostname via DNS." };
  }
}

function openPinnedSourceStream(sourceValidation, signal, redirectsLeft = 5) {
  return new Promise((resolveSrc, rejectSrc) => {
    const srcUrl = sourceValidation.url;
    const srcIsHttps = srcUrl.protocol === "https:";
    const srcRequester = srcIsHttps ? httpsRequest : httpRequest;
    const srcCleanHost = String(srcUrl.hostname || "").replace(/^\[|\]$/g, "");
    const srcIsLiteralIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(srcCleanHost) || srcCleanHost.includes(":");
    const srcReq = srcRequester(
      {
        protocol: srcUrl.protocol,
        hostname: srcUrl.hostname,
        port: srcUrl.port ? Number(srcUrl.port) : srcIsHttps ? 443 : 80,
        path: `${srcUrl.pathname}${srcUrl.search}`,
        method: "GET",
        headers: { "User-Agent": "SparrowX-Drop-TargetDelivery/1.0" },
        timeout: 60_000,
        ...(srcIsHttps && !srcIsLiteralIp ? { servername: srcCleanHost } : {}),
        ...(sourceValidation.resolvedAddress
          ? {
              lookup: (_host, opts, cb) => {
                const family =
                  sourceValidation.resolvedFamily || (sourceValidation.resolvedAddress.includes(":") ? 6 : 4);
                if (opts && opts.all) {
                  cb(null, [{ address: sourceValidation.resolvedAddress, family }]);
                } else {
                  cb(null, sourceValidation.resolvedAddress, family);
                }
              },
            }
          : {}),
      },
      (srcResp) => {
        const srcStatus = srcResp.statusCode || 0;
        const location = srcResp.headers.location;
        if (
          (srcStatus === 301 || srcStatus === 302 || srcStatus === 303 || srcStatus === 307 || srcStatus === 308) &&
          location &&
          redirectsLeft > 0
        ) {
          srcResp.resume();
          signal.removeEventListener("abort", onAbort);
          let nextUrlStr;
          try {
            nextUrlStr = new URL(String(location), srcUrl).toString();
          } catch {
            const err = new Error("Source link returned an invalid redirect URL");
            err.retryable = false;
            rejectSrc(err);
            return;
          }
          void validateSafeTargetUrl(nextUrlStr)
            .then((nextVal) => {
              if (!nextVal.ok) {
                const err = new Error(`Blocked redirect target: ${nextVal.error}`);
                err.retryable = false;
                rejectSrc(err);
                return;
              }
              return openPinnedSourceStream(nextVal, signal, redirectsLeft - 1).then(resolveSrc, rejectSrc);
            })
            .catch(rejectSrc);
          return;
        }
        if (srcStatus < 200 || srcStatus >= 300) {
          srcResp.resume();
          const err = new Error(`Source link returned HTTP ${srcStatus}`);
          err.httpStatus = srcStatus;
          err.retryable = srcStatus >= 500 || srcStatus === 408 || srcStatus === 429;
          rejectSrc(err);
          return;
        }
        const lenHeader = Number(srcResp.headers["content-length"]);
        resolveSrc({
          stream: srcResp,
          req: srcReq,
          contentLength: Number.isFinite(lenHeader) && lenHeader > 0 ? lenHeader : 0,
          contentType: String(srcResp.headers["content-type"] || "application/octet-stream"),
        });
      },
    );
    const onAbort = () => {
      const abortErr = new Error("Job cancelled by user");
      abortErr.cancelled = true;
      srcReq.destroy(abortErr);
      rejectSrc(abortErr);
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    srcReq.on("timeout", () => {
      const tErr = new Error("Source link connection timed out");
      tErr.retryable = true;
      srcReq.destroy(tErr);
    });
    srcReq.on("error", (err) => {
      signal.removeEventListener("abort", onAbort);
      if (!err.cancelled && err.retryable === undefined) err.retryable = true;
      rejectSrc(err);
    });
    srcReq.on("close", () => {
      signal.removeEventListener("abort", onAbort);
    });
    srcReq.end();
  });
}

function createTargetProgressMeter(jobId, initialTotalBytes) {
  const startedAtMs = Date.now();
  let bytesSent = 0;
  let lastSampleMs = startedAtMs;
  let lastSampleBytes = 0;
  let smoothedBps = 0;
  let lastPersistMs = startedAtMs;

  const meter = new Transform({
    transform(chunk, _encoding, callback) {
      bytesSent += chunk.byteLength;
      const now = Date.now();
      const dtSec = (now - lastSampleMs) / 1000;
      if (dtSec >= 0.8) {
        const instBps = (bytesSent - lastSampleBytes) / dtSec;
        smoothedBps = smoothedBps === 0 ? instBps : smoothedBps * 0.6 + instBps * 0.4;
        lastSampleMs = now;
        lastSampleBytes = bytesSent;
        const total = initialTotalBytes > 0 ? initialTotalBytes : 0;
        const percent = total > 0 ? Math.min(99, Math.round((bytesSent / total) * 100)) : 50;
        const remaining = total > 0 ? Math.max(0, total - bytesSent) : 0;
        const etaSec = total > 0 && smoothedBps > 0 ? Math.ceil(remaining / smoothedBps) : 0;
        if (now - lastPersistMs >= 1800) {
          lastPersistMs = now;
          void updateTargetJobRecord(jobId, (cur) => ({
            ...cur,
            bytesSent,
            ...(total > 0 ? { totalBytes: total, fileSize: total } : {}),
            percent,
            speedBps: Math.round(smoothedBps),
            etaSec,
          }));
        }
      }
      callback(null, chunk);
    },
  });
  meter.getBytesSent = () => bytesSent;
  return meter;
}

async function sendTargetSftpAttempt(job, fileRecord, filePath, hostValidation, signal, sourceValidation) {
  let ssh2Mod;
  try {
    ssh2Mod = await import("ssh2");
  } catch {
    const err = new Error("SFTP driver (ssh2) is not installed on the server. Rebuild the sparrowx container.");
    err.retryable = false;
    throw err;
  }
  const { Client } = ssh2Mod;
  const safeName = String(job.filename || fileRecord?.name || "upload").replace(/[\\/]/g, "_");
  const cleanDir = String(job.targetDirectory || "/").replace(/\/+$/, "");
  const remoteFilePath = `${cleanDir}/${safeName}`.replace(/\/{2,}/g, "/");

  const useFastPut = !sourceValidation && Boolean(filePath);
  let srcStream = null;
  let srcReq = null;
  let knownTotal = job.totalBytes || 0;
  if (sourceValidation) {
    const opened = await openPinnedSourceStream(sourceValidation, signal);
    srcStream = opened.stream;
    srcReq = opened.req;
    if (opened.contentLength > 0) knownTotal = opened.contentLength;
  }

  return new Promise((resolveAttempt, rejectAttempt) => {
    const conn = new Client();
    const throttle = useFastPut ? null : createSmartThrottleStream("download");
    const progressMeter = useFastPut ? null : createTargetProgressMeter(job.id, knownTotal);
    let settled = false;
    let writeStream = null;

    const cleanup = () => {
      try { srcReq?.destroy(); } catch {}
      try { srcStream?.destroy(); } catch {}
      try { throttle?.destroy(); } catch {}
      try { progressMeter?.destroy(); } catch {}
      try { writeStream?.destroy(); } catch {}
      try { conn.destroy(); } catch {}
    };
    const safeReject = (err) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      cleanup();
      rejectAttempt(err);
    };
    const safeResolve = (val) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      try { conn.end(); } catch {}
      resolveAttempt(val);
    };
    const onAbort = () => {
      const abortErr = new Error("Job cancelled by user");
      abortErr.cancelled = true;
      safeReject(abortErr);
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });

    const ensureRemoteDirs = (sftp, dirPath, done) => {
      const parts = String(dirPath || "/").split("/").filter(Boolean);
      let current = "";
      let idx = 0;
      const step = () => {
        if (idx >= parts.length) {
          done();
          return;
        }
        current += `/${parts[idx]}`;
        idx += 1;
        sftp.mkdir(current, () => step()); // Ignore if directory already exists
      };
      step();
    };

    conn.on("error", (err) => {
      const msg = String(err?.message || "SFTP connection error");
      if (/all configured authentication methods failed|permission denied/i.test(msg)) {
        err.retryable = false;
      } else if (err.retryable === undefined) {
        err.retryable = true;
      }
      safeReject(err);
    });

    conn.on("close", () => {
      if (!settled) {
        const cErr = new Error("SFTP connection closed unexpectedly before upload finished");
        cErr.retryable = true;
        safeReject(cErr);
      }
    });

    conn.on("ready", () => {
      conn.sftp((sftpErr, sftp) => {
        if (sftpErr) {
          sftpErr.retryable = true;
          safeReject(sftpErr);
          return;
        }
        ensureRemoteDirs(sftp, cleanDir || "/", () => {
          if (useFastPut) {
            // Pipelined parallel SFTP writes (64 concurrent 32KB packets when free, 16 in Smart Mode)
            const smart = getSmartBandwidthStatus(0);
            const concurrency = smart.mode === "smart_mode" ? 16 : 64;
            const startedAtMs = Date.now();
            let lastSampleMs = startedAtMs;
            let lastSampleBytes = 0;
            let smoothedBps = 0;
            let lastPersistMs = startedAtMs;
            let lastTotalTransferred = 0;

            sftp.fastPut(
              filePath,
              remoteFilePath,
              {
                concurrency,
                chunkSize: 32768,
                step: (totalTransferred, _chunk, total) => {
                  if (settled) return;
                  lastTotalTransferred = totalTransferred;
                  const now = Date.now();
                  const dtSec = (now - lastSampleMs) / 1000;
                  if (dtSec >= 0.8) {
                    const instBps = (totalTransferred - lastSampleBytes) / dtSec;
                    smoothedBps = smoothedBps === 0 ? instBps : smoothedBps * 0.6 + instBps * 0.4;
                    lastSampleMs = now;
                    lastSampleBytes = totalTransferred;
                    const effectiveTotal = total > 0 ? total : knownTotal;
                    const percent = effectiveTotal > 0 ? Math.min(99, Math.round((totalTransferred / effectiveTotal) * 100)) : 50;
                    const remaining = effectiveTotal > 0 ? Math.max(0, effectiveTotal - totalTransferred) : 0;
                    const etaSec = effectiveTotal > 0 && smoothedBps > 0 ? Math.ceil(remaining / smoothedBps) : 0;
                    if (now - lastPersistMs >= 1500) {
                      lastPersistMs = now;
                      void updateTargetJobRecord(job.id, (cur) => ({
                        ...cur,
                        bytesSent: totalTransferred,
                        ...(effectiveTotal > 0 ? { totalBytes: effectiveTotal, fileSize: effectiveTotal } : {}),
                        percent,
                        speedBps: Math.round(smoothedBps),
                        etaSec,
                      }));
                    }
                  }
                },
              },
              (putErr) => {
                if (settled) return;
                if (putErr) {
                  if (/permission denied|no such file/i.test(String(putErr?.message || ""))) {
                    putErr.retryable = false;
                  } else if (putErr.retryable === undefined) {
                    putErr.retryable = true;
                  }
                  safeReject(putErr);
                  return;
                }
                safeResolve({ statusCode: 200, bytesWritten: lastTotalTransferred || knownTotal });
              },
            );
            return;
          }

          let writeFinished = false;
          writeStream = sftp.createWriteStream(remoteFilePath, { highWaterMark: 1024 * 1024 });
          writeStream.on("finish", () => {
            writeFinished = true;
          });
          writeStream.on("error", (wsErr) => {
            if (/permission denied|no such file/i.test(String(wsErr?.message || ""))) {
              wsErr.retryable = false;
            }
            safeReject(wsErr);
          });
          writeStream.on("close", () => {
            if (settled) return;
            if (!writeFinished) {
              const pErr = new Error("SFTP stream closed unexpectedly before upload finished");
              pErr.retryable = true;
              safeReject(pErr);
              return;
            }
            safeResolve({ statusCode: 200, bytesWritten: progressMeter.getBytesSent() || knownTotal });
          });
          srcStream.on("error", safeReject);
          throttle.on("error", safeReject);
          progressMeter.on("error", safeReject);
          srcStream.pipe(throttle).pipe(progressMeter).pipe(writeStream);
        });
      });
    });

    conn.connect({
      host: hostValidation.resolvedAddress,
      port: hostValidation.port,
      username: job.sftpUsername,
      password: job.sftpPassword,
      readyTimeout: 20_000,
      keepaliveInterval: 15_000,
      keepaliveCountMax: 4,
    });
  });
}

async function sendTargetFtpAttempt(job, fileRecord, filePath, hostValidation, signal, sourceValidation) {
  let ftpMod;
  try {
    ftpMod = await import("basic-ftp");
  } catch {
    const err = new Error("FTP driver (basic-ftp) is not installed on the server. Rebuild the sparrowx container.");
    err.retryable = false;
    throw err;
  }
  const client = new ftpMod.Client(60_000);
  const safeName = String(job.filename || fileRecord?.name || "upload").replace(/[\\/]/g, "_");
  const cleanDir = String(job.targetDirectory || "/").trim() || "/";

  let srcStream = null;
  let srcReq = null;
  let knownTotal = job.totalBytes || 0;
  if (sourceValidation) {
    const opened = await openPinnedSourceStream(sourceValidation, signal);
    srcStream = opened.stream;
    srcReq = opened.req;
    if (opened.contentLength > 0) knownTotal = opened.contentLength;
  } else {
    srcStream = createReadStream(filePath);
  }

  const throttle = createSmartThrottleStream("download");
  const progressMeter = createTargetProgressMeter(job.id, knownTotal);
  const onAbort = () => {
    try { srcReq?.destroy(); } catch {}
    try { srcStream?.destroy(); } catch {}
    try { throttle.destroy(); } catch {}
    try { progressMeter.destroy(); } catch {}
    try { client.close(); } catch {}
  };
  if (signal.aborted) {
    onAbort();
    const abortErr = new Error("Job cancelled by user");
    abortErr.cancelled = true;
    throw abortErr;
  }
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    await client.access({
      host: hostValidation.resolvedAddress,
      port: hostValidation.port,
      user: job.sftpUsername,
      password: job.sftpPassword,
      secure: Boolean(job.useTls),
      ...(job.useTls ? { secureOptions: { servername: hostValidation.hostname } } : {}),
    });
    if (cleanDir && cleanDir !== "/") {
      await client.ensureDir(cleanDir);
    }
    srcStream.on("error", (e) => progressMeter.destroy(e));
    throttle.on("error", (e) => progressMeter.destroy(e));
    srcStream.pipe(throttle).pipe(progressMeter);
    await client.uploadFrom(progressMeter, safeName);
    return { statusCode: 200, bytesWritten: progressMeter.getBytesSent() || knownTotal };
  } catch (err) {
    if (signal.aborted) {
      const abortErr = new Error("Job cancelled by user");
      abortErr.cancelled = true;
      throw abortErr;
    }
    const msg = String(err?.message || "FTP upload failed.");
    if (err?.code === 530 || /login incorrect|authentication failed|530/i.test(msg)) {
      err.retryable = false;
    } else if (err.retryable === undefined) {
      err.retryable = true;
    }
    throw err;
  } finally {
    signal.removeEventListener("abort", onAbort);
    try { srcReq?.destroy(); } catch {}
    try { srcStream?.destroy(); } catch {}
    try { throttle.destroy(); } catch {}
    try { progressMeter.destroy(); } catch {}
    try { client.close(); } catch {}
  }
}

function sanitizeTargetJob(job) {
  let targetHost = job.targetHost || "";
  if (!targetHost) {
    try {
      targetHost = new URL(job.targetUrl).host;
    } catch {
      targetHost = "";
    }
  }
  return {
    id: job.id,
    fileId: job.fileId || "",
    filename: job.filename,
    fileSize: job.fileSize,
    mode: job.mode,
    targetHost,
    ...(job.targetPort ? { targetPort: job.targetPort } : {}),
    ...(job.useTls !== undefined ? { useTls: Boolean(job.useTls) } : {}),
    targetDirectory:
      job.targetDirectory ||
      (job.mode === "ptero_pull" || job.mode === "sftp" || job.mode === "ftp" ? "/" : undefined),
    label: job.label || "",
    status: job.status,
    bytesSent: job.bytesSent || 0,
    totalBytes: job.totalBytes || job.fileSize || 0,
    percent: job.percent || 0,
    speedBps: job.speedBps || 0,
    etaSec: job.etaSec || 0,
    attempts: job.attempts || 0,
    maxAttempts: job.maxAttempts || TARGET_JOB_RETRY_DELAYS_MS.length,
    httpStatus: job.httpStatus ?? null,
    error: job.error || null,
    createdAt: job.createdAt,
    startedAt: job.startedAt || null,
    completedAt: job.completedAt || null,
    updatedAt: job.updatedAt || job.createdAt,
    hasAuthHeader: Boolean(job.authHeader || job.sftpPassword),
  };
}

async function updateTargetJobRecord(jobId, updater) {
  let updatedJob = null;
  await withTargetJobsLock(async () => {
    const jobs = await getTargetJobs();
    const idx = jobs.findIndex((j) => j.id === jobId);
    if (idx === -1) return;
    const next = updater(jobs[idx]);
    if (!next) return;
    next.updatedAt = new Date().toISOString();
    jobs[idx] = next;
    updatedJob = next;
    await saveTargetJobs(jobs);
  });
  return updatedJob;
}

function trimTargetJobHistory(jobs) {
  if (jobs.length <= MAX_TARGET_JOB_HISTORY) return jobs;
  const active = jobs.filter((j) => j.status === "queued" || j.status === "running");
  const finished = jobs
    .filter((j) => j.status !== "queued" && j.status !== "running")
    .slice(0, Math.max(0, MAX_TARGET_JOB_HISTORY - active.length));
  return [...active, ...finished].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

function sendTargetHttpAttempt(job, fileRecord, filePath, validation, signal, sourceValidation = null) {
  return new Promise((resolveAttempt, rejectAttempt) => {
    const urlObj = validation.url;
    const isHttps = urlObj.protocol === "https:";
    const requester = isHttps ? httpsRequest : httpRequest;
    const isWebhook = job.mode === "webhook_json";
    const isPteroPull = job.mode === "ptero_pull";
    const isJsonPost = isWebhook || isPteroPull;
    const isExternalStream = !isJsonPost && Boolean(job.sourceUrl) && Boolean(sourceValidation);
    const method = job.mode === "http_put" ? "PUT" : "POST";

    let bodyBuffer = null;
    const headers = {
      "User-Agent": "SparrowX-Drop-TargetDelivery/1.0",
    };
    if (job.authHeader && String(job.authHeader).trim()) {
      const trimmedAuth = String(job.authHeader).trim();
      headers["Authorization"] =
        isPteroPull && !/^bearer\s+/i.test(trimmedAuth)
          ? `Bearer ${trimmedAuth}`
          : trimmedAuth;
    }

    if (isPteroPull) {
      const origin = `https://file.${SPARROWX_DOMAIN}`;
      const pullSourceUrl =
        job.sourceUrl || `${origin}/api/storage/download/${encodeURIComponent(fileRecord.id)}`;
      const payload = {
        url: pullSourceUrl,
        directory: job.targetDirectory || "/",
        filename: String(job.filename || fileRecord?.name || "download").slice(0, 240),
        use_header: true,
        foreground: false,
      };
      bodyBuffer = Buffer.from(JSON.stringify(payload), "utf-8");
      headers["Accept"] = "application/json";
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = bodyBuffer.byteLength;
    } else if (isWebhook) {
      const origin = `https://file.${SPARROWX_DOMAIN}`;
      const externalUrl = job.sourceUrl || "";
      const payload = {
        event: "sparrowx.file.delivered",
        jobId: job.id,
        fileId: fileRecord.id || null,
        filename: fileRecord.name,
        size: job.totalBytes,
        type: fileRecord.type || "application/octet-stream",
        sha256: fileRecord.sha256 || null,
        downloadUrl: externalUrl || `${origin}/f/${fileRecord.id}`,
        directDownloadUrl: externalUrl || `${origin}/api/storage/download/${fileRecord.id}`,
        label: job.label || undefined,
        deliveredAt: new Date().toISOString(),
      };
      bodyBuffer = Buffer.from(JSON.stringify(payload), "utf-8");
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = bodyBuffer.byteLength;
    } else if (!isExternalStream) {
      headers["Content-Type"] = fileRecord.type || "application/octet-stream";
      headers["Content-Length"] = job.totalBytes;
      headers["X-SparrowX-Filename"] = encodeURIComponent(String(fileRecord.name || "file"));
      if (fileRecord.sha256) {
        headers["X-SparrowX-SHA256"] = String(fileRecord.sha256);
      }
    }

    let settled = false;
    const safeReject = (err) => {
      if (settled) return;
      settled = true;
      rejectAttempt(err);
    };
    const safeResolve = (val) => {
      if (settled) return;
      settled = true;
      resolveAttempt(val);
    };

    const startTargetRequest = (overrideHeaders, sourceStream = null, sourceReq = null) => {
      const reqHeaders = overrideHeaders ? { ...headers, ...overrideHeaders } : headers;
      const targetCleanHost = String(urlObj.hostname || "").replace(/^\[|\]$/g, "");
      const targetIsLiteralIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(targetCleanHost) || targetCleanHost.includes(":");
      const req = requester(
        {
          protocol: urlObj.protocol,
          hostname: urlObj.hostname,
          port: urlObj.port ? Number(urlObj.port) : isHttps ? 443 : 80,
          path: `${urlObj.pathname}${urlObj.search}`,
          method,
          headers: reqHeaders,
          timeout: 60_000,
          ...(isHttps && !targetIsLiteralIp ? { servername: targetCleanHost } : {}),
          // Pin lookup to pre-validated IP to prevent DNS rebinding SSRF
          ...(validation.resolvedAddress
            ? {
                lookup: (_host, opts, cb) => {
                  const family = validation.resolvedFamily || (validation.resolvedAddress.includes(":") ? 6 : 4);
                  if (opts && opts.all) {
                    cb(null, [{ address: validation.resolvedAddress, family }]);
                  } else {
                    cb(null, validation.resolvedAddress, family);
                  }
                },
              }
            : {}),
        },
        (resp) => {
          const statusCode = resp.statusCode || 0;
          const errChunks = [];
          resp.on("data", (c) => {
            if (errChunks.length < 4) errChunks.push(c);
          });
          resp.on("end", () => {
            if (statusCode >= 200 && statusCode < 300) {
              safeResolve({ statusCode });
            } else {
              const snippet = Buffer.concat(errChunks).toString("utf-8").slice(0, 180).replace(/\s+/g, " ").trim();
              const err = new Error(
                `Target returned HTTP ${statusCode}${snippet ? `: ${snippet}` : ""}`,
              );
              err.httpStatus = statusCode;
              err.retryable = statusCode >= 500 || statusCode === 408 || statusCode === 429;
              safeReject(err);
            }
          });
          resp.on("error", safeReject);
        },
      );

      const onAbort = () => {
        const abortErr = new Error("Job cancelled by user");
        abortErr.cancelled = true;
        if (sourceReq) sourceReq.destroy(abortErr);
        if (sourceStream) sourceStream.destroy(abortErr);
        req.destroy(abortErr);
        safeReject(abortErr);
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });

      req.on("timeout", () => {
        const tErr = new Error("Connection to target timed out");
        tErr.retryable = true;
        if (sourceReq) sourceReq.destroy(tErr);
        if (sourceStream) sourceStream.destroy(tErr);
        req.destroy(tErr);
      });
      req.on("error", (err) => {
        signal.removeEventListener("abort", onAbort);
        if (sourceReq) sourceReq.destroy(err);
        if (sourceStream) sourceStream.destroy(err);
        if (!err.cancelled && err.retryable === undefined) err.retryable = true;
        safeReject(err);
      });
      req.on("close", () => {
        signal.removeEventListener("abort", onAbort);
      });

      if (isJsonPost) {
        req.end(bodyBuffer);
        return;
      }

      // Stream from NVMe or external source URL through Smart Mode throttle + live progress meter
      const knownTotal =
        overrideHeaders && Number.isFinite(Number(overrideHeaders["Content-Length"]))
          ? Number(overrideHeaders["Content-Length"])
          : job.totalBytes;
      const startedAtMs = Date.now();
      let bytesSent = 0;
      let lastSampleMs = startedAtMs;
      let lastSampleBytes = 0;
      let smoothedBps = 0;
      let lastPersistMs = startedAtMs;

      const progressMeter = new Transform({
        transform(chunk, _encoding, callback) {
          bytesSent += chunk.byteLength;
          const now = Date.now();
          const dtSec = (now - lastSampleMs) / 1000;
          if (dtSec >= 0.8) {
            const instBps = (bytesSent - lastSampleBytes) / dtSec;
            smoothedBps = smoothedBps === 0 ? instBps : smoothedBps * 0.6 + instBps * 0.4;
            lastSampleMs = now;
            lastSampleBytes = bytesSent;
            const total = knownTotal > 0 ? knownTotal : 0;
            const percent = total > 0 ? Math.min(99, Math.round((bytesSent / total) * 100)) : 50;
            const remaining = total > 0 ? Math.max(0, total - bytesSent) : 0;
            const etaSec = total > 0 && smoothedBps > 0 ? Math.ceil(remaining / smoothedBps) : 0;
            if (now - lastPersistMs >= 1800) {
              lastPersistMs = now;
              void updateTargetJobRecord(job.id, (cur) => ({
                ...cur,
                bytesSent,
                ...(total > 0 ? { totalBytes: total, fileSize: total } : {}),
                percent,
                speedBps: Math.round(smoothedBps),
                etaSec,
              }));
            }
          }
          callback(null, chunk);
        },
      });

      const rs = sourceStream || createReadStream(filePath);
      const throttle = createSmartThrottleStream("download");
      const cleanupStreams = () => {
        if (sourceReq) sourceReq.destroy();
        rs.destroy();
        throttle.destroy();
        progressMeter.destroy();
      };
      signal.addEventListener("abort", cleanupStreams, { once: true });
      rs.on("error", (err) => {
        req.destroy(err);
        safeReject(err);
      });
      throttle.on("error", (err) => {
        req.destroy(err);
        safeReject(err);
      });
      progressMeter.on("error", (err) => {
        req.destroy(err);
        safeReject(err);
      });
      rs.pipe(throttle).pipe(progressMeter).pipe(req);
    };

    if (!isExternalStream) {
      startTargetRequest(null, null, null);
      return;
    }

    // External link -> target push/folder relay: reuse redirect-capable SSRF-pinned GET stream
    void openPinnedSourceStream(sourceValidation, signal)
      .then((opened) => {
        const extra = {
          "Content-Type": opened.contentType || "application/octet-stream",
          "X-SparrowX-Filename": encodeURIComponent(String(job.filename || fileRecord.name || "file")),
        };
        if (opened.contentLength > 0) {
          extra["Content-Length"] = opened.contentLength;
        }
        startTargetRequest(extra, opened.stream, opened.req);
      })
      .catch(safeReject);
  });
}

async function runTargetJob(jobId) {
  const abortController = new AbortController();
  runningTargetJobs.set(jobId, { abortController });
  let downloadCounted = false;

  try {
    const jobs = await getTargetJobs();
    const initialJob = jobs.find((j) => j.id === jobId);
    if (!initialJob || initialJob.status === "cancelled" || initialJob.status === "completed") {
      return;
    }

    const isExternalSource = Boolean(initialJob.sourceUrl) && !initialJob.fileId;
    let fileRecord = null;
    let filePath = null;
    let fileSize = Number(initialJob.fileSize) || 0;

    if (isExternalSource) {
      // External link delivery directly to any target service/folder — no local Vault file needed
      fileRecord = {
        id: initialJob.fileId || "",
        name: initialJob.filename || "download",
        type: "application/octet-stream",
        sha256: null,
      };
    } else {
      const files = await getStoredFiles();
      fileRecord = files.find((f) => f.id === initialJob.fileId);
      filePath = fileRecord ? resolveSafeStoragePath(fileRecord.id) : null;
      if (!fileRecord || !filePath) {
        await updateTargetJobRecord(jobId, (cur) => ({
          ...cur,
          status: "failed",
          error: "Source file was deleted or is no longer available on disk.",
          speedBps: 0,
          etaSec: 0,
        }));
        return;
      }

      try {
        const info = await stat(filePath);
        fileSize = info.size;
      } catch {
        await updateTargetJobRecord(jobId, (cur) => ({
          ...cur,
          status: "failed",
          error: "Source file missing from NVMe storage.",
          speedBps: 0,
          etaSec: 0,
        }));
        return;
      }
    }

    await updateTargetJobRecord(jobId, (cur) => ({
      ...cur,
      status: "running",
      totalBytes: fileSize,
      fileSize,
      startedAt: cur.startedAt || new Date().toISOString(),
      error: null,
    }));

    if (initialJob.mode !== "webhook_json" && initialJob.mode !== "ptero_pull") {
      smartTransferState.activeDownloads += 1;
      downloadCounted = true;
    }

    const maxAttempts = initialJob.maxAttempts || TARGET_JOB_RETRY_DELAYS_MS.length;
    for (let attempt = (initialJob.attempts || 0) + 1; attempt <= maxAttempts; attempt += 1) {
      if (abortController.signal.aborted) {
        await updateTargetJobRecord(jobId, (cur) => ({
          ...cur,
          status: "cancelled",
          authHeader: "",
          sftpPassword: "",
          speedBps: 0,
          etaSec: 0,
        }));
        return;
      }

      const isSftpOrFtp = initialJob.mode === "sftp" || initialJob.mode === "ftp";
      const validation = isSftpOrFtp
        ? await validateSafeRemoteHost(
            initialJob.targetHost || initialJob.targetUrl,
            initialJob.targetPort || (initialJob.mode === "sftp" ? 22 : 21),
          )
        : await validateSafeTargetUrl(initialJob.targetUrl);
      if (!validation.ok) {
        await updateTargetJobRecord(jobId, (cur) => ({
          ...cur,
          status: "failed",
          attempts: attempt,
          error: validation.error,
          speedBps: 0,
          etaSec: 0,
        }));
        return;
      }

      let sourceValidation = null;
      if (isExternalSource && initialJob.mode !== "webhook_json" && initialJob.mode !== "ptero_pull") {
        sourceValidation = await validateSafeTargetUrl(initialJob.sourceUrl);
        if (!sourceValidation.ok) {
          await updateTargetJobRecord(jobId, (cur) => ({
            ...cur,
            status: "failed",
            attempts: attempt,
            error: `Invalid source link: ${sourceValidation.error}`,
            speedBps: 0,
            etaSec: 0,
          }));
          return;
        }
      }

      const currentJobState = await updateTargetJobRecord(jobId, (cur) => ({
        ...cur,
        status: "running",
        attempts: attempt,
        bytesSent: 0,
        percent: 0,
        totalBytes: fileSize,
        error: null,
      }));
      if (!currentJobState || currentJobState.status === "cancelled") return;

      try {
        const res =
          initialJob.mode === "sftp"
            ? await sendTargetSftpAttempt(
                currentJobState,
                fileRecord,
                filePath,
                validation,
                abortController.signal,
                sourceValidation,
              )
            : initialJob.mode === "ftp"
              ? await sendTargetFtpAttempt(
                  currentJobState,
                  fileRecord,
                  filePath,
                  validation,
                  abortController.signal,
                  sourceValidation,
                )
              : await sendTargetHttpAttempt(
                  currentJobState,
                  fileRecord,
                  filePath,
                  validation,
                  abortController.signal,
                  sourceValidation,
                );
        await updateTargetJobRecord(jobId, (cur) => ({
          ...cur,
          status: "completed",
          httpStatus: res.statusCode,
          bytesSent: cur.mode === "webhook_json" || cur.mode === "ptero_pull" ? cur.totalBytes : (res.bytesWritten || fileSize),
          percent: 100,
          speedBps: 0,
          etaSec: 0,
          error: null,
          authHeader: "", // Clear sensitive auth header once delivered
          sftpPassword: "", // Wipe SFTP/FTP password once delivered
          completedAt: new Date().toISOString(),
        }));
        return;
      } catch (err) {
        if (abortController.signal.aborted || err?.cancelled) {
          await updateTargetJobRecord(jobId, (cur) => ({
            ...cur,
            status: "cancelled",
            authHeader: "",
            sftpPassword: "",
            speedBps: 0,
            etaSec: 0,
          }));
          return;
        }
        const retryable = err?.retryable !== false;
        const rawMsg = err instanceof Error ? err.message : "Delivery failed.";
        const ipHint =
          validation?.resolvedAddress && !rawMsg.includes(validation.resolvedAddress)
            ? ` (resolved IP: ${validation.resolvedAddress})`
            : "";
        const msg = `${rawMsg}${ipHint}`;
        if (!retryable || attempt >= maxAttempts) {
          await updateTargetJobRecord(jobId, (cur) => ({
            ...cur,
            status: "failed",
            httpStatus: err?.httpStatus ?? null,
            error: msg,
            speedBps: 0,
            etaSec: 0,
          }));
          return;
        }
        const waitMs = TARGET_JOB_RETRY_DELAYS_MS[Math.min(attempt - 1, TARGET_JOB_RETRY_DELAYS_MS.length - 1)];
        await updateTargetJobRecord(jobId, (cur) => ({
          ...cur,
          httpStatus: err?.httpStatus ?? null,
          error: `${msg} — retrying automatically in ${Math.round(waitMs / 1000)}s (attempt ${attempt}/${maxAttempts})`,
          speedBps: 0,
          etaSec: 0,
        }));
        await new Promise((resolveWait) => {
          const timer = setTimeout(resolveWait, waitMs);
          abortController.signal.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              resolveWait();
            },
            { once: true },
          );
        });
      }
    }
  } finally {
    if (downloadCounted) {
      smartTransferState.activeDownloads = Math.max(0, smartTransferState.activeDownloads - 1);
    }
    runningTargetJobs.delete(jobId);
    setImmediate(() => {
      void processTargetJobQueue();
    });
  }
}

async function processTargetJobQueue() {
  if (runningTargetJobs.size >= MAX_CONCURRENT_TARGET_JOBS) return;
  try {
    const jobs = await getTargetJobs();
    const queued = jobs
      .filter((j) => j.status === "queued" && !runningTargetJobs.has(j.id))
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    for (const job of queued) {
      if (runningTargetJobs.size >= MAX_CONCURRENT_TARGET_JOBS) break;
      void runTargetJob(job.id);
    }
  } catch {
    // Ignore transient disk read errors
  }
}

async function recoverTargetJobsOnStartup() {
  try {
    await ensureStorageDir();
    let changed = false;
    await withTargetJobsLock(async () => {
      const jobs = await getTargetJobs();
      for (const job of jobs) {
        if (job.status === "running") {
          job.status = "queued";
          job.bytesSent = 0;
          job.percent = 0;
          job.speedBps = 0;
          job.etaSec = 0;
          job.error = "Server restarted — resuming target delivery automatically.";
          job.updatedAt = new Date().toISOString();
          changed = true;
        }
      }
      if (changed) {
        await saveTargetJobs(jobs);
      }
    });
    void processTargetJobQueue();
  } catch {
    // Non-fatal
  }
}

// In-Memory Ephemeral Drop Store (15-min RAM Burn, Zero Disk)
const ephemeralDropStore = new Map();

function storeEphemeralDrop(id, payload, ttlMs = 15 * 60 * 1000) {
  const now = Date.now();
  const safeTtlMs = Math.max(60_000, Math.min(24 * 60 * 60 * 1000, Number(ttlMs) || 15 * 60 * 1000));
  if (!ephemeralDropStore.has(id) && ephemeralDropStore.size >= MAX_EPHEMERAL_DROPS) {
    for (const [k, v] of ephemeralDropStore.entries()) {
      if (v.expiresAt <= now) {
        if (v.timer) clearTimeout(v.timer);
        ephemeralDropStore.delete(k);
      }
    }
    while (ephemeralDropStore.size >= MAX_EPHEMERAL_DROPS) {
      const oldestKey = ephemeralDropStore.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = ephemeralDropStore.get(oldestKey);
      if (oldest?.timer) clearTimeout(oldest.timer);
      ephemeralDropStore.delete(oldestKey);
    }
  }

  const existing = ephemeralDropStore.get(id);
  if (existing && existing.timer) clearTimeout(existing.timer);

  const timer = setTimeout(() => {
    ephemeralDropStore.delete(id);
  }, safeTtlMs);
  if (typeof timer.unref === "function") timer.unref();

  ephemeralDropStore.set(id, {
    ...payload,
    expiresAt: now + safeTtlMs,
    timer,
  });
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".sh": "text/x-shellscript; charset=utf-8",
  ".c": "text/x-c; charset=utf-8",
  ".conf": "text/plain; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const handler = serverModule?.default ?? serverModule;

const SECURITY_HEADERS = {
  "X-Frame-Options": "SAMEORIGIN",
  "X-Content-Type-Options": "nosniff",
  "X-XSS-Protection": "0",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(self)",
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
  "Cross-Origin-Resource-Policy": "same-site",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
  "Content-Security-Policy":
    "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' https://checkout.razorpay.com https://*.razorpay.com https://pagead2.googlesyndication.com https://*.googlesyndication.com https://googleads.g.doubleclick.net https://*.doubleclick.net https://ep1.adtrafficquality.google https://ep2.adtrafficquality.google https://*.adtrafficquality.google https://partner.googleadservices.com https://adservice.google.com https://www.googletagservices.com https://fundingchoicesmessages.google.com https://www.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob: https:; connect-src 'self' https: wss:; font-src 'self' data: https://fonts.gstatic.com; frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com https://*.razorpay.com https://googleads.g.doubleclick.net https://*.doubleclick.net https://tpc.googlesyndication.com https://pagead2.googlesyndication.com https://*.googlesyndication.com https://ep1.adtrafficquality.google https://ep2.adtrafficquality.google https://*.adtrafficquality.google https://fundingchoicesmessages.google.com https://www.google.com; object-src 'none'; frame-ancestors 'self'; base-uri 'self'",
};

const FIRST_PARTY_CORS_HOSTS = new Set([
  "sparrowx.net",
  "www.sparrowx.net",
  "db.sparrowx.net",
  "file.sparrowx.net",
  "api.sparrowx.net",
  "infra.sparrowx.net",
  "deploy.sparrowx.net",
  "ai.sparrowx.net",
  "agents.sparrowx.net",
  "dpdp.sparrowx.net",
  "dpd.sparrowx.net",
  "netsec.sparrowx.net",
  "game.sparrowx.net",
  "game.dash.sparrowx.net",
  "game.panel.sparrowx.net",
  "console.sparrowx.net",
  "admin.sparrowx.net",
  "edge.sparrowx.net",
]);

function isSafeMutationOrigin(req) {
  const origin = String(req.headers.origin || "").trim();
  const secFetchSite = String(req.headers["sec-fetch-site"] || "").trim().toLowerCase();
  if (!origin) {
    return secFetchSite !== "cross-site";
  }
  try {
    const parsed = new URL(origin);
    const h = parsed.hostname.toLowerCase();
    if (parsed.protocol === "https:" && FIRST_PARTY_CORS_HOSTS.has(h)) return true;
    if (
      process.env.NODE_ENV !== "production" &&
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (h === "localhost" || h === "127.0.0.1")
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function getSafeCorsHeaders(req) {
  const origin = String(req.headers.origin || "").trim();
  const base = {
    "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, Prefer, x-sparrowx-key, x-sparrowx-admin-key, x-piece-sha256",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    Vary: "Origin",
  };
  if (origin) {
    try {
      const parsed = new URL(origin);
      const h = parsed.hostname.toLowerCase();
      const allowed =
        (parsed.protocol === "https:" && FIRST_PARTY_CORS_HOSTS.has(h)) ||
        (process.env.NODE_ENV !== "production" &&
          parsed.protocol === "http:" &&
          (h === "localhost" || h === "127.0.0.1"));
      if (allowed) {
        base["Access-Control-Allow-Origin"] = origin;
        base["Access-Control-Allow-Credentials"] = "true";
      }
    } catch {
      // ignore malformed origin
    }
  }
  return base;
}

function safeEqualStrings(a, b) {
  const ba = Buffer.from(String(a || ""), "utf8");
  const bb = Buffer.from(String(b || ""), "utf8");
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return cryptoTimingSafeEqual(ba, bb);
}

function hasValidAdminHeader(req) {
  const configured = (process.env.SPARROWX_ADMIN_API_KEY || process.env.SPARROWX_SERVICE_KEY || "").trim();
  if (!configured) return false;
  const headerKey = String(req.headers["x-sparrowx-admin-key"] || "").trim();
  const authHeader = String(req.headers.authorization || "").trim();
  const bearer = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
  return safeEqualStrings(headerKey, configured) || safeEqualStrings(bearer, configured);
}

function getMasterSsoSecret() {
  return (
    process.env.SPARROWX_MASTER_SSO_SECRET ||
    process.env.SPARROWX_JWT_SECRET ||
    process.env.JWT_SECRET ||
    process.env.SESSION_SECRET ||
    ""
  ).trim();
}

function decodeBase64UrlJson(segment) {
  try {
    const norm = segment.replace(/-/g, "+").replace(/_/g, "/");
    const pad = norm.length % 4 === 0 ? "" : "=".repeat(4 - (norm.length % 4));
    return JSON.parse(Buffer.from(norm + pad, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

function verifyMasterSsoCookie(req) {
  const secret = getMasterSsoSecret();
  if (!secret) return null;
  const cookieHeader = String(req.headers.cookie || "");
  let rawToken = "";
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    if (part.slice(0, eqIdx).trim() === "spx_master_sso") {
      rawToken = part.slice(eqIdx + 1).trim();
      try {
        rawToken = decodeURIComponent(rawToken);
      } catch {
        // keep raw
      }
      break;
    }
  }
  if (!rawToken) return null;
  const parts = rawToken.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigHex] = parts;
  if (!payloadB64 || !sigHex || !/^[0-9a-f]{64}$/i.test(sigHex)) return null;
  const expectedHex = createHmac("sha256", secret).update(payloadB64, "utf8").digest("hex");
  if (!safeEqualStrings(sigHex.toLowerCase(), expectedHex.toLowerCase())) return null;
  const claims = decodeBase64UrlJson(payloadB64);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!claims || !claims.sub || !claims.email || typeof claims.exp !== "number" || claims.exp <= nowSec) {
    return null;
  }
  return {
    sub: String(claims.sub),
    email: String(claims.email).trim().toLowerCase(),
    role: claims.role === "admin" ? "admin" : "client",
  };
}

function verifyHs256Jwt(token) {
  const secret = (process.env.SPARROWX_JWT_SECRET || process.env.JWT_SECRET || "").trim();
  if (!secret || !token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return false;
  const header = decodeBase64UrlJson(headerB64);
  if (!header || header.alg !== "HS256") return false;
  const expectedSig = createHmac("sha256", secret)
    .update(`${headerB64}.${payloadB64}`, "utf8")
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  if (!safeEqualStrings(sigB64, expectedSig)) return false;
  const payload = decodeBase64UrlJson(payloadB64);
  if (!payload || typeof payload !== "object") return false;
  // Security (C-06): Strictly require non-expired `exp` AND privileged admin/service role
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
    return false;
  }
  const role = String(payload.role || "").trim().toLowerCase();
  if (role !== "service_role" && role !== "sparrowx_admin") {
    return false;
  }
  return true;
}

const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MB hard cap against memory exhaustion

/**
 * Forwards API requests directly to the internal PostgREST container.
 * This allows Nginx Proxy Manager to forward api.sparrowx.net to port 80 alongside sec and db!
 */
function forwardToPostgrest(req, res, targetPath, fallbackFn) {
  const cleanHeaders = { ...req.headers };
  delete cleanHeaders.host;

  const options = {
    hostname: POSTGREST_HOST,
    port: POSTGREST_PORT,
    path: targetPath,
    method: req.method,
    headers: {
      ...cleanHeaders,
      host: `${POSTGREST_HOST}:${POSTGREST_PORT}`,
      "x-forwarded-for": req.headers["x-forwarded-for"] || req.socket.remoteAddress || "127.0.0.1",
      "x-forwarded-proto": req.headers["x-forwarded-proto"] || "http",
    },
  };

  const proxyReq = httpRequest(options, (proxyRes) => {
    const resHeaders = {
      ...proxyRes.headers,
      ...SECURITY_HEADERS,
      ...getSafeCorsHeaders(req),
    };
    res.writeHead(proxyRes.statusCode || 200, resHeaders);
    proxyRes.pipe(res, { end: true });
  });

  proxyReq.on("error", () => {
    if (fallbackFn) {
      fallbackFn();
    } else if (!res.headersSent) {
      res.writeHead(503, { "Content-Type": "application/json", ...SECURITY_HEADERS });
      res.end(
        JSON.stringify({
          error: "Service temporarily unavailable",
        }),
      );
    }
  });

  req.pipe(proxyReq, { end: true });
}

const server = createServer(async (req, res) => {
  try {
    const reqUrl = req.url || "/";
    const pathname = reqUrl.split("?")[0];
    const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
    const forwardedHostname = forwardedHost.split(":")[0].toLowerCase();
    const isAllowedForwardedHost =
      /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(forwardedHost) &&
      (FIRST_PARTY_CORS_HOSTS.has(forwardedHostname) ||
        (process.env.NODE_ENV !== "production" &&
          (forwardedHostname === "localhost" || forwardedHostname === "127.0.0.1")));
    const safeForwardedHost = isAllowedForwardedHost ? forwardedHost : "";
    const rawHost = safeForwardedHost || req.headers.host || `${HOST}:${PORT}`;
    const host = rawHost.split(":")[0].toLowerCase();
    const isHealthRoute =
      pathname === "/health" || pathname === "/api/health" || pathname === "/api/v1/health";

    const corsHeaders = getSafeCorsHeaders(req);

    // CORS preflight handling
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        ...corsHeaders,
        ...SECURITY_HEADERS,
      });
      res.end();
      return;
    }

    // Serve /ads.txt directly as plain text before redirects, WAF, or SSR
    if (pathname === "/ads.txt" && (req.method === "GET" || req.method === "HEAD")) {
      const adsTxt = "google.com, pub-5926090831336748, DIRECT, f08c47fec0942fa0\n";
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
        ...SECURITY_HEADERS,
      });
      res.end(req.method === "HEAD" ? undefined : adsTxt);
      return;
    }

    // Block hidden dotfile probes (/.env, /api/.git, etc.) except .well-known
    if (/(?:^|\/)\.(?!well-known(?:\/|$))/i.test(pathname)) {
      res.writeHead(403, { "Content-Type": "application/json", ...SECURITY_HEADERS });
      res.end(JSON.stringify({ error: "Forbidden" }));
      return;
    }

    // Block null-byte / path-traversal / raw exploit probes at edge
    const rawUrl = req.url || "/";
    if (
      rawUrl.includes("%00") ||
      rawUrl.includes("\0") ||
      /[\r\n]/.test(rawUrl) ||
      /(?:^|[\\/]|%2f|%5c)(?:\.\.|%2e%2e)(?:[\\/]|%2f|%5c|$)/i.test(rawUrl) ||
      /(?:\.\.[/\\]|%2e%2e(?:%2f|%5c|\/)|\.{2}(?:%2f|%5c))/i.test(rawUrl)
    ) {
      res.writeHead(403, { "Content-Type": "application/json", ...SECURITY_HEADERS });
      res.end(JSON.stringify({ error: "Forbidden" }));
      return;
    }

    // Fast-path <1ms liveness check (no version/service banner disclosure)
    if (isHealthRoute && (req.method === "GET" || req.method === "HEAD")) {
      const payload = JSON.stringify({
        status: "healthy",
        timestamp: new Date().toISOString(),
      });
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...corsHeaders,
        ...SECURITY_HEADERS,
      });
      res.end(req.method === "HEAD" ? undefined : payload);
      return;
    }

    // Readiness check: verifies core upstream dependencies without exposing credentials/versions
    if (pathname === "/api/ready" && (req.method === "GET" || req.method === "HEAD")) {
      const checkTcp = async (targetHost, targetPort, timeoutMs = 1500) => {
        const { createConnection } = await import("node:net");
        return new Promise((resolveReady) => {
          const socket = createConnection({ host: targetHost, port: targetPort });
          let settled = false;
          const done = (ok) => {
            if (settled) return;
            settled = true;
            socket.destroy();
            resolveReady(ok);
          };
          socket.setTimeout(timeoutMs);
          socket.once("connect", () => done(true));
          socket.once("timeout", () => done(false));
          socket.once("error", () => done(false));
        });
      };

      const pgHost = process.env.POSTGRES_HOST || "postgres";
      const pgPort = Number(process.env.POSTGRES_PORT || 5432);
      const pgOk = await checkTcp(pgHost, pgPort);
      const pgrstOk = await checkTcp(POSTGREST_HOST, POSTGREST_PORT);
      let redisOk = true;
      const rawRedisUrl = (process.env.REDIS_URL || "").trim();
      if (rawRedisUrl) {
        try {
          const ru = new URL(rawRedisUrl);
          redisOk = await checkTcp(ru.hostname, Number(ru.port || 6379));
        } catch {
          redisOk = false;
        }
      }
      const ready = pgOk && pgrstOk && redisOk;
      const payload = JSON.stringify({
        status: ready ? "ready" : "degraded",
        checks: {
          postgres: pgOk ? "ok" : "unavailable",
          postgrest: pgrstOk ? "ok" : "unavailable",
          redis: rawRedisUrl ? (redisOk ? "ok" : "unavailable") : "disabled",
        },
        timestamp: new Date().toISOString(),
      });
      res.writeHead(ready ? 200 : 503, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...corsHeaders,
        ...SECURITY_HEADERS,
      });
      res.end(req.method === "HEAD" ? undefined : payload);
      return;
    }

    // =========================================================================
    // 1. CRITICAL: SERVE STATIC ASSETS (.css, .js, .png, etc.) FOR ALL DOMAINS
    // =========================================================================
    if (req.method === "GET" || req.method === "HEAD") {
      const publicPrefix = PUBLIC_DIR.endsWith(sep) ? PUBLIC_DIR : `${PUBLIC_DIR}${sep}`;
      const safePath = resolve(PUBLIC_DIR, pathname.replace(/^\/+/, ""));
      if (safePath.startsWith(publicPrefix) && pathname !== "/") {
        try {
          const info = await stat(safePath);
          if (info.isFile()) {
            const ext = extname(safePath).toLowerCase();
            const isHashedAsset = pathname.startsWith("/assets/");
            const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
            const cacheControl = isHashedAsset
              ? "public, max-age=31536000, immutable"
              : "public, max-age=300, must-revalidate";
            if (!isHashedAsset && req.headers["if-none-match"] === etag) {
              res.writeHead(304, {
                ...SECURITY_HEADERS,
                ETag: etag,
                "Cache-Control": cacheControl,
              });
              res.end();
              return;
            }
            const content = await readFile(safePath);
            res.writeHead(200, {
              ...SECURITY_HEADERS,
              "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
              "Content-Length": content.byteLength,
              ETag: etag,
              "Cache-Control": cacheControl,
            });
            res.end(req.method === "HEAD" ? undefined : content);
            return;
          }
        } catch {
          // Not a static file on disk, continue to router / API handler
        }
      }
    }

    // =========================================================================
    // EPHEMERAL ZERO-DISK DROP RELAY (15-MINUTE RAM CACHE)
    // =========================================================================
    // 1. Post encrypted payload into RAM: POST /api/drop/payload/:id or POST /api/drop/payload
    const dropUploadMatch = pathname.match(/^\/api\/drop\/payload(?:\/([a-zA-Z0-9_-]+))?$/);
    if (dropUploadMatch && req.method === "POST") {
      const clientIp = getEdgeClientIp(req);
      const dropRate = checkEdgeRateLimit(`drop-upload:${clientIp}`, 6, 60_000);
      if (!dropRate.allowed) {
        res.writeHead(429, {
          "Content-Type": "application/json",
          "Retry-After": String(dropRate.retryAfterSec),
          ...SECURITY_HEADERS,
        });
        res.end(JSON.stringify({ error: `Rate limit exceeded. Retry in ${dropRate.retryAfterSec}s.` }));
        return;
      }
      const chunks = [];
      let totalBytes = 0;
      for await (const chunk of req) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        totalBytes += buf.byteLength;
        if (totalBytes > MAX_EPHEMERAL_ITEM_BYTES) {
          res.writeHead(413, { "Content-Type": "application/json", ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Payload exceeds 25MB ephemeral RAM limit" }));
          return;
        }
        chunks.push(buf);
      }
      const rawBody = Buffer.concat(chunks);
      try {
        const parsed = JSON.parse(rawBody.toString("utf-8"));
        const generatedDropId = `spx_drop_${randomBytes(12).toString("hex")}`;
        const rawDropId = dropUploadMatch[1] || parsed.id || generatedDropId;
        const dropId = SAFE_STORAGE_ID_RE.test(String(rawDropId))
          ? String(rawDropId)
          : generatedDropId;
        if (ephemeralDropStore.has(dropId)) {
          res.writeHead(409, { "Content-Type": "application/json", ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Drop ID already exists" }));
          return;
        }
        let ramInUse = 0;
        for (const v of ephemeralDropStore.values()) {
          ramInUse += typeof v.ciphertext === "string" ? Buffer.byteLength(v.ciphertext) : 0;
        }
        const incomingCipherLen =
          typeof parsed.ciphertext === "string" ? Buffer.byteLength(parsed.ciphertext) : 0;
        if (ramInUse + incomingCipherLen > MAX_EPHEMERAL_TOTAL_BYTES) {
          res.writeHead(507, { "Content-Type": "application/json", ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Ephemeral relay memory pool is temporarily full" }));
          return;
        }
        if (parsed.ciphertext && typeof parsed.ciphertext === "string") {
          const deleteToken = randomBytes(16).toString("hex");
          const requestedTtlMs = Number(parsed.ttlMinutes || 15) * 60 * 1000;
          const clampedTtlMs = Math.max(
            5 * 60 * 1000,
            Math.min(24 * 60 * 60 * 1000, Number.isFinite(requestedTtlMs) ? requestedTtlMs : 15 * 60 * 1000),
          );
          const burnAfterDownload = parsed.burnAfterDownload === true;
          const maxDownloads = burnAfterDownload
            ? 1
            : Math.max(1, Math.min(100, Math.floor(Number(parsed.maxDownloads) || 50)));
          const expiresAt = Date.now() + clampedTtlMs;
          const dropRecord = {
            id: dropId,
            ciphertext: parsed.ciphertext,
            filename: String(parsed.filename || "file").slice(0, 240),
            type: String(parsed.type || "application/octet-stream").slice(0, 120),
            size: Number(parsed.size) || 0,
            sha256: typeof parsed.sha256 === "string" && /^[a-f0-9]{64}$/i.test(parsed.sha256) ? parsed.sha256.toLowerCase() : null,
            burnAfterDownload,
            maxDownloads,
            downloadCount: 0,
            expiresAt,
            deleteToken,
          };
          storeEphemeralDrop(dropId, dropRecord, clampedTtlMs);

          res.writeHead(201, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            ...corsHeaders,
            ...SECURITY_HEADERS,
          });
          res.end(
            JSON.stringify({
              success: true,
              dropId,
              deleteToken,
              burnAfterDownload,
              maxDownloads,
              expiresAt,
            }),
          );
          return;
        }
      } catch {
        // Ignored
      }
      res.writeHead(400, { "Content-Type": "application/json", ...SECURITY_HEADERS });
      res.end(JSON.stringify({ error: "Invalid drop payload format" }));
      return;
    }

    // 2. Fetch encrypted payload from RAM: GET /api/drop/payload/:id
    const dropGetMatch = pathname.match(/^\/api\/drop\/payload\/([a-zA-Z0-9_-]+)$/);
    if (dropGetMatch && (req.method === "GET" || req.method === "HEAD")) {
      const dropId = dropGetMatch[1];
      const drop = ephemeralDropStore.get(dropId);
      if (drop) {
        const payloadBody = JSON.stringify({
          id: drop.id,
          ciphertext: drop.ciphertext,
          filename: drop.filename,
          type: drop.type,
          size: drop.size,
          sha256: drop.sha256 || null,
          burnAfterDownload: Boolean(drop.burnAfterDownload),
          remainingDownloads: Math.max(0, (drop.maxDownloads || 50) - (drop.downloadCount || 0) - (req.method === "GET" ? 1 : 0)),
          expiresAt: drop.expiresAt,
        });
        if (req.method === "GET") {
          drop.downloadCount = (drop.downloadCount || 0) + 1;
          if (drop.burnAfterDownload || (drop.maxDownloads && drop.downloadCount >= drop.maxDownloads)) {
            if (drop.timer) clearTimeout(drop.timer);
            ephemeralDropStore.delete(dropId);
          }
        }
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          ...corsHeaders,
          ...SECURITY_HEADERS,
        });
        res.end(req.method === "HEAD" ? undefined : payloadBody);
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json", ...SECURITY_HEADERS });
      res.end(JSON.stringify({ error: "Drop expired or not found in RAM" }));
      return;
    }

    // 3. Purge drop from RAM immediately: DELETE /api/drop/payload/:id
    const dropDeleteMatch = pathname.match(/^\/api\/drop\/payload\/([a-zA-Z0-9_-]+)$/);
    if (dropDeleteMatch && req.method === "DELETE") {
      if (!isSafeMutationOrigin(req)) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Cross-site origin blocked" }));
        return;
      }
      const dropId = dropDeleteMatch[1];
      const drop = ephemeralDropStore.get(dropId);
      if (drop) {
        const providedToken = String(req.headers["x-drop-delete-token"] || "").trim();
        const sso = verifyMasterSsoCookie(req);
        // Security (H-05): Only verified admins or holders of the drop's deleteToken may purge drops
        const isAdminCaller = hasValidAdminHeader(req) || Boolean(sso && sso.role === "admin");
        if (!isAdminCaller && (!drop.deleteToken || !safeEqualStrings(providedToken, drop.deleteToken))) {
          res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Forbidden: valid delete token or admin privileges required" }));
          return;
        }
        if (drop.timer) clearTimeout(drop.timer);
        ephemeralDropStore.delete(dropId);
      }
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...corsHeaders,
        ...SECURITY_HEADERS,
      });
      res.end(JSON.stringify({ success: true, purgedId: dropId }));
      return;
    }

    // =========================================================================
    // PERSISTENT STORAGE ENGINE (MEDIAFIRE / FILE STORE ON NVME DISK)
    // =========================================================================
    // 0. Smart Bandwidth & Queue Status: GET /api/storage/smart-status
    if (pathname === "/api/storage/smart-status" && req.method === "GET") {
      const urlObj = new URL(reqUrl, "http://localhost");
      const sizeBytes = Number(urlObj.searchParams.get("sizeBytes") || 0);
      const status = getSmartBandwidthStatus(sizeBytes);
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...corsHeaders,
        ...SECURITY_HEADERS,
      });
      res.end(JSON.stringify(status));
      return;
    }

    // 1. Download file by unique ID: /api/storage/download/:id or /f/:id?download=1 (Range + Smart Mode throttling)
    const isApiDownload = pathname.match(/^\/api\/storage\/download\/([a-zA-Z0-9_-]+)/);
    const isDirectF = pathname.match(/^\/f\/([a-zA-Z0-9_-]+)/);
    const storageUrlObj = new URL(reqUrl, "http://localhost");
    const wantsRawDownload =
      isApiDownload ||
      (isDirectF &&
        (storageUrlObj.searchParams.has("download") ||
          storageUrlObj.searchParams.has("raw") ||
          !req.headers.accept?.includes("text/html")));

    if (wantsRawDownload && (req.method === "GET" || req.method === "HEAD")) {
      const fileId = (isApiDownload || isDirectF)[1];
      const filePath = resolveSafeStoragePath(fileId);
      const files = await getStoredFiles();
      const item = files.find((f) => f.id === fileId);
      if (item && filePath) {
        try {
          // Security (M-03): Stream file from NVMe instead of buffering in RAM per request
          const info = await stat(filePath);
          const totalSize = info.size;
          const rangeHeader = String(req.headers.range || "").trim();
          let start = 0;
          let end = totalSize > 0 ? totalSize - 1 : 0;
          let isPartial = false;

          if (rangeHeader && rangeHeader.startsWith("bytes=") && totalSize > 0) {
            const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
            if (match) {
              const rawStart = match[1];
              const rawEnd = match[2];
              if (rawStart !== "") start = Number(rawStart);
              if (rawEnd !== "") end = Number(rawEnd);
              if (rawStart === "" && rawEnd !== "") {
                const suffix = Number(rawEnd);
                start = Math.max(0, totalSize - suffix);
                end = totalSize - 1;
              }
              if (start >= 0 && start < totalSize && end >= start) {
                end = Math.min(end, totalSize - 1);
                isPartial = true;
              }
            }
          }

          if (req.method === "GET" && (!isPartial || start === 0)) {
            void withStorageLock(async () => {
              const latestFiles = await getStoredFiles();
              const target = latestFiles.find((f) => f.id === fileId);
              if (target) {
                target.downloads = (target.downloads || 0) + 1;
                await saveStoredFiles(latestFiles);
              }
            }).catch(() => {});
          }

          const rawType = String(item.type || "application/octet-stream").trim();
          const isValidMime = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(rawType);
          const safeType =
            !isValidMime || /html|svg|javascript|ecmascript|xml/i.test(rawType)
              ? "application/octet-stream"
              : rawType;
          const safeFilename = String(item.name || "download")
            .replace(/[\r\n"\\/]/g, "_");
          const chunkLength = totalSize > 0 ? end - start + 1 : 0;
          const smartStatus = getSmartBandwidthStatus(0);

          const headers = {
            ...SECURITY_HEADERS,
            "X-Content-Type-Options": "nosniff",
            "Accept-Ranges": "bytes",
            "Content-Type": safeType,
            "Content-Length": chunkLength,
            "Content-Disposition": `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(String(item.name || "download"))}`,
            "X-SparrowX-Bandwidth-Mode": smartStatus.mode,
            "X-SparrowX-Active-Transfers": String(smartStatus.activeTransfers),
            "X-SparrowX-Fair-Share-Bps": String(smartStatus.fairShareBytesPerSec),
            "X-SparrowX-Unlimited-Downloads": item.unlimitedDownloads === false ? "false" : "true",
            ...corsHeaders,
          };
          if (isPartial) {
            headers["Content-Range"] = `bytes ${start}-${end}/${totalSize}`;
          }

          res.writeHead(isPartial ? 206 : 200, headers);
          if (req.method === "HEAD" || totalSize === 0) {
            res.end();
            return;
          }

          smartTransferState.activeDownloads += 1;
          let released = false;
          const releaseDownload = () => {
            if (!released) {
              released = true;
              smartTransferState.activeDownloads = Math.max(0, smartTransferState.activeDownloads - 1);
            }
          };

          const stream = createReadStream(filePath, { start, end });
          const throttle = createSmartThrottleStream("download");
          res.on("close", releaseDownload);
          res.on("finish", releaseDownload);
          stream.on("error", () => {
            releaseDownload();
            if (!res.writableEnded) res.destroy();
          });
          throttle.on("error", () => {
            releaseDownload();
            if (!res.writableEnded) res.destroy();
          });
          stream.pipe(throttle).pipe(res);
          return;
        } catch {
          // fall through to 404
        }
      }
    }

    // 2. Fetch single file metadata: GET /api/storage/file/:id
    const singleFileMatch = pathname.match(/^\/api\/storage\/file\/([a-zA-Z0-9_-]+)$/);
    if (singleFileMatch && (req.method === "GET" || req.method === "HEAD")) {
      const fileId = singleFileMatch[1];
      const files = await getStoredFiles();
      const item = files.find((f) => f.id === fileId);
      if (item) {
        // Security (H-05): Strip uploader PII (`ownerEmail`) from unauthenticated file metadata
        const { ownerEmail: _redactedOwner, ...publicItem } = item;
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          ...corsHeaders,
          ...SECURITY_HEADERS,
        });
        res.end(req.method === "HEAD" ? undefined : JSON.stringify(publicItem));
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json", ...SECURITY_HEADERS });
      res.end(JSON.stringify({ error: "File not found" }));
      return;
    }

    // 3. List all stored files: GET /api/storage/files (cryptographically verified auth + tenant scoping)
    if (pathname === "/api/storage/files" && req.method === "GET") {
      const isAdmin = hasValidAdminHeader(req);
      const claims = isAdmin ? null : verifyMasterSsoCookie(req);
      if (!isAdmin && !claims) {
        res.writeHead(401, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          ...corsHeaders,
          ...SECURITY_HEADERS,
        });
        res.end(JSON.stringify({ error: "Authentication required" }));
        return;
      }
      const files = await getStoredFiles();
      const visible =
        isAdmin || claims?.role === "admin"
          ? files
          : files.filter(
              (f) => f.ownerEmail && String(f.ownerEmail).toLowerCase() === claims.email,
            );
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...corsHeaders,
        ...SECURITY_HEADERS,
      });
      res.end(JSON.stringify(visible));
      return;
    }

    // 3a. Torrent-style parallel verified piece upload (unlimited single-file size + bitfield resume)
    //     POST /api/storage/upload/init
    if (pathname === "/api/storage/upload/init" && req.method === "POST") {
      if (!isSafeMutationOrigin(req)) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Cross-site origin blocked" }));
        return;
      }
      const isAdmin = hasValidAdminHeader(req);
      const claims = isAdmin ? null : verifyMasterSsoCookie(req);
      if (!isAdmin && !claims) {
        res.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Authentication required to upload persistent files" }));
        return;
      }
      const chunks = [];
      let totalBytes = 0;
      for await (const chunk of req) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        totalBytes += buf.byteLength;
        if (totalBytes > 64 * 1024) {
          res.writeHead(413, { "Content-Type": "application/json", ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Init payload too large" }));
          return;
        }
        chunks.push(buf);
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
        const filename = String(parsed.filename || "").trim().slice(0, 240);
        const totalSize = Number(parsed.size || 0);
        const fingerprint = parsed.fingerprint ? String(parsed.fingerprint).trim().slice(0, 260) : null;
        const resumeIfExists = parsed.resumeIfExists !== false;
        const rawMime = String(parsed.type || "application/octet-stream").trim().slice(0, 120);
        const safeMime = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(rawMime)
          ? rawMime
          : "application/octet-stream";
        if (!filename || !Number.isFinite(totalSize) || totalSize < 0) {
          res.writeHead(400, { "Content-Type": "application/json", ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "filename and valid size are required" }));
          return;
        }
        const ownerKey = claims ? claims.email.toLowerCase() : "admin@sparrowx.net";
        const tierInfo = await resolveCallerDropTier(req, isAdmin, claims);
        if (totalSize > tierInfo.maxFileBytes) {
          const maxLabel =
            tierInfo.tier === "starter"
              ? "100 MB (upgrade to Vault 10–60 for 10 GB to 60 GB max upload)"
              : tierInfo.tier === "drop_vault_60"
                ? "60 GB maximum allowed per file"
                : `${Math.round(tierInfo.maxFileBytes / (1024 * 1024 * 1024))} GB (upgrade +10 GB up to Vault 60 Max for 60 GB allowed)`;
          res.writeHead(413, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: `File exceeds single-file limit of ${maxLabel}.` }));
          return;
        }
        await mkdir(STORAGE_DIR, { recursive: true }).catch(() => {});

        // Torrent-style automatic resume: if the exact same file already has an unfinished session, pick up its verified bitfield
        if (resumeIfExists && totalSize > 0) {
          const existing = await findResumableUploadSession(ownerKey, filename, totalSize, fingerprint);
          if (existing) {
            existing.updatedAt = Date.now();
            if (fingerprint && !existing.fingerprint) existing.fingerprint = fingerprint;
            await persistChunkUploadMeta(existing);
            const smartStatus = getSmartBandwidthStatus(Math.max(0, existing.expectedSize - existing.receivedBytes));
            res.writeHead(200, {
              "Content-Type": "application/json",
              "Cache-Control": "no-store",
              ...corsHeaders,
              ...SECURITY_HEADERS,
            });
            res.end(JSON.stringify({
              success: true,
              resumed: true,
              uploadId: existing.uploadId,
              chunkSizeBytes: existing.pieceSizeBytes,
              pieceSizeBytes: existing.pieceSizeBytes,
              pieceCount: existing.pieceCount,
              receivedBytes: existing.receivedBytes,
              verifiedPiecesCount: existing.verifiedPieces.size,
              bitfield: encodePieceBitfield(existing.verifiedPieces, existing.pieceCount),
              tier: tierInfo.tier,
              unlimitedDownloads: tierInfo.unlimitedDownloads,
              smartStatus,
            }));
            return;
          }
        }

        const existingFiles = await getStoredFiles();
        const currentUsedBytes = existingFiles
          .filter((f) => String(f.ownerEmail || "").toLowerCase() === ownerKey)
          .reduce((sum, f) => sum + (Number(f.size) || 0), 0);
        let pendingBytes = 0;
        for (const sess of pendingChunkUploads.values()) {
          if (String(sess.ownerKey || "").toLowerCase() === ownerKey) {
            pendingBytes += Number(sess.expectedSize) || 0;
          }
        }
        if (currentUsedBytes + pendingBytes + totalSize > tierInfo.quotaBytes) {
          res.writeHead(507, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: `Storage quota exceeded for your ${tierInfo.label} plan.` }));
          return;
        }

        const pieceSizeBytes = chooseTorrentPieceSizeBytes(totalSize);
        const pieceCount = getTorrentPieceCount(totalSize, pieceSizeBytes);
        const uploadId = `upl_${randomBytes(12).toString("hex")}`;
        const tempPath = resolve(STORAGE_DIR, `.tmp_${uploadId}`);
        await writeFile(tempPath, Buffer.alloc(0));
        const newSession = {
          uploadId,
          ownerKey,
          filename,
          fingerprint,
          type: safeMime,
          expectedSize: totalSize,
          receivedBytes: 0,
          pieceSizeBytes,
          pieceCount,
          verifiedPieces: new Set(),
          tempPath,
          tier: tierInfo.tier,
          unlimitedDownloads: tierInfo.unlimitedDownloads,
          maxFileBytes: tierInfo.maxFileBytes,
          quotaRemainingBytes: Math.max(0, tierInfo.quotaBytes - currentUsedBytes),
          hash: null, // Computed from final disk file for restart-safe integrity
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        pendingChunkUploads.set(uploadId, newSession);
        await persistChunkUploadMeta(newSession);
        const smartStatus = getSmartBandwidthStatus(totalSize);
        res.writeHead(201, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          ...corsHeaders,
          ...SECURITY_HEADERS,
        });
        res.end(JSON.stringify({
          success: true,
          resumed: false,
          uploadId,
          chunkSizeBytes: pieceSizeBytes,
          pieceSizeBytes,
          pieceCount,
          receivedBytes: 0,
          verifiedPiecesCount: 0,
          bitfield: encodePieceBitfield(newSession.verifiedPieces, pieceCount),
          tier: tierInfo.tier,
          unlimitedDownloads: tierInfo.unlimitedDownloads,
          smartStatus,
        }));
        return;
      } catch {
        res.writeHead(400, { "Content-Type": "application/json", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Invalid init upload payload" }));
        return;
      }
    }

    //     GET /api/storage/upload/active (list unfinished uploads for this user straight from disk)
    if (pathname === "/api/storage/upload/active" && req.method === "GET") {
      const isAdmin = hasValidAdminHeader(req);
      const claims = isAdmin ? null : verifyMasterSsoCookie(req);
      if (!isAdmin && !claims) {
        res.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Authentication required" }));
        return;
      }
      const ownerKey = claims ? claims.email.toLowerCase() : "admin@sparrowx.net";
      const active = [];
      try {
        const entries = await readdir(STORAGE_DIR);
        for (const name of entries) {
          if (!name.startsWith(".upload_") || !name.endsWith(".json")) continue;
          const uploadId = name.slice(".upload_".length, -".json".length);
          if (!/^upl_[a-f0-9]+$/.test(uploadId)) continue;
          const session = await loadChunkUploadSession(uploadId);
          if (!session) continue;
          if (!isAdmin && claims?.role !== "admin" && session.ownerKey !== ownerKey) continue;
          if (session.verifiedPieces.size < session.pieceCount || session.receivedBytes < session.expectedSize) {
            active.push({
              uploadId: session.uploadId,
              filename: session.filename,
              fingerprint: session.fingerprint || null,
              expectedSize: session.expectedSize,
              receivedBytes: session.receivedBytes,
              chunkSizeBytes: session.pieceSizeBytes,
              pieceSizeBytes: session.pieceSizeBytes,
              pieceCount: session.pieceCount,
              verifiedPiecesCount: session.verifiedPieces.size,
              bitfield: encodePieceBitfield(session.verifiedPieces, session.pieceCount),
              updatedAt: session.updatedAt,
            });
          }
        }
        active.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      } catch {
        // Storage dir missing or empty
      }
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...corsHeaders,
        ...SECURITY_HEADERS,
      });
      res.end(JSON.stringify({ uploads: active }));
      return;
    }

    //     POST /api/storage/gc (admin-only manual trigger for permanent garbage cleanup)
    if (pathname === "/api/storage/gc" && req.method === "POST") {
      if (!isSafeMutationOrigin(req)) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Cross-site origin blocked" }));
        return;
      }
      const isAdmin = hasValidAdminHeader(req);
      const claims = isAdmin ? null : verifyMasterSsoCookie(req);
      if (!isAdmin && claims?.role !== "admin") {
        res.writeHead(claims ? 403 : 401, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          ...corsHeaders,
          ...SECURITY_HEADERS,
        });
        res.end(JSON.stringify({ error: claims ? "Admin access required" : "Authentication required" }));
        return;
      }
      const result = await sweepStorageGarbage();
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...corsHeaders,
        ...SECURITY_HEADERS,
      });
      res.end(JSON.stringify({ success: true, ...result }));
      return;
    }

    //     DELETE /api/storage/upload/:uploadId (cleanly cancel an unfinished upload session)
    const cancelUploadMatch = pathname.match(/^\/api\/storage\/upload\/(upl_[a-f0-9]+)$/);
    if (cancelUploadMatch && req.method === "DELETE") {
      if (!isSafeMutationOrigin(req)) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Cross-site origin blocked" }));
        return;
      }
      const isAdmin = hasValidAdminHeader(req);
      const claims = isAdmin ? null : verifyMasterSsoCookie(req);
      if (!isAdmin && !claims) {
        res.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Authentication required" }));
        return;
      }
      const uploadId = cancelUploadMatch[1];
      const session = await loadChunkUploadSession(uploadId);
      const ownerKey = claims ? claims.email.toLowerCase() : "admin@sparrowx.net";
      if (session && !isAdmin && claims?.role !== "admin" && session.ownerKey !== ownerKey) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Forbidden" }));
        return;
      }
      pendingChunkUploads.delete(uploadId);
      activeUploadSessionCounts.delete(uploadId);
      smartTransferState.activeUploads = activeUploadSessionCounts.size;
      await removeChunkUploadMeta(uploadId);
      if (session?.tempPath) {
        await unlink(session.tempPath).catch(() => {});
      }
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...corsHeaders,
        ...SECURITY_HEADERS,
      });
      res.end(JSON.stringify({ success: true, cancelledId: uploadId }));
      return;
    }

    //     GET /api/storage/upload/status/:uploadId (exact server bitfield for torrent-style resume & reconnect sync)
    const statusUploadMatch = pathname.match(/^\/api\/storage\/upload\/status\/(upl_[a-f0-9]+)$/);
    if (statusUploadMatch && req.method === "GET") {
      const isAdmin = hasValidAdminHeader(req);
      const claims = isAdmin ? null : verifyMasterSsoCookie(req);
      if (!isAdmin && !claims) {
        res.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Authentication required" }));
        return;
      }
      const uploadId = statusUploadMatch[1];
      const ownerKey = claims ? claims.email.toLowerCase() : "admin@sparrowx.net";
      const session = await loadChunkUploadSession(uploadId);
      if (!session) {
        const cachedDone = completedUploadCache.get(uploadId);
        if (cachedDone && (isAdmin || claims?.role === "admin" || cachedDone.ownerKey === ownerKey)) {
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            ...corsHeaders,
            ...SECURITY_HEADERS,
          });
          res.end(JSON.stringify({
            uploadId,
            completed: true,
            file: cachedDone.record,
          }));
          return;
        }
        res.writeHead(404, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Upload session expired or not found" }));
        return;
      }
      if (!isAdmin && claims?.role !== "admin" && session.ownerKey !== ownerKey) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Forbidden" }));
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...corsHeaders,
        ...SECURITY_HEADERS,
      });
      res.end(JSON.stringify({
        uploadId: session.uploadId,
        filename: session.filename,
        fingerprint: session.fingerprint || null,
        expectedSize: session.expectedSize,
        receivedBytes: session.receivedBytes,
        chunkSizeBytes: session.pieceSizeBytes,
        pieceSizeBytes: session.pieceSizeBytes,
        pieceCount: session.pieceCount,
        verifiedPiecesCount: session.verifiedPieces.size,
        bitfield: encodePieceBitfield(session.verifiedPieces, session.pieceCount),
        missingPieces: listMissingPieces(session.verifiedPieces, session.pieceCount, 200),
        smartStatus: getSmartBandwidthStatus(Math.max(0, session.expectedSize - session.receivedBytes)),
      }));
      return;
    }

    //     PUT /api/storage/upload/chunk/:uploadId (supports parallel out-of-order pieces + per-piece SHA-256 verification)
    const chunkUploadMatch = pathname.match(/^\/api\/storage\/upload\/chunk\/(upl_[a-f0-9]+)$/);
    if (chunkUploadMatch && req.method === "PUT") {
      if (!isSafeMutationOrigin(req)) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Cross-site origin blocked" }));
        return;
      }
      const isAdmin = hasValidAdminHeader(req);
      const claims = isAdmin ? null : verifyMasterSsoCookie(req);
      if (!isAdmin && !claims) {
        res.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Authentication required" }));
        return;
      }
      const uploadId = chunkUploadMatch[1];
      const session = await loadChunkUploadSession(uploadId);
      if (!session) {
        res.writeHead(404, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Upload session expired or not found" }));
        return;
      }
      const ownerKey = claims ? claims.email.toLowerCase() : "admin@sparrowx.net";
      if (!isAdmin && claims?.role !== "admin" && session.ownerKey !== ownerKey) {
        res.writeHead(403, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Forbidden" }));
        return;
      }

      const chunkUrlObj = new URL(reqUrl, "http://localhost");
      const rawIndexParam = chunkUrlObj.searchParams.get("index");
      const rawOffsetParam = chunkUrlObj.searchParams.get("offset");
      const pieceSizeBytes = session.pieceSizeBytes || SMART_CHUNK_SIZE_BYTES;
      const pieceCount = session.pieceCount || getTorrentPieceCount(session.expectedSize, pieceSizeBytes);

      let pieceIndex = -1;
      if (rawIndexParam !== null && /^\d+$/.test(rawIndexParam)) {
        pieceIndex = Number(rawIndexParam);
      } else if (rawOffsetParam !== null && /^\d+$/.test(rawOffsetParam)) {
        const parsedOffset = Number(rawOffsetParam);
        if (parsedOffset % pieceSizeBytes === 0) {
          pieceIndex = Math.floor(parsedOffset / pieceSizeBytes);
        }
      } else {
        // Legacy caller with neither index nor offset: pick next missing piece
        const firstMissing = listMissingPieces(session.verifiedPieces, pieceCount, 1)[0];
        pieceIndex = firstMissing !== undefined ? firstMissing : pieceCount - 1;
      }

      if (!Number.isInteger(pieceIndex) || pieceIndex < 0 || pieceIndex >= pieceCount) {
        req.resume();
        res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({
          error: `Invalid piece index ${pieceIndex} (expected 0..${Math.max(0, pieceCount - 1)})`,
          pieceCount,
          receivedBytes: session.receivedBytes,
        }));
        return;
      }

      const writeOffset = pieceIndex * pieceSizeBytes;
      const expectedPieceLen = getTorrentPieceExpectedLength(pieceIndex, session.expectedSize, pieceSizeBytes);
      if (expectedPieceLen < 0 || writeOffset + expectedPieceLen > session.quotaRemainingBytes) {
        req.resume();
        res.writeHead(413, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Piece exceeds file bounds or storage quota" }));
        return;
      }

      // Idempotent fast-path: piece already verified on disk (e.g. retry after 502 or duplicate swarm worker)
      if (session.verifiedPieces.has(pieceIndex)) {
        req.resume();
        const smartStatus = getSmartBandwidthStatus(Math.max(0, session.expectedSize - session.receivedBytes));
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "X-SparrowX-Bandwidth-Mode": smartStatus.mode,
          "X-SparrowX-Active-Transfers": String(smartStatus.activeTransfers),
          ...corsHeaders,
          ...SECURITY_HEADERS,
        });
        res.end(JSON.stringify({
          success: true,
          pieceIndex,
          verified: true,
          skippedDuplicate: true,
          verifiedPiecesCount: session.verifiedPieces.size,
          pieceCount,
          receivedBytes: session.receivedBytes,
          bitfield: encodePieceBitfield(session.verifiedPieces, pieceCount),
          smartStatus,
        }));
        return;
      }

      const expectedSha256Raw = String(req.headers["x-piece-sha256"] || "").trim().toLowerCase();
      if (expectedSha256Raw && !/^[a-f0-9]{64}$/.test(expectedSha256Raw)) {
        req.resume();
        res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Invalid X-Piece-Sha256 header format" }));
        return;
      }

      beginActiveUploadSession(uploadId);
      try {
        // Buffer this single verified piece in memory (2-8 MB max) with strict abort & size guards
        // so truncated/disconnected uploads NEVER corrupt disk state.
        const maxPieceBytes = Math.max(pieceSizeBytes, SMART_CHUNK_SIZE_BYTES) + 1024 * 1024;
        const pieceBuf = await new Promise((resolveBuf, rejectBuf) => {
          const parts = [];
          let received = 0;
          let settled = false;
          const finishErr = (err) => {
            if (settled) return;
            settled = true;
            rejectBuf(err);
          };
          req.on("data", (chunk) => {
            if (settled) return;
            const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
            received += buf.byteLength;
            if (received > maxPieceBytes || writeOffset + received > session.quotaRemainingBytes) {
              req.destroy(new Error("CHUNK_LIMIT_EXCEEDED"));
              finishErr(new Error("CHUNK_LIMIT_EXCEEDED"));
              return;
            }
            parts.push(buf);
          });
          req.on("aborted", () => finishErr(new Error("CLIENT_DISCONNECTED")));
          req.on("error", finishErr);
          req.on("close", () => {
            if (!settled && !req.complete) {
              finishErr(new Error("CLIENT_DISCONNECTED"));
            }
          });
          req.on("end", () => {
            if (settled) return;
            if (!req.complete) {
              finishErr(new Error("CLIENT_DISCONNECTED"));
              return;
            }
            settled = true;
            resolveBuf(parts.length === 1 ? parts[0] : Buffer.concat(parts, received));
          });
        });

        // Verify exact byte count matches expected piece bounds before writing to disk
        if (pieceBuf.byteLength !== expectedPieceLen) {
          res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({
            error: `Truncated or mismatched piece #${pieceIndex + 1} (${pieceBuf.byteLength} != ${expectedPieceLen} bytes) — retry piece`,
            code: "PIECE_SIZE_MISMATCH",
            pieceIndex,
            expectedLength: expectedPieceLen,
            actualLength: pieceBuf.byteLength,
          }));
          return;
        }

        // BitTorrent-style per-piece SHA-256 verification before touching disk
        if (expectedSha256Raw) {
          const actualSha256 = createHash("sha256").update(pieceBuf).digest("hex");
          const aBuf = Buffer.from(actualSha256, "hex");
          const bBuf = Buffer.from(expectedSha256Raw, "hex");
          if (aBuf.length !== bBuf.length || !cryptoTimingSafeEqual(aBuf, bBuf)) {
            res.writeHead(422, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
            res.end(JSON.stringify({
              error: `Piece #${pieceIndex + 1} checksum mismatch — auto-retrying piece`,
              code: "PIECE_CHECKSUM_MISMATCH",
              pieceIndex,
            }));
            return;
          }
        }

        // Ensure temp backing file exists, then atomically pwrite this disjoint piece range
        try {
          await stat(session.tempPath);
        } catch {
          await writeFile(session.tempPath, Buffer.alloc(0));
        }

        if (pieceBuf.byteLength > 0) {
          const fh = await open(session.tempPath, "r+");
          try {
            let written = 0;
            while (written < pieceBuf.byteLength) {
              const { bytesWritten } = await fh.write(
                pieceBuf,
                written,
                pieceBuf.byteLength - written,
                writeOffset + written,
              );
              if (bytesWritten <= 0) throw new Error("SHORT_DISK_WRITE");
              written += bytesWritten;
            }
          } finally {
            await fh.close();
          }
        }

        // Atomically update verified piece bitfield & persist metadata under per-session lock
        const snapshot = await withUploadSessionLock(uploadId, async () => {
          session.verifiedPieces.add(pieceIndex);
          session.receivedBytes = computeVerifiedPieceBytes(
            session.verifiedPieces,
            session.expectedSize,
            pieceSizeBytes,
          );
          session.updatedAt = Date.now();
          await persistChunkUploadMeta(session);
          return {
            verifiedPiecesCount: session.verifiedPieces.size,
            receivedBytes: session.receivedBytes,
            bitfield: encodePieceBitfield(session.verifiedPieces, pieceCount),
          };
        });

        const smartStatus = getSmartBandwidthStatus(Math.max(0, session.expectedSize - snapshot.receivedBytes));
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "X-SparrowX-Bandwidth-Mode": smartStatus.mode,
          "X-SparrowX-Active-Transfers": String(smartStatus.activeTransfers),
          ...corsHeaders,
          ...SECURITY_HEADERS,
        });
        res.end(JSON.stringify({
          success: true,
          pieceIndex,
          verified: true,
          verifiedPiecesCount: snapshot.verifiedPiecesCount,
          pieceCount,
          receivedBytes: snapshot.receivedBytes,
          bitfield: snapshot.bitfield,
          smartStatus,
        }));
        return;
      } catch (err) {
        if (err instanceof Error && err.message === "CLIENT_DISCONNECTED") {
          if (!res.writableEnded) {
            res.writeHead(408, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
            res.end(JSON.stringify({ error: "Client disconnected mid-piece — retry piece safely", code: "CLIENT_DISCONNECTED", pieceIndex }));
          }
          return;
        }
        if (err instanceof Error && err.message === "CHUNK_LIMIT_EXCEEDED") {
          pendingChunkUploads.delete(uploadId);
          await removeChunkUploadMeta(uploadId);
          await unlink(session.tempPath).catch(() => {});
          res.writeHead(413, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Chunk or storage quota limit exceeded" }));
          return;
        }
        console.error("[SparrowX Piece Upload]", err);
        if (err?.code === "ENOSPC") {
          void sweepStorageGarbage();
          res.writeHead(507, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Server disk is full (ENOSPC)" }));
          return;
        }
        if (!res.writableEnded) {
          res.writeHead(500, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Failed to write upload piece" }));
        }
        return;
      } finally {
        endActiveUploadSession(uploadId);
      }
    }

    //     POST /api/storage/upload/complete/:uploadId (verifies full piece bitfield + idempotent retry support)
    const completeUploadMatch = pathname.match(/^\/api\/storage\/upload\/complete\/(upl_[a-f0-9]+)$/);
    if (completeUploadMatch && req.method === "POST") {
      if (!isSafeMutationOrigin(req)) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Cross-site origin blocked" }));
        return;
      }
      const isAdmin = hasValidAdminHeader(req);
      const claims = isAdmin ? null : verifyMasterSsoCookie(req);
      if (!isAdmin && !claims) {
        res.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Authentication required" }));
        return;
      }
      const uploadId = completeUploadMatch[1];
      const ownerKey = claims ? claims.email.toLowerCase() : "admin@sparrowx.net";

      // Idempotent completion fast-path (e.g. client got a 502 on /complete response after rename already finished)
      const cachedDone = completedUploadCache.get(uploadId);
      if (cachedDone && (isAdmin || claims?.role === "admin" || cachedDone.ownerKey === ownerKey)) {
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          ...corsHeaders,
          ...SECURITY_HEADERS,
        });
        res.end(JSON.stringify({ success: true, file: cachedDone.record, alreadyCompleted: true }));
        return;
      }

      const session = await loadChunkUploadSession(uploadId);
      if (!session) {
        res.writeHead(404, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Upload session expired or not found" }));
        return;
      }
      if (!isAdmin && claims?.role !== "admin" && session.ownerKey !== ownerKey) {
        res.writeHead(403, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Forbidden" }));
        return;
      }

      // Wait for any in-flight session lock writes to finish, then verify 100% of pieces are present
      const pieceCount = session.pieceCount || getTorrentPieceCount(session.expectedSize, session.pieceSizeBytes || SMART_CHUNK_SIZE_BYTES);
      const missingPieces = await withUploadSessionLock(uploadId, async () =>
        listMissingPieces(session.verifiedPieces, pieceCount, 500),
      );
      if (missingPieces.length > 0) {
        res.writeHead(409, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({
          error: `Upload incomplete: ${missingPieces.length} piece(s) still missing`,
          code: "MISSING_PIECES",
          missingPieces,
          verifiedPiecesCount: session.verifiedPieces.size,
          pieceCount,
          receivedBytes: session.receivedBytes,
          bitfield: encodePieceBitfield(session.verifiedPieces, pieceCount),
        }));
        return;
      }

      const fileId = `spx_f_${randomBytes(12).toString("hex")}`;
      const safePath = resolveSafeStoragePath(fileId);
      if (!safePath) {
        pendingChunkUploads.delete(uploadId);
        await removeChunkUploadMeta(uploadId);
        await unlink(session.tempPath).catch(() => {});
        res.writeHead(500, { "Content-Type": "application/json", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Failed to finalize storage path" }));
        return;
      }
      try {
        const preInfo = await stat(session.tempPath);
        if (preInfo.size !== session.expectedSize) {
          res.writeHead(409, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({
            error: `Final size mismatch (${preInfo.size} != ${session.expectedSize} bytes); re-syncing missing pieces`,
            code: "SIZE_MISMATCH",
            receivedBytes: session.receivedBytes,
            bitfield: encodePieceBitfield(session.verifiedPieces, pieceCount),
          }));
          return;
        }
        await rename(session.tempPath, safePath);
        const info = await stat(safePath);
        const initialSha256 = session.hash ? session.hash.digest("hex") : null;
        const rawProto = String(req.headers["x-forwarded-proto"] || "https").split(",")[0].trim().toLowerCase();
        const proto = rawProto === "http" ? "http" : "https";
        const fileDomain = host.includes("file.") ? host : "file.sparrowx.net";
        const record = {
          id: fileId,
          ownerEmail: session.ownerKey,
          name: session.filename,
          size: info.size,
          type: session.type,
          sha256: initialSha256,
          createdAt: new Date().toISOString(),
          downloads: 0,
          unlimitedDownloads: true,
          maxDownloads: null,
          tier: session.tier,
          url: `${proto}://${fileDomain}/f/${fileId}`,
        };
        await withStorageLock(async () => {
          const files = await getStoredFiles();
          files.unshift(record);
          await saveStoredFiles(files);
        });
        pendingChunkUploads.delete(uploadId);
        activeUploadSessionCounts.delete(uploadId);
        smartTransferState.activeUploads = activeUploadSessionCounts.size;
        rememberCompletedUpload(uploadId, session.ownerKey, record);
        await removeChunkUploadMeta(uploadId);
        if (!initialSha256) {
          // Compute SHA-256 asynchronously so huge files finalize in milliseconds without hitting proxy timeouts
          void computeFileSha256(safePath)
            .then((digest) =>
              withStorageLock(async () => {
                const latestFiles = await getStoredFiles();
                const target = latestFiles.find((f) => f.id === fileId);
                if (target) {
                  target.sha256 = digest;
                  await saveStoredFiles(latestFiles);
                }
              }),
            )
            .catch((hashErr) => {
              console.error("[SparrowX Background SHA-256]", hashErr);
            });
        }
        res.writeHead(201, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          ...corsHeaders,
          ...SECURITY_HEADERS,
        });
        res.end(JSON.stringify({ success: true, file: record }));
        return;
      } catch (err) {
        console.error("[SparrowX Complete Upload]", err);
        res.writeHead(500, { "Content-Type": "application/json", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Failed to finalize uploaded file" }));
        return;
      }
    }

    // 3b. Upload file to persistent disk (legacy base64): POST /api/storage/upload (verified auth + CSRF + rate limit + CSPRNG fileId)
    if (pathname === "/api/storage/upload" && req.method === "POST") {
      if (!isSafeMutationOrigin(req)) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Cross-site origin blocked" }));
        return;
      }
      const clientIp = getEdgeClientIp(req);
      const uploadRate = checkEdgeRateLimit(`storage-upload:${clientIp}`, 10, 60_000);
      if (!uploadRate.allowed) {
        res.writeHead(429, {
          "Content-Type": "application/json",
          "Retry-After": String(uploadRate.retryAfterSec),
          ...SECURITY_HEADERS,
        });
        res.end(JSON.stringify({ error: `Rate limit exceeded. Retry in ${uploadRate.retryAfterSec}s.` }));
        return;
      }
      const isAdmin = hasValidAdminHeader(req);
      const claims = isAdmin ? null : verifyMasterSsoCookie(req);
      if (!isAdmin && !claims) {
        res.writeHead(401, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          ...corsHeaders,
          ...SECURITY_HEADERS,
        });
        res.end(JSON.stringify({ error: "Authentication required to upload persistent files" }));
        return;
      }
      const chunks = [];
      let totalBytes = 0;
      for await (const chunk of req) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        totalBytes += buf.byteLength;
        if (totalBytes > 100 * 1024 * 1024) {
          res.writeHead(413, { "Content-Type": "application/json", ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Payload exceeds 100MB limit" }));
          return;
        }
        chunks.push(buf);
      }
      const rawBody = Buffer.concat(chunks);

      try {
        const parsed = JSON.parse(rawBody.toString("utf-8"));
        if (parsed.filename && parsed.base64Data) {
          await mkdir(STORAGE_DIR, { recursive: true }).catch(() => {});
          const fileId = `spx_f_${randomBytes(12).toString("hex")}`;
          const safePath = resolveSafeStoragePath(fileId);
          const buffer = Buffer.from(String(parsed.base64Data), "base64");
          if (!safePath || buffer.byteLength > MAX_STORAGE_FILE_BYTES) {
            res.writeHead(413, { "Content-Type": "application/json", ...SECURITY_HEADERS });
            res.end(JSON.stringify({ error: "Payload exceeds 100MB limit" }));
            return;
          }
          // Enforce per-user persistent storage quota from active Drop tier (10 GB free -> up to 2 TB paid / 5 TB admin)
          const ownerKey = claims ? claims.email.toLowerCase() : "admin@sparrowx.net";
          const tierInfo = await resolveCallerDropTier(req, isAdmin, claims);
          const maxUserQuotaBytes = tierInfo.quotaBytes;
          const existingFiles = await getStoredFiles();
          const currentUsedBytes = existingFiles
            .filter((f) => String(f.ownerEmail || "").toLowerCase() === ownerKey)
            .reduce((sum, f) => sum + (Number(f.size) || 0), 0);
          if (currentUsedBytes + buffer.byteLength > maxUserQuotaBytes) {
            res.writeHead(507, { "Content-Type": "application/json", ...SECURITY_HEADERS });
            res.end(JSON.stringify({ error: `Persistent storage quota exceeded for your ${tierInfo.label} plan.` }));
            return;
          }
          const sha256 = createHash("sha256").update(buffer).digest("hex");
          await writeFile(safePath, buffer);

          const rawProto = String(req.headers["x-forwarded-proto"] || "https").split(",")[0].trim().toLowerCase();
          const proto = rawProto === "http" ? "http" : "https";
          const fileDomain = host.includes("file.") ? host : "file.sparrowx.net";
          const rawMime = String(parsed.type || "application/octet-stream").trim().slice(0, 120);
          const safeMime = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(rawMime)
            ? rawMime
            : "application/octet-stream";
          const record = {
            id: fileId,
            ownerEmail: ownerKey,
            name: String(parsed.filename).slice(0, 240),
            size: buffer.byteLength,
            type: safeMime,
            sha256,
            createdAt: new Date().toISOString(),
            downloads: 0,
            url: `${proto}://${fileDomain}/f/${fileId}`,
          };

          await withStorageLock(async () => {
            const files = await getStoredFiles();
            files.unshift(record);
            await saveStoredFiles(files);
          });

          res.writeHead(201, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            ...corsHeaders,
            ...SECURITY_HEADERS,
          });
          res.end(JSON.stringify({ success: true, file: record }));
          return;
        }
      } catch {
        // invalid upload format
      }

      res.writeHead(400, { "Content-Type": "application/json", ...SECURITY_HEADERS });
      res.end(JSON.stringify({ error: "Invalid upload request format" }));
      return;
    }

    // 4. Delete file from persistent disk: DELETE /api/storage/files/:id (verified auth + CSRF + ownership)
    if ((pathname.startsWith("/api/storage/files/") || pathname === "/api/storage/files") && req.method === "DELETE") {
      if (!isSafeMutationOrigin(req)) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Cross-site origin blocked" }));
        return;
      }
      const isAdmin = hasValidAdminHeader(req);
      const claims = isAdmin ? null : verifyMasterSsoCookie(req);
      if (!isAdmin && !claims) {
        res.writeHead(401, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          ...corsHeaders,
          ...SECURITY_HEADERS,
        });
        res.end(JSON.stringify({ error: "Authentication required" }));
        return;
      }
      const urlObj = new URL(reqUrl, "http://localhost");
      const rawFileId = pathname.replace(/^\/api\/storage\/files\/?/, "") || urlObj.searchParams.get("id");
      const fileId = rawFileId ? rawFileId.trim() : "";
      const safePath = fileId ? resolveSafeStoragePath(fileId) : null;
      if (fileId && safePath) {
        let forbidden = false;
        let existed = false;
        await withStorageLock(async () => {
          const files = await getStoredFiles();
          const target = files.find((f) => f.id === fileId);
          if (!target) return;
          existed = true;
          const isOwner =
            isAdmin ||
            claims?.role === "admin" ||
            (target.ownerEmail && String(target.ownerEmail).toLowerCase() === claims?.email);
          if (!isOwner) {
            forbidden = true;
            return;
          }
          const updated = files.filter((f) => f.id !== fileId);
          await saveStoredFiles(updated);
        });
        if (forbidden) {
          res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Forbidden: cannot delete another user's file" }));
          return;
        }
        if (existed) {
          await unlink(safePath).catch(() => {});
        }
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          ...corsHeaders,
          ...SECURITY_HEADERS,
        });
        res.end(JSON.stringify({ success: true, deletedId: fileId }));
        return;
      }
      if (fileId && !safePath) {
        res.writeHead(400, { "Content-Type": "application/json", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Invalid file identifier" }));
        return;
      }
    }

    // =========================================================================
    // BACKGROUND TARGET DELIVERY ROUTES (/api/storage/target-jobs)
    // =========================================================================
    // GET /api/storage/target-jobs
    if (pathname === "/api/storage/target-jobs" && req.method === "GET") {
      const isAdmin = hasValidAdminHeader(req);
      const claims = isAdmin ? null : verifyMasterSsoCookie(req);
      if (!isAdmin && !claims) {
        res.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Authentication required" }));
        return;
      }
      const jobs = await getTargetJobs();
      const visible =
        isAdmin || claims?.role === "admin"
          ? jobs
          : jobs.filter((j) => j.ownerEmail && String(j.ownerEmail).toLowerCase() === claims.email);
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...corsHeaders,
        ...SECURITY_HEADERS,
      });
      res.end(JSON.stringify({ jobs: visible.map(sanitizeTargetJob) }));
      return;
    }

    // POST /api/storage/target-jobs
    if (pathname === "/api/storage/target-jobs" && req.method === "POST") {
      if (!isSafeMutationOrigin(req)) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Cross-site origin blocked" }));
        return;
      }
      const isAdmin = hasValidAdminHeader(req);
      const claims = isAdmin ? null : verifyMasterSsoCookie(req);
      if (!isAdmin && !claims) {
        res.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Authentication required" }));
        return;
      }
      const tierInfo = await resolveCallerDropTier(req, isAdmin, claims);
      if (tierInfo.tier === "starter") {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Background Target Delivery is a Premium feature. Upgrade to Pro Vault (₹199) or Pro Max (₹499) to unlock." }));
        return;
      }
      const clientIp = getEdgeClientIp(req);
      const jobRate = checkEdgeRateLimit(`target-job:${clientIp}`, 20, 60_000);
      if (!jobRate.allowed) {
        res.writeHead(429, {
          "Content-Type": "application/json",
          "Retry-After": String(jobRate.retryAfterSec),
          ...SECURITY_HEADERS,
        });
        res.end(JSON.stringify({ error: `Rate limit exceeded. Retry in ${jobRate.retryAfterSec}s.` }));
        return;
      }
      const chunks = [];
      let totalBytes = 0;
      for await (const chunk of req) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        totalBytes += buf.byteLength;
        if (totalBytes > 64 * 1024) {
          res.writeHead(413, { "Content-Type": "application/json", ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Request body too large" }));
          return;
        }
        chunks.push(buf);
      }
      let parsed;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString("utf-8"));
      } catch {
        res.writeHead(400, { "Content-Type": "application/json", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Invalid JSON payload" }));
        return;
      }
      const fileId = String(parsed.fileId || "").trim();
      const sourceUrlRaw = String(parsed.sourceUrl || "").trim();
      const rawFilename = String(parsed.filename || "").trim().slice(0, 240);
      const targetUrl = String(parsed.targetUrl || parsed.targetHost || "").trim();
      const rawMode = String(parsed.mode || "http_put").trim();
      const allowedModes = new Set(["http_put", "http_post", "webhook_json", "ptero_pull", "sftp", "ftp"]);
      const mode = allowedModes.has(rawMode) ? rawMode : null;
      const isSftpOrFtp = mode === "sftp" || mode === "ftp";
      const label = String(parsed.label || "").trim().slice(0, 100);
      const authHeader = String(parsed.authHeader || "").trim().slice(0, 2048);
      const sftpUsername = String(parsed.username || parsed.sftpUsername || "").trim().slice(0, 200);
      const sftpPassword = String(parsed.password || parsed.sftpPassword || "").slice(0, 1024);
      const rawPort = parsed.port !== undefined && String(parsed.port).trim() !== "" ? Number(parsed.port) : (mode === "sftp" ? 22 : 21);
      const useTls = Boolean(parsed.useTls);
      const rawTargetDir = parsed.targetDirectory !== undefined ? parsed.targetDirectory : "/";

      if (!mode) {
        res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Delivery mode must be http_put, http_post, webhook_json, ptero_pull, sftp, or ftp." }));
        return;
      }
      if (/[\r\n]/.test(authHeader)) {
        res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Invalid Authorization header." }));
        return;
      }

      let normalizedTargetUrl = targetUrl;
      let targetDirectory = "/";
      let remoteHostInfo = null;
      if (isSftpOrFtp) {
        if (!sftpUsername || !sftpPassword) {
          res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: `${mode.toUpperCase()} username and password are required.` }));
          return;
        }
        const dirClean = sanitizeTargetDirectory(rawTargetDir);
        if (!dirClean) {
          res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Invalid target directory (must not contain '..' or backslashes)." }));
          return;
        }
        targetDirectory = dirClean;
        const hostCheck = await validateSafeRemoteHost(targetUrl, rawPort);
        if (!hostCheck.ok) {
          res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: hostCheck.error }));
          return;
        }
        remoteHostInfo = hostCheck;
        normalizedTargetUrl = `${mode}://${hostCheck.hostname}:${hostCheck.port}${targetDirectory}`;
      } else if (mode === "ptero_pull") {
        if (!authHeader) {
          res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Pterodactyl Client API key (ptlc_...) is required." }));
          return;
        }
        const dirClean = sanitizeTargetDirectory(rawTargetDir);
        if (!dirClean) {
          res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Invalid target directory (must not contain '..' or backslashes)." }));
          return;
        }
        targetDirectory = dirClean;
        const pteroNorm = normalizePterodactylPullTarget(targetUrl);
        if (!pteroNorm.ok) {
          res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: pteroNorm.error }));
          return;
        }
        normalizedTargetUrl = pteroNorm.url;
      }

      const ownerKey = claims ? claims.email.toLowerCase() : "admin@sparrowx.net";
      let resolvedFileId = "";
      let resolvedFilename = rawFilename || "download";
      let resolvedFileSize = 0;
      let validatedSourceUrl = "";

      if (!fileId && sourceUrlRaw) {
        const srcValidation = await validateSafeTargetUrl(sourceUrlRaw);
        if (!srcValidation.ok) {
          res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: `Invalid source link: ${srcValidation.error}` }));
          return;
        }
        validatedSourceUrl = srcValidation.url.toString();
        if (!rawFilename) {
          try {
            const pathBase = decodeURIComponent(srcValidation.url.pathname.split("/").pop() || "");
            if (pathBase && pathBase.length <= 200) resolvedFilename = pathBase;
          } catch {
            // keep default
          }
        }
      } else {
        if (!fileId || !SAFE_STORAGE_ID_RE.test(fileId)) {
          res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Valid fileId or external sourceUrl is required." }));
          return;
        }
        const files = await getStoredFiles();
        const fileRecord = files.find((f) => f.id === fileId);
        if (!fileRecord) {
          res.writeHead(404, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Source file not found." }));
          return;
        }
        const isOwner =
          isAdmin ||
          claims?.role === "admin" ||
          (fileRecord.ownerEmail && String(fileRecord.ownerEmail).toLowerCase() === ownerKey);
        if (!isOwner) {
          res.writeHead(403, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Forbidden: cannot deliver another user's file." }));
          return;
        }
        resolvedFileId = fileRecord.id;
        resolvedFilename = String(fileRecord.name || "file").slice(0, 240);
        resolvedFileSize = Number(fileRecord.size) || 0;
      }

      let finalTargetUrl = normalizedTargetUrl;
      if (!isSftpOrFtp) {
        const validation = await validateSafeTargetUrl(normalizedTargetUrl);
        if (!validation.ok) {
          res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: validation.error }));
          return;
        }
        // Folder URL support for PUT: if user pastes a remote WebDAV/folder URL ending in "/", append filename
        if (mode === "http_put" && validation.url.pathname.endsWith("/") && !validation.url.search) {
          validation.url.pathname = `${validation.url.pathname}${encodeURIComponent(resolvedFilename)}`;
        }
        finalTargetUrl = validation.url.toString();
      }

      const nowIso = new Date().toISOString();
      const newJob = {
        id: `spx_job_${randomBytes(8).toString("hex")}`,
        ownerEmail: ownerKey,
        fileId: resolvedFileId,
        sourceUrl: validatedSourceUrl || undefined,
        filename: resolvedFilename,
        fileSize: resolvedFileSize,
        mode,
        targetUrl: finalTargetUrl,
        ...(remoteHostInfo
          ? {
              targetHost: remoteHostInfo.hostname,
              targetPort: remoteHostInfo.port,
              sftpUsername,
              sftpPassword,
              useTls: mode === "ftp" ? useTls : undefined,
            }
          : {}),
        targetDirectory: mode === "ptero_pull" || isSftpOrFtp ? targetDirectory : undefined,
        label,
        authHeader: isSftpOrFtp ? "" : authHeader,
        status: "queued",
        bytesSent: 0,
        totalBytes: resolvedFileSize,
        percent: 0,
        speedBps: 0,
        etaSec: 0,
        attempts: 0,
        maxAttempts: TARGET_JOB_RETRY_DELAYS_MS.length,
        httpStatus: null,
        error: null,
        createdAt: nowIso,
        startedAt: null,
        completedAt: null,
        updatedAt: nowIso,
      };

      await withTargetJobsLock(async () => {
        const jobs = await getTargetJobs();
        jobs.unshift(newJob);
        await saveTargetJobs(trimTargetJobHistory(jobs));
      });
      void processTargetJobQueue();

      res.writeHead(201, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...corsHeaders,
        ...SECURITY_HEADERS,
      });
      res.end(JSON.stringify({ success: true, job: sanitizeTargetJob(newJob) }));
      return;
    }

    // POST /api/storage/target-jobs/:jobId/retry
    const retryTargetJobMatch = pathname.match(/^\/api\/storage\/target-jobs\/(spx_job_[a-f0-9]+)\/retry$/);
    if (retryTargetJobMatch && req.method === "POST") {
      if (!isSafeMutationOrigin(req)) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Cross-site origin blocked" }));
        return;
      }
      const isAdmin = hasValidAdminHeader(req);
      const claims = isAdmin ? null : verifyMasterSsoCookie(req);
      if (!isAdmin && !claims) {
        res.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Authentication required" }));
        return;
      }
      const tierInfo = await resolveCallerDropTier(req, isAdmin, claims);
      if (tierInfo.tier === "starter") {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Background Target Delivery is a Premium feature. Upgrade to Pro Vault (₹199) or Pro Max (₹499) to unlock." }));
        return;
      }
      const jobId = retryTargetJobMatch[1];
      const ownerKey = claims ? claims.email.toLowerCase() : "admin@sparrowx.net";
      let outcome = "not_found";
      let retriedJob = null;
      await withTargetJobsLock(async () => {
        const jobs = await getTargetJobs();
        const idx = jobs.findIndex((j) => j.id === jobId);
        if (idx === -1) return;
        const job = jobs[idx];
        const isOwner =
          isAdmin ||
          claims?.role === "admin" ||
          (job.ownerEmail && String(job.ownerEmail).toLowerCase() === ownerKey);
        if (!isOwner) {
          outcome = "forbidden";
          return;
        }
        if (job.status === "running" || job.status === "queued") {
          outcome = "already_active";
          retriedJob = job;
          return;
        }
        if (
          ((job.mode === "sftp" || job.mode === "ftp") && !job.sftpPassword) ||
          (job.mode === "ptero_pull" && !job.authHeader)
        ) {
          outcome = "missing_credentials";
          return;
        }
        job.status = "queued";
        job.attempts = 0;
        job.bytesSent = 0;
        job.percent = 0;
        job.speedBps = 0;
        job.etaSec = 0;
        job.httpStatus = null;
        job.error = null;
        job.completedAt = null;
        job.updatedAt = new Date().toISOString();
        jobs[idx] = job;
        retriedJob = job;
        outcome = "ok";
        await saveTargetJobs(jobs);
      });
      if (outcome === "not_found") {
        res.writeHead(404, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Target job not found." }));
        return;
      }
      if (outcome === "forbidden") {
        res.writeHead(403, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Forbidden" }));
        return;
      }
      if (outcome === "missing_credentials") {
        res.writeHead(400, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Credentials were wiped when this job was cancelled. Please start a new Target Delivery job." }));
        return;
      }
      if (outcome === "ok") {
        void processTargetJobQueue();
      }
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...corsHeaders,
        ...SECURITY_HEADERS,
      });
      res.end(JSON.stringify({ success: true, job: sanitizeTargetJob(retriedJob) }));
      return;
    }

    // DELETE /api/storage/target-jobs/:jobId
    const deleteTargetJobMatch = pathname.match(/^\/api\/storage\/target-jobs\/(spx_job_[a-f0-9]+)$/);
    if (deleteTargetJobMatch && req.method === "DELETE") {
      if (!isSafeMutationOrigin(req)) {
        res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Cross-site origin blocked" }));
        return;
      }
      const isAdmin = hasValidAdminHeader(req);
      const claims = isAdmin ? null : verifyMasterSsoCookie(req);
      if (!isAdmin && !claims) {
        res.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Authentication required" }));
        return;
      }
      const jobId = deleteTargetJobMatch[1];
      const ownerKey = claims ? claims.email.toLowerCase() : "admin@sparrowx.net";
      let outcome = "not_found";
      let wasRunning = false;
      await withTargetJobsLock(async () => {
        const jobs = await getTargetJobs();
        const idx = jobs.findIndex((j) => j.id === jobId);
        if (idx === -1) return;
        const job = jobs[idx];
        const isOwner =
          isAdmin ||
          claims?.role === "admin" ||
          (job.ownerEmail && String(job.ownerEmail).toLowerCase() === ownerKey);
        if (!isOwner) {
          outcome = "forbidden";
          return;
        }
        if (runningTargetJobs.has(jobId) || job.status === "running") {
          wasRunning = true;
          job.status = "cancelled";
          job.authHeader = "";
          job.sftpPassword = "";
          job.speedBps = 0;
          job.etaSec = 0;
          job.updatedAt = new Date().toISOString();
          jobs[idx] = job;
          await saveTargetJobs(jobs);
        } else {
          jobs.splice(idx, 1);
          await saveTargetJobs(jobs);
        }
        outcome = "ok";
      });
      if (outcome === "not_found") {
        res.writeHead(404, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Target job not found." }));
        return;
      }
      if (outcome === "forbidden") {
        res.writeHead(403, { "Content-Type": "application/json", ...corsHeaders, ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: "Forbidden" }));
        return;
      }
      if (wasRunning) {
        const handle = runningTargetJobs.get(jobId);
        handle?.abortController?.abort();
      }
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...corsHeaders,
        ...SECURITY_HEADERS,
      });
      res.end(JSON.stringify({ success: true, cancelled: wasRunning }));
      return;
    }

    const acceptsHtml = (req.headers.accept || "").includes("text/html");
    const isApiHost = host.startsWith("api.") || host.startsWith("api-") || host.startsWith("rest.");
    const isRestPath = pathname.startsWith("/rest/v1");
    const isDbHost =
      host.startsWith("db.") ||
      host.startsWith("studio.") ||
      host.startsWith("supabase.") ||
      host.startsWith("sparrowbase.");
    const isDropHost = host.startsWith("file.") || host.startsWith("drop.") || host.startsWith("share.");
    const isGameDashHost = host.startsWith("game.dash.") || host.startsWith("game-dash.");
    const isGameWebHost =
      !isGameDashHost &&
      !host.startsWith("game.panel.") &&
      (host.startsWith("game.") || host.startsWith("game-"));
    const isInfraHost =
      host.startsWith("infra.") ||
      host.startsWith("metal.") ||
      host.startsWith("vps.") ||
      host.startsWith("cloud.");
    const isDeployHost = host.startsWith("deploy.");
    const isAdminHost = host.startsWith("admin.");
    if (isAdminHost) {
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
    }

    // Return 410 Gone for permanently retired subdomains and paths (never match ingest.* or /api/ or /.well-known/)
    const RETIRED_HOSTS = new Set([
      "sec.sparrowx.net",
      "shield.sparrowx.net",
      "password.sparrowx.net",
      "passwd.sparrowx.net",
      "pass.sparrowx.net",
      "keys.sparrowx.net",
      "ai.sparrowx.net",
      "agents.sparrowx.net",
      "dpdp.sparrowx.net",
      "dpd.sparrowx.net",
    ]);
    const normRetiredPath = pathname.replace(/\/+$/, "").toLowerCase() || "/";
    const isRetiredPath =
      normRetiredPath === "/shield" ||
      normRetiredPath.startsWith("/shield/") ||
      normRetiredPath === "/shield-check" ||
      normRetiredPath.startsWith("/shield-check/") ||
      normRetiredPath === "/keys" ||
      normRetiredPath.startsWith("/keys/") ||
      normRetiredPath === "/docs/shield" ||
      normRetiredPath.startsWith("/docs/shield/") ||
      normRetiredPath === "/docs/keys" ||
      normRetiredPath.startsWith("/docs/keys/") ||
      normRetiredPath === "/ai" ||
      normRetiredPath.startsWith("/ai/") ||
      normRetiredPath === "/agents" ||
      normRetiredPath.startsWith("/agents/") ||
      normRetiredPath === "/dpdp" ||
      normRetiredPath.startsWith("/dpdp/");
    const isSkipRetiredCheck =
      pathname.startsWith("/api/") || pathname.startsWith("/.well-known/");
    if (
      (req.method === "GET" || req.method === "HEAD") &&
      !isSkipRetiredCheck &&
      (RETIRED_HOSTS.has(host) || isRetiredPath)
    ) {
      const goneBody = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>410 Gone — SparrowX</title></head><body style="background:#000;color:#e5e7eb;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center"><main><h1 style="font-size:1.5rem;margin:0 0 8px">410 Gone</h1><p style="color:#9ca3af;margin:0 0 16px">This SparrowX service has been permanently retired.</p><a href="https://sparrowx.net/" style="color:#fff">Return to sparrowx.net</a></main></body></html>`;
      res.writeHead(410, {
        "Content-Type": "text/html; charset=utf-8",
        "X-Robots-Tag": "noindex, nofollow",
        "Cache-Control": "public, max-age=86400",
        ...SECURITY_HEADERS,
      });
      res.end(req.method === "HEAD" ? undefined : goneBody);
      return;
    }

    // Single-hop HTTP 301 canonical redirects for true alias subdomains (do NOT redirect canonical roots like db/infra/file/deploy/api!)
    if (req.method === "GET" || req.method === "HEAD") {
      const qs = (reqUrl.includes("?") ? reqUrl.slice(reqUrl.indexOf("?")) : "").replace(/[\r\n]/g, "");
      const safeRelPath = `/${pathname.replace(/^\/+/, "").replace(/[\r\n]/g, "")}`;
      if (pathname === "/game" || pathname.startsWith("/game/")) {
    const html = <!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="refresh" content="3;url=https://game.sparrowx.net" />
  <title>Service Moved — SparrowX</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #09090b; color: #e4e4e7; font-family: system-ui, sans-serif; }
    .card { max-width: 440px; padding: 32px; border: 1px solid #27272a; border-radius: 12px; background: #111113; text-align: center; }
    h1 { margin: 0 0 10px; font-size: 1.35rem; color: #fff; }
    p { margin: 0 0 20px; color: #a1a1aa; line-height: 1.5; }
    a { display: inline-block; padding: 10px 20px; background: #fff; color: #09090b; text-decoration: none; border-radius: 8px; font-weight: 600; }
  </style>
</head>
<body>
  <div class="card">
    <h1>This portal has been disabled</h1>
    <p>SparrowX Game Hosting has moved to our new platform. Redirecting in <span id="t">3</span>s...</p>
    <a href="https://game.sparrowx.net">Go to game.sparrowx.net →</a>
  </div>
  <script>
    let s = 3;
    const el = document.getElementById("t");
    const timer = setInterval(() => {
      s--;
      if (s <= 0) { clearInterval(timer); window.location.replace("https://game.sparrowx.net"); }
      else { el.textContent = s; }
    }, 1000);
  </script>
</body>
</html>;

    res.writeHead(410, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      ...SECURITY_HEADERS,
    });
    res.end(req.method === "HEAD" ? undefined : html);
    return;
  }
      if (isGameDashHost) {
        res.writeHead(301, {
          Location: `https://${SPARROWX_DOMAIN}/game/dashboard${qs}`,
          "Cache-Control": "public, max-age=3600",
          ...SECURITY_HEADERS,
        });
        res.end();
        return;
      }
      if (isGameWebHost) {
        const gameSub =
          pathname === "/" || pathname === "/game" || pathname === "/game/"
            ? ""
            : pathname.startsWith("/game/")
              ? pathname.slice(5)
              : pathname;
        const safeGameSub = gameSub.replace(/[\r\n]/g, "");
        res.writeHead(301, {
          Location: `https://${SPARROWX_DOMAIN}/game${safeGameSub}${qs}`,
          "Cache-Control": "public, max-age=3600",
          ...SECURITY_HEADERS,
        });
        res.end();
        return;
      }
      if (host === `www.${SPARROWX_DOMAIN}`) {
        res.writeHead(301, {
          Location: `https://${SPARROWX_DOMAIN}${safeRelPath}${qs}`,
          "Cache-Control": "public, max-age=3600",
          ...SECURITY_HEADERS,
        });
        res.end();
        return;
      }
      // Collapse alias prefixes to their canonical host in a single 301 hop
      if (host.endsWith(`.${SPARROWX_DOMAIN}`) && !pathname.startsWith("/api/") && !pathname.startsWith("/rest/v1")) {
        const subPrefix = host.slice(0, -`.${SPARROWX_DOMAIN}`.length);
        const aliasHostMap = {
          metal: `infra.${SPARROWX_DOMAIN}`,
          vps: `infra.${SPARROWX_DOMAIN}`,
          cloud: `infra.${SPARROWX_DOMAIN}`,
          studio: `db.${SPARROWX_DOMAIN}`,
          supabase: `db.${SPARROWX_DOMAIN}`,
          sparrowbase: `db.${SPARROWX_DOMAIN}`,
          drop: `file.${SPARROWX_DOMAIN}`,
          share: `file.${SPARROWX_DOMAIN}`,
          rest: `api.${SPARROWX_DOMAIN}`,
        };
        if (aliasHostMap[subPrefix]) {
          res.writeHead(301, {
            Location: `https://${aliasHostMap[subPrefix]}${safeRelPath}${qs}`,
            "Cache-Control": "public, max-age=3600",
            ...SECURITY_HEADERS,
          });
          res.end();
          return;
        }
      }
    }

    // Subdomain-Aware Wrong-Path & Typoed-Subdomain Auto-Correction (HTML browser GET only)
    // Bypass auto-correction for WAF attack probes / traversal payloads so the live Edge WAF inspects & blocks them
    const looksLikeWafProbe = /(\.\.|%2e%2e|etc\/passwd|win\.ini|spx_waf_test|<script|%3cscript|union(?:\+|%20|\s)+select|\/\.env|wp-login|xmlrpc)/i.test(reqUrl);
    if (
      (req.method === "GET" || req.method === "HEAD") &&
      !looksLikeWafProbe &&
      !pathname.startsWith("/api/") &&
      !pathname.startsWith("/rest/v1") &&
      !pathname.startsWith("/_serverFn") &&
      !pathname.startsWith("/assets/") &&
      !pathname.startsWith("/logos/") &&
      !pathname.startsWith("/3d/") &&
      !pathname.startsWith("/xdp/") &&
      !pathname.startsWith("/.well-known/") &&
      !pathname.startsWith("/f/") &&
      !pathname.startsWith("/projects/") &&
      !/\.[a-z0-9]{1,8}$/i.test(pathname) &&
      (acceptsHtml || !req.headers["apikey"])
    ) {
      const qs = (reqUrl.includes("?") ? reqUrl.slice(reqUrl.indexOf("?")) : "").replace(/[\r\n]/g, "");
      const rawProto = String(req.headers["x-forwarded-proto"] || "https").split(",")[0].trim().toLowerCase();
      const proto = rawProto === "http" ? "http" : "https";
      const safeRelPath = `/${pathname.replace(/^\/+/, "").replace(/[\r\n]/g, "")}`;

      // 1. Typoed *.sparrowx.net subdomains -> canonical subdomain redirect
      if (host.endsWith(".sparrowx.net")) {
        const sub = host.slice(0, -".sparrowx.net".length);
        const canonicalSubMap = {
          www: "sparrowx.net",
          dbs: "db.sparrowx.net",
          database: "db.sparrowx.net",
          databases: "db.sparrowx.net",
          studio: "db.sparrowx.net",
          postgres: "db.sparrowx.net",
          infr: "infra.sparrowx.net",
          infar: "infra.sparrowx.net",
          cloud: "infra.sparrowx.net",
          vps: "infra.sparrowx.net",
          metal: "infra.sparrowx.net",
          games: "sparrowx.net/game",
          gmae: "sparrowx.net/game",
          play: "sparrowx.net/game",
          files: "file.sparrowx.net",
          fiel: "file.sparrowx.net",
          drop: "file.sparrowx.net",
          drops: "file.sparrowx.net",
          vault: "file.sparrowx.net",
          apis: "api.sparrowx.net",
          rest: "api.sparrowx.net",
          gateway: "api.sparrowx.net",
          paas: "deploy.sparrowx.net",
          adm: "admin.sparrowx.net",
        };
        if (sub === "docs" || sub === "doc") {
          const cleanP = pathname.replace(/\/+$/, "") || "/";
          const docDest = cleanP === "/" ? "/docs" : cleanP.startsWith("/docs") ? cleanP : `/docs${cleanP}`;
          res.writeHead(301, { Location: `${proto}://sparrowx.net${docDest}${qs}`, ...SECURITY_HEADERS });
          res.end();
          return;
        }
        if (canonicalSubMap[sub]) {
          const destTarget = canonicalSubMap[sub];
          const targetUrl =
            destTarget === "sparrowx.net/game"
              ? `${proto}://sparrowx.net/game${safeRelPath === "/" ? "" : safeRelPath}${qs}`
              : `${proto}://${destTarget}${safeRelPath}${qs}`;
          res.writeHead(301, { Location: targetUrl, ...SECURITY_HEADERS });
          res.end();
          return;
        }
      }

      // 2. Wrong / typoed path auto-correction respecting active subdomain
      const validPaths = new Set([
        "/", "/db", "/infra", "/infra/dashboard", "/infra/configure", "/game", "/game/dashboard", "/game/panel-launch",
        "/drop", "/gateway", "/docs", "/docs/errors",
        "/docs/db", "/docs/infra", "/docs/game", "/docs/drop", "/docs/api",
        "/errors", "/story", "/terms", "/refund", "/privacy", "/contact", "/guides", "/security", "/netsec", "/deploy", "/deploy/new", "/deployments", "/domains", "/usage", "/login", "/f", "/billing", "/free-hosting",
      ]);
      const normPath = pathname.replace(/\/{2,}/g, "/").replace(/\/+$/, "").toLowerCase() || "/";
      if (!validPaths.has(normPath) && !normPath.startsWith("/guides/") && normPath.length <= 128) {
        const lev = (a, b) => {
          const m = a.length, n = b.length;
          const dp = Array.from({ length: n + 1 }, (_, i) => i);
          for (let i = 1; i <= m; i++) {
            let prev = dp[0]; dp[0] = i;
            for (let j = 1; j <= n; j++) {
              const t = dp[j];
              dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
              prev = t;
            }
          }
          return dp[n];
        };
        const activeDocs = isDbHost ? "/docs/db" : isInfraHost ? "/docs/infra"
          : (isGameWebHost || isGameDashHost) ? "/docs/game" : isDropHost ? "/docs/drop"
          : isApiHost ? "/docs/api" : "/docs";
        const activeDash = isInfraHost ? "/infra/dashboard" : (isGameWebHost || isGameDashHost) ? "/game/dashboard"
          : isDeployHost ? "/deploy"
          : isDbHost ? "/db" : isDropHost ? "/drop"
          : isApiHost ? "/gateway" : "/";
        const activeHome = isGameDashHost ? "/game/dashboard" : isGameWebHost ? "/game" : isInfraHost ? "/infra"
          : isDeployHost ? "/deploy"
          : isDbHost ? "/db" : isDropHost ? "/drop"
          : isApiHost ? "/gateway" : "/";

        const segs = normPath.split("/").filter(Boolean);
        const first = segs[0] || "";
        const last = segs[segs.length - 1] || "";
        const isDashLike = last.includes("dash") || last.includes("panel") || last.includes("console") || lev(last, "dashboard") <= 3;
        const isDocLike = first === "doc" || first === "docs" || first === "documentation" || first === "guide" || first === "help" || lev(first, "docs") <= 1;

        let fixedPath = null;
        if (isDocLike) {
          const docAliases = { db: "db", dbs: "db", database: "db", infra: "infra", vps: "infra", cloud: "infra", game: "game", games: "game", drop: "drop", file: "drop", vault: "drop", api: "api", gateway: "api", error: "errors", errors: "errors" };
          if (!segs[1]) {
            fixedPath = activeDocs;
          } else if (docAliases[segs[1]]) {
            fixedPath = `/docs/${docAliases[segs[1]]}`;
          } else {
            const docCands = Object.keys(docAliases);
            let best = null, bestD = 3;
            for (const c of docCands) { const d = lev(segs[1], c); if (d < bestD) { bestD = d; best = c; } }
            fixedPath = best ? `/docs/${docAliases[best]}` : activeDocs;
          }
        } else if (activeHome !== "/" && isDashLike) {
          fixedPath = activeDash;
        } else if (activeHome !== "/" && (last.includes("err") || lev(last, "errors") <= 2)) {
          fixedPath = "/docs/errors";
        } else if (segs.length >= 2) {
          const roots = ["infra", "game", "db", "drop", "gateway", "deploy"];
          let bestRoot = null, bestD = 3;
          for (const r of roots) { const d = lev(first, r); if (d < bestD) { bestD = d; bestRoot = r; } }
          if (bestRoot === "infra" && isDashLike) fixedPath = "/infra/dashboard";
          else if (bestRoot === "game" && isDashLike) fixedPath = "/game/dashboard";
          else if (bestRoot === "game" && (last.includes("ptero") || last.includes("panel") || last.includes("launch"))) fixedPath = "/game/panel-launch";
          else if (bestRoot) fixedPath = `/${bestRoot}`;
        }

        if (!fixedPath) {
          const pathMap = {
            "/db": "/db", "/database": "/db", "/studio": "/db", "/postgres": "/db",
            "/infra": "/infra", "/cloud": "/infra", "/vps": "/infra", "/infra-dashboard": "/infra/dashboard", "/hpanel": "/infra/dashboard",
            "/security": "/security",
            "/deploy": "/deploy", "/paas": "/deploy",
            "/terms": "/terms", "/term": "/terms", "/tos": "/terms", "/refund": "/refund", "/refunds": "/refund",
            "/game": "/game", "/games": "/game", "/game-dashboard": "/game/dashboard", "/ptero": "/game/panel-launch",
            "/drop": "/drop", "/file": "/drop", "/files": "/drop", "/vault": "/drop",
            "/gateway": "/gateway", "/api": "/gateway",
            "/errors": "/docs/errors", "/error": "/docs/errors", "/story": "/story", "/about": "/story",
          };
          if (pathMap[normPath]) {
            fixedPath = pathMap[normPath];
          } else {
            let best = null, bestD = normPath.length >= 6 ? 3 : 2;
            for (const cand of Object.keys(pathMap)) {
              const d = lev(normPath, cand);
              if (d < bestD) { bestD = d; best = cand; }
            }
            // Only auto-correct genuine close typos; unknown routes return a proper HTTP 404
            fixedPath = best ? pathMap[best] : null;
          }
        }

        if (fixedPath && fixedPath !== pathname) {
          res.writeHead(302, { Location: `${fixedPath}${qs}`, ...SECURITY_HEADERS });
          res.end();
          return;
        }
      }
    }

    // Unified SSR / TanStack Start renderer
    const handleViaAppEngine = async () => {
      const rawProtoHdr = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim().toLowerCase();
      const protocol = rawProtoHdr === "https" ? "https" : "http";
      const fullUrl = `${protocol}://${rawHost}${reqUrl}`;

      const chunks = [];
      let totalBytes = 0;
      for await (const chunk of req) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        totalBytes += buf.byteLength;
        if (totalBytes > MAX_BODY_BYTES) {
          res.writeHead(413, { "Content-Type": "application/json", ...SECURITY_HEADERS });
          res.end(JSON.stringify({ error: "Payload Too Large" }));
          return;
        }
        chunks.push(buf);
      }
      const bodyBuffer = Buffer.concat(chunks);

      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) {
          for (const v of value) headers.append(key, v);
        } else if (typeof value === "string") {
          headers.set(key, value);
        }
      }

      const abortCtrl = new AbortController();
      const onClientDisconnect = () => {
        if (!res.writableFinished && !abortCtrl.signal.aborted) {
          abortCtrl.abort();
        }
      };
      res.on("close", onClientDisconnect);

      const webRequest = new Request(fullUrl, {
        method: req.method || "GET",
        headers,
        signal: abortCtrl.signal,
        body:
          req.method !== "GET" && req.method !== "HEAD" && bodyBuffer.byteLength > 0
            ? bodyBuffer
            : undefined,
      });

      const ctx = {
        waitUntil: (promise) => {
          Promise.resolve(promise).catch((err) => console.error("[waitUntil error]", err));
        },
      };

      let webResponse;
      try {
        webResponse = await handler.fetch(webRequest, process.env, ctx);
      } catch (err) {
        res.off("close", onClientDisconnect);
        throw err;
      }

      const resHeaders = { ...SECURITY_HEADERS };
      webResponse.headers.forEach((val, key) => {
        const lower = key.toLowerCase();
        if (lower === "set-cookie") return;
        // Deduplicate canonical security headers already managed by SECURITY_HEADERS
        if (
          lower === "x-frame-options" ||
          lower === "x-content-type-options" ||
          lower === "x-xss-protection" ||
          lower === "referrer-policy" ||
          lower === "permissions-policy" ||
          lower === "cross-origin-opener-policy" ||
          lower === "cross-origin-resource-policy" ||
          lower === "strict-transport-security" ||
          lower === "content-security-policy"
        ) {
          return;
        }
        resHeaders[key] = val;
      });
      const respContentType = String(
        resHeaders["content-type"] || resHeaders["Content-Type"] || "",
      ).toLowerCase();
      const respCacheControl = String(
        resHeaders["cache-control"] || resHeaders["Cache-Control"] || "",
      ).toLowerCase();
      const isEventStream = respContentType.includes("text/event-stream");
      const isDynamicRoute =
        respContentType.includes("text/html") ||
        pathname.startsWith("/api/") ||
        pathname.startsWith("/_serverFn");
      if (isDynamicRoute && !respCacheControl.includes("public")) {
        delete resHeaders["cache-control"];
        resHeaders["Cache-Control"] = isEventStream
          ? "no-store, no-cache, no-transform, private"
          : "no-store, no-cache, must-revalidate, private";
        resHeaders["Pragma"] = "no-cache";
        resHeaders["Expires"] = "0";
        const existingVary = String(resHeaders["vary"] || resHeaders["Vary"] || "");
        const varySet = new Set(
          existingVary
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean),
        );
        varySet.add("Accept-Encoding");
        varySet.add("Cookie");
        varySet.add("Host");
        delete resHeaders["vary"];
        resHeaders["Vary"] = Array.from(varySet).join(", ");
      }
      if (typeof webResponse.headers.getSetCookie === "function") {
        const setCookies = webResponse.headers.getSetCookie();
        if (setCookies.length > 0) {
          resHeaders["set-cookie"] = setCookies;
        }
      } else {
        const singleCookie = webResponse.headers.get("set-cookie");
        if (singleCookie) resHeaders["set-cookie"] = singleCookie;
      }

      if (isEventStream && webResponse.body) {
        resHeaders["Connection"] = "keep-alive";
        resHeaders["X-Accel-Buffering"] = "no";
        res.writeHead(webResponse.status, resHeaders);
        if (typeof res.flushHeaders === "function") res.flushHeaders();
        const reader = webResponse.body.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done || res.writableEnded || res.destroyed) break;
            if (value && value.byteLength > 0) {
              res.write(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
            }
          }
        } catch {
          // Client closed EventSource stream or aborted
        } finally {
          try {
            await reader.cancel();
          } catch {
            // Ignore cancel error
          }
          reader.releaseLock();
          res.off("close", onClientDisconnect);
          if (!res.writableEnded) res.end();
        }
        return;
      }

      res.writeHead(webResponse.status, resHeaders);
      const arrayBuf = await webResponse.arrayBuffer();
      res.off("close", onClientDisconnect);
      res.end(Buffer.from(arrayBuf));
    };

    // =========================================================================
    // 1.5. SOVEREIGN LOCAL DB SYNC ENDPOINT (Admin Key Required)
    // =========================================================================
    if (pathname === "/api/shift-cloud-to-local" && req.method === "POST") {
      if (!hasValidAdminHeader(req)) {
        res.writeHead(401, { "Content-Type": "application/json", ...SECURITY_HEADERS });
        res.end(JSON.stringify({ success: false, error: "Admin API key required" }));
        return;
      }
      try {
        const totalRows = await migrateCloudSupabaseToLocal();
        res.writeHead(200, { "Content-Type": "application/json", ...SECURITY_HEADERS });
        res.end(
          JSON.stringify({
            success: true,
            syncedTables: 13,
            totalRows: Number(totalRows) || 0,
            timestamp: new Date().toISOString(),
          }),
        );
      } catch {
        res.writeHead(500, { "Content-Type": "application/json", ...SECURITY_HEADERS });
        res.end(
          JSON.stringify({
            success: false,
            error: "Database synchronization failed",
          }),
        );
      }
      return;
    }

    // =========================================================================
    // 2. PostgREST Proxy vs. Web UI Ingress for api.sparrowx.net
    // =========================================================================
    const isInternalAppApi =
      pathname.startsWith("/api/") || pathname.startsWith("/_serverFn");
    const hasExplicitApiAuthHeader = Boolean(
      req.headers["apikey"] || req.headers["authorization"],
    );
    const isApiWebPortalRoute =
      pathname === "/" ||
      pathname === "/gateway" ||
      pathname === "/docs" ||
      pathname.startsWith("/docs/") ||
      pathname === "/errors" ||
      pathname === "/story" ||
      pathname === "/db" ||
      pathname === "/drop" ||
      pathname === "/infra" ||
      pathname.startsWith("/infra/") ||
      pathname === "/deploy" ||
      pathname === "/ai" ||
      pathname === "/agents" ||
      pathname === "/dpdp" ||
      pathname === "/security" ||
      pathname === "/terms" ||
      pathname === "/refund" ||
      pathname === "/game" ||
      pathname.startsWith("/game/") ||
      pathname.startsWith("/f/");
    const isBrowserNavigationToApiHtmlRoute =
      isApiHost &&
      isApiWebPortalRoute &&
      (acceptsHtml || !hasExplicitApiAuthHeader);

    // If it's a programmatic query to PostgREST (/rest/v1 or api domain table queries)
    if (
      !isHealthRoute &&
      !isInternalAppApi &&
      !isBrowserNavigationToApiHtmlRoute &&
      (isApiHost || isRestPath)
    ) {
      const apiKey = String(
        req.headers["apikey"] ||
          String(req.headers["authorization"] || "").replace(/^Bearer\s+/i, "")
      ).trim();

      // Security (C-02/C-15): NEVER accept public VITE_SUPABASE_ANON_KEY as a server auth secret,
      // and NEVER allow direct PostgREST passthrough for unauthenticated HEAD or non-admin cookies.
      const configuredServiceKey = (
        process.env.SPARROWX_ADMIN_API_KEY ||
        process.env.SPARROWX_SERVICE_KEY ||
        ""
      ).trim();
      const ssoClaims = verifyMasterSsoCookie(req);
      const isAuthorizedGateway =
        hasValidAdminHeader(req) ||
        Boolean(ssoClaims && ssoClaims.role === "admin") ||
        (configuredServiceKey && safeEqualStrings(apiKey, configuredServiceKey)) ||
        verifyHs256Jwt(apiKey);

      if (!isAuthorizedGateway) {
        res.writeHead(401, { "Content-Type": "application/json", ...SECURITY_HEADERS });
        res.end(
          JSON.stringify({
            error: "Unauthorized: valid admin API key or authenticated admin session required.",
          })
        );
        return;
      }

      let targetPath = reqUrl;
      if (isRestPath) {
        targetPath = reqUrl.replace(/^\/rest\/v1/, "") || "/";
      }
      forwardToPostgrest(req, res, targetPath, handleViaAppEngine);
      return;
    }

    // Default: Render via SSR
    await handleViaAppEngine();
  } catch (err) {
    console.error("[SparrowX Node Server] Unhandled request error:", err);
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "application/json", ...SECURITY_HEADERS });
      res.end(JSON.stringify({ error: "Internal Server Error" }));
    }
  }
});

// Prevent random 502 Bad Gateway drops caused by Nginx 65s keepalive colliding with Node's 5s default
server.keepAliveTimeout = 75_000;
server.headersTimeout = 80_000;
server.requestTimeout = 0;

server.listen(PORT, HOST, () => {
  console.log(
    `[SparrowX Sovereign Server] Listening on http://${HOST}:${PORT} (Self-Hosted OVH Mode)`,
  );
  // Resume any interrupted background target delivery jobs from disk
  void recoverTargetJobsOnStartup();
  // Purge any abandoned/failed temp uploads and orphan garbage blobs on boot
  void sweepStorageGarbage();
  // Security (C-01): Legacy static seed import is disabled by default so static hashes are never re-inserted on boot.
  if (process.env.SPARROWX_ENABLE_LEGACY_SEED_MIGRATION === "true") {
    migrateCloudSupabaseToLocal().catch(() => {});
  }
});
