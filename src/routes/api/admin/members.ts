import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import type {
  PaymenterInvoiceStatus,
  PaymenterMemberStatus,
  PaymenterServiceStatus,
  PaymenterTicketDepartment,
  PaymenterTicketStatus,
} from "@/services/billing/server/paymenter-engine.server";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const AdminActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update_member"),
    email: z.string().trim().email(),
    fullName: z.string().trim().max(120).optional(),
    adminNotes: z.string().trim().max(2000).optional(),
    role: z.enum(["admin", "client"]).optional(),
  }),
  z.object({
    action: z.literal("set_member_status"),
    email: z.string().trim().email(),
    status: z.enum(["active", "suspended", "banned"]),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.literal("adjust_member_coins"),
    email: z.string().trim().email(),
    mode: z.enum(["add", "subtract", "set"]),
    amount: z.coerce.number().int().min(0).max(10_000_000),
    note: z.string().trim().max(240).optional(),
  }),
  z.object({
    action: z.literal("grant_service"),
    email: z.string().trim().email(),
    serviceKey: z.string().trim().min(2).max(40),
    productName: z.string().trim().min(2).max(140),
    planId: z.string().trim().max(80).optional(),
    billingCycle: z.enum(["monthly", "quarterly", "semiannual", "annual", "one_time"]).default("monthly"),
    priceInr: z.coerce.number().int().min(0).max(500_000).default(0),
    durationDays: z.coerce.number().int().min(1).max(3650).default(30),
    autoRenew: z.boolean().default(true),
  }),
  z.object({
    action: z.literal("update_service"),
    serviceId: z.string().trim().min(3).max(80),
    status: z.enum(["pending", "active", "suspended", "cancelled", "terminated"]),
    extendDays: z.coerce.number().int().min(0).max(3650).optional(),
    cancellationReason: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.literal("approve_cancellation"),
    serviceId: z.string().trim().min(3).max(80),
    terminateBackend: z.boolean().default(true),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.literal("create_invoice"),
    email: z.string().trim().email(),
    serviceId: z.string().trim().max(80).optional(),
    description: z.string().trim().min(2).max(240),
    amountInr: z.coerce.number().int().min(0).max(500_000),
    dueDays: z.coerce.number().int().min(1).max(90).default(7),
  }),
  z.object({
    action: z.literal("update_invoice"),
    invoiceId: z.string().trim().min(3).max(80),
    invoiceAction: z.enum(["mark_paid", "refund", "cancel"]),
  }),
  z.object({
    action: z.literal("reply_ticket"),
    ticketId: z.string().trim().min(3).max(80),
    message: z.string().trim().min(1).max(4000),
  }),
  z.object({
    action: z.literal("update_ticket"),
    ticketId: z.string().trim().min(3).max(80),
    status: z.enum(["open", "awaiting_reply", "answered", "closed"]),
    priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  }),
  z.object({
    action: z.literal("toggle_gateway"),
    gatewayId: z.enum(["sparrowx_coins", "upi", "binance_usdt_trc20", "binance_usdt_bep20", "razorpay"]),
    enabled: z.boolean(),
  }),
  z.object({
    action: z.literal("run_billing_cron"),
  }),
]);

async function requireAdmin(request: Request) {
  const { hasValidAdminKey } = await import("@/services/database/server/db-auth.server");
  const { isActiveAdminClaims, readMasterSsoFromRequest } = await import("@/services/auth/server/master-sso.server");
  const isAdminKey = hasValidAdminKey(request);
  const claims = await readMasterSsoFromRequest(request);
  if (!isAdminKey && !claims) {
    return {
      ok: false as const,
      response: Response.json({ ok: false, error: "Authentication required." }, { status: 401, headers: NO_STORE }),
    };
  }
  const verified = isAdminKey || (await isActiveAdminClaims(claims));
  if (!verified) {
    return {
      ok: false as const,
      response: Response.json(
        { ok: false, error: "Forbidden: Administrator privileges required." },
        { status: 403, headers: NO_STORE },
      ),
    };
  }
  return {
    ok: true as const,
    actorEmail: claims?.email || "master-admin-key",
    actorName: claims?.fullName || "SparrowX Admin",
  };
}

export const Route = createFileRoute("/api/admin/members")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`admin-members-get:${ip}`, 60, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: "Too many requests." },
            { status: 429, headers: { ...NO_STORE, "Retry-After": String(rate.retryAfterSec) } },
          );
        }
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;

        const sp = new URL(request.url).searchParams;
        const view = sp.get("view") || "overview";
        const q = sp.get("q") || undefined;
        const status = sp.get("status") || "all";
        const department = sp.get("department") || "all";

        try {
          const eng = await import("@/services/billing/server/paymenter-engine.server");
          const [members, services, invoices, tickets, gateways] = await Promise.all([
            eng.listAdminMembers(
              view === "members" || view === "overview" ? q : undefined,
              (view === "members" ? status : "all") as PaymenterMemberStatus | "all",
            ),
            eng.listAllServices({
              status: (view === "services" ? status : "all") as PaymenterServiceStatus | "all",
              q: view === "services" ? q : undefined,
            }),
            eng.listAllInvoices({
              status: (view === "invoices" ? status : "all") as PaymenterInvoiceStatus | "all",
              q: view === "invoices" ? q : undefined,
            }),
            eng.listAllTickets({
              status: (view === "tickets" ? status : "all") as PaymenterTicketStatus | "all",
              department: (view === "tickets" ? department : "all") as PaymenterTicketDepartment | "all",
              q: view === "tickets" ? q : undefined,
            }),
            eng.listPaymentGateways(),
          ]);

          const kpis = {
            totalMembers: members.length,
            suspendedMembers: members.filter((m) => m.status !== "active").length,
            activeServices: services.filter((s) => s.status === "active").length,
            unpaidInvoices: invoices.filter((i) => i.status === "unpaid" || i.status === "overdue").length,
            paidRevenueInr: invoices.filter((i) => i.status === "paid").reduce((s, i) => s + i.totalInr, 0),
            openTickets: tickets.filter((t) => t.status !== "closed").length,
          };

          return Response.json(
            { ok: true, kpis, members, services, invoices, tickets, gateways },
            { headers: NO_STORE },
          );
        } catch {
          return Response.json(
            { ok: false, error: "Failed to load admin console data." },
            { status: 500, headers: NO_STORE },
          );
        }
      },

      POST: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`admin-members-post:${ip}`, 40, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: "Too many requests." },
            { status: 429, headers: { ...NO_STORE, "Retry-After": String(rate.retryAfterSec) } },
          );
        }
        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;

        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return Response.json({ ok: false, error: "Invalid JSON payload." }, { status: 400, headers: NO_STORE });
        }
        const parsed = AdminActionSchema.safeParse(body);
        if (!parsed.success) {
          return Response.json(
            { ok: false, error: parsed.error.issues[0]?.message || "Invalid admin request." },
            { status: 400, headers: NO_STORE },
          );
        }

        try {
          const eng = await import("@/services/billing/server/paymenter-engine.server");
          const input = parsed.data;

          switch (input.action) {
            case "update_member": {
              const profile = await eng.updateMemberProfile({
                email: input.email,
                fullName: input.fullName,
                adminNotes: input.adminNotes,
              });
              if (input.role) {
                const { setUserAdminRoleInDb } = await import("@/services/auth/server/master-sso.server");
                await setUserAdminRoleInDb({
                  email: input.email,
                  fullName: input.fullName ?? null,
                  makeAdmin: input.role === "admin",
                }).catch(() => {});
                const { syncPteroAdminRoleForEmail } = await import("@/services/game/server/portal.server");
                await syncPteroAdminRoleForEmail(input.email, {
                  forceAdmin: input.role === "admin",
                }).catch(() => {});
              }
              return Response.json({ ok: true, profile }, { headers: NO_STORE });
            }
            case "set_member_status": {
              const previousProfile = await eng.getMemberProfile(input.email);
              const profile = await eng.setMemberStatus(input.email, input.status, input.reason);
              const notes: string[] = [];
              let backendSynced = true;

              if (input.status === "banned") {
                // Suspend active Paymenter services on real backends
                const memberServices = await eng.listServicesForEmail(input.email);
                let suspendedServices = 0;
                for (const svc of memberServices) {
                  if (svc.status === "active") {
                    await eng
                      .updateServiceStatusWithSync(svc.id, "suspended", {
                        cancellationReason: input.reason || "Account banned by admin",
                        actorEmail: auth.actorEmail,
                      })
                      .catch(() => {});
                    suspendedServices += 1;
                  }
                }
                if (suspendedServices > 0) {
                  notes.push(`Suspended ${suspendedServices} active service(s).`);
                }
                // Mirror ban to PostgreSQL clients + Pterodactyl game servers
                try {
                  const sec = await import("@/services/game/server/ptero-security-auditor.server");
                  const banRes = await sec.banClientAccount({
                    email: input.email,
                    reason: input.reason || "Banned via Master Admin Console",
                    suspendAllServers: true,
                    actor: auth.actorEmail,
                  });
                  notes.push(
                    `PG client banned (${banRes.suspendedCount} game server(s) suspended).`,
                  );
                } catch {
                  // Client may not exist in PG `clients` table yet; member profile ban is still active
                }
              } else if (input.status === "active" && previousProfile.status === "banned") {
                try {
                  const db = await import("@/services/database/server/db.server");
                  const client = await db.findClientByEmail(input.email).catch(() => null);
                  if (client) {
                    const sec = await import("@/services/game/server/ptero-security-auditor.server");
                    const unbanRes = await sec.unbanClientAccount({
                      clientId: client.id,
                      unsuspendServers: true,
                      actor: auth.actorEmail,
                    });
                    notes.push(
                      `PG client unbanned (${unbanRes.restoredCount} game server(s) restored).`,
                    );
                  }
                } catch {
                  // Non-fatal if PG is offline or client has no game row
                }
              }

              const backendNote =
                notes.length > 0
                  ? notes.join(" ")
                  : `Member status updated to ${input.status}.`;
              const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
              emitServerTelemetry({
                category: input.status === "active" ? "audit" : "security",
                severity: input.status === "banned" ? "high" : input.status === "suspended" ? "medium" : "info",
                service: "Admin Members",
                title: `Member status set to ${input.status} · ${input.email}`,
                ip,
                fields: {
                  Actor: auth.actorEmail,
                  Target: input.email,
                  Status: input.status,
                  ...(input.reason ? { Reason: input.reason } : {}),
                },
              });
              return Response.json(
                { ok: true, profile, backendSynced, backendNote },
                { headers: NO_STORE },
              );
            }
            case "adjust_member_coins": {
              const { adminAdjustUserCoinsByUidOrEmail } = await import(
                "@/services/billing/server/sparrowx-wallet.server"
              );
              const result = await adminAdjustUserCoinsByUidOrEmail({
                email: input.email,
                mode: input.mode,
                amount: input.amount,
                note: input.note || `Admin console adjustment by ${auth.actorEmail}`,
                actorEmail: auth.actorEmail,
              });
              return Response.json(
                {
                  ok: true,
                  result,
                  backendSynced: true,
                  backendNote: `Wallet synced: ${result.previousCoins.toLocaleString("en-IN")} -> ${result.newCoins.toLocaleString("en-IN")} Coins.`,
                },
                { headers: NO_STORE },
              );
            }
            case "grant_service": {
              const { service, backendSynced, backendNote } =
                await eng.adminGrantOrCreateServiceWithSync({
                  email: input.email,
                  serviceKey: input.serviceKey,
                  productName: input.productName,
                  planId: input.planId,
                  billingCycle: input.billingCycle,
                  priceInr: input.priceInr,
                  durationDays: input.durationDays,
                  autoRenew: input.autoRenew,
                  actorEmail: auth.actorEmail,
                });
              const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
              emitServerTelemetry({
                category: "audit",
                severity: "info",
                service: "Admin Billing",
                title: `Service granted · ${service.productName}`,
                ip,
                fields: {
                  Actor: auth.actorEmail,
                  Target: input.email,
                  "Service ID": service.id,
                  Price: `₹${input.priceInr}`,
                  Days: input.durationDays,
                  "Backend Sync": backendNote,
                },
              });
              return Response.json(
                { ok: true, service, backendSynced, backendNote },
                { headers: NO_STORE },
              );
            }
            case "update_service": {
              const { service, backendSynced, backendNote } =
                await eng.updateServiceStatusWithSync(input.serviceId, input.status, {
                  extendDays: input.extendDays,
                  cancellationReason: input.cancellationReason,
                  actorEmail: auth.actorEmail,
                });
              const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
              emitServerTelemetry({
                category: "audit",
                severity: input.status === "terminated" ? "medium" : "info",
                service: "Admin Billing",
                title: `Service ${input.status} · ${service.productName}`,
                ip,
                fields: {
                  Actor: auth.actorEmail,
                  "Service ID": service.id,
                  Target: service.userEmail,
                  Status: service.status,
                  "Backend Synced": String(backendSynced),
                  Note: backendNote,
                },
              });
              return Response.json(
                { ok: true, service, backendSynced, backendNote },
                { headers: NO_STORE },
              );
            }
            case "approve_cancellation": {
              const targetStatus = input.terminateBackend ? "terminated" : "cancelled";
              const { service, backendSynced, backendNote } =
                await eng.updateServiceStatusWithSync(input.serviceId, targetStatus, {
                  cancellationReason: input.reason || "Cancellation approved by admin",
                  autoRenew: false,
                  actorEmail: auth.actorEmail,
                });
              const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
              emitServerTelemetry({
                category: "audit",
                severity: "medium",
                service: "Admin Billing",
                title: `Cancellation approved (${targetStatus}) · ${service.productName}`,
                ip,
                fields: {
                  Actor: auth.actorEmail,
                  "Service ID": service.id,
                  Target: service.userEmail,
                  "Backend Synced": String(backendSynced),
                  Note: backendNote,
                },
              });
              return Response.json(
                { ok: true, service, backendSynced, backendNote },
                { headers: NO_STORE },
              );
            }
            case "create_invoice": {
              const dueDate = new Date(Date.now() + input.dueDays * 86_400_000).toISOString();
              const invoice = await eng.createInvoice({
                email: input.email,
                serviceId: input.serviceId,
                dueDate,
                items: [{ description: input.description, quantity: 1, unitPriceInr: input.amountInr }],
              });
              const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
              emitServerTelemetry({
                category: "audit",
                severity: "info",
                service: "Admin Billing",
                title: `Invoice created · ${invoice.invoiceNumber}`,
                ip,
                fields: {
                  Actor: auth.actorEmail,
                  Target: input.email,
                  "Invoice ID": invoice.id,
                  Amount: `₹${input.amountInr}`,
                },
              });
              return Response.json({ ok: true, invoice }, { headers: NO_STORE });
            }
            case "update_invoice": {
              const res = await eng.adminUpdateInvoiceStatus(
                input.invoiceId,
                input.invoiceAction,
                auth.actorEmail,
              );
              return Response.json({ ok: true, ...res }, { headers: NO_STORE });
            }
            case "reply_ticket": {
              const ticket = await eng.replyToTicket({
                ticketId: input.ticketId,
                senderEmail: auth.actorEmail,
                senderName: auth.actorName,
                senderRole: "admin",
                body: input.message,
              });
              return Response.json({ ok: true, ticket }, { headers: NO_STORE });
            }
            case "update_ticket": {
              const ticket = await eng.updateTicketStatus(
                input.ticketId,
                input.status,
                auth.actorEmail,
                true,
                input.priority,
              );
              return Response.json({ ok: true, ticket }, { headers: NO_STORE });
            }
            case "toggle_gateway": {
              const gateways = await eng.setPaymentGatewayEnabled(
                input.gatewayId,
                input.enabled,
                auth.actorEmail,
              );
              return Response.json({ ok: true, gateways }, { headers: NO_STORE });
            }
            case "run_billing_cron": {
              const report = await eng.runBillingAutomationCycle();
              const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
              emitServerTelemetry({
                category: "audit",
                severity: "info",
                service: "Paymenter Cron",
                title: "Billing automation cycle executed",
                ip,
                fields: { Actor: auth.actorEmail },
              });
              return Response.json({ ok: true, report }, { headers: NO_STORE });
            }
          }
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import(
            "@/services/security/server/tenant-security.server"
          );
          const raw = err instanceof Error ? err.message : "";
          const status = /not found/i.test(raw) ? 404 : 400;
          const msg = sanitizePublicErrorMessage(err, "Admin action failed.");
          return Response.json({ ok: false, error: msg }, { status, headers: NO_STORE });
        }
      },
    },
  },
});
