import { createFileRoute } from "@tanstack/react-router";

const NETSEC_AUTH_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  Expires: "0",
  Vary: "Cookie, Authorization",
  "X-Robots-Tag": "noindex, nofollow",
};

/**
 * Nginx `auth_request` admin verification gate for `netsec.sparrowx.net`.
 * - 200 `{ ok: true, role: "admin" }` ONLY for an authenticated, active SparrowX Admin
 * - 401 for unauthenticated, invalid, or expired sessions
 * - 403 for authenticated non-admin clients or revoked admins
 */
export async function handleNetsecAdminCheck(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return Response.json(
      { ok: false, error: "Method not allowed." },
      { status: 405, headers: NETSEC_AUTH_HEADERS },
    );
  }

  const { hasValidAdminKey } = await import("@/services/database/server/db-auth.server");
  if (hasValidAdminKey(request)) {
    return request.method === "HEAD"
      ? new Response(null, { status: 200, headers: NETSEC_AUTH_HEADERS })
      : Response.json({ ok: true, role: "admin" }, { status: 200, headers: NETSEC_AUTH_HEADERS });
  }

  const {
    isActiveAdminClaims,
    readMasterSsoFromRequest,
    verifyMasterSsoToken,
  } = await import("@/services/auth/server/master-sso.server");

  let claims = await readMasterSsoFromRequest(request);
  if (!claims) {
    const authHeader = (request.headers.get("authorization") || "").trim();
    const bearer = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : "";
    if (bearer) {
      claims = await verifyMasterSsoToken(bearer);
    }
  }

  if (!claims) {
    return request.method === "HEAD"
      ? new Response(null, { status: 401, headers: NETSEC_AUTH_HEADERS })
      : Response.json(
          { ok: false, error: "Authentication required." },
          { status: 401, headers: NETSEC_AUTH_HEADERS },
        );
  }

  const isAdmin = await isActiveAdminClaims(claims);
  if (!isAdmin) {
    return request.method === "HEAD"
      ? new Response(null, { status: 403, headers: NETSEC_AUTH_HEADERS })
      : Response.json(
          { ok: false, error: "Forbidden: Restricted to SparrowX Administrators." },
          { status: 403, headers: NETSEC_AUTH_HEADERS },
        );
  }

  return request.method === "HEAD"
    ? new Response(null, { status: 200, headers: NETSEC_AUTH_HEADERS })
    : Response.json({ ok: true, role: "admin" }, { status: 200, headers: NETSEC_AUTH_HEADERS });
}

export const Route = createFileRoute("/api/auth/netsec-admin-check")({
  server: {
    handlers: {
      GET: async ({ request }) => handleNetsecAdminCheck(request),
      HEAD: async ({ request }) => handleNetsecAdminCheck(request),
    },
  },
});
