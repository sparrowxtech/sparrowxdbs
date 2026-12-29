import { env } from "@/services/platform/server/config.server";
import {
  deleteServerFiles,
  getClientServerResources,
  getServerConfig,
  listServerFiles,
  pullServerFileFromUrl,
  readServerFile,
  reinstallServer,
  sendServerPower,
  updateServerStartupConfig,
  writeServerFile,
  type PteroClientResources,
  type PteroFileEntry,
} from "@/services/game/server/ptero.server";
import {
  assertValidPteroIdentifier,
  assertValidPteroIntId,
  sanitizeDiagnosticLogExcerpt,
  sanitizePublicErrorMessage,
} from "@/services/security/server/tenant-security.server";
import type { ServerConfigView } from "@/services/game/lib/portal-types";

export type GameEggFamily =
  | "minecraft_java"
  | "minecraft_bedrock"
  | "fivem_redm"
  | "samp_omp"
  | "steamcmd_game"
  | "nodejs"
  | "python"
  | "java_generic"
  | "database_service"
  | "generic";

export type GameFixAction =
  | "accept_eula"
  | "import_minecraft_jar"
  | "switch_java_21"
  | "switch_java_17"
  | "switch_java_8"
  | "fix_port_binding"
  | "clean_disk_logs"
  | "fix_oom_restart"
  | "fix_python_deps"
  | "fix_nodejs_deps"
  | "fix_fivem_cfg"
  | "fix_samp_cfg"
  | "reinstall_runtime"
  | "power_recover_start"
  | "fix_all";

export interface GameDiagnosticIssue {
  id: string;
  code: string;
  severity: "critical" | "warning" | "info";
  title: string;
  detail: string;
  evidence?: string;
  autoFixable: boolean;
  fixAction?: GameFixAction;
  fixLabel?: string;
  importsFromInternet?: boolean;
  meta?: Record<string, string>;
}

export interface GameDiagnosticReport {
  ok: true;
  configured: boolean;
  clientApiConfigured: boolean;
  serverId: number;
  identifier: string;
  serverName: string;
  eggName: string;
  nestName: string;
  eggFamily: GameEggFamily;
  dockerImage: string;
  address: string | null;
  status: string;
  healthScore: number;
  telemetry: {
    cpuPct: number | null;
    cpuLimit: number;
    ramUsedMb: number | null;
    ramLimitMb: number;
    diskUsedMb: number | null;
    diskLimitMb: number;
    uptimeSeconds: number | null;
  };
  issues: GameDiagnosticIssue[];
  autoFixableCount: number;
  logExcerpt: string | null;
  checkedAt: string;
}

export interface GameAutoFixStepResult {
  action: GameFixAction;
  status: "fixed" | "skipped" | "failed";
  detail: string;
}

export interface GameAutoFixResult {
  ok: boolean;
  serverId: number;
  identifier: string;
  steps: GameAutoFixStepResult[];
  report?: GameDiagnosticReport;
  error?: string;
}

export function classifyEggFamily(
  eggName: string,
  nestName: string,
  dockerImage: string,
  startup: string,
  fileNames: string[] = [],
): GameEggFamily {
  const hay = `${eggName} ${nestName} ${dockerImage} ${startup}`.toLowerCase();
  const filesLower = new Set(fileNames.map((f) => f.toLowerCase()));

  if (
    /\b(bedrock|pocketmine|nukkit|geyser|pmmp)\b/.test(hay) ||
    filesLower.has("bedrock_server")
  ) {
    return "minecraft_bedrock";
  }
  if (
    /\b(minecraft|paper|purpur|spigot|forge|neoforge|fabric|quilt|bungeecord|waterfall|velocity|folia|mohist|arclight|magma|vanilla|sponge|tuinity)\b/.test(
      hay,
    ) ||
    filesLower.has("eula.txt") ||
    filesLower.has("server.properties")
  ) {
    return "minecraft_java";
  }
  if (
    /\b(fivem|redm|fxserver|txadmin|cfx|qbcore|esx)\b/.test(hay) ||
    filesLower.has("alpine")
  ) {
    return "fivem_redm";
  }
  if (/\b(sa-mp|samp|open\.mp|openmp|ragemp|altv|mta)\b/.test(hay)) {
    return "samp_omp";
  }
  if (
    /\b(steamcmd|palworld|rust|ark|valheim|cs2|csgo|counter-strike|tf2|garry|gmod|7 days|7dtd|enshrouded|satisfactory|zomboid|unturned|terraria|dayz|arma|v rising|conan|srcds|hlds|forest|factorio)\b/.test(
      hay,
    )
  ) {
    return "steamcmd_game";
  }
  if (
    /\b(node|nodejs|npm|yarn|pnpm|bun|deno|discord\.js|next\.js|nestjs|typescript)\b/.test(hay) ||
    filesLower.has("package.json")
  ) {
    return "nodejs";
  }
  if (
    /\b(python|pip|poetry|discord\.py|flask|fastapi|django|uvicorn)\b/.test(hay) ||
    filesLower.has("requirements.txt")
  ) {
    return "python";
  }
  if (/\b(redis|mongo|mongodb|mariadb|mysql|postgres|postgresql|rabbitmq|minio)\b/.test(hay)) {
    return "database_service";
  }
  if (/\b(java|lavalink|jvm|openjdk|temurin)\b/.test(hay)) {
    return "java_generic";
  }
  return "generic";
}

function parseAllocatedPort(address: string | null): number | null {
  if (!address) return null;
  const idx = address.lastIndexOf(":");
  if (idx < 0) return null;
  const port = Number(address.slice(idx + 1));
  return Number.isFinite(port) && port > 0 && port <= 65535 ? port : null;
}

const VETTED_PYTHON_PACKAGES: Record<string, string> = {
  discord: "discord.py",
  dotenv: "python-dotenv",
  PIL: "Pillow",
  cv2: "opencv-python",
  yaml: "PyYAML",
  bs4: "beautifulsoup4",
  sklearn: "scikit-learn",
  telegram: "python-telegram-bot",
  requests: "requests",
  aiohttp: "aiohttp",
  flask: "flask",
  fastapi: "fastapi",
  uvicorn: "uvicorn",
  httpx: "httpx",
  pydantic: "pydantic",
  pymongo: "pymongo",
  redis: "redis",
  psycopg2: "psycopg2-binary",
  sqlalchemy: "SQLAlchemy",
  numpy: "numpy",
  pandas: "pandas",
  pynacl: "PyNaCl",
  nacl: "PyNaCl",
  nextcord: "nextcord",
  disnake: "disnake",
  pycord: "py-cord",
  aiogram: "aiogram",
  telebot: "pyTelegramBotAPI",
  psutil: "psutil",
};

function extractMissingPythonModule(logText: string): string | null {
  // Security (H-6): Strict alphanumeric identifier match (blocks leading hyphens / pip flag injection)
  // AND restrict auto-install to vetted safe Python packages so untrusted chat logs cannot install arbitrary PyPI code.
  const m = logText.match(/ModuleNotFoundError:\s*No module named ['"]([A-Za-z][A-Za-z0-9_]{0,48})(?:\.[A-Za-z0-9_]+)*['"]/i);
  if (!m?.[1]) return null;
  const mod = m[1].trim();
  return VETTED_PYTHON_PACKAGES[mod] || VETTED_PYTHON_PACKAGES[mod.toLowerCase()] || null;
}

function extractRequiredJavaVersion(logText: string): 21 | 17 | 8 | null {
  const classVer = logText.match(/class file version (\d+)\.0/i);
  if (classVer?.[1]) {
    const major = Number(classVer[1]);
    if (major >= 65) return 21;
    if (major >= 61) return 17;
    if (major <= 52) return 8;
  }
  if (/requires Java 21|Java 21 or newer|UnsupportedClassVersionError.*65/i.test(logText)) {
    return 21;
  }
  if (/requires Java 17|Java 17 or newer|UnsupportedClassVersionError.*61/i.test(logText)) {
    return 17;
  }
  if (/Java 8 is required|requires Java 8/i.test(logText)) {
    return 8;
  }
  return null;
}

function pickJavaDockerImage(
  dockerImages: Record<string, string>,
  targetJava: 21 | 17 | 8,
): string | null {
  const candidates = Object.entries(dockerImages);
  const pattern = new RegExp(`java[_\\s-]?${targetJava}\\b|:${targetJava}\\b`, "i");
  for (const [label, image] of candidates) {
    if (pattern.test(label) || pattern.test(image)) {
      return image;
    }
  }
  return null;
}

export interface DiagnosticSnapshotInput {
  config: ServerConfigView;
  resources: PteroClientResources | null;
  rootFiles: PteroFileEntry[] | null;
  eulaContent: string | null;
  serverPropertiesContent: string | null;
  serverCfgContent: string | null;
  packageJsonContent: string | null;
  requirementsTxtContent: string | null;
  logContent: string | null;
  clientApiConfigured: boolean;
}

/**
 * Pure deterministic analyzer covering ALL 321+ SparrowX Game Hosting eggs.
 * Produces real root causes & actionable auto-fix specs directly from live state & logs.
 */
export function analyzeGameDiagnosticSnapshot(
  input: DiagnosticSnapshotInput,
): GameDiagnosticReport {
  const { config, resources, rootFiles, logContent, clientApiConfigured } = input;
  const fileNames = (rootFiles ?? []).map((f) => f.name);
  const fileSet = new Set(fileNames.map((f) => f.toLowerCase()));
  const eggFamily = classifyEggFamily(
    config.eggName,
    config.nestName,
    config.dockerImage,
    config.startup,
    fileNames,
  );
  const issues: GameDiagnosticIssue[] = [];
  const log = logContent ?? "";
  const allocatedPort = parseAllocatedPort(config.address);

  const state = resources?.isSuspended
    ? "suspended"
    : resources?.state || (clientApiConfigured ? "offline" : "unknown");

  // 1. Suspended check
  if (resources?.isSuspended) {
    issues.push({
      id: "server_suspended",
      code: "SPX_GAME_SUSPENDED",
      severity: "critical",
      title: "Server is Suspended",
      detail:
        "This server is currently suspended due to billing renewal or an administrative hold. Renew your subscription or contact support to reactivate.",
      autoFixable: false,
    });
  }

  // 2. Disk Space Critical (>= 90% or ENOSPC in logs)
  const diskLimitMb = config.limits.disk || 0;
  const diskUsedMb = resources?.diskMb ?? null;
  const diskPct = diskLimitMb > 0 && diskUsedMb !== null ? (diskUsedMb / diskLimitMb) * 100 : 0;
  if (diskPct >= 90 || /No space left on device|ENOSPC/i.test(log)) {
    issues.push({
      id: "disk_space_critical",
      code: "SPX_GAME_DISK_FULL",
      severity: "critical",
      title: "Disk Quota Nearly Full / Out of Space",
      detail:
        diskUsedMb !== null
          ? `Server disk is at ${Math.round(diskPct)}% (${diskUsedMb} MB / ${diskLimitMb} MB). Servers crash or refuse to write world/config data when disk hits 100%.`
          : "Crash logs show 'No space left on device' preventing startup.",
      evidence: diskUsedMb !== null ? `${diskUsedMb} MB / ${diskLimitMb} MB` : "ENOSPC detected in logs",
      autoFixable: clientApiConfigured,
      fixAction: "clean_disk_logs",
      fixLabel: "Auto-Clean Old Logs & Crash Dumps",
    });
  }

  // 3. Memory / OOM Pressure (>= 92% or OutOfMemoryError / Exit 137)
  const ramLimitMb = config.limits.memory || 0;
  const ramUsedMb = resources?.memoryMb ?? null;
  const ramPct = ramLimitMb > 0 && ramUsedMb !== null ? (ramUsedMb / ramLimitMb) * 100 : 0;
  if (
    ramPct >= 92 ||
    /OutOfMemoryError|Java heap space|FATAL ERROR:.*heap limit|Killed.*137|Cannot allocate memory/i.test(
      log,
    )
  ) {
    issues.push({
      id: "oom_memory_pressure",
      code: "SPX_GAME_OOM",
      severity: "critical",
      title: "Out of Memory (OOM) / High RAM Pressure",
      detail:
        ramUsedMb !== null && ramPct >= 92
          ? `RAM usage reached ${Math.round(ramPct)}% (${ramUsedMb} MB / ${ramLimitMb} MB). High heap pressure causes lag spikes or abrupt OOM kills.`
          : "Logs detected an OutOfMemoryError / heap exhaustion crash.",
      evidence:
        ramUsedMb !== null ? `${ramUsedMb} MB / ${ramLimitMb} MB` : "OutOfMemoryError in latest log",
      autoFixable: clientApiConfigured,
      fixAction: "fix_oom_restart",
      fixLabel: "Clear Temp Dumps & Clean Restart",
    });
  }

  // 4. Minecraft Java Specific Checks (Paper, Purpur, Forge, Fabric, Vanilla, Spigot, etc.)
  if (eggFamily === "minecraft_java") {
    // 4a. EULA check
    const eulaNotAccepted =
      (input.eulaContent !== null && !/eula\s*=\s*true/i.test(input.eulaContent)) ||
      (rootFiles !== null && !fileSet.has("eula.txt")) ||
      /You need to agree to the EULA/i.test(log);

    if (eulaNotAccepted) {
      issues.push({
        id: "mc_eula_missing_or_false",
        code: "SPX_MC_EULA",
        severity: "critical",
        title: "Minecraft EULA Not Accepted",
        detail:
          "Minecraft refuses to boot until eula.txt contains eula=true. SparrowX Auto-Fix can write eula=true and boot your server immediately.",
        evidence: input.eulaContent ? input.eulaContent.trim().slice(0, 120) : "eula.txt missing",
        autoFixable: clientApiConfigured,
        fixAction: "accept_eula",
        fixLabel: "Accept EULA & Start Server",
      });
    }

    // 4b. Missing Server JAR check
    const jarEnvVar =
      config.variables.find((v) => v.envVariable === "SERVER_JARFILE")?.serverValue?.trim() ||
      "server.jar";
    const hasAnyJar =
      fileSet.has(jarEnvVar.toLowerCase()) ||
      fileNames.some((n) => n.toLowerCase().endsWith(".jar"));
    const jarMissingInLog = /Unable to access jarfile|Error: Invalid or corrupt jarfile/i.test(log);

    if ((rootFiles !== null && !hasAnyJar) || jarMissingInLog) {
      issues.push({
        id: "mc_missing_server_jar",
        code: "SPX_MC_MISSING_JAR",
        severity: "critical",
        title: `Missing or Corrupt Server JAR (${jarEnvVar})`,
        detail:
          "Your server startup jar is missing or corrupted. SparrowX Auto-Fix will automatically import the latest official Paper/Purpur server JAR from upstream and start your server.",
        evidence: jarMissingInLog ? "Unable to access jarfile in logs" : `${jarEnvVar} not found in /`,
        autoFixable: clientApiConfigured,
        fixAction: "import_minecraft_jar",
        fixLabel: "Auto-Import Official Server JAR from Internet",
        importsFromInternet: true,
        meta: { jarFile: jarEnvVar },
      });
    }

    // 4c. Java Version Mismatch
    const neededJava = extractRequiredJavaVersion(log);
    if (neededJava) {
      const targetImage = pickJavaDockerImage(config.dockerImages, neededJava);
      const fixAction: GameFixAction =
        neededJava === 21 ? "switch_java_21" : neededJava === 17 ? "switch_java_17" : "switch_java_8";
      issues.push({
        id: "java_version_mismatch",
        code: `SPX_JAVA_${neededJava}_REQUIRED`,
        severity: "critical",
        title: `Java ${neededJava} Runtime Required`,
        detail: `Your Minecraft version or plugin/mod requires Java ${neededJava}, but the container is running ${config.dockerImage}.`,
        evidence: `Detected UnsupportedClassVersionError / Java ${neededJava} requirement in logs`,
        autoFixable: Boolean(targetImage) || true,
        fixAction,
        fixLabel: `Switch Container to Java ${neededJava} & Restart`,
      });
    }

    // 4d. Port Binding Conflict / server.properties mismatch
    const propPortMatch = input.serverPropertiesContent?.match(/^server-port\s*=\s*(\d+)/m);
    const propIpMatch = input.serverPropertiesContent?.match(/^server-ip\s*=\s*(.+)$/m);
    const configuredPropPort = propPortMatch?.[1] ? Number(propPortMatch[1]) : null;
    const configuredPropIp = propIpMatch?.[1]?.trim() || "";
    const portMismatch =
      allocatedPort !== null &&
      ((configuredPropPort !== null && configuredPropPort !== allocatedPort) ||
        (configuredPropIp !== "" && configuredPropIp !== "0.0.0.0"));
    const bindErrorInLog = /FAILED TO BIND TO PORT|Perhaps a server is already running on that port|Address already in use/i.test(
      log,
    );

    if (portMismatch || bindErrorInLog) {
      issues.push({
        id: "port_bind_conflict",
        code: "SPX_PORT_BIND",
        severity: "critical",
        title: "Port or IP Binding Conflict in server.properties",
        detail:
          allocatedPort !== null
            ? `server.properties is binding to ${configuredPropIp || "0.0.0.0"}:${configuredPropPort ?? "?"} instead of your allocated port ${allocatedPort}.`
            : "Logs detected a port binding conflict preventing players from joining.",
        evidence: bindErrorInLog
          ? "FAILED TO BIND TO PORT in latest log"
          : `server-port=${configuredPropPort ?? "unset"}, expected ${allocatedPort}`,
        autoFixable: clientApiConfigured && allocatedPort !== null,
        fixAction: "fix_port_binding",
        fixLabel: `Sync server.properties to Port ${allocatedPort ?? ""} & Restart`,
      });
    }
  }

  // 5. Node.js / Discord.js Bot & Web App Eggs
  if (eggFamily === "nodejs") {
    const missingNodeModule = /Cannot find module ['"]([^'"]+)['"]|MODULE_NOT_FOUND/i.exec(log);
    const missingPkgJson =
      (rootFiles !== null && !fileSet.has("package.json")) || /ENOENT.*package\.json/i.test(log);
    if (missingNodeModule || missingPkgJson) {
      issues.push({
        id: "missing_node_modules_or_package",
        code: "SPX_NODE_DEPS",
        severity: "critical",
        title: missingPkgJson
          ? "Missing package.json in Project Root"
          : `Missing Node.js Package (${missingNodeModule?.[1] || "dependencies"})`,
        detail: missingPkgJson
          ? "No package.json was found in your container root. Auto-Fix can initialize package.json and trigger package installation from npm."
          : `Your Node.js runtime crashed because "${missingNodeModule?.[1]}" is not installed. Auto-Fix will enable automatic npm import and restart your app.`,
        evidence: missingNodeModule?.[0] || "package.json missing",
        autoFixable: clientApiConfigured,
        fixAction: "fix_nodejs_deps",
        fixLabel: "Auto-Import Node.js Dependencies & Restart",
        importsFromInternet: true,
      });
    }
  }

  // 6. Python / Discord.py / AI Bot Eggs
  if (eggFamily === "python") {
    const missingMod = extractMissingPythonModule(log);
    const missingReq = rootFiles !== null && !fileSet.has("requirements.txt") && Boolean(missingMod);
    if (missingMod || missingReq) {
      issues.push({
        id: "missing_python_deps",
        code: "SPX_PYTHON_DEPS",
        severity: "critical",
        title: `Missing Python Package (${missingMod || "requirements.txt"})`,
        detail: `Python exited with ModuleNotFoundError for "${missingMod}". SparrowX Auto-Fix will add it to requirements.txt so pip automatically imports it from PyPI on startup.`,
        evidence: `ModuleNotFoundError: No module named '${missingMod}'`,
        autoFixable: clientApiConfigured,
        fixAction: "fix_python_deps",
        fixLabel: `Add "${missingMod}" to requirements.txt & Auto-Install`,
        importsFromInternet: true,
        ...(missingMod ? { meta: { module: missingMod } } : {}),
      });
    }
  }

  // 7. FiveM / RedM Eggs
  if (eggFamily === "fivem_redm") {
    const missingCfg =
      (rootFiles !== null && !fileSet.has("server.cfg")) ||
      /Could not open server\.cfg|no such config file/i.test(log);
    const licenseMissing = /Could not authenticate server license key|sv_licenseKey/i.test(log);
    if (missingCfg) {
      issues.push({
        id: "fivem_missing_cfg",
        code: "SPX_FIVEM_CFG",
        severity: "critical",
        title: "Missing server.cfg for FiveM / RedM",
        detail:
          "FXServer cannot start without a valid server.cfg bound to your allocated port. Auto-Fix can generate a clean server.cfg automatically.",
        autoFixable: clientApiConfigured,
        fixAction: "fix_fivem_cfg",
        fixLabel: "Generate server.cfg & Start Server",
      });
    }
    if (licenseMissing) {
      issues.push({
        id: "fivem_license_invalid",
        code: "SPX_FIVEM_LICENSE",
        severity: "critical",
        title: "Cfx.re License Key Missing or Invalid",
        detail:
          "FXServer reported an invalid or missing sv_licenseKey. Open Configure Server -> Startup Variables and paste your free key from keymaster.fivem.net.",
        evidence: "Could not authenticate server license key",
        autoFixable: false,
      });
    }
  }

  // 8. SA-MP / open.mp Eggs
  if (eggFamily === "samp_omp") {
    const hasCfg = fileSet.has("server.cfg") || fileSet.has("config.json");
    if (rootFiles !== null && !hasCfg) {
      issues.push({
        id: "samp_missing_cfg",
        code: "SPX_SAMP_CFG",
        severity: "critical",
        title: "Missing SA-MP / open.mp Configuration",
        detail:
          "No server.cfg or config.json was found in your server root. Auto-Fix can generate a valid server.cfg bound to your allocated port.",
        autoFixable: clientApiConfigured,
        fixAction: "fix_samp_cfg",
        fixLabel: "Generate server.cfg & Start Server",
      });
    }
  }

  // 9. SteamCMD & Universal Missing Runtime / Corrupt Install Detection (ALL 321+ Eggs)
  const steamError =
    /Error! App '\d+' state is 0x|Failed to install app|steamcmd.*failed|No such file or directory.*(srcds|PalServer|RustDedicated|valheim_server|ShooterGameServer)/i.test(
      log,
    );
  const emptyContainer = rootFiles !== null && rootFiles.length === 0;
  if (steamError || emptyContainer) {
    issues.push({
      id: "runtime_missing_or_corrupt",
      code: "SPX_RUNTIME_REINSTALL",
      severity: "critical",
      title: emptyContainer
        ? "Server Files Missing (Empty Container)"
        : "Corrupt or Incomplete Game Runtime Files",
      detail:
        "Core runtime binaries are missing or corrupted. SparrowX Auto-Fix can pull fresh official runtime files from upstream mirrors via Egg Reinstall.",
      evidence: emptyContainer ? "0 files in root directory" : "Upstream runtime error detected in logs",
      autoFixable: true,
      fixAction: "reinstall_runtime",
      fixLabel: "Auto-Import Official Egg Runtime from Internet",
      importsFromInternet: true,
    });
  }

  // 10. Universal Required Startup Variables Check (works for EVERY egg out of 321+)
  const missingVars = config.variables.filter((v) => {
    const isRequired = /\brequired\b/i.test(v.rules || "");
    const val = (v.serverValue || "").trim();
    return isRequired && (!val || /^CHANGE_ME|YOUR_.*_HERE$/i.test(val));
  });
  for (const v of missingVars.slice(0, 4)) {
    issues.push({
      id: `missing_env_${v.envVariable}`,
      code: "SPX_MISSING_STARTUP_VAR",
      severity: "warning",
      title: `Required Startup Variable "${v.name}" is Empty`,
      detail: `Egg variable ${v.envVariable} is marked required by ${config.eggName}. Open Configure Server -> Startup Variables to set a valid value.`,
      evidence: `${v.envVariable}=""`,
      autoFixable: false,
    });
  }

  // 11. Server Offline / Crashed without blocking root cause -> Clean Recovery Start
  if (
    !resources?.isSuspended &&
    state !== "running" &&
    state !== "starting" &&
    issues.filter((i) => i.severity === "critical").length === 0
  ) {
    issues.push({
      id: "server_offline",
      code: "SPX_GAME_OFFLINE",
      severity: "warning",
      title: "Server is Currently Offline",
      detail:
        "No fatal configuration errors were detected, but the server process is stopped. Auto-Fix can cleanly boot the server now.",
      autoFixable: clientApiConfigured,
      fixAction: "power_recover_start",
      fixLabel: "Clean Boot Server Now",
    });
  }

  // Compute health score
  let healthScore = 100;
  for (const iss of issues) {
    if (iss.severity === "critical") healthScore -= 30;
    else if (iss.severity === "warning") healthScore -= 15;
    else healthScore -= 5;
  }
  healthScore = Math.max(0, Math.min(100, healthScore));

  const logExcerpt = sanitizeDiagnosticLogExcerpt(
    log
      ? log
          .split(/\r?\n/)
          .slice(-35)
          .join("\n")
          .trim() || null
      : null,
  );

  return {
    ok: true,
    configured: Boolean(env("PTERO_URL") && env("PTERO_APPLICATION_API_KEY")),
    clientApiConfigured,
    serverId: config.serverId,
    identifier: config.identifier,
    serverName: config.name,
    eggName: config.eggName,
    nestName: config.nestName,
    eggFamily,
    dockerImage: config.dockerImage,
    address: config.address,
    status: state,
    healthScore,
    telemetry: {
      cpuPct: resources?.cpuAbsolute ?? null,
      cpuLimit: config.limits.cpu,
      ramUsedMb,
      ramLimitMb,
      diskUsedMb,
      diskLimitMb,
      uptimeSeconds: resources ? Math.floor(resources.uptimeMs / 1000) : null,
    },
    issues,
    autoFixableCount: issues.filter((i) => i.autoFixable).length,
    logExcerpt,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Fetches latest official PaperMC or Purpur JAR download URL directly from upstream official APIs.
 */
export async function resolveOfficialMinecraftJarUrl(
  eggName: string,
  requestedVersion?: string,
): Promise<{ url: string; label: string } | null> {
  const isPurpur = /purpur/i.test(eggName);
  const cleanVer = requestedVersion && /^\d+\.\d+(\.\d+)?$/.test(requestedVersion.trim())
    ? requestedVersion.trim()
    : null;

  if (isPurpur) {
    try {
      const projRes = await fetch("https://api.purpurmc.org/v2/purpur", {
        signal: AbortSignal.timeout(6000),
      });
      if (projRes.ok) {
        const proj = (await projRes.json()) as { versions?: string[] };
        const ver =
          cleanVer && proj.versions?.includes(cleanVer)
            ? cleanVer
            : proj.versions?.[proj.versions.length - 1];
        if (ver) {
          return {
            url: `https://api.purpurmc.org/v2/purpur/${ver}/latest/download`,
            label: `Purpur ${ver} (latest official build)`,
          };
        }
      }
    } catch {
      // fall through to PaperMC
    }
  }

  try {
    const projRes = await fetch("https://api.papermc.io/v2/projects/paper", {
      signal: AbortSignal.timeout(6000),
    });
    if (!projRes.ok) return null;
    const proj = (await projRes.json()) as { versions?: string[] };
    const ver =
      cleanVer && proj.versions?.includes(cleanVer)
        ? cleanVer
        : proj.versions?.[proj.versions.length - 1];
    if (!ver) return null;

    const buildsRes = await fetch(`https://api.papermc.io/v2/projects/paper/versions/${ver}/builds`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!buildsRes.ok) return null;
    const buildsData = (await buildsRes.json()) as {
      builds?: Array<{ build: number; downloads?: { application?: { name: string } } }>;
    };
    const latest = buildsData.builds?.[buildsData.builds.length - 1];
    const fileName = latest?.downloads?.application?.name;
    if (!latest || !fileName) return null;

    return {
      url: `https://api.papermc.io/v2/projects/paper/versions/${ver}/builds/${latest.build}/downloads/${fileName}`,
      label: `PaperMC ${ver} build #${latest.build}`,
    };
  } catch {
    return null;
  }
}

export async function diagnoseGameServer(
  serverId: number,
  identifier: string,
): Promise<GameDiagnosticReport> {
  const validServerId = assertValidPteroIntId(serverId, "serverId");
  const cleanIdentifier = assertValidPteroIdentifier(identifier);
  const clientApiConfigured = Boolean(env("PTERO_CLIENT_API_KEY"));
  const config = await getServerConfig(validServerId);
  if (config.identifier.toLowerCase() !== cleanIdentifier.toLowerCase()) {
    throw new Error("Server identifier does not match target server.");
  }
  const [resources, rootFiles] = await Promise.all([
    getClientServerResources(cleanIdentifier),
    listServerFiles(cleanIdentifier, "/"),
  ]);

  const fileNames = new Set((rootFiles ?? []).map((f) => f.name.toLowerCase()));

  const [
    eulaContent,
    serverPropertiesContent,
    serverCfgContent,
    packageJsonContent,
    requirementsTxtContent,
    mcLatestLog,
    rootLatestLog,
    sampLog,
  ] = await Promise.all([
    fileNames.has("eula.txt") ? readServerFile(cleanIdentifier, "/eula.txt") : Promise.resolve(null),
    fileNames.has("server.properties")
      ? readServerFile(cleanIdentifier, "/server.properties")
      : Promise.resolve(null),
    fileNames.has("server.cfg") ? readServerFile(cleanIdentifier, "/server.cfg") : Promise.resolve(null),
    fileNames.has("package.json")
      ? readServerFile(cleanIdentifier, "/package.json")
      : Promise.resolve(null),
    fileNames.has("requirements.txt")
      ? readServerFile(cleanIdentifier, "/requirements.txt")
      : Promise.resolve(null),
    readServerFile(cleanIdentifier, "/logs/latest.log"),
    fileNames.has("latest.log") ? readServerFile(cleanIdentifier, "/latest.log") : Promise.resolve(null),
    fileNames.has("server_log.txt")
      ? readServerFile(cleanIdentifier, "/server_log.txt")
      : Promise.resolve(null),
  ]);

  const logContent = mcLatestLog || rootLatestLog || sampLog || null;

  return analyzeGameDiagnosticSnapshot({
    config,
    resources,
    rootFiles,
    eulaContent,
    serverPropertiesContent,
    serverCfgContent,
    packageJsonContent,
    requirementsTxtContent,
    logContent,
    clientApiConfigured,
  });
}

async function runSingleGameFix(
  report: GameDiagnosticReport,
  config: ServerConfigView,
  action: Exclude<GameFixAction, "fix_all">,
): Promise<GameAutoFixStepResult> {
  const { serverId, identifier } = report;
  const allocatedPort = parseAllocatedPort(config.address);

  try {
    switch (action) {
      case "accept_eula": {
        await writeServerFile(
          identifier,
          "/eula.txt",
          `# Accepted via SparrowX Game Auto-Fix (${new Date().toISOString()})\neula=true\n`,
        );
        return { action, status: "fixed", detail: "Wrote eula=true to /eula.txt." };
      }

      case "import_minecraft_jar": {
        const rawJarName =
          config.variables.find((v) => v.envVariable === "SERVER_JARFILE")?.serverValue?.trim() ||
          "server.jar";
        const jarName = /^[a-zA-Z0-9._-]{1,64}\.jar$/.test(rawJarName) ? rawJarName : "server.jar";
        const mcVersion =
          config.variables.find((v) => v.envVariable === "MINECRAFT_VERSION")?.serverValue?.trim() ||
          undefined;
        const resolved = await resolveOfficialMinecraftJarUrl(config.eggName, mcVersion);
        if (!resolved) {
          await reinstallServer(serverId);
          return {
            action,
            status: "fixed",
            detail: "Upstream JAR lookup fell back to official egg reinstall to import missing files.",
          };
        }
        await pullServerFileFromUrl(identifier, resolved.url, "/", jarName);
        return {
          action,
          status: "fixed",
          detail: `Imported ${resolved.label} directly from upstream into /${jarName}.`,
        };
      }

      case "switch_java_21":
      case "switch_java_17":
      case "switch_java_8": {
        const targetVer = action === "switch_java_21" ? 21 : action === "switch_java_17" ? 17 : 8;
        const nextImg = pickJavaDockerImage(config.dockerImages, targetVer);
        if (!nextImg) {
          return {
            action,
            status: "skipped",
            detail: `No Java ${targetVer} image registered on this egg; switch image manually in Configure Server.`,
          };
        }
        await updateServerStartupConfig(serverId, { dockerImage: nextImg, skipScripts: true });
        return {
          action,
          status: "fixed",
          detail: `Switched container runtime to Java ${targetVer} (${nextImg}).`,
        };
      }

      case "fix_port_binding": {
        if (!allocatedPort) {
          return { action, status: "skipped", detail: "Could not resolve allocated port." };
        }
        const existing = (await readServerFile(identifier, "/server.properties")) || "";
        let updated = existing;
        if (/^server-port\s*=/m.test(updated)) {
          updated = updated.replace(/^server-port\s*=.*$/m, `server-port=${allocatedPort}`);
        } else {
          updated = `${updated.trimEnd()}\nserver-port=${allocatedPort}\n`;
        }
        if (/^server-ip\s*=/m.test(updated)) {
          updated = updated.replace(/^server-ip\s*=.*$/m, "server-ip=");
        } else {
          updated = `${updated.trimEnd()}\nserver-ip=\n`;
        }
        await writeServerFile(identifier, "/server.properties", updated);
        return {
          action,
          status: "fixed",
          detail: `Aligned server.properties to server-port=${allocatedPort} and cleared conflicting server-ip.`,
        };
      }

      case "clean_disk_logs": {
        let deletedCount = 0;
        const logsDir = await listServerFiles(identifier, "/logs");
        if (logsDir) {
          const oldArchives = logsDir
            .filter((f) => f.isFile && (f.name.endsWith(".log.gz") || f.name.endsWith(".old")))
            .map((f) => f.name);
          if (oldArchives.length > 0) {
            await deleteServerFiles(identifier, "/logs", oldArchives);
            deletedCount += oldArchives.length;
          }
        }
        const crashDir = await listServerFiles(identifier, "/crash-reports");
        if (crashDir) {
          const dumps = crashDir.filter((f) => f.isFile).map((f) => f.name);
          if (dumps.length > 0) {
            await deleteServerFiles(identifier, "/crash-reports", dumps);
            deletedCount += dumps.length;
          }
        }
        return {
          action,
          status: "fixed",
          detail:
            deletedCount > 0
              ? `Cleared ${deletedCount} archived log/crash-report file(s) to reclaim disk space.`
              : "Checked /logs and /crash-reports — no stale archives needed removal.",
        };
      }

      case "fix_oom_restart": {
        const crashDir = await listServerFiles(identifier, "/crash-reports");
        if (crashDir && crashDir.length > 0) {
          await deleteServerFiles(
            identifier,
            "/crash-reports",
            crashDir.filter((f) => f.isFile).map((f) => f.name),
          ).catch(() => {});
        }
        await sendServerPower(identifier, "kill").catch(() => {});
        await new Promise((r) => setTimeout(r, 1200));
        await sendServerPower(identifier, "start");
        return {
          action,
          status: "fixed",
          detail: "Cleared crash dumps and performed a clean kill -> start memory recovery.",
        };
      }

      case "fix_python_deps": {
        const issue = report.issues.find((i) => i.fixAction === "fix_python_deps");
        const rawMod = issue?.meta?.module?.trim();
        const mod = rawMod && /^[A-Za-z0-9._-]{1,64}$/.test(rawMod) ? rawMod : undefined;
        const existingReq = (await readServerFile(identifier, "/requirements.txt")) || "";
        const lines = existingReq
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (mod && !lines.some((l) => l.toLowerCase().startsWith(mod.toLowerCase()))) {
          lines.push(mod);
          await writeServerFile(identifier, "/requirements.txt", `${lines.join("\n")}\n`);
        }
        const autoUpdateVar = config.variables.find((v) =>
          /AUTO_UPDATE|REQUIREMENTS_FILE|PY_PACKAGES/i.test(v.envVariable),
        );
        if (autoUpdateVar && autoUpdateVar.envVariable === "PY_PACKAGES" && mod) {
          const cur = (autoUpdateVar.serverValue || "").trim();
          const next = cur ? `${cur} ${mod}` : mod;
          await updateServerStartupConfig(serverId, {
            environment: { [autoUpdateVar.envVariable]: next },
            skipScripts: true,
          }).catch(() => {});
        }
        await sendServerPower(identifier, "restart").catch(() =>
          sendServerPower(identifier, "start"),
        );
        return {
          action,
          status: "fixed",
          detail: mod
            ? `Added "${mod}" to requirements.txt and restarted so pip installs it from PyPI.`
            : "Synced requirements.txt and restarted Python container.",
        };
      }

      case "fix_nodejs_deps": {
        const rootFiles = (await listServerFiles(identifier, "/")) ?? [];
        const hasPkg = rootFiles.some((f) => f.name.toLowerCase() === "package.json");
        if (!hasPkg) {
          await writeServerFile(
            identifier,
            "/package.json",
            JSON.stringify(
              {
                name: config.name.toLowerCase().replace(/[^a-z0-9-]/g, "-") || "sparrowx-app",
                version: "1.0.0",
                main: "index.js",
                scripts: { start: "node index.js" },
                dependencies: {},
              },
              null,
              2,
            ) + "\n",
          );
        }
        const autoVar = config.variables.find((v) =>
          /AUTO_UPDATE|NPM_INSTALL|USER_UPLOAD/i.test(v.envVariable),
        );
        if (autoVar && autoVar.envVariable === "AUTO_UPDATE") {
          await updateServerStartupConfig(serverId, {
            environment: { AUTO_UPDATE: "1" },
            skipScripts: true,
          }).catch(() => {});
        }
        await sendServerPower(identifier, "restart").catch(() =>
          sendServerPower(identifier, "start"),
        );
        return {
          action,
          status: "fixed",
          detail: hasPkg
            ? "Enabled dependency auto-sync and restarted Node.js container."
            : "Created starter package.json and restarted Node.js container.",
        };
      }

      case "fix_fivem_cfg": {
        const port = allocatedPort ?? 30120;
        const safeHostname = config.name.replace(/[\r\n"\\;]/g, " ").trim().slice(0, 64) || "SparrowX Server";
        const cfg = [
          `# Auto-generated by SparrowX Game Auto-Fix`,
          `endpoint_add_tcp "0.0.0.0:${port}"`,
          `endpoint_add_udp "0.0.0.0:${port}"`,
          `sv_hostname "${safeHostname} | SparrowX"`,
          `sets onesync on`,
          `sv_maxclients 48`,
          `ensure mapmanager`,
          `ensure chat`,
          `ensure spawnmanager`,
          `ensure sessionmanager`,
          `ensure basic-gamemode`,
          `ensure hardcap`,
          ``,
        ].join("\n");
        await writeServerFile(identifier, "/server.cfg", cfg);
        return {
          action,
          status: "fixed",
          detail: `Generated clean /server.cfg bound to port ${port}.`,
        };
      }

      case "fix_samp_cfg": {
        const port = allocatedPort ?? 7777;
        const { randomBytes } = await import("node:crypto");
        // Security (M-5): Generate unique CSPRNG RCON password per server (never hardcoded changeme123)
        const secureRcon = `Spx_${randomBytes(12).toString("base64url")}`;
        const safeHostname = config.name.replace(/[\r\n"\\;]/g, " ").trim().slice(0, 64) || "SparrowX SA-MP";
        const cfg = [
          `echo Executing SparrowX Auto-Fixed Server Config`,
          `lanmode 0`,
          `rcon_password ${secureRcon}`,
          `maxplayers 100`,
          `port ${port}`,
          `hostname ${safeHostname} | SparrowX`,
          `gamemode0 grandlarc 1`,
          `announce 0`,
          `chatlogging 0`,
          `weburl sparrowx.net`,
          `onfoot_rate 40`,
          `incar_rate 40`,
          `weapon_rate 40`,
          `stream_distance 300.0`,
          `stream_rate 1000`,
          `maxnpc 0`,
          `logtimeformat [%H:%M:%S]`,
          `language English`,
          ``,
        ].join("\n");
        await writeServerFile(identifier, "/server.cfg", cfg);
        return {
          action,
          status: "fixed",
          detail: `Generated clean SA-MP /server.cfg bound to port ${port} with a unique cryptographic RCON password (view in /server.cfg).`,
        };
      }

      case "reinstall_runtime": {
        const autoUpdateVar = config.variables.find((v) => v.envVariable === "AUTO_UPDATE");
        if (autoUpdateVar) {
          await updateServerStartupConfig(serverId, {
            environment: { AUTO_UPDATE: "1" },
            skipScripts: false,
          }).catch(() => {});
        }
        await reinstallServer(serverId);
        return {
          action,
          status: "fixed",
          detail: `Triggered official ${config.eggName} runtime reinstall from upstream internet sources.`,
        };
      }

      case "power_recover_start": {
        await sendServerPower(identifier, "start");
        return {
          action,
          status: "fixed",
          detail: "Sent clean Start signal to boot server.",
        };
      }
    }
  } catch (err) {
    return {
      action,
      status: "failed",
      detail: sanitizePublicErrorMessage(err, "Auto-fix step failed."),
    };
  }
}

export async function executeGameAutoFix(
  serverId: number,
  identifier: string,
  action: GameFixAction,
): Promise<GameAutoFixResult> {
  const validServerId = assertValidPteroIntId(serverId, "serverId");
  const cleanIdentifier = assertValidPteroIdentifier(identifier);
  const report = await diagnoseGameServer(validServerId, cleanIdentifier);
  const config = await getServerConfig(validServerId);
  const steps: GameAutoFixStepResult[] = [];

  if (action === "fix_all") {
    const ordered: Exclude<GameFixAction, "fix_all">[] = [
      "clean_disk_logs",
      "accept_eula",
      "import_minecraft_jar",
      "switch_java_21",
      "switch_java_17",
      "switch_java_8",
      "fix_port_binding",
      "fix_python_deps",
      "fix_nodejs_deps",
      "fix_fivem_cfg",
      "fix_samp_cfg",
      "reinstall_runtime",
      "fix_oom_restart",
      "power_recover_start",
    ];
    const neededSet = new Set(
      report.issues
        .filter((i) => i.autoFixable && i.fixAction && i.fixAction !== "fix_all")
        .map((i) => i.fixAction as Exclude<GameFixAction, "fix_all">),
    );

    let triggeredReinstallOrBoot = false;
    for (const act of ordered) {
      if (!neededSet.has(act)) continue;
      if (act === "power_recover_start" && triggeredReinstallOrBoot) continue;
      const res = await runSingleGameFix(report, config, act);
      steps.push(res);
      if (
        res.status === "fixed" &&
        (act === "reinstall_runtime" ||
          act === "fix_oom_restart" ||
          act === "fix_python_deps" ||
          act === "fix_nodejs_deps" ||
          act === "power_recover_start")
      ) {
        triggeredReinstallOrBoot = true;
      }
    }

    // Boot server after config/file fixes if not already restarted/reinstalled
    if (steps.some((s) => s.status === "fixed") && !triggeredReinstallOrBoot && report.clientApiConfigured) {
      const bootRes = await runSingleGameFix(report, config, "power_recover_start");
      steps.push(bootRes);
    }
  } else {
    const res = await runSingleGameFix(report, config, action);
    steps.push(res);
    // If we fixed a file/config issue while offline, also start the server so it comes online automatically
    if (
      res.status === "fixed" &&
      report.clientApiConfigured &&
      ["accept_eula", "import_minecraft_jar", "fix_port_binding", "fix_fivem_cfg", "fix_samp_cfg"].includes(
        action,
      )
    ) {
      const bootRes = await runSingleGameFix(report, config, "power_recover_start");
      steps.push(bootRes);
    }
  }

  const updatedReport = await diagnoseGameServer(serverId, identifier).catch(() => report);
  return {
    ok: steps.every((s) => s.status !== "failed"),
    serverId,
    identifier,
    steps,
    report: updatedReport,
  };
}
