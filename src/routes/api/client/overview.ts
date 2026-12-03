import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/client/overview")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { readMasterSsoFromRequest } = await import("@/lib/server/master-sso.server");
          const claims = await readMasterSsoFromRequest(request);
          if (!claims) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const { getUnifiedClientOverview } = await import(
            "@/lib/server/unified-client-services.server"
          );
          const overview = await getUnifiedClientOverview(claims);
          return Response.json(overview, {
            headers: { "Cache-Control": "no-store" },
          });
        } catch (err) {
          console.error("[SparrowX Unified Client Overview]", err);
          return Response.json(
            { ok: false, error: "Unable to fetch unified client services." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
