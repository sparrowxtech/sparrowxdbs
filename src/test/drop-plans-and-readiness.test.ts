import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DROP_MAX_UPLOAD_LIMIT_GB,
  DROP_PAID_PLANS,
  DROP_STARTER_PLAN,
  DROP_UPLOAD_STEP_GB,
  findDropPlanById,
  resolveDropPlanFromEntitlement,
} from "@/services/drop/lib/drop-plans";

const root = process.cwd();

describe("SparrowX Drop 6-Tier Upload Plans (10 GB -> 60 GB)", () => {
  it("defines exactly 6 paid plans scaling max upload limit by +10 GB up to 60 GB", () => {
    expect(DROP_PAID_PLANS).toHaveLength(6);
    expect(DROP_UPLOAD_STEP_GB).toBe(10);
    expect(DROP_MAX_UPLOAD_LIMIT_GB).toBe(60);

    const limits = DROP_PAID_PLANS.map((p) => p.maxUploadGb);
    expect(limits).toEqual([10, 20, 30, 40, 50, 60]);

    for (let i = 0; i < DROP_PAID_PLANS.length; i++) {
      const plan = DROP_PAID_PLANS[i]!;
      expect(plan.maxUploadBytes).toBe(plan.maxUploadGb * 1024 * 1024 * 1024);
      expect(plan.storageQuotaBytes).toBe(plan.storageQuotaGb * 1024 * 1024 * 1024);
      expect(plan.targetDeliveryIncluded).toBe(true);
      expect(plan.unlimitedDownloads).toBe(true);
      if (i > 0) {
        const prev = DROP_PAID_PLANS[i - 1]!;
        expect(plan.maxUploadGb - prev.maxUploadGb).toBe(10);
        expect(plan.priceMonthlyInr).toBeGreaterThan(prev.priceMonthlyInr);
        expect(plan.storageQuotaGb).toBeGreaterThan(prev.storageQuotaGb);
      }
    }
  });

  it("resolves all 6 plan IDs, annual suffixes, and legacy aliases cleanly", () => {
    for (const plan of DROP_PAID_PLANS) {
      expect(findDropPlanById(plan.id)?.id).toBe(plan.id);
      expect(findDropPlanById(`${plan.id}-annual`)?.id).toBe(plan.id);
    }
    expect(findDropPlanById("drop-pro")?.id).toBe("drop-vault-30");
    expect(findDropPlanById("drop-pro-vault")?.id).toBe("drop-vault-30");
    expect(findDropPlanById("drop-pro-max")?.id).toBe("drop-vault-60");
    expect(findDropPlanById("drop-nonexistent")).toBeNull();
  });

  it("maps active entitlements across all 6 tiers and inactive users to Starter", () => {
    expect(resolveDropPlanFromEntitlement(null).id).toBe(DROP_STARTER_PLAN.id);
    expect(resolveDropPlanFromEntitlement({ active: false, plan: "Vault 60 Max" }).id).toBe(
      DROP_STARTER_PLAN.id,
    );
    expect(resolveDropPlanFromEntitlement({ active: true, plan: "SparrowX Drop Vault 10 (10 GB Upload · 100 GB)" }).id).toBe("drop-vault-10");
    expect(resolveDropPlanFromEntitlement({ active: true, plan: "SparrowX Drop Vault 20 (20 GB Upload · 250 GB)" }).id).toBe("drop-vault-20");
    expect(resolveDropPlanFromEntitlement({ active: true, plan: "SparrowX Drop Vault 30 (30 GB Upload · 500 GB)" }).id).toBe("drop-vault-30");
    expect(resolveDropPlanFromEntitlement({ active: true, plan: "SparrowX Drop Vault 40 (40 GB Upload · 750 GB)" }).id).toBe("drop-vault-40");
    expect(resolveDropPlanFromEntitlement({ active: true, plan: "SparrowX Drop Vault 50 (50 GB Upload · 1 TB)" }).id).toBe("drop-vault-50");
    expect(resolveDropPlanFromEntitlement({ active: true, plan: "SparrowX Drop Vault 60 Max (60 GB Upload · 2 TB)" }).id).toBe("drop-vault-60");
    expect(resolveDropPlanFromEntitlement({ active: true, plan: "SparrowX Drop Pro Vault (500 GB)" }).id).toBe("drop-vault-30");
    expect(resolveDropPlanFromEntitlement({ active: true, plan: "SparrowX Drop Pro Max (1 TB)" }).id).toBe("drop-vault-60");
  });

  it("enforces all 6 Drop upload limits (10 GB -> 60 GB) in ovh/node-server.mjs", () => {
    const nodeSrv = fs.readFileSync(path.join(root, "ovh/node-server.mjs"), "utf8");
    for (const gb of [10, 20, 30, 40, 50, 60]) {
      expect(nodeSrv).toContain(`maxFileBytes: ${gb} * GIB`);
    }
    expect(nodeSrv).toContain("60 GB maximum allowed per file");
    expect(nodeSrv).toContain("tierInfo.quotaBytes");
  });

  it("blocks orders for disabled/retired services and supports Drop 6-tier plans in order API & billing page", () => {
    const orderApi = fs.readFileSync(path.join(root, "src/routes/api/pay/order.ts"), "utf8");
    expect(orderApi).toContain("getServiceStatus");
    expect(orderApi).toContain("findDropPlanById");
    expect(orderApi).toContain("LEGACY_DROP_SKUS");

    const billingPage = fs.readFileSync(path.join(root, "src/routes/billing.tsx"), "utf8");
    expect(billingPage).toContain("isServiceEnabled");
    expect(billingPage).toContain("DROP_PAID_PLANS");
    expect(billingPage).toContain('href: "/game/dashboard"');
  });
});
