import { createFileRoute } from "@tanstack/react-router";

const SAFE_DEPLOYMENT_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;

export const Route = createFileRoute("/api/deploy/deployments/$id/stream")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const noStore = { "Cache-Control": "no-store" };
        try {
          const { requireDeployActor } = await import("@/services/deploy/server/deploy-auth.server");
          const auth = await requireDeployActor(request);
          if (!auth.authorized) {
            return Response.json(
              { ok: false, error: "Authentication required." },
              { status: 401, headers: noStore },
            );
          }

          if (!params.id || !SAFE_DEPLOYMENT_ID_RE.test(params.id)) {
            return Response.json(
              { ok: false, error: "Invalid deployment id." },
              { status: 400, headers: noStore },
            );
          }

          const { getDeploymentHistoryLogs } = await import("@/services/deploy/server/deploy-store.server");
          const history = await getDeploymentHistoryLogs(params.id, auth.actor);
          if (!history) {
            return Response.json(
              { ok: false, error: "Deployment not found." },
              { status: 404, headers: noStore },
            );
          }

          const { subscribeDeployLogs } = await import("@/services/deploy/server/deploy-queue.server");
          const encoder = new TextEncoder();

          let cleanupSub: (() => Promise<void>) | null = null;
          let heartbeat: ReturnType<typeof setInterval> | null = null;
          let closed = false;

          const cleanup = () => {
            if (closed) return;
            closed = true;
            if (heartbeat) {
              clearInterval(heartbeat);
              heartbeat = null;
            }
            if (cleanupSub) {
              const fn = cleanupSub;
              cleanupSub = null;
              void fn().catch(() => {});
            }
          };

          const stream = new ReadableStream<Uint8Array>({
            async start(controller) {
              const sendRaw = (chunk: string) => {
                if (closed) return false;
                try {
                  controller.enqueue(encoder.encode(chunk));
                  return true;
                } catch {
                  cleanup();
                  return false;
                }
              };

              const sendEvent = (event: string, data: unknown) =>
                sendRaw(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

              const onAbort = () => {
                cleanup();
                try {
                  controller.close();
                } catch {
                  // stream already closed
                }
              };

              if (request.signal.aborted) {
                onAbort();
                return;
              }
              request.signal.addEventListener("abort", onAbort, { once: true });

              sendEvent("meta", {
                deploymentId: history.deployment.id,
                status: history.deployment.status,
                branch: history.deployment.branch,
                commitSha: history.deployment.commitSha,
              });

              for (const entry of history.logs) {
                if (!sendEvent("log", entry)) return;
              }

              const unsub = await subscribeDeployLogs(params.id, (entry) => {
                sendEvent("log", entry);
              });

              if (closed || request.signal.aborted) {
                void unsub().catch(() => {});
                cleanup();
                return;
              }
              cleanupSub = unsub;

              heartbeat = setInterval(() => {
                if (!sendRaw(`: keepalive ${Date.now()}\n\n`)) {
                  try {
                    controller.close();
                  } catch {
                    // ignore
                  }
                }
              }, 15_000);
            },
            cancel() {
              cleanup();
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
        } catch {
          return Response.json(
            { ok: false, error: "Failed to open log stream." },
            { status: 500, headers: noStore },
          );
        }
      },
    },
  },
});
