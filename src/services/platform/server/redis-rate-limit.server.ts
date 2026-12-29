/**
 * Redis-backed distributed rate limiter with automatic graceful fallback to
 * in-memory `checkDbRateLimit` when REDIS_URL is unavailable (local dev / tests).
 */
import IORedis from "ioredis";
import { env } from "@/services/platform/server/config.server";
import { checkDbRateLimit } from "@/services/database/server/db-auth.server";

let redisClient: IORedis | null = null;
let redisUnavailableUntil = 0;

function getRedisClient(): IORedis | null {
  const redisUrl = env("REDIS_URL");
  if (!redisUrl) return null;
  if (Date.now() < redisUnavailableUntil) return null;

  if (!redisClient) {
    try {
      redisClient = new IORedis(redisUrl, {
        maxRetriesPerRequest: 1,
        enableReadyCheck: false,
        lazyConnect: true,
        connectTimeout: 1200,
        commandTimeout: 800,
      });
      redisClient.on("error", () => {
        redisUnavailableUntil = Date.now() + 15_000;
      });
    } catch {
      redisUnavailableUntil = Date.now() + 15_000;
      return null;
    }
  }
  return redisClient;
}

export async function checkRedisRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
): Promise<{ allowed: boolean; retryAfterSec: number; backend: "redis" | "memory" }> {
  const redis = getRedisClient();
  if (redis) {
    try {
      if (redis.status === "wait") {
        await redis.connect();
      }
      const redisKey = `spx:rl:${key}`;
      const count = await redis.incr(redisKey);
      if (count === 1) {
        await redis.pexpire(redisKey, windowMs);
      }
      if (count > maxRequests) {
        const pttl = await redis.pttl(redisKey).catch(() => windowMs);
        const retryAfterSec = Math.max(1, Math.ceil((pttl > 0 ? pttl : windowMs) / 1000));
        return { allowed: false, retryAfterSec, backend: "redis" };
      }
      return { allowed: true, retryAfterSec: 0, backend: "redis" };
    } catch {
      redisUnavailableUntil = Date.now() + 15_000;
    }
  }

  const mem = checkDbRateLimit(key, maxRequests, windowMs);
  return { ...mem, backend: "memory" };
}

export async function getRedisCounter(key: string): Promise<number | null> {
  const redis = getRedisClient();
  if (!redis) return null;
  try {
    if (redis.status === "wait") await redis.connect();
    const raw = await redis.get(key);
    return raw ? Number(raw) || 0 : 0;
  } catch {
    return null;
  }
}

export async function incrRedisCounter(key: string, ttlSeconds: number): Promise<number | null> {
  const redis = getRedisClient();
  if (!redis) return null;
  try {
    if (redis.status === "wait") await redis.connect();
    const val = await redis.incr(key);
    await redis.expire(key, ttlSeconds);
    return val;
  } catch {
    return null;
  }
}

export async function delRedisKey(key: string): Promise<void> {
  const redis = getRedisClient();
  if (!redis) return;
  try {
    if (redis.status === "wait") await redis.connect();
    await redis.del(key);
  } catch {
    // ignore
  }
}

export async function acquireRedisLock(
  key: string,
  ttlSeconds: number,
  options?: { failClosed?: boolean },
): Promise<boolean> {
  const failClosed = options?.failClosed === true;
  const redis = getRedisClient();
  if (!redis) return !failClosed; // fail-open only for single-process dev unless failClosed requested
  try {
    if (redis.status === "wait") await redis.connect();
    const res = await redis.set(key, String(Date.now()), "EX", ttlSeconds, "NX");
    return res === "OK";
  } catch {
    return !failClosed;
  }
}
