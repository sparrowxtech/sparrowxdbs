import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/free-hosting/status")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { readMasterSsoFromRequest } = await import("@/lib/server/master-sso.server");
        const { getFreeHostingPublicStatus } = await import("@/lib/server/free-hosting.server");
        const { buildSignedDeviceCookieHeader } = await import("@/lib/server/anti-alt.server");
        const claims = await readMasterSsoFromRequest(request);
        const [status, cookieInfo] = await Promise.all([
          getFreeHostingPublicStatus(claims),
          buildSignedDeviceCookieHeader(request),
        ]);
        const headers = new Headers({ "Cache-Control": "no-store" });
        if (cookieInfo.setCookieHeader) {
          headers.append("Set-Cookie", cookieInfo.setCookieHeader);
        }
        return Response.json(status, { status: 200, headers });
      },
    },
  },
});
