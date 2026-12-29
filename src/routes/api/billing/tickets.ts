import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const TicketActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    subject: z.string().trim().min(3).max(180),
    department: z.enum(["billing", "technical", "sales", "abuse"]).default("technical"),
    priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
    serviceId: z.string().trim().max(80).optional(),
    message: z.string().trim().min(5).max(4000),
  }),
  z.object({
    action: z.literal("reply"),
    ticketId: z.string().trim().min(3).max(80),
    message: z.string().trim().min(1).max(4000),
  }),
  z.object({
    action: z.literal("close"),
    ticketId: z.string().trim().min(3).max(80),
  }),
  z.object({
    action: z.literal("reopen"),
    ticketId: z.string().trim().min(3).max(80),
  }),
]);

export const Route = createFileRoute("/api/billing/tickets")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`billing-tickets-get:${ip}`, 60, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: "Too many requests." },
            { status: 429, headers: { ...NO_STORE, "Retry-After": String(rate.retryAfterSec) } },
          );
        }
        const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
          "@/services/auth/server/master-sso.server"
        );
        const claims = await readMasterSsoFromRequest(request);
        if (!claims?.email) {
          return Response.json({ ok: false, error: "Authentication required." }, { status: 401, headers: NO_STORE });
        }
        try {
          const eng = await import("@/services/billing/server/paymenter-engine.server");
          const id = new URL(request.url).searchParams.get("id")?.trim();
          if (id) {
            const ticket = await eng.getTicketById(id);
            if (!ticket) {
              return Response.json({ ok: false, error: "Ticket not found." }, { status: 404, headers: NO_STORE });
            }
            const isAdmin = await isActiveAdminClaims(claims);
            if (!isAdmin && ticket.userEmail.toLowerCase() !== claims.email.toLowerCase()) {
              return Response.json({ ok: false, error: "Forbidden." }, { status: 403, headers: NO_STORE });
            }
            return Response.json({ ok: true, ticket }, { headers: NO_STORE });
          }
          const tickets = await eng.listTicketsForEmail(claims.email);
          return Response.json({ ok: true, tickets }, { headers: NO_STORE });
        } catch {
          return Response.json({ ok: false, error: "Failed to load tickets." }, { status: 500, headers: NO_STORE });
        }
      },

      POST: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`billing-tickets-post:${ip}`, 25, 60_000);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, error: "Too many requests." },
            { status: 429, headers: { ...NO_STORE, "Retry-After": String(rate.retryAfterSec) } },
          );
        }
        const { isActiveAdminClaims, readMasterSsoFromRequest } = await import(
          "@/services/auth/server/master-sso.server"
        );
        const claims = await readMasterSsoFromRequest(request);
        if (!claims?.email) {
          return Response.json({ ok: false, error: "Authentication required." }, { status: 401, headers: NO_STORE });
        }

        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return Response.json({ ok: false, error: "Invalid JSON payload." }, { status: 400, headers: NO_STORE });
        }
        const parsed = TicketActionSchema.safeParse(body);
        if (!parsed.success) {
          return Response.json(
            { ok: false, error: parsed.error.issues[0]?.message || "Invalid ticket request." },
            { status: 400, headers: NO_STORE },
          );
        }

        try {
          const eng = await import("@/services/billing/server/paymenter-engine.server");
          const isAdmin = await isActiveAdminClaims(claims);
          const input = parsed.data;
          if (input.action === "create") {
            const ticket = await eng.createTicket({
              userEmail: claims.email,
              userName: claims.fullName,
              subject: input.subject,
              department: input.department,
              priority: input.priority,
              ...(input.serviceId ? { serviceId: input.serviceId } : {}),
              message: input.message,
            });
            const { emitServerTelemetry } = await import("@/services/platform/server/discord-webhook.server");
            emitServerTelemetry({
              category: input.department === "abuse" ? "security" : "account",
              severity: input.priority === "urgent" || input.department === "abuse" ? "high" : "info",
              service: "Paymenter Tickets",
              title: `New ${input.department} ticket · ${ticket.subject}`,
              ip,
              fields: {
                "Ticket ID": ticket.id,
                Email: claims.email,
                Department: input.department,
                Priority: input.priority,
              },
            });
            return Response.json({ ok: true, ticket }, { status: 201, headers: NO_STORE });
          }
          if (input.action === "reply") {
            const ticket = await eng.replyToTicket({
              ticketId: input.ticketId,
              senderEmail: claims.email,
              senderName: claims.fullName,
              senderRole: isAdmin ? "admin" : "client",
              body: input.message,
            });
            return Response.json({ ok: true, ticket }, { headers: NO_STORE });
          }
          const ticket = await eng.updateTicketStatus(
            input.ticketId,
            input.action === "close" ? "closed" : "open",
            claims.email,
            isAdmin,
          );
          return Response.json({ ok: true, ticket }, { headers: NO_STORE });
        } catch (err) {
          const { sanitizePublicErrorMessage } = await import("@/services/security/server/tenant-security.server");
          const raw = err instanceof Error ? err.message : "";
          const status = /forbidden/i.test(raw) ? 403 : /not found/i.test(raw) ? 404 : 400;
          const msg = sanitizePublicErrorMessage(
            err,
            "We ran into an error updating this ticket. Please try again or contact support.",
          );
          return Response.json({ ok: false, error: msg }, { status, headers: NO_STORE });
        }
      },
    },
  },
});
