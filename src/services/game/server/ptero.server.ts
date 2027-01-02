// Pterodactyl Application API (and optional Client API for live usage). Server-only.
import { env, freePanelConfig, panelUrl } from "@/services/platform/server/config.server";

export interface PteroTarget {
  baseUrl: string;
  appKey: string;
  clientKey?: string | undefined;
  internalUrl?: string | undefined;
}

export function getPaidPteroTarget(): PteroTarget {
  return {
    baseUrl: panelUrl(),
    appKey: env("PTERO_APPLICATION_API_KEY") ?? "",
    clientKey: env("PTERO_CLIENT_API_KEY") ?? "",
    internalUrl: env("PTERO_INTERNAL_URL")?.replace(/\/+$/, "") || "",
  };
}

export function getFreePteroTarget(): PteroTarget {
  const cfg = freePanelConfig();
  return {
    baseUrl: cfg.url,
    appKey: cfg.appKey,
    clientKey: cfg.clientKey,
    internalUrl: cfg.internalUrl,
  };
}
import type { Plan, ServiceId } from "@/services/platform/lib/services";
import type { EggDetailsView, EggVariableView, ServerConfigView, ServerStatus } from "@/services/game/lib/portal-types";
import {
  assertSafeConsoleCommand,
  assertSafeServerFilePath,
  assertSafeServerFilename,
  assertSafeStartupEnvValue,
  assertValidPteroIdentifier,
  assertValidPteroIntId,
  sanitizePublicErrorMessage,
} from "@/services/security/server/tenant-security.server";

export function formatPteroError(err: unknown): string {
  if (err instanceof PteroError) {
    if (err.status >= 500) {
      return "SparrowX Game Panel is temporarily unavailable. Please retry shortly.";
    }
    try {
      const parsed = JSON.parse(err.body) as {
        errors?: Array<{ code?: string; detail?: string; meta?: { source_field?: string } }>;
      };
      if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
        const details = parsed.errors
          .map((item) => {
            const detail = item.detail?.trim();
            const field = item.meta?.source_field?.trim();
            if (detail && field && !detail.toLowerCase().includes(field.toLowerCase())) {
              return `${field}: ${detail}`;
            }
            return detail || item.code || "";
          })
          .filter(Boolean)
          .map((detail) =>
            sanitizePublicErrorMessage(detail, `Panel rejected request [HTTP ${err.status}].`),
          );
        if (details.length > 0) {
          return `SparrowX Game Panel [${err.status}]: ${details.join(" · ")}`;
        }
      }
    } catch {
      // non-JSON body
    }
    return `SparrowX Game Panel request failed [HTTP ${err.status}].`;
  }
  if (err instanceof Error && /timeout|timed out|abort/i.test(err.name + err.message)) {
    return "SparrowX Game Panel request timed out. Please retry shortly.";
  }
  return "Unable to complete the SparrowX Game Panel request.";
}

export class PteroError extends Error {
  constructor(public status: number, public body: string) {
    super(`SparrowX Game Panel request failed [HTTP ${status}].`);
    this.body = status >= 500 ? "" : body.slice(0, 8192);
    this.name = "PteroError";
  }
}

async function fetchPteroEndpoint(
  path: string,
  init: RequestInit,
  authKey: string,
  apiPrefix: "/api/application" | "/api/client",
  target?: PteroTarget,
): Promise<Response> {
  if (
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("..") ||
    path.includes("\\") ||
    /[\0\r\n@]/.test(path)
  ) {
    throw new Error("Invalid Pterodactyl API path");
  }
  const publicBase = (target?.baseUrl ?? panelUrl()).replace(/\/+$/, "");
  const internalBase = target
    ? (target.internalUrl ?? "").replace(/\/+$/, "")
    : env("PTERO_INTERNAL_URL")?.replace(/\/+$/, "") || "";
  const publicHost = (() => {
    try {
      return new URL(publicBase).host;
    } catch {
      return "game.panel.sparrowx.net";
    }
  })();

  const baseHeaders: Record<string, string> = {
    Authorization: `Bearer ${authKey}`,
    Accept: "Application/vnd.pterodactyl.v1+json",
    "Content-Type": "application/json",
  };

  // Prefer direct internal bridge when configured (avoids OVH Docker hairpin NAT issues)
  if (internalBase) {
    const method = (init.method || "GET").toUpperCase();
    const canSafelyFallback = method === "GET" || method === "HEAD";
    try {
      const res = await fetch(`${internalBase}${apiPrefix}${path}`, {
        ...init,
        headers: {
          ...baseHeaders,
          Host: publicHost,
          "X-Forwarded-Host": publicHost,
          "X-Forwarded-Proto": "https",
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!canSafelyFallback || ![500, 502, 503, 504].includes(res.status)) {
        return res;
      }
    } catch (err) {
      if (!canSafelyFallback) throw err;
      // Fall back to public HTTPS panel URL
    }
  }

  return fetch(`${publicBase}${apiPrefix}${path}`, {
    ...init,
    headers: baseHeaders,
    signal: AbortSignal.timeout(10000),
  });
}

async function app<T>(path: string, init: RequestInit = {}, target?: PteroTarget): Promise<T> {
  const key = target ? target.appKey : env("PTERO_APPLICATION_API_KEY");
  if (!key) throw new Error("PTERO_APPLICATION_API_KEY is not configured");
  const res = await fetchPteroEndpoint(path, init, key, "/api/application", target);
  const text = await res.text();
  if (!res.ok) {
    throw new PteroError(res.status, text);
  }
  if (!text) return null as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new PteroError(502, "Panel returned an invalid JSON response.");
  }
}

type PUser = {
  attributes: {
    id: number;
    username: string;
    email: string;
    first_name: string;
    last_name: string;
    language?: string;
    root_admin?: boolean;
  };
};

export type PteroUserAttributes = PUser["attributes"];

export async function getUserById(userId: number, target?: PteroTarget) {
  const validUserId = assertValidPteroIntId(userId, "userId");
  try {
    const r = await app<PUser>(`/users/${validUserId}`, {}, target);
    return r.attributes ?? null;
  } catch (err) {
    if (err instanceof PteroError && err.status === 404) return null;
    throw err;
  }
}

export async function findUserByEmail(email: string, target?: PteroTarget) {
  const clean = email.trim().toLowerCase();
  const r = await app<{ data: PUser[] }>(`/users?filter[email]=${encodeURIComponent(clean)}`, {}, target);
  const exact = r.data.find((u) => u.attributes.email.trim().toLowerCase() === clean);
  return exact?.attributes ?? null;
}

export async function createUser(
  input: {
    email: string;
    username: string;
    firstName: string;
    password: string;
    rootAdmin?: boolean;
  },
  target?: PteroTarget,
) {
  const cleanEmail = input.email.trim().toLowerCase();
  const cleanFirst = input.firstName.trim().replace(/[^a-zA-Z0-9 ._-]/g, "").slice(0, 50) || "Sparrow";
  let candidateUsername = input.username
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[^a-z0-9]+$/, "")
    .slice(0, 24) || `player_${Math.floor(1000 + Math.random() * 9000)}`;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await app<PUser>(
        `/users`,
        {
          method: "POST",
          body: JSON.stringify({
            email: cleanEmail,
            username: candidateUsername,
            first_name: cleanFirst,
            last_name: "Client",
            password: input.password,
            root_admin: Boolean(input.rootAdmin),
          }),
        },
        target,
      );
      return r.attributes;
    } catch (err) {
      if (err instanceof PteroError && err.status === 422) {
        // If email already exists in Pterodactyl, return the existing account cleanly
        if (/email/i.test(err.body) && /taken|already|exists/i.test(err.body)) {
          const existing = await findUserByEmail(cleanEmail, target).catch(() => null);
          if (existing) {
            if (
              input.rootAdmin !== undefined &&
              Boolean(existing.root_admin) !== Boolean(input.rootAdmin)
            ) {
              return await setUserRootAdmin(existing.id, Boolean(input.rootAdmin), existing, target).catch(
                () => existing,
              );
            }
            return existing;
          }
        }
        // If username collided or failed format, retry with a unique suffix
        const randHex = Array.from(crypto.getRandomValues(new Uint8Array(2)), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join("");
        candidateUsername = `${candidateUsername.slice(0, 18).replace(/[^a-z0-9]+$/, "") || "player"}_${randHex}`;
        if (attempt < 2) continue;
      }
      throw err;
    }
  }
  throw new Error("Unable to provision Pterodactyl user after username retries.");
}

export async function setUserPassword(userId: number, password: string, target?: PteroTarget) {
  const validUserId = assertValidPteroIntId(userId, "userId");
  const u = (await app<PUser>(`/users/${validUserId}`, {}, target)).attributes;
  const updated = await app<PUser>(
    `/users/${validUserId}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        email: u.email,
        username: u.username,
        first_name: u.first_name?.trim() || "Sparrow",
        last_name: u.last_name?.trim() || "Client",
        language: u.language || "en",
        root_admin: Boolean(u.root_admin),
        password,
      }),
    },
    target,
  );
  return updated?.attributes ?? u;
}

export async function setUserRootAdmin(
  userId: number,
  rootAdmin: boolean,
  existingUser?: PteroUserAttributes | null,
  target?: PteroTarget,
): Promise<PteroUserAttributes> {
  const validUserId = assertValidPteroIntId(userId, "userId");
  const u = existingUser ?? (await app<PUser>(`/users/${validUserId}`, {}, target)).attributes;
  const desired = Boolean(rootAdmin);
  if (Boolean(u.root_admin) === desired) {
    return u;
  }
  const updated = await app<PUser>(
    `/users/${validUserId}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        email: u.email,
        username: u.username,
        first_name: u.first_name?.trim() || "Sparrow",
        last_name: u.last_name?.trim() || "Client",
        language: u.language || "en",
        root_admin: desired,
      }),
    },
    target,
  );
  return updated?.attributes ?? { ...u, root_admin: desired };
}

export async function deleteServer(serverId: number, target?: PteroTarget): Promise<void> {
  const validServerId = assertValidPteroIntId(serverId, "serverId");
  await app(`/servers/${validServerId}`, { method: "DELETE" }, target);
}

/**
 * Kills any active container process (best-effort) and force-deletes the server,
 * container, and volumes from Pterodactyl even if Wings is wedged or unresponsive.
 */
export async function forceDeleteServer(
  serverId: number,
  identifier?: string | null,
  target?: PteroTarget,
): Promise<void> {
  const validServerId = assertValidPteroIntId(serverId, "serverId");
  const hasClientKey = target ? Boolean(target.clientKey) : Boolean(env("PTERO_CLIENT_API_KEY"));
  if (identifier && hasClientKey) {
    await sendServerPowerSignal(identifier, "kill", target).catch(() => {});
  }
  try {
    await app(`/servers/${validServerId}/force`, { method: "DELETE" }, target);
  } catch (err) {
    if (err instanceof PteroError && (err.status === 404 || err.status === 405)) {
      await deleteServer(validServerId, target);
      return;
    }
    throw err;
  }
}

export async function suspendServer(serverId: number, target?: PteroTarget): Promise<void> {
  const validServerId = assertValidPteroIntId(serverId, "serverId");
  await app(`/servers/${validServerId}/suspend`, { method: "POST" }, target);
}

export async function unsuspendServer(serverId: number, target?: PteroTarget): Promise<void> {
  const validServerId = assertValidPteroIntId(serverId, "serverId");
  await app(`/servers/${validServerId}/unsuspend`, { method: "POST" }, target);
}

export async function updateServerBuildLimits(
  serverId: number,
  limits: { memoryMb: number; cpuPercent: number; diskGb: number },
): Promise<void> {
  const validServerId = assertValidPteroIntId(serverId, "serverId");
  const srv = await app<PServer>(`/servers/${validServerId}`);
  const a = srv.attributes;
  if (!a.allocation) {
    throw new Error("Could not resolve primary Pterodactyl allocation ID for build resize.");
  }
  await app(`/servers/${validServerId}/build`, {
    method: "PATCH",
    body: JSON.stringify({
      allocation: a.allocation,
      memory: limits.memoryMb,
      swap: a.limits.swap ?? 0,
      disk: limits.diskGb * 1024,
      io: a.limits.io ?? 500,
      cpu: limits.cpuPercent,
      feature_limits: {
        databases: a.feature_limits?.databases ?? 1,
        allocations: a.feature_limits?.allocations ?? 1,
        backups: a.feature_limits?.backups ?? 2,
      },
    }),
  });
}

/** Egg per service, from env "PTERO_EGG_FIVEM" etc. formatted as "nestId:eggId". */
export function resolveDefaultEggForService(service: ServiceId): { nest: number; egg: number } | null {
  const raw = env(`PTERO_EGG_${service.toUpperCase()}`);
  const m = raw?.match(/^(\d+):(\d+)$/);
  if (!m) return null;
  return { nest: Number(m[1]), egg: Number(m[2]) };
}

type PteroNestWithEggs = {
  attributes: {
    id: number;
    name: string;
    relationships?: {
      eggs?: {
        data: Array<{
          attributes: {
            id: number;
            nest: number;
            name: string;
            description?: string | null;
            docker_image?: string | null;
          };
        }>;
      };
    };
  };
};

export interface LivePteroEggSummary {
  nest: number;
  egg: number;
  nestName: string;
  eggName: string;
  description?: string | undefined;
  dockerImage?: string | undefined;
}

const cachedLiveEggsByPanel = new Map<string, { at: number; items: LivePteroEggSummary[] }>();
let cachedLiveLocations: { at: number; ids: number[] } | null = null;
const PTERO_DISCOVERY_TTL_MS = 5 * 60 * 1000;

export function resetPteroDiscoveryCacheForTests(): void {
  cachedLiveEggsByPanel.clear();
  cachedLiveLocations = null;
}

const SERVICE_EGG_PATTERNS: Record<ServiceId, RegExp[]> = {
  fivem: [/\bfivem\b/i, /txadmin/i, /\bcfx\b/i, /\bredm\b|alt:?v/i],
  samp: [/open\.?mp/i, /\bsa-?mp\b|san\s*andreas/i, /\bmta\b/i],
  minecraft: [/\bpaper\b/i, /\bpurpur\b/i, /\bspigot\b/i, /vanilla.*minecraft|\bminecraft\b/i],
  discord: [/node\.?js|discord\.?js/i, /python|discord\.?py/i, /discord|lavalink|\bbot\b/i, /generic/i],
};

type PteroEggAttr = {
  id: number;
  nest?: number | null;
  name: string;
  description?: string | null;
  docker_image?: string | null;
};

export async function listLiveEggsCached(target?: PteroTarget): Promise<LivePteroEggSummary[]> {
  const cacheKey = (target?.baseUrl ?? panelUrl()).replace(/\/+$/, "");
  const cachedLiveEggs = cachedLiveEggsByPanel.get(cacheKey);
  if (cachedLiveEggs && Date.now() - cachedLiveEggs.at < PTERO_DISCOVERY_TTL_MS) {
    return cachedLiveEggs.items;
  }
  const items: LivePteroEggSummary[] = [];
  let usePelicanEggsEndpoint = false;
  let page = 1;
  while (page <= 10) {
    if (!usePelicanEggsEndpoint) {
      try {
        const res = await app<{
          data: PteroNestWithEggs[];
          meta?: { pagination?: { current_page?: number; total_pages?: number } };
        }>(`/nests?include=eggs&per_page=100&page=${page}`, {}, target);
        for (const n of res.data ?? []) {
          const nestId = n.attributes.id;
          const nestName = n.attributes.name || "";
          for (const e of n.attributes.relationships?.eggs?.data ?? []) {
            items.push({
              nest: e.attributes.nest ?? nestId,
              egg: e.attributes.id,
              nestName,
              eggName: e.attributes.name || "",
              ...(e.attributes.description ? { description: e.attributes.description } : {}),
              ...(e.attributes.docker_image ? { dockerImage: e.attributes.docker_image } : {}),
            });
          }
        }
        const cur = res.meta?.pagination?.current_page ?? page;
        const total = res.meta?.pagination?.total_pages ?? 1;
        if (cur >= total) break;
        page += 1;
        continue;
      } catch (err) {
        // Pelican Panel v1 removed /api/application/nests in favor of top-level /api/application/eggs
        if (page === 1 && err instanceof PteroError && err.status === 404) {
          usePelicanEggsEndpoint = true;
        } else {
          throw err;
        }
      }
    }

    const res = await app<{
      data: Array<{ attributes: PteroEggAttr }>;
      meta?: { pagination?: { current_page?: number; total_pages?: number } };
    }>(`/eggs?per_page=100&page=${page}`, {}, target);
    for (const e of res.data ?? []) {
      const a = e.attributes;
      if (!a || !Number.isInteger(a.id)) continue;
      items.push({
        nest: typeof a.nest === "number" && a.nest > 0 ? a.nest : 1,
        egg: a.id,
        nestName: "Panel Eggs",
        eggName: a.name || "",
        ...(a.description ? { description: a.description } : {}),
        ...(a.docker_image ? { dockerImage: a.docker_image } : {}),
      });
    }
    const cur = res.meta?.pagination?.current_page ?? page;
    const total = res.meta?.pagination?.total_pages ?? 1;
    if (cur >= total) break;
    page += 1;
  }
  cachedLiveEggsByPanel.set(cacheKey, { at: Date.now(), items });
  return items;
}

/**
 * Resolves the default Pterodactyl nest:egg for a service:
 * 1. Explicit env override `PTERO_EGG_<SERVICE>="nest:egg"` if configured.
 * 2. Automatic live discovery from Pterodactyl `/api/application/nests?include=eggs`.
 */
export async function resolveDefaultEggForServiceLive(
  service: ServiceId,
): Promise<{ nest: number; egg: number } | null> {
  const fromEnv = resolveDefaultEggForService(service);
  if (fromEnv) return fromEnv;

  const liveEggs = await listLiveEggsCached();
  const patterns = SERVICE_EGG_PATTERNS[service];
  for (const rx of patterns) {
    const match = liveEggs.find((e) => rx.test(e.eggName));
    if (match) return { nest: match.nest, egg: match.egg };
  }
  for (const rx of patterns) {
    const match = liveEggs.find((e) => rx.test(`${e.nestName} ${e.eggName}`));
    if (match) return { nest: match.nest, egg: match.egg };
  }
  return null;
}

/** Resolves Pterodactyl deployment location IDs from `PTERO_LOCATION_ID` or live `/locations`. */
export async function resolveDeployLocationIds(): Promise<number[]> {
  const configured = env("PTERO_LOCATION_ID");
  if (configured) {
    const parsed = configured
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    if (parsed.length > 0) return parsed;
  }
  if (cachedLiveLocations && Date.now() - cachedLiveLocations.at < PTERO_DISCOVERY_TTL_MS) {
    return cachedLiveLocations.ids;
  }
  try {
    const res = await app<{ data: Array<{ attributes: { id: number } }> }>(`/locations?per_page=50`);
    const ids = (res.data ?? [])
      .map((l) => Number(l.attributes?.id))
      .filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length > 0) {
      cachedLiveLocations = { at: Date.now(), ids };
      return ids;
    }
  } catch {
    // Fall back to location 1 if locations endpoint fails
  }
  return [1];
}

async function eggForLive(service: ServiceId): Promise<{ nest: number; egg: number }> {
  const resolved = await resolveDefaultEggForServiceLive(service);
  if (!resolved) {
    throw new Error(
      `No installed ${service.toUpperCase()} egg found on Pterodactyl Panel. Import the ${service} egg in Panel or set PTERO_EGG_${service.toUpperCase()}="nest:egg".`,
    );
  }
  return resolved;
}

type EggVarAttr = {
  name: string;
  description: string;
  env_variable: string;
  default_value: string | number | boolean | null;
  user_viewable?: boolean;
  user_editable?: boolean;
  rules?: string;
};

type EggResp = {
  attributes: {
    id: number;
    nest?: number | null;
    name: string;
    description?: string | null;
    docker_image: string;
    docker_images?: Record<string, string> | null;
    startup: string;
    relationships?: { variables?: { data: { attributes: EggVarAttr }[] } };
  };
};

export async function getEggDetails(nestId: number, eggId: number, target?: PteroTarget): Promise<EggDetailsView> {
  const validNestId = assertValidPteroIntId(nestId || 1, "nestId");
  const validEggId = assertValidPteroIntId(eggId, "eggId");
  let res: EggResp;
  try {
    res = await app<EggResp>(`/nests/${validNestId}/eggs/${validEggId}?include=variables`, {}, target);
  } catch (err) {
    // Pelican Panel v1 serves egg details at /api/application/eggs/{id}?include=variables
    if (err instanceof PteroError && err.status === 404) {
      res = await app<EggResp>(`/eggs/${validEggId}?include=variables`, {}, target);
    } else {
      throw err;
    }
  }
  const a = res.attributes;
  const rawImages = a.docker_images && typeof a.docker_images === "object" ? a.docker_images : {};
  const dockerImages: Record<string, string> =
    Object.keys(rawImages).length > 0
      ? rawImages
      : a.docker_image
        ? { Default: a.docker_image }
        : {};

  const vars: EggVariableView[] = (a.relationships?.variables?.data ?? []).map((item) => {
    const v = item.attributes;
    const defVal = v.default_value == null ? "" : String(v.default_value);
    return {
      name: v.name || v.env_variable,
      description: v.description || "",
      envVariable: v.env_variable,
      defaultValue: defVal,
      serverValue: defVal,
      userViewable: v.user_viewable !== false,
      userEditable: v.user_editable !== false,
      rules: v.rules || "",
    };
  });

  return {
    nestId: a.nest ?? nestId,
    eggId: a.id ?? eggId,
    name: a.name || `Egg #${eggId}`,
    description: a.description || "",
    dockerImage: a.docker_image || Object.values(dockerImages)[0] || "",
    dockerImages,
    startup: a.startup || "",
    variables: vars,
  };
}

export async function createServer(input: {
  userId: number;
  name: string;
  service: ServiceId;
  plan: Plan;
  eggOverride?: {
    nestId: number;
    eggId: number;
    dockerImage?: string;
    environment?: Record<string, string>;
  };
}) {
  const { nest, egg } = input.eggOverride
    ? { nest: input.eggOverride.nestId, egg: input.eggOverride.eggId }
    : await eggForLive(input.service);

  const eggInfo = await getEggDetails(nest, egg);
  const environment: Record<string, string> = {};
  for (const v of eggInfo.variables) {
    environment[v.envVariable] = v.defaultValue;
  }
  if (input.plan.slots) {
    for (const k of ["MAX_PLAYERS", "MAX_CLIENTS", "SERVER_SLOTS", "MAXPLAYERS", "SV_MAXCLIENTS"]) {
      if (k in environment) environment[k] = String(input.plan.slots);
    }
  }
  if (input.eggOverride?.environment) {
    for (const v of eggInfo.variables) {
      if (!v.userEditable) continue;
      if (Object.prototype.hasOwnProperty.call(input.eggOverride.environment, v.envVariable)) {
        const val = input.eggOverride.environment[v.envVariable];
        if (typeof val === "string") {
          environment[v.envVariable] = assertSafeStartupEnvValue(v.envVariable, val);
        }
      }
    }
  }

  const allowedImages = new Set([eggInfo.dockerImage, ...Object.values(eggInfo.dockerImages)].filter(Boolean));
  const selectedImage =
    input.eggOverride?.dockerImage && allowedImages.has(input.eggOverride.dockerImage)
      ? input.eggOverride.dockerImage
      : eggInfo.dockerImage;

  const locations = await resolveDeployLocationIds();
  const r = await app<{ attributes: { id: number; identifier: string } }>(`/servers`, {
    method: "POST",
    body: JSON.stringify({
      name: input.name,
      user: input.userId,
      egg,
      docker_image: selectedImage,
      startup: eggInfo.startup,
      environment,
      limits: { memory: input.plan.ramMb, swap: 0, disk: input.plan.diskGb * 1024, io: 500, cpu: Math.round(input.plan.vcpu * 100) },
      feature_limits: { databases: 1, allocations: 1, backups: 2 },
      deploy: { locations, dedicated_ip: false, port_range: [] },
      start_on_completion: true,
    }),
  });
  void import("@/services/platform/server/discord-webhook.server")
    .then(({ emitServerTelemetry }) =>
      emitServerTelemetry({
        category: "deploy",
        severity: "info",
        service: "SparrowX Game Hosting",
        title: `Game Server Deployed — ${input.name}`,
        fields: {
          "Server ID": r.attributes.id,
          Identifier: r.attributes.identifier,
          Type: "Game Server (Pterodactyl)",
          Service: input.service,
          Plan: input.plan.name,
          RAM: `${input.plan.ramMb} MB`,
          vCPU: `${input.plan.vcpu} vCPU`,
          Disk: `${input.plan.diskGb} GB`,
          Egg: eggInfo.name || `Egg #${egg}`,
          "User ID": input.userId,
        },
        dedupeKey: `ptero-deploy:${r.attributes.id}`,
      }),
    )
    .catch(() => {});
  return r.attributes;
}

type PServer = {
  attributes: {
    id: number;
    identifier: string;
    name: string;
    description?: string | null;
    user?: number;
    allocation?: number;
    nest?: number;
    egg?: number;
    suspended: boolean;
    status: string | null;
    limits: { memory: number; swap?: number; cpu: number; disk: number; io?: number };
    feature_limits?: { databases: number; allocations: number; backups: number };
    container?: {
      startup_command?: string;
      image?: string;
      environment?: Record<string, string | number | boolean | null>;
    };
    relationships?: {
      allocations?: { data: { attributes: { id?: number; ip: string; ip_alias: string | null; port: number; assigned: boolean } }[] };
      egg?: { attributes: { id: number; nest: number; name: string; docker_image?: string; docker_images?: Record<string, string>; startup?: string } };
      nest?: { attributes: { id: number; name: string } };
    };
  };
};

export type LiveServer = {
  id: number;
  identifier: string;
  name: string;
  description: string | null;
  nestId: number | null;
  eggId: number | null;
  eggName: string | null;
  dockerImage: string | null;
  status: ServerStatus;
  address: string | null;
  ramLimitMb: number;
  cpuLimit: number;
  diskLimitGb: number;
  ramUsedMb: number | null;
  cpuUsed: number | null;
  diskUsedMb: number | null;
  uptimeMs: number | null;
  isSuspended: boolean;
  isInstalling: boolean;
  telemetryDegraded: boolean;
};

async function resources(identifier: string): Promise<{
  state: string;
  isSuspended: boolean;
  mem: number;
  cpu: number;
  diskMb: number;
  uptimeMs: number;
} | null> {
  const key = env("PTERO_CLIENT_API_KEY");
  if (!key) return null;
  try {
    const cleanId = assertValidPteroIdentifier(identifier);
    const res = await fetchPteroEndpoint(`/servers/${cleanId}/resources`, { method: "GET" }, key, "/api/client");
    if (!res.ok) return null;
    const j = (await res.json()) as {
      attributes?: {
        current_state?: string;
        is_suspended?: boolean;
        resources?: {
          memory_bytes?: number;
          cpu_absolute?: number;
          disk_bytes?: number;
          uptime?: number;
        };
      };
    };
    const attr = j.attributes;
    if (!attr?.resources) return null;
    return {
      state: String(attr.current_state || "offline"),
      isSuspended: Boolean(attr.is_suspended),
      mem: Number(attr.resources.memory_bytes ?? 0) / 1048576,
      cpu: Number(attr.resources.cpu_absolute ?? 0),
      diskMb: Math.round(Number(attr.resources.disk_bytes ?? 0) / 1048576),
      uptimeMs: Number(attr.resources.uptime ?? 0),
    };
  } catch {
    return null;
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}

export async function listUserServers(userId: number): Promise<LiveServer[]> {
  const validUserId = assertValidPteroIntId(userId, "userId");
  const u = await app<{ attributes: { relationships: { servers: { data: PServer[] } } } }>(`/users/${validUserId}?include=servers`);
  const servers = u?.attributes?.relationships?.servers?.data;
  if (!Array.isArray(servers)) {
    throw new PteroError(502, "Panel user response was missing its server list.");
  }
  const hasClientKey = Boolean(env("PTERO_CLIENT_API_KEY"));
  return mapWithConcurrency(servers, 4, async (s) => {
    const fallback = s.attributes;
    if (!fallback || !Number.isInteger(fallback.id)) {
      throw new PteroError(502, "Panel returned an invalid server record.");
    }
    const full = await app<PServer>(`/servers/${fallback.id}?include=allocations,egg`).catch(() => s);
    const a = full.attributes;
    if (!a || !a.limits) {
      const isSuspended = Boolean(fallback.suspended || fallback.status === "suspended");
      const isInstalling = fallback.status === "installing" || fallback.status === "install_failed";
      return {
        id: fallback.id,
        identifier: fallback.identifier,
        name: fallback.name,
        description: fallback.description ?? null,
        nestId: fallback.nest ?? null,
        eggId: fallback.egg ?? null,
        eggName: null,
        dockerImage: null,
        status: isSuspended ? ("SUSPENDED" as const) : isInstalling ? ("INSTALLING" as const) : ("OFFLINE" as const),
        address: null,
        ramLimitMb: 0,
        cpuLimit: 0,
        diskLimitGb: 0,
        ramUsedMb: null,
        cpuUsed: null,
        diskUsedMb: null,
        uptimeMs: null,
        isSuspended,
        isInstalling,
        telemetryDegraded: true,
      };
    }
    const allocList = Array.isArray(a.relationships?.allocations?.data)
      ? a.relationships.allocations.data
      : [];
    const primaryAlloc =
      (a.allocation != null
        ? allocList.find((x) => x.attributes?.id === a.allocation)?.attributes
        : undefined) ??
      allocList.find((x) => x.attributes?.assigned)?.attributes ??
      allocList[0]?.attributes;
    const live = await resources(a.identifier);
    const isSuspended = Boolean(a.suspended || a.status === "suspended" || live?.isSuspended);
    const isInstalling = a.status === "installing" || a.status === "install_failed";
    const telemetryDegraded = Boolean(hasClientKey && !live && !isSuspended && !isInstalling);
    let status: ServerStatus = "ONLINE";
    if (isSuspended) status = "SUSPENDED";
    else if (isInstalling) status = "INSTALLING";
    else if (live) status = live.state === "running" ? "ONLINE" : "OFFLINE";
    else if (hasClientKey) status = "OFFLINE";
    return {
      id: a.id,
      identifier: a.identifier,
      name: a.name,
      description: a.description ?? null,
      nestId: a.nest ?? a.relationships?.egg?.attributes.nest ?? null,
      eggId: a.egg ?? a.relationships?.egg?.attributes.id ?? null,
      eggName: a.relationships?.egg?.attributes.name ?? null,
      dockerImage: a.container?.image ?? a.relationships?.egg?.attributes.docker_image ?? null,
      status,
      address: primaryAlloc ? `${primaryAlloc.ip_alias || primaryAlloc.ip}:${primaryAlloc.port}` : null,
      ramLimitMb: a.limits.memory,
      cpuLimit: a.limits.cpu,
      diskLimitGb: Math.round(a.limits.disk / 1024),
      ramUsedMb: live ? Math.round(live.mem) : null,
      cpuUsed: live ? Math.round(live.cpu) : null,
      diskUsedMb: live ? live.diskMb : null,
      uptimeMs: live ? live.uptimeMs : null,
      isSuspended,
      isInstalling,
      telemetryDegraded,
    };
  });
}

export async function getServerConfig(serverId: number, target?: PteroTarget): Promise<ServerConfigView> {
  const validServerId = assertValidPteroIntId(serverId, "serverId");
  const srv = await app<PServer>(`/servers/${validServerId}?include=allocations,egg,nest`, {}, target);
  const a = srv.attributes;
  const nestId = a.nest ?? a.relationships?.egg?.attributes.nest ?? 1;
  const eggId = a.egg ?? a.relationships?.egg?.attributes.id ?? 1;
  const eggDetails = await getEggDetails(nestId, eggId, target);
  const envMap = a.container?.environment ?? {};

  const variables: EggVariableView[] = eggDetails.variables
    .filter((v) => v.userViewable)
    .map((v) => {
      const currentVal = envMap[v.envVariable];
      return {
        ...v,
        serverValue: currentVal == null ? v.defaultValue : String(currentVal),
      };
    });

  const alloc = a.relationships?.allocations?.data.find((x) => x.attributes.assigned)?.attributes;
  const activeImage = a.container?.image || eggDetails.dockerImage;
  const dockerImages = { ...eggDetails.dockerImages };
  if (activeImage && !Object.values(dockerImages).includes(activeImage)) {
    dockerImages["Current Image"] = activeImage;
  }

  return {
    serverId: a.id,
    identifier: a.identifier,
    name: a.name,
    description: a.description ?? "",
    nestId,
    nestName: a.relationships?.nest?.attributes.name ?? `Nest #${nestId}`,
    eggId,
    eggName: a.relationships?.egg?.attributes.name ?? eggDetails.name,
    startup: a.container?.startup_command || eggDetails.startup,
    dockerImage: activeImage,
    dockerImages,
    variables,
    limits: {
      memory: a.limits.memory,
      swap: a.limits.swap ?? 0,
      disk: a.limits.disk,
      io: a.limits.io ?? 500,
      cpu: a.limits.cpu,
    },
    featureLimits: {
      databases: a.feature_limits?.databases ?? 1,
      allocations: a.feature_limits?.allocations ?? 1,
      backups: a.feature_limits?.backups ?? 2,
    },
    address: alloc ? `${alloc.ip_alias || alloc.ip}:${alloc.port}` : null,
    panelUrl: panelUrl(),
  };
}

export async function updateServerStartupConfig(
  serverId: number,
  input: {
    targetNestId?: number;
    targetEggId?: number;
    dockerImage?: string;
    environment?: Record<string, string>;
    skipScripts?: boolean;
  },
): Promise<ServerConfigView> {
  const validServerId = assertValidPteroIntId(serverId, "serverId");
  const srv = await app<PServer>(`/servers/${validServerId}?include=egg,nest`);
  const a = srv.attributes;
  const currentNestId = a.nest ?? a.relationships?.egg?.attributes.nest ?? 1;
  const currentEggId = a.egg ?? a.relationships?.egg?.attributes.id ?? 1;

  const isSwitchingEgg = Boolean(
    input.targetEggId &&
      input.targetNestId &&
      (input.targetEggId !== currentEggId || input.targetNestId !== currentNestId),
  );
  const nextNestId = isSwitchingEgg ? assertValidPteroIntId(input.targetNestId, "targetNestId") : currentNestId;
  const nextEggId = isSwitchingEgg ? assertValidPteroIntId(input.targetEggId, "targetEggId") : currentEggId;

  const eggDetails = await getEggDetails(nextNestId, nextEggId);
  const existingEnv = a.container?.environment ?? {};
  const nextEnvironment: Record<string, string> = {};

  for (const v of eggDetails.variables) {
    const existingRaw = existingEnv[v.envVariable];
    const baseVal = !isSwitchingEgg && existingRaw != null ? String(existingRaw) : v.defaultValue;
    if (
      v.userEditable &&
      input.environment &&
      Object.prototype.hasOwnProperty.call(input.environment, v.envVariable)
    ) {
      nextEnvironment[v.envVariable] = assertSafeStartupEnvValue(
        v.envVariable,
        String(input.environment[v.envVariable] ?? ""),
      );
    } else {
      nextEnvironment[v.envVariable] = baseVal;
    }
  }

  const allowedImages = new Set([eggDetails.dockerImage, ...Object.values(eggDetails.dockerImages)].filter(Boolean));
  let nextImage = isSwitchingEgg ? eggDetails.dockerImage : a.container?.image || eggDetails.dockerImage;
  if (input.dockerImage && allowedImages.has(input.dockerImage)) {
    nextImage = input.dockerImage;
  }

  const nextStartup = isSwitchingEgg
    ? eggDetails.startup
    : a.container?.startup_command || eggDetails.startup;

  await app(`/servers/${validServerId}/startup`, {
    method: "PATCH",
    body: JSON.stringify({
      startup: nextStartup,
      environment: nextEnvironment,
      egg: nextEggId,
      image: nextImage,
      skip_scripts: Boolean(input.skipScripts),
    }),
  });

  return getServerConfig(validServerId);
}

export async function updateServerDetails(
  serverId: number,
  input: { name: string; description?: string },
): Promise<void> {
  const validServerId = assertValidPteroIntId(serverId, "serverId");
  const srv = await app<PServer>(`/servers/${validServerId}`);
  const ownerId = srv.attributes.user;
  if (!ownerId) throw new Error("Unable to resolve Pterodactyl server owner ID");
  await app(`/servers/${validServerId}/details`, {
    method: "PATCH",
    body: JSON.stringify({
      name: input.name.trim(),
      user: ownerId,
      description: (input.description ?? srv.attributes.description ?? "").trim(),
    }),
  });
}

export async function reinstallServer(serverId: number): Promise<void> {
  const validServerId = assertValidPteroIntId(serverId, "serverId");
  await app(`/servers/${validServerId}/reinstall`, { method: "POST" });
}

export async function sendServerPower(
  identifier: string,
  signal: "start" | "stop" | "restart" | "kill",
): Promise<void> {
  const key = env("PTERO_CLIENT_API_KEY");
  if (!key) {
    throw new Error("Game panel power actions are not configured.");
  }
  const cleanId = assertValidPteroIdentifier(identifier);
  const res = await fetchPteroEndpoint(
    `/servers/${cleanId}/power`,
    {
      method: "POST",
      body: JSON.stringify({ signal }),
    },
    key,
    "/api/client",
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new PteroError(res.status, text);
  }
}

export interface PteroClientResources {
  state: string;
  isSuspended: boolean;
  memoryBytes: number;
  memoryMb: number;
  cpuAbsolute: number;
  diskBytes: number;
  diskMb: number;
  uptimeMs: number;
}

export interface PteroFileEntry {
  name: string;
  size: number;
  isFile: boolean;
  modifiedAt: string;
}

function assertValidIdentifier(identifier: string): string {
  return assertValidPteroIdentifier(identifier);
}

export async function getClientServerResources(
  identifier: string,
  target?: PteroTarget,
): Promise<PteroClientResources | null> {
  const key = target ? target.clientKey : env("PTERO_CLIENT_API_KEY");
  if (!key) return null;
  const cleanId = assertValidIdentifier(identifier);
  try {
    const res = await fetchPteroEndpoint(
      `/servers/${cleanId}/resources`,
      { method: "GET" },
      key,
      "/api/client",
      target,
    );
    if (!res.ok) return null;
    const j = (await res.json()) as {
      attributes?: {
        current_state?: string;
        is_suspended?: boolean;
        resources?: {
          memory_bytes?: number;
          cpu_absolute?: number;
          disk_bytes?: number;
          uptime?: number;
        };
      };
    };
    const attr = j.attributes;
    if (!attr) return null;
    const memBytes = Number(attr.resources?.memory_bytes ?? 0);
    const diskBytes = Number(attr.resources?.disk_bytes ?? 0);
    return {
      state: String(attr.current_state || "offline"),
      isSuspended: Boolean(attr.is_suspended),
      memoryBytes: memBytes,
      memoryMb: Math.round(memBytes / 1048576),
      cpuAbsolute: Math.round(Number(attr.resources?.cpu_absolute ?? 0)),
      diskBytes,
      diskMb: Math.round(diskBytes / 1048576),
      uptimeMs: Number(attr.resources?.uptime ?? 0),
    };
  } catch {
    return null;
  }
}

export async function listServerFiles(
  identifier: string,
  directory = "/",
  target?: PteroTarget,
): Promise<PteroFileEntry[] | null> {
  const key = target ? target.clientKey : env("PTERO_CLIENT_API_KEY");
  if (!key) return null;
  const cleanId = assertValidIdentifier(identifier);
  const safeDir = assertSafeServerFilePath(directory, "directory");
  try {
    const res = await fetchPteroEndpoint(
      `/servers/${cleanId}/files/list?directory=${encodeURIComponent(safeDir)}`,
      { method: "GET" },
      key,
      "/api/client",
      target,
    );
    if (!res.ok) return null;
    const j = (await res.json()) as {
      data?: Array<{
        attributes?: {
          name?: string;
          size?: number;
          is_file?: boolean;
          modified_at?: string;
        };
      }>;
    };
    return (j.data ?? [])
      .map((item) => item.attributes)
      .filter((a): a is NonNullable<typeof a> => Boolean(a?.name))
      .map((a) => ({
        name: String(a.name),
        size: Number(a.size ?? 0),
        isFile: Boolean(a.is_file),
        modifiedAt: String(a.modified_at ?? ""),
      }));
  } catch {
    return null;
  }
}

export async function readServerFile(
  identifier: string,
  filePath: string,
): Promise<string | null> {
  const key = env("PTERO_CLIENT_API_KEY");
  if (!key) return null;
  const cleanId = assertValidIdentifier(identifier);
  const safeFilePath = assertSafeServerFilePath(filePath, "filePath");
  try {
    const res = await fetchPteroEndpoint(
      `/servers/${cleanId}/files/contents?file=${encodeURIComponent(safeFilePath)}`,
      { method: "GET" },
      key,
      "/api/client",
    );
    if (!res.ok) return null;
    const text = await res.text();
    return text.length > 65_536 ? text.slice(-65_536) : text;
  } catch {
    return null;
  }
}

export async function writeServerFile(
  identifier: string,
  filePath: string,
  content: string,
): Promise<void> {
  const key = env("PTERO_CLIENT_API_KEY");
  if (!key) {
    throw new Error("Game panel file access is not configured.");
  }
  const cleanId = assertValidIdentifier(identifier);
  const safeFilePath = assertSafeServerFilePath(filePath, "filePath");
  const publicBase = panelUrl();
  const internalBase = env("PTERO_INTERNAL_URL")?.replace(/\/+$/, "") || "";
  const publicHost = (() => {
    try {
      return new URL(publicBase).host;
    } catch {
      return "game.panel.sparrowx.net";
    }
  })();

  const writePath = `/api/client/servers/${cleanId}/files/write?file=${encodeURIComponent(safeFilePath)}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    Accept: "Application/vnd.pterodactyl.v1+json",
    "Content-Type": "text/plain; charset=utf-8",
  };

  let res: Response | null = null;
  if (internalBase) {
    try {
      const internalRes = await fetch(`${internalBase}${writePath}`, {
        method: "POST",
        headers: {
          ...headers,
          Host: publicHost,
          "X-Forwarded-Host": publicHost,
          "X-Forwarded-Proto": "https",
        },
        body: content,
        signal: AbortSignal.timeout(8000),
      });
      res = internalRes;
    } catch (err) {
      throw err;
    }
  }
  if (!res) {
    res = await fetch(`${publicBase}${writePath}`, {
      method: "POST",
      headers,
      body: content,
      signal: AbortSignal.timeout(10000),
    });
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new PteroError(res.status, body);
  }
}

export async function deleteServerFiles(
  identifier: string,
  root: string,
  files: string[],
): Promise<void> {
  const key = env("PTERO_CLIENT_API_KEY");
  if (!key) {
    throw new Error("Game panel file cleanup is not configured.");
  }
  if (files.length === 0) return;
  const cleanId = assertValidIdentifier(identifier);
  const safeRoot = assertSafeServerFilePath(root, "root");
  const safeFiles = files.map((f) => assertSafeServerFilename(f, "file"));
  const res = await fetchPteroEndpoint(
    `/servers/${cleanId}/files/delete`,
    {
      method: "POST",
      body: JSON.stringify({ root: safeRoot, files: safeFiles }),
    },
    key,
    "/api/client",
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new PteroError(res.status, body);
  }
}

const ALLOWED_PULL_HOSTS = new Set([
  "api.papermc.io",
  "fill-data.papermc.io",
  "api.purpurmc.org",
  "meta.fabricmc.net",
  "maven.minecraftforge.net",
  "launchermeta.mojang.com",
  "piston-data.mojang.com",
  "runtime.fivem.net",
  "github.com",
  "objects.githubusercontent.com",
  "releases.githubusercontent.com",
  "raw.githubusercontent.com",
  "cdn.modrinth.com",
  "api.modrinth.com",
  "ci.codemc.io",
  "download.luckperms.net",
  "download.geysermc.org",
  "ci.lucko.me",
]);

export async function pullServerFileFromUrl(
  identifier: string,
  url: string,
  directory = "/",
  filename?: string,
): Promise<void> {
  const key = env("PTERO_CLIENT_API_KEY");
  if (!key) {
    throw new Error("Game panel remote artifact import is not configured.");
  }
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !ALLOWED_PULL_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Blocked pull from untrusted host: ${parsed.hostname}`);
  }
  const cleanId = assertValidIdentifier(identifier);
  const safeDir = assertSafeServerFilePath(directory, "directory");
  const safeFilename = filename ? assertSafeServerFilename(filename, "filename") : undefined;
  const res = await fetchPteroEndpoint(
    `/servers/${cleanId}/files/pull`,
    {
      method: "POST",
      body: JSON.stringify({
        url,
        directory: safeDir,
        ...(safeFilename ? { filename: safeFilename } : {}),
        foreground: true,
      }),
    },
    key,
    "/api/client",
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new PteroError(res.status, body);
  }
}

export async function sendServerCommand(identifier: string, command: string): Promise<void> {
  const key = env("PTERO_CLIENT_API_KEY");
  if (!key) {
    throw new Error("Game panel console commands are not configured.");
  }
  const cleanId = assertValidIdentifier(identifier);
  const safeCommand = assertSafeConsoleCommand(command);
  const res = await fetchPteroEndpoint(
    `/servers/${cleanId}/command`,
    {
      method: "POST",
      body: JSON.stringify({ command: safeCommand }),
    },
    key,
    "/api/client",
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new PteroError(res.status, body);
  }
}

export async function sendServerPowerSignal(
  identifier: string,
  signal: "start" | "stop" | "restart" | "kill",
  target?: PteroTarget,
): Promise<void> {
  const key = target ? target.clientKey : env("PTERO_CLIENT_API_KEY");
  if (!key) {
    throw new Error("Game panel power signals are not configured.");
  }
  const cleanId = assertValidIdentifier(identifier);
  const res = await fetchPteroEndpoint(
    `/servers/${cleanId}/power`,
    {
      method: "POST",
      body: JSON.stringify({ signal }),
    },
    key,
    "/api/client",
    target,
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new PteroError(res.status, body);
  }
}

export interface PteroLocationSummary {
  id: number;
  short: string;
  long: string;
}

export async function listLocations(target?: PteroTarget): Promise<PteroLocationSummary[]> {
  const res = await app<{
    data: Array<{
      attributes: {
        id: number;
        short?: string;
        long?: string | null;
      };
    }>;
  }>(`/locations?per_page=100`, {}, target);
  return (res.data ?? [])
    .map((l) => l.attributes)
    .filter((a) => Number.isInteger(a?.id))
    .map((a) => ({
      id: a.id,
      short: String(a.short || `loc-${a.id}`),
      long: String(a.long || a.short || `Location #${a.id}`),
    }));
}

export interface PteroNodeSummary {
  id: number;
  name: string;
  fqdn: string;
  locationId: number;
  locationShort: string | null;
  memoryMb: number;
  memoryAllocatedMb: number;
  diskMb: number;
  diskAllocatedMb: number;
  maintenanceMode: boolean;
  freeAllocationsCount: number;
  totalAllocationsCount: number;
}

export async function listNodes(target?: PteroTarget): Promise<PteroNodeSummary[]> {
  const res = await app<{
    data: Array<{
      attributes: {
        id: number;
        name: string;
        fqdn?: string;
        location_id: number;
        memory: number;
        disk: number;
        maintenance_mode?: boolean;
        allocated_resources?: {
          memory?: number;
          disk?: number;
        };
        relationships?: {
          location?: { attributes?: { short?: string } };
          allocations?: { data?: Array<{ attributes?: { assigned?: boolean } }> };
        };
      };
    }>;
  }>(`/nodes?include=allocations,location&per_page=100`, {}, target);

  return (res.data ?? [])
    .map((n) => n.attributes)
    .filter((a) => Number.isInteger(a?.id))
    .map((a) => {
      const allocs = a.relationships?.allocations?.data ?? [];
      const freeAllocs = allocs.filter((al) => al.attributes && !al.attributes.assigned).length;
      return {
        id: a.id,
        name: String(a.name || `Node #${a.id}`),
        fqdn: String(a.fqdn || ""),
        locationId: Number(a.location_id || 1),
        locationShort: a.relationships?.location?.attributes?.short ?? null,
        memoryMb: Number(a.memory || 0),
        memoryAllocatedMb: Number(a.allocated_resources?.memory ?? 0),
        diskMb: Number(a.disk || 0),
        diskAllocatedMb: Number(a.allocated_resources?.disk ?? 0),
        maintenanceMode: Boolean(a.maintenance_mode),
        freeAllocationsCount: freeAllocs,
        totalAllocationsCount: allocs.length,
      };
    });
}

export async function findFreeAllocationOnNode(nodeId: number, target?: PteroTarget): Promise<number | null> {
  const validNodeId = assertValidPteroIntId(nodeId, "nodeId");
  let page = 1;
  while (page <= 10) {
    const res = await app<{
      data: Array<{ attributes: { id: number; assigned: boolean } }>;
      meta?: { pagination?: { current_page?: number; total_pages?: number } };
    }>(`/nodes/${validNodeId}/allocations?per_page=200&page=${page}`, {}, target);
    const free = (res.data ?? []).find((a) => a.attributes && !a.attributes.assigned);
    if (free?.attributes?.id) return free.attributes.id;
    const cur = res.meta?.pagination?.current_page ?? page;
    const total = res.meta?.pagination?.total_pages ?? 1;
    if (cur >= total) break;
    page += 1;
  }
  return null;
}

export interface PteroAuditServerSummary {
  id: number;
  identifier: string;
  name: string;
  nodeId: number | null;
  userId: number | null;
  ownerEmail: string | null;
  nestId: number | null;
  eggId: number | null;
  eggName: string | null;
  dockerImage: string | null;
  startup: string | null;
  suspended: boolean;
  status: string | null;
  limits: {
    memory: number;
    disk: number;
    cpu: number;
    io: number;
    swap?: number;
  };
}

export async function listAllServers(maxPages = 20, target?: PteroTarget): Promise<PteroAuditServerSummary[]> {
  const results: PteroAuditServerSummary[] = [];
  let page = 1;
  while (page <= maxPages) {
    const res = await app<{
      data: Array<
        PServer & {
          attributes: PServer["attributes"] & {
            node?: number;
            container?: { startup_command?: string; image?: string };
            relationships?: {
              egg?: { attributes?: { id?: number; nest?: number; name?: string; docker_image?: string; startup?: string } };
              user?: { attributes?: { email?: string } };
            };
          };
        }
      >;
      meta?: { pagination?: { current_page?: number; total_pages?: number } };
    }>(`/servers?include=egg,user&per_page=100&page=${page}`, {}, target);

    for (const s of res.data ?? []) {
      const a = s.attributes;
      if (!a || !Number.isInteger(a.id)) continue;
      results.push({
        id: a.id,
        identifier: a.identifier,
        name: a.name,
        nodeId: typeof a.node === "number" ? a.node : null,
        userId: typeof a.user === "number" ? a.user : null,
        ownerEmail: a.relationships?.user?.attributes?.email ?? null,
        nestId: a.nest ?? a.relationships?.egg?.attributes?.nest ?? null,
        eggId: a.egg ?? a.relationships?.egg?.attributes?.id ?? null,
        eggName: a.relationships?.egg?.attributes?.name ?? null,
        dockerImage: a.container?.image ?? a.relationships?.egg?.attributes?.docker_image ?? null,
        startup: a.container?.startup_command ?? a.relationships?.egg?.attributes?.startup ?? null,
        suspended: Boolean(a.suspended || a.status === "suspended"),
        status: a.status ?? null,
        limits: {
          memory: Number(a.limits?.memory ?? 0),
          disk: Number(a.limits?.disk ?? 0),
          cpu: Number(a.limits?.cpu ?? 0),
          io: Number(a.limits?.io ?? 500),
          swap: Number(a.limits?.swap ?? 0),
        },
      });
    }

    const cur = res.meta?.pagination?.current_page ?? page;
    const total = res.meta?.pagination?.total_pages ?? 1;
    if (cur >= total) break;
    page += 1;
  }
  return results;
}

export async function createFreeServer(input: {
  userId: number;
  name: string;
  nodeId: number;
  locationId: number;
  nestId: number;
  eggId: number;
  limits: {
    ramMb: number;
    cpuPercent: number;
    diskMb: number;
    ioWeight: number;
    databases: number;
    backups: number;
    allocations: number;
    swapMb?: number;
    oomDisabled?: boolean;
  };
  forcedEnv?: Record<string, string>;
  motdBranding?: string;
  target?: PteroTarget;
}): Promise<{ id: number; identifier: string; allocationId: number | null }> {
  const target = input.target ?? getFreePteroTarget();
  const eggInfo = await getEggDetails(input.nestId, input.eggId, target);
  const environment: Record<string, string> = {};
  for (const v of eggInfo.variables) {
    environment[v.envVariable] = v.defaultValue;
  }

  // Apply locked free-tier startup defaults (never arbitrary user overrides)
  const forced = input.forcedEnv ?? {};
  for (const [k, val] of Object.entries(forced)) {
    if (k in environment || /^[A-Z][A-Z0-9_]{1,40}$/.test(k)) {
      environment[k] = String(val);
    }
  }
  if (input.motdBranding) {
    for (const motdKey of ["SERVER_MOTD", "MOTD", "SERVER_NAME"]) {
      if (motdKey in environment && !forced[motdKey]) {
        environment[motdKey] = input.motdBranding;
      }
    }
  }

  const freeAllocationId = await findFreeAllocationOnNode(input.nodeId, target).catch(() => null);
  const strictMemory = Math.max(128, Math.min(2048, Math.floor(input.limits.ramMb || 512)));
  const strictCpu = Math.max(25, Math.min(100, Math.floor(input.limits.cpuPercent || 75)));
  const strictDisk = Math.max(512, Math.min(5120, Math.floor(input.limits.diskMb || 3072)));
  const strictIo = Math.max(10, Math.min(200, Math.floor(input.limits.ioWeight || 100)));
  const payload: Record<string, unknown> = {
    name: input.name.slice(0, 64),
    user: input.userId,
    egg: input.eggId,
    docker_image: eggInfo.dockerImage,
    startup: eggInfo.startup,
    environment,
    oom_disabled: false,
    limits: {
      memory: strictMemory,
      swap: 0,
      disk: strictDisk,
      io: strictIo,
      cpu: strictCpu,
    },
    feature_limits: {
      databases: Math.max(0, Math.min(1, Math.floor(input.limits.databases))),
      allocations: 1,
      backups: 0,
    },
    start_on_completion: true,
  };

  if (freeAllocationId) {
    payload.allocation = { default: freeAllocationId };
  } else {
    payload.deploy = {
      locations: [input.locationId],
      dedicated_ip: false,
      port_range: [],
    };
  }

  const r = await app<{ attributes: { id: number; identifier: string } }>(
    `/servers`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    target,
  );
  void import("@/services/platform/server/discord-webhook.server")
    .then(({ emitServerTelemetry }) =>
      emitServerTelemetry({
        category: "deploy",
        severity: "info",
        service: "SparrowX Free Game Hosting",
        title: `Free Game Server Deployed — ${input.name}`,
        fields: {
          "Server ID": r.attributes.id,
          Identifier: r.attributes.identifier,
          Type: "Free Game Server",
          RAM: `${input.limits.ramMb} MB`,
          CPU: `${input.limits.cpuPercent}%`,
          Disk: `${input.limits.diskMb} MB`,
          Egg: eggInfo.name || `Egg #${input.eggId}`,
          "User ID": input.userId,
        },
        dedupeKey: `ptero-free-deploy:${r.attributes.id}`,
      }),
    )
    .catch(() => {});
  return {
    id: r.attributes.id,
    identifier: r.attributes.identifier,
    allocationId: freeAllocationId,
  };
}
