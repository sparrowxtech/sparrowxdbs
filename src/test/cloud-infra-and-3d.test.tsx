import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { matchProductSubdomain, resolveRootRedirectTarget } from "@/services/platform/lib/routing";
import {
  computePlanPrice,
  DEDICATED_IPV4_ADDON_INR,
  DEDICATED_IPV4_ADDON_USD,
  INFRA_PLANS,
  INFRA_REGIONS,
} from "@/services/infra/lib/infra-plans";
import { SparrowxInfraEngine } from "@/services/infra/components/SparrowxInfraEngine";
import { SparrowxInfraConfigurator } from "@/services/infra/components/SparrowxInfraConfigurator";
import { Route as OsOptionsRoute } from "@/routes/api/infra/os-options";
import { Floating3DVisual } from "@/components/ui/Floating3DVisual";
import {
  clearInfraServerStoreForTests,
  buildUniqueAssignedIpMap,
  createProxmoxConsoleTicket,
  createServerConsoleSession,
  executeServerAction,
  findInfraPublicIpConflicts,
  listManagedInfraServers,
  provisionServerFromPaidOrder,
  resolveRealProxmoxNode,
  runServerGuestCommand,
  verifyProxmoxCredentials,
} from "@/services/infra/server/proxmox.server";
import {
  createUpiOrder,
  getUpiOrder,
  processUpiAutoWebhook,
} from "@/services/billing/server/upi-payments.server";
import {
  addOvhTunnelIp,
  allocateOvhTunnelIp,
  listOvhTunnelIps,
  resetOvhIpPoolForTests,
} from "@/services/infra/server/ovh-ip-pool.server";

describe("SparrowX Cloud Infra (infra.sparrowx.net) — APAC Pricing & 3D Processors", () => {
  it("maps only unambiguous assigned IP pool entries to VMIDs", () => {
    const entry = (id: string, vmid: number, ip: string) => ({
      id,
      publicIpv4: ip,
      tunnelPrivateIp: `10.10.10.${vmid - 90}`,
      cidrPrefix: 24,
      gateway: "10.10.10.1",
      bridge: "vmbr1",
      region: "sg-sin",
      status: "assigned" as const,
      assignedVmid: vmid,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    });
    const mapped = buildUniqueAssignedIpMap([
      entry("one", 100, "51.79.190.180"),
      entry("two-a", 101, "51.79.190.181"),
      entry("two-b", 101, "51.79.190.182"),
      { ...entry("free", 102, "51.79.190.183"), status: "free", assignedVmid: undefined },
    ]);

    expect(mapped.get(100)?.publicIpv4).toBe("51.79.190.180");
    expect(mapped.has(101)).toBe(false);
    expect(mapped.has(102)).toBe(false);
  });

  it("rejects unsafe or incomplete Proxmox test credentials before making a request", async () => {
    await expect(verifyProxmoxCredentials({
      apiUrl: "http://pve.example:8006",
      node: "spa",
      tokenId: "dashboard@pve!webapp",
      tokenSecret: "secret-value",
    })).resolves.toMatchObject({ ok: false, error: expect.stringContaining("HTTPS") });

    await expect(verifyProxmoxCredentials({
      apiUrl: "https://pve.example:8006",
      node: "spa",
      tokenId: "dashboard@pve",
      tokenSecret: "secret-value",
    })).resolves.toMatchObject({ ok: false, error: expect.stringContaining("complete") });
  });

  it("detects duplicate public IP assignments only among active servers", () => {
    expect(
      findInfraPublicIpConflicts([
        { ipv4: "51.79.190.179", subscriptionStatus: "active" },
        { ipv4: "51.79.190.179", subscriptionStatus: "active" },
        { ipv4: "51.79.190.180", subscriptionStatus: "active" },
        { ipv4: "51.79.190.179", subscriptionStatus: "terminated" },
        { ipv4: "Unassigned", subscriptionStatus: "active" },
      ]),
    ).toEqual(new Set(["51.79.190.179"]));
  });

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

  it("defines the exact 11-plan strategic APAC Intel Xeon Gold VPS & VDS catalog with exact USD and INR prices", () => {
    expect(INFRA_PLANS).toHaveLength(11);
    expect(INFRA_PLANS.every((p) => p.processorTier === "xeon-gold")).toBe(true);
    expect(INFRA_PLANS.some((p) => /ryzen|perf/i.test(`${p.id} ${p.name}`))).toBe(false);

    const expected: Array<[string, "vps" | "vds", number, number, number, boolean]> = [
      // 7 Strategic VPS Plans (Fair-Share vCPU, Dedicated IPv4 optional add-on)
      ["xeon-vps-1", "vps", 4.8, 420, 2, false],
      ["xeon-vps-2", "vps", 9.6, 839, 2, false],
      ["xeon-vps-3", "vps", 14.4, 1259, 2, false],
      ["xeon-vps-4", "vps", 20.4, 1679, 2, false],
      ["xeon-vps-5", "vps", 31.2, 2639, 2, false],
      ["xeon-vps-6", "vps", 43.2, 3600, 2, false],
      ["xeon-vps-7", "vps", 64.8, 5399, 2, false],
      // 4 Strategic VDS Plans (1:1 Pinned Cores, 1 Dedicated IPv4 included)
      ["xeon-vds-1", "vds", 24, 1999, 3, true],
      ["xeon-vds-2", "vds", 45, 3799, 5, true],
      ["xeon-vds-3", "vds", 85, 7199, 8, true],
      ["xeon-vds-4", "vds", 155, 12999, 12, true],
    ];

    for (const [id, category, usd, inr, transferTb, ipv4Included] of expected) {
      const plan = INFRA_PLANS.find((p) => p.id === id);
      expect(plan, `missing plan ${id}`).toBeDefined();
      expect(plan!.category).toBe(category);
      expect(plan!.priceMonthlyUsd).toBe(usd);
      expect(plan!.priceMonthlyInr).toBe(inr);
      expect(plan!.transferTb).toBe(transferTb);
      expect(plan!.dedicatedIpv4Included).toBe(ipv4Included);
      expect(plan!.regions).toEqual(["in-mum"]);
    }

    // Only Mumbai, India (in-mum / BOM) is offered as an active region right now
    expect(INFRA_REGIONS).toHaveLength(1);
    expect(INFRA_REGIONS[0]).toMatchObject({
      id: "in-mum",
      name: "Mumbai, India",
      code: "BOM",
      country: "India",
    });
  });

  it("computes quarterly (-15%), annual (-20%), and Dedicated IPv4 ($3.50 / ₹299) add-on pricing accurately", () => {
    const plan = INFRA_PLANS.find((p) => p.id === "xeon-vds-4")!;
    const monthly = computePlanPrice(plan, "USD", "monthly");
    const quarterly = computePlanPrice(plan, "USD", "quarterly");
    const annual = computePlanPrice(plan, "USD", "annual");

    expect(monthly.unitMonthly).toBe(155);
    expect(quarterly.unitMonthly).toBe(Math.round(155 * 0.85 * 100) / 100);
    expect(quarterly.cycleMonths).toBe(3);
    expect(quarterly.discountPct).toBe(15);
    expect(annual.unitMonthly).toBe(Math.round(155 * 0.8 * 100) / 100);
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
    expect(withIpv4Usd.unitMonthly).toBe(8.3);
    expect(withIpv4Usd.formattedMonthly).toBe("$8.30");
    expect(withIpv4Inr.unitMonthly).toBe(719);
    expect(withIpv4Inr.formattedMonthly).toBe("₹719");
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
      screen.getByRole("heading", { level: 1, name: /Affordable Indian Cloud to Power Your Ideas/i }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Pause technology marquee|Play technology marquee/i })).toBeNull();

    // Interactive 3D WebGL Core Compute module must remain rendered, with zero Ryzen/Performance nodes
    expect(
      screen.getAllByRole("img", { name: /Interactive 3D Core Compute Node/i })
        .length,
    ).toBeGreaterThan(0);
    expect(
      screen.queryByRole("img", { name: /Interactive 3D Performance Compute Node/i }),
    ).toBeNull();

    // Core VPS plans visible by default with INR primary & USD secondary pricing
    expect(screen.getByRole("heading", { name: "Core VPS-1" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Perf VPS-1" })).toBeNull();
    expect(screen.getByRole("radio", { name: /INR/i }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getAllByText("₹420").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Enterprise ECC Compute|Core Compute/i).length).toBeGreaterThan(0);

    // Switch to Dedicated VDS tab and verify 1:1 pinned VDS plans appear
    fireEvent.click(screen.getByRole("tab", { name: /Dedicated VDS \(4 Plans\)/i }));
    expect(screen.getByRole("heading", { name: "Core VDS-1" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Core VDS-4" })).toBeTruthy();

    // Switch to Compare All Plans table view
    fireEvent.click(
      screen.getByRole("tab", { name: new RegExp(`Compare All ${INFRA_PLANS.length} Plans`, "i") }),
    );
    expect(screen.getByText("Core VPS-4")).toBeTruthy();
    expect(screen.getByText("Core VDS-2")).toBeTruthy();

    // SparrowX Sec & NetSec logos must appear in Powered By
    expect(screen.getAllByText("SparrowX Sec").length).toBeGreaterThan(0);
    expect(screen.getAllByText("SparrowX NetSec").length).toBeGreaterThan(0);

    // Strict Privacy & India-Only Guardrail: zero upstream vendor, colocation, hypervisor, fake Tier-4, processor brand names, or Razorpay
    const pageText = container.textContent ?? "";
    const mainText = container.querySelector("main")?.textContent ?? "";
    expect(mainText).toContain("Mumbai, India");
    expect(mainText).toContain("IN · BOM");
    for (const forbidden of ["Singapore", "Sydney"]) {
      expect(mainText).not.toContain(forbidden);
    }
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
      "Intel Xeon",
      "AMD Ryzen",
      "Ryzen",
      "9950X",
      "EPYC",
      "Razorpay",
      "Perf VPS",
      "Perf VDS",
    ]) {
      expect(pageText).not.toContain(forbidden);
    }
  });

  it("returns deployable Linux & App OS images from /api/infra/os-options using real Proxmox node 'spa' with graceful fallback", async () => {
    const savedProxmoxEnv: Record<string, string | undefined> = {
      PROXMOX_API_URL: process.env.PROXMOX_API_URL,
      PVE_URL: process.env.PVE_URL,
      PROXMOX_TOKEN_ID: process.env.PROXMOX_TOKEN_ID,
      PVE_TOKEN_ID: process.env.PVE_TOKEN_ID,
      PROXMOX_TOKEN_SECRET: process.env.PROXMOX_TOKEN_SECRET,
      PVE_TOKEN_SECRET: process.env.PVE_TOKEN_SECRET,
      PROXMOX_NODE: process.env.PROXMOX_NODE,
      PVE_NODE: process.env.PVE_NODE,
    };
    for (const key of Object.keys(savedProxmoxEnv)) delete process.env[key];

    const getHandler = (
      OsOptionsRoute.options as { server?: { handlers?: { GET?: () => Promise<Response> } } }
    ).server?.handlers?.GET;
    expect(getHandler).toBeTypeOf("function");

    const calls: string[] = [];
    let mockVmList: Array<Record<string, unknown>> = [];

    const mockProxmox = http.createServer((req, res) => {
      const url = req.url || "";
      calls.push(url);
      res.setHeader("Content-Type", "application/json");
      if (/\/api2\/json\/nodes\/spa\/qemu$/.test(url)) {
        res.statusCode = 200;
        res.end(JSON.stringify({ data: mockVmList }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ message: `Unexpected path ${url}` }));
    });

    await new Promise<void>((resolve) => mockProxmox.listen(0, "127.0.0.1", () => resolve()));
    const { port } = mockProxmox.address() as AddressInfo;

    try {
      // 1. Unconfigured Proxmox -> standard Linux/Apps OS images remain available (Windows stays unavailable)
      const uncfgRes = await getHandler!();
      expect(uncfgRes.status).toBe(200);
      const uncfgBody = (await uncfgRes.json()) as {
        ok: boolean;
        fallback: boolean;
        osOptions: Array<{ id: string; available: boolean }>;
      };
      expect(uncfgBody.ok).toBe(true);
      expect(uncfgBody.fallback).toBe(true);
      const uncfgMap = Object.fromEntries(uncfgBody.osOptions.map((o) => [o.id, o.available]));
      expect(uncfgMap["ubuntu-24-04"]).toBe(true);
      expect(uncfgMap["ubuntu-22-04"]).toBe(true);
      expect(uncfgMap["debian-12"]).toBe(true);
      expect(uncfgMap["almalinux-9"]).toBe(true);
      expect(uncfgMap["rocky-9"]).toBe(true);
      expect(uncfgMap["docker-ubuntu"]).toBe(true);
      expect(uncfgMap["windows-2022"]).toBe(false);

      // 2. Configured Proxmox with UI region label 'in-mum' + generic base template -> probes real node 'spa' and keeps standard OS images deployable
      process.env.PROXMOX_API_URL = `http://127.0.0.1:${port}`;
      process.env.PROXMOX_TOKEN_ID = "dashboard@pve!webapp";
      process.env.PROXMOX_TOKEN_SECRET = "test-secret-token";
      process.env.PROXMOX_NODE = "in-mum";
      mockVmList = [{ vmid: 9000, name: "template-9000", template: 1 }];

      const genericRes = await getHandler!();
      const genericBody = (await genericRes.json()) as {
        ok: boolean;
        fallback: boolean;
        osOptions: Array<{ id: string; available: boolean }>;
      };
      expect(genericBody.ok).toBe(true);
      expect(genericBody.fallback).toBe(true);
      expect(calls).toContain("/api2/json/nodes/spa/qemu");
      expect(calls.some((u) => u.includes("/nodes/in-mum/"))).toBe(false);
      const genericMap = Object.fromEntries(genericBody.osOptions.map((o) => [o.id, o.available]));
      expect(genericMap["ubuntu-24-04"]).toBe(true);
      expect(genericMap["debian-12"]).toBe(true);
      expect(genericMap["docker-ubuntu"]).toBe(true);
      expect(genericMap["windows-2022"]).toBe(false);

      // 3. Configured Proxmox with exact OS templates -> marks matched templates available
      mockVmList = [
        { vmid: 9001, name: "tpl-ubuntu-24-04", template: 1 },
        { vmid: 9002, name: "tpl-debian-12", template: 1 },
      ];
      const exactRes = await getHandler!();
      const exactBody = (await exactRes.json()) as {
        ok: boolean;
        fallback: boolean;
        osOptions: Array<{ id: string; available: boolean }>;
      };
      expect(exactBody.ok).toBe(true);
      expect(exactBody.fallback).toBe(false);
      const exactMap = Object.fromEntries(exactBody.osOptions.map((o) => [o.id, o.available]));
      expect(exactMap["ubuntu-24-04"]).toBe(true);
      expect(exactMap["debian-12"]).toBe(true);
      expect(exactMap["windows-2022"]).toBe(false);
    } finally {
      await new Promise<void>((resolve) => mockProxmox.close(() => resolve()));
      for (const [k, v] of Object.entries(savedProxmoxEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("renders SparrowxInfraConfigurator with India-only region and enabled Deploy button with available Linux OS", () => {
    const { container } = render(<SparrowxInfraConfigurator />);

    expect(screen.getByRole("heading", { name: /Server Location/i })).toBeTruthy();
    const mainText = container.querySelector("main")?.textContent ?? "";
    expect(mainText).toContain("Mumbai, India");
    expect(mainText).toContain("BOM");
    for (const forbidden of ["Singapore", "Sydney", "Intel Xeon", "AMD Ryzen", "9950X", "EPYC", "Razorpay"]) {
      expect(mainText).not.toContain(forbidden);
    }

    // Ubuntu 24.04 is available and enabled by default
    const ubuntuBtn = container.querySelector('button[data-os-id="ubuntu-24-04"]') as HTMLButtonElement | null;
    expect(ubuntuBtn).toBeTruthy();
    expect(ubuntuBtn!.disabled).toBe(false);

    // Deploy button is enabled and NOT stuck on "Select an available OS image"
    const deployBtn = screen.getByRole("button", { name: /Deploy Server \(Pay \/ Credits\)/i }) as HTMLButtonElement;
    expect(deployBtn).toBeTruthy();
    expect(deployBtn.disabled).toBe(false);
    expect(screen.queryByText("Select an available OS image")).toBeNull();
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
      planName: "Xeon Gold-2",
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

  it("auto-provisions Intel Xeon Gold VPS & VDS servers via Proxmox", async () => {
    const savedProxmoxEnv: Record<string, string | undefined> = {
      PROXMOX_API_URL: process.env.PROXMOX_API_URL,
      PROXMOX_TOKEN_ID: process.env.PROXMOX_TOKEN_ID,
      PROXMOX_TOKEN_SECRET: process.env.PROXMOX_TOKEN_SECRET,
      PROXMOX_NODE: process.env.PROXMOX_NODE,
    };

    try {
      process.env.PROXMOX_API_URL = "https://10.99.0.2:8006";
      process.env.PROXMOX_TOKEN_ID = "dashboard@pve!webapp";
      process.env.PROXMOX_TOKEN_SECRET = "test-secret-token";
      process.env.PROXMOX_NODE = "spa";

      clearInfraServerStoreForTests();

      const intelSrv = provisionServerFromPaidOrder({
        orderId: "ORD-INTEL-101",
        ownerEmail: "intel@sparrowx.net",
        planId: "xeon-vps-2",
        planName: "Core VPS-2",
        category: "vps",
        hostname: "intel-node.sparrowx.net",
        region: "sg-sin",
        os: "Ubuntu 24.04 LTS",
        osId: "ubuntu-24-04",
        monthlyPriceInr: 839,
      });
      expect(intelSrv.processorTier).toBe("xeon-gold");
      expect(intelSrv.proxmoxBacked).toBe(true);
      expect(intelSrv.provisioningState).toBe("cloning");

      const intelVds = provisionServerFromPaidOrder({
        orderId: "ORD-INTEL-102",
        ownerEmail: "intel@sparrowx.net",
        planId: "xeon-vds-1",
        planName: "Core VDS-1",
        category: "vds",
        hostname: "intel-vds.sparrowx.net",
        region: "au-syd",
        os: "Debian 12",
        monthlyPriceInr: 1999,
      });
      expect(intelVds.processorTier).toBe("xeon-gold");
      expect(intelVds.proxmoxBacked).toBe(true);
      expect(intelVds.provisioningState).toBe("cloning");
    } finally {
      for (const [k, v] of Object.entries(savedProxmoxEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("resolves UI region labels (sg-sin, in-mum, au-syd) to real Proxmox node 'spa' and rejects region labels in verifyProxmoxCredentials", async () => {
    expect(resolveRealProxmoxNode("sg-sin", "spa")).toBe("spa");
    expect(resolveRealProxmoxNode("in-mum", "spa")).toBe("spa");
    expect(resolveRealProxmoxNode("au-syd", "spa")).toBe("spa");
    expect(resolveRealProxmoxNode("spa", "spa")).toBe("spa");

    await expect(
      verifyProxmoxCredentials({
        apiUrl: "https://pve.example:8006",
        node: "sg-sin",
        tokenId: "dashboard@pve!webapp",
        tokenSecret: "secret-value",
      }),
    ).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining("real Proxmox host node name"),
    });
  });

  it("resets VM password via real Proxmox node 'spa' (Guest Agent + Cloud-Init live apply and Cloud-Init fallback) and returns full credentials", async () => {
    const savedProxmoxEnv: Record<string, string | undefined> = {
      PROXMOX_API_URL: process.env.PROXMOX_API_URL,
      PVE_URL: process.env.PVE_URL,
      PROXMOX_TOKEN_ID: process.env.PROXMOX_TOKEN_ID,
      PVE_TOKEN_ID: process.env.PVE_TOKEN_ID,
      PROXMOX_TOKEN_SECRET: process.env.PROXMOX_TOKEN_SECRET,
      PVE_TOKEN_SECRET: process.env.PVE_TOKEN_SECRET,
      PROXMOX_NODE: process.env.PROXMOX_NODE,
      PVE_NODE: process.env.PVE_NODE,
    };
    for (const key of Object.keys(savedProxmoxEnv)) delete process.env[key];

    const calls: Array<{ method: string; url: string; body: Record<string, string> }> = [];
    let guestAgentAvailable = true;

    const mockProxmox = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const parsedBody = Object.fromEntries(new URLSearchParams(raw).entries());
        const url = req.url || "";
        const method = req.method || "GET";
        calls.push({ method, url, body: parsedBody });

        res.setHeader("Content-Type", "application/json");
        if ((method === "PUT" || method === "POST") && /\/qemu\/\d+\/config$/.test(url)) {
          res.statusCode = 200;
          res.end(JSON.stringify({ data: null }));
          return;
        }
        if (method === "PUT" && /\/qemu\/\d+\/cloudinit$/.test(url)) {
          res.statusCode = 200;
          res.end(JSON.stringify({ data: null }));
          return;
        }
        if (method === "GET" && /\/qemu\/\d+\/status\/current$/.test(url)) {
          res.statusCode = 200;
          res.end(JSON.stringify({ data: { status: "running" } }));
          return;
        }
        if (method === "POST" && /\/qemu\/\d+\/agent\/ping$/.test(url)) {
          if (guestAgentAvailable) {
            res.statusCode = 200;
            res.end(JSON.stringify({ data: { result: {} } }));
          } else {
            res.statusCode = 500;
            res.end(JSON.stringify({ message: "QEMU guest agent is not running" }));
          }
          return;
        }
        if (method === "POST" && /\/qemu\/\d+\/agent\/set-user-password$/.test(url)) {
          if (guestAgentAvailable) {
            res.statusCode = 200;
            res.end(JSON.stringify({ data: { result: {} } }));
          } else {
            res.statusCode = 500;
            res.end(JSON.stringify({ message: "QEMU guest agent is not running" }));
          }
          return;
        }
        if (method === "POST" && /\/qemu\/\d+\/agent\/exec$/.test(url)) {
          res.statusCode = 200;
          res.end(JSON.stringify({ data: { pid: 42 } }));
          return;
        }
        if (method === "GET" && /\/qemu\/\d+\/agent\/exec-status\?pid=42$/.test(url)) {
          res.statusCode = 200;
          res.end(JSON.stringify({ data: { exited: 1, exitcode: 0, "out-data": "", "err-data": "" } }));
          return;
        }
        res.statusCode = 404;
        res.end(JSON.stringify({ message: `Unhandled mock route: ${method} ${url}` }));
      });
    });

    await new Promise<void>((resolve) => mockProxmox.listen(0, "127.0.0.1", () => resolve()));
    const { port } = mockProxmox.address() as AddressInfo;

    try {
      clearInfraServerStoreForTests();
      const srv = provisionServerFromPaidOrder({
        orderId: "ORD-PW-101",
        ownerEmail: "owner@sparrowx.net",
        planId: "xeon-vps-2",
        planName: "Core VPS-2",
        category: "vps",
        hostname: "prod-sg-01.sparrowx.net",
        region: "sg-sin",
        os: "Ubuntu 24.04 LTS",
        monthlyPriceInr: 839,
      });
      // Deliberately assign a UI region label on server.node to verify real node resolution ('spa')
      srv.node = "sg-sin";
      srv.ipv4 = "51.79.190.180";
      srv.tunnelPrivateIp = "10.10.10.21";

      process.env.PROXMOX_API_URL = `http://127.0.0.1:${port}`;
      process.env.PROXMOX_TOKEN_ID = "dashboard@pve!webapp";
      process.env.PROXMOX_TOKEN_SECRET = "test-secret-token";
      process.env.PROXMOX_NODE = "spa";

      // 1. Live apply via Guest Agent + Cloud-Init
      guestAgentAvailable = true;
      const liveRes = await executeServerAction(
        { serverId: srv.id, action: "reset_password" },
        { email: "owner@sparrowx.net", isAdmin: false },
      );
      expect(liveRes.ok).toBe(true);
      expect(liveRes.appliedVia).toBe("guest_agent_and_cloud_init");
      expect(liveRes.requiresReboot).toBe(false);
      expect(liveRes.appliedLive).toBe(true);
      expect(liveRes.rebootRequired).toBe(false);
      expect(liveRes.credentials).toBeDefined();
      expect(liveRes.credentials!.username).toBe("root");
      expect(liveRes.credentials!.password.length).toBeGreaterThanOrEqual(16);
      expect(liveRes.credentials!.ipv4).toBe("51.79.190.180");
      expect(liveRes.credentials!.hostname).toBe("prod-sg-01.sparrowx.net");
      expect(liveRes.credentials!.sshPort).toBe(22);
      expect(liveRes.credentials!.sshCommand).toBe("ssh root@51.79.190.180");
      expect(liveRes.credentials!.appliedVia).toBe("guest_agent_and_cloud_init");
      expect(liveRes.credentials!.appliedUsers).toEqual(["root"]);
      expect(liveRes.credentials!.guestAgentOnline).toBe(true);
      expect(liveRes.credentials!.rdpCommand).toBeNull();
      expect(liveRes.credentials!.requiresReboot).toBe(false);
      expect(liveRes.generatedPassword).toBe(liveRes.credentials!.password);
      expect(liveRes.server?.initialRootPassword).toBe(liveRes.credentials!.password);

      // Verify EVERY Proxmox call used real node 'spa', NEVER 'sg-sin'
      expect(calls.length).toBeGreaterThanOrEqual(4);
      for (const c of calls) {
        expect(c.url).toContain(`/api2/json/nodes/spa/qemu/${srv.vmid}/`);
        expect(c.url).not.toContain("/nodes/sg-sin/");
      }
      const cfgCall = calls.find((c) => (c.method === "PUT" || c.method === "POST") && c.url.endsWith("/config"));
      expect(cfgCall?.body.cipassword).toBe(liveRes.credentials!.password);
      expect(cfgCall?.body.ciuser).toBe("root");
      const agentCall = calls.find(
        (c) => c.method === "POST" && c.url.endsWith("/agent/set-user-password"),
      );
      expect(agentCall?.body.username).toBe("root");
      expect(agentCall?.body.password).toBe(liveRes.credentials!.password);

      // 2. Fallback to Cloud-Init when Guest Agent is unavailable
      calls.length = 0;
      guestAgentAvailable = false;
      const customPass = "SpxCustomPass#2026!";
      const fallbackRes = await executeServerAction(
        { serverId: srv.id, action: "reset_password", customPassword: customPass },
        { email: "owner@sparrowx.net", isAdmin: false },
      );
      expect(fallbackRes.ok).toBe(true);
      expect(fallbackRes.appliedVia).toBe("cloud_init");
      expect(fallbackRes.requiresReboot).toBe(true);
      expect(fallbackRes.appliedLive).toBe(false);
      expect(fallbackRes.rebootRequired).toBe(true);
      expect(fallbackRes.credentials).toMatchObject({
        username: "root",
        password: customPass,
        ipv4: "51.79.190.180",
        hostname: "prod-sg-01.sparrowx.net",
        sshPort: 22,
        sshCommand: "ssh root@51.79.190.180",
        appliedVia: "cloud_init",
        requiresReboot: true,
      });
      expect(fallbackRes.server?.initialRootPassword).toBe(customPass);
      const fallbackCfgCall = calls.find((c) => (c.method === "PUT" || c.method === "POST") && c.url.endsWith("/config"));
      expect(fallbackCfgCall?.url).toBe(`/api2/json/nodes/spa/qemu/${srv.vmid}/config`);
      expect(fallbackCfgCall?.body.cipassword).toBe(customPass);
      expect(fallbackRes.credentials?.guestAgentOnline).toBe(false);
      expect(fallbackRes.credentials?.appliedUsers).toEqual(["root"]);
    } finally {
      await new Promise<void>((resolve) => mockProxmox.close(() => resolve()));
      for (const [k, v] of Object.entries(savedProxmoxEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("supports multi-user Linux reset, Windows Administrator RDP reset, and rebootToApply auto-reboot via real node 'spa'", async () => {
    const savedProxmoxEnv: Record<string, string | undefined> = {
      PROXMOX_API_URL: process.env.PROXMOX_API_URL,
      PVE_URL: process.env.PVE_URL,
      PROXMOX_TOKEN_ID: process.env.PROXMOX_TOKEN_ID,
      PVE_TOKEN_ID: process.env.PVE_TOKEN_ID,
      PROXMOX_TOKEN_SECRET: process.env.PROXMOX_TOKEN_SECRET,
      PVE_TOKEN_SECRET: process.env.PVE_TOKEN_SECRET,
      PROXMOX_NODE: process.env.PROXMOX_NODE,
      PVE_NODE: process.env.PVE_NODE,
    };
    for (const key of Object.keys(savedProxmoxEnv)) delete process.env[key];

    const calls: Array<{ method: string; url: string; body: Record<string, string> }> = [];
    let vmStatus = "running";
    let guestAgentAvailable = true;

    const mockProxmox = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const parsedBody = Object.fromEntries(new URLSearchParams(raw).entries());
        const url = req.url || "";
        const method = req.method || "GET";
        calls.push({ method, url, body: parsedBody });

        res.setHeader("Content-Type", "application/json");
        if ((method === "PUT" || method === "POST") && /\/qemu\/\d+\/config$/.test(url)) {
          res.statusCode = 200;
          res.end(JSON.stringify({ data: null }));
          return;
        }
        if (method === "PUT" && /\/qemu\/\d+\/cloudinit$/.test(url)) {
          res.statusCode = 200;
          res.end(JSON.stringify({ data: null }));
          return;
        }
        if (method === "GET" && /\/qemu\/\d+\/status\/current$/.test(url)) {
          res.statusCode = 200;
          res.end(JSON.stringify({ data: { status: vmStatus } }));
          return;
        }
        if (method === "POST" && /\/qemu\/\d+\/status\/(reboot|start)$/.test(url)) {
          res.statusCode = 200;
          res.end(JSON.stringify({ data: "UPID:spa:00000001:00000001:00000001:qmreboot:101:root@pam:" }));
          return;
        }
        if (method === "POST" && /\/qemu\/\d+\/agent\/ping$/.test(url)) {
          res.statusCode = guestAgentAvailable ? 200 : 500;
          res.end(JSON.stringify(guestAgentAvailable ? { data: { result: {} } } : { message: "Agent offline" }));
          return;
        }
        if (method === "POST" && /\/qemu\/\d+\/agent\/set-user-password$/.test(url)) {
          res.statusCode = guestAgentAvailable ? 200 : 500;
          res.end(JSON.stringify(guestAgentAvailable ? { data: { result: {} } } : { message: "Agent offline" }));
          return;
        }
        if (method === "POST" && /\/qemu\/\d+\/agent\/exec$/.test(url)) {
          res.statusCode = 200;
          res.end(JSON.stringify({ data: { pid: 77 } }));
          return;
        }
        if (method === "GET" && /\/qemu\/\d+\/agent\/exec-status\?pid=77$/.test(url)) {
          res.statusCode = 200;
          res.end(JSON.stringify({ data: { exited: 1, exitcode: 0, "out-data": "", "err-data": "" } }));
          return;
        }
        res.statusCode = 404;
        res.end(JSON.stringify({ message: `Unhandled mock route: ${method} ${url}` }));
      });
    });

    await new Promise<void>((resolve) => mockProxmox.listen(0, "127.0.0.1", () => resolve()));
    const { port } = mockProxmox.address() as AddressInfo;

    try {
      clearInfraServerStoreForTests();

      // 1. Multi-user Linux reset (ubuntu + root)
      const linuxSrv = provisionServerFromPaidOrder({
        orderId: "ORD-PW-LINUX-2",
        ownerEmail: "owner@sparrowx.net",
        planId: "xeon-vps-2",
        planName: "Core VPS-2",
        category: "vps",
        hostname: "ubuntu-sg.sparrowx.net",
        region: "sg-sin",
        os: "Ubuntu 24.04 LTS",
        monthlyPriceInr: 839,
      });
      linuxSrv.node = "sg-sin";
      linuxSrv.sshUser = "ubuntu";
      linuxSrv.ipv4 = "51.79.190.181";
      linuxSrv.provisioningState = "ready";

      const winSrv = provisionServerFromPaidOrder({
        orderId: "ORD-PW-WIN-3",
        ownerEmail: "owner@sparrowx.net",
        planId: "xeon-vps-3",
        planName: "Core VPS-3",
        category: "vps",
        hostname: "win-sg.sparrowx.net",
        region: "sg-sin",
        os: "Windows Server 2022",
        osId: "windows-2022",
        monthlyPriceInr: 1259,
      });
      winSrv.node = "sg-sin";
      winSrv.ipv4 = "51.79.190.182";
      winSrv.provisioningState = "ready";

      process.env.PROXMOX_API_URL = `http://127.0.0.1:${port}`;
      process.env.PROXMOX_TOKEN_ID = "dashboard@pve!webapp";
      process.env.PROXMOX_TOKEN_SECRET = "test-secret-token";
      process.env.PROXMOX_NODE = "spa";

      const multiRes = await executeServerAction(
        { serverId: linuxSrv.id, action: "reset_password" },
        { email: "owner@sparrowx.net", isAdmin: false },
      );
      expect(multiRes.ok).toBe(true);
      expect(multiRes.appliedUsers).toEqual(["ubuntu", "root"]);
      expect(multiRes.credentials?.appliedUsers).toEqual(["ubuntu", "root"]);
      expect(multiRes.credentials?.username).toBe("ubuntu");
      expect(multiRes.credentials?.guestAgentOnline).toBe(true);
      const pwCalls = calls.filter((c) => c.url.endsWith("/agent/set-user-password"));
      expect(pwCalls.map((c) => c.body.username)).toEqual(["ubuntu", "root"]);

      // 2. Windows Server reset (Administrator + rdpCommand + no /bin/sh exec)
      calls.length = 0;

      const winRes = await executeServerAction(
        { serverId: winSrv.id, action: "reset_password" },
        { email: "owner@sparrowx.net", isAdmin: false },
      );
      expect(winRes.ok).toBe(true);
      expect(winRes.credentials?.username).toBe("Administrator");
      expect(winRes.credentials?.appliedUsers).toEqual(["Administrator"]);
      expect(winRes.credentials?.rdpCommand).toBe("mstsc /v:51.79.190.182");
      expect(winRes.credentials?.appliedVia).toBe("guest_agent_and_cloud_init");
      expect(calls.some((c) => c.url.endsWith("/agent/exec"))).toBe(false);

      // 3. Guest Agent offline + rebootToApply: true triggers /status/reboot on 'spa'
      calls.length = 0;
      guestAgentAvailable = false;
      vmStatus = "running";
      const rebootRes = await executeServerAction(
        { serverId: linuxSrv.id, action: "reset_password", rebootToApply: true },
        { email: "owner@sparrowx.net", isAdmin: false },
      );
      expect(rebootRes.ok).toBe(true);
      expect(rebootRes.appliedVia).toBe("cloud_init");
      expect(rebootRes.guestAgentOnline).toBe(false);
      expect(rebootRes.requiresReboot).toBe(true);
      expect(rebootRes.rebootTriggered).toBe(true);
      expect(rebootRes.credentials?.rebootTriggered).toBe(true);
      expect(calls.some((c) => c.url === `/api2/json/nodes/spa/qemu/${linuxSrv.vmid}/status/reboot`)).toBe(true);
      expect(calls.some((c) => c.url.endsWith("/agent/set-user-password"))).toBe(false);
    } finally {
      await new Promise<void>((resolve) => mockProxmox.close(() => resolve()));
      for (const [k, v] of Object.entries(savedProxmoxEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("handles Web Shell probe, live guest-agent command exec, VNC/TermProxy tickets, ownership checks, and real node 'spa'", async () => {
    const savedProxmoxEnv: Record<string, string | undefined> = {
      PROXMOX_API_URL: process.env.PROXMOX_API_URL,
      PVE_URL: process.env.PVE_URL,
      PROXMOX_TOKEN_ID: process.env.PROXMOX_TOKEN_ID,
      PVE_TOKEN_ID: process.env.PVE_TOKEN_ID,
      PROXMOX_TOKEN_SECRET: process.env.PROXMOX_TOKEN_SECRET,
      PVE_TOKEN_SECRET: process.env.PVE_TOKEN_SECRET,
      PROXMOX_NODE: process.env.PROXMOX_NODE,
      PVE_NODE: process.env.PVE_NODE,
    };
    for (const key of Object.keys(savedProxmoxEnv)) delete process.env[key];

    const calls: Array<{ method: string; url: string }> = [];
    let vmStatus = "running";
    let guestAgentAvailable = true;

    const mockProxmox = http.createServer((req, res) => {
      const url = req.url || "";
      const method = req.method || "GET";
      calls.push({ method, url });
      res.setHeader("Content-Type", "application/json");

      if (method === "GET" && /\/qemu\/\d+\/status\/current$/.test(url)) {
        res.statusCode = 200;
        res.end(JSON.stringify({ data: { status: vmStatus, cpu: 0.12, mem: 1024 ** 3, maxmem: 4 * 1024 ** 3, uptime: 1200 } }));
        return;
      }
      if (method === "POST" && /\/qemu\/\d+\/agent\/ping$/.test(url)) {
        res.statusCode = guestAgentAvailable ? 200 : 500;
        res.end(JSON.stringify(guestAgentAvailable ? { data: { result: {} } } : { message: "QEMU guest agent is not running" }));
        return;
      }
      if (method === "POST" && /\/qemu\/\d+\/agent\/exec$/.test(url)) {
        res.statusCode = 200;
        res.end(JSON.stringify({ data: { pid: 99 } }));
        return;
      }
      if (method === "GET" && /\/qemu\/\d+\/agent\/exec-status\?pid=99$/.test(url)) {
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            data: {
              exited: 1,
              exitcode: 0,
              "out-data": "up 2 days, 4 hours\n__SPX_CWD__:/var/log\n",
              "err-data": "",
            },
          }),
        );
        return;
      }
      if (method === "POST" && /\/qemu\/\d+\/(vncproxy|termproxy)$/.test(url)) {
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            data: {
              port: 5901,
              ticket: "PVEVNC:test-ticket-123",
              user: "dashboard@pve!webapp",
            },
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ message: `Unhandled mock route: ${method} ${url}` }));
    });

    await new Promise<void>((resolve) => mockProxmox.listen(0, "127.0.0.1", () => resolve()));
    const { port } = mockProxmox.address() as AddressInfo;

    try {
      clearInfraServerStoreForTests();

      const srv = provisionServerFromPaidOrder({
        orderId: "ORD-SHELL-101",
        ownerEmail: "owner@sparrowx.net",
        planId: "xeon-vps-2",
        planName: "Core VPS-2",
        category: "vps",
        hostname: "shell-sg.sparrowx.net",
        region: "sg-sin",
        os: "Ubuntu 24.04 LTS",
        monthlyPriceInr: 839,
      });
      srv.node = "sg-sin";
      srv.ipv4 = "51.79.190.185";
      srv.provisioningState = "ready";

      process.env.PROXMOX_API_URL = `http://127.0.0.1:${port}`;
      process.env.PROXMOX_TOKEN_ID = "dashboard@pve!webapp";
      process.env.PROXMOX_TOKEN_SECRET = "test-secret-token";
      process.env.PROXMOX_NODE = "spa";

      // 1. Strict ownership enforcement (IDOR guard)
      const forbiddenProbe = await createServerConsoleSession(srv.id, {
        email: "attacker@example.com",
        isAdmin: false,
      });
      expect(forbiddenProbe.ok).toBe(false);
      expect(forbiddenProbe.statusCode).toBe(403);
      expect(forbiddenProbe.code).toBe("SERVER_FORBIDDEN");

      const forbiddenExec = await runServerGuestCommand(srv.id, "uptime", {
        email: "attacker@example.com",
        isAdmin: false,
      });
      expect(forbiddenExec.ok).toBe(false);
      expect(forbiddenExec.statusCode).toBe(403);
      expect(forbiddenExec.code).toBe("SERVER_FORBIDDEN");

      // 2. Lightweight probeOnly health check
      const probeRes = await createServerConsoleSession(
        srv.id,
        { email: "owner@sparrowx.net", isAdmin: false },
        { probeOnly: true },
      );
      expect(probeRes.ok).toBe(true);
      expect(probeRes.mode).toBe("live");
      expect(probeRes.vmStatus).toBe("running");
      expect(probeRes.agentOnline).toBe(true);
      expect(probeRes.guestAgentOnline).toBe(true);
      expect(probeRes.canResetPasswordLive).toBe(true);
      expect(calls.some((c) => c.url.endsWith("/agent/exec"))).toBe(false);

      // 3. Live Guest Agent command execution with cwd tracking
      const execRes = await runServerGuestCommand(
        srv.id,
        "cd /var/log && uptime -p",
        { email: "owner@sparrowx.net", isAdmin: false },
        { cwd: "/root" },
      );
      expect(execRes.ok).toBe(true);
      expect(execRes.guestAgentOnline).toBe(true);
      expect(execRes.exitCode).toBe(0);
      expect(execRes.exitcode).toBe(0);
      expect(execRes.stdout).toBe("up 2 days, 4 hours");
      expect(execRes.cwd).toBe("/var/log");

      // 4. VNC ticket issuance on real node 'spa'
      const ticketRes = await createProxmoxConsoleTicket(srv.id, "vnc", {
        email: "owner@sparrowx.net",
        isAdmin: false,
      });
      expect(ticketRes.ok).toBe(true);
      expect(ticketRes.mode).toBe("ticket");
      expect(ticketRes.port).toBe(5901);
      expect(ticketRes.ticket).toBe("PVEVNC:test-ticket-123");
      expect(ticketRes.guestAgentOnline).toBe(true);

      // 5. Stopped VM surfaces actionable VM_STOPPED error (never fake output or broken ticket)
      vmStatus = "stopped";
      guestAgentAvailable = false;
      const stoppedExec = await runServerGuestCommand(srv.id, "uptime", {
        email: "owner@sparrowx.net",
        isAdmin: false,
      });
      expect(stoppedExec.ok).toBe(false);
      expect(stoppedExec.statusCode).toBe(409);
      expect(stoppedExec.code).toBe("VM_STOPPED");
      expect(stoppedExec.vmStatus).toBe("stopped");

      const stoppedTicket = await createProxmoxConsoleTicket(srv.id, "term", {
        email: "owner@sparrowx.net",
        isAdmin: false,
      });
      expect(stoppedTicket.ok).toBe(false);
      expect(stoppedTicket.statusCode).toBe(409);
      expect(stoppedTicket.code).toBe("VM_STOPPED");

      // Verify EVERY Proxmox call used real node 'spa', NEVER 'sg-sin'
      expect(calls.length).toBeGreaterThan(0);
      for (const c of calls) {
        expect(c.url).toContain(`/api2/json/nodes/spa/qemu/${srv.vmid}/`);
        expect(c.url).not.toContain("/nodes/sg-sin/");
      }
    } finally {
      await new Promise<void>((resolve) => mockProxmox.close(() => resolve()));
      for (const [k, v] of Object.entries(savedProxmoxEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("terminates unprovisioned, awaiting-IP, and missing-VMID servers cleanly without failing on Proxmox", async () => {
    const savedProxmoxEnv: Record<string, string | undefined> = {
      PROXMOX_API_URL: process.env.PROXMOX_API_URL,
      PVE_URL: process.env.PVE_URL,
      PROXMOX_TOKEN_ID: process.env.PROXMOX_TOKEN_ID,
      PVE_TOKEN_ID: process.env.PVE_TOKEN_ID,
      PROXMOX_TOKEN_SECRET: process.env.PROXMOX_TOKEN_SECRET,
      PVE_TOKEN_SECRET: process.env.PVE_TOKEN_SECRET,
      PROXMOX_NODE: process.env.PROXMOX_NODE,
      PVE_NODE: process.env.PVE_NODE,
    };
    for (const key of Object.keys(savedProxmoxEnv)) delete process.env[key];

    try {
      clearInfraServerStoreForTests();
      resetOvhIpPoolForTests();

      // 1. Awaiting-IP server with no VMID (Proxmox unconfigured)
      const awaitingSrv = provisionServerFromPaidOrder({
        orderId: "ORD-TERM-AWAIT-1",
        ownerEmail: "owner@sparrowx.net",
        planId: "xeon-vps-1",
        planName: "Core VPS-1",
        category: "vps",
        hostname: "awaiting-ip.sparrowx.net",
        region: "in-mum",
        os: "Ubuntu 24.04 LTS",
        monthlyPriceInr: 420,
      });
      awaitingSrv.proxmoxBacked = true;
      awaitingSrv.provisioningState = "awaiting_ip";
      awaitingSrv.vmid = 0;
      awaitingSrv.ipv4 = "Allocating IP...";

      const resAwait = await executeServerAction(
        { serverId: awaitingSrv.id, action: "terminate" },
        { email: "owner@sparrowx.net", isAdmin: false },
      );
      expect(resAwait.ok).toBe(true);
      expect(awaitingSrv.subscriptionStatus).toBe("terminated");
      expect(awaitingSrv.terminatedAt).toBeTruthy();

      // 2. Failed unprovisioned server that had an IP pool entry assigned
      await addOvhTunnelIp({
        publicIpv4: "51.79.190.210",
        tunnelPrivateIp: "10.10.10.210",
        region: "in-mum",
      });
      const failedSrv = provisionServerFromPaidOrder({
        orderId: "ORD-TERM-FAIL-2",
        ownerEmail: "owner@sparrowx.net",
        planId: "xeon-vps-1",
        planName: "Core VPS-1",
        category: "vps",
        hostname: "failed-deploy.sparrowx.net",
        region: "in-mum",
        os: "Ubuntu 24.04 LTS",
        monthlyPriceInr: 420,
      });
      failedSrv.proxmoxBacked = true;
      failedSrv.provisioningState = "failed";
      failedSrv.vmid = 0;
      await allocateOvhTunnelIp({
        region: "in-mum",
        serverId: failedSrv.id,
        vmid: 0,
        ownerEmail: "owner@sparrowx.net",
      });
      failedSrv.ipv4 = "51.79.190.210";

      const resFailed = await executeServerAction(
        { serverId: failedSrv.id, action: "terminate" },
        { email: "owner@sparrowx.net", isAdmin: false },
      );
      expect(resFailed.ok).toBe(true);
      expect(failedSrv.subscriptionStatus).toBe("terminated");

      const poolAfter = await listOvhTunnelIps();
      const releasedEntry = poolAfter.find((e) => e.publicIpv4 === "51.79.190.210");
      expect(releasedEntry?.status).toBe("free");
      expect(releasedEntry?.assignedServerId).toBeUndefined();

      // Terminated servers no longer appear in active managed list
      const fleet = await listManagedInfraServers();
      expect(fleet.servers.some((s) => s.id === awaitingSrv.id || s.id === failedSrv.id)).toBe(false);
    } finally {
      resetOvhIpPoolForTests();
      for (const [k, v] of Object.entries(savedProxmoxEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("terminates a live Proxmox VM on real node 'spa' (stop + DELETE purge), marks terminated, and releases its IP", async () => {
    const savedProxmoxEnv: Record<string, string | undefined> = {
      PROXMOX_API_URL: process.env.PROXMOX_API_URL,
      PVE_URL: process.env.PVE_URL,
      PROXMOX_TOKEN_ID: process.env.PROXMOX_TOKEN_ID,
      PVE_TOKEN_ID: process.env.PVE_TOKEN_ID,
      PROXMOX_TOKEN_SECRET: process.env.PROXMOX_TOKEN_SECRET,
      PVE_TOKEN_SECRET: process.env.PVE_TOKEN_SECRET,
      PROXMOX_NODE: process.env.PROXMOX_NODE,
      PVE_NODE: process.env.PVE_NODE,
    };
    for (const key of Object.keys(savedProxmoxEnv)) delete process.env[key];

    const calls: Array<{ method: string; url: string }> = [];
    const mockProxmox = http.createServer((req, res) => {
      const url = req.url || "";
      const method = req.method || "GET";
      calls.push({ method, url });
      res.setHeader("Content-Type", "application/json");

      if (method === "GET" && /\/nodes\/spa\/qemu\/\d+\/status\/current$/.test(url)) {
        res.statusCode = 200;
        res.end(JSON.stringify({ data: { status: "running" } }));
        return;
      }
      if (method === "POST" && /\/nodes\/spa\/qemu\/\d+\/status\/stop$/.test(url)) {
        res.statusCode = 200;
        res.end(JSON.stringify({ data: "UPID:spa:00001001:00000001:00000001:qmstop:201:root@pam:" }));
        return;
      }
      if (method === "DELETE" && /\/nodes\/spa\/qemu\/\d+\?purge=1&destroy-unreferenced-disks=1$/.test(url)) {
        res.statusCode = 200;
        res.end(JSON.stringify({ data: "UPID:spa:00001002:00000002:00000002:qmdestroy:201:root@pam:" }));
        return;
      }
      if (method === "GET" && /\/nodes\/spa\/tasks\/[^/]+\/status$/.test(url)) {
        res.statusCode = 200;
        res.end(JSON.stringify({ data: { status: "stopped", exitstatus: "OK" } }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ message: `Unhandled mock route: ${method} ${url}` }));
    });

    await new Promise<void>((resolve) => mockProxmox.listen(0, "127.0.0.1", () => resolve()));
    const { port } = mockProxmox.address() as AddressInfo;

    try {
      clearInfraServerStoreForTests();
      resetOvhIpPoolForTests();

      await addOvhTunnelIp({
        publicIpv4: "51.79.190.215",
        tunnelPrivateIp: "10.10.10.215",
        region: "sg-sin",
      });

      const srv = provisionServerFromPaidOrder({
        orderId: "ORD-TERM-LIVE-1",
        ownerEmail: "owner@sparrowx.net",
        planId: "xeon-vps-2",
        planName: "Core VPS-2",
        category: "vps",
        hostname: "live-term-01.sparrowx.net",
        region: "sg-sin",
        os: "Ubuntu 24.04 LTS",
        monthlyPriceInr: 839,
      });
      srv.node = "sg-sin"; // UI region label must resolve to real Proxmox node 'spa'
      srv.proxmoxBacked = true;
      srv.provisioningState = "ready";
      srv.vmid = 201;
      await allocateOvhTunnelIp({
        region: "sg-sin",
        serverId: srv.id,
        vmid: 201,
        ownerEmail: "owner@sparrowx.net",
      });
      srv.ipv4 = "51.79.190.215";

      process.env.PROXMOX_API_URL = `http://127.0.0.1:${port}`;
      process.env.PROXMOX_TOKEN_ID = "dashboard@pve!webapp";
      process.env.PROXMOX_TOKEN_SECRET = "test-secret-token";
      process.env.PROXMOX_NODE = "spa";

      const termRes = await executeServerAction(
        { serverId: srv.id, action: "terminate" },
        { email: "owner@sparrowx.net", isAdmin: false },
      );
      expect(termRes.ok).toBe(true);
      expect(termRes.proxmoxTask).toContain("qmdestroy");
      expect(srv.subscriptionStatus).toBe("terminated");
      expect(srv.status).toBe("stopped");

      // Verify stop and DELETE purge calls targeted real node 'spa', never 'sg-sin'
      expect(calls.some((c) => c.method === "POST" && c.url === "/api2/json/nodes/spa/qemu/201/status/stop")).toBe(true);
      expect(
        calls.some(
          (c) =>
            c.method === "DELETE" &&
            c.url === "/api2/json/nodes/spa/qemu/201?purge=1&destroy-unreferenced-disks=1",
        ),
      ).toBe(true);
      expect(calls.some((c) => c.url.includes("/nodes/sg-sin/"))).toBe(false);

      // Verify IP pool entry was released
      const poolAfter = await listOvhTunnelIps();
      const releasedEntry = poolAfter.find((e) => e.publicIpv4 === "51.79.190.215");
      expect(releasedEntry?.status).toBe("free");
      expect(releasedEntry?.assignedServerId).toBeUndefined();
    } finally {
      resetOvhIpPoolForTests();
      await new Promise<void>((resolve) => mockProxmox.close(() => resolve()));
      for (const [k, v] of Object.entries(savedProxmoxEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("terminates cleanly when a VM was already deleted on Proxmox (404 or 500 does not exist)", async () => {
    const savedProxmoxEnv: Record<string, string | undefined> = {
      PROXMOX_API_URL: process.env.PROXMOX_API_URL,
      PVE_URL: process.env.PVE_URL,
      PROXMOX_TOKEN_ID: process.env.PROXMOX_TOKEN_ID,
      PVE_TOKEN_ID: process.env.PVE_TOKEN_ID,
      PROXMOX_TOKEN_SECRET: process.env.PROXMOX_TOKEN_SECRET,
      PVE_TOKEN_SECRET: process.env.PVE_TOKEN_SECRET,
      PROXMOX_NODE: process.env.PROXMOX_NODE,
      PVE_NODE: process.env.PVE_NODE,
    };
    for (const key of Object.keys(savedProxmoxEnv)) delete process.env[key];

    let mode: "500-missing" | "404-missing" = "500-missing";
    const mockProxmox = http.createServer((req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (mode === "500-missing") {
        res.statusCode = 500;
        res.end(
          JSON.stringify({
            message: "Configuration file 'nodes/spa/qemu-server/205.conf' does not exist\n",
          }),
        );
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ message: "VM 206 not found" }));
    });

    await new Promise<void>((resolve) => mockProxmox.listen(0, "127.0.0.1", () => resolve()));
    const { port } = mockProxmox.address() as AddressInfo;

    try {
      clearInfraServerStoreForTests();
      resetOvhIpPoolForTests();

      await addOvhTunnelIp({
        publicIpv4: "51.79.190.220",
        tunnelPrivateIp: "10.10.10.220",
        region: "sg-sin",
      });
      await addOvhTunnelIp({
        publicIpv4: "51.79.190.221",
        tunnelPrivateIp: "10.10.10.221",
        region: "sg-sin",
      });

      const srv500 = provisionServerFromPaidOrder({
        orderId: "ORD-TERM-GONE-500",
        ownerEmail: "owner@sparrowx.net",
        planId: "xeon-vps-1",
        planName: "Core VPS-1",
        category: "vps",
        hostname: "gone-500.sparrowx.net",
        region: "sg-sin",
        os: "Ubuntu 24.04 LTS",
        monthlyPriceInr: 420,
      });
      srv500.node = "sg-sin";
      srv500.proxmoxBacked = true;
      srv500.provisioningState = "ready";
      srv500.vmid = 205;
      await allocateOvhTunnelIp({
        region: "sg-sin",
        serverId: srv500.id,
        vmid: 205,
        ownerEmail: "owner@sparrowx.net",
      });
      srv500.ipv4 = "51.79.190.220";

      const srv404 = provisionServerFromPaidOrder({
        orderId: "ORD-TERM-GONE-404",
        ownerEmail: "owner@sparrowx.net",
        planId: "xeon-vps-1",
        planName: "Core VPS-1",
        category: "vps",
        hostname: "gone-404.sparrowx.net",
        region: "sg-sin",
        os: "Ubuntu 24.04 LTS",
        monthlyPriceInr: 420,
      });
      srv404.node = "sg-sin";
      srv404.proxmoxBacked = true;
      srv404.provisioningState = "ready";
      srv404.vmid = 206;
      await allocateOvhTunnelIp({
        region: "sg-sin",
        serverId: srv404.id,
        vmid: 206,
        ownerEmail: "owner@sparrowx.net",
      });
      srv404.ipv4 = "51.79.190.221";

      process.env.PROXMOX_API_URL = `http://127.0.0.1:${port}`;
      process.env.PROXMOX_TOKEN_ID = "dashboard@pve!webapp";
      process.env.PROXMOX_TOKEN_SECRET = "test-secret-token";
      process.env.PROXMOX_NODE = "spa";

      // Case A: Proxmox HTTP 500 "does not exist"
      mode = "500-missing";
      const res500 = await executeServerAction(
        { serverId: srv500.id, action: "terminate" },
        { email: "owner@sparrowx.net", isAdmin: false },
      );
      expect(res500.ok).toBe(true);
      expect(srv500.subscriptionStatus).toBe("terminated");

      // Case B: Proxmox HTTP 404
      mode = "404-missing";
      const res404 = await executeServerAction(
        { serverId: srv404.id, action: "terminate" },
        { email: "owner@sparrowx.net", isAdmin: false },
      );
      expect(res404.ok).toBe(true);
      expect(srv404.subscriptionStatus).toBe("terminated");

      const poolAfter = await listOvhTunnelIps();
      expect(poolAfter.find((e) => e.publicIpv4 === "51.79.190.220")?.status).toBe("free");
      expect(poolAfter.find((e) => e.publicIpv4 === "51.79.190.221")?.status).toBe("free");
    } finally {
      resetOvhIpPoolForTests();
      await new Promise<void>((resolve) => mockProxmox.close(() => resolve()));
      for (const [k, v] of Object.entries(savedProxmoxEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
