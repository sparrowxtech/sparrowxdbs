/**
 * SparrowX AI Runtime — Real Docker Container & Nginx Auto-SSL Worker
 *
 * Processes `sparrowx-ai-runtime` BullMQ jobs on the shared VPS host:
 * - Zero shell injection: strictly uses `execFile` with argument arrays
 * - Pulls real official AI images (Langflow, Flowise, Open WebUI, n8n) or builds GitHub repos via Smart Detect
 * - Injects decrypted AES-256-GCM env secrets via ephemeral mode-0600 temp file (deleted in `finally`)
 * - Configures Nginx L7 WAF + Let's Encrypt Auto-SSL via `proxy-manager.ts`
 * - Tails real `docker logs` and collects real `docker stats` metrics (zero fake data)
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { getTemplateById, type AiInstanceRecord, type InstanceLogLine } from "../src/lib/ai/contracts";
import {
  getAiInstanceById,
  getDecryptedEnvForInstance,
  listAllAiInstanceRecords,
  updateAiInstanceFromWorker,
} from "../src/lib/server/ai-hosting.server";
import type { AiRuntimeJobPayload } from "../src/lib/server/ai-queue.server";
import { detectSmartAppPlan, synthesizeSmartDockerfile } from "./deploy-smart-detect";
import { removeProjectProxyRoute, upsertProjectProxyRoute } from "./proxy-manager";

const execFileAsync = promisify(execFile);
const APPS_NETWORK = process.env.SPARROWX_APPS_NETWORK || "sparrowx_apps";

function sanitizeContainerName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_.-]/g, "");
}

function appendWorkerLog(
  inst: AiInstanceRecord,
  level: InstanceLogLine["level"],
  source: InstanceLogLine["source"],
  message: string,
): void {
  inst.logs.push({
    id: `log-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
    ts: new Date().toISOString(),
    level,
    source,
    message: message.slice(0, 600),
  });
  if (inst.logs.length > 120) {
    inst.logs.splice(0, inst.logs.length - 120);
  }
}

function parseDockerMemToMb(memUsage: string): number {
  const usedPart = (memUsage.split("/")[0] || "").trim();
  const match = usedPart.match(/^([0-9.]+)\s*(B|KiB|MiB|GiB|kB|MB|GB)$/i);
  if (!match) return 0;
  const val = Number.parseFloat(match[1] || "0");
  const unit = (match[2] || "").toLowerCase();
  if (!Number.isFinite(val)) return 0;
  if (unit === "gib" || unit === "gb") return Math.round(val * 1024);
  if (unit === "mib" || unit === "mb") return Math.round(val);
  if (unit === "kib" || unit === "kb") return Math.round((val / 1024) * 10) / 10;
  return 0;
}

function parseDockerIoToMb(ioStr: string): { rx: number; tx: number } {
  const parts = ioStr.split("/").map((p) => p.trim());
  const toMb = (s: string): number => {
    const match = s.match(/^([0-9.]+)\s*(B|kB|KiB|MB|MiB|GB|GiB)$/i);
    if (!match) return 0;
    const val = Number.parseFloat(match[1] || "0");
    const unit = (match[2] || "").toLowerCase();
    if (!Number.isFinite(val)) return 0;
    if (unit === "gib" || unit === "gb") return val * 1024;
    if (unit === "mib" || unit === "mb") return val;
    if (unit === "kib" || unit === "kb") return val / 1024;
    return val / (1024 * 1024);
  };
  return {
    rx: Math.round(toMb(parts[0] || "") * 100) / 100,
    tx: Math.round(toMb(parts[1] || "") * 100) / 100,
  };
}

function writeTempEnvFile(envMap: Record<string, string>): string {
  const filePath = path.join(
    os.tmpdir(),
    `spx-ai-env-${process.pid}-${crypto.randomBytes(6).toString("hex")}.env`,
  );
  const lines = Object.entries(envMap)
    .filter(([k]) => /^[A-Z_][A-Z0-9_]*$/i.test(k))
    .map(([k, v]) => `${k}=${v.replace(/\r?\n/g, " ")}`);
  fs.writeFileSync(filePath, `${lines.join("\n")}\n`, { encoding: "utf8", mode: 0o600 });
  return filePath;
}

async function captureContainerLogs(instanceId: string, containerName: string): Promise<void> {
  try {
    const { stdout, stderr } = await execFileAsync(
      "docker",
      ["logs", "--tail", "30", containerName],
      { timeout: 8000, maxBuffer: 512 * 1024 },
    );
    const combined = `${stdout || ""}\n${stderr || ""}`
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(-20);
    if (combined.length === 0) return;

    updateAiInstanceFromWorker(instanceId, (inst) => {
      const existingMsgs = new Set(inst.logs.slice(-30).map((l) => l.message));
      for (const line of combined) {
        if (!existingMsgs.has(line)) {
          appendWorkerLog(inst, "INFO", "container", line);
        }
      }
    });
  } catch {
    // Container may not exist yet or logs unavailable
  }
}

async function ensureAppsNetwork(): Promise<void> {
  try {
    await execFileAsync("docker", ["network", "inspect", APPS_NETWORK], { timeout: 5000 });
  } catch {
    await execFileAsync("docker", ["network", "create", "--driver", "bridge", APPS_NETWORK], {
      timeout: 8000,
    }).catch(() => {});
  }
  const infraContainers = Array.from(
    new Set(["sparrowx-deploy-worker", "sparrowx-nginx", os.hostname()]),
  ).filter(Boolean);
  for (const name of infraContainers) {
    await execFileAsync("docker", ["network", "connect", APPS_NETWORK, name], {
      timeout: 5000,
    }).catch(() => {});
  }
}

async function pullImageWithProgress(instanceId: string, imageRef: string): Promise<void> {
  // Fast path: skip registry pull if image is already cached locally
  const alreadyPresent = await execFileAsync("docker", ["image", "inspect", imageRef], {
    timeout: 5000,
  })
    .then(() => true)
    .catch(() => false);
  if (alreadyPresent) {
    updateAiInstanceFromWorker(instanceId, (cur) => {
      appendWorkerLog(cur, "INFO", "orchestrator", `Image ${imageRef} already cached locally — skipping pull.`);
    });
    return;
  }

  updateAiInstanceFromWorker(instanceId, (cur) => {
    appendWorkerLog(
      cur,
      "INFO",
      "orchestrator",
      `Pulling image ${imageRef} (first-time download may take 1–4 minutes)...`,
    );
  });

  await new Promise<void>((resolve, reject) => {
    const child = spawn("docker", ["pull", imageRef], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let lastLogAt = 0;
    let lastErrLine = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Timed out pulling ${imageRef} after 10 minutes.`));
    }, 600_000);

    const handleChunk = (buf: Buffer, isErr: boolean) => {
      const lines = buf
        .toString("utf8")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) return;
      const latest = lines[lines.length - 1]!;
      if (isErr) lastErrLine = latest;
      const now = Date.now();
      if (now - lastLogAt >= 4000) {
        lastLogAt = now;
        updateAiInstanceFromWorker(instanceId, (cur) => {
          appendWorkerLog(cur, "INFO", "orchestrator", `[pull] ${latest}`);
        });
      }
    };

    child.stdout?.on("data", (b: Buffer) => handleChunk(b, false));
    child.stderr?.on("data", (b: Buffer) => handleChunk(b, true));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        updateAiInstanceFromWorker(instanceId, (cur) => {
          appendWorkerLog(cur, "INFO", "orchestrator", `Image ${imageRef} ready.`);
        });
        resolve();
      } else {
        reject(new Error(lastErrLine || `docker pull exited with code ${code ?? -1}`));
      }
    });
  });
}

async function buildImageFromGitRepo(
  inst: AiInstanceRecord,
  repoUrl: string,
  branch: string,
): Promise<{ imageTag: string; port: number }> {
  const safeRepo = repoUrl.trim();
  if (!/^https:\/\/[a-zA-Z0-9._/-]+(?:\.git)?$/.test(safeRepo)) {
    throw new Error("Only public HTTPS GitHub repository URLs are supported.");
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `spx-ai-build-${inst.subdomain}-`));
  const imageTag = `sparrowx-ai/${inst.subdomain}:${Date.now().toString(36)}`;
  try {
    updateAiInstanceFromWorker(inst.id, (cur) => {
      appendWorkerLog(cur, "INFO", "orchestrator", `Cloning ${safeRepo} (${branch})...`);
    });
    await execFileAsync(
      "git",
      ["clone", "--depth", "1", "--branch", branch || "main", safeRepo, tmpDir],
      { timeout: 120_000 },
    );

    const plan = detectSmartAppPlan(tmpDir, { port: inst.internalPort });
    const dockerfilePath = path.join(tmpDir, "Dockerfile");
    const buildDockerfile = fs.existsSync(dockerfilePath)
      ? dockerfilePath
      : path.join(tmpDir, "Dockerfile.sparrowx");
    if (!fs.existsSync(dockerfilePath)) {
      fs.writeFileSync(buildDockerfile, synthesizeSmartDockerfile(plan), "utf8");
    }

    updateAiInstanceFromWorker(inst.id, (cur) => {
      appendWorkerLog(
        cur,
        "INFO",
        "orchestrator",
        `Building image ${imageTag} (${plan.framework}, port ${plan.port})...`,
      );
    });
    await execFileAsync(
      "docker",
      ["build", "-f", buildDockerfile, "-t", imageTag, tmpDir],
      { timeout: 300_000, maxBuffer: 4 * 1024 * 1024 },
    );
    return { imageTag, port: plan.port };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function provisionOrRebuild(instanceId: string): Promise<void> {
  const inst = getAiInstanceById(instanceId);
  if (!inst) return;

  const containerName = sanitizeContainerName(inst.containerId || `spx-ai-${inst.subdomain}`);
  const tpl = getTemplateById(inst.templateId);
  const nowAlloc = new Date().toISOString();

  updateAiInstanceFromWorker(instanceId, (cur) => {
    cur.status = "allocating";
    cur.containerStatus = "allocating";
    cur.stageTimestamps.allocating = nowAlloc;
    appendWorkerLog(cur, "SYSTEM", "orchestrator", `Provisioning container ${containerName}...`);
  });

  let tmpEnvPath: string | null = null;
  try {
    await ensureAppsNetwork();

    let imageRef = tpl.image;
    let runtimePort = tpl.defaultPort;

    if (inst.sourceType === "github" && inst.gitRepoUrl) {
      const built = await buildImageFromGitRepo(inst, inst.gitRepoUrl, inst.gitBranch || "main");
      imageRef = built.imageTag;
      runtimePort = built.port;
    } else {
      await pullImageWithProgress(instanceId, imageRef);
    }

    // Stop & remove any prior container with the same name
    await execFileAsync("docker", ["rm", "-f", containerName], { timeout: 15_000 }).catch(() => {});

    const decryptedEnv = getDecryptedEnvForInstance(instanceId);
    const mergedEnv: Record<string, string> = {
      ...decryptedEnv,
      PORT: String(runtimePort),
      HOST: "0.0.0.0",
      HOSTNAME: "0.0.0.0",
    };
    tmpEnvPath = writeTempEnvFile(mergedEnv);

    const pidsLimit = Math.max(128, Math.min(2048, inst.vcpu * 128));
    await execFileAsync(
      "docker",
      [
        "run",
        "-d",
        "--name",
        containerName,
        "--network",
        APPS_NETWORK,
        "--restart",
        "unless-stopped",
        `--cpus=${inst.vcpu}`,
        `--memory=${inst.ramGb}g`,
        `--pids-limit=${pidsLimit}`,
        "--security-opt=no-new-privileges:true",
        "--log-opt",
        "max-size=25m",
        "--log-opt",
        "max-file=3",
        "--env-file",
        tmpEnvPath,
        imageRef,
      ],
      { timeout: 60_000 },
    );

    const nowSsl = new Date().toISOString();
    updateAiInstanceFromWorker(instanceId, (cur) => {
      cur.status = "configuring_ssl";
      cur.internalPort = runtimePort;
      cur.containerStatus = "configuring_ssl";
      cur.stageTimestamps.configuring_ssl = nowSsl;
      appendWorkerLog(
        cur,
        "INFO",
        "edge-proxy",
        `Configuring Nginx L7 WAF & Auto-SSL for ${cur.domains.map((d) => d.hostname).join(", ")} -> ${containerName}:${runtimePort}`,
      );
    });

    const routeRes = await upsertProjectProxyRoute({
      projectId: inst.id,
      slug: `ai-${inst.subdomain}`,
      domains: inst.domains.map((d) => d.hostname),
      upstreamHost: containerName,
      upstreamPort: runtimePort,
      onLog: async (level, message) => {
        updateAiInstanceFromWorker(instanceId, (cur) => {
          appendWorkerLog(
            cur,
            level === "warn" ? "WARN" : "INFO",
            "edge-proxy",
            message,
          );
          if (level === "success") {
            cur.domains = cur.domains.map((d) => ({ ...d, sslStatus: "active" }));
          }
        });
      },
    });

    // Give container up to 45s to stay healthy and fail fast on crash loops
    let running = false;
    let stateText = "unknown";
    for (let attempt = 0; attempt < 9; attempt += 1) {
      await new Promise((r) => setTimeout(r, attempt === 0 ? 3000 : 5000));
      try {
        const { stdout } = await execFileAsync(
          "docker",
          [
            "inspect",
            "-f",
            "{{.State.Status}}|{{.RestartCount}}|{{.State.ExitCode}}",
            containerName,
          ],
          { timeout: 5000 },
        );
        const [stRaw = "", rstRaw = "0", exitRaw = "0"] = stdout.trim().split("|");
        stateText = stRaw.trim();
        const restartCount = Number.parseInt(rstRaw.trim(), 10) || 0;
        const exitCode = Number.parseInt(exitRaw.trim(), 10) || 0;
        if (stateText === "exited" || stateText === "dead" || stateText === "restarting" || restartCount >= 2) {
          running = false;
          stateText = `${stateText} (exit=${exitCode}, restarts=${restartCount})`;
          break;
        }
        if (stateText === "running") {
          running = true;
          if (attempt >= 1) break;
        }
      } catch {
        running = false;
      }
    }

    await captureContainerLogs(instanceId, containerName);

    updateAiInstanceFromWorker(instanceId, (cur) => {
      cur.containerStatus = stateText;
      if (running) {
        cur.status = "live";
        cur.stageTimestamps.live = new Date().toISOString();
        cur.domains = cur.domains.map((d) => ({
          ...d,
          sslStatus: routeRes.provider === "none" ? d.sslStatus : "active",
        }));
        appendWorkerLog(
          cur,
          "SYSTEM",
          "orchestrator",
          `Container ${containerName} is LIVE on ${cur.publicUrl} (route provider: ${routeRes.provider}).`,
        );
      } else {
        cur.status = "failed";
        appendWorkerLog(
          cur,
          "ERROR",
          "orchestrator",
          `Container ${containerName} failed to stay running (state: ${stateText}). Review container logs above.`,
        );
      }
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await captureContainerLogs(instanceId, containerName);
    updateAiInstanceFromWorker(instanceId, (cur) => {
      cur.status = "failed";
      cur.containerStatus = "error";
      appendWorkerLog(cur, "ERROR", "orchestrator", `Provisioning failed: ${msg}`);
    });
    throw err;
  } finally {
    if (tmpEnvPath && fs.existsSync(tmpEnvPath)) {
      try {
        fs.unlinkSync(tmpEnvPath);
      } catch {
        // ignore cleanup error
      }
    }
  }
}

export async function processAiRuntimeJob(payload: AiRuntimeJobPayload): Promise<void> {
  if (payload.kind === "sync_stats") {
    await syncAllRunningAiContainerStats();
    return;
  }

  if (payload.kind === "delete") {
    const existing = getAiInstanceById(payload.instanceId);
    const containerName = sanitizeContainerName(
      payload.containerName || existing?.containerId || `spx-ai-${payload.subdomain || payload.instanceId}`,
    );
    const slug = payload.subdomain || existing?.subdomain || "";
    if (containerName) {
      await execFileAsync("docker", ["rm", "-f", containerName], { timeout: 20_000 }).catch(
        () => {},
      );
    }
    if (slug) {
      await removeProjectProxyRoute(payload.instanceId, `ai-${slug}`).catch(() => {});
    }
    return;
  }

  if (payload.kind === "provision" || payload.kind === "rebuild") {
    await provisionOrRebuild(payload.instanceId);
    return;
  }

  const inst = getAiInstanceById(payload.instanceId);
  if (!inst) return;
  const containerName = sanitizeContainerName(inst.containerId);

  try {
    if (payload.kind === "start") {
      await execFileAsync("docker", ["start", containerName], { timeout: 20_000 });
      updateAiInstanceFromWorker(inst.id, (cur) => {
        cur.status = "live";
        cur.containerStatus = "running";
        appendWorkerLog(cur, "INFO", "orchestrator", `Started container ${containerName}.`);
      });
    } else if (payload.kind === "stop") {
      await execFileAsync("docker", ["stop", "-t", "10", containerName], { timeout: 25_000 });
      updateAiInstanceFromWorker(inst.id, (cur) => {
        if (cur.status !== "paused") cur.status = "stopped";
        cur.containerStatus = "exited";
        appendWorkerLog(cur, "WARN", "orchestrator", `Stopped container ${containerName}.`);
      });
    } else if (payload.kind === "restart") {
      await execFileAsync("docker", ["restart", "-t", "10", containerName], { timeout: 30_000 });
      // Re-apply proxy route in case custom domains or WAF settings changed
      await upsertProjectProxyRoute({
        projectId: inst.id,
        slug: `ai-${inst.subdomain}`,
        domains: inst.domains.map((d) => d.hostname),
        upstreamHost: containerName,
        upstreamPort: inst.internalPort,
      }).catch(() => {});
      updateAiInstanceFromWorker(inst.id, (cur) => {
        cur.status = "live";
        cur.containerStatus = "running";
        appendWorkerLog(cur, "INFO", "orchestrator", `Restarted container ${containerName}.`);
      });
    }
    await captureContainerLogs(inst.id, containerName);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    updateAiInstanceFromWorker(inst.id, (cur) => {
      cur.status = "failed";
      cur.containerStatus = "error";
      appendWorkerLog(cur, "ERROR", "orchestrator", `Docker ${payload.kind} failed: ${msg}`);
    });
  }
}

/**
 * Samples real live CPU%, RAM MB, and Network I/O from `docker stats` for all active `spx-ai-*` containers.
 * Never fabricates data when a container is stopped or Docker is unavailable.
 */
export async function syncAllRunningAiContainerStats(): Promise<void> {
  const instances = listAllAiInstanceRecords().filter((i) => i.status === "live");
  if (instances.length === 0) return;

  const names = instances.map((i) => sanitizeContainerName(i.containerId)).filter(Boolean);
  if (names.length === 0) return;

  try {
    const { stdout } = await execFileAsync(
      "docker",
      [
        "stats",
        "--no-stream",
        "--format",
        "{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.NetIO}}\t{{.BlockIO}}",
        ...names,
      ],
      { timeout: 10_000, maxBuffer: 512 * 1024 },
    );

    const byName = new Map(instances.map((i) => [sanitizeContainerName(i.containerId), i]));
    const label = new Date().toISOString().slice(11, 16);

    for (const line of stdout.split(/\r?\n/)) {
      const [name, cpuRaw, memRaw, netRaw, blkRaw] = line.split("\t");
      if (!name) continue;
      const inst = byName.get(name.trim());
      if (!inst) continue;

      const cpuPct = Math.max(0, Number.parseFloat((cpuRaw || "0").replace("%", "")) || 0);
      const ramMb = parseDockerMemToMb(memRaw || "");
      const net = parseDockerIoToMb(netRaw || "");
      const blk = parseDockerIoToMb(blkRaw || "");

      updateAiInstanceFromWorker(inst.id, (cur) => {
        cur.containerStatus = "running";
        cur.metrics.push({
          ts: label,
          cpuPct: Math.round(cpuPct * 10) / 10,
          ramMb: Math.round(ramMb),
          diskIoMb: Math.round((blk.rx + blk.tx) * 10) / 10,
          netRxMbps: net.rx,
          netTxMbps: net.tx,
        });
        if (cur.metrics.length > 12) {
          cur.metrics.splice(0, cur.metrics.length - 12);
        }
        cur.transferUsedGb = Math.round(((net.rx + net.tx) / 1024) * 100) / 100;
      });
    }
  } catch {
    // Non-fatal if Docker daemon is temporarily unreachable
  }
}
