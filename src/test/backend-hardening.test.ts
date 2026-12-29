import { describe, expect, it } from "vitest";
import {
  applyBackendSecurityHeaders,
  guardApiRequestHardening,
} from "@/services/security/server/backend-hardening.server";

const ALLOWED_HOSTS = new Set(["sparrowx.net", "infra.sparrowx.net", "db.sparrowx.net"]);

describe("Backend Request & Security Header Hardening", () => {
  it("applies hardened security headers and adds HSTS only on HTTPS", () => {
    const httpsReq = new Request("https://sparrowx.net/api/v1/health");
    const httpsHeaders = new Headers({ "X-Powered-By": "Express" });
    applyBackendSecurityHeaders(httpsHeaders, httpsReq);

    expect(httpsHeaders.has("X-Powered-By")).toBe(false);
    expect(httpsHeaders.get("X-Content-Type-Options")).toBe("nosniff");
    expect(httpsHeaders.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(httpsHeaders.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(httpsHeaders.get("Permissions-Policy")).toContain("payment=(self");
    expect(httpsHeaders.get("Permissions-Policy")).toContain("https://checkout.razorpay.com");
    expect(httpsHeaders.get("Cross-Origin-Opener-Policy")).toBe("same-origin-allow-popups");
    expect(httpsHeaders.get("Cross-Origin-Resource-Policy")).toBe("same-site");
    expect(httpsHeaders.get("Strict-Transport-Security")).toContain("max-age=63072000");
    expect(httpsHeaders.get("X-Request-Id")).toBeTruthy();

    const httpReq = new Request("http://127.0.0.1:3000/api/v1/health");
    const httpHeaders = new Headers();
    applyBackendSecurityHeaders(httpHeaders, httpReq);
    expect(httpHeaders.has("Strict-Transport-Security")).toBe(false);
  });

  it("blocks oversized API payloads with 413 while exempting /api/drop uploads", async () => {
    const oversizedApi = new Request("https://sparrowx.net/api/admin/coins", {
      method: "POST",
      headers: {
        Origin: "https://sparrowx.net",
        "Content-Length": String(5 * 1024 * 1024),
      },
      body: "{}",
    });
    const res413 = guardApiRequestHardening(oversizedApi, ALLOWED_HOSTS);
    expect(res413?.status).toBe(413);

    const dropUpload = new Request("https://file.sparrowx.net/api/drop/upload", {
      method: "POST",
      headers: {
        Origin: "https://sparrowx.net",
        "Content-Length": String(10 * 1024 * 1024),
      },
      body: "chunk",
    });
    expect(guardApiRequestHardening(dropUpload, ALLOWED_HOSTS)).toBeNull();
  });

  it("blocks cross-site mutation Origins with 403 while allowing first-party origins and webhooks", () => {
    const evilOriginReq = new Request("https://sparrowx.net/api/admin/coins", {
      method: "POST",
      headers: {
        Origin: "https://evil-attacker.example",
        "Content-Length": "12",
      },
      body: "{}",
    });
    const res403 = guardApiRequestHardening(evilOriginReq, ALLOWED_HOSTS);
    expect(res403?.status).toBe(403);

    const firstPartyReq = new Request("https://infra.sparrowx.net/api/infra/ip-pool", {
      method: "POST",
      headers: {
        Origin: "https://infra.sparrowx.net",
        "Content-Length": "12",
      },
      body: "{}",
    });
    expect(guardApiRequestHardening(firstPartyReq, ALLOWED_HOSTS)).toBeNull();

    const webhookReq = new Request("https://sparrowx.net/api/public/razorpay/webhook", {
      method: "POST",
      headers: {
        Origin: "https://razorpay.com",
        "Content-Length": "12",
      },
      body: "{}",
    });
    expect(guardApiRequestHardening(webhookReq, ALLOWED_HOSTS)).toBeNull();
  });

  it("enforces global API mutation rate limiting when enabled", () => {
    const prevRateTestIp = "198.51.100.77";
    let lastStatus = 200;
    for (let i = 0; i < 185; i++) {
      const req = new Request("https://sparrowx.net/api/pay/wallet", {
        method: "POST",
        headers: {
          Origin: "https://sparrowx.net",
          "x-real-ip": prevRateTestIp,
        },
        body: "{}",
      });
      const block = guardApiRequestHardening(req, ALLOWED_HOSTS, { enforceRateLimit: true });
      if (block) {
        lastStatus = block.status;
        break;
      }
    }
    expect(lastStatus).toBe(429);
  });

  it("keeps headless ingest hosts strictly JSON and returns 404 JSON for non-API paths", async () => {
    const serverMod = (await import("@/server")).default;
    const rootRes = await serverMod.fetch(
      new Request("https://ingest.sec.sparrowx.net/"),
      {},
      {},
    );
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get("Content-Type")).toContain("application/json");
    expect(rootRes.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    const rootJson = (await rootRes.json()) as {
      ok: boolean;
      service: string;
      host: string;
      headless: boolean;
      endpoints: string[];
    };
    expect(rootJson.ok).toBe(true);
    expect(rootJson.headless).toBe(true);
    expect(rootJson.host).toBe("ingest.sec.sparrowx.net");
    expect(rootJson.endpoints).toContain("/api/v1/telemetry/ingest");

    const missRes = await serverMod.fetch(
      new Request("https://ingest.sec.sparrowx.net/random-page"),
      {},
      {},
    );
    expect(missRes.status).toBe(404);
    expect(missRes.headers.get("Content-Type")).toContain("application/json");
    expect(missRes.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    const missJson = (await missRes.json()) as { ok: boolean; error: string };
    expect(missJson.ok).toBe(false);
    expect(missJson.error).toContain("/api/v1/*");
  });
});
