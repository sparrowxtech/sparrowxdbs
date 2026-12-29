import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  atomicWriteSecureFile,
  getSelfCareStatus,
  readOrHealJsonFile,
} from "@/services/platform/server/self-care.server";

const tmpDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spx-self-care-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Self-heal, self-care, and self-secure hardening", () => {
  it("atomicWriteSecureFile writes atomically and creates a .bak when createBackup is true", () => {
    const dir = makeTempDir();
    const target = path.join(dir, "ledger.json");

    atomicWriteSecureFile(target, JSON.stringify({ version: 1 }));
    expect(fs.readFileSync(target, "utf8")).toBe(JSON.stringify({ version: 1 }));
    expect(fs.existsSync(`${target}.bak`)).toBe(false);

    atomicWriteSecureFile(target, JSON.stringify({ version: 2 }), { createBackup: true });
    expect(JSON.parse(fs.readFileSync(target, "utf8"))).toEqual({ version: 2 });
    expect(JSON.parse(fs.readFileSync(`${target}.bak`, "utf8"))).toEqual({ version: 1 });
  });

  it("readOrHealJsonFile reads valid JSON without healing", () => {
    const dir = makeTempDir();
    const target = path.join(dir, "state.json");
    atomicWriteSecureFile(target, JSON.stringify({ ok: true, items: [1, 2, 3] }));

    const result = readOrHealJsonFile(target, () => ({ ok: false, items: [] as number[] }));
    expect(result.healed).toBe(false);
    expect(result.source).toBe("primary");
    expect(result.data).toEqual({ ok: true, items: [1, 2, 3] });
  });

  it("readOrHealJsonFile quarantines corrupt JSON and restores from .bak", () => {
    const dir = makeTempDir();
    const target = path.join(dir, "orders.json");

    atomicWriteSecureFile(target, JSON.stringify({ orders: ["ord-1"] }));
    atomicWriteSecureFile(target, JSON.stringify({ orders: ["ord-1", "ord-2"] }), { createBackup: true });
    // Corrupt primary file
    fs.writeFileSync(target, "{ broken json !!!", "utf8");

    const result = readOrHealJsonFile(target, () => ({ orders: [] as string[] }));
    expect(result.healed).toBe(true);
    expect(result.source).toBe("backup");
    expect(result.data).toEqual({ orders: ["ord-1"] });
    expect(result.quarantinedPath).toBeTruthy();
    expect(fs.existsSync(result.quarantinedPath!)).toBe(true);
    expect(JSON.parse(fs.readFileSync(target, "utf8"))).toEqual({ orders: ["ord-1"] });
  });

  it("readOrHealJsonFile falls back safely when corrupt with no backup", () => {
    const dir = makeTempDir();
    const target = path.join(dir, "config.json");
    fs.writeFileSync(target, "   ", "utf8");

    const result = readOrHealJsonFile(target, () => ({ mode: "safe" }));
    expect(result.healed).toBe(true);
    expect(result.source).toBe("fallback");
    expect(result.data).toEqual({ mode: "safe" });
    expect(result.quarantinedPath).toBeTruthy();
    expect(JSON.parse(fs.readFileSync(target, "utf8"))).toEqual({ mode: "safe" });
  });

  it("getSelfCareStatus returns runtime memory and dataDir health snapshot", () => {
    const snap = getSelfCareStatus();
    expect(snap.ok).toBe(true);
    expect(typeof snap.uptimeSec).toBe("number");
    expect(snap.memory.rssMb).toBeGreaterThan(0);
    expect(typeof snap.dataDir.jsonFilesChecked).toBe("number");
  });

  it("sparrowx-keeper.sh includes self-secure and self-care guards without destructive volume wipes", () => {
    const keeper = fs.readFileSync(path.join(process.cwd(), "scripts/sparrowx-keeper.sh"), "utf8");
    expect(keeper).toContain("self_secure_files_and_host");
    expect(keeper).toContain("self_care_files_and_runtime");
    expect(keeper).toContain("chmod 600");
    expect(keeper).toContain("fail2ban");
    expect(keeper).toContain("certbot");
    expect(keeper).not.toContain("docker compose down -v");
  });

  it("GET /api/health/self-care rejects unauthenticated requests with 401", async () => {
    const mod = await import("@/routes/api/health/self-care");
    const route = mod.Route as unknown as {
      options: { server: { handlers: { GET: (ctx: { request: Request }) => Promise<Response> } } };
    };
    const res = await route.options.server.handlers.GET({
      request: new Request("https://sparrowx.net/api/health/self-care", { method: "GET" }),
    });
    expect(res.status).toBe(401);
  });
});
