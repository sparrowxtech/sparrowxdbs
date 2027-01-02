/**
 * Unified SparrowX Client Area backend aggregator.
 * Fetches strictly real, verified, account-scoped service records and wallet
 * state across all SparrowX platforms (Game Hosting, Cloud DB, Deploy PaaS,
 * Cloud Infra, AI Hosting) for the authenticated Master SSO user.
 */
import * as db from "@/services/database/server/db.server";
import * as ptero from "@/services/game/server/ptero.server";
import { integrations, panelUrl } from "@/services/platform/server/config.server";
import { deriveFiveDigitUid, normalizeFiveDigitUid } from "@/services/auth/lib/user-uid";
import type { MasterSsoClaims } from "@/services/auth/server/master-sso.server";

export type UnifiedServiceKind =
  | "game"
  | "db"
  | "deploy"
  | "infra"
  | "shield"
  | "gateway"
  | "drop";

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
  // Paymenter subscription, invoice & health linkage (optional for backwards compatibility)
  tierKind?: "free" | "paid";
  freeServerId?: string | null;
  canRenewFree?: boolean;
  remoteService?: boolean;
  paymenterServiceId?: string | null;
  subscriptionStatus?: string | null;
  billingCycle?: string | null;
  autoRenew?: boolean | null;
  invoiceId?: string | null;
  invoiceNumber?: string | null;
  invoiceStatus?: "paid" | "unpaid" | "overdue" | "cancelled" | "refunded" | null;
  invoiceAmountInr?: number | null;
  daysUntilRenewal?: number | null;
  dueSoon?: boolean;
  healthState?: "healthy" | "warning" | "degraded" | "offline" | "suspended";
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
  connectors: Record<"game" | "db" | "deploy" | "infra", "connected" | "unavailable">;
  billing?: {
    connected: boolean;
    degraded: boolean;
    degradedReason?: string | undefined;
    unpaidInvoicesCount: number;
    unpaidInvoicesTotalInr: number;
    openTicketsCount: number;
    nextRenewalAt: string | null;
    dueSoonCount: number;
  };
}

function computeDaysUntilRenewal(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return Math.ceil((ms - Date.now()) / 86_400_000);
}

function deriveHealthState(
  status: string,
  invoiceStatus?: string | null,
  dueSoon?: boolean,
): NonNullable<UnifiedServiceItem["healthState"]> {
  const s = status.trim().toLowerCase();
  if (s === "suspended" || s === "banned" || s === "terminated") return "suspended";
  if (s === "offline" || s === "error" || s === "failed" || s === "expired") return "offline";
  if (invoiceStatus === "overdue") return "degraded";
  if (invoiceStatus === "unpaid" || dueSoon || s === "installing" || s === "pending") {
    return "warning";
  }
  return "healthy";
}

function mapPaymenterServiceKeyToKind(serviceKey: string): UnifiedServiceKind {
  const k = serviceKey.trim().toLowerCase();
  if (k === "game") return "game";
  if (k === "db" || k === "postgres" || k === "database") return "db";
  if (k === "deploy" || k === "paas") return "deploy";
  if (k === "gateway" || k === "api") return "gateway";
  if (k === "drop" || k === "file" || k === "vault") return "drop";
  if (k === "shield" || k === "netsec" || k === "waf") return "shield";
  return "infra";
}

function platformMetaForKind(kind: UnifiedServiceKind): { label: string; url: string } {
  switch (kind) {
    case "game":
      return { label: "SparrowX Game Hosting", url: "/game/dashboard" };
    case "db":
      return { label: "SparrowX Cloud DB", url: "/db" };
    case "deploy":
      return { label: "SparrowX Deploy", url: "/deploy" };
    case "gateway":
      return { label: "SparrowX API Gateway", url: "/gateway" };
    case "drop":
      return { label: "SparrowX Drop", url: "/drop" };
    case "shield":
      return { label: "SparrowX NetSec Guard", url: "https://netsec.sparrowx.net/login?sso=master" };
    default:
      return { label: "SparrowX Cloud Infra", url: "/infra/dashboard" };
  }
}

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

  const [gameRes, freeGameRes, dbRes, deployRes, infraRes, billingRes] = await Promise.allSettled([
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

    // 1b. SparrowX Free Game Hosting (dedicated free Pterodactyl pool)
    (async () => {
      const { getFreeHostingPublicStatus } = await import("@/services/game/server/free-hosting.server");
      return getFreeHostingPublicStatus(claims);
    })(),

    // 2. SparrowX Cloud DB (Sovereign PostgreSQL databases scoped strictly to this user)
    (async () => {
      const { listProvisionedDatabases } = await import("@/services/database/server/pg-provisioner.server");
      return listProvisionedDatabases({
        isAdmin: false,
        userEmail: email,
        ...(claims.tenantId ? { tenantId: claims.tenantId } : {}),
      });
    })(),

    // 3. SparrowX Deploy PaaS (Git projects owned by this user)
    (async () => {
      const { listProjectsForActor } = await import("@/services/deploy/server/deploy-store.server");
      return listProjectsForActor({
        id: claims.sub,
        email,
        fullName: claims.fullName,
        role: "client",
      });
    })(),

    // 4. SparrowX Cloud Infra (Proxmox KVM VPS/VDS strictly owned by this user)
    (async () => {
      const proxmoxMod = await import("@/services/infra/server/proxmox.server");
      const data = await proxmoxMod.listManagedInfraServers();
      const ownedServers = data.servers.filter(
        (s) =>
          s.subscriptionStatus !== "terminated" &&
          Boolean(s.ownerEmail) &&
          s.ownerEmail!.trim().toLowerCase() === email,
      );
      const lifecycleSnap =
        typeof proxmoxMod.getInfraServerLifecycleSnapshot === "function"
          ? proxmoxMod.getInfraServerLifecycleSnapshot()
          : null;
      return { ownedServers, lifecycleSnap };
    })(),

    // 5. SparrowX Paymenter Billing Engine (subscriptions, invoices, tickets)
    (async () => {
      const { getClientBillingDashboard } = await import("@/services/billing/server/paymenter-engine.server");
      return getClientBillingDashboard(email);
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
        endpoint: srv.address || `${panelUrl().replace(/^https?:\/\//i, "")}/server/${srv.identifier}`,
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
        tierKind: s.priceCoins <= 0 ? "free" : "paid",
        platformLabel: "SparrowX Game Hosting",
        name: `${s.planName} (${s.serviceType.toUpperCase()})`,
        planName: s.planName,
        status: "Active",
        endpoint: panelUrl().replace(/^https?:\/\//i, ""),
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

  // Process Free Game Hosting Server (dedicated free tier)
  if (freeGameRes.status === "fulfilled") {
    const freeSrv = freeGameRes.value?.user?.existingFreeServer;
    if (freeSrv && freeSrv.status !== "deleted") {
      connectors.game = "connected";
      const statusLabel =
        freeSrv.status === "active"
          ? "Active"
          : freeSrv.status === "suspended"
            ? "Suspended"
            : freeSrv.status === "expired"
              ? "Expired"
              : freeSrv.status;
      const freeSpecs: string[] = [];
      if (freeSrv.ramMb > 0) freeSpecs.push(`${freeSrv.ramMb} MB RAM`);
      if (freeSrv.cpuPct > 0) freeSpecs.push(`${freeSrv.cpuPct}% vCPU`);
      if (freeSrv.diskMb > 0) freeSpecs.push(`${Math.round(freeSrv.diskMb / 1024)} GB NVMe`);
      services.push({
        id: `free-srv-${freeSrv.id}`,
        kind: "game",
        tierKind: "free",
        freeServerId: freeSrv.id,
        canRenewFree: true,
        platformLabel: "SparrowX Free Game",
        name: freeSrv.serverName,
        planName: `${freeSrv.planName} · Free Tier`,
        status: statusLabel,
        endpoint: freeSrv.address || "free.game.sparrowx.net",
        specs: freeSpecs,
        priceCoins: 0,
        expiresAt: freeSrv.nextRenewAt ?? null,
        createdAt: freeSrv.createdAt ?? null,
        dashboardUrl: "/free-hosting",
        secondaryActionLabel: "Free Panel",
        secondaryActionUrl: freeSrv.pteroIdentifier
          ? `https://free.game.sparrowx.net/server/${encodeURIComponent(freeSrv.pteroIdentifier)}`
          : "https://free.game.sparrowx.net",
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
  let infraLifecycleSnap: {
    terminatedIds: Set<string>;
    terminatedOrderIds: Set<string>;
    terminatedVmids: Set<number>;
    activeIds: Set<string>;
  } | null = null;
  if (infraRes.status === "fulfilled") {
    connectors.infra = "connected";
    infraLifecycleSnap = infraRes.value.lifecycleSnap;
    for (const s of infraRes.value.ownedServers) {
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

  // 5. Link every service cleanly to Paymenter subscriptions, renewal countdowns, invoice status, and health
  let billingSummary: UnifiedClientOverview["billing"] = {
    connected: false,
    degraded: true,
    degradedReason:
      "Billing status is temporarily unavailable. Your services remain accessible.",
    unpaidInvoicesCount: 0,
    unpaidInvoicesTotalInr: 0,
    openTicketsCount: 0,
    nextRenewalAt: null,
    dueSoonCount: 0,
  };

  if (billingRes.status === "fulfilled") {
    const payDash = billingRes.value;
    const payServices = payDash.services ?? [];
    const payInvoices = payDash.invoices ?? [];
    const matchedPayIds = new Set<string>();

    const pickInvoiceForService = (paySvcId: string) => {
      const linked = payInvoices.filter((inv) => inv.serviceId === paySvcId);
      if (linked.length === 0) return null;
      return (
        linked.find((inv) => inv.status === "overdue") ??
        linked.find((inv) => inv.status === "unpaid") ??
        linked[0] ??
        null
      );
    };

    for (const item of services) {
      const matchedPay =
        payServices.find((ps) => {
          if (matchedPayIds.has(ps.id)) return false;
          if (ps.status === "terminated" || ps.status === "cancelled") return false;
          const pKind = mapPaymenterServiceKeyToKind(ps.serviceKey);
          if (pKind !== item.kind) return false;
          const ref = String(ps.provisionRef || "").trim().toLowerCase();
          const orderLower = String(ps.orderId || "").trim().toLowerCase();
          const itemIdLower = item.id.toLowerCase();
          if (ref && (itemIdLower.includes(ref) || item.endpoint.toLowerCase().includes(ref))) {
            return true;
          }
          if (orderLower && item.kind === "infra" && itemIdLower === `infra-srv-${orderLower}`) {
            return true;
          }
          const psName = ps.productName.toLowerCase();
          const itName = item.name.toLowerCase();
          if (psName && itName && (psName.includes(itName) || itName.includes(psName))) {
            return true;
          }
          return false;
        }) ??
        payServices.find(
          (ps) =>
            !matchedPayIds.has(ps.id) &&
            ps.status !== "terminated" &&
            ps.status !== "cancelled" &&
            mapPaymenterServiceKeyToKind(ps.serviceKey) === item.kind,
        ) ??
        null;

      if (matchedPay) {
        matchedPayIds.add(matchedPay.id);
        const linkedInv = pickInvoiceForService(matchedPay.id);
        const expiresAt = item.expiresAt || matchedPay.nextDueDate || matchedPay.expiresAt || null;
        const days = computeDaysUntilRenewal(expiresAt);
        const dueSoon =
          matchedPay.status === "active" && days !== null && days >= -3 && days <= 7;
        item.expiresAt = expiresAt;
        item.priceCoins = item.priceCoins ?? matchedPay.priceInr;
        item.tierKind = item.tierKind ?? ((item.priceCoins ?? matchedPay.priceInr) <= 0 ? "free" : "paid");
        item.remoteService = matchedPay.id.startsWith("paym_svc_");
        item.paymenterServiceId = matchedPay.id;
        item.subscriptionStatus = matchedPay.status;
        item.billingCycle = matchedPay.billingCycle;
        item.autoRenew = matchedPay.autoRenew;
        item.invoiceId = linkedInv?.id ?? null;
        item.invoiceNumber = linkedInv?.invoiceNumber ?? null;
        item.invoiceStatus = linkedInv?.status ?? null;
        item.invoiceAmountInr = linkedInv?.totalInr ?? null;
        item.daysUntilRenewal = days;
        item.dueSoon = dueSoon;
        item.healthState = deriveHealthState(
          matchedPay.status === "suspended" ||
            matchedPay.status === "terminated" ||
            matchedPay.status === "cancelled"
            ? "suspended"
            : item.status,
          linkedInv?.status ?? null,
          dueSoon,
        );
      } else {
        const days = computeDaysUntilRenewal(item.expiresAt);
        const dueSoon = days !== null && days >= -3 && days <= 7;
        item.daysUntilRenewal = days;
        item.dueSoon = dueSoon;
        item.healthState = deriveHealthState(item.status, null, dueSoon);
      }
    }

    // Surface Paymenter-managed subscriptions (NetSec Guard, API Gateway, Drop Vault, etc.)
    // that aren't already represented by a live backend connector record
    for (const ps of payServices) {
      if (matchedPayIds.has(ps.id)) continue;
      if (ps.status === "terminated" || ps.status === "cancelled") continue;
      const kind = mapPaymenterServiceKeyToKind(ps.serviceKey);
      if (kind === "infra") {
        const refLower = String(ps.provisionRef || "").trim().toLowerCase();
        const orderLower = String(ps.orderId || "").trim().toLowerCase();
        const isTerminatedInInfra = Boolean(
          infraLifecycleSnap &&
            ((refLower && infraLifecycleSnap.terminatedIds.has(refLower)) ||
              (orderLower &&
                (infraLifecycleSnap.terminatedOrderIds.has(orderLower) ||
                  infraLifecycleSnap.terminatedIds.has(`srv-${orderLower}`)))),
        );
        if (isTerminatedInInfra) continue;
        const isOrphanedProvisionedInfra = Boolean(
          connectors.infra === "connected" &&
            infraLifecycleSnap &&
            (refLower.startsWith("srv-") || refLower.startsWith("pve-")) &&
            !infraLifecycleSnap.activeIds.has(refLower),
        );
        if (isOrphanedProvisionedInfra) {
          void import("@/services/billing/server/paymenter-engine.server")
            .then(({ markInfraPaymenterServicesTerminated }) =>
              markInfraPaymenterServicesTerminated({
                serverId: ps.provisionRef!,
                ownerEmail: email,
                orderId: ps.orderId,
                reason: "Reconciled: provisioned Cloud Infra server no longer exists",
              }),
            )
            .catch(() => {});
          continue;
        }
      }
      const meta = platformMetaForKind(kind);
      const linkedInv = pickInvoiceForService(ps.id);
      const expiresAt = ps.nextDueDate || ps.expiresAt || null;
      const days = computeDaysUntilRenewal(expiresAt);
      const dueSoon = ps.status === "active" && days !== null && days >= -3 && days <= 7;
      const statusLabel =
        ps.status === "active"
          ? "Active"
          : ps.status === "suspended"
            ? "Suspended"
            : ps.status === "pending"
              ? "Pending"
              : ps.status === "cancelled"
                ? "Cancelled"
                : ps.status;

      services.push({
        id: `pay-${ps.id}`,
        kind,
        platformLabel: meta.label,
        name: ps.productName,
        planName: ps.planId || ps.billingCycle,
        status: statusLabel,
        endpoint: ps.provisionRef || ps.id,
        specs: [`₹${ps.priceInr.toLocaleString("en-IN")} / ${ps.billingCycle}`],
        priceCoins: ps.priceInr,
        expiresAt,
        createdAt: ps.createdAt ?? null,
        dashboardUrl:
          typeof ps.metadata?.remoteUrl === "string" && /^https?:\/\//i.test(ps.metadata.remoteUrl)
            ? ps.metadata.remoteUrl
            : meta.url,
        tierKind: ps.priceInr <= 0 ? "free" : "paid",
        remoteService: ps.id.startsWith("paym_svc_"),
        paymenterServiceId: ps.id,
        subscriptionStatus: ps.status,
        billingCycle: ps.billingCycle,
        autoRenew: ps.autoRenew,
        invoiceId: linkedInv?.id ?? null,
        invoiceNumber: linkedInv?.invoiceNumber ?? null,
        invoiceStatus: linkedInv?.status ?? null,
        invoiceAmountInr: linkedInv?.totalInr ?? null,
        daysUntilRenewal: days,
        dueSoon,
        healthState: deriveHealthState(statusLabel, linkedInv?.status ?? null, dueSoon),
      });
    }

    if (!wallet.connected && payDash.kpis.coinsBalance > 0) {
      wallet = { ...wallet, connected: true, coins: payDash.kpis.coinsBalance };
    }

    const activeRenewals = services
      .map((s) => ({ iso: s.expiresAt, days: s.daysUntilRenewal }))
      .filter((r): r is { iso: string; days: number } => Boolean(r.iso) && r.days !== null)
      .sort((a, b) => a.days - b.days);

    billingSummary = {
      connected: true,
      degraded: Boolean(payDash.degraded),
      ...(payDash.degradedReason ? { degradedReason: payDash.degradedReason } : {}),
      unpaidInvoicesCount: payDash.kpis.unpaidInvoicesCount,
      unpaidInvoicesTotalInr: payDash.kpis.unpaidInvoicesTotalInr,
      openTicketsCount: payDash.kpis.openTicketsCount,
      nextRenewalAt: payDash.kpis.nextRenewalAt ?? activeRenewals[0]?.iso ?? null,
      dueSoonCount:
        typeof payDash.kpis.dueSoonCount === "number"
          ? payDash.kpis.dueSoonCount
          : services.filter((s) => s.dueSoon).length,
    };
  } else {
    for (const item of services) {
      const days = computeDaysUntilRenewal(item.expiresAt);
      const dueSoon = days !== null && days >= -3 && days <= 7;
      item.daysUntilRenewal = days;
      item.dueSoon = dueSoon;
      item.healthState = deriveHealthState(item.status, null, dueSoon);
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
    billing: billingSummary,
  };
}
