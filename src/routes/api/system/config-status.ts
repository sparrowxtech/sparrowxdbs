import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/system/config-status")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const [{ readMasterSsoFromRequest }, { hasValidAdminKey }, { getSystemConfigStatus }] =
          await Promise.all([
            import("@/lib/server/master-sso.server"),
            import("@/lib/server/db-auth.server"),
            import("@/lib/server/system-config-status.server"),
          ]);
        const isAdminKey = hasValidAdminKey(request);
        const claims = isAdminKey ? null : await readMasterSsoFromRequest(request);
        const isAdmin = isAdminKey || claims?.role === "admin";
        return Response.json(getSystemConfigStatus({ isAdmin }), {
          headers: {
            "Cache-Control": "no-store, no-cache, must-revalidate, private",
            Pragma: "no-cache",
          },
        });
      },
    },
  },
});
