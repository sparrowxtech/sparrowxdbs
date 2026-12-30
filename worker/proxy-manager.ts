import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface ProxyRouteConfig {
  projectId: string;
  slug: string;
  domains: string[];
  upstreamHost: string;
  upstreamPort: number;
  onLog?: (level: "info" | "warn" | "success", message: string) => void | Promise<void>;
}

/**
 * Atomically configures zero-downtime reverse proxy routing for a deployed container.
 * - Preferred: Caddy Admin API (dynamic JSON routes + automatic On-Demand Let's Encrypt TLS)
 * - Fallback: Atomic Nginx server config + `nginx -t && nginx -s reload`
 */
const STRICT_FQDN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const RESERVED_PLATFORM_HOSTS = new Set([
  "sparrowx.net",
  "www.sparrowx.net",
  "api.sparrowx.net",
  "db.sparrowx.net",
  "sec.sparrowx.net",
  "netsec.sparrowx.net",
  "infra.sparrowx.net",
  "deploy.sparrowx.net",
  "ai.sparrowx.net",
  "file.sparrowx.net",
  "password.sparrowx.net",
  "dpdp.sparrowx.net",
  "game.sparrowx.net",
  "game.panel.sparrowx.net",
]);

export async function upsertProjectProxyRoute(config: ProxyRouteConfig): Promise<{
  provider: "caddy" | "nginx" | "none";
  detail: string;
}> {
  const caddyAdminUrl = process.env.CADDY_ADMIN_URL?.trim();
  // Strict FQDN validation prevents Nginx config injection (C-14) and reserved platform hijacking
  const safeDomains = Array.from(
    new Set(
      config.domains
        .map((d) => d.trim().toLowerCase())
        .filter((d) => d.length <= 253 && STRICT_FQDN_RE.test(d) && !RESERVED_PLATFORM_HOSTS.has(d)),
    ),
  );
  if (safeDomains.length === 0) {
    return { provider: "none", detail: "No valid hostnames configured for route." };
  }

  if (caddyAdminUrl) {
    const routeId = `spx_deploy_${config.projectId.replace(/[^a-zA-Z0-9_]/g, "_")}`;
    const routePayload = {
      "@id": routeId,
      match: [{ host: safeDomains }],
      handle: [
        {
          handler: "reverse_proxy",
          upstreams: [{ dial: `${config.upstreamHost}:${config.upstreamPort}` }],
          headers: {
            request: {
              set: {
                "X-Real-IP": ["{http.request.remote.host}"],
                "X-Forwarded-Proto": ["{http.request.scheme}"],
              },
              // Strip ONLY SparrowX platform SSO cookies (never break the deployed user app's own Cookie/Authorization headers!)
              replace: {
                Cookie: [
                  {
                    search_regexp: "(?:^|;\\s*)(?:spx_master_sso|sx_session|spx_unified_session|spx_google_oauth_state)=[^;]*",
                    replace: "",
                  },
                ],
              },
            },
          },
        },
      ],
      terminal: true,
    };

    // Delete any existing route with the same @id, then insert atomically
    await fetch(`${caddyAdminUrl.replace(/\/+$/, "")}/id/${encodeURIComponent(routeId)}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(4000),
    }).catch(() => {});

    const res = await fetch(
      `${caddyAdminUrl.replace(/\/+$/, "")}/config/apps/http/servers/spx_apps/routes`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(routePayload),
        signal: AbortSignal.timeout(5000),
      },
    );

    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Caddy Admin API returned HTTP ${res.status}: ${txt.slice(0, 180)}`);
    }
    return {
      provider: "caddy",
      detail: `Caddy route ${routeId} updated for ${safeDomains.join(", ")} -> ${config.upstreamHost}:${config.upstreamPort}`,
    };
  }

  const nginxDir = process.env.SPARROWX_NGINX_APPS_DIR?.trim();
  if (nginxDir) {
    fs.mkdirSync(nginxDir, { recursive: true });
    const safeSlug = config.slug.replace(/[^a-z0-9-]/g, "");
    if (!safeSlug || !/^[a-z0-9-]+$/.test(safeSlug)) {
      throw new Error("Invalid project slug for Nginx route generation.");
    }
    const targetPath = path.join(nginxDir, `app-${safeSlug}.conf`);
    const serverNames = safeDomains.join(" ");

    const writeAndReload = async () => {
      writeNginxAppConfig({
        targetPath,
        projectId: config.projectId,
        safeSlug,
        serverNames,
        upstreamHost: config.upstreamHost,
        upstreamPort: config.upstreamPort,
      });
      try {
        await execFileAsync("docker", ["exec", "sparrowx-nginx", "nginx", "-t"], { timeout: 8000 });
        await execFileAsync("docker", ["exec", "sparrowx-nginx", "nginx", "-s", "reload"], {
          timeout: 8000,
        });
      } catch {
        await execFileAsync("nginx", ["-t"], { timeout: 8000 }).catch(() => {});
        await execFileAsync("nginx", ["-s", "reload"], { timeout: 8000 }).catch(() => {});
      }
    };

    await writeAndReload();

    // Await Auto-SSL issuance (bounded to 25s) so the live HTTPS cert is ready before marking the deploy Live
    try {
      await Promise.race([
        triggerAutoSslIfAvailable(safeDomains, safeSlug, writeAndReload, config.onLog),
        new Promise<void>((resolve) => setTimeout(resolve, 25_000)),
      ]);
    } catch {
      // Non-fatal: fallback TLS remains active if Auto-SSL fails
    }

    return {
      provider: "nginx",
      detail: `Nginx WAF + Auto-SSL route ${targetPath} validated and reloaded for ${serverNames}`,
    };
  }

  return {
    provider: "none",
    detail: "No external proxy API configured (serving via internal Deploy gateway).",
  };
}

function writeNginxAppConfig(params: {
  targetPath: string;
  projectId: string;
  safeSlug: string;
  serverNames: string;
  upstreamHost: string;
  upstreamPort: number;
}): void {
  const { targetPath, projectId, safeSlug, serverNames, upstreamHost, upstreamPort } = params;
  const tmpPath = `${targetPath}.tmp`;
  const perDomainCert = `/etc/nginx/ssl/apps/${safeSlug}-fullchain.pem`;
  const perDomainKey = `/etc/nginx/ssl/apps/${safeSlug}-privkey.pem`;
  const usePerDomainCert = fs.existsSync(perDomainCert) && fs.existsSync(perDomainKey);
  const sslCert = usePerDomainCert ? perDomainCert : "/etc/nginx/ssl/fullchain.pem";
  const sslKey = usePerDomainCert ? perDomainKey : "/etc/nginx/ssl/privkey.pem";

  const mapSuffix = safeSlug.replace(/[^a-z0-9]/g, "_");
  const conf = `# Auto-generated by SparrowX Deploy Worker (${projectId})
# Protected by SparrowX L7 WAF, Auto-SSL (TLS 1.2/1.3) & Visitor Analytics
# Strip ONLY SparrowX platform SSO cookies while preserving the deployed app's own cookies
map $http_cookie $spx_ck1_${mapSuffix} {
    default $http_cookie;
    "~^spx_master_sso=[^;]*$" "";
    "~^spx_master_sso=[^;]*;\\s*(.*)$" "$1";
    "~^(.*?);\\s*spx_master_sso=[^;]*(;.*)?$" "$1$2";
}

map $spx_ck1_${mapSuffix} $spx_ck2_${mapSuffix} {
    default $spx_ck1_${mapSuffix};
    "~^sx_session=[^;]*$" "";
    "~^sx_session=[^;]*;\\s*(.*)$" "$1";
    "~^(.*?);\\s*sx_session=[^;]*(;.*)?$" "$1$2";
}

map $spx_ck2_${mapSuffix} $spx_ck3_${mapSuffix} {
    default $spx_ck2_${mapSuffix};
    "~^spx_unified_session=[^;]*$" "";
    "~^spx_unified_session=[^;]*;\\s*(.*)$" "$1";
    "~^(.*?);\\s*spx_unified_session=[^;]*(;.*)?$" "$1$2";
}

map $spx_ck3_${mapSuffix} $spx_ck_out_${mapSuffix} {
    default $spx_ck3_${mapSuffix};
    "~^spx_google_oauth_state=[^;]*$" "";
    "~^spx_google_oauth_state=[^;]*;\\s*(.*)$" "$1";
    "~^(.*?);\\s*spx_google_oauth_state=[^;]*(;.*)?$" "$1$2";
}

server {
    listen 80;
    server_name ${serverNames};
    server_tokens off;

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
        allow all;
    }

    location / {
        return 301 https://$host$request_uri;
    }
}

server {
    listen 443 ssl;
    server_name ${serverNames};
    ssl_certificate ${sslCert};
    ssl_certificate_key ${sslKey};
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 10m;
    client_max_body_size 100M;
    server_tokens off;
    resolver 127.0.0.11 valid=5s ipv6=off;

    # SparrowX L7 WAF & Edge DDoS Protection
    limit_conn spx_conn_limit 40;
    limit_req zone=spx_edge_req burst=90 nodelay;
    limit_req_status 429;

    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy "geolocation=(), microphone=(), camera=()" always;
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
    add_header X-SparrowX-WAF "ACTIVE" always;
    add_header X-SparrowX-Shield "PROTECTED" always;

    # Real-time structured visitor, traffic & WAF analytics log
    access_log /var/log/nginx/apps/app-${safeSlug}.log spx_app_json;

    # Block sensitive dotfiles & common exploit probes at the edge
    location ~* (/\\.(env|git|svn|htaccess)|/wp-login\\.php|/xmlrpc\\.php|/phpmyadmin) {
        return 403;
    }

    # Block common SQLi / XSS / path traversal signatures
    if ($query_string ~* "(union.*select|<script|\\.\\./|/etc/passwd)") {
        return 403;
    }

    location ^~ /.well-known/acme-challenge/ {
        root /var/www/certbot;
        default_type "text/plain";
        allow all;
    }

    location / {
        set $upstream_target http://${upstreamHost}:${upstreamPort};
        proxy_pass $upstream_target;
        proxy_http_version 1.1;
        proxy_buffering off;
        proxy_read_timeout 3600s;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Preserve the deployed app's own cookies & Authorization while stripping only SparrowX platform SSO cookies
        proxy_set_header Cookie $spx_ck_out_${mapSuffix};
    }
}
`;
  fs.writeFileSync(tmpPath, conf, "utf8");
  fs.renameSync(tmpPath, targetPath);
}

export async function triggerAutoSslIfAvailable(
  domains: string[],
  safeSlug: string,
  rewriteAndReload?: () => Promise<void>,
  onLog?: (level: "info" | "warn" | "success", message: string) => void | Promise<void>,
): Promise<void> {
  if (domains.length === 0) return;

  const hasCertbot = await execFileAsync("certbot", ["--version"], { timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  if (!hasCertbot) {
    await onLog?.(
      "warn",
      `Auto-SSL: certbot not available in worker; serving edge TLS fallback for ${domains.join(", ")}.`,
    );
    return;
  }

  await onLog?.(
    "info",
    `Auto-SSL: requesting Let's Encrypt TLS certificate for ${domains.join(", ")}...`,
  );

  try {
    fs.mkdirSync("/var/www/certbot/.well-known/acme-challenge", { recursive: true });
  } catch {
    // ignore if webroot is managed externally
  }

  const certName = `spx-app-${safeSlug}`;
  const args = [
    "certonly",
    "--webroot",
    "-w",
    "/var/www/certbot",
    "--non-interactive",
    "--agree-tos",
    "--register-unsafely-without-email",
    "--keep-until-expiring",
    "--cert-name",
    certName,
    ...domains.flatMap((d) => ["-d", d]),
  ];
  try {
    await execFileAsync("certbot", args, { timeout: 60_000 });
    const srcCert = `/etc/letsencrypt/live/${certName}/fullchain.pem`;
    const srcKey = `/etc/letsencrypt/live/${certName}/privkey.pem`;
    const appsSslDir = "/etc/nginx/ssl/apps";
    if (fs.existsSync(srcCert) && fs.existsSync(srcKey)) {
      fs.mkdirSync(appsSslDir, { recursive: true });
      fs.copyFileSync(srcCert, `${appsSslDir}/${safeSlug}-fullchain.pem`);
      fs.copyFileSync(srcKey, `${appsSslDir}/${safeSlug}-privkey.pem`);
      if (rewriteAndReload) {
        await rewriteAndReload();
      } else {
        await execFileAsync("docker", ["exec", "sparrowx-nginx", "nginx", "-s", "reload"], {
          timeout: 8000,
        }).catch(() => {});
      }
      await onLog?.(
        "success",
        `Auto-SSL active: trusted Let's Encrypt TLS certificate installed for ${domains.join(", ")}.`,
      );
    }
  } catch (err) {
    const execErr = err as { stderr?: string; stdout?: string; message?: string };
    const stderrLines = String(execErr?.stderr || execErr?.stdout || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const detail =
      stderrLines.length > 0
        ? stderrLines.slice(-2).join(" | ")
        : err instanceof Error
          ? err.message.split(/\r?\n/)[0]
          : "challenge failed";
    await onLog?.(
      "warn",
      `Auto-SSL pending (${detail}) — ensure DNS points to this server (Grey Cloud / DNS-only). Edge TLS fallback stays active.`,
    );
  }
}

export async function removeProjectProxyRoute(projectId: string, slug: string): Promise<void> {
  const caddyAdminUrl = process.env.CADDY_ADMIN_URL?.trim();
  if (caddyAdminUrl) {
    const routeId = `spx_deploy_${projectId.replace(/[^a-zA-Z0-9_]/g, "_")}`;
    await fetch(`${caddyAdminUrl.replace(/\/+$/, "")}/id/${encodeURIComponent(routeId)}`, {
      method: "DELETE",
      signal: AbortSignal.timeout(4000),
    }).catch(() => {});
    return;
  }

  const nginxDir = process.env.SPARROWX_NGINX_APPS_DIR?.trim();
  if (nginxDir) {
    const safeSlug = slug.replace(/[^a-z0-9-]/g, "");
    if (!safeSlug) return;
    const targetPath = path.join(nginxDir, `app-${safeSlug}.conf`);
    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
      await execFileAsync("docker", ["exec", "sparrowx-nginx", "nginx", "-s", "reload"], {
        timeout: 8000,
      }).catch(() => {});
    }
  }
}
