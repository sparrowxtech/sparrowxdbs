# SparrowX Infra Backup Vault (`infra-backup/`)

This folder stores the live, self-contained SparrowX infrastructure backup archive maintained automatically every **5 seconds** by `sparrowx-backup-agent.service` (`sparrowx-backup`).

> **Note:** Archive files (`*.tar.gz`, `live-state/`, `history/`, `imported/`, `STATUS.json`) are excluded in `.gitignore` so multi-GB user data and secrets are **never pushed to GitHub**.

## What Is Automatically Backed Up (Every 5s Delta-Check)

- **PostgreSQL 16 Full Cluster** (`cluster_dumpall.sql.gz`): ALL users, accounts, password hashes, wallets, billing, Shield WAF policies, NetSec accounts/rules, and tenant databases.
- **App Persistent Data & File Vault** (`sparrowx_appdata` Docker volume + `data/` + `/opt/sparrowx-netsec/storage`).
- **Environment & Secrets**: `.env`, `/etc/sparrowx/cf.env` (Cloudflare API token), `/etc/sparrowx/app.env`, NetSec `.env`, Pterodactyl credentials.
- **SSL & DKIM**: `/etc/letsencrypt`, `ovh/ssl`, `ovh/dkim`.
- **Pterodactyl Panel & MariaDB** (if installed): full MariaDB dump, `/var/www/pterodactyl/.env`, Wings config.

## Zero-Data-Loss Migration to a New VPS

1. **Download ONE file from your old VPS:**
   ```bash
   scp root@OLD_VPS_IP:/opt/sparrowxdbs/infra-backup/sparrowx-infra-latest.tar.gz ./
   ```
2. **Upload it to your new VPS** into `/opt/sparrowxdbs/infra-backup/` (or `/root/infra-backup/` or `/root/`):
   ```bash
   ssh root@NEW_VPS_IP "mkdir -p /opt/sparrowxdbs/infra-backup"
   scp ./sparrowx-infra-latest.tar.gz root@NEW_VPS_IP:/opt/sparrowxdbs/infra-backup/
   ```
3. **Run the single-command installer on the new VPS:**
   ```bash
   curl -sSL https://raw.githubusercontent.com/sparrowxtech/sparrowxdbs/main/setup.sh | sudo bash
   ```
   `setup.sh` automatically detects `sparrowx-infra-latest.tar.gz`, restores all secrets, Cloudflare token, SSL, databases, users, accounts, and files, updates Cloudflare DNS to the new VPS IPv4, and starts the 5-second backup agent on the new VPS!

## Useful Backup Agent Commands

- `sudo sparrowx-backup status` — Live 5-second daemon health, last snapshot time, user/DB counts, archive size & path
- `sudo sparrowx-backup now` — Force an immediate full backup archive right now
- `sudo sparrowx-backup install-daemon` — Install/enable `sparrowx-backup-agent.service`
- `sudo sparrowx-backup restore /path/to/sparrowx-infra-latest.tar.gz` — Manually restore an archive onto this server
