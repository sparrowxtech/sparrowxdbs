import { createFileRoute } from "@tanstack/react-router";

async function requireAdmin(request: Request): Promise<
  | { ok: true; email: string }
  | { ok: false; response: Response }
> {
  const { readMasterSsoFromRequest } = await import("@/lib/server/master-sso.server");
  const { hasValidAdminKey } = await import("@/lib/server/db-auth.server");
  const isAdminKey = hasValidAdminKey(request);
  const claims = await readMasterSsoFromRequest(request);
  const isAdmin = isAdminKey || claims?.role === "admin";
  if (!isAdmin) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: "Admin authorization required." },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      ),
    };
  }
  return { ok: true, email: claims?.email || "admin@sparrowx.net" };
}

export const Route = createFileRoute("/api/infra/network-pulse")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;
        try {
          const { collectNetworkPulseReport } = await import(
            "@/lib/server/network-telemetry-reporter.server"
          );
          const report = await collectNetworkPulseReport();
          return Response.json(
            { ok: true, report },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Failed to collect network pulse report." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },

      POST: async ({ request }) => {
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;
        try {
          const { dispatchNetworkPulseToDiscord } = await import(
            "@/lib/server/network-telemetry-reporter.server"
          );
          const result = await dispatchNetworkPulseToDiscord({ force: true });
          return Response.json(
            result,
            {
              status: result.ok ? 200 : 502,
              headers: { "Cache-Control": "no-store" },
            },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Failed to dispatch network pulse webhook." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
