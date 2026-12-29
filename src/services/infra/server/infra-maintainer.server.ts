import path from "node:path";
import { env } from "@/services/platform/server/config.server";
import { atomicWriteSecureFile, readOrHealJsonFile } from "@/services/platform/server/self-care.server";
import {
  getOvhConnectionHealth,
  listOvhTunnelIps,
  reconcilePoolRegionsByGeo,
  releaseOvhTunnelIp,
  syncOvhApiAdditionalIps,
  type OvhConnectionHealth,
} from "@/services/infra/server/ovh-ip-pool.server";
import {
  drainAwaitingIpServers,
  getProxmoxConnectionHealth,
  listManagedInfraServers,
  probeProxmoxClusterHealth,
  recoverRunningFailedSshServers,
  type ProxmoxConnectionHealth,
} from "@/services/infra/server/proxmox.server";

export type InfraMaintainerState = "idle" | "running" | "degraded" | "paused";

export interface InfraMaintainerActionEntry {
  ts: string;
  phase: string;
  message: string;
  level: "info" | "fix" | "warn";
}

export interface InfraMaintainerStatus {
  started: boolean;
  running: boolean;
  state: InfraMaintainerState;
  intervalMs: number;
  lastRunAt?: string | undefined;
  lastSuccessAt?: string | undefined;
  nextRunAt?: string | undefined;
  lastTrigger?: "startup" | "scheduled" | "manual" | undefined;
  totalRuns: number;
  totalFixes: number;
  consecutiveErrors: number;
  lastError?: string | undefined;
  proxmoxHealth: ProxmoxConnectionHealth;
  ovhHealth: OvhConnectionHealth;
  recentActions: InfraMaintainerActionEntry[];
}

export interface InfraMaintainerCycleResult {
  ok: boolean;
  actions: string[];
  geoAdaptedCount: number;
  syncedCount: number;
  releasedOrphans: number;
  autoDeployTriggered: number;
  triggeredServerIds: string[];
  status: InfraMaintainerStatus;
}

interface PersistedMaintainerState {
  paused?: boolean;
  lastRunAt?: string;
  lastSuccessAt?: string;
  lastOvhSyncAt?: string;
  lastTrigger?: "startup" | "scheduled" | "manual";
  totalRuns?: number;
  totalFixes?: number;
  consecutiveErrors?: number;
  lastError?: string;
  recentActions?: InfraMaintainerActionEntry[];
}

interface MaintainerRuntime {
  started: boolean;
  paused: boolean;
  inFlight: boolean;
  inFlightStartedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  lastRunAt?: string | undefined;
  lastSuccessAt?: string | undefined;
  lastOvhSyncAt: number;
  nextRunAt?: string | undefined;
  lastTrigger?: "startup" | "scheduled" | "manual" | undefined;
  totalRuns: number;
  totalFixes: number;
  consecutiveErrors: number;
  lastError?: string | undefined;
  recentActions: InfraMaintainerActionEntry[];
  hydrated: boolean;
}

const DEFAULT_INTERVAL_MS = 3 * 60_000;
const INITIAL_DELAY_MS = 20_000;
const OVH_SYNC_MIN_GAP_MS = 5 * 60_000;
const STALE_LOCK_MS = 90_000;
const PHASE_TIMEOUT_MS = 25_000;
const MAX_RECENT_ACTIONS = 30;

declare global {
  // eslint-disable-next-line no-var
  var __sparrowxInfraMaintainer: MaintainerRuntime | undefined;
}

function getRuntime(): MaintainerRuntime {
  if (!globalThis.__sparrowxInfraMaintainer) {
    globalThis.__sparrowxInfraMaintainer = {
      started: false,
      paused: false,
      inFlight: false,
      inFlightStartedAt: 0,
      timer: null,
      lastOvhSyncAt: 0,
      totalRuns: 0,
      totalFixes: 0,
      consecutiveErrors: 0,
      recentActions: [],
      hydrated: false,
    };
  }
  return globalThis.__sparrowxInfraMaintainer;
}

function getStateFilePath(): string {
  const dir = env("SPARROWX_DATA_DIR") || path.join(process.cwd(), "data");
  return path.join(dir, "infra-maintainer-state.json");
}

function resolveIntervalMs(): number {
  const raw = Number(env("SPARROWX_MAINTAINER_INTERVAL_MS") || DEFAULT_INTERVAL_MS);
  if (!Number.isFinite(raw)) return DEFAULT_INTERVAL_MS;
  return Math.max(30_000, Math.min(30 * 60_000, Math.round(raw)));
}

function hydrateState(rt: MaintainerRuntime): void {
  if (rt.hydrated) return;
  rt.hydrated = true;
  try {
    const res = readOrHealJsonFile<PersistedMaintainerState>(getStateFilePath(), () => ({}));
    const d = res.data || {};
    if (typeof d.paused === "boolean") rt.paused = d.paused;
    if (typeof d.lastRunAt === "string") rt.lastRunAt = d.lastRunAt;
    if (typeof d.lastSuccessAt === "string") rt.lastSuccessAt = d.lastSuccessAt;
    if (typeof d.lastOvhSyncAt === "string") {
      const parsed = Date.parse(d.lastOvhSyncAt);
      if (Number.isFinite(parsed)) rt.lastOvhSyncAt = parsed;
    }
    if (d.lastTrigger === "startup" || d.lastTrigger === "scheduled" || d.lastTrigger === "manual") {
      rt.lastTrigger = d.lastTrigger;
    }
    if (typeof d.totalRuns === "number" && Number.isFinite(d.totalRuns)) rt.totalRuns = d.totalRuns;
    if (typeof d.totalFixes === "number" && Number.isFinite(d.totalFixes)) rt.totalFixes = d.totalFixes;
    if (typeof d.consecutiveErrors === "number" && Number.isFinite(d.consecutiveErrors)) {
      rt.consecutiveErrors = d.consecutiveErrors;
    }
    if (typeof d.lastError === "string") rt.lastError = d.lastError;
    if (Array.isArray(d.recentActions)) {
      rt.recentActions = d.recentActions.slice(-MAX_RECENT_ACTIONS);
    }
  } catch {
    // Non-fatal: start fresh in memory
  }
}

function persistState(rt: MaintainerRuntime): void {
  if (process.env.VITEST || process.env.NODE_ENV === "test") return;
  try {
    const payload: PersistedMaintainerState = {
      paused: rt.paused,
      ...(rt.lastRunAt ? { lastRunAt: rt.lastRunAt } : {}),
      ...(rt.lastSuccessAt ? { lastSuccessAt: rt.lastSuccessAt } : {}),
      ...(rt.lastOvhSyncAt > 0 ? { lastOvhSyncAt: new Date(rt.lastOvhSyncAt).toISOString() } : {}),
      ...(rt.lastTrigger ? { lastTrigger: rt.lastTrigger } : {}),
      totalRuns: rt.totalRuns,
      totalFixes: rt.totalFixes,
      consecutiveErrors: rt.consecutiveErrors,
      ...(rt.lastError ? { lastError: rt.lastError } : {}),
      recentActions: rt.recentActions.slice(-MAX_RECENT_ACTIONS),
    };
    atomicWriteSecureFile(getStateFilePath(), JSON.stringify(payload, null, 2));
  } catch {
    // Never interrupt maintainer loop on persistence error
  }
}

function pushAction(
  rt: MaintainerRuntime,
  actions: string[],
  phase: string,
  message: string,
  level: "info" | "fix" | "warn" = "info",
): void {
  const clean = message.slice(0, 260);
  actions.push(clean);
  rt.recentActions.push({
    ts: new Date().toISOString(),
    phase,
    message: clean,
    level,
  });
  if (rt.recentActions.length > MAX_RECENT_ACTIONS) {
    rt.recentActions.splice(0, rt.recentActions.length - MAX_RECENT_ACTIONS);
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function getInfraMaintainerStatus(): InfraMaintainerStatus {
  const rt = getRuntime();
  hydrateState(rt);
  const proxmoxHealth = getProxmoxConnectionHealth();
  const ovhHealth = getOvhConnectionHealth();
  const state: InfraMaintainerState = rt.paused
    ? "paused"
    : rt.inFlight
      ? "running"
      : rt.consecutiveErrors > 0 || proxmoxHealth.state === "degraded" || ovhHealth.state === "degraded"
        ? "degraded"
        : "idle";

  return {
    started: rt.started,
    running: rt.inFlight,
    state,
    intervalMs: resolveIntervalMs(),
    ...(rt.lastRunAt ? { lastRunAt: rt.lastRunAt } : {}),
    ...(rt.lastSuccessAt ? { lastSuccessAt: rt.lastSuccessAt } : {}),
    ...(rt.nextRunAt ? { nextRunAt: rt.nextRunAt } : {}),
    ...(rt.lastTrigger ? { lastTrigger: rt.lastTrigger } : {}),
    totalRuns: rt.totalRuns,
    totalFixes: rt.totalFixes,
    consecutiveErrors: rt.consecutiveErrors,
    ...(rt.lastError ? { lastError: rt.lastError } : {}),
    proxmoxHealth,
    ovhHealth,
    recentActions: rt.recentActions.slice(-MAX_RECENT_ACTIONS),
  };
}

export async function runInfraMaintainerCycle(opts?: {
  trigger?: "startup" | "scheduled" | "manual";
  forceAdoptCrossRegion?: boolean;
  syncOvh?: boolean;
}): Promise<InfraMaintainerCycleResult> {
  const rt = getRuntime();
  hydrateState(rt);
  const trigger = opts?.trigger || "manual";
  const actions: string[] = [];
  let geoAdaptedCount = 0;
  let syncedCount = 0;
  let releasedOrphans = 0;
  let autoDeployTriggered = 0;
  let triggeredServerIds: string[] = [];
  let hadFatalError = false;
  let cycleError: string | undefined;

  // Stale-lock self-recovery so the maintainer can NEVER wedge permanently.
  if (rt.inFlight) {
    if (Date.now() - rt.inFlightStartedAt > STALE_LOCK_MS) {
      pushAction(rt, actions, "watchdog", "Recovered stale maintainer lock (>90s) and resumed cycle.", "warn");
      rt.inFlight = false;
    } else {
      pushAction(rt, actions, "watchdog", "Maintainer cycle is already running — skipping overlapping run.", "info");
      return {
        ok: true,
        actions,
        geoAdaptedCount: 0,
        syncedCount: 0,
        releasedOrphans: 0,
        autoDeployTriggered: 0,
        triggeredServerIds: [],
        status: getInfraMaintainerStatus(),
      };
    }
  }

  rt.inFlight = true;
  rt.inFlightStartedAt = Date.now();
  rt.lastTrigger = trigger;
  rt.lastRunAt = new Date().toISOString();
  rt.totalRuns += 1;

  try {
    // Phase 1: Proxmox VE Link Health Probe
    try {
      const pve = await withTimeout(probeProxmoxClusterHealth(), PHASE_TIMEOUT_MS, "Proxmox health probe");
      if (pve.ok) {
        const nodeInfo = pve.nodes.find((n) => n.node === pve.proxmox.node) || pve.nodes[0];
        pushAction(
          rt,
          actions,
          "proxmox",
          nodeInfo
            ? `Proxmox node ${nodeInfo.node} online (${nodeInfo.maxcpu} vCPU · ${nodeInfo.memUsedGb}/${nodeInfo.maxmemGb} GB RAM).`
            : `Proxmox node ${pve.proxmox.node || "spa"} online.`,
          "info",
        );
      } else if (pve.proxmox.configured) {
        pushAction(rt, actions, "proxmox", `Proxmox probe degraded: ${pve.error || "unreachable"}.`, "warn");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushAction(rt, actions, "proxmox", `Proxmox probe error: ${msg}. Continuing local self-heal.`, "warn");
    }

    // Phase 2: OVHcloud API Sync + GeoIP Auto-Adaptation
    const hasOvhKeys = Boolean(
      (env("OVH_APP_KEY") || "").trim() &&
        (env("OVH_APP_SECRET") || "").trim() &&
        (env("OVH_CONSUMER_KEY") || "").trim(),
    );
    const shouldSyncOvh =
      hasOvhKeys && (opts?.syncOvh === true || Date.now() - rt.lastOvhSyncAt >= OVH_SYNC_MIN_GAP_MS);
    if (shouldSyncOvh) {
      try {
        const syncRes = await withTimeout(
          syncOvhApiAdditionalIps({ region: "auto", adaptRegionByGeo: true, force: true }),
          PHASE_TIMEOUT_MS,
          "OVHcloud API sync",
        );
        rt.lastOvhSyncAt = Date.now();
        if (syncRes.ok) {
          syncedCount = syncRes.added.length;
          geoAdaptedCount += syncRes.geoAdaptedCount;
          if (syncRes.added.length > 0 || syncRes.geoAdaptedCount > 0) {
            rt.totalFixes += syncRes.added.length + syncRes.geoAdaptedCount;
          }
          pushAction(
            rt,
            actions,
            "ovh",
            `OVH API sync (${syncRes.endpointUsed || "auto"}): ${syncRes.discoveredCount} discovered, ${syncRes.added.length} added, ${syncRes.geoAdaptedCount} region-adapted.`,
            syncRes.added.length > 0 || syncRes.geoAdaptedCount > 0 ? "fix" : "info",
          );
        } else {
          pushAction(
            rt,
            actions,
            "ovh",
            `OVH API sync warning: ${syncRes.error || "unreachable"}. Continuing local self-heal.`,
            "warn",
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        pushAction(rt, actions, "ovh", `OVH API sync error: ${msg}. Continuing.`, "warn");
      }
    }

    // GeoIP region alignment on free pool IPs
    try {
      const geoRes = await withTimeout(
        reconcilePoolRegionsByGeo({ includeAssigned: false }),
        PHASE_TIMEOUT_MS,
        "GeoIP region scan",
      );
      geoAdaptedCount += geoRes.updatedCount;
      if (geoRes.updatedCount > 0) {
        rt.totalFixes += geoRes.updatedCount;
        for (const u of geoRes.updates) {
          pushAction(
            rt,
            actions,
            "geoip",
            `GeoIP adapted ${u.publicIpv4}: ${u.previousRegion} → ${u.nextRegion}${u.geoCountryCode ? ` (${u.geoCountryCode}${u.geoCity ? ` · ${u.geoCity}` : ""})` : ""}.`,
            "fix",
          );
        }
      } else if (geoRes.scannedCount > 0 && opts?.trigger === "manual") {
        pushAction(rt, actions, "geoip", `GeoIP scan verified ${geoRes.scannedCount} free IP(s).`, "info");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushAction(rt, actions, "geoip", `GeoIP scan skipped: ${msg}.`, "warn");
    }

    // Phase 3: Orphan & Duplicate IP Pool Self-Healing
    try {
      const { servers: liveServers } = await withTimeout(
        listManagedInfraServers({ reconcileIpAssignments: true }),
        PHASE_TIMEOUT_MS,
        "Server/IP reconciliation",
      );
      const liveById = new Map(liveServers.map((s) => [s.id, s]));
      const liveByIp = new Set(liveServers.map((s) => s.ipv4).filter(Boolean));
      const liveByVmid = new Set(
        liveServers
          .filter((s) => s.subscriptionStatus !== "terminated" && typeof s.vmid === "number" && s.vmid > 0)
          .map((s) => s.vmid),
      );
      const poolEntries = await listOvhTunnelIps();
      for (const entry of poolEntries) {
        if (entry.status !== "assigned") continue;
        const serverMatch = entry.assignedServerId ? liveById.get(entry.assignedServerId) : undefined;
        const isTerminated = serverMatch?.subscriptionStatus === "terminated";
        const stillHeldByLiveVm =
          liveByIp.has(entry.publicIpv4) ||
          (typeof entry.assignedVmid === "number" && liveByVmid.has(entry.assignedVmid));
        if (
          (entry.assignedServerId && !serverMatch && !stillHeldByLiveVm) ||
          (isTerminated && !stillHeldByLiveVm)
        ) {
          const released = await releaseOvhTunnelIp(entry.id);
          if (released) {
            releasedOrphans += 1;
            rt.totalFixes += 1;
            pushAction(
              rt,
              actions,
              "ip-pool",
              `Released orphaned IP ${entry.publicIpv4} back to free pool (${entry.assignedServerId || "missing server"}).`,
              "fix",
            );
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushAction(rt, actions, "ip-pool", `IP pool reconciliation warning: ${msg}.`, "warn");
    }

    // Phase 4: Queued / Stuck VM Auto-Deployment
    try {
      const drain = await withTimeout(
        drainAwaitingIpServers({
          includeFailed: true,
          forceAdoptCrossRegion: Boolean(opts?.forceAdoptCrossRegion),
        }),
        PHASE_TIMEOUT_MS,
        "Queued VM drain",
      );
      if (drain.actions && drain.actions.length > 0) {
        for (const msg of drain.actions) {
          pushAction(rt, actions, "autodeploy", msg, "fix");
        }
      }
      autoDeployTriggered = drain.triggeredIds.length;
      triggeredServerIds = drain.triggeredIds;
      if (autoDeployTriggered > 0) {
        rt.totalFixes += autoDeployTriggered;
        pushAction(
          rt,
          actions,
          "autodeploy",
          `Triggered Proxmox deployment for ${autoDeployTriggered} queued/failed server(s).`,
          "fix",
        );
      } else if (drain.reason && opts?.trigger === "manual") {
        pushAction(rt, actions, "autodeploy", drain.reason, "info");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushAction(rt, actions, "autodeploy", `Queued VM drain error: ${msg}.`, "warn");
    }

    // Phase 5: Running VM SSH Auto-Recovery (clears stale "SSH Setup Needs Attention" once reachable)
    if (!process.env.VITEST && process.env.NODE_ENV !== "test") {
      try {
        const sshRec = await withTimeout(
          recoverRunningFailedSshServers(),
          PHASE_TIMEOUT_MS,
          "Running VM SSH recovery",
        );
        if (sshRec.recoveredIds.length > 0) {
          rt.totalFixes += sshRec.recoveredIds.length;
        }
        for (const msg of sshRec.actions) {
          pushAction(rt, actions, "ssh-heal", msg, sshRec.recoveredIds.length > 0 ? "fix" : "info");
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        pushAction(rt, actions, "ssh-heal", `SSH recovery skipped: ${msg}.`, "warn");
      }
    }

    rt.consecutiveErrors = 0;
    rt.lastError = undefined;
    rt.lastSuccessAt = new Date().toISOString();
  } catch (err) {
    hadFatalError = true;
    cycleError = err instanceof Error ? err.message : String(err);
    rt.consecutiveErrors += 1;
    rt.lastError = cycleError.slice(0, 260);
    pushAction(rt, actions, "watchdog", `Maintainer cycle recovered from error: ${rt.lastError}`, "warn");
  } finally {
    rt.inFlight = false;
    rt.inFlightStartedAt = 0;
    persistState(rt);
  }

  return {
    ok: !hadFatalError,
    actions,
    geoAdaptedCount,
    syncedCount,
    releasedOrphans,
    autoDeployTriggered,
    triggeredServerIds,
    status: getInfraMaintainerStatus(),
  };
}

function scheduleNextTick(delayMs: number): void {
  const rt = getRuntime();
  if (rt.timer) {
    clearTimeout(rt.timer);
    rt.timer = null;
  }
  if (!rt.started || rt.paused) {
    rt.nextRunAt = undefined;
    return;
  }
  rt.nextRunAt = new Date(Date.now() + delayMs).toISOString();
  rt.timer = setTimeout(() => {
    void (async () => {
      try {
        if (!rt.paused) {
          await runInfraMaintainerCycle({
            trigger: "scheduled",
            forceAdoptCrossRegion: false,
            syncOvh: false,
          });
        }
      } catch {
        // Never allow background tick to crash or halt rescheduling
      } finally {
        const base = resolveIntervalMs();
        const backoff =
          rt.consecutiveErrors > 0
            ? Math.min(base * Math.pow(2, Math.min(rt.consecutiveErrors, 2)), 10 * 60_000)
            : base;
        scheduleNextTick(backoff);
      }
    })();
  }, delayMs);
  if (typeof rt.timer.unref === "function") rt.timer.unref();
}

export function startInfraMaintainer(): void {
  if (process.env.VITEST || process.env.NODE_ENV === "test") return;
  if (env("SPARROWX_INFRA_MAINTAINER_ENABLED") === "false") return;
  const rt = getRuntime();
  hydrateState(rt);
  if (rt.started) return;
  rt.started = true;
  if (!rt.paused) {
    scheduleNextTick(INITIAL_DELAY_MS);
  }
}

export function pauseInfraMaintainer(): InfraMaintainerStatus {
  const rt = getRuntime();
  hydrateState(rt);
  rt.paused = true;
  if (rt.timer) {
    clearTimeout(rt.timer);
    rt.timer = null;
  }
  rt.nextRunAt = undefined;
  persistState(rt);
  return getInfraMaintainerStatus();
}

export function resumeInfraMaintainer(): InfraMaintainerStatus {
  const rt = getRuntime();
  hydrateState(rt);
  rt.paused = false;
  if (rt.started) {
    scheduleNextTick(15_000);
  }
  persistState(rt);
  return getInfraMaintainerStatus();
}

export function resetInfraMaintainerForTests(): void {
  const rt = getRuntime();
  if (rt.timer) {
    clearTimeout(rt.timer);
    rt.timer = null;
  }
  rt.started = false;
  rt.paused = false;
  rt.inFlight = false;
  rt.inFlightStartedAt = 0;
  rt.lastRunAt = undefined;
  rt.lastSuccessAt = undefined;
  rt.lastOvhSyncAt = 0;
  rt.nextRunAt = undefined;
  rt.lastTrigger = undefined;
  rt.totalRuns = 0;
  rt.totalFixes = 0;
  rt.consecutiveErrors = 0;
  rt.lastError = undefined;
  rt.recentActions = [];
  rt.hydrated = true;
}

/** Test-only helper to simulate a wedged lock for watchdog recovery assertions. */
export function simulateStaleMaintainerLockForTests(ageMs = 120_000): void {
  const rt = getRuntime();
  rt.inFlight = true;
  rt.inFlightStartedAt = Date.now() - ageMs;
}
