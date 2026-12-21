export function buildGithubAuthCloneUrl(repoUrl: string, token: string): string {
  if (!repoUrl.startsWith("https://github.com/")) {
    return repoUrl;
  }
  return repoUrl.replace(
    "https://github.com/",
    `https://x-access-token:${encodeURIComponent(token)}@github.com/`,
  );
}

export function isGitAuthFailure(output: string): boolean {
  const lower = output.toLowerCase();
  return (
    lower.includes("invalid username or token") ||
    lower.includes("authentication failed") ||
    lower.includes("password authentication is not supported") ||
    lower.includes("could not read username") ||
    lower.includes("terminal prompts disabled") ||
    lower.includes("401")
  );
}

export function isGitBranchNotFound(output: string): boolean {
  return /remote branch .* not found|not found in upstream|couldn't find remote ref/i.test(output);
}

export interface ParsedListeningPort {
  port: number;
  isLoopbackOnly: boolean;
  family: "ipv4" | "ipv6";
}

function parseSingleProcNetTable(
  raw: string,
  family: "ipv4" | "ipv6",
  into: Map<number, ParsedListeningPort>,
): void {
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4) continue;
    const localAddr = parts[1];
    const state = parts[3];
    if (!localAddr || state !== "0A") continue; // 0A = TCP_LISTEN
    const colonIdx = localAddr.lastIndexOf(":");
    if (colonIdx <= 0) continue;
    const ipHex = localAddr.slice(0, colonIdx).toUpperCase();
    const portHex = localAddr.slice(colonIdx + 1);
    const port = Number.parseInt(portHex, 16);
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;

    const isLoopback =
      family === "ipv4"
        ? ipHex === "0100007F"
        : ipHex === "00000000000000000000000001000000" ||
          ipHex === "0000000000000000FFFF00000100007F";

    const existing = into.get(port);
    if (!existing) {
      into.set(port, { port, isLoopbackOnly: isLoopback, family });
    } else if (existing.isLoopbackOnly && !isLoopback) {
      into.set(port, { port, isLoopbackOnly: false, family });
    }
  }
}

export function parseProcNetListeningPorts(
  procTcp: string,
  procTcp6 = "",
): ParsedListeningPort[] {
  const map = new Map<number, ParsedListeningPort>();
  parseSingleProcNetTable(procTcp, "ipv4", map);
  if (procTcp6) parseSingleProcNetTable(procTcp6, "ipv6", map);
  return Array.from(map.values()).sort((a, b) => a.port - b.port);
}

const DEPLOY_ABUSE_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  {
    pattern: /\b(xmrig|minerd|cpuminer|cgminer|ethminer|nbminer|trex-miner)\b/i,
    label: "Cryptocurrency miner binary signature detected",
  },
  {
    pattern: /stratum\+(tcp|ssl):\/\/|\b(moneroocean|supportxmr|nanopool)\b/i,
    label: "Cryptocurrency mining pool protocol detected",
  },
  {
    pattern: /bash\s+-i\s+>&\s*\/dev\/tcp\/|\bnc\s+-e\s+\/bin\/|mkfifo\s+\/tmp\//i,
    label: "Reverse shell command signature detected",
  },
  {
    pattern: /hping3\s+--flood|\b(slowloris|mhddos|goldeneye)\b/i,
    label: "DDoS / network flood tool signature detected",
  },
];

export function scanDeployAbuseSignatures(text: string): { blocked: boolean; reason?: string } {
  for (const rule of DEPLOY_ABUSE_PATTERNS) {
    if (rule.pattern.test(text)) {
      return { blocked: true, reason: rule.label };
    }
  }
  return { blocked: false };
}
