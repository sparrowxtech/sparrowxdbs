import { getCookie, getRequestHeader } from "@tanstack/react-start/server";
import { env, integrations, panelUrl } from "@/services/platform/server/config.server";
import { decryptText, encryptText, generatePassword, sanitizeUsername } from "@/services/platform/server/crypto.server";
import { deriveFiveDigitUid, normalizeFiveDigitUid } from "@/services/auth/lib/user-uid";
import * as db from "@/services/database/server/db.server";
import * as ptero from "@/services/game/server/ptero.server";
import { checkDbRateLimit } from "@/services/database/server/db-auth.server";
import {
  assertValidPteroIdentifier,
  assertValidPteroIntId,
  checkGameAccountStanding,
  sanitizePublicErrorMessage,
} from "@/services/security/server/tenant-security.server";
import {
  BOOTSTRAP_PRIMARY_ADMIN_EMAIL,
  MASTER_SSO_COOKIE_NAME,
  extractAllCookieValues,
  listAppointedAdminEmailsInDb,
  setUserAdminRoleInDb,
  verifyMasterSsoToken,
  type MasterSsoClaims,
} from "@/services/auth/server/master-sso.server";
import { findPlan, planCostCoins, RENEWAL_DAYS, type ServiceId } from "@/services/platform/lib/services";
import type {
  AdminOverviewData,
  DashboardData,
  ServerView,
  Subscription,
  Transaction,
  TxType,
} from "@/services/game/lib/portal-types";

const DEFAULT_GAME_ADMIN_EMAILS = [BOOTSTRAP_PRIMARY_ADMIN_EMAIL];

export function isPrimaryBootstrapAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === BOOTSTRAP_PRIMARY_ADMIN_EMAIL;
}

export function isGameAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const clean = email.trim().toLowerCase();
  const extra = (env("SPARROWX_GAME_ADMIN_EMAILS") ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return DEFAULT_GAME_ADMIN_EMAILS.includes(clean) || extra.includes(clean);
}

export async function isEffectiveGameAdmin(email: string | null | undefined): Promise<boolean> {
  if (!email) return false;
  if (isGameAdminEmail(email)) return true;
  const clean = email.trim().toLowerCase();
  const appointed = await listAppointedAdminEmailsInDb().catch((): string[] => []);
  return appointed.includes(clean);
}

type DirectPteroCacheEntry = {
  pteroUserId: number;
  pteroUsername: string;
  email: string;
  passwordEnc: string | null;
};

// Process-level fallback cache so Pterodactyl auto-sync, reveal & password reset
// keep working seamlessly even when PostgREST is offline or unconfigured.
const directPteroCache = new Map<string, DirectPteroCacheEntry>();
const lastPteroSyncErrors = new Map<string, string>();
const lastPteroServerErrors = new Map<string, string>();
const lastPteroSyncAt = new Map<string, string>();

export type PanelConnectivityStatus = "connected" | "degraded" | "unlinked" | "unconfigured";

export type PanelHealthMeta = {
  status: PanelConnectivityStatus;
  configured: boolean;
  linked: boolean;
  ssoReady: boolean;
  liveTelemetry: boolean;
  lastSyncedAt: string | null;
  message: string;
};

export type DashboardBillingSummary = {
  activeServices: number;
  suspendedServices: number;
  unpaidInvoices: number;
  unpaidInvoicesTotalInr: number;
  openTickets: number;
  nextDueDate: string | null;
  dueSoonCount: number;
  degraded: boolean;
};

export type GameDashboardPayload = DashboardData & {
  panelHealth: PanelHealthMeta;
  billingSummary: DashboardBillingSummary;
};

export type GameServerView = ServerView & {
  diskUsedMb: number | null;
  uptimeMs: number | null;
  isSuspended: boolean;
  isInstalling: boolean;
  telemetryDegraded: boolean;
  ssoUrl: string;
};

export class PortalError extends Error {
  constructor(
    public code:
      | "UNAUTHENTICATED"
      | "FORBIDDEN"
      | "INSUFFICIENT_COINS"
      | "NOT_FOUND"
      | "BAD_REQUEST"
      | "UNAVAILABLE"
      | "RATE_LIMITED",
    message: string,
  ) {
    super(message);
    this.name = "PortalError";
  }
}

export function resetPortalCachesForTests(): void {
  directPteroCache.clear();
  lastPteroSyncErrors.clear();
  lastPteroServerErrors.clear();
  lastPteroSyncAt.clear();
}

async function assertActiveGameAccount(email: string): Promise<void> {
  const standing = await checkGameAccountStanding(email).catch(() => ({
    isBanned: false,
    banReason: null,
  }));
  if (standing.isBanned) {
    throw new PortalError("FORBIDDEN", "Your account is suspended from SparrowX Game Hosting.");
  }
  const { isMemberBlocked } = await import("@/services/billing/server/paymenter-engine.server");
  const memberStanding = await isMemberBlocked(email).catch(() => ({
    blocked: false,
    status: "active" as const,
  }));
  if (memberStanding.blocked) {
    throw new PortalError("FORBIDDEN", "Your account is suspended from SparrowX Game Hosting.");
  }
}

function enforceActionRateLimit(
  scope: string,
  email: string,
  limit: number,
  windowMs = 60_000,
): void {
  const key = `${scope}:${email.trim().toLowerCase()}`;
  const res = checkDbRateLimit(key, limit, windowMs);
  if (!res.allowed) {
    throw new PortalError(
      "RATE_LIMITED",
      `Too many requests. Please retry in ${res.retryAfterSec}s.`,
    );
  }
}

function buildPanelHealthMeta(input: {
  configured: boolean;
  linked: boolean;
  ssoReady: boolean;
  liveTelemetry: boolean;
  email: string;
}): PanelHealthMeta {
  const cleanEmail = input.email.trim().toLowerCase();
  const syncError = lastPteroSyncErrors.get(cleanEmail) ?? lastPteroServerErrors.get(cleanEmail) ?? null;
  const lastSyncedAt = lastPteroSyncAt.get(cleanEmail) ?? null;

  if (!input.configured) {
    return {
      status: "unconfigured",
      configured: false,
      linked: false,
      ssoReady: false,
      liveTelemetry: false,
      lastSyncedAt,
      message: "Game Panel integration is not configured.",
    };
  }
  if (syncError) {
    return {
      status: "degraded",
      configured: true,
      linked: input.linked,
      ssoReady: input.ssoReady,
      liveTelemetry: input.liveTelemetry,
      lastSyncedAt,
      message: sanitizePublicErrorMessage(syncError, "Game Panel sync is temporarily degraded."),
    };
  }
  if (!input.linked) {
    return {
      status: "unlinked",
      configured: true,
      linked: false,
      ssoReady: false,
      liveTelemetry: input.liveTelemetry,
      lastSyncedAt,
      message: "Game Panel account link is pending.",
    };
  }
  if (!input.ssoReady) {
    return {
      status: "degraded",
      configured: true,
      linked: true,
      ssoReady: false,
      liveTelemetry: input.liveTelemetry,
      lastSyncedAt,
      message: "Panel API synced; 1-click SSO bridge is temporarily unavailable.",
    };
  }
  return {
    status: "connected",
    configured: true,
    linked: true,
    ssoReady: true,
    liveTelemetry: input.liveTelemetry,
    lastSyncedAt,
    message: "Connected to Game Panel",
  };
}

const uid = () => crypto.randomUUID();
const daysFromNow = (d: number) => new Date(Date.now() + d * 86400000).toISOString();

// ---------------- Authenticated Google / Master SSO Context ----------------

async function readAuthenticatedGoogleUser(): Promise<MasterSsoClaims | null> {
  try {
    const cookieHeader = getRequestHeader("cookie") ?? null;
    const candidates = new Set<string>();
    const directCookie = getCookie(MASTER_SSO_COOKIE_NAME);
    if (directCookie) candidates.add(directCookie);
    for (const token of extractAllCookieValues(cookieHeader, MASTER_SSO_COOKIE_NAME)) {
      candidates.add(token);
    }
    for (const rawCookie of candidates) {
      const verified = await verifyMasterSsoToken(rawCookie);
      if (verified) return verified;
    }
    return null;
  } catch {
    return null;
  }
}

async function requireGoogleUser(): Promise<MasterSsoClaims> {
  const claims = await readAuthenticatedGoogleUser();
  if (!claims) {
    throw new PortalError("UNAUTHENTICATED", "Please sign in with Google");
  }
  return claims;
}

async function tryDecrypt(stored: string | null | undefined): Promise<string | null> {
  if (!stored) return null;
  try {
    return await decryptText(stored);
  } catch {
    return null;
  }
}

/**
 * Ensures the signed-in Google user is matched to the exact live Pterodactyl user
 * (by verified ID or exact email), fixing any stale/mismatched username or ID in DB.
 */
async function syncLivePteroUser(
  claims: MasterSsoClaims,
  client: db.ClientRow | null,
): Promise<{
  client: db.ClientRow | null;
  pteroUserId: number;
  pteroUsername: string;
  email: string;
  passwordEnc: string | null;
} | null> {
  if (!integrations().pterodactyl) {
    lastPteroSyncErrors.set(
      claims.email.trim().toLowerCase(),
      "Game Panel API is not configured on this server.",
    );
    return null;
  }

  const email = claims.email.trim().toLowerCase();
  const displayName = claims.fullName || email.split("@")[0] || "player";
  const cached = directPteroCache.get(email);

  try {
    let liveUser: Awaited<ReturnType<typeof ptero.getUserById>> = null;
    const candidateId = client?.ptero_user_id ?? cached?.pteroUserId ?? null;

    if (candidateId) {
      const byId = await ptero.getUserById(candidateId).catch(() => null);
      if (byId && byId.email.trim().toLowerCase() === email) {
        liveUser = byId;
      }
    }

    if (!liveUser) {
      liveUser = await ptero.findUserByEmail(email);
    }

    const shouldBeAdmin = await isEffectiveGameAdmin(email);

    let passwordEnc: string | null = cached?.passwordEnc ?? client?.ptero_password_enc ?? null;
    if (passwordEnc && !(await tryDecrypt(passwordEnc))) {
      passwordEnc = null;
    }

    if (!liveUser) {
      const freshPassword = generatePassword();
      liveUser = await ptero.createUser({
        email,
        username: sanitizeUsername(displayName, claims.sub),
        firstName: displayName,
        password: freshPassword,
        rootAdmin: shouldBeAdmin,
      });
      passwordEnc = await encryptText(freshPassword);
    } else if (Boolean(liveUser.root_admin) !== shouldBeAdmin) {
      const currentUser = liveUser;
      liveUser = await ptero
        .setUserRootAdmin(currentUser.id, shouldBeAdmin, currentUser)
        .catch(() => currentUser);
    }

    let updatedClient = client;
    if (
      updatedClient &&
      (updatedClient.ptero_user_id !== liveUser.id ||
        updatedClient.ptero_username !== liveUser.username ||
        (passwordEnc && updatedClient.ptero_password_enc !== passwordEnc))
    ) {
      updatedClient = await db
        .updateClient(updatedClient.id, {
          ptero_user_id: liveUser.id,
          ptero_username: liveUser.username,
          ...(passwordEnc ? { ptero_password_enc: passwordEnc } : {}),
        })
        .catch(() => updatedClient);
    }

    directPteroCache.set(email, {
      pteroUserId: liveUser.id,
      pteroUsername: liveUser.username,
      email: liveUser.email,
      passwordEnc,
    });
    lastPteroSyncErrors.delete(email);
    lastPteroSyncAt.set(email, new Date().toISOString());

    return {
      client: updatedClient,
      pteroUserId: liveUser.id,
      pteroUsername: liveUser.username,
      email: liveUser.email,
      passwordEnc,
    };
  } catch (err) {
    const msg =
      err instanceof ptero.PteroError
        ? `Game Panel API temporarily returned HTTP ${err.status}.`
        : "Unable to reach Game Panel API. Please retry shortly.";
    lastPteroSyncErrors.set(email, msg);
    return null;
  }
}

/**
 * Ensures the signed-in Google user has a real `public.clients` record (and Pterodactyl
 * panel user when Pterodactyl API is configured). Never fabricates mock records.
 */
export async function resolveLiveClient(claims: MasterSsoClaims): Promise<db.ClientRow | null> {
  const ints = integrations();
  if (!ints.database) return null;

  const email = claims.email.trim().toLowerCase();
  const externalKey = `google:${claims.sub}`;
  const displayName = claims.fullName || email.split("@")[0] || "player";

  try {
    let client =
      (await db.findClientByEmail(email)) ??
      (await db.findClientByDiscordId(externalKey));

    if (!client) {
      client = await db.insertClient({
        discord_id: externalKey,
        discord_username: displayName,
        discord_avatar: null,
        email,
        ptero_user_id: null,
        ptero_username: null,
        ptero_password_enc: null,
      });
    } else if (client.email !== email || client.discord_username !== displayName) {
      client = await db.updateClient(client.id, {
        discord_username: displayName,
        email,
      });
    }

    if (ints.pterodactyl) {
      const synced = await syncLivePteroUser(claims, client);
      if (synced?.client) {
        client = synced.client;
      }
    }

    return client;
  } catch (err) {
    console.warn("[SparrowX Game Portal] Live PostgREST client lookup unavailable:", err);
    return null;
  }
}

export async function sessionSummary() {
  const claims = await readAuthenticatedGoogleUser();
  if (!claims) return null;
  return {
    id: claims.sub,
    email: claims.email,
    username: claims.fullName || claims.email.split("@")[0] || "Player",
    avatarUrl: null as string | null,
  };
}

/**
 * Ensures the signed-in Google user has a live Pterodactyl account under their exact
 * Google email ID even if PostgREST is offline.
 */
async function ensureDirectPteroAccount(claims: MasterSsoClaims): Promise<DirectPteroCacheEntry | null> {
  const synced = await syncLivePteroUser(claims, null);
  if (!synced) return null;
  return {
    pteroUserId: synced.pteroUserId,
    pteroUsername: synced.pteroUsername,
    email: synced.email,
    passwordEnc: synced.passwordEnc,
  };
}

export async function dashboard(): Promise<GameDashboardPayload> {
  const claims = await requireGoogleUser();
  const ints = integrations();
  const client = await resolveLiveClient(claims);
  const email = claims.email.trim().toLowerCase();
  const cachedBefore = directPteroCache.get(email) ?? null;
  const directPtero =
    !client?.ptero_user_id && !cachedBefore ? await ensureDirectPteroAccount(claims) : null;
  const cachedDirect = directPteroCache.get(email) ?? directPtero;
  const username = claims.email.split("@")[0] || "player";
  const pteroUserId = client?.ptero_user_id ?? cachedDirect?.pteroUserId ?? null;
  const base = panelUrl();

  const [hasValidPassword, ssoReady, billing] = await Promise.all([
    Promise.all([tryDecrypt(cachedDirect?.passwordEnc), tryDecrypt(client?.ptero_password_enc)]).then(
      ([a, b]) => Boolean(a || b),
    ),
    pteroUserId && ints.pterodactyl
      ? import("@/services/game/server/ptero-sso.server")
          .then(({ isPteroSsoReady }) => isPteroSsoReady(base))
          .catch(() => false)
      : Promise.resolve(false),
    import("@/services/billing/server/paymenter-engine.server")
      .then(({ getClientBillingDashboard }) => getClientBillingDashboard(email))
      .catch(() => null),
  ]);

  const panelHealth = buildPanelHealthMeta({
    configured: ints.pterodactyl,
    linked: Boolean(pteroUserId),
    ssoReady,
    liveTelemetry: ints.pteroLiveUsage,
    email,
  });

  const billingSummary: DashboardBillingSummary = billing
    ? {
        activeServices: billing.kpis.activeServices,
        suspendedServices: billing.kpis.suspendedServices,
        unpaidInvoices: billing.kpis.unpaidInvoicesCount,
        unpaidInvoicesTotalInr: billing.kpis.unpaidInvoicesTotalInr,
        openTickets: billing.kpis.openTicketsCount,
        nextDueDate: billing.kpis.nextDueDate ?? billing.kpis.nextRenewalAt ?? null,
        dueSoonCount: billing.kpis.dueSoonCount ?? 0,
        degraded: Boolean(billing.degraded),
      }
    : {
        activeServices: 0,
        suspendedServices: 0,
        unpaidInvoices: 0,
        unpaidInvoicesTotalInr: 0,
        openTickets: 0,
        nextDueDate: null,
        dueSoonCount: 0,
        degraded: true,
      };

  return {
    mode: "live",
    isAdmin: await isEffectiveGameAdmin(claims.email),
    user: {
      id: claims.sub,
      uid:
        normalizeFiveDigitUid(client?.user_uid) ??
        normalizeFiveDigitUid(claims.uid) ??
        deriveFiveDigitUid(claims.email),
      email: claims.email,
      username,
      globalName: claims.fullName || username,
      avatarUrl: null,
    },
    coins: client?.coins ?? 0,
    panel: {
      url: base,
      username: cachedDirect?.pteroUsername ?? client?.ptero_username ?? null,
      hasPassword: hasValidPassword,
      email: cachedDirect?.email ?? client?.email ?? claims.email,
    },
    integrations: ints,
    panelHealth,
    billingSummary,
  };
}

export async function revealPassword(): Promise<string> {
  const claims = await requireGoogleUser();
  const email = claims.email.trim().toLowerCase();
  await assertActiveGameAccount(email);
  enforceActionRateLimit("game-pw-reveal", email, 15, 60_000);

  // Check freshest in-memory cache first (guaranteed up-to-date right after a password reset)
  const cached = directPteroCache.get(email);
  const fromCache = await tryDecrypt(cached?.passwordEnc);
  if (fromCache) return fromCache;

  const client = await resolveLiveClient(claims);
  const fromDb = await tryDecrypt(client?.ptero_password_enc);
  if (fromDb) return fromDb;

  const direct = await ensureDirectPteroAccount(claims);
  const fromDirect = await tryDecrypt(direct?.passwordEnc);
  if (fromDirect) return fromDirect;

  throw new PortalError(
    "NOT_FOUND",
    "No panel password saved yet for this account — click Reset Password to generate and view a synced password.",
  );
}

export async function resetPassword(
  customPassword?: string,
): Promise<{ password: string; username: string; email: string }> {
  const claims = await requireGoogleUser();
  const email = claims.email.trim().toLowerCase();
  await assertActiveGameAccount(email);
  enforceActionRateLimit("game-pw-reset", email, 5, 60_000);

  const client = await resolveLiveClient(claims);
  const synced = await syncLivePteroUser(claims, client);

  const pteroUserId = synced?.pteroUserId ?? client?.ptero_user_id ?? null;
  if (!pteroUserId) {
    throw new PortalError(
      "NOT_FOUND",
      "Game Panel account is not linked yet. Please retry once panel sync completes.",
    );
  }

  const pw = customPassword?.trim() || generatePassword();
  if (pw.length < 8 || pw.length > 64) {
    throw new PortalError("BAD_REQUEST", "Password must be between 8 and 64 characters");
  }

  let updatedUser: Awaited<ReturnType<typeof ptero.setUserPassword>>;
  try {
    updatedUser = await ptero.setUserPassword(pteroUserId, pw);
  } catch (err) {
    throw new PortalError("UNAVAILABLE", ptero.formatPteroError(err));
  }
  const enc = await encryptText(pw);

  if (client) {
    await db
      .updateClient(client.id, {
        ptero_user_id: updatedUser.id,
        ptero_username: updatedUser.username,
        ptero_password_enc: enc,
      })
      .catch((err) => {
        console.warn("[SparrowX Game Portal] Failed to persist updated panel password to DB:", err);
      });
  }

  directPteroCache.set(email, {
    pteroUserId: updatedUser.id,
    pteroUsername: updatedUser.username,
    email: updatedUser.email,
    passwordEnc: enc,
  });

  return {
    password: pw,
    username: updatedUser.username,
    email: updatedUser.email,
  };
}

export async function subscriptions(): Promise<Subscription[]> {
  const claims = await requireGoogleUser();
  const client = await resolveLiveClient(claims);
  if (!client) return [];
  return db.listSubscriptions(client.id);
}

export async function renewSubscription(subscriptionId: string, days = RENEWAL_DAYS) {
  const claims = await requireGoogleUser();
  const email = claims.email.trim().toLowerCase();
  await assertActiveGameAccount(email);
  enforceActionRateLimit("game-renew", email, 10, 60_000);

  if (!Number.isInteger(days) || days < 1 || days > 365) {
    throw new PortalError("BAD_REQUEST", "Renewal duration must be between 1 and 365 days.");
  }

  const client = await resolveLiveClient(claims);
  if (!client) {
    throw new PortalError("UNAVAILABLE", "Database connection is required to renew subscriptions.");
  }
  const subs = await db.listSubscriptions(client.id);
  const sub = subs.find((s) => s.id === subscriptionId);
  if (!sub) {
    throw new PortalError("NOT_FOUND", "Subscription not found on your account.");
  }
  if (sub.status === "cancelled") {
    throw new PortalError("BAD_REQUEST", "Cancelled subscriptions cannot be renewed.");
  }
  const cost = Math.max(1, Math.round((sub.priceCoins * days) / RENEWAL_DAYS));
  let balance: number;
  try {
    balance = await db.spendCoins(
      client.id,
      cost,
      `Renewed ${sub.planName} (${sub.serviceType}) for +${days} days`,
    );
  } catch (e) {
    if (e instanceof db.DbError && e.body.includes("insufficient_coins")) {
      throw new PortalError("INSUFFICIENT_COINS", `You need ${Math.max(1, cost - client.coins)} more SparrowCoins to renew`);
    }
    throw e;
  }

  const baseTime = Math.max(Date.now(), new Date(sub.expiresAt).getTime());
  const nextExpiry = new Date(baseTime + days * 86400000).toISOString();
  let updated: Subscription;
  try {
    updated = await db.updateSubscription(sub.id, {
      status: "active",
      expires_at: nextExpiry,
    });
  } catch {
    await db
      .creditCoins(
        client.id,
        cost,
        "refund",
        `Refund: ${sub.planName} renewal failed`,
        `renew-refund:${uid()}`,
      )
      .catch(() => {});
    throw new PortalError("UNAVAILABLE", "Subscription renewal failed and your credits were refunded.");
  }

  if (sub.pteroServerId && integrations().pterodactyl) {
    await ptero.unsuspendServer(sub.pteroServerId).catch(() => {});
  }

  void import("@/services/billing/server/paymenter-engine.server")
    .then(({ syncGameSubscriptionRenewalToPaymenter }) =>
      syncGameSubscriptionRenewalToPaymenter({
        email: client.email ?? claims.email,
        pteroServerId: sub.pteroServerId,
        subscriptionId: sub.id,
        planName: sub.planName,
        serviceType: sub.serviceType,
        priceCoins: cost,
        days,
        nextExpiry,
      }),
    )
    .catch(() => {});

  void import("@/services/platform/server/discord-webhook.server")
    .then(({ emitServerTelemetry }) =>
      emitServerTelemetry({
        category: "billing",
        severity: "info",
        service: "SparrowX Game Hosting",
        title: `Subscription Renewed · ${sub.planName} (+${days}d)`,
        fields: {
          Customer: client.email ?? claims.email,
          Plan: sub.planName,
          "Coins Spent": cost,
          "New Expiry": nextExpiry,
          "Remaining Balance": balance,
        },
      }),
    )
    .catch(() => {});

  return { coins: balance, subscription: updated };
}

export async function transactions(): Promise<Transaction[]> {
  const claims = await requireGoogleUser();
  const client = await resolveLiveClient(claims);
  if (!client) return [];
  return db.listTransactions(client.id);
}

export async function servers(): Promise<GameServerView[]> {
  const claims = await requireGoogleUser();
  const email = claims.email.trim().toLowerCase();
  const client = await resolveLiveClient(claims);
  const direct = !client?.ptero_user_id ? await ensureDirectPteroAccount(claims) : null;
  const pteroUserId = client?.ptero_user_id ?? direct?.pteroUserId ?? null;
  if (!pteroUserId || !integrations().pterodactyl) return [];

  const base = panelUrl();
  let live: ptero.LiveServer[];
  const subsPromise = client ? db.listSubscriptions(client.id).catch(() => []) : Promise.resolve([]);
  try {
    live = await ptero.listUserServers(pteroUserId);
    lastPteroServerErrors.delete(email);
    lastPteroSyncAt.set(email, new Date().toISOString());
  } catch (err) {
    lastPteroServerErrors.set(email, ptero.formatPteroError(err));
    return [];
  }
  const subs = await subsPromise;

  return live.map((s) => {
    const sub = subs.find((x) => x.pteroServerId === s.id);
    return {
      id: String(s.id),
      identifier: s.identifier,
      name: s.name,
      description: s.description,
      service: sub?.serviceType ?? null,
      planName: sub?.planName ?? null,
      nestId: s.nestId,
      eggId: s.eggId,
      eggName: s.eggName,
      dockerImage: s.dockerImage,
      status: s.status,
      address: s.address,
      ramLimitMb: s.ramLimitMb,
      ramUsedMb: s.ramUsedMb,
      cpuLimit: s.cpuLimit,
      cpuUsed: s.cpuUsed,
      diskLimitGb: s.diskLimitGb,
      diskUsedMb: s.diskUsedMb ?? null,
      uptimeMs: s.uptimeMs ?? null,
      isSuspended: Boolean(s.isSuspended || s.status === "SUSPENDED"),
      isInstalling: Boolean(s.isInstalling || s.status === "INSTALLING"),
      telemetryDegraded: Boolean(s.telemetryDegraded),
      expiresAt: sub?.expiresAt ?? null,
      manageUrl: `${base}/server/${s.identifier}`,
      ssoUrl: `/api/game/panel-sso?next=${encodeURIComponent(`/server/${s.identifier}`)}`,
    };
  });
}

async function requireOwnedServer(
  serverId: number,
  options?: { allowSuspended?: boolean },
): Promise<{ email: string; pteroUserId: number; server: ptero.LiveServer }> {
  const claims = await requireGoogleUser();
  const email = claims.email.trim().toLowerCase();
  await assertActiveGameAccount(email);

  let validServerId: number;
  try {
    validServerId = assertValidPteroIntId(serverId, "serverId");
  } catch {
    throw new PortalError("BAD_REQUEST", "Invalid server ID.");
  }

  const client = await resolveLiveClient(claims);
  const direct = !client?.ptero_user_id ? await ensureDirectPteroAccount(claims) : null;
  const pteroUserId = client?.ptero_user_id ?? direct?.pteroUserId ?? null;
  if (!pteroUserId || !integrations().pterodactyl) {
    throw new PortalError("NOT_FOUND", "Game Panel account is not linked yet.");
  }

  let owned: ptero.LiveServer[];
  try {
    owned = await ptero.listUserServers(pteroUserId);
  } catch (err) {
    throw new PortalError("UNAVAILABLE", ptero.formatPteroError(err));
  }

  const server = owned.find((s) => s.id === validServerId);
  if (!server) {
    throw new PortalError("FORBIDDEN", "Server does not belong to your account.");
  }
  if (!options?.allowSuspended && (server.status === "SUSPENDED" || server.isSuspended)) {
    throw new PortalError("FORBIDDEN", "This server is suspended. Renew or contact support to restore access.");
  }
  return { email, pteroUserId, server };
}

export async function getEggDetails(nestId?: number, eggId?: number, service?: ServiceId) {
  await requireGoogleUser();
  if (!integrations().pterodactyl) {
    throw new PortalError("UNAVAILABLE", "Game panel API is not configured on this server.");
  }
  let targetNest = nestId;
  let targetEgg = eggId;
  if ((!targetNest || !targetEgg) && service) {
    let def: { nest: number; egg: number } | null = null;
    try {
      def = await ptero.resolveDefaultEggForServiceLive(service);
    } catch (e) {
      throw new PortalError("UNAVAILABLE", ptero.formatPteroError(e));
    }
    if (!def) {
      throw new PortalError(
        "NOT_FOUND",
        `No installed ${service.toUpperCase()} egg found on Pterodactyl Panel. Import the egg or set PTERO_EGG_${service.toUpperCase()}.`,
      );
    }
    targetNest = def.nest;
    targetEgg = def.egg;
  }
  if (!targetNest || !targetEgg) {
    throw new PortalError("BAD_REQUEST", "Provide nestId & eggId or service.");
  }
  try {
    const details = await ptero.getEggDetails(targetNest, targetEgg);
    return {
      ...details,
      variables: details.variables.filter((v) => v.userViewable),
    };
  } catch (e) {
    throw new PortalError("UNAVAILABLE", e instanceof Error ? e.message : "Unable to load egg configuration");
  }
}

export async function getServerConfig(serverId: number) {
  await requireOwnedServer(serverId, { allowSuspended: true });
  try {
    return await ptero.getServerConfig(serverId);
  } catch (e) {
    throw new PortalError("UNAVAILABLE", ptero.formatPteroError(e));
  }
}

export async function updateServerConfig(input: {
  serverId: number;
  name?: string | undefined;
  description?: string | undefined;
  targetNestId?: number | undefined;
  targetEggId?: number | undefined;
  dockerImage?: string | undefined;
  environment?: Record<string, string> | undefined;
  reinstallAfter?: boolean | undefined;
  restartAfter?: boolean | undefined;
}) {
  const { email, server } = await requireOwnedServer(input.serverId);
  enforceActionRateLimit("game-config", email, 12, 60_000);
  try {
    if (typeof input.name === "string" && input.name.trim().length > 0) {
      await ptero.updateServerDetails(input.serverId, {
        name: input.name.trim(),
        ...(input.description !== undefined ? { description: input.description } : {}),
      });
    }

    const updated = await ptero.updateServerStartupConfig(input.serverId, {
      ...(input.targetNestId !== undefined ? { targetNestId: input.targetNestId } : {}),
      ...(input.targetEggId !== undefined ? { targetEggId: input.targetEggId } : {}),
      ...(input.dockerImage !== undefined ? { dockerImage: input.dockerImage } : {}),
      ...(input.environment !== undefined ? { environment: input.environment } : {}),
    });

    if (input.reinstallAfter) {
      await ptero.reinstallServer(input.serverId);
    } else if (input.restartAfter) {
      await ptero.sendServerPower(server.identifier, "restart").catch(() => {});
    }

    return updated;
  } catch (e) {
    throw new PortalError("UNAVAILABLE", ptero.formatPteroError(e));
  }
}

export async function triggerServerReinstall(serverId: number) {
  const { email, server } = await requireOwnedServer(serverId);
  enforceActionRateLimit("game-reinstall", email, 4, 60_000);
  if (server.status === "INSTALLING" || server.isInstalling) {
    throw new PortalError("BAD_REQUEST", "Server is already installing.");
  }
  try {
    await ptero.reinstallServer(serverId);
    return { ok: true, message: "Server reinstall queued in SparrowX Game Panel." };
  } catch (e) {
    throw new PortalError("UNAVAILABLE", ptero.formatPteroError(e));
  }
}

export async function deploy(
  planId: string,
  serverName: string,
  eggOverride?: {
    nestId: number;
    eggId: number;
    dockerImage?: string | undefined;
    environment?: Record<string, string> | undefined;
  },
) {
  const found = findPlan(planId);
  if (!found) throw new PortalError("BAD_REQUEST", "Unknown plan");
  const { service, plan } = found;
  const cost = planCostCoins(plan);
  const name = serverName.trim() || `${plan.name} Server`;

  const claims = await requireGoogleUser();
  await assertActiveGameAccount(claims.email);
  enforceActionRateLimit("game-deploy", claims.email, 6, 60_000);
  const client = await resolveLiveClient(claims);
  if (!client?.ptero_user_id) {
    throw new PortalError(
      "UNAVAILABLE",
      "Pterodactyl game panel & sovereign database must be connected before deploying a server.",
    );
  }

  // Pre-flight egg verification before debiting SparrowCoins so unconfigured/missing eggs
  // never pollute the user's ledger with rolled-back purchase + refund pairs.
  if (!eggOverride) {
    let resolvedEgg: { nest: number; egg: number } | null = null;
    try {
      resolvedEgg = await ptero.resolveDefaultEggForServiceLive(service.id);
    } catch (e) {
      throw new PortalError("UNAVAILABLE", ptero.formatPteroError(e));
    }
    if (!resolvedEgg) {
      throw new PortalError(
        "UNAVAILABLE",
        `No installed ${service.id.toUpperCase()} egg found on Pterodactyl Panel. Import the ${service.id} egg or set PTERO_EGG_${service.id.toUpperCase()}="nest:egg".`,
      );
    }
  }

  let balance: number;
  try {
    balance = await db.spendCoins(client.id, cost, `Deployed ${plan.name} (${service.name})`);
  } catch (e) {
    if (e instanceof db.DbError && e.body.includes("insufficient_coins")) {
      throw new PortalError("INSUFFICIENT_COINS", `You need ${cost - client.coins} more SparrowCoins`);
    }
    throw e;
  }

  let createdPteroServerId: number | null = null;
  try {
    const cleanEggOverride = eggOverride
      ? {
          nestId: eggOverride.nestId,
          eggId: eggOverride.eggId,
          ...(eggOverride.dockerImage !== undefined ? { dockerImage: eggOverride.dockerImage } : {}),
          ...(eggOverride.environment !== undefined ? { environment: eggOverride.environment } : {}),
        }
      : undefined;
    const srv = await ptero.createServer({
      userId: client.ptero_user_id,
      name,
      service: service.id,
      plan,
      ...(cleanEggOverride ? { eggOverride: cleanEggOverride } : {}),
    });
    createdPteroServerId = srv.id;
    const insertedSub = await db.insertSubscription({
      client_id: client.id,
      ptero_server_id: srv.id,
      service_type: service.id,
      plan_name: plan.name,
      price_coins: cost,
      status: "active",
      expires_at: daysFromNow(RENEWAL_DAYS),
    });
    void import("@/services/billing/server/paymenter-engine.server")
      .then(({ syncGameServerDeploymentToPaymenter }) =>
        syncGameServerDeploymentToPaymenter({
          email: client.email ?? claims.email,
          userName: claims.fullName,
          serverName: name,
          pteroServerId: srv.id,
          pteroIdentifier: srv.identifier,
          serviceType: service.id,
          planId: plan.id,
          planName: plan.name,
          priceCoins: cost,
          expiresAt: insertedSub.expiresAt,
          subscriptionId: insertedSub.id,
        }),
      )
      .catch(() => {});
    void import("@/services/platform/server/discord-webhook.server")
      .then(({ sendDiscordTelemetry }) =>
        sendDiscordTelemetry({
          category: "deploy",
          severity: "info",
          service: "SparrowX Game Hosting",
          title: `Game Server Deployed — ${name}`,
          fields: {
            Email: claims.email,
            Service: service.name,
            Plan: plan.name,
            "Cost (Coins)": `${cost} SparrowCoins`,
            "Balance After": `${balance} SparrowCoins`,
            "Pterodactyl Server ID": srv.id,
            Identifier: srv.identifier,
          },
        }),
      )
      .catch(() => {});
    void import("@/services/platform/server/discord-webhook.server")
      .then(({ emitServerTelemetry }) =>
        emitServerTelemetry({
          category: "billing",
          severity: "info",
          service: "SparrowX Game Hosting",
          title: `Game Server Subscription Purchased · ${plan.name}`,
          fields: {
            Customer: client.email ?? claims.email,
            "Server Name": name,
            Plan: plan.name,
            "Coins Spent": cost,
            "Remaining Balance": balance,
          },
        }),
      )
      .catch(() => {});
    return { coins: balance, serverName: name };
  } catch (e) {
    // Security (M-10): Delete orphaned Pterodactyl server if DB subscription write failed before refunding coins
    if (createdPteroServerId !== null) {
      await ptero.deleteServer(createdPteroServerId).catch(() => {});
    }
    const refund = await db.creditCoins(
      client.id,
      cost,
      "refund",
      `Refund: ${plan.name} deploy failed`,
      `refund:${uid()}`,
    );
    console.error("Deploy failed, refunded", e);
    void import("@/services/platform/server/discord-webhook.server")
      .then(({ emitServerTelemetry }) =>
        emitServerTelemetry({
          category: "error",
          severity: "high",
          service: "SparrowX Game Hosting",
          title: `Game Deploy Failed (Refunded ${cost} Coins) · ${plan.name}`,
          description: ptero.formatPteroError(e),
          fields: {
            Customer: client.email ?? claims.email,
            Plan: plan.name,
            "Refunded Coins": cost,
            "Balance After Refund": refund.balance,
          },
        }),
      )
      .catch(() => {});
    throw new PortalError(
      "UNAVAILABLE",
      `Deployment failed and ${cost} coins were refunded (balance ${refund.balance}). ${ptero.formatPteroError(e)}`,
    );
  }
}

export async function redeemPromo(rawCode: string) {
  const code = rawCode.trim().toUpperCase();
  const claims = await requireGoogleUser();
  const client = await resolveLiveClient(claims);
  if (!client) {
    throw new PortalError("UNAVAILABLE", "Database connection is required to redeem promo codes.");
  }
  const { redeemPromoCodeEnhanced } = await import("@/services/billing/server/promo-codes.server");
  let res: Awaited<ReturnType<typeof redeemPromoCodeEnhanced>>;
  try {
    res = await redeemPromoCodeEnhanced(client.id, code);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not redeem promo code.";
    if (/not valid/i.test(msg)) throw new PortalError("NOT_FOUND", msg);
    throw new PortalError("BAD_REQUEST", msg);
  }
  void import("@/services/platform/server/discord-webhook.server")
    .then(({ emitServerTelemetry }) =>
      emitServerTelemetry({
        category: "billing",
        severity: "info",
        service: "SparrowX Game Hosting",
        title: `Promo Code Redeemed · ${code} (${res.rewardDesc})`,
        fields: { Customer: client.email ?? claims.email, Code: code, Reward: res.rewardDesc, Balance: res.coins },
      }),
    )
    .catch(() => {});
  return { coins: res.coins, added: res.addedCoins, rewardDesc: res.rewardDesc, rewardType: res.rewardType };
}

export async function liveClientId(): Promise<string> {
  const claims = await requireGoogleUser();
  const client = await resolveLiveClient(claims);
  if (!client) {
    throw new PortalError("UNAVAILABLE", "Database connection is not active on this server.");
  }
  return client.id;
}

export async function creditTopup(clientId: string, coins: number, paymentId: string) {
  return db.creditCoins(
    clientId,
    coins,
    "topup" as TxType,
    "UPI / Card top-up via SparrowX Pay",
    `razorpay:${paymentId}`,
  );
}

/**
 * Ensures an email's Pterodactyl `root_admin` flag matches its Client Area admin role.
 * Never demotes bootstrap or env-configured admins, and swallows panel network failures
 * so Client Area IAM updates never fail when Pterodactyl is temporarily unreachable.
 */
export async function syncPteroAdminRoleForEmail(
  email: string,
  options?: { pteroUserId?: number | null; forceAdmin?: boolean },
): Promise<{ synced: boolean; rootAdmin: boolean; pteroUserId: number | null }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !integrations().pterodactyl) {
    return { synced: false, rootAdmin: false, pteroUserId: null };
  }

  const shouldBeAdmin =
    options?.forceAdmin !== undefined
      ? Boolean(options.forceAdmin) || isGameAdminEmail(cleanEmail)
      : await isEffectiveGameAdmin(cleanEmail);

  try {
    let liveUser: ptero.PteroUserAttributes | null = null;
    if (options?.pteroUserId) {
      const byId = await ptero.getUserById(options.pteroUserId).catch(() => null);
      if (byId && byId.email.trim().toLowerCase() === cleanEmail) {
        liveUser = byId;
      }
    }
    if (!liveUser) {
      liveUser = await ptero.findUserByEmail(cleanEmail);
    }
    if (!liveUser) {
      return { synced: false, rootAdmin: shouldBeAdmin, pteroUserId: null };
    }
    const updated = await ptero.setUserRootAdmin(liveUser.id, shouldBeAdmin, liveUser);
    return {
      synced: true,
      rootAdmin: Boolean(updated.root_admin),
      pteroUserId: updated.id,
    };
  } catch {
    return { synced: false, rootAdmin: shouldBeAdmin, pteroUserId: null };
  }
}

/**
 * Proactively provisions/links the Pterodactyl Game Panel user immediately upon
 * signup or sign-in (Google OAuth or Master SSO) so the account already exists
 * in game.panel.sparrowx.net before the user opens the dashboard or panel bridge.
 */
export async function syncPteroAccountOnSignIn(user: {
  id: string;
  email: string;
  fullName: string;
  role: "admin" | "client";
  tenantId: string | null;
}): Promise<void> {
  if (!integrations().pterodactyl) return;
  const nowSec = Math.floor(Date.now() / 1000);
  const cleanEmail = user.email.trim().toLowerCase();
  const claims: MasterSsoClaims = {
    sub: user.id,
    uid: deriveFiveDigitUid(cleanEmail),
    email: cleanEmail,
    fullName: user.fullName || cleanEmail.split("@")[0] || "Player",
    role: user.role,
    tenantId: user.tenantId,
    iat: nowSec,
    exp: nowSec + 3600,
  };
  const client = await resolveLiveClient(claims).catch(() => null);
  if (!client?.ptero_user_id) {
    await ensureDirectPteroAccount(claims).catch(() => null);
  }
}

export async function getPanelSsoIdentity(
  request?: Request,
): Promise<null | { mode: "live"; pteroUserId: number | null; username: string; email: string }> {
  let claims: MasterSsoClaims | null = null;
  if (request) {
    const { readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
    claims = await readMasterSsoFromRequest(request);
  } else {
    claims = await readAuthenticatedGoogleUser();
  }
  if (!claims) return null;

  const client = await resolveLiveClient(claims);
  const direct = !client?.ptero_user_id ? await ensureDirectPteroAccount(claims) : null;
  const pteroUserId = client?.ptero_user_id ?? direct?.pteroUserId ?? null;
  const pteroUsername =
    client?.ptero_username ?? direct?.pteroUsername ?? claims.email.split("@")[0] ?? "player";
  return {
    mode: "live",
    pteroUserId,
    username: pteroUsername,
    email: client?.email ?? direct?.email ?? claims.email,
  };
}

export async function getPanelLaunchInfo() {
  const claims = await requireGoogleUser();
  const { isPteroSsoReady } = await import("@/services/game/server/ptero-sso.server");
  const base = panelUrl();
  const ints = integrations();
  const email = claims.email.trim().toLowerCase();
  const client = await resolveLiveClient(claims);
  const direct = !client?.ptero_user_id ? await ensureDirectPteroAccount(claims) : null;
  const cachedDirect = directPteroCache.get(email) ?? direct;
  const pteroUserId = client?.ptero_user_id ?? cachedDirect?.pteroUserId ?? null;
  const pteroUsername = client?.ptero_username ?? cachedDirect?.pteroUsername ?? null;
  const hasPassword = Boolean(
    (await tryDecrypt(cachedDirect?.passwordEnc)) || (await tryDecrypt(client?.ptero_password_enc)),
  );
  const ssoReady = pteroUserId ? await isPteroSsoReady(base).catch(() => false) : false;
  const panelHealth = buildPanelHealthMeta({
    configured: ints.pterodactyl,
    linked: Boolean(pteroUserId),
    ssoReady,
    liveTelemetry: ints.pteroLiveUsage,
    email,
  });
  return {
    mode: "live" as const,
    panelUrl: base,
    username: pteroUsername,
    email: client?.email ?? cachedDirect?.email ?? claims.email,
    pteroLinked: Boolean(pteroUserId),
    pteroConfigured: ints.pterodactyl,
    hasPassword,
    syncError: pteroUserId ? null : (lastPteroSyncErrors.get(email) ?? null),
    ssoReady,
    panelHealth,
  };
}

export async function powerAction(
  identifier: string,
  signal: "start" | "stop" | "restart" | "kill",
) {
  const claims = await requireGoogleUser();
  const email = claims.email.trim().toLowerCase();
  await assertActiveGameAccount(email);
  enforceActionRateLimit("game-power", email, 20, 60_000);

  let cleanIdentifier: string;
  try {
    cleanIdentifier = assertValidPteroIdentifier(identifier);
  } catch {
    throw new PortalError("BAD_REQUEST", "Invalid server identifier.");
  }

  const client = await resolveLiveClient(claims);
  const direct = !client?.ptero_user_id ? await ensureDirectPteroAccount(claims) : null;
  const pteroUserId = client?.ptero_user_id ?? direct?.pteroUserId ?? null;
  if (!pteroUserId || !integrations().pterodactyl) {
    throw new PortalError("NOT_FOUND", "Game Panel account is not linked yet.");
  }

  let owned: ptero.LiveServer[];
  try {
    owned = await ptero.listUserServers(pteroUserId);
  } catch (err) {
    throw new PortalError("UNAVAILABLE", ptero.formatPteroError(err));
  }

  const target = owned.find(
    (s) => s.identifier.toLowerCase() === cleanIdentifier.toLowerCase(),
  );
  if (!target) {
    throw new PortalError("FORBIDDEN", "Server does not belong to your account.");
  }
  if (target.status === "SUSPENDED" || target.isSuspended) {
    throw new PortalError("FORBIDDEN", "This server is suspended. Renew or contact support to restore access.");
  }
  if (target.status === "INSTALLING" || target.isInstalling) {
    throw new PortalError("BAD_REQUEST", "Server is currently installing. Wait for installation to finish.");
  }
  try {
    await ptero.sendServerPower(target.identifier, signal);
    return {
      ok: true,
      signal,
      identifier: target.identifier,
      message: `Power signal (${signal}) sent to ${target.identifier}`,
    };
  } catch (e) {
    throw new PortalError("UNAVAILABLE", ptero.formatPteroError(e));
  }
}

// ---------------- Game Client Area Admin Operations (atchukriz@gmail.com + appointed admins) ----------------

async function requireGameAdmin(): Promise<MasterSsoClaims> {
  const claims = await requireGoogleUser();
  if (!(await isEffectiveGameAdmin(claims.email))) {
    throw new PortalError("FORBIDDEN", "Admin privileges required.");
  }
  return claims;
}

function rethrowAdminDbError(action: string, err: unknown): never {
  if (err instanceof PortalError) throw err;
  console.error(`[SparrowX Admin Console] ${action}:`, err);
  const pgDiag = db.getLastDbDiagnostic();
  const suffix = pgDiag ? ` [${pgDiag}]` : "";

  if (pgDiag && pgDiag.includes("28P01")) {
    throw new PortalError(
      "UNAVAILABLE",
      `PostgreSQL password mismatch (28P01) between .env and sparrowx-postgres. Run sudo bash update.sh to resync the PostgreSQL role password and restart PostgREST.${suffix}`,
    );
  }
  if (err instanceof db.DbError) {
    if (err.body.includes("insufficient_coins")) {
      throw new PortalError("INSUFFICIENT_COINS", "Client does not have enough SparrowCoins for this deduction.");
    }
    if (err.status === 404 || /does not exist|PGRST205|schema cache/i.test(err.body)) {
      throw new PortalError(
        "UNAVAILABLE",
        `Game portal database tables are missing or reloading. Run sudo bash update.sh to apply ovh/schema.sql.${suffix}`,
      );
    }
    if (err.status === 401 || err.status === 403 || /permission denied/i.test(err.body)) {
      throw new PortalError(
        "UNAVAILABLE",
        `Database role permissions are missing for game portal tables. Re-apply ovh/schema.sql via sudo bash update.sh.${suffix}`,
      );
    }
    throw new PortalError(
      "UNAVAILABLE",
      `Unable to reach the SparrowX Game Portal PostgreSQL database (HTTP ${err.status}).${suffix}`,
    );
  }
  const errCode =
    typeof err === "object" && err !== null && typeof (err as { code?: unknown }).code === "string"
      ? ` (${(err as { code: string }).code})`
      : "";
  throw new PortalError(
    "UNAVAILABLE",
    `Unable to reach the SparrowX Game Portal PostgreSQL database${errCode}. Check that PostgreSQL is healthy and retry.${suffix}`,
  );
}

export async function adminGetOverview(): Promise<AdminOverviewData> {
  const admin = await requireGameAdmin();
  if (!integrations().database) {
    throw new PortalError("UNAVAILABLE", "Database connection is required for admin management.");
  }

  let clients: db.ClientRow[];
  let subscriptions: Awaited<ReturnType<typeof db.listAllSubscriptions>>;
  let transactions: Awaited<ReturnType<typeof db.listRecentTransactions>>;
  let appointedEmails: string[];

  try {
    [clients, subscriptions, transactions, appointedEmails] = await Promise.all([
      db.listAllClients(250),
      db.listAllSubscriptions(400),
      db.listRecentTransactions(60),
      listAppointedAdminEmailsInDb().catch(() => [BOOTSTRAP_PRIMARY_ADMIN_EMAIL]),
    ]);

    const adminEmailLower = admin.email.trim().toLowerCase();
    if (!clients.some((c) => (c.email ?? "").trim().toLowerCase() === adminEmailLower)) {
      const syncedAdmin = await resolveLiveClient(admin).catch(() => null);
      if (syncedAdmin) {
        clients = [syncedAdmin, ...clients.filter((c) => c.id !== syncedAdmin.id)];
      }
    }
  } catch (err) {
    rethrowAdminDbError("Failed to load overview", err);
  }

  const appointedSet = new Set(appointedEmails.map((e) => e.trim().toLowerCase()));

  const clientById = new Map(clients.map((c) => [c.id, c]));
  const subCounts = new Map<string, { total: number; active: number }>();

  let activeSubscriptions = 0;
  let expiredSubscriptions = 0;
  let monthlyCoinVolume = 0;

  for (const s of subscriptions) {
    const cur = subCounts.get(s.client_id) ?? { total: 0, active: 0 };
    cur.total += 1;
    if (s.status === "active") {
      cur.active += 1;
      activeSubscriptions += 1;
      monthlyCoinVolume += s.price_coins;
    } else {
      expiredSubscriptions += 1;
    }
    subCounts.set(s.client_id, cur);
  }

  const totalCoins = clients.reduce((sum, c) => sum + (Number(c.coins) || 0), 0);

  return {
    adminEmail: admin.email,
    stats: {
      totalClients: clients.length,
      totalCoins,
      activeSubscriptions,
      expiredSubscriptions,
      monthlyCoinVolume,
    },
    clients: clients.map((c) => {
      const counts = subCounts.get(c.id) ?? { total: 0, active: 0 };
      const cleanEmail = (c.email ?? "").trim().toLowerCase();
      const isPrimaryAdmin = isPrimaryBootstrapAdminEmail(cleanEmail);
      const isAdmin =
        isPrimaryAdmin ||
        isGameAdminEmail(cleanEmail) ||
        (cleanEmail.length > 0 && appointedSet.has(cleanEmail));
      return {
        id: c.id,
        email: c.email,
        username: c.discord_username,
        pteroUserId: c.ptero_user_id,
        pteroUsername: c.ptero_username,
        coins: c.coins,
        createdAt: c.created_at,
        subscriptionCount: counts.total,
        activeSubscriptions: counts.active,
        isAdmin,
        isPrimaryAdmin,
      };
    }),
    subscriptions: subscriptions.map((s) => {
      const owner = clientById.get(s.client_id);
      return {
        id: s.id,
        clientId: s.client_id,
        clientEmail: owner?.email ?? null,
        clientUsername: owner?.discord_username ?? "Unknown Client",
        pteroServerId: s.ptero_server_id,
        serviceType: s.service_type,
        planName: s.plan_name,
        priceCoins: s.price_coins,
        status: s.status,
        expiresAt: s.expires_at,
        createdAt: s.created_at,
      };
    }),
    recentTransactions: transactions.map((t) => ({
      id: t.id,
      clientId: t.client_id,
      clientEmail: clientById.get(t.client_id)?.email ?? null,
      amount: t.amount,
      type: t.type,
      description: t.description,
      createdAt: t.created_at,
    })),
  };
}

export async function adminAdjustClientCoins(input: {
  clientId: string;
  mode: "add" | "deduct" | "set";
  amount: number;
  note?: string | undefined;
}) {
  const admin = await requireGameAdmin();
  if (!integrations().database) {
    throw new PortalError("UNAVAILABLE", "Database connection is required.");
  }
  try {
    const client = await db.getClient(input.clientId);
    if (!client) {
      throw new PortalError("NOT_FOUND", "Client account not found.");
    }

    const prev = Number(client.coins) || 0;
    const cleanNote = (input.note?.trim() || `Admin adjustment by ${admin.email}`).slice(0, 140);
    let delta = 0;

    if (input.mode === "add") {
      delta = Math.max(0, Math.floor(input.amount));
    } else if (input.mode === "deduct") {
      delta = -Math.min(prev, Math.max(0, Math.floor(input.amount)));
    } else {
      delta = Math.max(0, Math.floor(input.amount)) - prev;
    }

    let newCoins = prev;
    if (delta > 0) {
      const res = await db.creditCoins(client.id, delta, "bonus", cleanNote, `admin:${uid()}`);
      newCoins = res.balance;
    } else if (delta < 0) {
      newCoins = await db.spendCoins(client.id, Math.abs(delta), cleanNote);
    }

    void import("@/services/platform/server/discord-webhook.server")
      .then(({ emitServerTelemetry }) =>
        emitServerTelemetry({
          category: "audit",
          severity: "medium",
          service: "SparrowX Admin Billing",
          title: `Admin Adjusted Client Coins (${delta >= 0 ? "+" : ""}${delta})`,
          fields: {
            Admin: admin.email,
            Client: client.email ?? client.id,
            Previous: prev,
            New: newCoins,
            Note: cleanNote,
          },
        }),
      )
      .catch(() => {});

    return {
      ok: true,
      clientId: client.id,
      email: client.email,
      previousCoins: prev,
      newCoins,
      delta,
    };
  } catch (err) {
    rethrowAdminDbError("Failed to adjust client coins", err);
  }
}

export async function adminUpdateUserSubscription(input: {
  subscriptionId: string;
  status?: Subscription["status"] | undefined;
  extendDays?: number | undefined;
  expiresAt?: string | undefined;
  planId?: string | undefined;
  customPlanName?: string | undefined;
  customPriceCoins?: number | undefined;
  customRamMb?: number | undefined;
  customCpuPercent?: number | undefined;
  customDiskGb?: number | undefined;
  syncPanelLimits?: boolean | undefined;
  syncPanelStatus?: boolean | undefined;
}) {
  await requireGameAdmin();
  if (!integrations().database) {
    throw new PortalError("UNAVAILABLE", "Database connection is required.");
  }
  let existing: Awaited<ReturnType<typeof db.getSubscriptionById>>;
  try {
    existing = await db.getSubscriptionById(input.subscriptionId);
  } catch (err) {
    rethrowAdminDbError("Failed to look up subscription", err);
  }
  if (!existing) {
    throw new PortalError("NOT_FOUND", "Subscription not found.");
  }

  const patch: Parameters<typeof db.updateSubscription>[1] = {};
  let nextHardware: { memoryMb: number; cpuPercent: number; diskGb: number } | null = null;

  if (input.planId) {
    const found = findPlan(input.planId);
    if (!found) throw new PortalError("BAD_REQUEST", `Unknown plan ID: ${input.planId}`);
    patch.plan_name = input.customPlanName?.trim() || found.plan.name;
    patch.price_coins = input.customPriceCoins ?? planCostCoins(found.plan);
    patch.service_type = found.service.id;
    nextHardware = {
      memoryMb: found.plan.ramMb,
      cpuPercent: Math.round(found.plan.vcpu * 100),
      diskGb: found.plan.diskGb,
    };
  } else {
    if (input.customPlanName?.trim()) patch.plan_name = input.customPlanName.trim();
    if (typeof input.customPriceCoins === "number") patch.price_coins = Math.max(0, Math.floor(input.customPriceCoins));
  }

  if (input.customRamMb && input.customCpuPercent && input.customDiskGb) {
    nextHardware = {
      memoryMb: input.customRamMb,
      cpuPercent: input.customCpuPercent,
      diskGb: input.customDiskGb,
    };
  }

  if (input.status) {
    patch.status = input.status;
  }

  if (typeof input.extendDays === "number" && input.extendDays !== 0) {
    const baseMs = Math.max(Date.now(), new Date(existing.expires_at).getTime());
    patch.expires_at = new Date(baseMs + input.extendDays * 86400000).toISOString();
    if (!patch.status && input.extendDays > 0 && existing.status === "expired") {
      patch.status = "active";
    }
  } else if (input.expiresAt) {
    const parsed = new Date(input.expiresAt);
    if (Number.isNaN(parsed.getTime())) {
      throw new PortalError("BAD_REQUEST", "Invalid expiry date.");
    }
    patch.expires_at = parsed.toISOString();
  }

  let updated: Subscription;
  try {
    updated =
      Object.keys(patch).length > 0
        ? await db.updateSubscription(existing.id, patch)
        : {
            id: existing.id,
            pteroServerId: existing.ptero_server_id,
            serviceType: existing.service_type,
            planName: existing.plan_name,
            priceCoins: existing.price_coins,
            status: existing.status,
            expiresAt: existing.expires_at,
            createdAt: existing.created_at,
          };
  } catch (err) {
    rethrowAdminDbError("Failed to update subscription", err);
  }

  let panelSyncedLimits = false;
  let panelSyncedStatus = false;
  let panelWarning: string | null = null;

  if (existing.ptero_server_id && integrations().pterodactyl) {
    if (nextHardware && input.syncPanelLimits !== false) {
      try {
        await ptero.updateServerBuildLimits(existing.ptero_server_id, nextHardware);
        panelSyncedLimits = true;
      } catch (e) {
        panelWarning = e instanceof Error ? e.message : "Could not resize Pterodactyl server limits.";
      }
    }

    if (input.syncPanelStatus !== false && patch.status) {
      try {
        if (patch.status === "active") {
          await ptero.unsuspendServer(existing.ptero_server_id);
          panelSyncedStatus = true;
        } else if (patch.status === "expired" || patch.status === "cancelled") {
          await ptero.suspendServer(existing.ptero_server_id);
          panelSyncedStatus = true;
        }
      } catch (e) {
        panelWarning = panelWarning ?? (e instanceof Error ? e.message : "Could not sync Panel suspension state.");
      }
    }
  }

  if (patch.status || patch.expires_at) {
    const clientForEmail = await db.getClient(existing.client_id).catch(() => null);
    if (clientForEmail?.email) {
      const mappedStatus =
        updated.status === "active"
          ? "active"
          : updated.status === "cancelled"
            ? "cancelled"
            : "suspended";
      void import("@/services/billing/server/paymenter-engine.server")
        .then(({ syncGameSubscriptionStatusToPaymenter }) =>
          syncGameSubscriptionStatusToPaymenter({
            email: clientForEmail.email!,
            pteroServerId: existing.ptero_server_id,
            subscriptionId: existing.id,
            status: mappedStatus,
            expiresAt: updated.expiresAt,
          }),
        )
        .catch(() => {});
    }
  }

  return {
    ok: true,
    subscription: updated,
    panelSyncedLimits,
    panelSyncedStatus,
    panelWarning,
  };
}

export async function adminGrantSubscription(input: {
  clientId: string;
  planId: string;
  days: number;
  customPlanName?: string | undefined;
  customPriceCoins?: number | undefined;
  pteroServerId?: number | null | undefined;
}) {
  await requireGameAdmin();
  if (!integrations().database) {
    throw new PortalError("UNAVAILABLE", "Database connection is required.");
  }
  try {
    const client = await db.getClient(input.clientId);
    if (!client) throw new PortalError("NOT_FOUND", "Client account not found.");
    const found = findPlan(input.planId);
    if (!found) throw new PortalError("BAD_REQUEST", `Unknown plan ID: ${input.planId}`);

    const created = await db.insertSubscription({
      client_id: client.id,
      ptero_server_id: input.pteroServerId ?? null,
      service_type: found.service.id,
      plan_name: input.customPlanName?.trim() || found.plan.name,
      price_coins: input.customPriceCoins ?? planCostCoins(found.plan),
      status: "active",
      expires_at: daysFromNow(input.days),
    });

    if (client.email) {
      void import("@/services/billing/server/paymenter-engine.server")
        .then(({ syncGameServerDeploymentToPaymenter }) =>
          syncGameServerDeploymentToPaymenter({
            email: client.email!,
            serverName: created.planName,
            pteroServerId: created.pteroServerId ?? 0,
            serviceType: found.service.id,
            planId: found.plan.id,
            planName: created.planName,
            priceCoins: created.priceCoins,
            expiresAt: created.expiresAt,
            subscriptionId: created.id,
          }),
        )
        .catch(() => {});
    }

    void import("@/services/platform/server/discord-webhook.server")
      .then(({ emitServerTelemetry }) =>
        emitServerTelemetry({
          category: "billing",
          severity: "info",
          service: "SparrowX Admin Subscriptions",
          title: `Admin Granted Subscription · ${created.planName}`,
          fields: {
            Client: client.email ?? client.id,
            Service: found.service.id,
            Plan: created.planName,
            Days: input.days,
          },
        }),
      )
      .catch(() => {});

    return { ok: true, subscription: created };
  } catch (err) {
    rethrowAdminDbError("Failed to grant subscription", err);
  }
}

export async function adminSetClientAdminRole(input: {
  clientId: string;
  makeAdmin: boolean;
}) {
  const actingAdmin = await requireGameAdmin();
  if (!integrations().database) {
    throw new PortalError("UNAVAILABLE", "Database connection is required.");
  }

  try {
    const client = await db.getClient(input.clientId);
    if (!client) throw new PortalError("NOT_FOUND", "Client account not found.");
    const targetEmail = (client.email ?? "").trim().toLowerCase();
    if (!targetEmail) {
      throw new PortalError("BAD_REQUEST", "This user account has no verified email address to grant admin access.");
    }

    if (!input.makeAdmin && isPrimaryBootstrapAdminEmail(targetEmail)) {
      throw new PortalError("BAD_REQUEST", `Primary admin (${BOOTSTRAP_PRIMARY_ADMIN_EMAIL}) cannot be revoked.`);
    }
    if (!input.makeAdmin && targetEmail === actingAdmin.email.trim().toLowerCase()) {
      throw new PortalError("BAD_REQUEST", "You cannot revoke your own active admin access.");
    }

    const updated = await setUserAdminRoleInDb({
      email: targetEmail,
      fullName: client.discord_username,
      makeAdmin: input.makeAdmin,
    });

    const pteroSync = await syncPteroAdminRoleForEmail(updated.email, {
      pteroUserId: client.ptero_user_id,
      forceAdmin: updated.isAdmin,
    });

    void import("@/services/platform/server/discord-webhook.server")
      .then(({ emitServerTelemetry }) =>
        emitServerTelemetry({
          category: "security",
          severity: "high",
          service: "SparrowX Admin IAM",
          title: `Admin Role ${input.makeAdmin ? "Granted" : "Revoked"} · ${targetEmail}`,
          fields: {
            "Acting Admin": actingAdmin.email,
            "Target User": targetEmail,
            "Is Admin": String(input.makeAdmin),
            "Pterodactyl Root Admin": pteroSync.synced ? String(pteroSync.rootAdmin) : "pending-next-login",
          },
        }),
      )
      .catch(() => {});

    return {
      ok: true,
      clientId: client.id,
      email: updated.email,
      isAdmin: updated.isAdmin,
      appointedBy: actingAdmin.email,
      pteroAdminSynced: pteroSync.synced,
    };
  } catch (err) {
    rethrowAdminDbError("Failed to update admin role", err);
  }
}

export type { ServiceId };
