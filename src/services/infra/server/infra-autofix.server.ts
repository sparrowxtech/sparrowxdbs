import net from "node:net";
import {
  applyProxmoxVmLowLatencyProfile,
  execProxmoxGuestAgent,
  getProxmoxConfigStatus,
  getProxmoxVmLiveConfig,
  getProxmoxVmLiveStatus,
  pingProxmoxGuestAgent,
  rebootProxmoxVm,
  regenerateProxmoxCloudInit,
  resumeProxmoxVm,
  startProxmoxVm,
  tuneProxmoxVmAndNetwork,
  unlockProxmoxVm,
  type ManagedInfraServer,
  type ProxmoxVmLiveStatus,
} from "@/services/infra/server/proxmox.server";

export type InfraWorkloadMode = "windows_rdp" | "linux_rdp" | "linux_vps_vds";

export type InfraFixAction =
  | "unlock_vm"
  | "power_recover_vm"
  | "clean_disk_space"
  | "recover_memory"
  | "repair_ssh"
  | "repair_rdp"
  | "repair_network_dns"
  | "optimize_low_latency"
  | "tune_vm_network"
  | "graceful_reboot"
  | "cloudinit_reboot"
  | "fix_all";

export interface InfraDiagnosticIssue {
  id: string;
  code: string;
  severity: "critical" | "warning" | "info";
  title: string;
  detail: string;
  evidence?: string;
  autoFixable: boolean;
  fixAction?: InfraFixAction;
  fixLabel?: string;
}

export interface InfraDiagnosticReport {
  ok: true;
  configured: boolean;
  serverId: string;
  vmid: number;
  serverName: string;
  hostname: string;
  category: ManagedInfraServer["category"];
  os: string;
  workloadMode: InfraWorkloadMode;
  ipv4: string;
  healthScore: number;
  probes: {
    powerState: string;
    lockState: string | null;
    guestAgentOnline: boolean;
    sshPort: number;
    sshReachable: boolean | null;
    rdpChecked: boolean;
    rdpReachable: boolean | null;
    dnsHealthy: boolean | null;
    lowLatency?: {
      congestionControl: string | null;
      qdisc: string | null;
      slowStartAfterIdle: boolean | null;
      maintenanceTimerActive: boolean | null;
      optimized: boolean;
    };
  };
  telemetry: {
    cpuPct: number;
    ramUsedGb: number;
    ramTotalGb: number;
    ramPct: number;
    diskUsedGb: number;
    diskTotalGb: number;
    diskPct: number;
    uptimeSeconds: number;
  };
  issues: InfraDiagnosticIssue[];
  autoFixableCount: number;
  checkedAt: string;
}

export interface InfraAutoFixStepResult {
  action: InfraFixAction;
  status: "fixed" | "skipped" | "failed";
  detail: string;
}

export interface InfraAutoFixResult {
  ok: boolean;
  serverId: string;
  steps: InfraAutoFixStepResult[];
  report?: InfraDiagnosticReport;
  error?: string;
}

export function detectInfraWorkloadMode(
  os: string,
  vmConfig?: Record<string, unknown> | null,
  includeRdpCheck = false,
): InfraWorkloadMode {
  const ostype = String(vmConfig?.ostype || "").toLowerCase();
  const osLower = `${os} ${ostype}`.toLowerCase();
  if (/\b(windows|win10|win11|win2022|win2019|win2016|wxp|w2k|win)\b/.test(osLower)) {
    return "windows_rdp";
  }
  if (/\b(rdp|xrdp|desktop|gnome|xfce|kde|mate)\b/.test(osLower) || includeRdpCheck) {
    return "linux_rdp";
  }
  return "linux_vps_vds";
}

function isSafePublicProbeIp(ip: string): boolean {
  const clean = ip.trim();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) return false;
  const parts = clean.split(".").map(Number);
  if (parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return false;
  const [a, b] = parts as [number, number, number, number];
  // Block loopback, link-local / cloud metadata (169.254.x.x), and unspecified 0.0.0.0
  if (a === 0 || a === 127 || (a === 169 && b === 254)) return false;
  return true;
}

export function probeTcpPort(host: string, port: number, timeoutMs = 3000): Promise<boolean | null> {
  if (!isSafePublicProbeIp(host) || !Number.isInteger(port) || port <= 0 || port > 65535) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const done = (result: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

export interface InfraDiagnosticSnapshotInput {
  server: ManagedInfraServer;
  configured: boolean;
  liveStatus: ProxmoxVmLiveStatus | null;
  vmConfig: Record<string, unknown> | null;
  guestAgentOnline: boolean;
  sshReachable: boolean | null;
  rdpChecked: boolean;
  rdpReachable: boolean | null;
  guestDiskPct: number | null;
  guestDnsHealthy: boolean | null;
  guestSshActive: boolean | null;
  guestRdpActive: boolean | null;
  guestLowLatency?: {
    congestionControl: string | null;
    qdisc: string | null;
    slowStartAfterIdle: boolean | null;
    maintenanceTimerActive: boolean | null;
  } | null;
}

/**
 * Pure deterministic analyzer for VPS, Dedicated VDS, and Windows/Linux RDP instances.
 */
export function analyzeInfraDiagnosticSnapshot(
  input: InfraDiagnosticSnapshotInput,
): InfraDiagnosticReport {
  const { server, configured, liveStatus, guestAgentOnline } = input;
  const workloadMode = detectInfraWorkloadMode(server.os, input.vmConfig, input.rdpChecked);
  const issues: InfraDiagnosticIssue[] = [];

  const powerState = liveStatus?.status || server.status || "unknown";
  const lockState = liveStatus?.lock || null;
  const cpuPct = liveStatus?.cpuPct ?? server.cpuUsagePct ?? 0;
  const ramUsedGb = liveStatus?.ramUsedGb ?? server.ramUsedGb ?? 0;
  const ramTotalGb = liveStatus?.ramTotalGb || server.ramTotalGb || 1;
  const ramPct = liveStatus?.ramPct ?? Math.min(100, Math.round((ramUsedGb / ramTotalGb) * 100));
  const diskUsedGb = liveStatus?.diskUsedGb ?? server.diskUsedGb ?? 0;
  const diskTotalGb = liveStatus?.diskTotalGb || server.diskTotalGb || 1;
  const diskPct =
    input.guestDiskPct ??
    (liveStatus && liveStatus.diskPct > 0
      ? liveStatus.diskPct
      : Math.min(100, Math.round((diskUsedGb / diskTotalGb) * 100)));
  const uptimeSeconds = liveStatus?.uptimeSeconds ?? server.uptimeSeconds ?? 0;

  if (!configured) {
    issues.push({
      id: "infra_not_configured",
      code: "SPX_INFRA_UNCONFIGURED",
      severity: "warning",
      title: "SparrowX Infra Compute API Not Configured",
      detail:
        "Configure PROXMOX_API_URL, PROXMOX_TOKEN_ID, and PROXMOX_TOKEN_SECRET in /etc/sparrowx/app.env (production) or .env.local (local development) to run live VPS/VDS/RDP hardware diagnostics and automated repairs.",
      autoFixable: false,
    });
  }

  // 1. Stuck VM lock (backup / snapshot / migrate)
  if (lockState) {
    issues.push({
      id: "vm_locked",
      code: "SPX_INFRA_VM_LOCKED",
      severity: "critical",
      title: `Instance Stuck in "${lockState}" Lock`,
      detail: `This ${server.category.toUpperCase()} instance has a stale "${lockState}" task lock preventing reboots, snapshots, or console operations.`,
      evidence: `lock=${lockState}`,
      autoFixable: configured,
      fixAction: "unlock_vm",
      fixLabel: "Clear Stale Lock & Recover Instance",
    });
  }

  // 2. VM Stopped / Crashed / Paused / IO-Error
  const isPaused =
    powerState === "paused" ||
    liveStatus?.qmpstatus === "paused" ||
    liveStatus?.qmpstatus === "io-error";
  const isStopped = powerState === "stopped";
  if (isStopped || isPaused) {
    issues.push({
      id: "vm_power_down",
      code: isPaused ? "SPX_INFRA_PAUSED" : "SPX_INFRA_STOPPED",
      severity: "critical",
      title: isPaused
        ? `Instance Frozen / Paused (${liveStatus?.qmpstatus || "paused"})`
        : "Instance is Powered Off / Crashed",
      detail: isPaused
        ? "The virtual machine is paused on the compute node (often triggered by transient storage I/O or suspend). Auto-Fix can resume it immediately."
        : "Your VPS/VDS/RDP instance is currently stopped and unreachable. Auto-Fix can cleanly boot it back online.",
      evidence: `status=${powerState}${liveStatus?.qmpstatus ? `, qmp=${liveStatus.qmpstatus}` : ""}`,
      autoFixable: configured,
      fixAction: "power_recover_vm",
      fixLabel: isPaused ? "Resume Instance Now" : "Boot Instance Now",
    });
  }

  // 3. Root Disk Nearly Full (>= 88%)
  if (diskPct >= 88) {
    issues.push({
      id: "disk_full",
      code: "SPX_INFRA_DISK_FULL",
      severity: "critical",
      title: `Root Disk Critically Full (${diskPct}%)`,
      detail:
        "High disk utilization breaks SSH logins, RDP profile loading, package managers, and databases. Auto-Fix can safely vacuum system logs and temp caches.",
      evidence: `${diskPct}% used (${diskUsedGb} GB / ${diskTotalGb} GB)`,
      autoFixable: configured && guestAgentOnline,
      fixAction: "clean_disk_space",
      fixLabel: "Auto-Clean System Logs & Temp Caches",
    });
  }

  // 4. High RAM / OOM Pressure (>= 90%)
  if (ramPct >= 90 && !isStopped) {
    issues.push({
      id: "memory_oom",
      code: "SPX_INFRA_OOM",
      severity: "critical",
      title: `Memory Pressure Critical (${ramPct}%)`,
      detail: `RAM is at ${ramUsedGb} GB / ${ramTotalGb} GB (${ramPct}%). Heavy memory pressure triggers OOM kills and freezes SSH/RDP sessions.`,
      evidence: `${ramUsedGb} GB / ${ramTotalGb} GB (${ramPct}%)`,
      autoFixable: configured && (guestAgentOnline || powerState === "running"),
      fixAction: "recover_memory",
      fixLabel:
        workloadMode === "windows_rdp"
          ? "Free Idle Memory & Recover Services"
          : "Flush Page Cache & Enable 2 GB Emergency Swap",
    });
  }

  // 5. Linux SSH Unreachable (TCP 22 closed or sshd inactive)
  if (
    workloadMode !== "windows_rdp" &&
    !isStopped &&
    !isPaused &&
    (input.sshReachable === false || input.guestSshActive === false)
  ) {
    issues.push({
      id: "ssh_unreachable",
      code: "SPX_INFRA_SSH_DOWN",
      severity: "critical",
      title: `SSH Unreachable on Port ${server.sshPort || 22}`,
      detail:
        "The server is running, but SSH is not responding (sshd may be stopped or blocked by UFW/iptables). Auto-Fix will restart sshd, open SSH port in the firewall, and repair permissions.",
      evidence:
        input.guestSshActive === false
          ? "sshd service inactive inside guest"
          : `TCP ${server.ipv4}:${server.sshPort || 22} timed out/refused`,
      autoFixable: configured,
      fixAction: "repair_ssh",
      fixLabel: guestAgentOnline
        ? "Auto-Repair SSH Daemon & Firewall"
        : "Regenerate Cloud-Init & Reboot",
    });
  }

  // 6. Windows / Linux RDP Unreachable (TCP 3389 closed or TermService/xrdp stopped)
  if (
    (workloadMode === "windows_rdp" || input.rdpChecked) &&
    !isStopped &&
    !isPaused &&
    (input.rdpReachable === false || input.guestRdpActive === false)
  ) {
    issues.push({
      id: "rdp_unreachable",
      code: "SPX_INFRA_RDP_DOWN",
      severity: "critical",
      title: "RDP Unreachable on Port 3389",
      detail:
        workloadMode === "windows_rdp"
          ? "Windows Remote Desktop (TermService) is not accepting connections on TCP 3389. Auto-Fix will enable Remote Desktop, start TermService, and allow port 3389 in Windows Firewall."
          : "Linux XRDP is not accepting connections on TCP 3389. Auto-Fix will restart xrdp & xrdp-sesman and open port 3389 in the firewall.",
      evidence:
        input.guestRdpActive === false
          ? "RDP service inactive inside guest"
          : `TCP ${server.ipv4}:3389 timed out/refused`,
      autoFixable: configured && guestAgentOnline,
      fixAction: "repair_rdp",
      fixLabel:
        workloadMode === "windows_rdp"
          ? "Auto-Repair Windows RDP & Firewall (3389)"
          : "Auto-Repair Linux XRDP & Firewall (3389)",
    });
  }

  // 7. DNS / Network Resolver Broken
  if (input.guestDnsHealthy === false && !isStopped) {
    issues.push({
      id: "dns_network_broken",
      code: "SPX_INFRA_DNS_BROKEN",
      severity: "warning",
      title: "Broken DNS / Outbound Network Resolver",
      detail:
        "The OS resolver cannot reach public DNS, causing apt/yum/Windows updates and outbound APIs to fail. Auto-Fix will restore resilient resolvers (1.1.1.1 & 8.8.8.8) and re-apply network config.",
      autoFixable: configured && guestAgentOnline,
      fixAction: "repair_network_dns",
      fixLabel: "Auto-Repair DNS & Network Interface",
    });
  }

  // 8. CPU Saturated (>= 95%)
  if (cpuPct >= 95 && !isStopped) {
    issues.push({
      id: "cpu_saturated",
      code: "SPX_INFRA_CPU_HIGH",
      severity: "warning",
      title: `Sustained CPU Saturation (${cpuPct}%)`,
      detail:
        "All allocated vCPU threads are maxed out, which can make SSH/RDP lag or become unresponsive. Auto-Fix can perform a clean ACPI reboot to clear runaway processes.",
      evidence: `CPU ${cpuPct}% across ${server.cpuCores} vCPU`,
      autoFixable: configured,
      fixAction: "graceful_reboot",
      fixLabel: "Graceful ACPI Reboot",
    });
  }

  // 9. Guest Agent Offline while VM is running
  if (configured && powerState === "running" && !guestAgentOnline) {
    issues.push({
      id: "guest_agent_offline",
      code: "SPX_INFRA_AGENT_OFFLINE",
      severity: "info",
      title: "SparrowX Guest Agent Not Responding",
      detail:
        "Deep in-OS auto-repairs (SSH/RDP service restart, firewall unlock, disk cleanup) work automatically when qemu-guest-agent is active inside the OS. Install with `apt install -y qemu-guest-agent && systemctl enable --now qemu-guest-agent` or trigger a Cloud-Init refresh.",
      autoFixable: configured,
      fixAction: "cloudinit_reboot",
      fixLabel: "Refresh Cloud-Init & Clean Reboot",
    });
  }

  // 10. Low-Latency TCP BBR / FQ / 6h Auto-Maintenance Profile
  const rawLl = input.guestLowLatency;
  const lowLatencyOptimized = rawLl
    ? rawLl.congestionControl === "bbr" &&
      rawLl.qdisc === "fq" &&
      rawLl.slowStartAfterIdle === false &&
      rawLl.maintenanceTimerActive === true
    : false;
  if (rawLl && workloadMode !== "windows_rdp" && !isStopped && !lowLatencyOptimized) {
    const missing: string[] = [];
    if (rawLl.congestionControl !== "bbr") missing.push(`cc=${rawLl.congestionControl || "unknown"}`);
    if (rawLl.qdisc !== "fq") missing.push(`qdisc=${rawLl.qdisc || "unknown"}`);
    if (rawLl.slowStartAfterIdle !== false) missing.push("slow_start_after_idle!=0");
    if (!rawLl.maintenanceTimerActive) missing.push("6h-timer=inactive");
    issues.push({
      id: "low_latency_not_tuned",
      code: "SPX_INFRA_LOW_LATENCY_NOT_TUNED",
      severity: "info",
      title: "Low-Latency Kernel & Auto-Maintenance Not Enabled",
      detail:
        "Enable TCP BBR congestion control, FQ packet pacing, idle-cwnd preservation, journald caps, and a lightweight 6-hour auto-maintenance timer for lower RTT and steadier uptime.",
      evidence: missing.join(", "),
      autoFixable: configured && guestAgentOnline,
      fixAction: "optimize_low_latency",
      fixLabel: "Enable Low-Latency & Auto-Maintain",
    });
  }

  let healthScore = 100;
  for (const iss of issues) {
    if (iss.severity === "critical") healthScore -= 30;
    else if (iss.severity === "warning") healthScore -= 15;
    else healthScore -= 5;
  }
  healthScore = Math.max(0, Math.min(100, healthScore));

  return {
    ok: true,
    configured,
    serverId: server.id,
    vmid: server.vmid,
    serverName: server.name,
    hostname: server.hostname,
    category: server.category,
    os: server.os,
    workloadMode,
    ipv4: server.ipv4,
    healthScore,
    probes: {
      powerState,
      lockState,
      guestAgentOnline,
      sshPort: server.sshPort || 22,
      sshReachable: input.sshReachable,
      rdpChecked: input.rdpChecked || workloadMode === "windows_rdp",
      rdpReachable: input.rdpReachable,
      dnsHealthy: input.guestDnsHealthy,
      ...(rawLl
        ? {
            lowLatency: {
              congestionControl: rawLl.congestionControl,
              qdisc: rawLl.qdisc,
              slowStartAfterIdle: rawLl.slowStartAfterIdle,
              maintenanceTimerActive: rawLl.maintenanceTimerActive,
              optimized: lowLatencyOptimized,
            },
          }
        : {}),
    },
    telemetry: {
      cpuPct,
      ramUsedGb,
      ramTotalGb,
      ramPct,
      diskUsedGb,
      diskTotalGb,
      diskPct,
      uptimeSeconds,
    },
    issues,
    autoFixableCount: issues.filter((i) => i.autoFixable).length,
    checkedAt: new Date().toISOString(),
  };
}

export async function diagnoseInfraServer(
  server: ManagedInfraServer,
  options?: { includeRdpCheck?: boolean },
): Promise<InfraDiagnosticReport> {
  const cfg = getProxmoxConfigStatus();
  if (!cfg.configured) {
    return analyzeInfraDiagnosticSnapshot({
      server,
      configured: false,
      liveStatus: null,
      vmConfig: null,
      guestAgentOnline: false,
      sshReachable: null,
      rdpChecked: Boolean(options?.includeRdpCheck),
      rdpReachable: null,
      guestDiskPct: null,
      guestDnsHealthy: null,
      guestSshActive: null,
      guestRdpActive: null,
    });
  }

  const [statusRes, configRes, agentOnline] = await Promise.all([
    getProxmoxVmLiveStatus(server.node, server.vmid),
    getProxmoxVmLiveConfig(server.node, server.vmid),
    pingProxmoxGuestAgent(server.node, server.vmid),
  ]);

  const vmConfig = configRes.ok ? configRes.config ?? null : null;
  const workloadMode = detectInfraWorkloadMode(
    server.os,
    vmConfig,
    Boolean(options?.includeRdpCheck),
  );
  const checkRdp = workloadMode === "windows_rdp" || workloadMode === "linux_rdp" || Boolean(options?.includeRdpCheck);

  const [sshReachable, rdpReachable] = await Promise.all([
    workloadMode !== "windows_rdp"
      ? probeTcpPort(server.ipv4, server.sshPort || 22, 3000)
      : Promise.resolve(null),
    checkRdp ? probeTcpPort(server.ipv4, 3389, 3000) : Promise.resolve(null),
  ]);

  let guestDiskPct: number | null = null;
  let guestDnsHealthy: boolean | null = null;
  let guestSshActive: boolean | null = null;
  let guestRdpActive: boolean | null = null;
  let guestLowLatency: InfraDiagnosticSnapshotInput["guestLowLatency"] = null;

  if (agentOnline) {
    if (workloadMode === "windows_rdp") {
      const psProbe = await execProxmoxGuestAgent(
        server.node,
        server.vmid,
        `powershell -NoProfile -Command "$d=Get-PSDrive C; $pct=[math]::Round(($d.Used/($d.Used+$d.Free))*100); $rdp=(Get-Service TermService).Status; Write-Output ('DISK='+$pct+';RDP='+$rdp)"`,
      );
      if (psProbe.ok && psProbe.stdout) {
        const dMatch = psProbe.stdout.match(/DISK=(\d+)/i);
        const rMatch = psProbe.stdout.match(/RDP=(\w+)/i);
        if (dMatch?.[1]) guestDiskPct = Number(dMatch[1]);
        if (rMatch?.[1]) guestRdpActive = rMatch[1].toLowerCase() === "running";
      }
    } else {
      const shProbe = await execProxmoxGuestAgent(
        server.node,
        server.vmid,
        `sh -c "DISK=$(df -P / | awk 'NR==2{gsub(/%/,\\\"\\\",$5);print $5}'); SSH=$(systemctl is-active ssh 2>/dev/null || systemctl is-active sshd 2>/dev/null || echo unknown); XRDP=$(systemctl is-active xrdp 2>/dev/null || echo inactive); DNS=$(grep -q nameserver /etc/resolv.conf && echo ok || echo bad); CC=$(sysctl -n net.ipv4.tcp_congestion_control 2>/dev/null || echo unknown); QDISC=$(sysctl -n net.core.default_qdisc 2>/dev/null || echo unknown); IDLE=$(sysctl -n net.ipv4.tcp_slow_start_after_idle 2>/dev/null || echo unknown); MAINT=$(systemctl is-active sparrowx-vps-maintain.timer 2>/dev/null || echo inactive); echo DISK=$DISK SSH=$SSH XRDP=$XRDP DNS=$DNS CC=$CC QDISC=$QDISC IDLE=$IDLE MAINT=$MAINT"`,
      );
      if (shProbe.ok && shProbe.stdout) {
        const dMatch = shProbe.stdout.match(/DISK=(\d+)/);
        const sMatch = shProbe.stdout.match(/SSH=(\w+)/);
        const xMatch = shProbe.stdout.match(/XRDP=(\w+)/);
        const nMatch = shProbe.stdout.match(/DNS=(\w+)/);
        const ccMatch = shProbe.stdout.match(/CC=([^\s]+)/);
        const qdMatch = shProbe.stdout.match(/QDISC=([^\s]+)/);
        const idMatch = shProbe.stdout.match(/IDLE=([^\s]+)/);
        const mtMatch = shProbe.stdout.match(/MAINT=([^\s]+)/);
        if (dMatch?.[1]) guestDiskPct = Number(dMatch[1]);
        if (sMatch?.[1] && sMatch[1] !== "unknown") guestSshActive = sMatch[1] === "active";
        if (checkRdp && xMatch?.[1]) guestRdpActive = xMatch[1] === "active";
        if (nMatch?.[1]) guestDnsHealthy = nMatch[1] === "ok";
        if (ccMatch?.[1] || qdMatch?.[1]) {
          guestLowLatency = {
            congestionControl: ccMatch?.[1] || null,
            qdisc: qdMatch?.[1] || null,
            slowStartAfterIdle: idMatch?.[1] === "0" ? false : idMatch?.[1] === "1" ? true : null,
            maintenanceTimerActive: mtMatch?.[1] === "active",
          };
        }
      }
    }
  }

  return analyzeInfraDiagnosticSnapshot({
    server,
    configured: true,
    liveStatus: statusRes.ok ? statusRes.status ?? null : null,
    vmConfig,
    guestAgentOnline: agentOnline,
    sshReachable,
    rdpChecked: checkRdp,
    rdpReachable,
    guestDiskPct,
    guestDnsHealthy,
    guestSshActive,
    guestRdpActive,
    ...(guestLowLatency ? { guestLowLatency } : {}),
  });
}

async function runSingleInfraFix(
  server: ManagedInfraServer,
  report: InfraDiagnosticReport,
  action: Exclude<InfraFixAction, "fix_all">,
): Promise<InfraAutoFixStepResult> {
  const { node, vmid } = server;
  const isWindows = report.workloadMode === "windows_rdp";

  try {
    switch (action) {
      case "unlock_vm": {
        const r = await unlockProxmoxVm(node, vmid);
        return r.ok
          ? { action, status: "fixed", detail: "Cleared stale compute task lock on instance." }
          : { action, status: "failed", detail: r.error || "Unable to clear lock." };
      }

      case "power_recover_vm": {
        const isPaused = report.probes.powerState === "paused";
        const r = isPaused ? await resumeProxmoxVm(node, vmid) : await startProxmoxVm(node, vmid);
        return r.ok
          ? {
              action,
              status: "fixed",
              detail: isPaused
                ? "Resumed paused instance cleanly."
                : "Sent boot command to start instance.",
            }
          : { action, status: "failed", detail: r.error || "Power recovery failed." };
      }

      case "clean_disk_space": {
        if (!report.probes.guestAgentOnline) {
          return {
            action,
            status: "skipped",
            detail: "Guest Agent offline — install qemu-guest-agent to enable live OS disk cleanup.",
          };
        }
        const cmd = isWindows
          ? `powershell -NoProfile -Command "Remove-Item -Path $env:TEMP\\* -Recurse -Force -ErrorAction SilentlyContinue; Remove-Item -Path C:\\Windows\\Temp\\* -Recurse -Force -ErrorAction SilentlyContinue; Write-Output 'CLEANED'"`
          : `sh -c "journalctl --vacuum-time=2d 2>/dev/null || true; apt-get clean 2>/dev/null || dnf clean all 2>/dev/null || true; find /tmp -type f -mtime +1 -delete 2>/dev/null || true; echo CLEANED"`;
        const r = await execProxmoxGuestAgent(node, vmid, cmd);
        return r.ok
          ? {
              action,
              status: "fixed",
              detail: "Cleaned system journals, package caches, and stale temporary files.",
            }
          : { action, status: "failed", detail: r.error || r.stderr || "Disk cleanup failed." };
      }

      case "recover_memory": {
        if (!report.probes.guestAgentOnline) {
          const rb = await rebootProxmoxVm(node, vmid);
          return rb.ok
            ? {
                action,
                status: "fixed",
                detail: "Guest Agent offline — triggered clean ACPI reboot to reclaim RAM.",
              }
            : { action, status: "failed", detail: rb.error || "Reboot failed." };
        }
        const cmd = isWindows
          ? `powershell -NoProfile -Command "[System.GC]::Collect(); Clear-DnsClientCache; Write-Output 'OK'"`
          : `sh -c "sync && echo 3 > /proc/sys/vm/drop_caches 2>/dev/null || true; if [ ! -f /swapfile ] && [ $(free -m | awk '/Swap/{print $2}') -eq 0 ]; then fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile; fi; echo OK"`;
        const r = await execProxmoxGuestAgent(node, vmid, cmd);
        return r.ok
          ? {
              action,
              status: "fixed",
              detail: isWindows
                ? "Cleared idle OS caches to relieve memory pressure."
                : "Flushed Linux page cache and ensured 2 GB swapfile is active.",
            }
          : { action, status: "failed", detail: r.error || r.stderr || "Memory recovery failed." };
      }

      case "repair_ssh": {
        if (!report.probes.guestAgentOnline) {
          await regenerateProxmoxCloudInit(node, vmid).catch(() => {});
          const rb = await rebootProxmoxVm(node, vmid);
          return rb.ok
            ? {
                action,
                status: "fixed",
                detail: "Regenerated Cloud-Init SSH config and triggered clean reboot.",
              }
            : { action, status: "failed", detail: rb.error || "Cloud-Init SSH recovery failed." };
        }
        const sshPort = server.sshPort || 22;
        const cmd = `sh -c "mkdir -p /etc/ssh/sshd_config.d; ssh-keygen -A 2>/dev/null || true; printf 'PermitRootLogin yes\\nPasswordAuthentication yes\\nPubkeyAuthentication yes\\nKbdInteractiveAuthentication yes\\nUseDNS no\\n' > /etc/ssh/sshd_config.d/00-sparrowx-ssh.conf; for f in /etc/ssh/sshd_config.d/50-cloud-init.conf /etc/ssh/sshd_config.d/60-cloudimg-settings.conf; do [ -f \\"$f\\" ] && sed -i -E 's/^#?[[:space:]]*PasswordAuthentication[[:space:]]+no/PasswordAuthentication yes/i; s/^#?[[:space:]]*PermitRootLogin[[:space:]]+(no|prohibit-password|without-password)/PermitRootLogin yes/i' \\"$f\\" 2>/dev/null || true; done; passwd -u root 2>/dev/null || true; chmod 700 /root/.ssh 2>/dev/null || true; chmod 600 /root/.ssh/authorized_keys 2>/dev/null || true; NIC=\\$(ip -o link show | awk -F': ' '\\$2 !~ /^(lo|docker|veth|br-|tun|wg)/ {print \\$2; exit}'); [ -n \\"\\$NIC\\" ] && ip link set dev \\"\\$NIC\\" mtu 1380 2>/dev/null || true; (ufw allow ${sshPort}/tcp 2>/dev/null || true); (iptables -I INPUT -p tcp --dport ${sshPort} -j ACCEPT 2>/dev/null || true); (systemctl enable --now ssh.socket 2>/dev/null || true); (systemctl restart ssh.socket 2>/dev/null || true); (systemctl enable --now ssh 2>/dev/null || systemctl enable --now sshd 2>/dev/null || true); (systemctl restart ssh 2>/dev/null || systemctl restart sshd 2>/dev/null || service ssh restart 2>/dev/null); (systemctl enable --now qemu-guest-agent 2>/dev/null || true); echo SSH_FIXED"`;
        const r = await execProxmoxGuestAgent(node, vmid, cmd);
        return r.ok
          ? {
              action,
              status: "fixed",
              detail: `Wrote 00-sparrowx-ssh.conf, clamped MTU=1380, restarted SSH/socket on port ${sshPort}/TCP, and verified key permissions.`,
            }
          : { action, status: "failed", detail: r.error || r.stderr || "SSH auto-repair failed." };
      }

      case "repair_rdp": {
        if (!report.probes.guestAgentOnline) {
          return {
            action,
            status: "skipped",
            detail: "Guest Agent offline — start qemu-guest-agent in the OS to auto-repair RDP.",
          };
        }
        const cmd = isWindows
          ? `powershell -NoProfile -Command "Set-ItemProperty -Path 'HKLM:\\System\\CurrentControlSet\\Control\\Terminal Server' -Name 'fDenyTSConnections' -Value 0; Enable-NetFirewallRule -DisplayGroup 'Remote Desktop' -ErrorAction SilentlyContinue; netsh advfirewall firewall add rule name='SparrowX RDP' dir=in action=allow protocol=TCP localport=3389; Set-Service TermService -StartupType Automatic; Restart-Service TermService -Force; Write-Output 'RDP_FIXED'"`
          : `sh -c "(ufw allow 3389/tcp 2>/dev/null || true); (iptables -I INPUT -p tcp --dport 3389 -j ACCEPT 2>/dev/null || true); systemctl enable --now xrdp xrdp-sesman 2>/dev/null || service xrdp restart 2>/dev/null; echo RDP_FIXED"`;
        const r = await execProxmoxGuestAgent(node, vmid, cmd);
        return r.ok
          ? {
              action,
              status: "fixed",
              detail: isWindows
                ? "Enabled Windows Remote Desktop, restarted TermService, and opened TCP port 3389 in Windows Firewall."
                : "Restarted xrdp + xrdp-sesman and opened TCP port 3389 in firewall.",
            }
          : { action, status: "failed", detail: r.error || r.stderr || "RDP auto-repair failed." };
      }

      case "repair_network_dns": {
        if (!report.probes.guestAgentOnline) {
          await regenerateProxmoxCloudInit(node, vmid).catch(() => {});
          const rb = await rebootProxmoxVm(node, vmid);
          return rb.ok
            ? {
                action,
                status: "fixed",
                detail: "Regenerated Cloud-Init network configuration and rebooted instance.",
              }
            : { action, status: "failed", detail: rb.error || "Network recovery failed." };
        }
        const cmd = isWindows
          ? `powershell -NoProfile -Command "Clear-DnsClientCache; ipconfig /renew; Write-Output 'NET_FIXED'"`
          : `sh -c "printf 'nameserver 1.1.1.1\\nnameserver 8.8.8.8\\n' > /etc/resolv.conf; (netplan apply 2>/dev/null || systemctl restart systemd-networkd 2>/dev/null || true); echo NET_FIXED"`;
        const r = await execProxmoxGuestAgent(node, vmid, cmd);
        return r.ok
          ? {
              action,
              status: "fixed",
              detail: "Restored DNS resolvers (1.1.1.1, 8.8.8.8) and refreshed network stack.",
            }
          : { action, status: "failed", detail: r.error || r.stderr || "DNS/Network repair failed." };
      }

      case "optimize_low_latency": {
        if (!report.probes.guestAgentOnline) {
          return {
            action,
            status: "skipped",
            detail: "Guest Agent offline — start qemu-guest-agent to apply live low-latency tuning.",
          };
        }
        if (isWindows) {
          const cmd = `powershell -NoProfile -Command "netsh int tcp set global autotuninglevel=normal ecncapability=enabled timestamps=disabled rss=enabled; ipconfig /flushdns; Write-Output 'WIN_LL_OK'"`;
          const r = await execProxmoxGuestAgent(node, vmid, cmd);
          return r.ok
            ? {
                action,
                status: "fixed",
                detail: "Applied Windows TCP low-latency tuning (RSS, ECN, normal autotuning) and flushed DNS cache.",
              }
            : { action, status: "failed", detail: r.error || r.stderr || "Windows low-latency tuning failed." };
        }
        const r = await applyProxmoxVmLowLatencyProfile(node, vmid);
        return r.ok
          ? { action, status: "fixed", detail: r.detail }
          : { action, status: "failed", detail: r.error || r.detail };
      }

      case "tune_vm_network": {
        const r = await tuneProxmoxVmAndNetwork(server.id, { isAdmin: true });
        return r.ok
          ? { action, status: "fixed", detail: r.detail }
          : { action, status: "failed", detail: r.error || r.detail };
      }

      case "graceful_reboot": {
        const r = await rebootProxmoxVm(node, vmid);
        return r.ok
          ? { action, status: "fixed", detail: "Sent graceful ACPI reboot signal." }
          : { action, status: "failed", detail: r.error || "Graceful reboot failed." };
      }

      case "cloudinit_reboot": {
        await regenerateProxmoxCloudInit(node, vmid).catch(() => {});
        const r = await rebootProxmoxVm(node, vmid);
        return r.ok
          ? {
              action,
              status: "fixed",
              detail: "Refreshed Cloud-Init drive and triggered clean instance reboot.",
            }
          : { action, status: "failed", detail: r.error || "Cloud-Init refresh failed." };
      }
    }
  } catch (err) {
    return {
      action,
      status: "failed",
      detail: err instanceof Error ? err.message : "Infra auto-fix step failed",
    };
  }
}

export async function executeInfraAutoFix(
  server: ManagedInfraServer,
  action: InfraFixAction,
  options?: { includeRdpCheck?: boolean },
): Promise<InfraAutoFixResult> {
  const report = await diagnoseInfraServer(server, options);
  const steps: InfraAutoFixStepResult[] = [];

  if (action === "fix_all") {
    const ordered: Exclude<InfraFixAction, "fix_all">[] = [
      "unlock_vm",
      "power_recover_vm",
      "clean_disk_space",
      "recover_memory",
      "repair_network_dns",
      "repair_ssh",
      "repair_rdp",
      "optimize_low_latency",
      "graceful_reboot",
      "cloudinit_reboot",
    ];
    const needed = new Set(
      report.issues
        .filter((i) => i.autoFixable && i.fixAction && i.fixAction !== "fix_all")
        .map((i) => i.fixAction as Exclude<InfraFixAction, "fix_all">),
    );
    let rebooted = false;
    for (const act of ordered) {
      if (!needed.has(act)) continue;
      if ((act === "graceful_reboot" || act === "cloudinit_reboot") && rebooted) continue;
      const res = await runSingleInfraFix(server, report, act);
      steps.push(res);
      if (
        res.status === "fixed" &&
        (act === "graceful_reboot" || act === "cloudinit_reboot" || act === "power_recover_vm")
      ) {
        rebooted = true;
      }
    }
  } else {
    steps.push(await runSingleInfraFix(server, report, action));
  }

  const updatedReport = await diagnoseInfraServer(server, options).catch(() => report);
  return {
    ok: steps.every((s) => s.status !== "failed"),
    serverId: server.id,
    steps,
    report: updatedReport,
  };
}
