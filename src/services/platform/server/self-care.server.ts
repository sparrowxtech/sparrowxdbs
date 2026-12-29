import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface SelfCareReadResult<T> {
  data: T;
  healed: boolean;
  source: "primary" | "backup" | "fallback";
  quarantinedPath?: string | undefined;
}

export interface SelfCareSnapshot {
  ok: true;
  checkedAt: string;
  uptimeSec: number;
  memory: {
    rssMb: number;
    heapUsedMb: number;
    heapTotalMb: number;
  };
  guardsInstalled: boolean;
  caughtRejections: number;
  caughtExceptions: number;
  dataDir: {
    exists: boolean;
    jsonFilesChecked: number;
    corruptFilesFound: number;
    healedFiles: number;
  };
}

let guardsInstalled = false;
let caughtRejections = 0;
let caughtExceptions = 0;
let healedFilesCount = 0;

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "unknown error");
  return raw
    .replace(/(bearer|token|secret|password|apikey|api_key)\s*[:=]\s*\S+/gi, "$1=[REDACTED]")
    .slice(0, 320);
}

function tryChmod(target: string, mode: number): void {
  try {
    fs.chmodSync(target, mode);
  } catch {
    // Best-effort on Windows / restricted filesystems
  }
}

export function atomicWriteSecureFile(
  filePath: string,
  content: string,
  opts?: { createBackup?: boolean | undefined },
): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  tryChmod(dir, 0o700);

  if (opts?.createBackup && fs.existsSync(filePath)) {
    try {
      const existing = fs.readFileSync(filePath, "utf8");
      if (existing.trim().length > 0) {
        const bakPath = `${filePath}.bak`;
        const bakTmp = `${bakPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
        fs.writeFileSync(bakTmp, existing, { encoding: "utf8", mode: 0o600 });
        fs.renameSync(bakTmp, bakPath);
        tryChmod(bakPath, 0o600);
      }
    } catch {
      // Never block primary atomic write if backup refresh fails
    }
  }

  const tmpPath = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  try {
    fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
    tryChmod(filePath, 0o600);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }
}

export function readOrHealJsonFile<T>(
  filePath: string,
  fallback: () => T,
): SelfCareReadResult<T> {
  if (!fs.existsSync(filePath)) {
    return { data: fallback(), healed: false, source: "fallback" };
  }

  try {
    const raw = fs.readFileSync(filePath, "utf8");
    if (raw.trim().length === 0) {
      throw new SyntaxError("Empty JSON file");
    }
    const parsed = JSON.parse(raw) as T;
    return { data: parsed, healed: false, source: "primary" };
  } catch {
    const quarantinedPath = `${filePath}.corrupt.${Date.now()}`;
    try {
      fs.renameSync(filePath, quarantinedPath);
      tryChmod(quarantinedPath, 0o600);
    } catch {
      // Continue attempting backup/fallback restoration
    }

    const bakPath = `${filePath}.bak`;
    if (fs.existsSync(bakPath)) {
      try {
        const bakRaw = fs.readFileSync(bakPath, "utf8");
        if (bakRaw.trim().length > 0) {
          const parsedBak = JSON.parse(bakRaw) as T;
          atomicWriteSecureFile(filePath, bakRaw);
          healedFilesCount += 1;
          return {
            data: parsedBak,
            healed: true,
            source: "backup",
            quarantinedPath,
          };
        }
      } catch {
        // Fall through to safe fallback
      }
    }

    const defaultVal = fallback();
    try {
      atomicWriteSecureFile(filePath, JSON.stringify(defaultVal, null, 2));
    } catch {
      // Return fallback in-memory even if disk write fails
    }
    healedFilesCount += 1;
    return {
      data: defaultVal,
      healed: true,
      source: "fallback",
      quarantinedPath,
    };
  }
}

export function installProcessSelfCareGuards(): void {
  if (guardsInstalled) return;
  if (process.env.VITEST || process.env.NODE_ENV === "test") return;
  guardsInstalled = true;

  process.on("unhandledRejection", (reason) => {
    caughtRejections += 1;
    console.error(`[self-care] unhandledRejection #${caughtRejections}: ${sanitizeErrorMessage(reason)}`);
  });

  process.on("uncaughtExceptionMonitor", (err) => {
    caughtExceptions += 1;
    console.error(`[self-care] uncaughtException #${caughtExceptions}: ${sanitizeErrorMessage(err)}`);
  });
}

export function getSelfCareStatus(): SelfCareSnapshot {
  const mem = process.memoryUsage();
  const dataDir = path.join(process.cwd(), "data");
  let exists = false;
  let jsonFilesChecked = 0;
  let corruptFilesFound = 0;

  try {
    if (fs.existsSync(dataDir) && fs.statSync(dataDir).isDirectory()) {
      exists = true;
      for (const entry of fs.readdirSync(dataDir)) {
        if (!entry.endsWith(".json")) continue;
        const full = path.join(dataDir, entry);
        let stat: fs.Stats;
        try {
          stat = fs.statSync(full);
        } catch {
          continue;
        }
        if (!stat.isFile()) continue;
        jsonFilesChecked += 1;
        try {
          const raw = fs.readFileSync(full, "utf8");
          if (raw.trim().length === 0) throw new Error("empty");
          JSON.parse(raw);
        } catch {
          corruptFilesFound += 1;
        }
      }
    }
  } catch {
    // Keep health snapshot non-throwing
  }

  const toMb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 10) / 10;

  return {
    ok: true,
    checkedAt: new Date().toISOString(),
    uptimeSec: Math.floor(process.uptime()),
    memory: {
      rssMb: toMb(mem.rss),
      heapUsedMb: toMb(mem.heapUsed),
      heapTotalMb: toMb(mem.heapTotal),
    },
    guardsInstalled,
    caughtRejections,
    caughtExceptions,
    dataDir: {
      exists,
      jsonFilesChecked,
      corruptFilesFound,
      healedFiles: healedFilesCount,
    },
  };
}
