import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import type { MasterSsoClaims } from "@/services/auth/server/master-sso.server";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const QuickActionSchema = z.discriminatedUnion("action", [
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
    action: z.literal("update_service"),
    serviceId: z.string().trim().min(3).max(80),
    status: z.enum(["pending", "active", "suspended", "cancelled", "terminated"]),
    extendDays: z.coerce.number().int().min(0).max(3650).optional(),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    action: z.literal("update_invoice"),
    invoiceId: z.string().trim().min(3).max(80),
    invoiceAction: z.enum(["mark_paid", "refund", "cancel"]),
  }),
  z.object({
    action: z.literal("free_server_action"),
    serverId: z.string().trim().min(3).max(100),
    freeAction: z.enum(["renew", "suspend", "unsuspend", "delete"]),
    reason: z.string().trim().max(300).optional(),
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
  };
}

export const Route = createFileRoute("/api/admin/client-lookup")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`admin-client-lookup-get:${ip}`, 60, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: "Too many requests." },
            { status: 429, headers: { ...NO_STORE, "Retry-After": String(rate.retryAfterSec) } },
          );
        }

        const auth = await requireAdmin(request);
        if (!auth.ok) return auth.response;

        const q = (new URL(request.url).searchParams.get("q") || "").trim();

        try {
          const eng = await import("@/services/billing/server/paymenter-engine.server");
          const [members, freeServersAll] = await Promise.all([
            eng.listAdminMembers(q || undefined, "all"),
            import("@/services/game/server/free-hosting.server")
              .then((m) => m.adminListFreeServers())
              .catch(() => []),
          ]);

          if (!q) {
            const [services, invoices, tickets] = await Promise.all([
              eng.listAllServices({ status: "all" }),
              eng.listAllInvoices({ status: "all" }),
              eng.listAllTickets({ status: "all", department: "all" }),
            ]);
            return Response.json(
              {
                ok: true,
                members: members.slice(0, 30),
                kpis: {
                  totalMembers: members.length,
                  activeServices: services.filter((s) => s.status === "active").length,
                  unpaidInvoices: invoices.filter((i) => i.status === "unpaid" || i.status === "overdue").length,
                  openTickets: tickets.filter((t) => t.status !== "closed").length,
                  freeServersCount: freeServersAll.filter((s) => s.status !== "deleted").length,
                },
              },
              { headers: NO_STORE },
            );
          }

          const qLower = q.toLowerCase().replace(/^#/, "");
          const exactMember =
            members.find(
              (m) =>
                m.email.toLowerCase() === qLower ||
                m.uid.toLowerCase() === qLower,
            ) ?? members[0] ?? null;

          const targetEmail =
            exactMember?.email || (q.includes("@") ? q.toLowerCase() : null);

          if (!targetEmail) {
            return Response.json(
              {
                ok: true,
                members: members.slice(0, 15),
                selected: null,
              },
              { headers: NO_STORE },
            );
          }

          const { deriveFiveDigitUid } = await import("@/services/auth/lib/user-uid");
          const targetClaims: MasterSsoClaims = {
            sub: exactMember?.uid || deriveFiveDigitUid(targetEmail),
            uid: exactMember?.uid || deriveFiveDigitUid(targetEmail),
            email: targetEmail,
            fullName: exactMember?.fullName || targetEmail.split("@")[0] || "Client",
            role: exactMember?.role || "client",
            tenantId: null,
            iat: Math.floor(Date.now() / 1000),
            exp: Math.floor(Date.now() / 1000) + 300,
          };

          const { getUnifiedClientOverview } = await import(
            "@/services/platform/server/unified-client-services.server"
          );

          const [profile, overview, billing] = await Promise.all([
            eng.getMemberProfile(targetEmail),
            getUnifiedClientOverview(targetClaims),
            eng.getClientBillingDashboard(targetEmail),
          ]);

          const userFreeServers = freeServersAll.filter(
            (s) =>
              s.status !== "deleted" &&
              (s.clientEmail?.toLowerCase() === targetEmail ||
                (exactMember?.uid && s.clientUid === exactMember.uid)),
          );

          return Response.json(
            {
              ok: true,
              members: members.slice(0, 15),
              selected: {
                member: exactMember,
                profile,
                overview,
                billing,
                freeServers: userFreeServers,
              },
            },
            { headers: NO_STORE },
          );
        } catch (err) {
          console.error("[Admin Client Lookup]", err);
          return Response.json(
            { ok: false, error: "Failed to query client details." },
            { status: 500, headers: NO_STORE },
          );
        }
      },

      POST: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`admin-client-lookup-post:${ip}`, 35, 60_000);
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

        const parsed = QuickActionSchema.safeParse(body);
        if (!parsed.success) {
          return Response.json(
            { ok: false, error: parsed.error.issues[0]?.message || "Invalid action payload." },
            { status: 400, headers: NO_STORE },
          );
        }

        try {
          const eng = await import("@/services/billing/server/paymenter-engine.server");
          const input = parsed.data;

          switch (input.action) {
            case "set_member_status": {
              const profile = await eng.setMemberStatus(input.email, input.status, input.reason);
              return Response.json(
                { ok: true, profile, message: `Account marked ${input.status}.` },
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
                note: input.note || `Admin quick panel adjustment by ${auth.actorEmail}`,
                actorEmail: auth.actorEmail,
              });
              return Response.json(
                { ok: true, result, message: `Wallet updated to ${result.newCoins.toLocaleString("en-IN")} Coins.` },
                { headers: NO_STORE },
              );
            }
            case "update_service": {
              const res = await eng.updateServiceStatusWithSync(input.serviceId, input.status, {
                ...(input.extendDays ? { extendDays: input.extendDays } : {}),
                ...(input.reason ? { cancellationReason: input.reason } : {}),
                actorEmail: auth.actorEmail,
              });
              return Response.json(
                { ok: true, ...res, message: res.backendNote || `Service updated to ${input.status}.` },
                { headers: NO_STORE },
              );
            }
            case "update_invoice": {
              const invoice =
                input.invoiceAction === "mark_paid"
                  ? await eng.markInvoicePaid(input.invoiceId, {
                      gateway: "admin_quick_panel",
                      paymentRef: `ADM-${Date.now().toString(36).toUpperCase()}`,
                      actorEmail: auth.actorEmail,
                    })
                  : await eng.updateInvoiceStatus(
                      input.invoiceId,
                      input.invoiceAction === "refund" ? "refunded" : "cancelled",
                    );
              return Response.json(
                { ok: true, invoice, message: `Invoice ${invoice.invoiceNumber} updated.` },
                { headers: NO_STORE },
              );
            }
            case "free_server_action": {
              const { adminActionFreeServer } = await import("@/services/game/server/free-hosting.server");
              const res = await adminActionFreeServer({
                serverId: input.serverId,
                action: input.freeAction,
                reason: input.reason,
                actor: auth.actorEmail,
              });
              return Response.json(
                { ok: true, ...res, message: `Free server ${input.freeAction} completed.` },
                { headers: NO_STORE },
              );
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Admin action failed.";
          return Response.json({ ok: false, error: msg }, { status: 400, headers: NO_STORE });
        }
      },
    },
  },
});
