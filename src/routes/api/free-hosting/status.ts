import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/free-hosting/status")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { readMasterSsoFromRequest } = await import("@/lib/server/master-sso.server");
        const { getFreeHostingPublicStatus } = await import("@/lib/server/free-hosting.server");
        const claims = await readMasterSsoFromRequest(request);
        const status = await getFreeHostingPublicStatus(claims);
        return Response.json(status, {
          status: 200,
          headers: { "Cache-Control": "no-store" },
        });
      },
    },
  },
});
