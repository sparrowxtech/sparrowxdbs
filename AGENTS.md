- Keep SparrowX's dashboard and in-page navigation in the root route until separate navigation destinations have complete pages, so the starter remains usable without dead-end links.
- Always use official SparrowX logo assets (`/sparrowx-logo.png` or `/logos/sparrowx-*.png`) for all SparrowX headers, navbars, drawers, and brand marks; never use placeholder triangle SVGs or generic geometric icons in place of the SparrowX logo.
- Never use AI-slop eyebrow capsules/pills (tinted `rounded-full` badges with `Sparkles` icons above headings); use clean, plain typographic labels instead.

## Live Server Sync (vps-c0c86349 /opt/sparrowx)
- **GitHub OAuth (`sparrowxtech`):** Client ID is `Iv23li6d6oK77NEvShVT`. Callback URL is `https://sparrowx.net/api/auth/github/callback`. `.env` on the VPS already sets `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_CALLBACK_URL`, and `GITHUB_REDIRECT_URI` (never overwrite or commit `.env` secrets).
- **Docker / Symlink Rule:** `/opt/sparrowx` is a symlink on the VPS. NEVER run `docker compose down -v`, delete `sparrowx-postgres`, or recreate DB volumes; always preserve existing `sparrowx_net` and live PostgreSQL volumes.
- **Proxmox Telemetry:** Real Proxmox host node name is `spa`, while the UI region label is `sg-sin`. Always pass the real node name (`spa`) to `/api2/json/nodes/{node}/qemu/{vmid}/status/current`.
- **API Security (`api.sparrowx.net`):** Keep headless, default-deny auth, strict `*.sparrowx.net` CORS (no `*`), Redis rate limiting, and sanitized production errors.
- **Full Handoff Spec:** Read `SERVER_SYNC.md` for live server sync details and completed remediations.
