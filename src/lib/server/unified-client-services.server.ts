/**
 * Unified SparrowX Client Area backend aggregator.
 * Fetches strictly real, verified, account-scoped service records and wallet
 * state across all SparrowX platforms (Game Hosting, Cloud DB, Deploy PaaS,
 * Cloud Infra, AI Hosting) for the authenticated Master SSO user.
 */
import * as db from "./db.server";
import * as ptero from "./ptero.server";
import { integrations, panelUrl } from "./config.server";
import { deriveFiveDigitUid, normalizeFiveDigitUid } from "../user-uid";
import type { MasterSsoClaims } from "./master-sso.server";

export type UnifiedServiceKind = "game" | "db" | "deploy" | "infra" | "ai" | "shield";

export interface UnifiedServiceItem {
  id: string;
  kind: UnifiedServiceKind;
  platformLabel: string;
  name: string;
  planName: string;
  status: string;
  endpoint: string;
  specs: string[];
  priceCoins: number | null;
  expiresAt: string | null;
  createdAt: string | null;
  dashboardUrl: string;
  secondaryActionLabel?: string;
  secondaryActionUrl?: string;
}

export interface UnifiedSubscriptionItem {
  id: string;
  kind: UnifiedServiceKind;
  platformLabel: string;
  serviceName: string;
  planName: string;
  status: string;
  priceCoins: number;
  expiresAt: string;
  dashboardUrl: string;
}

export interface UnifiedClientOverview {
  ok: true;
  fetchedAt: string;
  user: {
    id: string;
    uid: string;
    email: string;
    fullName: string;
    role: "admin" | "client";
    tenantId: string | null;
  };
  wallet: {
    connected: boolean;
    coins: number;
    credited: number;
    netSpent: number;
    refunded: number;
    pteroUsername: string | null;
    panelUrl: string;
  };
  services: UnifiedServiceItem[];
  subscriptions: UnifiedSubscriptionItem[];
  connectors: Record<"game" | "db" | "deploy" | "infra" | "ai", "connected" | "unavailable">;
}

const DEMO_AI_SEED_IDS = new Set(["inst-langflow-bom1", "inst-mcp-orders"]);

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function summarizeCoins(txs: Array<{ amount: number; type: string }>) {
  const credited = txs
    .filter((t) => t.amount > 0 && t.type !== "refund")
    .reduce((sum, t) => sum + t.amount, 0);
  const grossSpent = txs
    .filter((t) => t.amount < 0)
    .reduce((sum, t) => sum + Math.abs(t.amount), 0);
  const refunded = txs
    .filter((t) => t.type === "refund" && t.amount > 0)
    .reduce((sum, t) => sum + t.amount, 0);
  return {
    credited,
    netSpent: Math.max(0, grossSpent - refunded),
    refunded,
  };
}

export async function getUnifiedClientOverview(
  claims: MasterSsoClaims,
): Promise<UnifiedClientOverview> {
  const email = claims.email.trim().toLowerCase();
  const ints = integrations();

  const connectors: UnifiedClientOverview["connectors"] = {
    game: "unavailable",
    db: "unavailable",
    deploy: "unavailable",
    infra: "unavailable",
    ai: "unavailable",
  };

  const services: UnifiedServiceItem[] = [];
  const subscriptions: UnifiedSubscriptionItem[] = [];
  let wallet: UnifiedClientOverview["wallet"] = {
    connected: false,
    coins: 0,
    credited: 0,
    netSpent: 0,
    refunded: 0,
    pteroUsername: null,
    panelUrl: panelUrl(),
  };

  const [gameRes, dbRes, deployRes, infraRes, aiRes] = await Promise.allSettled([
    // 1. SparrowX Game Hosting (PostgreSQL clients + subscriptions + live Pterodactyl servers)
    (async () => {
      const client = ints.database ? await db.findClientByEmail(email) : null;
      const [subs, txs, pteroServers] = await Promise.all([
        client ? db.listSubscriptions(client.id).catch(() => []) : Promise.resolve([]),
        client ? db.listTransactions(client.id, 100).catch(() => []) : Promise.resolve([]),
        (async () => {
          if (!ints.pterodactyl) return [];
          let pteroUserId = client?.ptero_user_id ?? null;
          if (!pteroUserId) {
            const pUser = await ptero.findUserByEmail(email).catch(() => null);
            pteroUserId = pUser?.id ?? null;
          }
          if (!pteroUserId) return [];
          return ptero.listUserServers(pteroUserId).catch(() => []);
        })(),
      ]);
      return { client, subs, txs, pteroServers };
    })(),

    // 2. SparrowX Cloud DB (Sovereign PostgreSQL databases scoped strictly to this user)
    (async () => {
      const { listProvisionedDatabases } = await import("./pg-provisioner.server");
      return listProvisionedDatabases({
        isAdmin: false,
        userEmail: email,
        ...(claims.tenantId ? { tenantId: claims.tenantId } : {}),
      });
    })(),

    // 3. SparrowX Deploy PaaS (Git projects owned by this user)
    (async () => {
      const { listProjectsForActor } = await import("./deploy-store.server");
      return listProjectsForActor({
        id: claims.sub,
        email,
        fullName: claims.fullName,
        role: "client",
      });
    })(),

    // 4. SparrowX Cloud Infra (Proxmox KVM VPS/VDS strictly owned by this user)
    (async () => {
      const { listManagedInfraServers } = await import("./proxmox.server");
      const data = await listManagedInfraServers();
      return data.servers.filter(
        (s) => Boolean(s.ownerEmail) && s.ownerEmail!.trim().toLowerCase() === email,
      );
    })(),

    // 5. SparrowX AI Hosting (Real user-created AI instances only; excludes demo seed entries)
    (async () => {
      const { listAiWorkspaceState } = await import("./ai-hosting.server");
      const state = await listAiWorkspaceState(email, { isAdmin: false });
      return state.instances.filter(
        (inst) =>
          !DEMO_AI_SEED_IDS.has(inst.id) &&
          inst.ownerEmail.trim().toLowerCase() === email,
      );
    })(),
  ]);

  // Process Game Hosting
  if (gameRes.status === "fulfilled") {
    const { client, subs, txs, pteroServers } = gameRes.value;
    if (client || pteroServers.length > 0 || ints.database) {
      connectors.game = "connected";
    }
    if (client) {
      const ledger = summarizeCoins(txs);
      wallet = {
        connected: true,
        coins: Number(client.coins) || 0,
        credited: ledger.credited,
        netSpent: ledger.netSpent,
        refunded: ledger.refunded,
        pteroUsername: client.ptero_username,
        panelUrl: panelUrl(),
      };
    }

    const subByServerId = new Map<number, (typeof subs)[number]>();
    for (const s of subs) {
      if (s.pteroServerId != null && !subByServerId.has(s.pteroServerId)) {
        subByServerId.set(s.pteroServerId, s);
      }
      subscriptions.push({
        id: `game-sub-${s.id}`,
        kind: "game",
        platformLabel: "SparrowX Game Hosting",
        serviceName: `${s.planName} (${s.serviceType.toUpperCase()})`,
        planName: s.planName,
        status: s.status === "active" ? "Active" : s.status === "expired" ? "Expired" : "Cancelled",
        priceCoins: s.priceCoins,
        expiresAt: s.expiresAt,
        dashboardUrl: "/game/dashboard",
      });
    }

    const matchedSubIds = new Set<string>();
    for (const srv of pteroServers) {
      const matchedSub = subByServerId.get(srv.id) ?? null;
      if (matchedSub) matchedSubIds.add(matchedSub.id);
      const specs: string[] = [];
      if (srv.ramLimitMb > 0) {
        const gb = srv.ramLimitMb / 1024;
        specs.push(`${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB RAM`);
      }
      if (srv.cpuLimit > 0) {
        const cores = srv.cpuLimit / 100;
        specs.push(`${Number.isInteger(cores) ? cores : cores.toFixed(1)} vCPU`);
      }
      if (srv.diskLimitGb > 0) {
        specs.push(`${srv.diskLimitGb} GB NVMe`);
      }

      const statusLabel =
        srv.status === "ONLINE"
          ? "Online"
          : srv.status === "INSTALLING"
            ? "Installing"
            : srv.status === "SUSPENDED"
              ? "Suspended"
              : srv.status === "OFFLINE"
                ? "Offline"
                : "Active";

      services.push({
        id: `game-srv-${srv.identifier}`,
        kind: "game",
        platformLabel: "SparrowX Game Hosting",
        name: srv.name,
        planName: matchedSub
          ? `${matchedSub.planName} · ${matchedSub.serviceType.toUpperCase()}`
          : srv.eggName || "Game Server",
        status: statusLabel,
        endpoint: srv.address || `game.panel.sparrowx.net/server/${srv.identifier}`,
        specs,
        priceCoins: matchedSub?.priceCoins ?? null,
        expiresAt: matchedSub?.expiresAt ?? null,
        createdAt: matchedSub?.createdAt ?? null,
        dashboardUrl: "/game/dashboard",
        secondaryActionLabel: "Panel Console",
        secondaryActionUrl: `/api/game/panel-sso?next=${encodeURIComponent(`/server/${srv.identifier}`)}`,
      });
    }

    // Include any active DB subscriptions whose live Pterodactyl server wasn't returned
    for (const s of subs) {
      if (matchedSubIds.has(s.id)) continue;
      if (s.status !== "active") continue;
      services.push({
        id: `game-sub-${s.id}`,
        kind: "game",
        platformLabel: "SparrowX Game Hosting",
        name: `${s.planName} (${s.serviceType.toUpperCase()})`,
        planName: s.planName,
        status: "Active",
        endpoint: "game.panel.sparrowx.net",
        specs: [`${s.priceCoins} Coins / 30d`],
        priceCoins: s.priceCoins,
        expiresAt: s.expiresAt,
        createdAt: s.createdAt,
        dashboardUrl: "/game/dashboard",
        secondaryActionLabel: "Panel Auto-Login",
        secondaryActionUrl: "/api/game/panel-sso?next=%2F",
      });
    }
  }

  // Process Sovereign Cloud DB
  if (dbRes.status === "fulfilled") {
    connectors.db = "connected";
    for (const d of dbRes.value.databases ?? []) {
      services.push({
        id: `db-${d.id}`,
        kind: "db",
        platformLabel: "SparrowX Cloud DB",
        name: d.projectName || d.dbName,
        planName: d.planName || "PostgreSQL 16",
        status: d.status === "active" ? "Active" : d.status,
        endpoint: `${d.dbHost}:${d.dbPort}/${d.dbName}`,
        specs: ["PostgreSQL 16", d.sizePretty || formatBytes(d.sizeBytes)],
        priceCoins: null,
        expiresAt: null,
        createdAt: d.createdAt ?? null,
        dashboardUrl: "/db",
      });
    }
  }

  // Process SparrowX Deploy PaaS
  if (deployRes.status === "fulfilled") {
    connectors.deploy = "connected";
    for (const p of deployRes.value.projects ?? []) {
      const rawHost = deployRes.value.hostDomain || "sparrowx.net";
      const deployBase = rawHost.startsWith("deploy.") ? rawHost : `deploy.${rawHost}`;
      const domain = p.customDomain || `${p.slug}.${deployBase}`;
      services.push({
        id: `deploy-${p.id}`,
        kind: "deploy",
        platformLabel: "SparrowX Deploy",
        name: p.name,
        planName: p.framework || "Cloud PaaS",
        status: p.status === "Ready" ? "Active" : p.status,
        endpoint: domain,
        specs: [p.branch || "main", p.region || "Mumbai IN-1"].filter(Boolean),
        priceCoins: null,
        expiresAt: null,
        createdAt: p.createdAt ?? null,
        dashboardUrl: `/projects/${p.id}`,
        secondaryActionLabel: "Live Site",
        secondaryActionUrl: `https://${domain}`,
      });
    }
  }

  // Process SparrowX Cloud Infra
  if (infraRes.status === "fulfilled") {
    connectors.infra = "connected";
    for (const s of infraRes.value) {
      services.push({
        id: `infra-${s.id}`,
        kind: "infra",
        platformLabel: "SparrowX Cloud Infra",
        name: s.hostname || s.name || s.id,
        planName: s.planName || "KVM VPS",
        status: s.status === "running" ? "Active" : s.status,
        endpoint: s.ipv4 || s.region || "bom1",
        specs: [
          `${s.cpuCores} vCPU`,
          `${s.ramTotalGb} GB RAM`,
          `${s.diskTotalGb} GB NVMe`,
        ],
        priceCoins: s.monthlyPriceInr ?? null,
        expiresAt: s.nextDueDate || null,
        createdAt: null,
        dashboardUrl: "/infra/dashboard",
      });
    }
  }

  // Process SparrowX AI Hosting
  if (aiRes.status === "fulfilled") {
    connectors.ai = "connected";
    for (const inst of aiRes.value) {
      services.push({
        id: `ai-${inst.id}`,
        kind: "ai",
        platformLabel: "SparrowX AI Hosting",
        name: inst.name,
        planName: inst.templateName || inst.planId,
        status: inst.status === "live" ? "Active" : inst.status,
        endpoint: inst.publicUrl || `${inst.subdomain}.ai.sparrowx.net`,
        specs: [`${inst.vcpu} vCPU`, `${inst.ramGb} GB RAM`, inst.proxmoxNode].filter(Boolean),
        priceCoins: inst.monthlyInr ?? null,
        expiresAt: null,
        createdAt: inst.createdAt ?? null,
        dashboardUrl: "/ai",
      });
    }
  }

  return {
    ok: true,
    fetchedAt: new Date().toISOString(),
    user: {
      id: claims.sub,
      uid: normalizeFiveDigitUid(claims.uid) || deriveFiveDigitUid(email),
      email,
      fullName: claims.fullName,
      role: claims.role,
      tenantId: claims.tenantId,
    },
    wallet,
    services,
    subscriptions,
    connectors,
  };
}
