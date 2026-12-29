import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  SERVICE_SWITCHBOARD,
  getServiceStatus,
  getServiceSwitchSummary,
  isServiceDisabled,
  isServiceEnabled,
  isServiceRetired,
  isServiceTemporarilyDisabled,
  matchDisabledOrRetiredRequest,
  type SwitchableServiceKey,
} from "@/services/platform/lib/service-availability";

const root = process.cwd();

describe("Master Service Switchboard (services.config.json)", () => {
  it("loads a valid services.config.json with valid statuses and existing buildExcludePrefixes", () => {
    const raw = fs.readFileSync(path.join(root, "services.config.json"), "utf8");
    const parsed = JSON.parse(raw) as {
      version: number;
      services: Record<
        string,
        {
          status: string;
          buildExcludePrefixes: string[];
        }
      >;
    };

    expect(parsed.version).toBe(1);
    const keys = Object.keys(parsed.services);
    expect(keys.length).toBeGreaterThanOrEqual(11);

    for (const [key, entry] of Object.entries(parsed.services)) {
      expect(["enabled", "disabled", "retired"], `invalid status for ${key}`).toContain(
        entry.status,
      );
      for (const prefix of entry.buildExcludePrefixes) {
        const abs = path.join(root, prefix.replace(/\//g, path.sep));
        expect(fs.existsSync(abs), `missing buildExcludePrefixes target: ${prefix}`).toBe(true);
      }
    }
  });

  it("exposes consistent status helpers and summary lists", () => {
    const summary = getServiceSwitchSummary();
    const allKeys = Object.keys(SERVICE_SWITCHBOARD) as SwitchableServiceKey[];
    expect(summary.enabled.length + summary.disabled.length + summary.retired.length).toBe(
      allKeys.length,
    );

    for (const key of allKeys) {
      const status = getServiceStatus(key);
      expect(isServiceEnabled(key)).toBe(status === "enabled");
      expect(isServiceDisabled(key)).toBe(status === "disabled");
      expect(isServiceRetired(key)).toBe(status === "retired");
      expect(isServiceTemporarilyDisabled(key)).toBe(status !== "enabled");
    }
  });

  it("matches disabled API & page requests without ever blocking root sparrowx.net", () => {
    // Current defaults keep db, deploy, gateway disabled
    expect(matchDisabledOrRetiredRequest("sparrowx.net", "/api/deploy/projects")).toMatchObject({
      key: "deploy",
      status: "disabled",
      isApi: true,
    });
    expect(matchDisabledOrRetiredRequest("sparrowx.net", "/api/db/query")).toMatchObject({
      key: "db",
      status: "disabled",
      isApi: true,
    });
    expect(matchDisabledOrRetiredRequest("sparrowx.net", "/api/gateway/keys")).toMatchObject({
      key: "gateway",
      status: "disabled",
      isApi: true,
    });
    expect(matchDisabledOrRetiredRequest("deploy.sparrowx.net", "/")).toMatchObject({
      key: "deploy",
      isApi: false,
    });
    expect(matchDisabledOrRetiredRequest("sparrowx.net", "/db")).toMatchObject({
      key: "db",
      isApi: false,
    });
    expect(matchDisabledOrRetiredRequest("sparrowx.net", "/gateway")).toMatchObject({
      key: "gateway",
      isApi: false,
    });

    // Enabled services & root landing stay untouched
    expect(matchDisabledOrRetiredRequest("sparrowx.net", "/")).toBeNull();
    expect(matchDisabledOrRetiredRequest("sparrowx.net", "/api/infra/status")).toBeNull();
    expect(matchDisabledOrRetiredRequest("game.sparrowx.net", "/")).toBeNull();
  });

  it("wires vite.config.ts, Dockerfile, and worker to services.config.json", () => {
    const viteCfg = fs.readFileSync(path.join(root, "vite.config.ts"), "utf8");
    expect(viteCfg).toContain("sparrowxServiceSwitchPlugin");
    expect(viteCfg).toContain("services.config.json");

    const dockerfile = fs.readFileSync(path.join(root, "Dockerfile"), "utf8");
    const copyMatches = dockerfile.match(/COPY --from=builder \/app\/services\.config\.json/g) ?? [];
    expect(copyMatches.length).toBe(2);

    const worker = fs.readFileSync(path.join(root, "worker/deploy-worker.ts"), "utf8");
    expect(worker).toContain("services.config.json");
    expect(worker).toContain("loadWorkerSwitchState");
  });

  it("keeps update.sh, ovh/update.sh, and public/update.sh identical and switchboard-wired", () => {
    const canonical = fs.readFileSync(path.join(root, "update.sh"), "utf8");
    expect(canonical).toContain("scripts/service-switch.sh");
    expect(canonical).toContain("spx_service_enabled");
    expect(canonical).toContain("spx_any_service_enabled");
    expect(canonical).toContain("ENABLED_FLEET_SERVICES");
    expect(canonical).not.toContain("\r\n");

    for (const mirror of ["ovh/update.sh", "public/update.sh"]) {
      const content = fs.readFileSync(path.join(root, mirror), "utf8");
      expect(content).toBe(canonical);
    }
  });
});
