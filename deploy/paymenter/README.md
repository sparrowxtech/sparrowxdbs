# Official Paymenter Deployment (SparrowX)

Runs the **real upstream `ghcr.io/paymenter/paymenter:latest`** (PHP/Laravel + Filament Admin Panel, Extensions, Themes, Products, upstream CVE updates) side-by-side with SparrowX without touching `sparrowx-postgres` or any existing volumes.

## 1. Configure `.env`

```bash
cd /opt/sparrowx/deploy/paymenter
cp .env.example .env
# Edit .env with strong random passwords and APP_KEY:
#   echo "base64:$(openssl rand -base64 32)"
```

## 2. Start Official Paymenter

```bash
docker compose up -d
```

- Internal URL for SparrowX backend: `http://sparrowx-paymenter:80`
- Localhost bind for Nginx Proxy Manager: `http://127.0.0.1:8085`
- Point `billing.sparrowx.net` in Nginx Proxy Manager -> `127.0.0.1:8085` (enable SSL + Force SSL + WebSockets).

## 3. Create the First Admin Account

```bash
docker exec -it sparrowx-paymenter php artisan app:init
```

Then open **`https://billing.sparrowx.net/admin`** to access the official Paymenter Admin Panel (including **Extensions**, **Themes**, **Products**, **Invoices**, **Services**, **Tickets**, and **Users**).

## 4. Connect SparrowX to Official Paymenter

1. In `https://billing.sparrowx.net/admin` → **API Keys**, create an API key with billing permissions.
2. In your SparrowX `.env` (never commit secrets), add:
   ```env
   PAYMENTER_URL=http://sparrowx-paymenter:80
   PAYMENTER_API_KEY=your_generated_paymenter_api_key
   ```
3. Restart only the SparrowX app container (never run `docker compose down -v`).

SparrowX's `paymenter-engine.server.ts` will automatically detect `PAYMENTER_URL` + `PAYMENTER_API_KEY` and route `/api/billing/*` to the live Paymenter instance, reporting `source: "remote"` and `remoteConfigured: true` on `GET /api/billing/dashboard`.

## 5. Updating Official Paymenter (CVE / Security Patches)

```bash
cd /opt/sparrowx/deploy/paymenter
docker compose pull paymenter
docker compose up -d paymenter
docker exec -it sparrowx-paymenter php artisan migrate --force
```
