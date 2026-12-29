import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "spx-paymenter-test-"));

describe("Paymenter-Modeled Native Billing, Lifecycle, Tickets & Member Governance Engine", () => {
  beforeEach(() => {
    process.env.SPARROWX_DATA_DIR = tempDir;
    vi.resetModules();
  });

  afterEach(async () => {
    vi.doUnmock("@/services/infra/server/proxmox.server");
    vi.doUnmock("@/services/game/server/ptero.server");
    const pay = await import("@/services/billing/server/paymenter-engine.server");
    const wallet = await import("@/services/billing/server/sparrowx-wallet.server");
    const ent = await import("@/services/billing/server/entitlements.server");
    pay.resetPaymenterStoreForTests();
    wallet.resetDiskWalletForTests();
    ent.clearEntitlementGrantsForTests();
  });

  it("activates service on coin payment, updates entitlements, and revokes on admin suspension", async () => {
    const eng = await import("@/services/billing/server/paymenter-engine.server");
    const wallet = await import("@/services/billing/server/sparrowx-wallet.server");
    const ent = await import("@/services/billing/server/entitlements.server");

    const email = "buyer@sparrowx.net";
    await wallet.creditUnifiedWalletCoins({
      email,
      coins: 2000,
      description: "Test topup",
      reference: "ref-test-1",
    });

    const svc = await eng.adminGrantOrCreateService({
      email,
      serviceKey: "infra",
      productName: "Xeon Gold-2 VPS",
      planId: "xeon-vps-2",
      billingCycle: "monthly",
      priceInr: 839,
      status: "pending",
    });

    const inv = await eng.createInvoice({
      email,
      serviceId: svc.id,
      items: [{ description: "Xeon Gold-2 VPS (monthly)", unitPriceInr: 839, serviceId: svc.id }],
    });

    const paid = await eng.payInvoiceWithCoins(inv.id, email);
    expect(paid.ok).toBe(true);
    if (paid.ok) {
      expect(paid.invoice.status).toBe("paid");
      expect(paid.service?.status).toBe("active");
      expect(paid.balance).toBe(1161);
    }

    const activeEnt = await ent.resolveEntitlementsForEmail(email);
    expect(activeEnt.infra?.active).toBe(true);

    // Admin suspends service -> entitlement flips to inactive immediately
    await eng.updateServiceStatus(svc.id, "suspended");
    const suspendedEnt = await ent.resolveEntitlementsForEmail(email);
    expect(suspendedEnt.infra?.active).toBe(false);
  });

  it("runs recurring billing automation: creates renewals, auto-pays via coins, and suspends overdue services", async () => {
    const eng = await import("@/services/billing/server/paymenter-engine.server");
    const wallet = await import("@/services/billing/server/sparrowx-wallet.server");

    // 1. Auto-renew customer with enough balance
    await wallet.creditUnifiedWalletCoins({
      email: "auto@sparrowx.net",
      coins: 1500,
      description: "Seed balance",
      reference: "ref-auto-1",
    });
    const autoSvc = await eng.adminGrantOrCreateService({
      email: "auto@sparrowx.net",
      serviceKey: "db",
      productName: "Cloud DB Pro",
      priceInr: 499,
      durationDays: 2, // Due within 7 days
      autoRenew: true,
    });
    expect(autoSvc.status).toBe("active");

    // 2. Unpaid customer with overdue invoice (> 3 days past due)
    const overdueSvc = await eng.adminGrantOrCreateService({
      email: "late@sparrowx.net",
      serviceKey: "deploy",
      productName: "Deploy PaaS Pro",
      priceInr: 499,
      durationDays: 1,
      autoRenew: false,
    });
    await eng.createInvoice({
      email: "late@sparrowx.net",
      serviceId: overdueSvc.id,
      dueDate: new Date(Date.now() - 5 * 86_400_000).toISOString(),
      items: [{ description: "Deploy PaaS Pro renewal", unitPriceInr: 499, serviceId: overdueSvc.id }],
    });

    const report = await eng.runBillingAutomationCycle();
    expect(report.renewalInvoicesCreated).toBeGreaterThanOrEqual(1);
    expect(report.autoPaidInvoices).toBe(1);
    expect(report.overdueInvoicesMarked).toBe(1);
    expect(report.servicesSuspended).toBe(1);

    const lateSvcAfter = await eng.getServiceById(overdueSvc.id);
    expect(lateSvcAfter?.status).toBe("suspended");
  });

  it("handles support ticket lifecycle, member suspension governance, and gateway toggles", async () => {
    const eng = await import("@/services/billing/server/paymenter-engine.server");

    // Member governance
    await eng.recordMemberLogin("member@sparrowx.net", "Member One");
    await eng.setMemberStatus("member@sparrowx.net", "suspended", "Chargeback under review");
    const blocked = await eng.isMemberBlocked("member@sparrowx.net");
    expect(blocked.blocked).toBe(true);
    expect(blocked.status).toBe("suspended");
    expect(blocked.message).toContain("Chargeback under review");

    // Support tickets
    const ticket = await eng.createTicket({
      userEmail: "member@sparrowx.net",
      userName: "Member One",
      subject: "Need invoice PDF help",
      department: "billing",
      priority: "high",
      message: "Please verify my latest UPI transaction.",
    });
    expect(ticket.status).toBe("open");

    const answered = await eng.replyToTicket({
      ticketId: ticket.id,
      senderEmail: "admin@sparrowx.net",
      senderName: "Staff",
      senderRole: "admin",
      body: "Verified and settled!",
    });
    expect(answered.status).toBe("answered");
    expect(answered.messages).toHaveLength(2);

    const closed = await eng.updateTicketStatus(ticket.id, "closed", "member@sparrowx.net", false);
    expect(closed.status).toBe("closed");

    // Payment gateway toggles (Razorpay & Sparrow Credits only — legacy gateways removed)
    const updatedGws = await eng.setPaymentGatewayEnabled("razorpay", false, "admin@sparrowx.net");
    expect(updatedGws.map((g) => g.id)).toEqual(["razorpay", "sparrowx_coins"]);
    expect(updatedGws.find((g) => g.id === "razorpay")?.enabled).toBe(false);
    await expect(
      eng.setPaymentGatewayEnabled("binance_usdt_bep20", false, "admin@sparrowx.net"),
    ).rejects.toThrow(/Unknown payment gateway/i);
  });

  it("settles a linked unpaid invoice via UPI/Binance order without double-crediting wallet coins", async () => {
    const eng = await import("@/services/billing/server/paymenter-engine.server");
    const pay = await import("@/services/billing/server/sparrowx-pay.server");
    const wallet = await import("@/services/billing/server/sparrowx-wallet.server");

    const email = "upi-inv@sparrowx.net";
    const pendingSvc = await eng.adminGrantOrCreateService({
      email,
      serviceKey: "infra",
      productName: "Xeon Gold-1 VPS",
      planId: "xeon-vps-1",
      billingCycle: "monthly",
      priceInr: 420,
      status: "pending",
    });
    const inv = await eng.createInvoice({
      email,
      serviceId: pendingSvc.id,
      items: [{ description: "Xeon Gold-1 VPS (monthly)", unitPriceInr: 420, serviceId: pendingSvc.id }],
    });

    process.env.SPARROWX_UPI_BRIDGE_SECRET = "test-upi-bridge-secret";
    const order = pay.createSparrowxPayOrder({
      method: "upi",
      service: "wallet",
      planId: `invoice-${inv.invoiceNumber}`,
      planName: `Invoice ${inv.invoiceNumber}`,
      amountInr: inv.totalInr,
      customerEmail: email,
      metadata: { invoiceId: inv.id },
    });

    const ingest = await pay.ingestVerifiedUpiCredit({
      utr: "987654321012",
      amountInr: Number(order.exactAmount),
      orderId: order.orderId,
    });
    expect(ingest.matched).toBe(true);
    expect(ingest.order?.status).toBe("PAID");

    const settledInv = await eng.getInvoiceById(inv.id);
    const activeSvc = await eng.getServiceById(pendingSvc.id);
    const w = await wallet.getUnifiedWalletForEmail(email, 5);
    expect(settledInv?.status).toBe("paid");
    expect(activeSvc?.status).toBe("active");
    expect(w.coins).toBe(0);
    pay.clearPayLedgerForTests();
  });

  it("syncs game server deployments, renewals, and status updates bidirectionally with Paymenter", async () => {
    const eng = await import("@/services/billing/server/paymenter-engine.server");
    const email = "gamer@sparrowx.net";
    const expiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString();

    const first = await eng.syncGameServerDeploymentToPaymenter({
      email,
      userName: "Pro Gamer",
      serverName: "MC Survival SMP",
      pteroServerId: 42,
      pteroIdentifier: "ab12cd34",
      serviceType: "minecraft",
      planId: "mc-4gb",
      planName: "Paper 4GB",
      priceCoins: 399,
      expiresAt,
      subscriptionId: "sub-game-42",
    });
    expect(first.service.serviceKey).toBe("game");
    expect(first.service.provisionRef).toBe("ptero:42");
    expect(first.service.status).toBe("active");
    expect(first.invoice.status).toBe("paid");
    expect(first.invoice.totalInr).toBe(399);

    // Idempotent second call reuses existing service & paid deploy invoice
    const repeat = await eng.syncGameServerDeploymentToPaymenter({
      email,
      userName: "Pro Gamer",
      serverName: "MC Survival SMP",
      pteroServerId: 42,
      pteroIdentifier: "ab12cd34",
      serviceType: "minecraft",
      planId: "mc-4gb",
      planName: "Paper 4GB",
      priceCoins: 399,
      expiresAt,
      subscriptionId: "sub-game-42",
    });
    expect(repeat.service.id).toBe(first.service.id);
    expect(repeat.invoice.id).toBe(first.invoice.id);

    // Renewal extends expiry and generates a paid renewal invoice
    const nextExpiry = new Date(Date.now() + 60 * 86_400_000).toISOString();
    const renewed = await eng.syncGameSubscriptionRenewalToPaymenter({
      email,
      pteroServerId: 42,
      subscriptionId: "sub-game-42",
      planName: "Paper 4GB",
      serviceType: "minecraft",
      priceCoins: 399,
      days: 30,
      nextExpiry,
    });
    expect(renewed.service.expiresAt).toBe(nextExpiry);
    expect(renewed.invoice.id).not.toBe(first.invoice.id);
    expect(renewed.invoice.status).toBe("paid");

    // Status sync updates linked Paymenter service state
    const suspended = await eng.syncGameSubscriptionStatusToPaymenter({
      email,
      pteroServerId: 42,
      subscriptionId: "sub-game-42",
      status: "suspended",
    });
    expect(suspended?.status).toBe("suspended");

    const restored = await eng.syncGameSubscriptionStatusToPaymenter({
      email,
      pteroServerId: 42,
      subscriptionId: "sub-game-42",
      status: "active",
      expiresAt: nextExpiry,
    });
    expect(restored?.status).toBe("active");

    const dash = await eng.getClientBillingDashboard(email);
    expect(dash.kpis.activeServices).toBe(1);
    expect(dash.kpis.dueSoonCount).toBe(0);
    expect(dash.kpis.nextRenewalAt).toBe(nextExpiry);
    expect(dash.degraded).toBe(false);
    expect(dash.services).toHaveLength(1);
    expect(dash.services[0]?.provisionRef).toBe("ptero:42");
    expect(dash.invoices).toHaveLength(2);
  });

  it("aggregates unified client services with Paymenter invoice status, renewal countdown, and degraded-safe billing summary", async () => {
    const eng = await import("@/services/billing/server/paymenter-engine.server");
    const { getUnifiedClientOverview } = await import("@/services/platform/server/unified-client-services.server");
    const email = "unify@sparrowx.net";

    const dueSoonIso = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const svc = await eng.adminGrantOrCreateService({
      email,
      serviceKey: "shield",
      productName: "NetSec Edge Pro",
      planId: "netsec-pro",
      billingCycle: "monthly",
      priceInr: 799,
      durationDays: 3,
      status: "active",
    });
    const inv = await eng.createInvoice({
      email,
      serviceId: svc.id,
      dueDate: dueSoonIso,
      items: [{ description: "NetSec Edge Pro renewal", unitPriceInr: 799, serviceId: svc.id }],
    });

    const overview = await getUnifiedClientOverview({
      sub: "USR-UNIFY",
      uid: "11223",
      email,
      fullName: "Unified Client",
      role: "client",
      tenantId: "TNT-UNIFY",
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    expect(overview.ok).toBe(true);
    expect(overview.billing?.connected).toBe(true);
    expect(overview.billing?.unpaidInvoicesCount).toBe(1);
    expect(overview.billing?.unpaidInvoicesTotalInr).toBe(799);
    expect(overview.billing?.dueSoonCount).toBeGreaterThanOrEqual(1);

    const linkedItem = overview.services.find((s) => s.paymenterServiceId === svc.id);
    expect(linkedItem).toBeDefined();
    expect(linkedItem?.kind).toBe("shield");
    expect(linkedItem?.invoiceNumber).toBe(inv.invoiceNumber);
    expect(linkedItem?.invoiceStatus).toBe("unpaid");
    expect(linkedItem?.dueSoon).toBe(true);
    expect(linkedItem?.healthState).toBe("warning");
  });

  it("prevents double-charging on concurrent payInvoiceWithCoins calls and never allows negative balances", async () => {
    const eng = await import("@/services/billing/server/paymenter-engine.server");
    const wallet = await import("@/services/billing/server/sparrowx-wallet.server");

    const email = "atomic@sparrowx.net";
    await wallet.creditUnifiedWalletCoins({
      email,
      coins: 500,
      description: "Initial credits",
      reference: "ref-atomic-1",
    });

    const svc = await eng.adminGrantOrCreateService({
      email,
      serviceKey: "game",
      productName: "MC Survival 4GB",
      planId: "mc-4gb",
      billingCycle: "monthly",
      priceInr: 400,
      status: "pending",
    });

    const inv = await eng.createInvoice({
      email,
      serviceId: svc.id,
      items: [{ description: "MC Survival 4GB", unitPriceInr: 400, serviceId: svc.id }],
    });

    // Fire two concurrent payments for the same invoice -> must debit only once!
    const [r1, r2] = await Promise.all([
      eng.payInvoiceWithCoins(inv.id, email),
      eng.payInvoiceWithCoins(inv.id, email),
    ]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);

    const wAfter = await wallet.getUnifiedWalletForEmail(email, 10);
    expect(wAfter.coins).toBe(100);

    // Attempting to pay another 400 INR invoice with only 100 balance must fail cleanly with 402
    const inv2 = await eng.createInvoice({
      email,
      serviceId: svc.id,
      items: [{ description: "MC Survival 4GB renewal", unitPriceInr: 400, serviceId: svc.id }],
    });
    const insufficient = await eng.payInvoiceWithCoins(inv2.id, email);
    expect(insufficient.ok).toBe(false);
    if (!insufficient.ok) {
      expect(insufficient.status).toBe(402);
      expect(insufficient.shortfall).toBe(300);
    }
    expect((await wallet.getUnifiedWalletForEmail(email, 10)).coins).toBe(100);
  });

  it("enforces strict ownership on services, auto-renew, cancellations, renewal invoices, and tickets + exposes summary KPIs", async () => {
    const eng = await import("@/services/billing/server/paymenter-engine.server");
    const owner = "owner@sparrowx.net";
    const attacker = "attacker@sparrowx.net";

    const svc = await eng.adminGrantOrCreateService({
      email: owner,
      serviceKey: "game",
      productName: "FiveM Starter",
      planId: "fivem-starter",
      billingCycle: "monthly",
      priceInr: 599,
      status: "active",
      autoRenew: true,
    });

    // Attacker IDOR blocked on auto-renew, renewal invoice, cancellation, and ticket linking
    await expect(eng.toggleServiceAutoRenew(svc.id, attacker, false)).rejects.toThrow(/Forbidden/i);
    await expect(eng.createRenewalInvoiceForService(svc.id, attacker)).rejects.toThrow(/Forbidden/i);
    await expect(eng.requestServiceCancellation(svc.id, attacker, "Hijack")).rejects.toThrow(/Forbidden/i);
    await expect(
      eng.createTicket({
        userEmail: attacker,
        subject: "Trying to link victim service",
        serviceId: svc.id,
        message: "Should be blocked by ownership check",
      }),
    ).rejects.toThrow(/Forbidden/i);

    // Owner toggles auto-renew and creates renewal invoice (deduplicated)
    const toggled = await eng.toggleServiceAutoRenew(svc.id, owner, false);
    expect(toggled.autoRenew).toBe(false);

    const [ren1, ren2] = await Promise.all([
      eng.createRenewalInvoiceForService(svc.id, owner),
      eng.createRenewalInvoiceForService(svc.id, owner),
    ]);
    expect(ren1.id).toBe(ren2.id);

    // Owner opens a ticket linked to their own service
    await eng.createTicket({
      userEmail: owner,
      subject: "Need modpack setup",
      serviceId: svc.id,
      message: "Can you help with txAdmin?",
    });

    // Dashboard KPIs expose both canonical and alias summary fields
    const dash = await eng.getClientBillingDashboard(owner);
    expect(dash.kpis.activeServices).toBe(1);
    expect(dash.kpis.unpaidInvoices).toBe(1);
    expect(dash.kpis.unpaidInvoicesCount).toBe(1);
    expect(dash.kpis.openTickets).toBe(1);
    expect(dash.kpis.openTicketsCount).toBe(1);
    expect(dash.kpis.nextDueDate).toBe(svc.nextDueDate);

    // Owner cancels service -> autoRenew forced off, cannot re-enable autoRenew or renew
    const cancelled = await eng.requestServiceCancellation(svc.id, owner, "Switching plans");
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.autoRenew).toBe(false);
    await expect(eng.toggleServiceAutoRenew(svc.id, owner, true)).rejects.toThrow(/cancelled/i);
    await expect(eng.createRenewalInvoiceForService(svc.id, owner)).rejects.toThrow(/cancelled/i);
  });

  it("wires admin activate, suspend, unsuspend, and terminate to real Proxmox infra backend hooks with backendSynced/backendNote", async () => {
    const executeServerAction = vi.fn(async (input: { serverId: string; action: string }) => ({
      ok: true,
      message: `Executed '${input.action}' on ${input.serverId} (node spa).`,
    }));
    const getManagedInfraServerById = vi.fn(async (id: string) =>
      id === "pve-spa-105" ? { id: "pve-spa-105", vmid: 105, node: "spa" } : null,
    );
    const listManagedInfraServers = vi.fn(async () => ({ servers: [] }));

    vi.doMock("@/services/infra/server/proxmox.server", () => ({
      executeServerAction,
      getManagedInfraServerById,
      listManagedInfraServers,
    }));

    const eng = await import("@/services/billing/server/paymenter-engine.server");
    const ent = await import("@/services/billing/server/entitlements.server");
    const email = "infra-ops@sparrowx.net";

    const svc = await eng.adminGrantOrCreateService({
      email,
      serviceKey: "infra",
      productName: "Xeon Gold-4 VPS",
      planId: "xeon-vps-4",
      status: "pending",
      provisionRef: "pve-spa-105",
      metadata: { vmid: 105 },
    });

    // Activate (start)
    const activated = await eng.updateServiceStatusWithSync(svc.id, "active", {
      actorEmail: "admin@sparrowx.net",
    });
    expect(activated.service.status).toBe("active");
    expect(activated.backendSynced).toBe(true);
    expect(activated.backendNote).toContain("start");
    expect(executeServerAction).toHaveBeenLastCalledWith(
      { serverId: "pve-spa-105", action: "start" },
      { email: "admin@sparrowx.net", isAdmin: true },
    );
    expect((await ent.resolveEntitlementsForEmail(email)).infra?.active).toBe(true);

    // Suspend (stop)
    const suspended = await eng.updateServiceStatusWithSync(svc.id, "suspended", {
      actorEmail: "admin@sparrowx.net",
    });
    expect(suspended.service.status).toBe("suspended");
    expect(suspended.backendSynced).toBe(true);
    expect(executeServerAction).toHaveBeenLastCalledWith(
      { serverId: "pve-spa-105", action: "stop" },
      { email: "admin@sparrowx.net", isAdmin: true },
    );
    expect((await ent.resolveEntitlementsForEmail(email)).infra?.active).toBe(false);

    // Unsuspend (start)
    const unsuspended = await eng.updateServiceStatusWithSync(svc.id, "active", {
      actorEmail: "admin@sparrowx.net",
    });
    expect(unsuspended.service.status).toBe("active");
    expect(unsuspended.backendSynced).toBe(true);
    expect(executeServerAction).toHaveBeenLastCalledWith(
      { serverId: "pve-spa-105", action: "start" },
      { email: "admin@sparrowx.net", isAdmin: true },
    );
    expect((await ent.resolveEntitlementsForEmail(email)).infra?.active).toBe(true);

    // Terminate (terminate)
    const terminated = await eng.updateServiceStatusWithSync(svc.id, "terminated", {
      actorEmail: "admin@sparrowx.net",
    });
    expect(terminated.service.status).toBe("terminated");
    expect(terminated.service.autoRenew).toBe(false);
    expect(terminated.backendSynced).toBe(true);
    expect(executeServerAction).toHaveBeenLastCalledWith(
      { serverId: "pve-spa-105", action: "terminate" },
      { email: "admin@sparrowx.net", isAdmin: true },
    );
    expect((await ent.resolveEntitlementsForEmail(email)).infra?.active).toBe(false);

    // Gracefully handles unprovisioned infra service with no linked VM
    const unprovisioned = await eng.adminGrantOrCreateService({
      email: "unprov@sparrowx.net",
      serviceKey: "infra",
      productName: "Pending VPS",
      planId: "xeon-vps-1",
      status: "pending",
    });
    const unprovRes = await eng.updateServiceStatusWithSync(unprovisioned.id, "active", {
      actorEmail: "admin@sparrowx.net",
    });
    expect(unprovRes.service.status).toBe("active");
    expect(unprovRes.backendSynced).toBe(false);
    expect(unprovRes.backendNote).toMatch(/awaiting Proxmox VM provisioning/i);
  });

  it("wires admin activate, suspend, unsuspend, and terminate to real Pterodactyl game backend hooks", async () => {
    const suspendServer = vi.fn(async () => undefined);
    const unsuspendServer = vi.fn(async () => undefined);
    const deleteServer = vi.fn(async () => undefined);

    vi.doMock("@/services/game/server/ptero.server", () => ({
      suspendServer,
      unsuspendServer,
      deleteServer,
    }));

    const eng = await import("@/services/billing/server/paymenter-engine.server");
    const ent = await import("@/services/billing/server/entitlements.server");
    const email = "gamer-admin@sparrowx.net";

    const svc = await eng.adminGrantOrCreateService({
      email,
      serviceKey: "game",
      productName: "Paper 8GB SMP",
      planId: "mc-8gb",
      status: "pending",
      provisionRef: "ptero:77",
      metadata: { pteroServerId: 77 },
    });

    // Activate -> unsuspendServer(77)
    const activated = await eng.updateServiceStatusWithSync(svc.id, "active", {
      actorEmail: "admin@sparrowx.net",
    });
    expect(activated.service.status).toBe("active");
    expect(activated.backendSynced).toBe(true);
    expect(activated.backendNote).toContain("#77");
    expect(unsuspendServer).toHaveBeenCalledWith(77);
    expect((await ent.resolveEntitlementsForEmail(email)).game?.active).toBe(true);

    // Suspend -> suspendServer(77)
    const suspended = await eng.updateServiceStatusWithSync(svc.id, "suspended", {
      actorEmail: "admin@sparrowx.net",
    });
    expect(suspended.service.status).toBe("suspended");
    expect(suspended.backendSynced).toBe(true);
    expect(suspendServer).toHaveBeenCalledWith(77);
    expect((await ent.resolveEntitlementsForEmail(email)).game?.active).toBe(false);

    // Unsuspend -> unsuspendServer(77)
    const unsuspended = await eng.updateServiceStatusWithSync(svc.id, "active", {
      actorEmail: "admin@sparrowx.net",
    });
    expect(unsuspended.service.status).toBe("active");
    expect(unsuspended.backendSynced).toBe(true);
    expect(unsuspendServer).toHaveBeenCalledTimes(2);

    // Terminate -> deleteServer(77)
    const terminated = await eng.updateServiceStatusWithSync(svc.id, "terminated", {
      actorEmail: "admin@sparrowx.net",
    });
    expect(terminated.service.status).toBe("terminated");
    expect(terminated.backendSynced).toBe(true);
    expect(deleteServer).toHaveBeenCalledWith(77);
    expect((await ent.resolveEntitlementsForEmail(email)).game?.active).toBe(false);

    // Gracefully handles already-deleted 404 server on Pterodactyl
    deleteServer.mockRejectedValueOnce(Object.assign(new Error("Not Found"), { status: 404 }));
    const missingRes = await eng.updateServiceStatusWithSync(svc.id, "terminated", {
      actorEmail: "admin@sparrowx.net",
    });
    expect(missingRes.backendSynced).toBe(true);
    expect(missingRes.backendNote).toMatch(/already deleted or not found/i);
  });

  it("activates linked pending service and syncs backend entitlements when admin marks an invoice paid", async () => {
    const eng = await import("@/services/billing/server/paymenter-engine.server");
    const ent = await import("@/services/billing/server/entitlements.server");
    const email = "pending-order@sparrowx.net";

    const pendingSvc = await eng.adminGrantOrCreateService({
      email,
      serviceKey: "api",
      productName: "API Gateway Pro",
      planId: "gw-pro",
      billingCycle: "monthly",
      priceInr: 999,
      status: "pending",
    });
    expect(pendingSvc.serviceKey).toBe("gateway");
    expect((await ent.resolveEntitlementsForEmail(email)).gateway?.active).toBeFalsy();

    const inv = await eng.createInvoice({
      email,
      serviceId: pendingSvc.id,
      items: [{ description: "API Gateway Pro (monthly)", unitPriceInr: 999, serviceId: pendingSvc.id }],
    });

    const settled = await eng.adminUpdateInvoiceStatus(inv.id, "mark_paid", "admin@sparrowx.net");
    expect(settled.invoice.status).toBe("paid");
    expect(settled.service?.id).toBe(pendingSvc.id);
    expect(settled.service?.status).toBe("active");
    expect(settled.service?.expiresAt).toBeDefined();
    expect(settled.backendSynced).toBe(true);
    expect(settled.backendNote).toContain("gateway");

    const entAfter = await ent.resolveEntitlementsForEmail(email);
    expect(entAfter.gateway?.active).toBe(true);
  });
});

describe("Paymenter UI Components & Upgraded Login Page", () => {
  beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders ClientBillingHub KPIs, services, and invoices from /api/billing/dashboard", async () => {
    const { ClientBillingHub } = await import("@/services/billing/components/ClientBillingHub");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          email: "client@sparrowx.net",
          userUid: "12345",
          memberStatus: "active",
          kpis: {
            activeServices: 2,
            suspendedServices: 0,
            unpaidInvoicesCount: 1,
            unpaidInvoicesTotalInr: 839,
            openTicketsCount: 1,
            coinsBalance: 1200,
          },
          services: [
            {
              id: "SVC-1",
              userEmail: "client@sparrowx.net",
              userUid: "12345",
              serviceKey: "infra",
              productName: "Xeon Gold-2 VPS",
              planId: "xeon-vps-2",
              billingCycle: "monthly",
              priceInr: 839,
              currency: "INR",
              status: "active",
              autoRenew: true,
              nextDueDate: new Date().toISOString(),
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
          invoices: [],
          tickets: [],
          gateways: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(<ClientBillingHub initialTab="services" customerEmail="client@sparrowx.net" />);
    await waitFor(() => {
      expect(screen.getByText("Xeon Gold-2 VPS")).toBeDefined();
    });
    expect(screen.getByText("1,200")).toBeDefined();
  });

  it("uses h2 (not h1) in ClientBillingHub dialogs, shows degraded banner, renewal countdown, and INR/Coin preview", async () => {
    const { ClientBillingHub } = await import("@/services/billing/components/ClientBillingHub");
    const dueInThreeDays = new Date(Date.now() + 3 * 86_400_000).toISOString();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          email: "client@sparrowx.net",
          userUid: "12345",
          memberStatus: "active",
          degraded: true,
          degradedReason: "Wallet sync temporarily degraded; showing cached balance.",
          kpis: {
            activeServices: 1,
            suspendedServices: 0,
            unpaidInvoicesCount: 1,
            unpaidInvoicesTotalInr: 839,
            openTicketsCount: 0,
            coinsBalance: 400,
            dueSoonCount: 1,
            nextRenewalAt: dueInThreeDays,
          },
          services: [
            {
              id: "SVC-DUE",
              userEmail: "client@sparrowx.net",
              userUid: "12345",
              serviceKey: "infra",
              productName: "Core VDS-1",
              planId: "xeon-vds-1",
              billingCycle: "monthly",
              priceInr: 839,
              currency: "INR",
              status: "active",
              autoRenew: true,
              nextDueDate: dueInThreeDays,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
          invoices: [
            {
              id: "INV-DUE",
              invoiceNumber: "SPX-INV-2026-9901",
              userEmail: "client@sparrowx.net",
              userUid: "12345",
              serviceId: "SVC-DUE",
              status: "unpaid",
              currency: "INR",
              subtotalInr: 839,
              discountInr: 0,
              taxInr: 0,
              totalInr: 839,
              dueDate: dueInThreeDays,
              items: [
                {
                  id: "ITM-1",
                  invoiceId: "INV-DUE",
                  description: "Core VDS-1 renewal",
                  quantity: 1,
                  unitPriceInr: 839,
                  totalInr: 839,
                  serviceId: "SVC-DUE",
                },
              ],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
          tickets: [],
          gateways: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const { container } = render(
      <ClientBillingHub initialTab="services" customerEmail="client@sparrowx.net" />,
    );
    await waitFor(() => {
      expect(screen.getByText("Core VDS-1")).toBeDefined();
    });
    expect(screen.getByText(/Wallet sync temporarily degraded/i)).toBeDefined();
    expect(screen.getByText(/Due in [23]d/i)).toBeDefined();
    expect(screen.getByText(/SPX-INV-2026-9901: unpaid/i)).toBeDefined();

    // Verify no <h1> exists inside <dialog> elements
    const dialogs = container.querySelectorAll("dialog");
    expect(dialogs.length).toBeGreaterThanOrEqual(2);
    dialogs.forEach((d) => {
      expect(d.querySelectorAll("h1").length).toBe(0);
      expect(d.querySelectorAll("h2").length).toBe(1);
    });

    // Toggle INR / Coin renewal preview
    fireEvent.click(screen.getByRole("button", { name: /^Preview$/i }));
    expect(screen.getByText(/INR \/ Coin Renewal Preview — Core VDS-1/i)).toBeDefined();
    expect(screen.getByText(/Shortfall: 439 Coins/i)).toBeDefined();

    // Verify invoice copy button & ticket action exist on Invoices tab
    fireEvent.click(screen.getByRole("button", { name: /Invoices/i }));
    expect(screen.getByRole("button", { name: /Copy summary for SPX-INV-2026-9901/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /Open support ticket for SPX-INV-2026-9901/i })).toBeDefined();
  });

  it("renders AdminBillingConsole members table and inspector", async () => {
    const { AdminBillingConsole } = await import("@/services/billing/components/AdminBillingConsole");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          kpis: {
            totalMembers: 1,
            suspendedMembers: 0,
            activeServices: 1,
            unpaidInvoices: 0,
            paidRevenueInr: 839,
            openTickets: 0,
          },
          members: [
            {
              uid: "54321",
              email: "vip@sparrowx.net",
              fullName: "VIP Operator",
              role: "client",
              status: "active",
              coins: 5000,
              activeServicesCount: 1,
              totalServicesCount: 1,
              unpaidInvoicesCount: 0,
              openTicketsCount: 0,
              totalSpentInr: 839,
              createdAt: new Date().toISOString(),
              source: "ledger",
            },
          ],
          services: [],
          invoices: [],
          tickets: [],
          gateways: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(<AdminBillingConsole initialSection="members" />);
    await waitFor(() => {
      expect(screen.getByText("VIP Operator")).toBeDefined();
    });
    fireEvent.click(screen.getByRole("button", { name: /Inspect/i }));
    expect(screen.getByText(/Account Governance/i)).toBeDefined();
  });

  it("upgrades SparrowxLoginPage with segmented tabs, proper autofill attributes, and password visibility toggle", async () => {
    const { SparrowxLoginPage } = await import("@/routes/login");
    render(<SparrowxLoginPage initialNextPath="/infra/dashboard" />);

    const emailInput = screen.getByLabelText(/Work Email/i) as HTMLInputElement;
    const passwordInput = screen.getByLabelText(/^Password$/i) as HTMLInputElement;
    expect(emailInput.getAttribute("autocomplete")).toBe("username");
    expect(passwordInput.getAttribute("autocomplete")).toBe("current-password");
    expect(passwordInput.type).toBe("password");

    const showToggle = screen.getByRole("button", { name: /Show password/i });
    fireEvent.click(showToggle);
    expect(passwordInput.type).toBe("text");

    const createTab = screen.getByRole("tab", { name: /Create Account/i });
    fireEvent.click(createTab);
    expect(screen.getByLabelText(/Full Name/i).getAttribute("autocomplete")).toBe("name");
    expect(passwordInput.getAttribute("autocomplete")).toBe("new-password");
  });
});
