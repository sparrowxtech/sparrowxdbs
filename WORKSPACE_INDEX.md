# SparrowX Workspace Index

Navigation map for this checkout. Generated output, dependencies, logs, and local scratch are omitted on purpose.

Stack: React 19, TanStack Start / Router, Vite, Tailwind, Drizzle, PostgreSQL, Redis (BullMQ). Product name in `package.json` is `sparrowxdbs`. Dev server is `http://localhost:3000`.

## Start here

| File | Use it for |
| --- | --- |
| [README.md](README.md) | Product overview, local setup, quality commands, public installer URLs |
| [AGENTS.md](AGENTS.md) | Repo constraints: root-route navigation, official logos, live VPS rules |
| [SERVER_SYNC.md](SERVER_SYNC.md) | Live VPS handoff (`/opt/sparrowx` symlink, Proxmox node `spa`, GitHub OAuth callback) |
| [services.config.json](services.config.json) | Single switchboard for enable / disable / retire |
| [package.json](package.json) | npm scripts and dependencies |
| [vite.config.ts](vite.config.ts) | Vite + TanStack Start; `**/server/**` stays off the client bundle |
| [src/services/README.md](src/services/README.md) | Service folder contract and route ownership |
| [src/routes/README.md](src/routes/README.md) | TanStack file-route naming |

App entry points:

- `src/routes/__root.tsx` — shell for every page. Keep `<Outlet />`.
- `src/routes/index.tsx` — `/`. Dashboard and in-page navigation stay here until a destination has a complete page.
- `src/router.tsx` — router and query client.
- `src/start.ts` — TanStack Start middleware (errors, CSRF).
- `src/server.ts` — custom server, security controls, integrations.
- `src/routeTree.gen.ts` — generated. Edit route files, not this file.

## Service switchboard

Statuses below are what `services.config.json` says at the time of this index. Change them with `scripts/service-switch.sh` or `scripts/service-switch.ps1` (`status`, `enable`, `disable`, `retire`).

| Key | Status | Domain | Code |
| --- | --- | --- | --- |
| `infra` | enabled | infra.sparrowx.net | `src/services/infra/` |
| `game` | enabled | game.sparrowx.net | `src/services/game/` |
| `security` | enabled | netsec.sparrowx.net | `src/services/security/` |
| `drop` | enabled | file.sparrowx.net | `src/services/drop/` |
| `ai` | enabled | ai.sparrowx.net | `src/services/ai/` |
| `billing` | enabled | sparrowx.net | `src/services/billing/` |
| `phpmyadmin` | enabled | php.sparrowx.net | Docker only (`phpmyadmin`) |
| `smtp` | enabled | mail.sparrowx.net | Docker only (`smtp`) |
| `db` | disabled | db.sparrowx.net | `src/services/database/` |
| `deploy` | disabled | deploy.sparrowx.net | `src/services/deploy/` |
| `gateway` | disabled | api.sparrowx.net | `src/services/gateway/` |

`disabled` stubs the Vite bundle, returns `503` on API prefixes, and shows `ServiceDisabledNotice`. `retired` returns `410` and skips optional containers. Core Postgres, PostgREST, Redis, nginx, and volumes stay up. Never run `docker compose down -v`.

## Application source (`src/`)

```
src/
  assets/          imported media
  components/ui/   shared Radix/shadcn primitives plus SparrowX visuals
  db/              Drizzle deploy schema (deploy-schema.ts, deploy-db.server.ts)
  hooks/           use-mobile.tsx, useVisibilityAwareInterval.ts
  lib/             utils.ts, migrated-seed.json
  routes/          pages and /api endpoints
  services/        product modules (components / lib / server)
  test/            Vitest
  styles.css
```

`src/lib/migrated-seed.json` is the seed snapshot used by `Dockerfile` and `ovh/migrate-from-supabase.mjs`.

Shared UI that is not a shadcn primitive: `ConfirmDialog`, `NotConfiguredNotice`, `DashboardThemeToggle`, `AnimatedCloudBackground`, `Floating3DVisual`, `Real3DProcessorChip`, `CountryFlag`, `RegionCountryFlag`, `CyberBadge`.

## Services (`src/services/<name>/`)

Each product folder uses `components/`, `lib/`, and `server/` (`*.server.ts`).

### `platform/` (54) — shell, landing, SEO, shared server

Landing and chrome: `SparrowxMasterLanding.tsx`, `site/Navbar.tsx`, `site/Hero.tsx`, `site/Footer.tsx`, `SparrowxFooter.tsx`, `SparrowxLegalCenter.tsx`, `SparrowxStoryPage.tsx`, `SystemStatusSection.tsx`, `CookieConsentBanner.tsx`, `ServiceOnboardingWizard.tsx`.

Client helpers: `seo-profiles.ts`, `guides-catalog.ts`, `route-autocorrect.ts`, `routing.ts`, `service-availability.ts`, `service-modules.ts`, `dashboard-theme.ts`, `adsense.ts`, `cookie-consent.ts`.

Server: `config.server.ts` (canonical config; GitHub redirect URI lives here), `email.server.ts`, `crypto.server.ts`, `redis-rate-limit.server.ts`, `self-care.server.ts`, `sparrowx-backup.server.ts`, `unified-client-services.server.ts`, `discord-webhook.server.ts`.

Routes: `/`, `/story`, `/terms`, `/privacy`, `/refund`, `/contact`, `/guides`, `/docs`. APIs: `api/admin/`, `api/client/`, `api/health/`, `api/public/`, `api/system/`.

### `infra/` (20) — Proxmox, OVH IP pool, VPS console

UI: `SparrowxInfraEngine.tsx`, `SparrowxInfraDashboard.tsx`, `SparrowxInfraConfigurator.tsx`, `OvhIpPoolManager.tsx`, `InfraLiveTerminal.tsx`, `SparrowxLivePingProbe.tsx`.

Server: `proxmox.server.ts` (real node name is `spa`; UI region label is `sg-sin`), `ovh-ip-pool.server.ts`, `infra-maintainer.server.ts`, `infra-autofix.server.ts`, `network-telemetry-reporter.server.ts`.

Routes: `/infra`, `/infra/configure`, `/infra/dashboard`. APIs: `api/infra/**`, `api/telemetry/discord.ts`.

### `game/` (28) — game hosting, Pterodactyl, free hosting

UI: `GameHostingShowcase.tsx`, `ClientAndAdminPortals.tsx`, `ServerList.tsx`, `ServerDeployWizard.tsx`, `EggCatalogSection.tsx`, `AdminFreeHostingManager.tsx`, `AdminPteroSecurityAuditor.tsx`, `AdminControlPanel.tsx`.

Server: `ptero.server.ts`, `ptero-sso.server.ts`, `ptero-security-auditor.server.ts`, `free-hosting.server.ts`, `portal.server.ts`, `game-autofix.server.ts`.

Routes: `/game`, `/game/dashboard`, `/game/panel-launch`, `/free-hosting`. APIs: `api/game/`, `api/free-hosting/`, `api/admin/free-hosting.ts`, `api/admin/ptero-security.ts`.

### `security/` (24) — Shield, Sentra SOC, WAF, XDP

UI: `SparrowxSentraSocWorkbench.tsx`, `LiveOperationsView.tsx`, `AiGuardrailSandbox.tsx`, `XdpDdosLayerCard.tsx`, `SparrowXVirusFileScanner.tsx`, `FirewallRuleExporter.tsx`.

Server: `edge-waf.server.ts`, `security-soc.server.ts`, `client-protect.server.ts`, `deep-domain-scanner.server.ts`, `tenant-security.server.ts`, `backend-hardening.server.ts`.

Lib: `xdp-ddos-layer.ts`, `threat-intel-harvester.ts`.

Routes: `/security`. APIs: `api/client-protect/`, `api/edge-verify.ts`.

### `billing/` (23) — Pay, wallet, UPI, Razorpay, Paymenter

UI: `ClientBillingHub.tsx`, `AdminBillingConsole.tsx`, `PaymentGatewayModal.tsx`, `UpiAutoPayModal.tsx`, `SparrowxWalletPill.tsx`, `AdminCoinsManager.tsx`.

Server: `sparrowx-pay.server.ts`, `sparrowx-wallet.server.ts`, `upi-payments.server.ts`, `razorpay.server.ts`, `paymenter-engine.server.ts`, `entitlements.server.ts`, `promo-codes.server.ts`.

Routes: `/billing`, `/usage`. APIs: `api/billing/`, `api/pay/`, `api/public/razorpay/webhook.ts`, `api/admin/coins.ts`, `api/admin/promos.ts`.

### `auth/` (11) — sessions, SSO, OAuth, email verify

UI: `SparrowxLoginLayout.tsx`, `GoogleSignInButton.tsx`, `EmailVerificationModal.tsx`, `SubdomainAuthChip.tsx`.

Server: `session.server.ts`, `master-sso.server.ts`, `email-verification.server.ts`, `anti-alt.server.ts`.

Route: `/login`. APIs: `api/auth/github/`, `api/auth/google/`, `api/auth/discord/`, `api/auth/master-sso.ts`, `api/auth/verify-email.ts`, `api/auth/netsec-admin-check.ts`.

GitHub callback URL: `https://sparrowx.net/api/auth/github/callback`.

### `deploy/` (9) — PaaS dashboard and build queue (currently disabled)

UI: `SparrowxDeployDashboard.tsx`, `DeployAppShell.tsx`, `deploy-ui.tsx`.

Server: `deploy.server.ts`, `deploy-queue.server.ts`, `deploy-store.server.ts`, `deploy-crypto.server.ts`, `deploy-auth.server.ts`.

Worker (repo root, not inside the service folder): `worker/deploy-worker.ts`, `worker/deploy-smart-detect.ts`, `worker/git-auth-helpers.ts`, `worker/proxy-manager.ts`. Schema: `src/db/deploy-schema.ts`.

Routes: `/deploy`, `/deploy/new`, `/deployments`, `/domains`, `/projects/$id`. APIs: `api/deploy/**`.

### `gateway/` (6) — API gateway portal (currently disabled)

`SparrowxApiGatewayPortal.tsx`, `LiveWebhookDispatcherManager.tsx`, `ClientIntegrationModal.tsx`, `client-sdk-generator.ts`, `developer-connection.ts`, `gateway-api.server.ts`.

Route: `/gateway`. APIs: `api/gateway/keys.ts`, `api/gateway/v1.ts`. Keep `api.sparrowx.net` headless, default-deny, `*.sparrowx.net` CORS only.

### `database/` (8) — Cloud DB studio (currently disabled)

`SovereignDatabaseStudio.tsx`, `studio-sql.ts`, `tenant-database.ts`, `supabase.ts`, `db.server.ts`, `db-auth.server.ts`, `pg-provisioner.server.ts`, `sparrowx-db-plans.ts`.

Route: `/db`. APIs: `api/db/{health,lifecycle,provision,query,realtime,summary}.ts`.

### `drop/` (3) — file transfer

`SparrowxDropEngine.tsx`, `drop-plans.ts`, `torrent-upload.ts`.

Routes: `/drop`, `/f`, `/f/$id`.

### `support/` (17) — chat, Rowie, errors

`RowieSupportAssistant.tsx`, `RowieMascot3D.tsx`, `human-support-chat.server.ts`, `error-registry.ts`, `error-capture.ts`, `ServiceDisabledNotice.tsx`, `WhatsAppPlansToaster.tsx`.

Route: `/errors`. API: `api/support/live-chat.ts`. Docs page: `routes/docs/errors.tsx`.

### `ai/` (3) — AI runtime

`SparrowxAiBrainCenter.tsx`, `sparrowx-ai-brain.ts`, `ai-queue.server.ts`. No dedicated page prefix; BullMQ worker is an `update.sh` hook (`ai-runtime-worker`).

## Routes

Pages (`src/routes/*.tsx`):

| File | URL |
| --- | --- |
| `index.tsx` | `/` |
| `login.tsx` | `/login` |
| `story.tsx` `terms.tsx` `privacy.tsx` `refund.tsx` `contact.tsx` | legal / story / contact |
| `security.tsx` | `/security` |
| `billing.tsx` `usage.tsx` | billing and usage |
| `infra.index.tsx` `infra.configure.tsx` `infra.dashboard.tsx` | `/infra` … |
| `game.index.tsx` `game.dashboard.tsx` `game.panel-launch.tsx` `free-hosting.tsx` | game hosting |
| `deploy.tsx` `deploy.new.tsx` `deployments.tsx` `domains.tsx` `projects.$id.tsx` | deploy |
| `db.tsx` | `/db` |
| `gateway.tsx` | `/gateway` |
| `drop.tsx` `f.index.tsx` `f.$id.tsx` | drop / public file links |
| `guides.index.tsx` `guides.$slug.tsx` | `/guides` |
| `errors.tsx` | `/errors` |
| `docs/index.tsx` `docs/$service.tsx` `docs/errors.tsx` | `/docs` |

API tree (`src/routes/api/`, 70 handlers):

```
admin/          coins, free-hosting, members, promos, ptero-security
auth/           discord|github|google (login + callback), master-sso, verify-email, netsec-admin-check
billing/        dashboard, invoices, services, tickets
client/         entitlements, overview
client-protect/ generate, heartbeat
db/             health, lifecycle, provision, query, realtime, summary
deploy/         projects, deployments (+ stream), domains, github.repos, site, usage, internal.ask
free-hosting/   credentials, provision, status, renew/$serverId
game/           diagnostics, eggs-catalog, panel-sso
gateway/        keys, v1
health/         self-care
infra/          diagnostics, ip-pool, latency-probe, network-pulse, os-options
                proxmox/verify
                servers/{index,action,backup,console,metrics,provision}
pay/            order, verify, wallet, upi-ingest
public/razorpay/webhook
support/        live-chat
system/         backbone, config-status
telemetry/      discord
webhooks/       github
edge-verify.ts
```

## Data and schema

- `supabase/schema.sql` — Supabase schema.
- `database/migrations/` — `001_sparrowx_schema.sql`, PostgREST role hardening.
- `drizzle/0001_sparrowx_deploy_init.sql` plus `drizzle.config.ts` — Deploy Drizzle migration.
- `src/db/deploy-schema.ts`, `src/db/deploy-db.server.ts`.
- `init-scripts/01-init-schema.sql`, `init-scripts/02-multi-db-blueprint.sh`.
- `ovh/schema.sql`, `ovh/migrate-from-supabase.mjs`.

Commands: `npm run db:generate`, `npm run db:migrate` (`drizzle-kit push`), `npm run db:seed`.

## Deploy, edge, and host scripts

Docker Compose: `docker-compose.yml`, `docker-compose.prod.yml`, `docker-compose.ovh.yml` (project name `sparrowxdbs`, network `sparrowx_net`), `docker-compose.sparrowx.yml`, `docker-compose.standalone.yml`, `docker-compose.traefik.yml`. Also `Dockerfile`, `Caddyfile`, `traefik/traefik.yml`.

OVH / VPS app host (`ovh/`): `node-server.mjs` (`npm run start:ovh`), `nginx.conf`, `update.sh`, `fix.sh`, `manage-db.sh`, `setup-ovh-ubuntu.sh`, `ptero-eggs-sync.sh`, `sparrowx-sso.php`.

Root operators (also mirrored under `public/` where they are served over HTTPS): `setup.sh`, `update.sh`, `fix.sh`, `verification.sh`. Docs for the curl one-liners are in [README.md](README.md).

`deploy/`: DDoS/XDP (`ddos-setup.sh`, `xdp/`), SMTP (`smtp-setup.sh`), backups (`backup-all-dbs.sh`, `sparrowx-backup-agent.sh`), Paymenter, NOC (`sparrowx-noc.py`), secrets vault, Pterodactyl branding.

`scripts/`: service switch, OVH/Proxmox/WireGuard helpers, `seed-deploy.ts`, coins/admin/keeper shells. Do not treat the `*.cjs` codemods as runtime.

`infra-backup/`: backup vault README only in git. Archives are gitignored.

`docs/`: `SPARROWX_DUAL_PLATFORM_SETUP.md`, `SPARROWX_TECHNICAL_STAFF_MANUAL.md`.

`design-system/sparrowx/MASTER.md`: brand tokens. Logos in the app must be `public/sparrowx-logo.png` or `public/logos/sparrowx-*.png`.

## Sibling projects

- `sbs/` — separate Guard/DDoS panel (Express + its own frontend). README, CLI, and agent installer live here. It is not the TanStack app.
- `sparrowx-reels/` — Remotion project for video. Own `package.json` and `remotion.config.ts`.

## Tests

`src/test/` is Vitest (`npm run test`). `setup.ts` is the harness. Coverage clusters:

- Auth and sessions: `auth-session-recovery`, `master-sso-connection`, `discord-oauth-guild-join`, `client-protect-and-google-oauth`, `email-verification-smtp`, `login-page-branding`
- Infra and OVH: `cloud-infra-and-3d`, `infra-maintainer`, `infra-rbac-isolation`, `infra-telemetry-and-password-reset`, `ovh-ip-pool-and-autodeploy`, `ovh-ip-auto-drain`, `sparrowx-latency-and-regions`
- Game and Pterodactyl: `game-landing`, `game-portal-auth-sso`, `free-hosting-and-ptero-security`, `ptero-admin-sync`, `ptero-egg-autodiscovery`, `egg-smart-plans`
- Billing: `sparrowx-pay-gateway`, `billing-credits`, `paymenter-engine-and-dashboards`, `verified-ledger`, `sparrowx-wallet-coins-and-mascot`
- Security: `edge-waf`, `security-soc-engine`, `security-audit-2026`, `owasp-security-hardening`, `xdp-ddos-layer`, `tenant-security-and-routing`, `virus-file-scanner`, `deep-domain-scanner-and-ai`
- Database and deploy: `cloud-db-studio-real-postgres`, `db-api-production-hardening`, `sparrowx-deploy-platform`, `deploy-github-clone-auth`, `deploy-smart-detect`
- Platform: `seo-readiness`, `seo-profiles`, `cookie-consent-and-session`, `route-autocorrect`, `service-switchboard`, `app-routing`, `root-render`

## Commands

```sh
npm run dev          # Vite dev server
npm run build        # production build
npm run preview
npm run test         # vitest run
npm run test:watch
npm run lint
npm run format
npx tsc --noEmit
npm run worker:deploy
npm run start:ovh    # node ovh/node-server.mjs
```

## Do not treat as source

`node_modules/`, `.output/`, `.wrangler/`, `logs/`, `src/routeTree.gen.ts`, `sparrowx-reels/build/`, `sparrowx-reels/out/`, `sbs/scratch/`, `infra-backup/*.tar.gz`. `.env`, `.env.local`, and `deploy/secrets.vault.enc` stay out of commits. `.env.example` is the template.
