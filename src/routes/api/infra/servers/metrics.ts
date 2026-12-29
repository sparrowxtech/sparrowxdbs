import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/infra/servers/metrics")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
            "@/services/auth/server/master-sso.server"
          );
          const { checkDbRateLimit, extractClientIp, hasValidAdminKey } = await import(
            "@/services/database/server/db-auth.server"
          );

          const ip = extractClientIp(request);
          const rate = checkDbRateLimit(`infra-metrics:${ip}`, 60, 60_000);
          if (!rate.allowed) {
            return Response.json(
              { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
              {
                status: 429,
                headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" },
              },
            );
          }

          const isAdminKey = hasValidAdminKey(request);
          const claims = await readMasterSsoFromRequest(request);
          if (!isAdminKey && !claims) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: { "Cache-Control": "no-store" } },
            );
          }

          const isAdmin = isAdminKey || (await isActiveAdminClaims(claims));
          const url = new URL(request.url);
          const serverId = url.searchParams.get("serverId")?.trim() || "";
          const rawTf = url.searchParams.get("timeframe")?.trim() || "hour";
          const timeframe: "hour" | "day" | "week" =
            rawTf === "day" || rawTf === "week" ? rawTf : "hour";

          if (!serverId) {
            return Response.json(
              { ok: false, error: "Missing serverId parameter." },
              { status: 400, headers: { "Cache-Control": "no-store" } },
            );
          }

          const wantStream = url.searchParams.get("stream") === "1";
          const { getProxmoxVmLiveFastSample, getProxmoxVmRrdMetrics } = await import(
            "@/services/infra/server/proxmox.server"
          );
          const actor = {
            email: claims?.email,
            isAdmin,
          };

          if (wantStream) {
            const initResult = await getProxmoxVmRrdMetrics(serverId, timeframe, actor);
            if (!initResult.ok) {
              let errMsg = initResult.error || "Failed to fetch live compute telemetry.";
              if (!isAdmin && initResult.error) {
                const { sanitizePublicErrorMessage } = await import(
                  "@/services/security/server/tenant-security.server"
                );
                errMsg = sanitizePublicErrorMessage(
                  initResult.error,
                  "Failed to fetch live compute telemetry.",
                );
              }
              return Response.json(
                { ...initResult, error: errMsg },
                {
                  status: initResult.statusCode || 400,
                  headers: { "Cache-Control": "no-store" },
                },
              );
            }

            const encoder = new TextEncoder();
            let closed = false;
            let timer: ReturnType<typeof setInterval> | null = null;
            let lifetimeTimer: ReturnType<typeof setTimeout> | null = null;
            let inFlightTick = false;

            const stream = new ReadableStream<Uint8Array>({
              start(controller) {
                const sendEvent = (event: string, data: unknown) => {
                  if (closed) return;
                  try {
                    controller.enqueue(
                      encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
                    );
                  } catch {
                    cleanup();
                  }
                };
                const cleanup = () => {
                  if (closed) return;
                  closed = true;
                  if (timer) {
                    clearInterval(timer);
                    timer = null;
                  }
                  if (lifetimeTimer) {
                    clearTimeout(lifetimeTimer);
                    lifetimeTimer = null;
                  }
                  try {
                    controller.close();
                  } catch {
                    // already closed
                  }
                };

                request.signal.addEventListener("abort", cleanup, { once: true });
                sendEvent("init", initResult);

                timer = setInterval(() => {
                  if (closed || inFlightTick) return;
                  inFlightTick = true;
                  void getProxmoxVmLiveFastSample(serverId, actor)
                    .then((sample) => {
                      if (!closed) sendEvent("tick", sample);
                    })
                    .catch(() => {
                      // keep stream alive through transient sample errors
                    })
                    .finally(() => {
                      inFlightTick = false;
                    });
                }, 2_500);

                // Close cleanly at 48s so Nginx's 60s proxy_read_timeout is never hit.
                lifetimeTimer = setTimeout(() => {
                  sendEvent("reconnect", { reason: "rotation" });
                  cleanup();
                }, 48_000);
              },
              cancel() {
                closed = true;
                if (timer) {
                  clearInterval(timer);
                  timer = null;
                }
                if (lifetimeTimer) {
                  clearTimeout(lifetimeTimer);
                  lifetimeTimer = null;
                }
              },
            });

            return new Response(stream, {
              status: 200,
              headers: {
                "Content-Type": "text/event-stream; charset=utf-8",
                "Cache-Control": "no-cache, no-transform",
                Connection: "keep-alive",
                "X-Accel-Buffering": "no",
              },
            });
          }

          const result = await getProxmoxVmRrdMetrics(serverId, timeframe, actor);
          let safePayload = result;
          if (!isAdmin && !result.ok && result.error) {
            const { sanitizePublicErrorMessage } = await import(
              "@/services/security/server/tenant-security.server"
            );
            safePayload = {
              ...result,
              error: sanitizePublicErrorMessage(
                result.error,
                "Failed to fetch live compute telemetry.",
              ),
            };
          }

          return Response.json(safePayload, {
            status: safePayload.ok ? 200 : safePayload.statusCode || 400,
            headers: { "Cache-Control": "no-store" },
          });
        } catch {
          return Response.json(
            { ok: false, error: "Failed to fetch live telemetry." },
            { status: 500, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
