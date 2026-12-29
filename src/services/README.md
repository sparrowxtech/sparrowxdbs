# SparrowX Service Architecture (`src/services/`)

Each SparrowX product and platform capability lives in its own isolated folder under `src/services/<service>/` with a consistent layout:

- `components/` — React UI components owned by this service
- `lib/` — shared client/isomorphic helpers, types, plans, and TanStack server function wrappers
- `server/` — server-only modules (`*.server.ts`); protected from client bundling by `vite.config.ts` (`**/server/**`)

## Service Map

| Folder | Files | Owns | Related Routes (`src/routes/`) |
| --- | ---: | --- | --- |
| `database/` | 8 | Sovereign Database Studio, SQL editor, tenant DB helpers, Postgres provisioner, DB auth | `db.tsx`, `api/db/` |
| `deploy/` | 9 | Deploy dashboard, app shell, build queue, store, encryption, analytics | `deploy.tsx`, `deploy.new.tsx`, `deployments.tsx`, `domains.tsx`, `projects.$id.tsx`, `api/deploy/` |
| `infra/` | 19 | Proxmox hypervisor control, OVH IP pool, VPS configurator, latency probe, telemetry & maintainer | `infra.index.tsx`, `infra.configure.tsx`, `infra.dashboard.tsx`, `api/infra/`, `api/telemetry/` |
| `game/` | 28 | Game hosting portal, Pterodactyl API & SSO, egg catalog/smart plans, free hosting, security auditor | `game.index.tsx`, `game.dashboard.tsx`, `game.panel-launch.tsx`, `free-hosting.tsx`, `api/game/`, `api/free-hosting/` |
| `security/` | 24 | Shield / Sentra SOC workbench, Edge WAF, XDP DDoS, virus/domain scanners, tenant security | `security.tsx`, `api/client-protect/`, `api/edge-verify.ts` |
| `billing/` | 23 | SparrowX Pay, UPI AutoPay, Razorpay, Paymenter engine, wallet/coins, promos, invoices, entitlements | `billing.tsx`, `usage.tsx`, `api/billing/`, `api/pay/`, `api/webhooks/` |
| `auth/` | 11 | Master SSO, sessions, email verification, anti-alt, login layout & service profiles | `login.tsx`, `api/auth/` |
| `gateway/` | 6 | API Gateway portal, client SDK generator, webhook dispatcher, developer connection helpers | `gateway.tsx`, `api/gateway/` |
| `drop/` | 1 | SparrowX Drop file transfer UI | `drop.tsx`, `f.index.tsx`, `f.$id.tsx` |
| `support/` | 17 | Human support chat, Rowie mascot/assistant, WhatsApp plans, error capture/registry/docs | `errors.tsx`, `api/support/` |
| `ai/` | 3 | SparrowX AI Brain Center and AI runtime BullMQ queue | — |
| `platform/` | 51 | Landing page, navbar/footer, legal/story pages, SEO, routing, shared server config, crypto, SMTP, Redis rate-limit, backups | `index.tsx`, `story.tsx`, `terms.tsx`, `refund.tsx`, `__root.tsx`, `api/admin/`, `api/client/`, `api/health/`, `api/public/`, `api/system/` |

## Intentionally Outside `src/services/`

- `src/components/ui/` — shared Radix / shadcn UI primitives (56 files)
- `src/routes/` — TanStack Router file-based pages & API endpoints (URLs unchanged)
- `src/db/` — Drizzle schema & deploy DB helper (`drizzle.config.ts`, `worker/deploy-worker.ts`, `scripts/seed-deploy.ts`)
- `src/lib/utils.ts` — shared class-name helper (`components.json`)
- `src/lib/migrated-seed.json` — seed snapshot referenced by `Dockerfile` and `ovh/migrate-from-supabase.mjs`
- `src/test/` — Vitest test suite
- `src/hooks/`, `src/assets/`, `src/styles.css`, `src/router.tsx`, `src/start.ts`, `src/server.ts`, `src/routeTree.gen.ts`

## Disabling or Retiring a Service (`services.config.json`)

Every service is controlled from one single switchboard file at the repo root: `services.config.json`.

Allowed statuses:
- `enabled` — active across UI, routes, API, Vite build bundle, worker queues, and `update.sh`
- `disabled` — temporarily off: excluded from Vite build via zero-import stubs, API returns `503`, pages show `ServiceDisabledNotice`, worker queues/loops skipped, `update.sh` skips building/syncing/probing it
- `retired` — permanently retired: excluded from Vite build, API & pages return `410 Gone`, worker queues/loops skipped, `update.sh` skips it and stops its optional standalone container (without touching core `sparrowx-postgres`, `sparrowx-postgrest`, `sparrowx-redis`, `sparrowx-nginx`, or volumes)

CLI helpers:
```sh
# Linux / VPS
bash scripts/service-switch.sh status
bash scripts/service-switch.sh disable <service>
bash scripts/service-switch.sh retire <service>
bash scripts/service-switch.sh enable <service>
```
```powershell
# Windows PowerShell
.\scripts\service-switch.ps1 status
.\scripts\service-switch.ps1 disable <service>
.\scripts\service-switch.ps1 retire <service>
.\scripts\service-switch.ps1 enable <service>
```

