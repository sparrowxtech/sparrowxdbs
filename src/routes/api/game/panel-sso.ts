import { createFileRoute } from "@tanstack/react-router";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
} as const;

export async function handlePanelSsoGet(request: Request): Promise<Response> {
  const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
  const { panelUrl } = await import("@/services/platform/server/config.server");
  const { getPanelSsoIdentity, isEffectiveGameAdmin } = await import("@/services/game/server/portal.server");
  const { listUserServers } = await import("@/services/game/server/ptero.server");
  const { buildPteroSsoRedirectUrl, createPteroSsoToken, isPteroSsoReady } = await import(
    "@/services/game/server/ptero-sso.server"
  );
  const {
    checkGameAccountStanding,
    extractServerIdentifierFromPanelPath,
    resolveSafePanelOrigin,
    sanitizePteroNextPath,
  } = await import("@/services/security/server/tenant-security.server");

  const ip = extractClientIp(request);
  const ipRate = checkDbRateLimit(`game-panel-sso-ip:${ip}`, 20, 60_000);
  if (!ipRate.allowed) {
    return Response.json(
      {
        ok: false,
        code: "RATE_LIMITED",
        error: `Too many panel sign-in requests. Retry in ${ipRate.retryAfterSec}s.`,
      },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(ipRate.retryAfterSec),
        },
      },
    );
  }

  try {
    const identity = await getPanelSsoIdentity(request);
    if (!identity) {
      return Response.json(
        {
          ok: false,
          code: "UNAUTHENTICATED",
          error: "Authentication required to launch the Game Panel.",
        },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }

    const userKey = identity.email.trim().toLowerCase();
    const userRate = checkDbRateLimit(`game-panel-sso-user:${userKey}`, 12, 60_000);
    if (!userRate.allowed) {
      return Response.json(
        {
          ok: false,
          code: "RATE_LIMITED",
          error: `Too many panel sign-in requests. Retry in ${userRate.retryAfterSec}s.`,
        },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            "Retry-After": String(userRate.retryAfterSec),
          },
        },
      );
    }

    const standing = await checkGameAccountStanding(identity.email);
    if (standing.isBanned) {
      return Response.json(
        {
          ok: false,
          code: "ACCOUNT_BANNED",
          error: "Your account is suspended from SparrowX Game Hosting.",
        },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    const { isMemberBlocked } = await import("@/services/billing/server/paymenter-engine.server");
    const memberStanding = await isMemberBlocked(identity.email).catch(() => ({
      blocked: false,
      status: "active" as const,
    }));
    if (memberStanding.blocked) {
      return Response.json(
        {
          ok: false,
          code: "ACCOUNT_BANNED",
          error: "Your account is suspended from SparrowX Game Hosting.",
        },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    if (!identity.pteroUserId) {
      return Response.json(
        {
          ok: false,
          code: "PANEL_ACCOUNT_NOT_LINKED",
          error: "No Game Panel account is linked to this session yet.",
        },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    const safeBase = resolveSafePanelOrigin(panelUrl());
    if (!safeBase) {
      return Response.json(
        {
          ok: false,
          code: "SSO_UNAVAILABLE",
          error: "Game Panel origin is not configured.",
        },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }

    const isAdmin = await isEffectiveGameAdmin(identity.email);
    const url = new URL(request.url);
    const nextPath = sanitizePteroNextPath(url.searchParams.get("next"), { allowAdmin: isAdmin });

    const targetServerIdentifier = extractServerIdentifierFromPanelPath(nextPath);
    if (targetServerIdentifier && !isAdmin) {
      let ownedServers: Awaited<ReturnType<typeof listUserServers>>;
      try {
        ownedServers = await listUserServers(identity.pteroUserId);
      } catch {
        return Response.json(
          {
            ok: false,
            code: "PANEL_UNREACHABLE",
            error: "Game Panel is temporarily unreachable. Please retry shortly.",
          },
          { status: 503, headers: NO_STORE_HEADERS },
        );
      }
      const ownsTarget = ownedServers.some(
        (srv) => srv.identifier.toLowerCase() === targetServerIdentifier.toLowerCase(),
      );
      if (!ownsTarget) {
        return Response.json(
          {
            ok: false,
            code: "SERVER_FORBIDDEN",
            error: "Forbidden: you do not own the requested game server.",
          },
          { status: 403, headers: NO_STORE_HEADERS },
        );
      }
    }

    const ssoReady = await isPteroSsoReady(safeBase);
    if (!ssoReady) {
      return Response.json(
        {
          ok: false,
          code: "SSO_UNAVAILABLE",
          error: "Game Panel SSO is temporarily unavailable. Please try again shortly.",
        },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }

    const token = createPteroSsoToken({
      userId: identity.pteroUserId,
      email: identity.email,
      username: identity.username,
      nextPath,
      allowAdminPath: isAdmin,
    });
    const redirectLocation = buildPteroSsoRedirectUrl(token, safeBase);
    return new Response(null, {
      status: 302,
      headers: {
        Location: redirectLocation,
        ...NO_STORE_HEADERS,
      },
    });
  } catch {
    return Response.json(
      {
        ok: false,
        code: "SSO_ERROR",
        error: "Unable to complete Game Panel sign-in.",
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

export const Route = createFileRoute("/api/game/panel-sso")({
  server: {
    handlers: {
      GET: async ({ request }) => handlePanelSsoGet(request),
    },
  },
});
