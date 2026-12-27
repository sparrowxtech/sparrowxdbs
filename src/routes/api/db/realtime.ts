import { createFileRoute } from "@tanstack/react-router";

const activeRealtimeStreamsByDb = new Map<string, number>();
const MAX_CONCURRENT_STREAMS_PER_DB = 4;

export const Route = createFileRoute("/api/db/realtime")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const dbName = String(url.searchParams.get("dbName") || "").trim();
        const email = url.searchParams.get("email")?.trim().toLowerCase() || undefined;

        if (!dbName) {
          return Response.json(
            { ok: false, error: "dbName query parameter is required" },
            { status: 400, headers: { "Cache-Control": "no-store" } },
          );
        }

        const { authorizeDbRequest, checkDbRateLimit, extractClientIp } = await import(
          "@/lib/server/db-auth.server"
        );
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`realtime-sse:${ip}`, 20, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec), "Cache-Control": "no-store" } },
          );
        }
        const auth = await authorizeDbRequest(request, email ? { targetEmail: email } : {});
        if (!auth.authorized) {
          return Response.json(
            { ok: false, error: auth.reason || "Unauthorized" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          );
        }

        const currentCount = activeRealtimeStreamsByDb.get(dbName) ?? 0;
        if (currentCount >= MAX_CONCURRENT_STREAMS_PER_DB) {
          return Response.json(
            {
              ok: false,
              error: `Maximum ${MAX_CONCURRENT_STREAMS_PER_DB} concurrent Realtime streams active for ${dbName}. Close an unused tab and retry.`,
            },
            { status: 429, headers: { "Cache-Control": "no-store" } },
          );
        }

        const actor =
          auth.actorEmail ||
          (auth.actorId === "studio-user" || auth.isAdmin ? email || auth.actorId : auth.actorId);

        const { openTenantRealtimeListener, REALTIME_NOTIFY_CHANNEL } = await import(
          "@/lib/server/pg-provisioner.server"
        );

        let listener: Awaited<ReturnType<typeof openTenantRealtimeListener>>;
        try {
          listener = await openTenantRealtimeListener(
            dbName,
            actor,
            auth.isAdmin,
            auth.tenantId,
          );
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import("@/lib/server/tenant-security.server");
          const status =
            err instanceof Error && "statusCode" in err
              ? Number((err as { statusCode: number }).statusCode)
              : 503;
          const safeError =
            status < 500
              ? sanitizePublicErrorMessage(
                  err,
                  "Unable to connect to Realtime right now. Please try again.",
                )
              : "Realtime service is temporarily unavailable. Please try again shortly.";
          return Response.json(
            {
              ok: false,
              error: safeError,
            },
            { status, headers: { "Cache-Control": "no-store" } },
          );
        }

        activeRealtimeStreamsByDb.set(dbName, (activeRealtimeStreamsByDb.get(dbName) ?? 0) + 1);
        const releaseStreamSlot = () => {
          const next = Math.max(0, (activeRealtimeStreamsByDb.get(dbName) ?? 1) - 1);
          if (next === 0) activeRealtimeStreamsByDb.delete(dbName);
          else activeRealtimeStreamsByDb.set(dbName, next);
        };

        const encoder = new TextEncoder();
        let streamCleanup: (() => Promise<void>) | null = null;
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            let closed = false;
            const sendEvent = (event: string, data: unknown) => {
              if (closed) return;
              try {
                controller.enqueue(
                  encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
                );
              } catch {
                // client disconnected
              }
            };

            const cleanup = async () => {
              if (closed) return;
              closed = true;
              releaseStreamSlot();
              clearInterval(heartbeatTimer);
              await listener.close();
              try {
                controller.close();
              } catch {
                // already closed
              }
            };
            streamCleanup = cleanup;

            sendEvent("connected", {
              ok: true,
              dbName,
              channel: REALTIME_NOTIFY_CHANNEL,
              connectedAt: new Date().toISOString(),
            });

            // Send initial real live PostgreSQL + host metrics snapshot immediately
            listener
              .sampleDbMetrics()
              .then((snap) => sendEvent("metrics", snap))
              .catch(() => {});

            listener.client.on("notification", (msg) => {
              let parsed: unknown = msg.payload || "";
              try {
                if (msg.payload) parsed = JSON.parse(msg.payload);
              } catch {
                // keep string payload
              }
              sendEvent("change", {
                channel: msg.channel,
                processId: msg.processId,
                payload: parsed,
                receivedAt: new Date().toISOString(),
              });
            });

            listener.client.on("error", () => {
              void cleanup();
            });

            const heartbeatTimer = setInterval(() => {
              if (closed) return;
              listener
                .sampleDbMetrics()
                .then((snap) => sendEvent("metrics", snap))
                .catch(() => {
                  void cleanup();
                });
            }, 5000);

            request.signal.addEventListener("abort", () => {
              void cleanup();
            });
          },
          cancel() {
            if (streamCleanup) void streamCleanup();
          },
        });

        return new Response(stream, {
          status: 200,
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-store, no-cache, must-revalidate, private",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no",
          },
        });
      },

      POST: async ({ request }) => {
        const { authorizeDbRequest, checkDbRateLimit, extractClientIp } = await import(
          "@/lib/server/db-auth.server"
        );
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`realtime:${ip}`, 40, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.` },
            { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
          );
        }

        const body = (await request.json().catch(() => null)) as {
          action?: "list_tables" | "enable_table" | "disable_table" | "broadcast";
          dbName?: string;
          tableName?: string;
          email?: string;
          payload?: Record<string, unknown>;
        } | null;

        const action = body?.action;
        const dbName = String(body?.dbName || "").trim();
        const email = body?.email ? String(body.email).trim().toLowerCase() : undefined;

        if (!action || !dbName) {
          return Response.json(
            { ok: false, error: "action and dbName are required" },
            { status: 400 },
          );
        }

        const auth = await authorizeDbRequest(request, email ? { targetEmail: email } : {});
        if (!auth.authorized) {
          return Response.json(
            { ok: false, error: auth.reason || "Unauthorized" },
            { status: 401 },
          );
        }

        const actor =
          auth.actorEmail ||
          (auth.actorId === "studio-user" || auth.isAdmin ? email || auth.actorId : auth.actorId);

        try {
          const provisioner = await import("@/lib/server/pg-provisioner.server");
          if (action === "list_tables") {
            const res = await provisioner.listRealtimeTables(dbName, actor, auth.isAdmin, auth.tenantId);
            return Response.json({ ok: true, ...res }, { headers: { "Cache-Control": "no-store" } });
          }
          if (action === "enable_table" || action === "disable_table") {
            const tableName = String(body?.tableName || "").trim();
            if (!tableName) {
              return Response.json({ ok: false, error: "tableName is required" }, { status: 400 });
            }
            const res = await provisioner.setTableRealtimeEnabled(
              dbName,
              tableName,
              action === "enable_table",
              actor,
              auth.isAdmin,
              auth.tenantId,
            );
            return Response.json({ ok: true, ...res }, { headers: { "Cache-Control": "no-store" } });
          }
          if (action === "broadcast") {
            const res = await provisioner.broadcastRealtimeEvent(
              dbName,
              body?.payload || { message: "SparrowX Realtime Ping" },
              actor,
              auth.isAdmin,
              auth.tenantId,
            );
            return Response.json(res, { headers: { "Cache-Control": "no-store" } });
          }
          return Response.json({ ok: false, error: `Unsupported action: ${String(action)}` }, { status: 400 });
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import("@/lib/server/tenant-security.server");
          const status =
            err instanceof Error && "statusCode" in err
              ? Number((err as { statusCode: number }).statusCode)
              : 400;
          const safeError =
            status < 500
              ? sanitizePublicErrorMessage(
                  err,
                  "We ran into an error with your Realtime request. Please try again.",
                )
              : "Realtime service is temporarily unavailable. Please try again shortly.";
          return Response.json(
            { ok: false, error: safeError },
            { status, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
