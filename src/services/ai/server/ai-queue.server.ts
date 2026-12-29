import type { Queue } from "bullmq";
import { getRedisUrl } from "@/services/deploy/server/deploy-queue.server";

export const AI_RUNTIME_QUEUE_NAME = "sparrowx-ai-runtime";

export interface AiRuntimeJobPayload {
  kind: "provision" | "start" | "stop" | "restart" | "rebuild" | "delete" | "sync_stats";
  instanceId: string;
  actorEmail: string;
  containerName?: string;
  subdomain?: string;
}

let cachedAiQueue: Queue<AiRuntimeJobPayload> | null = null;

export async function getAiRuntimeQueue(): Promise<Queue<AiRuntimeJobPayload> | null> {
  const url = getRedisUrl();
  if (!url) return null;
  if (cachedAiQueue) return cachedAiQueue;
  try {
    const [{ Queue: BullQueue }, { default: IORedis }] = await Promise.all([
      import("bullmq"),
      import("ioredis"),
    ]);
    const connection = new IORedis(url, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
    connection.on("error", () => {});
    cachedAiQueue = new BullQueue<AiRuntimeJobPayload>(AI_RUNTIME_QUEUE_NAME, {
      connection,
      defaultJobOptions: {
        attempts: 1,
        removeOnComplete: { count: 200 },
        removeOnFail: { count: 200 },
      },
    });
    return cachedAiQueue;
  } catch {
    return null;
  }
}

/**
 * Enqueues a real Docker lifecycle job for the SparrowX AI runtime worker.
 * Returns `{ queued: false }` when Redis is unavailable (e.g., local unit tests).
 */
export async function enqueueAiRuntimeJob(
  payload: AiRuntimeJobPayload,
): Promise<{ queued: boolean; jobId?: string }> {
  const queue = await getAiRuntimeQueue();
  if (!queue) return { queued: false };
  try {
    const jobId = `ai-${payload.kind}-${payload.instanceId}-${Date.now().toString(36)}`;
    const job = await queue.add(payload.kind, payload, { jobId });
    return { queued: true, ...(job.id ? { jobId: String(job.id) } : {}) };
  } catch {
    return { queued: false };
  }
}
