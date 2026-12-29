import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyzeGameDiagnosticSnapshot,
  classifyEggFamily,
} from "@/services/game/server/game-autofix.server";
import {
  analyzeInfraDiagnosticSnapshot,
  detectInfraWorkloadMode,
} from "@/services/infra/server/infra-autofix.server";
import { GameDiagnosticsPanel } from "@/services/game/components/GameDiagnosticsPanel";
import { InfraDiagnosticsPanel } from "@/services/infra/components/InfraDiagnosticsPanel";
import type { ServerConfigView, ServerView } from "@/services/game/lib/portal-types";
import type { ManagedInfraServer } from "@/services/infra/server/proxmox.server";

function makeBaseGameConfig(overrides: Partial<ServerConfigView> = {}): ServerConfigView {
  return {
    serverId: 42,
    identifier: "a1b2c3d4",
    name: "Survival SMP",
    description: "",
    nestId: 1,
    nestName: "Minecraft",
    eggId: 3,
    eggName: "Paper",
    startup: "java -Xms128M -Xmx{{SERVER_MEMORY}}M -jar {{SERVER_JARFILE}}",
    dockerImage: "ghcr.io/pterodactyl/yolks:java_17",
    dockerImages: {
      "Java 17": "ghcr.io/pterodactyl/yolks:java_17",
      "Java 21": "ghcr.io/pterodactyl/yolks:java_21",
    },
    variables: [
      {
        name: "Server Jar File",
        description: "Jar filename",
        envVariable: "SERVER_JARFILE",
        defaultValue: "server.jar",
        serverValue: "server.jar",
        userViewable: true,
        userEditable: true,
        rules: "required|string",
      },
    ],
    limits: { memory: 4096, swap: 0, disk: 20480, io: 500, cpu: 200 },
    featureLimits: { databases: 1, allocations: 1, backups: 2 },
    address: "in1.sparrowx.net:25565",
    panelUrl: "https://game.panel.sparrowx.net",
    ...overrides,
  };
}

function makeBaseInfraServer(overrides: Partial<ManagedInfraServer> = {}): ManagedInfraServer {
  return {
    id: "srv-101",
    ownerEmail: "owner@sparrowx.net",
    vmid: 101,
    node: "pve",
    name: "sg-xeon-01",
    hostname: "sg-xeon-01.sparrowx.net",
    category: "vps",
    planId: "xeon-vps-2",
    planName: "Core VPS-2 8GB",
    region: "Singapore",
    os: "Ubuntu 24.04 LTS",
    status: "running",
    ipv4: "198.51.100.42",
    extraIpv4s: [],
    ipv6: "2001:db8::42",
    rdns: "sg-xeon-01.sparrowx.net",
    sshUser: "root",
    sshPort: 22,
    sshKeys: [],
    wireguardEnabled: false,
    wireguardIp: "10.90.0.2",
    ddosMode: "XDP/eBPF Always-On",
    cpuCores: 4,
    cpuUsagePct: 18,
    ramTotalGb: 8,
    ramUsedGb: 2.1,
    diskTotalGb: 80,
    diskUsedGb: 18,
    bandwidthUsedTb: 0.4,
    bandwidthQuotaTb: 8,
    uptimeSeconds: 86400,
    monthlyPriceInr: 1499,
    nextDueDate: "2027-01-01",
    proxmoxBacked: true,
    snapshots: [],
    ...overrides,
  };
}

describe("SparrowX Game Master Auto-Diagnostic Engine (All 321+ Eggs)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("classifies diverse egg families accurately across game, bot, and app runtimes", () => {
    expect(classifyEggFamily("Paper", "Minecraft", "yolks:java_21", "java -jar server.jar")).toBe(
      "minecraft_java",
    );
    expect(classifyEggFamily("Bedrock Dedicated", "Minecraft", "debian", "./bedrock_server")).toBe(
      "minecraft_bedrock",
    );
    expect(classifyEggFamily("FiveM txAdmin", "GTA", "alpine", "run.sh")).toBe("fivem_redm");
    expect(classifyEggFamily("open.mp", "SA-MP", "debian", "./omp-server")).toBe("samp_omp");
    expect(classifyEggFamily("Palworld", "Steam", "steamcmd", "./PalServer.sh")).toBe(
      "steamcmd_game",
    );
    expect(classifyEggFamily("Discord.js Bot", "Bots", "nodejs_22", "node index.js")).toBe("nodejs");
    expect(classifyEggFamily("Python Bot", "Bots", "python_3.12", "python main.py")).toBe("python");
  });

  it("detects Minecraft EULA, missing JAR (upstream import), Java 21 mismatch, port mismatch, and disk full", () => {
    const report = analyzeGameDiagnosticSnapshot({
      config: makeBaseGameConfig(),
      resources: {
        state: "offline",
        isSuspended: false,
        memoryBytes: 512 * 1048576,
        memoryMb: 512,
        cpuAbsolute: 0,
        diskBytes: 19600 * 1048576,
        diskMb: 19600,
        uptimeMs: 0,
      },
      rootFiles: [{ name: "server.properties", size: 420, isFile: true, modifiedAt: "" }],
      eulaContent: "eula=false",
      serverPropertiesContent: "server-port=25570\nserver-ip=127.0.0.1\n",
      serverCfgContent: null,
      packageJsonContent: null,
      requirementsTxtContent: null,
      logContent:
        "Error: LinkageError occurred while loading main class\nUnsupportedClassVersionError: compiled by a more recent version of the Java Runtime (class file version 65.0)\nFAILED TO BIND TO PORT",
      clientApiConfigured: true,
    });

    const actions = report.issues.map((i) => i.fixAction);
    expect(actions).toContain("accept_eula");
    expect(actions).toContain("import_minecraft_jar");
    expect(actions).toContain("switch_java_21");
    expect(actions).toContain("fix_port_binding");
    expect(actions).toContain("clean_disk_logs");
    expect(report.issues.find((i) => i.fixAction === "import_minecraft_jar")?.importsFromInternet).toBe(
      true,
    );
    expect(report.autoFixableCount).toBeGreaterThanOrEqual(5);
  });

  it("extracts missing Python module and detects FiveM missing server.cfg", () => {
    const pyReport = analyzeGameDiagnosticSnapshot({
      config: makeBaseGameConfig({
        eggName: "Discord.py Bot",
        nestName: "Bots",
        dockerImage: "ghcr.io/pterodactyl/yolks:python_3.12",
        startup: "python main.py",
        variables: [],
      }),
      resources: {
        state: "offline",
        isSuspended: false,
        memoryBytes: 64 * 1048576,
        memoryMb: 64,
        cpuAbsolute: 0,
        diskBytes: 50 * 1048576,
        diskMb: 50,
        uptimeMs: 0,
      },
      rootFiles: [{ name: "main.py", size: 512, isFile: true, modifiedAt: "" }],
      eulaContent: null,
      serverPropertiesContent: null,
      serverCfgContent: null,
      packageJsonContent: null,
      requirementsTxtContent: "",
      logContent: "Traceback:\nModuleNotFoundError: No module named 'discord'",
      clientApiConfigured: true,
    });

    const pyIssue = pyReport.issues.find((i) => i.fixAction === "fix_python_deps");
    expect(pyIssue).toBeTruthy();
    expect(pyIssue?.meta?.module).toBe("discord.py");
    expect(pyIssue?.importsFromInternet).toBe(true);

    const fivemReport = analyzeGameDiagnosticSnapshot({
      config: makeBaseGameConfig({
        eggName: "FiveM",
        nestName: "GTA",
        dockerImage: "ghcr.io/pterodactyl/yolks:alpine",
        startup: "./run.sh +exec server.cfg",
        variables: [],
      }),
      resources: null,
      rootFiles: [{ name: "alpine", size: 4096, isFile: false, modifiedAt: "" }],
      eulaContent: null,
      serverPropertiesContent: null,
      serverCfgContent: null,
      packageJsonContent: null,
      requirementsTxtContent: null,
      logContent: "Could not open server.cfg",
      clientApiConfigured: true,
    });
    expect(fivemReport.issues.some((i) => i.fixAction === "fix_fivem_cfg")).toBe(true);
  });

  it("renders GameDiagnosticsPanel, runs scan, and displays Master Auto-Fix CTA", async () => {
    const mockReport = analyzeGameDiagnosticSnapshot({
      config: makeBaseGameConfig(),
      resources: null,
      rootFiles: [],
      eulaContent: "eula=false",
      serverPropertiesContent: null,
      serverCfgContent: null,
      packageJsonContent: null,
      requirementsTxtContent: null,
      logContent: "You need to agree to the EULA in order to run the server.",
      clientApiConfigured: true,
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(mockReport), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const srv: ServerView = {
      id: "42",
      identifier: "a1b2c3d4",
      name: "Survival SMP",
      service: "minecraft",
      eggName: "Paper",
      planName: "Diamond SMP",
      status: "OFFLINE",
      address: "in1.sparrowx.net:25565",
      ramLimitMb: 4096,
      cpuLimit: 200,
      diskLimitGb: 20,
      ramUsedMb: 0,
      cpuUsed: 0,
      expiresAt: null,
      manageUrl: "https://game.panel.sparrowx.net/server/a1b2c3d4",
    };

    render(<GameDiagnosticsPanel servers={[srv]} />);
    fireEvent.click(screen.getByRole("button", { name: /Run Diagnostic Scan/i }));

    await waitFor(() => {
      expect(screen.getByText(/Minecraft EULA Not Accepted/i)).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: /Yes, Auto-Fix All & Boot Server/i })).toBeTruthy();
  });
});

describe("SparrowX Infra Ultra-Smart Diagnostic Engine (VPS / VDS / RDP)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("detects workload modes and diagnoses Windows RDP, Linux SSH, lock, disk, and OOM failures", () => {
    expect(detectInfraWorkloadMode("Windows Server 2022 RDP")).toBe("windows_rdp");
    expect(detectInfraWorkloadMode("Ubuntu 24.04 LTS", null, false)).toBe("linux_vps_vds");
    expect(detectInfraWorkloadMode("Ubuntu 24.04 LTS", null, true)).toBe("linux_rdp");

    const winServer = makeBaseInfraServer({ os: "Windows Server 2022", category: "vds" });
    const winReport = analyzeInfraDiagnosticSnapshot({
      server: winServer,
      configured: true,
      liveStatus: {
        status: "running",
        lock: "backup",
        cpuPct: 45,
        ramUsedGb: 7.6,
        ramTotalGb: 8,
        ramPct: 95,
        diskUsedGb: 74,
        diskTotalGb: 80,
        diskPct: 93,
        uptimeSeconds: 1200,
        agentConfigured: true,
      },
      vmConfig: { ostype: "win11" },
      guestAgentOnline: true,
      sshReachable: null,
      rdpChecked: true,
      rdpReachable: false,
      guestDiskPct: 93,
      guestDnsHealthy: false,
      guestSshActive: null,
      guestRdpActive: false,
    });

    const actions = winReport.issues.map((i) => i.fixAction);
    expect(actions).toContain("unlock_vm");
    expect(actions).toContain("clean_disk_space");
    expect(actions).toContain("recover_memory");
    expect(actions).toContain("repair_rdp");
    expect(actions).toContain("repair_network_dns");
    expect(winReport.workloadMode).toBe("windows_rdp");
  });

  it("renders InfraDiagnosticsPanel and runs live scan with Auto-Fix All prompt", async () => {
    const linuxServer = makeBaseInfraServer();
    const mockReport = analyzeInfraDiagnosticSnapshot({
      server: linuxServer,
      configured: true,
      liveStatus: {
        status: "running",
        cpuPct: 22,
        ramUsedGb: 2,
        ramTotalGb: 8,
        ramPct: 25,
        diskUsedGb: 20,
        diskTotalGb: 80,
        diskPct: 25,
        uptimeSeconds: 3600,
        agentConfigured: true,
      },
      vmConfig: { ostype: "l26" },
      guestAgentOnline: true,
      sshReachable: false,
      rdpChecked: false,
      rdpReachable: null,
      guestDiskPct: 25,
      guestDnsHealthy: true,
      guestSshActive: false,
      guestRdpActive: null,
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(mockReport), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    render(<InfraDiagnosticsPanel server={linuxServer} />);
    fireEvent.click(screen.getByRole("button", { name: /Run Deep Diagnostic/i }));

    await waitFor(() => {
      expect(screen.getByText(/SSH Unreachable on Port 22/i)).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: /Yes, Auto-Fix All & Recover/i })).toBeTruthy();
  });
});
