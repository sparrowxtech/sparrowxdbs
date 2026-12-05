import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/system/config-status")({
  server: {
    handlers: {
      GET: async () => {
        const { getSystemConfigStatus } = await import(
          "@/lib/server/system-config-status.server"
        );
        return Response.json(getSystemConfigStatus(), {
          headers: {
            "Cache-Control": "no-store, no-cache, must-revalidate, private",
            Pragma: "no-cache",
          },
        });
      },
    },
  },
});
