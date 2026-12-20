# SparrowX Server Sync & Remediation Log

## A. State Synced From Live VPS (`vps-c0c86349` / `/opt/sparrowx`)
1. **GitHub App (`sparrowxtech`)**:
   - Client ID: `Iv23li6d6oK77NEvShVT`
   - Callback / Redirect URI: `https://sparrowx.net/api/auth/github/callback`
2. **VPS `.env` (`/opt/sparrowx/.env`)**:
   - Backed up to `.env.bak.<timestamp>`.
   - Sets `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` (server-only, never committed), `GITHUB_CALLBACK_URL`, and `GITHUB_REDIRECT_URI`.
3. **VPS Docker Symlink (`/opt/sparrowx`)**:
   - `/opt/sparrowx` is a symlink on the VPS; invoking Compose without an explicit project name previously inferred `sparrowx`, conflicted with `sparrowx-postgres`, and spawned empty duplicate volumes (`sparrowx_sparrowx_*`).
   - **Rule:** Never run `docker compose down -v`, delete `sparrowx-postgres`, or recreate live PostgreSQL volumes.
4. **Proxmox Node vs Display Region**:
   - Real Proxmox node hostname: `spa`.
   - UI display region label: `sg-sin`.
   - All `/api2/json/nodes/{node}/qemu/{vmid}/...` calls must use the real node hostname (`spa`).

## B. Code Fixes Applied in Repository
1. **GitHub OAuth Token Exchange** (`src/lib/server/config.server.ts`, `src/routes/api/auth/github/callback.ts`, `.env.example`):
   - `resolveCanonicalGithubRedirectUri` now reads both `GITHUB_REDIRECT_URI` and `GITHUB_CALLBACK_URL` before defaulting to `https://sparrowx.net/api/auth/github/callback` for `*.sparrowx.net`.
   - Logs sanitized GitHub `error` / `error_description` (secret-stripped) and surfaces safe error codes (e.g. `redirect_uri_mismatch`, `bad_verification_code`, `incorrect_client_credentials`) on missing access token.
2. **Docker Compose Symlink Protection** (`docker-compose.ovh.yml`):
   - Added top-level `name: ${COMPOSE_PROJECT_NAME:-sparrowxdbs}` while keeping `networks.sparrowx_net.name: sparrowx_net` and preserving existing live volumes.
3. **Proxmox Live Telemetry & Node Resolution** (`src/lib/server/proxmox.server.ts`):
   - Added `resolveRealProxmoxNode(candidateNode, fallbackNode)` to reject UI region labels (`sg-sin`, `in-bom`, `de-fra`, `us-east`, `cloud`, `ryzen-manual-queue`) and always target the real Proxmox node hostname (e.g., `spa`).
   - `listManagedInfraServers` retries against the discovered online cluster node if `GET /nodes/{node}/qemu` fails, hydrates live VM metrics via `/nodes/{node}/qemu/{vmid}/status/current` for running VMs when summary metrics are missing/zero, and logs API errors clearly instead of silently swallowing them.
4. **Edge Proxy & API Hardening** (`ovh/nginx.conf`):
   - Preserves `server_tokens off`, strict first-party `*.sparrowx.net` `$spx_cors_origin`, and `X-XSS-Protection "0"`.
   - Blocks public access to `/debug`, `/test`, `/metrics`, `/swagger`, `/openapi`, and `/internal` with `404`.
   - Adds explicit `proxy_connect_timeout 10s`, `proxy_send_timeout 30s`, and `proxy_read_timeout 60s`.
   - Previous full-stack audit fixes (`d9f8927`) already enforce default-deny auth, SHA-256 hashed scoped Gateway keys with constant-time compare, strict JWT verification, rate limiting, SSRF blocklists, and sanitized error handling.

## C. VPS Pull & Safe Deploy Command (resolving local `ovh/nginx.conf` conflict)
```bash
cd /opt/sparrowxdbs && git diff ovh/nginx.conf > /root/nginx-local-backup.patch && git checkout -- ovh/nginx.conf && git pull && sudo bash update.sh --non-interactive
```
