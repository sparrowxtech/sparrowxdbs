#!/usr/bin/env tsx
/**
 * SparrowX Deploy — Production BullMQ Build & Container Orchestration Worker
 *
 * Features:
 * - Zero shell injection: all git / docker / railpack calls use execFile / spawn argument arrays
 * - Railpack zero-config builds + Dockerfile Docker BuildKit builds with cache reuse
 * - Immutable OCI image tags (`sparrowx/<project-id>:<deployment-id>`) for 1-click rollback
 * - Isolated `sparrowx_apps` bridge network + CPU/RAM/PIDs/no-new-privileges guardrails
 * - 60s healthcheck verification + atomic zero-downtime blue-green proxy cutover
 * - Real-time secret-redacted log streaming via Redis Pub/Sub + PostgreSQL persistence
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { and, eq, lt, ne } from "drizzle-orm";
import { Worker } from "bullmq";
import IORedis from "ioredis";
import { getDeployDb } from "../src/db/deploy-db.server";
import {
  deployDeployments,
  deployDeploymentLogs,
  deployDomains,
  deployEnvVars,
  deployOauthAccounts,
  deployProjects,
  deployUsers,
} from "../src/db/deploy-schema";
import {
  decryptSecret,
  DEPLOY_TIERS,
  redactSecretsFromLog,
  type DeployTierId,
} from "../src/services/deploy/server/deploy-crypto.server";
import {
  DEPLOY_QUEUE_NAME,
  publishDeployLog,
  type DeployJobPayload,
  type StreamedDeployLog,
} from "../src/services/deploy/server/deploy-queue.server";
import { refreshGithubOAuthTokenForUser } from "../src/services/deploy/server/deploy-store.server";
import {
  buildGithubAuthCloneUrl,
  isGitAuthFailure,
  isGitBranchNotFound,
  parseProcNetListeningPorts,
  scanDeployAbuseSignatures,
} from "./git-auth-helpers";
import { removeProjectProxyRoute, upsertProjectProxyRoute } from "./proxy-manager";
import {
  detectSmartAppPlan,
  diagnoseAndPlanBuildAutoFix,
  synthesizeSmartDockerfile,
} from "./deploy-smart-detect";

const execFileAsync = promisify(execFile);
const APPS_NETWORK = process.env.SPARROWX_APPS_NETWORK || "sparrowx_apps";

const DEFAULT_STALE_BUILD_MS = 15 * 60 * 1000;

async function isDeploymentCancelled(deploymentId: string): Promise<boolean> {
  const conn = await getDeployDb();
  if (!conn) return false;
  const [row] = await conn.db
    .select({ status: deployDeployments.status })
    .from(deployDeployments)
    .where(eq(deployDeployments.id, deploymentId))
    .limit(1);
  return row?.status === "Cancelled";
}

/**
 * Reconciles deployments left stuck in `Building` after a worker crash or restart.
 * Marks stale `Building` rows as `Failed` and resets their parent project status safely.
 */
export async function reconcileStuckDeployments(options?: {
  maxBuildingAgeMs?: number;
  nowMs?: number;
}): Promise<{ reconciled: number; deploymentIds: string[] }> {
  const conn = await getDeployDb();
  if (!conn) return { reconciled: 0, deploymentIds: [] };
  const { db } = conn;

  const nowMs = options?.nowMs ?? Date.now();
  const maxAgeMs =
    options?.maxBuildingAgeMs ??
    (Number(process.env.SPARROWX_STALE_BUILD_MS) > 0
      ? Number(process.env.SPARROWX_STALE_BUILD_MS)
      : DEFAULT_STALE_BUILD_MS);
  const cutoff = new Date(nowMs - maxAgeMs);

  const stuck = await db
    .select()
    .from(deployDeployments)
    .where(and(eq(deployDeployments.status, "Building"), lt(deployDeployments.startedAt, cutoff)));

  const deploymentIds: string[] = [];
  for (const dep of stuck) {
    const finishedAt = new Date(nowMs);
    const durationMs = Math.max(0, nowMs - dep.startedAt.getTime());
    const message = "Build interrupted by worker restart. Click Redeploy to retry.";

    await db
      .update(deployDeployments)
      .set({
        status: "Failed",
        errorMessage: message,
        durationMs,
        finishedAt,
      })
      .where(and(eq(deployDeployments.id, dep.id), eq(deployDeployments.status, "Building")));

    await appendLog(dep.projectId, dep.id, "build", "warn", message, []);

    const [proj] = await db
      .select()
      .from(deployProjects)
      .where(eq(deployProjects.id, dep.projectId))
      .limit(1);
    if (proj && proj.activeDeploymentId === dep.id && proj.status === "Building") {
      await db
        .update(deployProjects)
        .set({ status: proj.activeContainerName ? "Ready" : "Failed" })
        .where(eq(deployProjects.id, proj.id));
    }
    deploymentIds.push(dep.id);
  }

  return { reconciled: deploymentIds.length, deploymentIds };
}

async function appendLog(
  projectId: string,
  deploymentId: string,
  stage: StreamedDeployLog["stage"],
  level: StreamedDeployLog["level"],
  rawMessage: string,
  secrets: string[],
): Promise<void> {
  const message = redactSecretsFromLog(rawMessage, secrets);
  const entry: StreamedDeployLog = {
    id: `log_${crypto.randomBytes(6).toString("hex")}`,
    deploymentId,
    projectId,
    stage,
    level,
    message,
    createdAt: new Date().toISOString(),
  };

  await publishDeployLog(entry);
  const conn = await getDeployDb();
  if (conn) {
    await conn.db
      .insert(deployDeploymentLogs)
      .values({
        id: entry.id,
        deploymentId,
        projectId,
        stage,
        level,
        message,
      })
      .catch(() => {});
  }
}

function runStreamingCommand(
  command: string,
  args: string[],
  options: {
    cwd?: string;
    env?: Record<string, string>;
    timeoutMs?: number;
    onLine: (line: string, isErr: boolean) => void;
  },
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Command timed out after ${Math.round((options.timeoutMs ?? 300_000) / 1000)}s`));
    }, options.timeoutMs ?? 300_000);

    const handleChunk = (buf: Buffer, isErr: boolean) => {
      const lines = buf.toString("utf8").split(/\r?\n/).filter(Boolean);
      for (const l of lines) options.onLine(l, isErr);
    };

    child.stdout?.on("data", (b: Buffer) => handleChunk(b, false));
    child.stderr?.on("data", (b: Buffer) => handleChunk(b, true));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with code ${code ?? -1}`));
    });
  });
}

async function ensureAppsNetwork(): Promise<void> {
  await execFileAsync("docker", ["network", "inspect", APPS_NETWORK], { timeout: 5000 }).catch(
    async () => {
      await execFileAsync("docker", ["network", "create", "--driver", "bridge", APPS_NETWORK], {
        timeout: 10_000,
      }).catch(() => {});
    },
  );
  // Ensure worker and edge proxy are always attached to APPS_NETWORK so healthcheck probes and routing never fail
  const infraContainers = Array.from(
    new Set(["sparrowx-deploy-worker", "sparrowx-nginx", os.hostname()]),
  ).filter(Boolean);
  for (const name of infraContainers) {
    await execFileAsync("docker", ["network", "connect", APPS_NETWORK, name], {
      timeout: 5000,
    }).catch(() => {});
  }
}

async function waitForContainerHealth(
  containerName: string,
  port: number,
  healthcheckPath: string,
  maxWaitSec = 60,
  onProgress?: (attempt: number, elapsedSec: number, statusDetail: string) => Promise<void> | void,
): Promise<{ healthy: boolean; detectedPort: number; containerStopped?: boolean }> {
  const safePath = healthcheckPath.startsWith("/") ? healthcheckPath : `/${healthcheckPath}`;
  const baseCandidatePorts = [port, 3000, 80, 4173, 5173, 8080, 8000, 4000, 5000];
  let candidatePorts = Array.from(new Set(baseCandidatePorts));
  let loopbackOnlyPorts: number[] = [];
  const startMs = Date.now();
  const deadline = startMs + maxWaitSec * 1000;
  let attempt = 0;
  while (Date.now() < deadline) {
    attempt += 1;
    const elapsedSec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
    try {
      const { stdout: stateOut } = await execFileAsync(
        "docker",
        [
          "inspect",
          "-f",
          "{{.State.Status}}|{{.RestartCount}}|{{.State.ExitCode}}",
          containerName,
        ],
        { timeout: 4000 },
      );
      const [statusRaw = "", restartRaw = "0", exitRaw = "0"] = stateOut.trim().split("|");
      const status = statusRaw.trim().toLowerCase();
      const restartCount = Number.parseInt(restartRaw.trim(), 10) || 0;
      const exitCode = Number.parseInt(exitRaw.trim(), 10) || 0;
      if (
        status === "exited" ||
        status === "dead" ||
        status === "restarting" ||
        restartCount >= 2
      ) {
        await onProgress?.(
          attempt,
          elapsedSec,
          `container crashed (status=${status || "unknown"}, exit=${exitCode}, restarts=${restartCount})`,
        );
        return { healthy: false, detectedPort: port, containerStopped: true };
      }

      const { stdout: ipOut } = await execFileAsync(
        "docker",
        [
          "inspect",
          "-f",
          `{{with index .NetworkSettings.Networks "${APPS_NETWORK}"}}{{.IPAddress}}|{{.GlobalIPv6Address}}{{end}}`,
          containerName,
        ],
        { timeout: 4000 },
      );
      const [ipv4Raw = "", ipv6Raw = ""] = ipOut.trim().split("|");
      const ipv4 = ipv4Raw.trim();
      const ipv6 = ipv6Raw.trim();

      if (attempt === 1 || attempt === 3 || attempt === 6 || attempt === 10 || attempt === 15 || attempt === 20) {
        try {
          const { stdout: procOut } = await execFileAsync(
            "docker",
            [
              "exec",
              containerName,
              "sh",
              "-c",
              "cat /proc/net/tcp 2>/dev/null; echo ---V6---; cat /proc/net/tcp6 2>/dev/null",
            ],
            { timeout: 3000 },
          );
          const [tcp4 = "", tcp6 = ""] = procOut.split("---V6---");
          const discovered = parseProcNetListeningPorts(tcp4, tcp6);
          const externalPorts = discovered.filter((d) => !d.isLoopbackOnly).map((d) => d.port);
          loopbackOnlyPorts =
            externalPorts.length === 0 && discovered.length > 0
              ? discovered.filter((d) => d.isLoopbackOnly).map((d) => d.port)
              : [];
          if (externalPorts.length > 0) {
            candidatePorts = Array.from(new Set([port, ...externalPorts, ...baseCandidatePorts]));
          }
        } catch {
          // container image may not include sh/cat (e.g. distroless/scratch)
        }
      }

      const probeHosts: Array<{ host: string; urlHost: string }> = [];
      if (ipv4) probeHosts.push({ host: ipv4, urlHost: ipv4 });
      if (ipv6) probeHosts.push({ host: ipv6, urlHost: `[${ipv6}]` });
      probeHosts.push({ host: containerName, urlHost: containerName });

      if (probeHosts.length > 0) {
        let lastStatus: number | null = null;
        let lastErrCode: string | null = null;
        for (const candidatePort of candidatePorts) {
          for (const target of probeHosts) {
            let res: Response | null = null;
            try {
              res = await fetch(`http://${target.urlHost}:${candidatePort}${safePath}`, {
                method: "GET",
                signal: AbortSignal.timeout(candidatePort === port ? 2500 : 800),
              });
            } catch (fetchErr) {
              if (candidatePort === port && !lastErrCode) {
                const errObj = fetchErr as { cause?: { code?: string }; name?: string; message?: string };
                lastErrCode = errObj?.cause?.code || errObj?.name || errObj?.message || null;
              }
            }
            if (res && res.status < 500) {
              await onProgress?.(
                attempt,
                elapsedSec,
                candidatePort === port
                  ? `HTTP ${res.status} OK`
                  : `HTTP ${res.status} OK (auto-detected :${candidatePort})`,
              );
              return { healthy: true, detectedPort: candidatePort };
            }
            if (candidatePort === port && res) {
              lastStatus = res.status;
            }
          }
        }
        if (attempt === 1 || attempt % 3 === 0) {
          const detail =
            loopbackOnlyPorts.length > 0
              ? `listening on loopback only (127.0.0.1:${loopbackOnlyPorts[0]}) — bind to 0.0.0.0`
              : lastStatus !== null
                ? `HTTP ${lastStatus}, retrying`
                : lastErrCode
                  ? `app still starting (${lastErrCode})`
                  : "app still starting";
          await onProgress?.(attempt, elapsedSec, detail);
        }
      } else if (attempt === 1 || attempt % 3 === 0) {
        await onProgress?.(attempt, elapsedSec, "waiting for bridge IP");
      }
    } catch {
      if (attempt === 1 || attempt % 3 === 0) {
        await onProgress?.(attempt, elapsedSec, "waiting for container socket");
      }
    }
    await new Promise((r) => setTimeout(r, attempt <= 10 ? 1000 : 2000));
  }
  return { healthy: false, detectedPort: port };
}

async function startBlueGreenContainer(params: {
  project: typeof deployProjects.$inferSelect;
  deploymentId: string;
  imageTag: string;
  domains: string[];
  envEntries: Array<{ key: string; value: string }>;
  secrets: string[];
}): Promise<{ containerName: string }> {
  const { project, deploymentId, imageTag, domains, envEntries, secrets } = params;
  const tier =
    DEPLOY_TIERS[(project.tier as DeployTierId) in DEPLOY_TIERS ? (project.tier as DeployTierId) : "starter"];
  const containerName = `spx-${project.slug.slice(0, 20)}-${deploymentId.slice(-6)}`.replace(
    /[^a-zA-Z0-9_.-]/g,
    "-",
  );

  await ensureAppsNetwork();

  // Write ephemeral 0600 env file for container launch, then unlink immediately
  const envFile = path.join(os.tmpdir(), `spx-env-${deploymentId}.env`);
  const envLines = [
    `PORT=${project.port}`,
    `HOST=0.0.0.0`,
    `HOSTNAME=0.0.0.0`,
    `NITRO_HOST=0.0.0.0`,
    `NITRO_PORT=${project.port}`,
    `NODE_ENV=production`,
    ...envEntries.map((e) => `${e.key}=${e.value.replace(/\r?\n/g, "")}`),
  ];
  fs.writeFileSync(envFile, envLines.join("\n") + "\n", { mode: 0o600 });

  try {
    await appendLog(
      project.id,
      deploymentId,
      "healthcheck",
      "info",
      `Launching isolated container ${containerName} (${tier.vcpu} vCPU, ${tier.ramMb}MB RAM, pids<=256)...`,
      secrets,
    );

    await execFileAsync(
      "docker",
      [
        "run",
        "-d",
        "--name",
        containerName,
        "--restart",
        "unless-stopped",
        "--network",
        APPS_NETWORK,
        "--memory",
        `${tier.ramMb}m`,
        "--cpus",
        String(tier.vcpu),
        "--pids-limit",
        "256",
        "--security-opt",
        "no-new-privileges:true",
        "--cap-drop=ALL",
        "--cap-add=NET_BIND_SERVICE",
        "--cap-add=CHOWN",
        "--cap-add=SETUID",
        "--cap-add=SETGID",
        "--cap-add=DAC_OVERRIDE",
        "--label",
        `sparrowx.project=${project.id}`,
        "--label",
        `sparrowx.deployment=${deploymentId}`,
        "--env-file",
        envFile,
        imageTag,
      ],
      { timeout: 30_000 },
    );
  } finally {
    fs.rmSync(envFile, { force: true });
  }

  await appendLog(
    project.id,
    deploymentId,
    "healthcheck",
    "info",
    `Probing healthcheck GET ${project.healthcheckPath} on port ${project.port} (timeout 60s)...`,
    secrets,
  );

  const health = await waitForContainerHealth(
    containerName,
    project.port,
    project.healthcheckPath,
    60,
    (attempt, elapsedSec, detail) =>
      appendLog(
        project.id,
        deploymentId,
        "healthcheck",
        detail.includes("OK") ? "success" : "info",
        `Attempt #${attempt} — waiting for HTTP <500 on :${project.port} (${elapsedSec}s elapsed · ${detail})...`,
        secrets,
      ),
  );
  if (!health.healthy) {
    // Stream the container's runtime logs into the Live Logs terminal before removing it
    try {
      const { stdout: logOut, stderr: logErr } = await execFileAsync(
        "docker",
        ["logs", "--tail", "30", containerName],
        { timeout: 6000 },
      );
      const combined = `${logOut || ""}\n${logErr || ""}`
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter(Boolean);
      if (combined.length > 0) {
        await appendLog(
          project.id,
          deploymentId,
          "runtime",
          "warn",
          `--- Last ${combined.length} container runtime log line(s) ---`,
          secrets,
        );
        for (const line of combined) {
          await appendLog(project.id, deploymentId, "runtime", "error", line, secrets);
        }
      }
    } catch {
      // ignore if logs unavailable
    }
    await execFileAsync("docker", ["rm", "-f", containerName], { timeout: 10_000 }).catch(() => {});
    throw new Error(
      `Healthcheck failed on ${project.healthcheckPath}:${project.port}. Previous deployment remains active.`,
    );
  }

  const upstreamPort = health.detectedPort;
  await appendLog(
    project.id,
    deploymentId,
    "route",
    "info",
    `Healthcheck passed on :${upstreamPort} — cutting over reverse proxy route for ${domains.join(", ")}...`,
    secrets,
  );

  const routeRes = await upsertProjectProxyRoute({
    projectId: project.id,
    slug: project.slug,
    domains,
    upstreamHost: containerName,
    upstreamPort,
    onLog: (level, message) => appendLog(project.id, deploymentId, "route", level, message, secrets),
  });

  await appendLog(project.id, deploymentId, "route", "success", routeRes.detail, secrets);

  // Gracefully drain and remove old container AFTER atomic route cutover
  if (project.activeContainerName && project.activeContainerName !== containerName) {
    await new Promise((r) => setTimeout(r, 3000));
    await execFileAsync("docker", ["stop", "-t", "10", project.activeContainerName], {
      timeout: 20_000,
    }).catch(() => {});
    await execFileAsync("docker", ["rm", "-f", project.activeContainerName], {
      timeout: 10_000,
    }).catch(() => {});
    await appendLog(
      project.id,
      deploymentId,
      "route",
      "info",
      `Drained and retired previous container ${project.activeContainerName}.`,
      secrets,
    );
  }

  return { containerName };
}

export async function processDeployJob(payload: DeployJobPayload): Promise<void> {
  const startedAt = Date.now();
  const conn = await getDeployDb();
  if (!conn) throw new Error("PostgreSQL unavailable for deploy worker.");
  const { db } = conn;

  const [project] = await db
    .select()
    .from(deployProjects)
    .where(eq(deployProjects.id, payload.projectId))
    .limit(1);
  if (!project) throw new Error(`Project ${payload.projectId} not found.`);

  // Lifecycle-only container operations
  if (payload.kind === "stop" || payload.kind === "start" || payload.kind === "restart") {
    if (project.activeContainerName) {
      await execFileAsync("docker", [payload.kind, project.activeContainerName], {
        timeout: 25_000,
      }).catch(() => {});
    }
    await db
      .update(deployProjects)
      .set({ status: payload.kind === "stop" ? "Stopped" : "Ready" })
      .where(eq(deployProjects.id, project.id));
    return;
  }

  if (payload.kind === "delete") {
    await removeProjectProxyRoute(project.id, project.slug);
    if (project.activeContainerName) {
      await execFileAsync("docker", ["rm", "-f", project.activeContainerName], {
        timeout: 15_000,
      }).catch(() => {});
    }
    return;
  }

  // Decrypt env vars & collect secret values for redaction
  const rawEnvs = await db
    .select()
    .from(deployEnvVars)
    .where(eq(deployEnvVars.projectId, project.id));
  const envEntries: Array<{ key: string; value: string }> = [];
  const secrets: string[] = [];
  for (const row of rawEnvs) {
    try {
      const value = decryptSecret(row.valueEnc);
      envEntries.push({ key: row.key, value });
      if (value) secrets.push(value);
    } catch {
      // skip corrupted entry
    }
  }

  const domainRows = await db
    .select()
    .from(deployDomains)
    .where(eq(deployDomains.projectId, project.id));
  const hostDomain = process.env.SPARROWX_DOMAIN?.trim() || "sparrowx.net";
  const defaultProjectDomain = `${project.slug}.deploy.${hostDomain}`;
  const activeDomains = Array.from(
    new Set([
      defaultProjectDomain,
      ...domainRows.filter((d) => d.isDefault || d.verified).map((d) => d.domain),
    ]),
  );
  const tierSpec =
    DEPLOY_TIERS[(project.tier as DeployTierId) in DEPLOY_TIERS ? (project.tier as DeployTierId) : "starter"];

  if (await isDeploymentCancelled(payload.deploymentId)) {
    await appendLog(
      project.id,
      payload.deploymentId,
      "build",
      "warn",
      "Build skipped — deployment was cancelled before worker started.",
      secrets,
    );
    return;
  }

  const transitioned = await db
    .update(deployDeployments)
    .set({ status: "Building", startedAt: new Date() })
    .where(and(eq(deployDeployments.id, payload.deploymentId), ne(deployDeployments.status, "Cancelled")))
    .returning({ id: deployDeployments.id });
  if (transitioned.length === 0) {
    return;
  }
  await db
    .update(deployProjects)
    .set({ status: "Building" })
    .where(eq(deployProjects.id, project.id));

  await appendLog(
    project.id,
    payload.deploymentId,
    "clone",
    "info",
    `Worker picked up ${payload.kind} job · target https://${defaultProjectDomain} · ${project.framework}/${project.buildMethod} · ${tierSpec.vcpu} vCPU / ${tierSpec.ramMb}MB RAM`,
    secrets,
  );

  try {
    // Check cancellation before starting Docker build
    if (await isDeploymentCancelled(payload.deploymentId)) {
      await appendLog(
        project.id,
        payload.deploymentId,
        "build",
        "warn",
        "Build aborted — deployment was cancelled.",
        secrets,
      );
      return;
    }

    // 1-CLICK ROLLBACK PATH (reuses immutable image tag without rebuilding!)
    if (payload.kind === "rollback" && payload.targetImageTag) {
      await appendLog(
        project.id,
        payload.deploymentId,
        "build",
        "info",
        `Rolling back to immutable OCI image ${payload.targetImageTag} (zero rebuild)...`,
        secrets,
      );
      const { containerName } = await startBlueGreenContainer({
        project,
        deploymentId: payload.deploymentId,
        imageTag: payload.targetImageTag,
        domains: activeDomains,
        envEntries,
        secrets,
      });
      const durationMs = Date.now() - startedAt;
      await db
        .update(deployDeployments)
        .set({
          status: "Live",
          imageTag: payload.targetImageTag,
          containerName,
          durationMs,
          finishedAt: new Date(),
        })
        .where(eq(deployDeployments.id, payload.deploymentId));
      await db
        .update(deployProjects)
        .set({
          status: "Ready",
          activeDeploymentId: payload.deploymentId,
          activeContainerName: containerName,
          activeImageTag: payload.targetImageTag,
          lastDeployedAt: new Date(),
        })
        .where(eq(deployProjects.id, project.id));
      await appendLog(
        project.id,
        payload.deploymentId,
        "route",
        "success",
        `Rollback live in ${(durationMs / 1000).toFixed(1)}s.`,
        secrets,
      );
      return;
    }

    // FULL BUILD PATH: Clone -> Railpack/BuildKit -> Healthcheck -> Blue-Green Cutover
    const workDir = path.join(os.tmpdir(), `spx-build-${project.slug}-${payload.deploymentId}`);
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.mkdirSync(workDir, { recursive: true });

    // Optional encrypted GitHub token for private repositories
    let cloneUrl = project.repoUrl;
    let usedGithubToken = false;
    let authDiagLevel: "info" | "warn" = "info";
    let authDiagMessage = "";
    const isGithubHttpsRepo = project.repoUrl.startsWith("https://github.com/");
    const candidateEmails = Array.from(
      new Set(
        [project.ownerEmail, payload.actorEmail]
          .map((e) => (e || "").trim().toLowerCase())
          .filter(Boolean),
      ),
    );
    let ownerRow: typeof deployUsers.$inferSelect | undefined;
    if (isGithubHttpsRepo) {
      let decryptFailed = false;
      for (const email of candidateEmails) {
        const [userRow] = await db
          .select()
          .from(deployUsers)
          .where(eq(deployUsers.email, email))
          .limit(1);
        if (!userRow) continue;
        if (!ownerRow) ownerRow = userRow;

        const [ghOauth] = await db
          .select()
          .from(deployOauthAccounts)
          .where(
            and(
              eq(deployOauthAccounts.userId, userRow.id),
              eq(deployOauthAccounts.provider, "github"),
            ),
          )
          .limit(1);
        if (!ghOauth) continue;

        ownerRow = userRow;
        try {
          const ghToken = decryptSecret(ghOauth.accessTokenEnc);
          if (ghToken) {
            secrets.push(ghToken);
            cloneUrl = buildGithubAuthCloneUrl(project.repoUrl, ghToken);
            usedGithubToken = true;
            authDiagMessage = `Auth: using linked GitHub OAuth (@${ghOauth.username || "github"})`;
            break;
          }
        } catch {
          decryptFailed = true;
          authDiagLevel = "warn";
          authDiagMessage =
            "Auth: stored GitHub token could not be decrypted — trying fallback / reconnect GitHub.";
        }
      }

      // Fallback to a project-level GITHUB_TOKEN environment variable (e.g. private org repos)
      if (!usedGithubToken) {
        const projectGhToken = envEntries
          .find((e) => e.key === "GITHUB_TOKEN")
          ?.value?.trim();
        if (projectGhToken) {
          secrets.push(projectGhToken);
          cloneUrl = buildGithubAuthCloneUrl(project.repoUrl, projectGhToken);
          usedGithubToken = true;
          authDiagLevel = "info";
          authDiagMessage = "Auth: using project GITHUB_TOKEN environment variable";
        } else if (!decryptFailed) {
          authDiagMessage = `Auth: no GitHub OAuth token linked for ${project.ownerEmail} — cloning anonymously`;
        }
      }
    }

    try {
      // Security (H-1): Re-verify public HTTPS git host & DNS resolution before cloning to block SSRF
      {
        const parsedRepo = new URL(project.repoUrl);
        if (parsedRepo.protocol !== "https:" || parsedRepo.username || parsedRepo.password) {
          throw new Error("Blocked unsafe non-HTTPS or credentialed Git repository URL.");
        }
        const hostLower = parsedRepo.hostname.toLowerCase();
        if (
          !hostLower.includes(".") ||
          hostLower === "localhost" ||
          hostLower.endsWith(".local") ||
          hostLower.endsWith(".internal") ||
          /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hostLower)
        ) {
          throw new Error("Blocked private or internal Git repository host.");
        }
        const dns = await import("node:dns/promises");
        const addrs = await dns.lookup(hostLower, { all: true }).catch(() => []);
        if (addrs.length === 0) {
          throw new Error(`Could not resolve public host ${hostLower}.`);
        }
        for (const a of addrs) {
          const ip = a.address.toLowerCase();
          if (
            ip === "::1" ||
            ip.startsWith("fc") ||
            ip.startsWith("fd") ||
            ip.startsWith("fe80") ||
            ip.startsWith("::ffff:127.") ||
            ip.startsWith("::ffff:10.") ||
            ip.startsWith("::ffff:192.168.") ||
            ip.startsWith("::ffff:169.254.") ||
            /^(127\.|10\.|192\.168\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)
          ) {
            throw new Error(`Blocked Git repository resolving to private/reserved IP (${ip}).`);
          }
        }
      }

      if (authDiagMessage) {
        await appendLog(
          project.id,
          payload.deploymentId,
          "clone",
          authDiagLevel,
          authDiagMessage,
          secrets,
        );
      }

      await appendLog(
        project.id,
        payload.deploymentId,
        "clone",
        "info",
        `Cloning ${project.repoUrl} (branch: ${project.branch})...`,
        secrets,
      );

      // Security (C-2): Disable git symlinks and HTTP redirects during untrusted clone
      const runGitClone = async (
        targetUrl: string,
        branchOverride: string | null = project.branch,
      ): Promise<{ ok: boolean; output: string; error?: Error }> => {
        const lines: string[] = [];
        const branchArgs = branchOverride ? ["--branch", branchOverride] : [];
        try {
          await runStreamingCommand(
            "git",
            [
              "clone",
              "--progress",
              "-c",
              "core.symlinks=false",
              "-c",
              "http.followRedirects=false",
              "--depth",
              "1",
              "--single-branch",
              ...branchArgs,
              "--",
              targetUrl,
              workDir,
            ],
            {
              env: {
                PATH: process.env.PATH || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                GIT_TERMINAL_PROMPT: "0",
                GIT_ALLOW_PROTOCOL: "https",
              },
              timeoutMs: 90_000,
              onLine: (line) => {
                lines.push(line);
                void appendLog(project.id, payload.deploymentId, "clone", "info", line, secrets);
              },
            },
          );
          return { ok: true, output: lines.join("\n") };
        } catch (err) {
          return {
            ok: false,
            output: lines.join("\n"),
            error: err instanceof Error ? err : new Error(String(err)),
          };
        }
      };

      let activeCloneUrl = cloneUrl;
      let resolvedBranch = project.branch;
      let cloneResult = await runGitClone(activeCloneUrl, project.branch);
      if (!cloneResult.ok) {
        if (usedGithubToken && isGitAuthFailure(cloneResult.output)) {
          let retriedWithRefresh = false;
          if (ownerRow) {
            const refreshed = await refreshGithubOAuthTokenForUser(ownerRow.id);
            if (refreshed?.accessToken) {
              secrets.push(refreshed.accessToken);
              activeCloneUrl = buildGithubAuthCloneUrl(project.repoUrl, refreshed.accessToken);
              fs.rmSync(workDir, { recursive: true, force: true });
              fs.mkdirSync(workDir, { recursive: true });
              await appendLog(
                project.id,
                payload.deploymentId,
                "clone",
                "warn",
                "GitHub OAuth token expired — refreshed token, retrying clone...",
                secrets,
              );
              cloneResult = await runGitClone(activeCloneUrl, project.branch);
              retriedWithRefresh = true;
            }
          }

          if (!cloneResult.ok && (!retriedWithRefresh || isGitAuthFailure(cloneResult.output))) {
            activeCloneUrl = project.repoUrl;
            fs.rmSync(workDir, { recursive: true, force: true });
            fs.mkdirSync(workDir, { recursive: true });
            await appendLog(
              project.id,
              payload.deploymentId,
              "clone",
              "warn",
              "GitHub OAuth token rejected — retrying unauthenticated clone (public repository fallback)...",
              secrets,
            );
            cloneResult = await runGitClone(activeCloneUrl, project.branch);
            if (!cloneResult.ok && !isGitBranchNotFound(cloneResult.output)) {
              throw new Error(
                'GitHub authentication failed: your GitHub token expired or was revoked. Open SparrowX Deploy, click "Reconnect GitHub", and redeploy.',
              );
            }
          } else if (!cloneResult.ok && !isGitBranchNotFound(cloneResult.output)) {
            throw cloneResult.error ?? new Error("git clone failed");
          }
        } else if (!usedGithubToken && isGithubHttpsRepo && isGitAuthFailure(cloneResult.output)) {
          throw new Error(
            "Repository requires GitHub authentication. Connect GitHub in SparrowX Deploy to deploy private repositories.",
          );
        } else if (!isGitBranchNotFound(cloneResult.output)) {
          throw cloneResult.error ?? new Error("git clone failed");
        }
      }

      if (!cloneResult.ok && isGitBranchNotFound(cloneResult.output)) {
        fs.rmSync(workDir, { recursive: true, force: true });
        fs.mkdirSync(workDir, { recursive: true });
        await appendLog(
          project.id,
          payload.deploymentId,
          "clone",
          "warn",
          `Branch '${project.branch}' not found — automatically cloning repository default branch...`,
          secrets,
        );
        cloneResult = await runGitClone(activeCloneUrl, null);
        if (!cloneResult.ok) {
          throw cloneResult.error ?? new Error("git clone failed on default branch");
        }
        const { stdout: branchOut } = await execFileAsync(
          "git",
          ["rev-parse", "--abbrev-ref", "HEAD"],
          { cwd: workDir, timeout: 5000 },
        ).catch(() => ({ stdout: "" }));
        const detectedBranch = branchOut.trim();
        if (detectedBranch && detectedBranch !== "HEAD") {
          resolvedBranch = detectedBranch;
          await appendLog(
            project.id,
            payload.deploymentId,
            "clone",
            "info",
            `Auto-selected default branch '${resolvedBranch}'.`,
            secrets,
          );
        }
      }

      const { stdout: metaOut } = await execFileAsync(
        "git",
        ["log", "-1", "--format=%h|%an|%s"],
        { cwd: workDir, timeout: 5000 },
      );
      const [commitSha = "", commitAuthor = "", commitMessage = ""] = metaOut.trim().split("|");

      await appendLog(
        project.id,
        payload.deploymentId,
        "clone",
        "success",
        `Checked out ${commitSha || "HEAD"} by ${commitAuthor || "git"} — "${commitMessage || "push"}"`,
        secrets,
      );

      const relRoot = (project.rootDir || ".").replace(/^\/+/, "");
      const realWorkDir = fs.realpathSync(workDir);
      const candidateBuildDir = path.resolve(realWorkDir, relRoot);
      if (
        candidateBuildDir !== realWorkDir &&
        !candidateBuildDir.startsWith(realWorkDir + path.sep)
      ) {
        throw new Error("Root directory escaped build workspace.");
      }
      // Security (C-2): Resolve realpath AFTER clone and verify containment strictly inside realWorkDir
      const realBuildDir = fs.realpathSync(candidateBuildDir);
      if (realBuildDir !== realWorkDir && !realBuildDir.startsWith(realWorkDir + path.sep)) {
        throw new Error("Resolved root directory symlink escaped build workspace.");
      }
      const buildDir = realBuildDir;

      const imageTag = `sparrowx/${project.id.toLowerCase()}:${payload.deploymentId.toLowerCase()}`;
      const plan = detectSmartAppPlan(buildDir, {
        framework: project.framework,
        buildCommand: project.buildCommand,
        startCommand: project.startCommand,
        port: project.port,
      });
      const appBuildDir = plan.appDir;

      // Pre-build security abuse scan (blocks miners, reverse shells, DDoS flooders)
      const abuseSamples: string[] = [project.buildCommand || "", project.startCommand || ""];
      for (const rel of ["package.json", "Dockerfile"]) {
        const fp = path.join(appBuildDir, rel);
        if (fs.existsSync(fp)) {
          try {
            abuseSamples.push(fs.readFileSync(fp, "utf8").slice(0, 65_536));
          } catch {
            // ignore unreadable file
          }
        }
      }
      const abuseCheck = scanDeployAbuseSignatures(abuseSamples.join("\n"));
      if (abuseCheck.blocked) {
        const msg = `SECURITY_ABUSE_BLOCKED: ${abuseCheck.reason || "Prohibited payload detected"}`;
        await appendLog(project.id, payload.deploymentId, "build", "error", msg, secrets);
        throw new Error(msg);
      }

      await appendLog(
        project.id,
        payload.deploymentId,
        "build",
        "info",
        `Smart Inspector detected: ${plan.label} (${plan.packageManager} · strategy: ${plan.strategySummary} · port ${plan.port}${plan.subDirLabel !== "." ? ` · subdir: ${plan.subDirLabel}` : ""})`,
        secrets,
      );

      const useUserDockerfile = project.buildMethod === "dockerfile" || plan.hasDockerfile;
      const autoDockerfile = path.join(appBuildDir, ".Dockerfile.sparrowx");
      const capturedBuildLines: string[] = [];
      const captureLine = (line: string) => {
        capturedBuildLines.push(line);
        if (capturedBuildLines.length > 80) capturedBuildLines.shift();
      };

      const removeAutoDockerfileSymlink = () => {
        try {
          const st = fs.lstatSync(autoDockerfile);
          if (st.isSymbolicLink()) fs.unlinkSync(autoDockerfile);
        } catch {
          // File does not exist yet
        }
      };

      const runBuildCommand = async (args: string[], cmd = "docker") => {
        await runStreamingCommand(cmd, args, {
          env: {
            PATH: process.env.PATH || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
            DOCKER_BUILDKIT: "1",
          },
          timeoutMs: 360_000,
          onLine: (line) => {
            captureLine(line);
            void appendLog(project.id, payload.deploymentId, "build", "info", line, secrets);
          },
        });
      };

      let usedUserDockerfile = false;
      try {
        if (useUserDockerfile) {
          usedUserDockerfile = true;
          await appendLog(
            project.id,
            payload.deploymentId,
            "build",
            "info",
            `Building OCI image ${imageTag} with Docker BuildKit (Dockerfile)...`,
            secrets,
          );
          await runBuildCommand([
            "build",
            "--progress=plain",
            "--build-arg",
            "BUILDKIT_INLINE_CACHE=1",
            "-t",
            imageTag,
            appBuildDir,
          ]);
        } else {
          await appendLog(
            project.id,
            payload.deploymentId,
            "build",
            "info",
            `Building OCI image ${imageTag} with SparrowX Smart Zero-Config (BuildKit)...`,
            secrets,
          );
          removeAutoDockerfileSymlink();
          fs.writeFileSync(autoDockerfile, synthesizeSmartDockerfile(plan), "utf8");
          await runBuildCommand([
            "build",
            "--progress=plain",
            "--build-arg",
            "BUILDKIT_INLINE_CACHE=1",
            "-f",
            autoDockerfile,
            "-t",
            imageTag,
            appBuildDir,
          ]);
        }
      } catch (firstBuildErr) {
        let lastBuildErr: unknown = firstBuildErr;
        let appliedFixes: Record<string, boolean | undefined> = {};
        let succeeded = false;

        for (let pass = 1; pass <= 2; pass++) {
          const autoFix = diagnoseAndPlanBuildAutoFix(capturedBuildLines, plan, {
            usedUserDockerfile: usedUserDockerfile && pass === 1,
            alreadyApplied: appliedFixes,
          });
          if (!autoFix) break;
          appliedFixes = { ...autoFix.fixes };
          await appendLog(
            project.id,
            payload.deploymentId,
            "build",
            "warn",
            `Auto-Fix pass ${pass}: ${autoFix.reason} — applying fix & rebuilding automatically...`,
            secrets,
          );
          removeAutoDockerfileSymlink();
          fs.writeFileSync(autoDockerfile, synthesizeSmartDockerfile(plan, autoFix.fixes), "utf8");
          capturedBuildLines.length = 0;
          try {
            await runBuildCommand([
              "build",
              "--progress=plain",
              "--build-arg",
              "BUILDKIT_INLINE_CACHE=1",
              "-f",
              autoDockerfile,
              "-t",
              imageTag,
              appBuildDir,
            ]);
            succeeded = true;
            break;
          } catch (retryErr) {
            lastBuildErr = retryErr;
          }
        }

        if (!succeeded) {
          throw lastBuildErr;
        }
      }

      // Check cancellation right before live blue-green cutover
      if (await isDeploymentCancelled(payload.deploymentId)) {
        await appendLog(
          project.id,
          payload.deploymentId,
          "route",
          "warn",
          "Cutover skipped — deployment was cancelled.",
          secrets,
        );
        return;
      }

      const projectForRun =
        plan.port !== project.port ? { ...project, port: plan.port } : project;
      const { containerName } = await startBlueGreenContainer({
        project: projectForRun,
        deploymentId: payload.deploymentId,
        imageTag,
        domains: activeDomains,
        envEntries,
        secrets,
      });

      const durationMs = Date.now() - startedAt;
      await db
        .update(deployDeployments)
        .set({
          status: "Live",
          branch: resolvedBranch,
          commitSha: commitSha || null,
          commitMessage: commitMessage || `Deployed ${resolvedBranch}`,
          commitAuthor: commitAuthor || null,
          imageTag,
          containerName,
          durationMs,
          finishedAt: new Date(),
        })
        .where(eq(deployDeployments.id, payload.deploymentId));

      await db
        .update(deployProjects)
        .set({
          status: "Ready",
          branch: resolvedBranch,
          framework: plan.framework,
          port: plan.port,
          commitSha: commitSha || null,
          commitMessage: commitMessage || `Deployed ${resolvedBranch}`,
          activeDeploymentId: payload.deploymentId,
          activeContainerName: containerName,
          activeImageTag: imageTag,
          lastDeployedAt: new Date(),
        })
        .where(eq(deployProjects.id, project.id));

      await appendLog(
        project.id,
        payload.deploymentId,
        "route",
        "success",
        `Ready! Your live HTTPS website is live at https://${defaultProjectDomain} in ${(durationMs / 1000).toFixed(1)}s (WAF + Auto-SSL + Visitor Analytics active).${activeDomains.length > 1 ? ` Custom domains: ${activeDomains.slice(1).join(", ")}` : ""}`,
        secrets,
      );
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  } catch (err) {
    if (await isDeploymentCancelled(payload.deploymentId)) {
      return;
    }
    const durationMs = Date.now() - startedAt;
    const errMsg = err instanceof Error ? err.message : "Build pipeline failed";
    await appendLog(project.id, payload.deploymentId, "build", "error", errMsg, secrets);
    await db
      .update(deployDeployments)
      .set({
        status: "Failed",
        errorMessage: redactSecretsFromLog(errMsg, secrets),
        durationMs,
        finishedAt: new Date(),
      })
      .where(eq(deployDeployments.id, payload.deploymentId));
    await db
      .update(deployProjects)
      .set({ status: project.activeContainerName ? "Ready" : "Failed" })
      .where(eq(deployProjects.id, project.id));
    throw err;
  }
}

// Start standalone BullMQ worker when executed directly via `tsx worker/deploy-worker.ts`
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join("worker", "deploy-worker.ts"));

if (isDirectRun) {
  const loadWorkerSwitchState = (): { deployEnabled: boolean; aiEnabled: boolean; gameEnabled: boolean } => {
    try {
      const cfgPath = path.resolve(process.cwd(), "services.config.json");
      const raw = fs.readFileSync(cfgPath, "utf8");
      const parsed = JSON.parse(raw) as { services?: Record<string, { status?: string }> };
      const isOn = (key: string) =>
        (parsed.services?.[key]?.status ?? "enabled").trim().toLowerCase() === "enabled";
      return {
        deployEnabled: isOn("deploy"),
        aiEnabled: isOn("ai"),
        gameEnabled: isOn("game"),
      };
    } catch {
      return { deployEnabled: true, aiEnabled: true, gameEnabled: true };
    }
  };

  const { deployEnabled, aiEnabled, gameEnabled } = loadWorkerSwitchState();
  console.log(
    `[sparrowx-worker] Switchboard -> deploy=${deployEnabled} ai=${aiEnabled} game=${gameEnabled}`,
  );
  if (!deployEnabled && !aiEnabled && !gameEnabled) {
    console.log(
      "[sparrowx-worker] All worker-backed services are disabled/retired — exiting cleanly to save resources.",
    );
    process.exit(0);
  }

  const redisUrl = process.env.REDIS_URL?.trim() || "redis://127.0.0.1:6379";
  let connection: IORedis | null = null;
  let worker: Worker<DeployJobPayload> | null = null;

  if (deployEnabled) {
    connection = new IORedis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });

    worker = new Worker<DeployJobPayload>(
      DEPLOY_QUEUE_NAME,
      async (job) => {
        await processDeployJob(job.data);
      },
      {
        connection,
        concurrency: Number(process.env.SPARROWX_WORKER_CONCURRENCY || 2),
      },
    );

    worker.on("ready", () => {
      console.log(`[sparrowx-deploy-worker] Listening on BullMQ queue "${DEPLOY_QUEUE_NAME}"`);
      void reconcileStuckDeployments()
        .then((res) => {
          if (res.reconciled > 0) {
            console.log(
              `[sparrowx-deploy-worker] Reconciled ${res.reconciled} stuck Building deployment(s): ${res.deploymentIds.join(", ")}`,
            );
          }
        })
        .catch((err) => {
          console.error(
            "[sparrowx-deploy-worker] Startup reconciliation failed:",
            err instanceof Error ? err.message : err,
          );
        });
    });
    worker.on("failed", (job, err) => {
      console.error(`[sparrowx-deploy-worker] Job ${job?.id} failed:`, err.message);
    });
  } else {
    console.log("[sparrowx-deploy-worker] Skipped deploy queue (deploy is disabled/retired).");
  }

  let aiWorker: Worker | null = null;
  let aiConn: IORedis | null = null;
  const maintenanceTimers: NodeJS.Timeout[] = [];
  let shuttingDown = false;

  const gracefulShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[sparrowx-deploy-worker] Received ${signal} — draining active jobs before exit...`);
    for (const timer of maintenanceTimers) clearInterval(timer);
    const forceTimer = setTimeout(() => {
      console.error("[sparrowx-deploy-worker] Graceful drain timed out after 25s; exiting.");
      process.exit(1);
    }, 25_000);
    if (typeof forceTimer.unref === "function") forceTimer.unref();
    try {
      await Promise.allSettled([
        worker ? worker.close() : Promise.resolve(),
        aiWorker ? aiWorker.close() : Promise.resolve(),
      ]);
      await Promise.allSettled([
        connection ? connection.quit() : Promise.resolve(),
        aiConn ? aiConn.quit() : Promise.resolve(),
      ]);
      console.log("[sparrowx-deploy-worker] Graceful shutdown complete.");
      process.exit(0);
    } catch (err) {
      console.error("[sparrowx-deploy-worker] Error during shutdown:", err instanceof Error ? err.message : err);
      process.exit(1);
    }
  };
  process.on("SIGTERM", () => void gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => void gracefulShutdown("SIGINT"));

  // Register dedicated SparrowX AI Runtime BullMQ worker (real Docker containers + Auto-SSL)
  const startAiRuntimeWorker = async () => {
    try {
      const { AI_RUNTIME_QUEUE_NAME } = await import("../src/services/ai/server/ai-queue.server");
      const { processAiRuntimeJob, syncAllRunningAiContainerStats } = await import(
        "./ai-runtime-worker"
      );
      aiConn = new IORedis(redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
      });
      aiWorker = new Worker(
        AI_RUNTIME_QUEUE_NAME,
        async (job) => {
          await processAiRuntimeJob(job.data);
        },
        {
          connection: aiConn,
          concurrency: 2,
        },
      );
      aiWorker.on("ready", () => {
        console.log(`[sparrowx-ai-worker] Listening on BullMQ queue "${AI_RUNTIME_QUEUE_NAME}"`);
      });
      aiWorker.on("failed", (job, err) => {
        console.error(`[sparrowx-ai-worker] Job ${job?.id} failed:`, err.message);
      });

      // Sample real `docker stats` every 60 seconds for live AI containers
      const statsTimer = setInterval(() => {
        void syncAllRunningAiContainerStats().catch(() => {});
      }, 60_000);
      statsTimer.unref();
      maintenanceTimers.push(statsTimer);
    } catch (err) {
      console.error(
        "[sparrowx-ai-worker] Failed to initialize AI runtime worker:",
        err instanceof Error ? err.message : err,
      );
    }
  };
  if (aiEnabled) {
    void startAiRuntimeWorker();
  } else {
    console.log("[sparrowx-ai-worker] Skipped AI runtime queue (ai is disabled/retired).");
  }

  // Scheduled maintenance loops (Redis NX lock prevents duplicate runs across replicas)
  const startMaintenanceLoops = async () => {
    try {
      const { acquireRedisLock } = await import("../src/services/platform/server/redis-rate-limit.server");
      const { runFreeHostingLifecycleSweep } = await import("../src/services/game/server/free-hosting.server");
      const { runPteroSecurityAuditScan } = await import("../src/services/game/server/ptero-security-auditor.server");

      // Hourly free-hosting expire -> suspend -> grace delete lifecycle sweep (fail-closed lock)
      const freeTimer = setInterval(async () => {
        try {
          const locked = await acquireRedisLock("spx:lock:free-lifecycle", 55 * 60, {
            failClosed: true,
          });
          if (!locked) return;
          const res = await runFreeHostingLifecycleSweep();
          if (res.suspendedExpired || res.suspendedDiscord || res.deletedPastGrace || res.discordFlagged) {
            console.log("[sparrowx-maintenance] Free hosting lifecycle sweep:", res);
          }
        } catch (err) {
          console.error("[sparrowx-maintenance] Free hosting sweep error:", err instanceof Error ? err.message : err);
        }
      }, 60 * 60 * 1000);
      freeTimer.unref();
      maintenanceTimers.push(freeTimer);

      // 5-minute Pterodactyl real-time security audit scan (fail-closed lock)
      const secTimer = setInterval(async () => {
        try {
          const locked = await acquireRedisLock("spx:lock:ptero-sec-scan", 4 * 60, {
            failClosed: true,
          });
          if (!locked) return;
          const res = await runPteroSecurityAuditScan({ dryRun: false });
          if (res.findingsCount > 0) {
            console.log(
              `[sparrowx-security-auditor] Scanned ${res.scannedServers} servers, ${res.findingsCount} findings, ${res.actionsTaken} actions`,
            );
          }
        } catch (err) {
          console.error("[sparrowx-security-auditor] Scan error:", err instanceof Error ? err.message : err);
        }
      }, 5 * 60 * 1000);
      secTimer.unref();
      maintenanceTimers.push(secTimer);

      console.log("[sparrowx-maintenance] Scheduled Free Hosting lifecycle (1h) & Ptero Security Audit (5m)");
    } catch (err) {
      console.error(
        "[sparrowx-maintenance] Failed to start maintenance loops:",
        err instanceof Error ? err.message : err,
      );
    }
  };
  if (gameEnabled) {
    void startMaintenanceLoops().catch((err) => {
      console.error("[sparrowx-maintenance] Unhandled startup error:", err instanceof Error ? err.message : err);
    });
  } else {
    console.log("[sparrowx-maintenance] Skipped game/free-hosting maintenance loops (game is disabled/retired).");
  }
}
