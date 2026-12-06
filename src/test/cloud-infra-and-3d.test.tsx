import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { matchProductSubdomain, resolveRootRedirectTarget } from "@/lib/routing";
import {
  computePlanPrice,
  DEDICATED_IPV4_ADDON_INR,
  DEDICATED_IPV4_ADDON_USD,
  INFRA_PLANS,
} from "@/lib/infra-plans";
import { SparrowxInfraEngine } from "@/components/SparrowxInfraEngine";
import { Floating3DVisual } from "@/components/ui/Floating3DVisual";
import {
  clearInfraServerStoreForTests,
  executeServerAction,
  listManagedInfraServers,
} from "@/lib/server/proxmox.server";
import {
  createUpiOrder,
  getUpiOrder,
  processUpiAutoWebhook,
} from "@/lib/server/upi-payments.server";

describe("SparrowX Cloud Infra (infra.sparrowx.net) — APAC Pricing & 3D Processors", () => {
  it("routes infra.sparrowx.net and metal.sparrowx.net to /infra", () => {
    expect(matchProductSubdomain("infra.sparrowx.net")).toEqual({
      product: "infra",
      prefix: "infra.",
      route: "/infra",
    });
    expect(resolveRootRedirectTarget({ hostname: "infra.sparrowx.net" })).toEqual({
      to: "/infra",
      search: {},
    });
    expect(resolveRootRedirectTarget({ search: { infra: "1" } })).toEqual({
      to: "/infra",
      search: {},
    });
  });

  it("defines the exact 16-plan strategic APAC VPS & VDS catalog with exact USD and INR prices", () => {
    expect(INFRA_PLANS).toHaveLength(16);

    const expected: Array<[string, "vps" | "vds", number, number, number, boolean]> = [
      // 8 Strategic VPS Plans (Fair-Share vCPU, Dedicated IPv4 optional add-on)
      ["xeon-vps-1", "vps", 8, 699, 1, false],
      ["xeon-vps-2", "vps", 15, 1299, 2, false],
      ["xeon-vps-3", "vps", 28, 2399, 3, false],
      ["xeon-vps-4", "vps", 52, 4499, 5, false],
      ["ryzen-vps-1", "vps", 11, 949, 1, false],
      ["ryzen-vps-2", "vps", 21, 1799, 2, false],
      ["ryzen-vps-3", "vps", 39, 3299, 3, false],
      ["ryzen-vps-4", "vps", 72, 5999, 5, false],
      // 8 Strategic VDS Plans (1:1 Pinned Cores, 1 Dedicated IPv4 included)
      ["xeon-vds-1", "vds", 24, 1999, 3, true],
      ["xeon-vds-2", "vds", 45, 3799, 5, true],
      ["xeon-vds-3", "vds", 85, 7199, 8, true],
      ["xeon-vds-4", "vds", 155, 12999, 12, true],
      ["ryzen-vds-1", "vds", 32, 2699, 3, true],
      ["ryzen-vds-2", "vds", 59, 4999, 5, true],
      ["ryzen-vds-3", "vds", 110, 9299, 8, true],
      ["ryzen-vds-4", "vds", 199, 16799, 12, true],
    ];

    for (const [id, category, usd, inr, transferTb, ipv4Included] of expected) {
      const plan = INFRA_PLANS.find((p) => p.id === id);
      expect(plan, `missing plan ${id}`).toBeDefined();
      expect(plan!.category).toBe(category);
      expect(plan!.priceMonthlyUsd).toBe(usd);
      expect(plan!.priceMonthlyInr).toBe(inr);
      expect(plan!.transferTb).toBe(transferTb);
      expect(plan!.dedicatedIpv4Included).toBe(ipv4Included);
      expect(plan!.regions).toEqual(["sg-sin", "au-syd"]);
    }
  });

  it("computes quarterly (-15%), annual (-20%), and Dedicated IPv4 ($3.50 / ₹299) add-on pricing accurately", () => {
    const plan = INFRA_PLANS.find((p) => p.id === "ryzen-vds-4")!;
    const monthly = computePlanPrice(plan, "USD", "monthly");
    const quarterly = computePlanPrice(plan, "USD", "quarterly");
    const annual = computePlanPrice(plan, "USD", "annual");

    expect(monthly.unitMonthly).toBe(199);
    expect(quarterly.unitMonthly).toBe(Math.round(199 * 0.85 * 100) / 100);
    expect(quarterly.cycleMonths).toBe(3);
    expect(quarterly.discountPct).toBe(15);
    expect(annual.unitMonthly).toBe(Math.round(199 * 0.8 * 100) / 100);
    expect(annual.cycleMonths).toBe(12);
    expect(annual.discountPct).toBe(20);

    // VPS + Dedicated IPv4 add-on ($3.50 / ₹299)
    const vps1 = INFRA_PLANS.find((p) => p.id === "xeon-vps-1")!;
    const withIpv4Usd = computePlanPrice(
      vps1,
      "USD",
      "monthly",
      DEDICATED_IPV4_ADDON_USD,
      DEDICATED_IPV4_ADDON_INR,
    );
    const withIpv4Inr = computePlanPrice(
      vps1,
      "INR",
      "monthly",
      DEDICATED_IPV4_ADDON_USD,
      DEDICATED_IPV4_ADDON_INR,
    );
    expect(withIpv4Usd.unitMonthly).toBe(11.5);
    expect(withIpv4Usd.formattedMonthly).toBe("$11.50");
    expect(withIpv4Inr.unitMonthly).toBe(998);
    expect(withIpv4Inr.formattedMonthly).toBe("₹998");
  });

  it("renders Floating3DVisual cleanly without caption or pause overlay clutter", () => {
    render(
      <Floating3DVisual
        src="/3d/cloud-infra-server.jpg"
        alt="3D Server Cluster"
        priority="lcp"
      />,
    );
    const img = screen.getByAltText("3D Server Cluster");
    expect(img).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pause 3D animation/i })).toBeNull();
  });

  it("renders SparrowxInfraEngine with all 3D processor components preserved, honest APAC terms, and zero upstream/hypervisor leaks", () => {
    const { container } = render(<SparrowxInfraEngine />);
    expect(
      screen.getByRole("heading", { level: 1, name: /Honest APAC Cloud Compute/i }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pause technology marquee|Play technology marquee/i })).toBeNull();

    // Both interactive 3D WebGL processor chips must remain rendered!
    expect(
      screen.getAllByRole("img", { name: /Interactive 3D AMD Ryzen 9 9950X Processor/i }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByRole("img", { name: /Interactive 3D Intel Xeon Gold Enterprise Processor/i })
        .length,
    ).toBeGreaterThan(0);

    // Both Xeon Gold & Ryzen 9 9950X VPS plans visible by default with INR primary & USD secondary pricing
    expect(screen.getByRole("heading", { name: "Xeon VPS-1" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Ryzen VPS-1" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /INR/i }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getAllByText("₹699").length).toBeGreaterThan(0);
    expect(screen.getAllByText("₹949").length).toBeGreaterThan(0);
    // Intel Xeon Gold must also be marketed as budget-friendly game hosting
    expect(screen.getAllByText(/Budget Game Hosting/i).length).toBeGreaterThan(0);

    // Switch to Dedicated VDS tab and verify 1:1 pinned VDS plans appear
    fireEvent.click(screen.getByRole("tab", { name: /Dedicated VDS \(8 Plans\)/i }));
    expect(screen.getByRole("heading", { name: "Xeon VDS-1" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Ryzen VDS-4" })).toBeTruthy();

    // Switch to Compare All 16 Plans table view
    fireEvent.click(screen.getByRole("tab", { name: /Compare All 16 Plans/i }));
    expect(screen.getByText("Xeon VPS-4")).toBeTruthy();
    expect(screen.getByText("Ryzen VDS-2")).toBeTruthy();

    // SparrowX Sec & NetSec logos must appear in Powered By
    expect(screen.getAllByText("SparrowX Sec").length).toBeGreaterThan(0);
    expect(screen.getAllByText("SparrowX NetSec").length).toBeGreaterThan(0);

    // Strict Privacy Guardrail: zero upstream vendor, colocation, hypervisor, or fake Tier-4 strings
    const pageText = container.textContent ?? "";
    for (const forbidden of [
      "Proxmox",
      "Equinix",
      "LINX",
      "Telehouse",
      "NIXI",
      "Pterodactyl",
      "Tier IV",
      "Tier-4",
      "vmbr0",
      "Singtel",
      "OVH",
      "Hetzner",
    ]) {
      expect(pageText).not.toContain(forbidden);
    }
  });

  it("starts with an empty server list (zero mock data), then provisions on UPI webhook auto-confirmation", async () => {
    const savedProxmoxEnv: Record<string, string | undefined> = {
      PROXMOX_API_URL: process.env.PROXMOX_API_URL,
      PVE_URL: process.env.PVE_URL,
      PROXMOX_TOKEN_ID: process.env.PROXMOX_TOKEN_ID,
      PVE_TOKEN_ID: process.env.PVE_TOKEN_ID,
      PROXMOX_TOKEN_SECRET: process.env.PROXMOX_TOKEN_SECRET,
      PVE_TOKEN_SECRET: process.env.PVE_TOKEN_SECRET,
    };
    for (const key of Object.keys(savedProxmoxEnv)) delete process.env[key];

    try {
    clearInfraServerStoreForTests();
    const initialFleet = await listManagedInfraServers();
    expect(initialFleet.servers).toHaveLength(0);

    const order = createUpiOrder({
      service: "infra",
      planId: "xeon-vps-2",
      planName: "Xeon VPS-2",
      amountInr: 1299,
      customerEmail: "ops@sparrowx.net",
      metadata: {
        category: "vps",
        hostname: "auto-vps-01.sparrowx.net",
        region: "Singapore",
        os: "Ubuntu 24.04 LTS",
      },
    });
    expect(order.status).toBe("PENDING");
    expect(order.upiUri).toContain("upi://pay?");

    const prevSecret = process.env.SPARROWX_UPI_BRIDGE_SECRET;
    process.env.SPARROWX_UPI_BRIDGE_SECRET = "test_upi_bridge_secret_2026";
    const rawBody = JSON.stringify({
      orderId: order.orderId,
      amountInr: 1299,
      utr: "432199887766",
    });
    const hookRes = processUpiAutoWebhook({
      rawBody,
      headers: { "x-sparrowx-upi-secret": "test_upi_bridge_secret_2026" },
      payload: JSON.parse(rawBody),
    });
    if (prevSecret === undefined) delete process.env.SPARROWX_UPI_BRIDGE_SECRET;
    else process.env.SPARROWX_UPI_BRIDGE_SECRET = prevSecret;
    expect(hookRes.ok).toBe(true);
    expect(hookRes.order?.status).toBe("PAID");
    expect(hookRes.order?.provisionedServer?.hostname).toBe("auto-vps-01.sparrowx.net");

    const verifiedOrder = getUpiOrder(order.orderId);
    expect(verifiedOrder?.status).toBe("PAID");

    const fleet = await listManagedInfraServers();
    const created = fleet.servers.find((s) => s.hostname === "auto-vps-01.sparrowx.net");
    expect(created).toBeTruthy();

    const snapRes = await executeServerAction({
      serverId: created!.id,
      action: "snapshot",
      snapshotName: "post-deploy",
    });
    expect(snapRes.ok).toBe(true);
    expect(snapRes.server?.snapshots[0]?.name).toBe("post-deploy");
    } finally {
      for (const [k, v] of Object.entries(savedProxmoxEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
