# SparrowX Workspace Index

Quick map for navigating the repository. Generated output, dependencies, logs, and local scratch folders are intentionally omitted.

## Start here

- [README.md](README.md) — product overview, stack, local setup, quality commands, and deployment script references.
- [AGENTS.md](AGENTS.md) — repository-specific development constraints, including root-route navigation and official logo usage.
- [package.json](package.json) — npm scripts and dependencies.
- [vite.config.ts](vite.config.ts) — Vite and TanStack Start build configuration.

## Application source (`src/`)

- `services/` — domain-isolated service modules (`ai`, `auth`, `billing`, `database`, `deploy`, `drop`, `game`, `gateway`, `infra`, `platform`, `security`, `support`), each organized into `components/`, `lib/`, and `server/`. See [src/services/README.md](src/services/README.md) for the full map.
- `routes/` — TanStack file-based pages and API endpoints. `index.tsx` is the root landing/dashboard route; `routeTree.gen.ts` is generated routing metadata.
- `components/ui/` — shared Radix/shadcn UI primitives used across services.
- `lib/` — `utils.ts` (shared styling helper) and `migrated-seed.json` (seed snapshot referenced by `Dockerfile` and `ovh/migrate-from-supabase.mjs`).
- `hooks/` — shared React hooks.
- `db/` — database deployment schema and server helpers (`deploy-schema.ts`, `deploy-db.server.ts`).
- `assets/` — source assets imported by the app.
- `test/` — Vitest tests and test setup.
- `styles.css` — global styles.
- `router.tsx` — TanStack router creation and query client setup.
- `start.ts` — TanStack Start middleware configuration, including error handling and CSRF protection.
- `server.ts` — custom server entry, request handling, security controls, and server integrations.

## Routes at a glance

Top-level route files cover the landing page, authentication, legal and security pages, database, deployment, infrastructure, game hosting, domains, keys, gateway, usage, file transfer, and Shield. Nested `routes/api/` files implement API endpoints (including system, telemetry, support, webhooks, and Shield APIs). `routes/docs/` contains service documentation routes. Check `src/routes/README.md` for route-specific notes.

Keep dashboard and in-page navigation in the root route until destinations have complete pages; avoid dead-end links.

## Data, infrastructure, and deployment

- `supabase/schema.sql` — Supabase schema definition.
- `database/`, `drizzle/`, `init-scripts/`, `data/` — database setup, migrations/configuration, initialization scripts, and project data.
- `deploy/`, `ovh/`, `worker/`, `traefik/`, `infra-backup/` — deployment tooling, OVH integration, worker, proxy configuration, and infrastructure backup material.
- `public/` — static assets and public installer, updater, verification, and security scripts. Official SparrowX brand assets include `public/sparrowx-logo.png` and `public/logos/`.
- `scripts/` — repository maintenance and operational scripts.
- `docs/` — supplemental project documentation.
- `sparrowx-reels/` — separate media/reels project with its own README and package manifest.
- `sbs/` — bundled/supporting application or service files.

## Common commands

```sh
npm run dev       # start the local app
npm run build     # production build
npm run test      # run Vitest suite
npm run lint      # run ESLint
npx tsc --noEmit  # type check
```

## Repository notes

- SparrowX sovereign repository — do not rewrite published Git history on shared branches.
- Treat `src/routeTree.gen.ts` and build output as generated files; edit source routes/configuration instead.
- The checkout may contain local scratch material. This index does not enumerate `.agents/`, `.output/`, `.wrangler/`, `node_modules/`, `logs/`, or the root `data-test-pay/` folder.
