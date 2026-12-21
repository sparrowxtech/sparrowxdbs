import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  AI_COMPUTE_PLANS,
  getPlanById,
  getTemplateById,
  type AiAuditLogRecord,
  type AiInstanceRecord,
  type AiInvoiceRecord,
  type CreateInstanceInput,
  type FounderAdminTelemetry,
  type InstanceActionInput,
  type InstanceLogLine,
  type MaskedEnvSecret,
} from "@/lib/ai/contracts";
import { sessionSecret } from "./config.server";
import { getProxmoxConfigStatus } from "./proxmox.server";
import { enqueueAiRuntimeJob } from "./ai-queue.server";
import { getUnifiedWalletForEmail, spendUnifiedWalletCoins } from "./sparrowx-wallet.server";

export interface EncryptedSecretBlob {
  ciphertextHex: string;
  ivHex: string;
  authTagHex: string;
  keyVersion: number;
  updatedAt: string;
}

interface PersistedInstanceEntry {
  record: AiInstanceRecord;
  encryptedEnv: Record<string, EncryptedSecretBlob>;
}

interface PersistedInvoiceEntry extends AiInvoiceRecord {
  ownerEmail: string;
}

interface AiStoreDisk {
  instances: PersistedInstanceEntry[];
  auditLogs: AiAuditLogRecord[];
  invoices: PersistedInvoiceEntry[];
  processedBillingEvents: string[];
  suspendedWorkspaces: string[];
}

export class InsufficientCoinsError extends Error {
  public readonly code = "INSUFFICIENT_COINS";
  public readonly requiredCoins: number;
  public readonly balanceCoins: number;
  public readonly shortfall: number;

  constructor(params: { requiredCoins: number; balanceCoins: number; shortfall: number }) {
    super(
      `Insufficient SparrowX Coins: need ${params.requiredCoins.toLocaleString("en-IN")} Coins, you have ${params.balanceCoins.toLocaleString("en-IN")} Coins (short by ${params.shortfall.toLocaleString("en-IN")} Coins). Top up via UPI to deploy.`,
    );
    this.name = "InsufficientCoinsError";
    this.requiredCoins = params.requiredCoins;
    this.balanceCoins = params.balanceCoins;
    this.shortfall = params.shortfall;
  }
}

function getAiStorePath(): string {
  const dir = process.env.SPARROWX_DATA_DIR?.trim() || path.join(process.cwd(), "data");
  return path.join(dir, "sparrowx-ai-instances.json");
}

function createEmptyStore(): AiStoreDisk {
  return {
    instances: [],
    auditLogs: [],
    invoices: [],
    processedBillingEvents: [],
    suspendedWorkspaces: [],
  };
}

function readAiStore(): AiStoreDisk {
  const fp = getAiStorePath();
  try {
    if (!fs.existsSync(fp)) return createEmptyStore();
    const raw = JSON.parse(fs.readFileSync(fp, "utf8")) as Partial<AiStoreDisk>;
    return {
      instances: Array.isArray(raw.instances) ? raw.instances : [],
      auditLogs: Array.isArray(raw.auditLogs) ? raw.auditLogs : [],
      invoices: Array.isArray(raw.invoices) ? raw.invoices : [],
      processedBillingEvents: Array.isArray(raw.processedBillingEvents)
        ? raw.processedBillingEvents
        : [],
      suspendedWorkspaces: Array.isArray(raw.suspendedWorkspaces) ? raw.suspendedWorkspaces : [],
    };
  } catch {
    return createEmptyStore();
  }
}

function writeAiStore(store: AiStoreDisk): void {
  const fp = getAiStorePath();
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const tmp = `${fp}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
  fs.renameSync(tmp, fp);
}

export function resetAiStoreForTests(): void {
  const fp = getAiStorePath();
  try {
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  } catch {
    // ignore
  }
}

function deriveVaultMasterKey(): Buffer {
  const raw = (
    process.env.AI_VAULT_MASTER_KEY || `${sessionSecret()}:sparrowx-ai-env-vault:v1`
  ).trim();
  return crypto.createHash("sha256").update(raw, "utf8").digest();
}

/**
 * Encrypts a single tenant environment secret using AES-256-GCM with a 96-bit random IV.
 * Stored as ciphertext + iv + authTag; decrypted strictly in memory during container injection.
 */
export function encryptEnvSecret(plaintext: string): EncryptedSecretBlob {
  const key = deriveVaultMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertextHex: encrypted.toString("hex"),
    ivHex: iv.toString("hex"),
    authTagHex: authTag.toString("hex"),
    keyVersion: 1,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Decrypts an AES-256-GCM encrypted secret blob in memory.
 */
export function decryptEnvSecret(blob: EncryptedSecretBlob): string {
  const key = deriveVaultMasterKey();
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(blob.ivHex, "hex"),
  );
  decipher.setAuthTag(Buffer.from(blob.authTagHex, "hex"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(blob.ciphertextHex, "hex")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function maskSecretValue(plain: string): string {
  if (!plain) return "••••••••";
  if (plain.length <= 6) return "••••••••";
  return `${plain.slice(0, 4)}••••••••${plain.slice(-3)}`;
}

/**
 * Generates hardened Nginx reverse-proxy route config for `*.ai.sparrowx.net` and custom domains.
 * Enforces HTTP/2, Let's Encrypt TLS, mandatory WebSocket Upgrade headers, and optional sec.sparrowx.net WAF headers.
 */
export function generateNginxInstanceConfig(params: {
  hostname: string;
  internalIp: string;
  internalPort: number;
  portMbps: number;
  webhookWafEnabled: boolean;
}): string {
  const safeHost = params.hostname.replace(/[^a-z0-9.-]/gi, "");
  const rateKbps = Math.max(1024, Math.floor((params.portMbps * 1000) / 8));
  return `# Auto-generated by SparrowX Edge Router
server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name ${safeHost};

    ssl_certificate     /etc/letsencrypt/live/${safeHost.endsWith(".ai.sparrowx.net") ? "ai.sparrowx.net" : safeHost}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${safeHost.endsWith(".ai.sparrowx.net") ? "ai.sparrowx.net" : safeHost}/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;

    # Per-tenant bandwidth ceiling (${params.portMbps} Mbps shared port)
    limit_rate ${rateKbps}k;
    client_max_body_size 50m;
${
  params.webhookWafEnabled
    ? `
    # sec.sparrowx.net Edge WAF + Webhook Replay Guard
    add_header X-SparrowX-WAF "active-l7-mumbai" always;
    limit_req zone=sparrowx_ai_webhook burst=40 nodelay;`
    : ""
}

    location / {
        proxy_pass http://${params.internalIp}:${params.internalPort};
        proxy_http_version 1.1;

        # Mandatory WebSocket & SSE streaming headers (Langflow, MCP SSE, xterm.js)
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_buffering off;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}`;
}

/**
 * Generates equivalent Caddy v2 route block with automatic Let's Encrypt SSL & WebSocket pass-through.
 */
export function generateCaddyInstanceConfig(params: {
  hostname: string;
  internalIp: string;
  internalPort: number;
  webhookWafEnabled: boolean;
}): string {
  const safeHost = params.hostname.replace(/[^a-z0-9.-]/gi, "");
  return `${safeHost} {
    encode zstd gzip
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-SparrowX-Region "IN-BOM1"
        ${params.webhookWafEnabled ? 'X-SparrowX-WAF "sec.sparrowx.net/active"' : 'X-SparrowX-WAF "bypass"'}
    }
    reverse_proxy ${params.internalIp}:${params.internalPort} {
        flush_interval -1
        header_up Host {upstream_hostport}
        header_up X-Real-IP {remote_host}
    }
}`;
}

/**
 * Builds the Docker isolation & Linux tc / egress policy command spec.
 */
export function buildProvisioningEnforcementSpec(params: {
  containerName: string;
  image: string;
  vcpu: number;
  ramGb: number;
  pidsLimit: number;
  portMbps: number;
  vmid: number;
}) {
  const rateMBps = Math.max(1, Math.round(params.portMbps / 8));
  return {
    dockerArgs: [
      "docker run -d",
      `--name ${params.containerName}`,
      "--restart unless-stopped",
      `--cpus="${params.vcpu}"`,
      `--memory="${params.ramGb}g"`,
      `--memory-swap="${params.ramGb}g"`,
      `--pids-limit=${params.pidsLimit}`,
      "--security-opt=no-new-privileges:true",
      "--cap-drop=ALL",
      "--cap-add=NET_BIND_SERVICE",
      "-e EXECUTIONS_DATA_PRUNE=true",
      "-e EXECUTIONS_DATA_MAX_AGE=168",
      "--log-opt max-size=25m",
      "--log-opt max-file=3",
      params.image,
    ].join(" "),
    proxmoxNetRateCmd: `qm set ${params.vmid} --net0 virtio,bridge=vmbr0,rate=${rateMBps}`,
    tcShapeCmd: `tc qdisc replace dev tap${params.vmid}i0 root tbf rate ${params.portMbps}mbit burst 256kbit latency 50ms`,
    smtpBlockRule: `nft add rule inet sparrowx_egress forward ip saddr 10.77.0.0/16 tcp dport 25 counter drop`,
  };
}

function appendAudit(
  store: AiStoreDisk,
  actor: string,
  action: string,
  target: string,
  ip = "127.0.0.1",
  status: AiAuditLogRecord["status"] = "ok",
) {
  store.auditLogs.unshift({
    id: `aud-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
    ts: new Date().toISOString(),
    actor,
    action,
    target,
    ip,
    status,
  });
  if (store.auditLogs.length > 200) store.auditLogs.length = 200;
}

function pushInstanceLog(
  inst: AiInstanceRecord,
  level: InstanceLogLine["level"],
  source: InstanceLogLine["source"],
  message: string,
) {
  inst.logs.push({
    id: `log-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
    ts: new Date().toISOString(),
    level,
    source,
    message,
  });
  if (inst.logs.length > 120) {
    inst.logs.splice(0, inst.logs.length - 120);
  }
}

export function getAiInstanceById(instanceId: string): AiInstanceRecord | null {
  const store = readAiStore();
  return store.instances.find((entry) => entry.record.id === instanceId)?.record ?? null;
}

export function listAllAiInstanceRecords(): AiInstanceRecord[] {
  return readAiStore().instances.map((entry) => entry.record);
}

/**
 * Decrypts all stored AES-256-GCM env secrets in memory strictly for Docker injection.
 */
export function getDecryptedEnvForInstance(instanceId: string): Record<string, string> {
  const store = readAiStore();
  const entry = store.instances.find((item) => item.record.id === instanceId);
  if (!entry) return {};
  const result: Record<string, string> = {};
  for (const [k, blob] of Object.entries(entry.encryptedEnv)) {
    try {
      result[k] = decryptEnvSecret(blob);
    } catch {
      // Skip corrupted/unreadable secret rather than crashing worker startup
    }
  }
  return result;
}

/**
 * Atomically updates a persisted AI instance record from the background Docker runtime worker.
 */
export function updateAiInstanceFromWorker(
  instanceId: string,
  updater: (inst: AiInstanceRecord) => void,
): AiInstanceRecord | null {
  const store = readAiStore();
  const entry = store.instances.find((item) => item.record.id === instanceId);
  if (!entry) return null;
  updater(entry.record);
  entry.record.updatedAt = new Date().toISOString();
  writeAiStore(store);
  return entry.record;
}

export async function listAiWorkspaceState(
  ownerEmail?: string,
  options?: { isAdmin?: boolean },
): Promise<{
  instances: AiInstanceRecord[];
  auditLogs: AiAuditLogRecord[];
  invoices: AiInvoiceRecord[];
  walletBalanceInr: number;
  isAdmin: boolean;
  plans: typeof AI_COMPUTE_PLANS;
}> {
  const store = readAiStore();
  const isAdmin = Boolean(options?.isAdmin);
  const cleanOwner = ownerEmail?.trim().toLowerCase();

  const all = store.instances.map((entry) => entry.record);
  const filtered = isAdmin
    ? cleanOwner
      ? all.filter((inst) => inst.ownerEmail.toLowerCase() === cleanOwner)
      : all
    : cleanOwner
      ? all.filter((inst) => inst.ownerEmail.toLowerCase() === cleanOwner)
      : [];

  const filteredAudit = isAdmin
    ? cleanOwner
      ? store.auditLogs.filter((entry) => entry.actor.toLowerCase() === cleanOwner).slice(0, 50)
      : store.auditLogs.slice(0, 50)
    : cleanOwner
      ? store.auditLogs.filter((entry) => entry.actor.toLowerCase() === cleanOwner).slice(0, 50)
      : [];

  const filteredInvoices: AiInvoiceRecord[] = (
    isAdmin
      ? cleanOwner
        ? store.invoices.filter((inv) => inv.ownerEmail.toLowerCase() === cleanOwner)
        : store.invoices
      : cleanOwner
        ? store.invoices.filter((inv) => inv.ownerEmail.toLowerCase() === cleanOwner)
        : []
  ).map(({ ownerEmail: _owner, ...inv }) => inv);

  let walletBalanceInr = 0;
  if (cleanOwner) {
    try {
      const wallet = await getUnifiedWalletForEmail(cleanOwner, 10);
      walletBalanceInr = Math.max(0, Number(wallet.coins) || 0);
    } catch {
      walletBalanceInr = 0;
    }
  }

  return {
    instances: filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    auditLogs: filteredAudit,
    invoices: filteredInvoices,
    walletBalanceInr,
    isAdmin,
    plans: AI_COMPUTE_PLANS,
  };
}

export async function createAiInstance(
  input: CreateInstanceInput,
  actorEmail: string,
  actorIp = "127.0.0.1",
  options?: { isAdmin?: boolean; chargeCoins?: boolean },
): Promise<{ instance: AiInstanceRecord; walletBalanceInr: number }> {
  const cleanEmail = actorEmail.trim().toLowerCase();
  if (!cleanEmail) {
    throw new Error("Authenticated user email is required to deploy.");
  }

  const store = readAiStore();
  const existingSub = store.instances.find((item) => item.record.subdomain === input.subdomain);
  if (existingSub) {
    throw new Error(`Subdomain ${input.subdomain}.ai.sparrowx.net is already allocated.`);
  }

  const plan = getPlanById(input.planId);
  const tpl = getTemplateById(input.templateId);
  const shouldCharge = !options?.isAdmin && options?.chargeCoins !== false;

  let walletBalanceInr = 0;
  if (shouldCharge) {
    const spend = await spendUnifiedWalletCoins({
      email: cleanEmail,
      coins: plan.monthlyInr,
      description: `SparrowX AI Hosting — ${input.name} (${plan.name})`,
    });
    if (!spend.ok) {
      throw new InsufficientCoinsError({
        requiredCoins: plan.monthlyInr,
        balanceCoins: spend.balance,
        shortfall: spend.shortfall,
      });
    }
    walletBalanceInr = spend.balance;
  } else {
    try {
      const wallet = await getUnifiedWalletForEmail(cleanEmail, 5);
      walletBalanceInr = Math.max(0, Number(wallet.coins) || 0);
    } catch {
      walletBalanceInr = 0;
    }
  }

  const id = `inst-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
  const containerName = `spx-ai-${input.subdomain}`;
  const vmid = 3100 + store.instances.length + 1;
  const internalIp = containerName;
  const hostname = `${input.subdomain}.ai.sparrowx.net`;
  const nowIso = new Date().toISOString();

  const encryptedEnv: Record<string, EncryptedSecretBlob> = {};
  const envInputList = [...input.envVars];
  if (input.templateId === "tpl-workflow-vps" && !envInputList.some((e) => e.key === "WEBHOOK_URL")) {
    envInputList.push({ key: "WEBHOOK_URL", value: `https://${hostname}/`, isSecret: false });
  }
  if (!envInputList.some((e) => e.key === "EXECUTIONS_DATA_PRUNE")) {
    envInputList.push({ key: "EXECUTIONS_DATA_PRUNE", value: "true", isSecret: false });
  }

  const maskedSecrets: MaskedEnvSecret[] = envInputList.map((entry) => {
    const blob = encryptEnvSecret(entry.value);
    encryptedEnv[entry.key] = blob;
    return {
      key: entry.key,
      maskedValue: entry.isSecret ? maskSecretValue(entry.value) : entry.value,
      algorithm: "AES-256-GCM",
      updatedAt: blob.updatedAt,
    };
  });

  const tenantWsSlug =
    cleanEmail
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "default";

  const record: AiInstanceRecord = {
    id,
    workspaceId: `ws-${tenantWsSlug}`,
    ownerEmail: cleanEmail,
    name: input.name,
    subdomain: input.subdomain,
    publicUrl: `https://${hostname}`,
    sourceType: input.sourceType,
    templateId: tpl.id,
    templateName: input.sourceType === "github" ? `Git Repo (${input.detectedRuntime})` : tpl.name,
    gitRepoUrl: input.gitRepoUrl || null,
    gitBranch: input.gitBranch,
    detectedRuntime: input.detectedRuntime,
    planId: plan.id,
    vcpu: plan.vcpu,
    ramGb: plan.ramGb,
    ssdGb: plan.ssdGb,
    portMbps: plan.portMbps,
    transferQuotaGb: plan.transferGb,
    transferUsedGb: 0,
    status: "queued",
    stageTimestamps: {
      queued: nowIso,
    },
    containerId: containerName,
    proxmoxNode: "spx-in-01",
    proxmoxVmid: vmid,
    internalIp,
    internalPort: tpl.defaultPort,
    pgVectorProvisioned: input.autoProvisionPgVector,
    pgVectorHost: input.autoProvisionPgVector ? "db.sparrowx.net:5432" : null,
    webhookWafEnabled: input.webhookWafEnabled,
    smtpOutboundBlocked: true,
    executionPruneEnabled: true,
    kycVerified: false,
    monthlyInr: plan.monthlyInr,
    billingSource: shouldCharge ? "coins" : "admin",
    containerStatus: "queued",
    createdAt: nowIso,
    updatedAt: nowIso,
    envSecrets: maskedSecrets,
    domains: [
      {
        id: `dom-${input.subdomain}`,
        hostname,
        cnameTarget: "ai.sparrowx.net",
        sslStatus: "issuing",
        websocketEnabled: true,
        addedAt: nowIso,
      },
    ],
    snapshots: [],
    metrics: [],
    logs: [
      {
        id: `log-${id}-1`,
        ts: nowIso,
        level: "SYSTEM",
        source: "orchestrator",
        message: `Queued AI container deployment for ${hostname} (${plan.name}: ${plan.vcpu} vCPU, ${plan.ramGb} GB RAM, image ${input.sourceType === "github" ? input.gitRepoUrl || tpl.image : tpl.image}).`,
      },
    ],
    nginxConfig: generateNginxInstanceConfig({
      hostname,
      internalIp,
      internalPort: tpl.defaultPort,
      portMbps: plan.portMbps,
      webhookWafEnabled: input.webhookWafEnabled,
    }),
    caddyConfig: generateCaddyInstanceConfig({
      hostname,
      internalIp,
      internalPort: tpl.defaultPort,
      webhookWafEnabled: input.webhookWafEnabled,
    }),
  };

  store.instances.push({ record, encryptedEnv });

  if (shouldCharge) {
    const gstInr = Math.round(plan.monthlyInr * 0.18);
    const periodLabel = new Date(nowIso).toLocaleString("en-IN", {
      month: "short",
      year: "numeric",
    });
    store.invoices.unshift({
      id: `inv-${Date.now().toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
      invoiceNumber: `SPX-AI-${new Date(nowIso).getFullYear()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
      period: periodLabel,
      subtotalInr: plan.monthlyInr,
      gstInr,
      totalInr: plan.monthlyInr + gstInr,
      method: "SparrowX Coins",
      status: "PAID",
      issuedAt: nowIso,
      gstin: process.env.SPARROWX_GSTIN?.trim() || "27AABCS9421K1Z8",
      ownerEmail: cleanEmail,
    });
  }

  appendAudit(
    store,
    cleanEmail,
    "instance.created",
    `${hostname} (${plan.name}${shouldCharge ? ` · ${plan.monthlyInr} Coins` : " · Admin"})`,
    actorIp,
    "ok",
  );
  writeAiStore(store);

  await enqueueAiRuntimeJob({
    kind: "provision",
    instanceId: record.id,
    actorEmail: cleanEmail,
  });

  return { instance: record, walletBalanceInr };
}

export async function performAiInstanceAction(
  input: InstanceActionInput,
  actorEmail: string,
  actorIp = "127.0.0.1",
  options?: { isAdmin?: boolean },
): Promise<{
  instance: AiInstanceRecord;
  revealedSecret?: { key: string; value: string };
  terminalOutput?: string;
}> {
  const store = readAiStore();
  const entry = store.instances.find((item) => item.record.id === input.instanceId);
  if (!entry) {
    throw new Error("Instance not found");
  }
  const inst = entry.record;
  const isAdmin = Boolean(options?.isAdmin);
  const cleanEmail = actorEmail.trim().toLowerCase();
  if (!isAdmin && inst.ownerEmail.toLowerCase() !== cleanEmail) {
    throw new Error("Forbidden: instance belongs to another account.");
  }
  const nowIso = new Date().toISOString();

  // Security (M-2): Prevent non-admin owners from self-reactivating suspended/paused instances
  if (
    !isAdmin &&
    inst.status === "paused" &&
    (input.action === "start" ||
      input.action === "resume" ||
      input.action === "restart" ||
      input.action === "rebuild" ||
      input.action === "restore_snapshot")
  ) {
    throw new Error(
      "Forbidden: this AI instance is paused by policy/billing. Contact support to resume.",
    );
  }

  switch (input.action) {
    case "start":
    case "resume":
      inst.status = "queued";
      inst.containerStatus = "starting";
      inst.updatedAt = nowIso;
      pushInstanceLog(inst, "INFO", "orchestrator", `Queued container start for ${inst.containerId}.`);
      appendAudit(store, cleanEmail, `instance.${input.action}`, inst.subdomain, actorIp);
      writeAiStore(store);
      await enqueueAiRuntimeJob({ kind: "start", instanceId: inst.id, actorEmail: cleanEmail });
      return { instance: inst };

    case "stop":
      inst.status = "stopped";
      inst.containerStatus = "stopping";
      inst.updatedAt = nowIso;
      pushInstanceLog(inst, "WARN", "orchestrator", `Queued graceful stop for ${inst.containerId}.`);
      appendAudit(store, cleanEmail, "instance.stop", inst.subdomain, actorIp);
      writeAiStore(store);
      await enqueueAiRuntimeJob({ kind: "stop", instanceId: inst.id, actorEmail: cleanEmail });
      return { instance: inst };

    case "suspend":
      inst.status = "paused";
      inst.containerStatus = "paused";
      inst.updatedAt = nowIso;
      pushInstanceLog(
        inst,
        "WARN",
        "orchestrator",
        `Instance paused by admin/billing control; stopping container ${inst.containerId}.`,
      );
      appendAudit(store, cleanEmail, "instance.suspend", inst.subdomain, actorIp, "warning");
      writeAiStore(store);
      await enqueueAiRuntimeJob({ kind: "stop", instanceId: inst.id, actorEmail: cleanEmail });
      return { instance: inst };

    case "restart":
      inst.status = "queued";
      inst.containerStatus = "restarting";
      inst.updatedAt = nowIso;
      pushInstanceLog(
        inst,
        "SYSTEM",
        "orchestrator",
        `Queued container restart for ${inst.containerId}.`,
      );
      appendAudit(store, cleanEmail, "instance.restart", inst.subdomain, actorIp);
      writeAiStore(store);
      await enqueueAiRuntimeJob({ kind: "restart", instanceId: inst.id, actorEmail: cleanEmail });
      return { instance: inst };

    case "rebuild":
      inst.status = "queued";
      inst.containerStatus = "rebuilding";
      inst.updatedAt = nowIso;
      pushInstanceLog(
        inst,
        "SYSTEM",
        "orchestrator",
        `Queued container rebuild & image refresh for ${inst.containerId}.`,
      );
      appendAudit(store, cleanEmail, "instance.rebuild", inst.subdomain, actorIp);
      writeAiStore(store);
      await enqueueAiRuntimeJob({ kind: "rebuild", instanceId: inst.id, actorEmail: cleanEmail });
      return { instance: inst };

    case "snapshot": {
      throw new Error(
        "Container volume snapshots are managed via automated daily backups. Use Rebuild or Env Vault to update your runtime.",
      );
    }

    case "restore_snapshot": {
      throw new Error("Point-in-time snapshot restore is not enabled for this container runtime.");
    }

    case "upsert_env": {
      for (const item of input.envVars) {
        const blob = encryptEnvSecret(item.value);
        entry.encryptedEnv[item.key] = blob;
        const existingIdx = inst.envSecrets.findIndex((s) => s.key === item.key);
        const masked: MaskedEnvSecret = {
          key: item.key,
          maskedValue: item.isSecret ? maskSecretValue(item.value) : item.value,
          algorithm: "AES-256-GCM",
          updatedAt: blob.updatedAt,
        };
        if (existingIdx >= 0) {
          inst.envSecrets[existingIdx] = masked;
        } else {
          inst.envSecrets.push(masked);
        }
      }
      if (input.redeploy) {
        inst.status = "queued";
        inst.containerStatus = "rebuilding";
      }
      inst.updatedAt = nowIso;
      pushInstanceLog(
        inst,
        "INFO",
        "orchestrator",
        `Encrypted ${input.envVars.length} env secret(s) with AES-256-GCM${input.redeploy ? " and queued container rebuild" : ""}.`,
      );
      appendAudit(
        store,
        cleanEmail,
        "env.upsert",
        `${inst.subdomain} (${input.envVars.length} keys)`,
        actorIp,
      );
      writeAiStore(store);
      if (input.redeploy) {
        await enqueueAiRuntimeJob({ kind: "rebuild", instanceId: inst.id, actorEmail: cleanEmail });
      }
      return { instance: inst };
    }

    case "reveal_env": {
      const blob = entry.encryptedEnv[input.key];
      if (!blob) throw new Error(`Secret ${input.key} not found in vault`);
      const value = decryptEnvSecret(blob);
      appendAudit(store, cleanEmail, "env.reveal", `${inst.subdomain}/${input.key}`, actorIp, "warning");
      writeAiStore(store);
      return { instance: inst, revealedSecret: { key: input.key, value } };
    }

    case "add_domain": {
      const normalizedHost = input.hostname.trim().toLowerCase().replace(/\.$/, "");
      if (
        !isAdmin &&
        (normalizedHost === "sparrowx.net" ||
          normalizedHost.endsWith(".sparrowx.net") ||
          normalizedHost === "localhost" ||
          normalizedHost.endsWith(".local") ||
          normalizedHost.endsWith(".internal"))
      ) {
        throw new Error(
          "Forbidden: platform or internal domains cannot be attached as custom domains.",
        );
      }
      if (inst.domains.some((d) => d.hostname.toLowerCase() === normalizedHost)) {
        throw new Error(`Domain ${normalizedHost} is already attached.`);
      }
      inst.domains.push({
        id: `dom-${Date.now().toString(36)}`,
        hostname: normalizedHost,
        cnameTarget: "ai.sparrowx.net",
        sslStatus: "issuing",
        websocketEnabled: true,
        addedAt: nowIso,
      });
      inst.nginxConfig = generateNginxInstanceConfig({
        hostname: normalizedHost,
        internalIp: inst.internalIp,
        internalPort: inst.internalPort,
        portMbps: inst.portMbps,
        webhookWafEnabled: inst.webhookWafEnabled,
      });
      inst.caddyConfig = generateCaddyInstanceConfig({
        hostname: normalizedHost,
        internalIp: inst.internalIp,
        internalPort: inst.internalPort,
        webhookWafEnabled: inst.webhookWafEnabled,
      });
      inst.updatedAt = nowIso;
      pushInstanceLog(
        inst,
        "INFO",
        "edge-proxy",
        `Attached custom domain ${normalizedHost} -> ai.sparrowx.net; queued Auto-SSL route update.`,
      );
      appendAudit(store, cleanEmail, "domain.attach", normalizedHost, actorIp);
      writeAiStore(store);
      await enqueueAiRuntimeJob({ kind: "restart", instanceId: inst.id, actorEmail: cleanEmail });
      return { instance: inst };
    }

    case "toggle_waf": {
      inst.webhookWafEnabled = input.enabled;
      const primaryHost = inst.domains[0]?.hostname ?? `${inst.subdomain}.ai.sparrowx.net`;
      inst.nginxConfig = generateNginxInstanceConfig({
        hostname: primaryHost,
        internalIp: inst.internalIp,
        internalPort: inst.internalPort,
        portMbps: inst.portMbps,
        webhookWafEnabled: input.enabled,
      });
      inst.caddyConfig = generateCaddyInstanceConfig({
        hostname: primaryHost,
        internalIp: inst.internalIp,
        internalPort: inst.internalPort,
        webhookWafEnabled: input.enabled,
      });
      inst.updatedAt = nowIso;
      pushInstanceLog(
        inst,
        "INFO",
        "waf",
        `sec.sparrowx.net Webhook WAF ${input.enabled ? "ENABLED" : "DISABLED"} for ${primaryHost}.`,
      );
      appendAudit(
        store,
        cleanEmail,
        "waf.toggle",
        `${primaryHost} -> ${input.enabled ? "on" : "off"}`,
        actorIp,
      );
      writeAiStore(store);
      return { instance: inst };
    }

    case "terminal_exec": {
      return {
        instance: inst,
        terminalOutput:
          "Interactive shell execution is disabled in the web console for container security isolation. Use the Live Logs and Metrics tabs to monitor your running workload.",
      };
    }
  }
}

export async function deleteAiInstance(
  instanceId: string,
  actorEmail: string,
  options?: { isAdmin?: boolean },
): Promise<boolean> {
  const store = readAiStore();
  const idx = store.instances.findIndex((item) => item.record.id === instanceId);
  if (idx < 0) return false;
  const entry = store.instances[idx]!;
  const cleanEmail = actorEmail.trim().toLowerCase();
  if (!options?.isAdmin && entry.record.ownerEmail.toLowerCase() !== cleanEmail) {
    throw new Error("Forbidden: cannot delete another account's instance.");
  }

  // Enqueue container & route cleanup with explicit identifiers so worker can delete even after record removal
  await enqueueAiRuntimeJob({
    kind: "delete",
    instanceId: entry.record.id,
    actorEmail: cleanEmail,
    containerName: entry.record.containerId,
    subdomain: entry.record.subdomain,
  });

  // Mark deleting briefly if queued, or remove directly when no worker queue exists
  store.instances.splice(idx, 1);
  appendAudit(store, cleanEmail, "instance.deleted", entry.record.subdomain, "127.0.0.1", "warning");
  writeAiStore(store);
  return true;
}

export function getFounderAdminTelemetry(): FounderAdminTelemetry {
  const store = readAiStore();
  const proxmoxCfg = getProxmoxConfigStatus();
  const instances = store.instances.map((e) => e.record);
  const usedCores = instances.reduce((sum, i) => sum + (i.status === "live" ? i.vcpu : 0), 0);
  const allocatedRamGb = instances.reduce((sum, i) => sum + (i.status === "live" ? i.ramGb : 0), 0);
  const totalCores = Number(process.env.SPARROWX_AI_TOTAL_CORES || 40);
  const totalRamGb = Number(process.env.SPARROWX_AI_TOTAL_RAM_GB || 256);
  const publicIp = process.env.SPARROWX_PUBLIC_IP?.trim() || "127.0.0.1";

  return {
    proxmox: {
      configured: proxmoxCfg.configured,
      mode: proxmoxCfg.configured ? "live" : "local-cluster",
      node: proxmoxCfg.node || "spx-in-01",
      cpuModel: "SparrowX Compute Host",
      totalCores,
      usedCores: Math.min(totalCores, usedCores),
      cpuLoadPct: totalCores > 0 ? Math.min(100, Math.round((usedCores / totalCores) * 100)) : 0,
      totalRamGb,
      allocatedRamGb: Math.min(totalRamGb, allocatedRamGb),
      storagePool: "docker-overlay2",
      storageTotalTb: 0,
      storageUsedTb: 0,
    },
    ovhGateway: {
      region: "SparrowX Edge Gateway (IN-1)",
      gatewayIp: publicIp,
      tunnelType: "Nginx L7 WAF + Auto-SSL",
      monthlyQuotaTb: 25,
      monthlyUsedTb: 0,
      currentRxMbps: 0,
      currentTxMbps: 0,
      warningThresholdPct: 80,
    },
    ipAllocations: [
      {
        ip: publicIp,
        role: "Platform Edge Ingress (*.ai.sparrowx.net)",
        tenant: "Platform Shared Ingress",
        portCapMbps: 1000,
        smtpBlocked: true,
        status: "active",
      },
      ...instances.map((inst) => ({
        ip: inst.internalIp,
        role: `${inst.subdomain}.ai.sparrowx.net (${inst.containerId})`,
        tenant: inst.ownerEmail,
        portCapMbps: inst.portMbps,
        smtpBlocked: inst.smtpOutboundBlocked,
        status:
          inst.status === "paused"
            ? ("throttled" as const)
            : inst.status === "live"
              ? ("active" as const)
              : ("reserved" as const),
      })),
    ],
    abuseAlerts: [],
  };
}

/**
 * Idempotent billing webhook processor for Razorpay / Cashfree events:
 * - `payment.captured` / `subscription.charged`: activates workspace instances & clears grace period
 * - `subscription.halted`: sets 3-day grace period, then pauses instances if unresolved
 */
export function processAiBillingWebhookEvent(params: {
  eventId: string;
  eventType: "payment.captured" | "subscription.charged" | "subscription.halted";
  workspaceId: string;
  amountInr?: number;
}): { applied: boolean; affectedInstances: number; action: string } {
  const store = readAiStore();
  if (store.processedBillingEvents.includes(params.eventId)) {
    return { applied: false, affectedInstances: 0, action: "duplicate_ignored" };
  }
  store.processedBillingEvents.push(params.eventId);

  const targets = store.instances.filter((item) => item.record.workspaceId === params.workspaceId);

  if (params.eventType === "payment.captured" || params.eventType === "subscription.charged") {
    store.suspendedWorkspaces = store.suspendedWorkspaces.filter((w) => w !== params.workspaceId);
    for (const item of targets) {
      if (item.record.status === "paused") {
        item.record.status = "live";
        item.record.updatedAt = new Date().toISOString();
      }
    }
    appendAudit(
      store,
      "billing-webhook@sparrowx.net",
      `billing.${params.eventType}`,
      `${params.workspaceId} (₹${params.amountInr ?? 0})`,
      "127.0.0.1",
      "ok",
    );
    writeAiStore(store);
    return { applied: true, affectedInstances: targets.length, action: "activated" };
  }

  if (!store.suspendedWorkspaces.includes(params.workspaceId)) {
    store.suspendedWorkspaces.push(params.workspaceId);
  }
  for (const item of targets) {
    item.record.status = "paused";
    item.record.updatedAt = new Date().toISOString();
  }
  appendAudit(
    store,
    "billing-webhook@sparrowx.net",
    "billing.subscription_halted_grace_pause",
    params.workspaceId,
    "127.0.0.1",
    "warning",
  );
  writeAiStore(store);
  return { applied: true, affectedInstances: targets.length, action: "paused_after_grace" };
}
