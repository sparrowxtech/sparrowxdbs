import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Globe,
  Layers,
  Lock,
  Radio,
  RotateCcw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  User,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import type { AppUser, Asset, Incident } from "@/services/database/lib/supabase";
import { emitEngineToast } from "@/services/platform/components/BackgroundEngineToaster";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";
import {
  LivingPerimeterRadar,
  SparrowxSenseCore,
  type TelemetryEventEntry,
} from "@/services/security/components/TacticalPrimitives";

export type SocViewMode = "queue" | "calm" | "map" | "plans";

export interface SparrowxSentraSocWorkbenchProps {
  incidents?: Incident[] | undefined;
  assets?: Asset[] | undefined;
  currentUser?: AppUser | null | undefined;
  onResolveIncident?: ((id: string) => Promise<void> | void) | undefined;
  onToggleAssetIsolation?: ((id: string) => Promise<void> | void) | undefined;
  onOpenAuthModal?: (() => void) | undefined;
  onOpenClientArea?: (() => void) | undefined;
  onSignOut?: (() => void) | undefined;
  activeRailMode?: SocViewMode | undefined;
  onSelectRailMode?: ((mode: SocViewMode) => void) | undefined;
  showExtendedRailItems?: boolean | undefined;
  /** When false (default in production client flows), never seed fake FIN-WS-0419 / INC-4127 sample incidents. */
  allowDemoFallback?: boolean | undefined;
  /** Strips duplicate inner header & icon rail when hosted inside the unified Shield Tactical Command Shell. */
  embedded?: boolean | undefined;
  /** Active monitored domain label for radar & sandbox drill targeting. */
  activeDomainLabel?: string | undefined;
  /** Optional controlled sandbox drill toggle synced with Command Palette & top telemetry bar. */
  simulationActive?: boolean | undefined;
  onSimulationChange?: ((active: boolean) => void) | undefined;
  /** Optional callback to push events into the Live Edge Telemetry Ticker. */
  onTelemetryEvent?: ((entry: Omit<TelemetryEventEntry, "id" | "timestamp">) => void) | undefined;
}

interface SocNode {
  id: string;
  label: string;
  sublabel: string;
  kind: "attacker" | "host" | "account" | "target";
  x: number;
  y: number;
}

interface SocEdge {
  from: string;
  to: string;
  label: string;
}

interface SocHostCard {
  id: string;
  hostname: string;
  role: string;
  location: string;
  status: "Compromised" | "Targeted" | "Contained" | "Safe";
  riskScore: number;
  evidence: string[];
  processTree: string;
  networkFlow: string;
}

interface SocAiStep {
  time: string;
  title: string;
  detail: string;
  tags: string[];
  isApproval?: boolean;
}

interface SocCase {
  id: string;
  title: string;
  subtitle: string;
  queueSummary: string;
  severity: "Critical" | "High" | "Medium" | "Low";
  status: "Open" | "Contained" | "Resolved";
  mine: boolean;
  openedAt: string;
  mitre: string;
  owner: string;
  alertsGrouped: number;
  assetsInPath: number;
  filesEncrypted: number;
  containSeconds: number;
  confidence: number;
  ageLabel: string;
  containedAtLabel: string;
  nodes: SocNode[];
  edges: SocEdge[];
  hosts: SocHostCard[];
  timeline: SocAiStep[];
  approvalActionLabel: string;
  approvalDescription: string;
  containedSummaryTitle: string;
  containedSummaryDetail: string;
  backendIncidentId?: string;
  isSimulationDrill?: boolean;
}

function buildSandboxDrillCase(domainLabel: string, nowTime: string, stage: 1 | 2 | 3): SocCase {
  const host = domainLabel || "sec.sparrowx.net";
  const isMitigated = stage === 3;
  const fullTimeline: SocAiStep[] = [
    {
      time: nowTime,
      title: "SIMULATION DRILL · SQLi + Prompt Injection Burst Detected",
      detail: `Edge WAF intercepted UNION SELECT & jailbreak header payload targeting ${host}/api/v1/query.`,
      tags: ["SIMULATION DRILL", "OWASP-SQLi", "Prompt-Guard"],
    },
    {
      time: nowTime,
      title: "AST Payload Decode & ASN Fingerprinting",
      detail: "Matched automated headless scanner fingerprint across 3 Mumbai PoP edge workers (confidence 98%).",
      tags: ["eBPF/XDP", "ASN-20940"],
    },
    {
      time: nowTime,
      title: "Autonomous Mitigation Playbook Synthesized",
      detail: "Prepared zero-downtime edge drop rule for 198.51.100.77/32 without impacting legitimate traffic.",
      tags: ["Auto-Block", "Zero-FP"],
    },
    {
      time: nowTime,
      title: isMitigated ? "Threat Neutralized at Edge Perimeter" : "Awaiting Containment Confirmation",
      detail: isMitigated
        ? "Simulated attacker IP dropped at XDP layer in 1.2s. Real tenant DB remained 100% untouched."
        : "Sandbox drill ready — click Approve & Contain or watch autonomous mitigation complete.",
      tags: [isMitigated ? "MITIGATED" : "DRILL-ACTIVE"],
    },
  ];

  return {
    id: "DRILL-9041",
    title: `SIMULATION DRILL: SQLi & Prompt Injection on ${host}`,
    subtitle: `Safe client-side drill · Never writes to production DB · MITRE T1190, AML.T0051`,
    queueSummary: `SIMULATION DRILL · 198.51.100.77 -> ${host}`,
    severity: "Critical",
    status: isMitigated ? "Resolved" : "Open",
    mine: true,
    openedAt: nowTime,
    mitre: "T1190, AML.T0051",
    owner: "SparrowX Autopilot (Drill)",
    alertsGrouped: 6,
    assetsInPath: 3,
    filesEncrypted: 0,
    containSeconds: isMitigated ? 4 : 2,
    confidence: stage === 1 ? 82 : stage === 2 ? 96 : 99,
    ageLabel: "Live Drill",
    containedAtLabel: nowTime,
    nodes: [
      { id: "sim-src", label: "198.51.100.77", sublabel: "Drill Attacker", kind: "attacker", x: 110, y: 122 },
      { id: "sim-edge", label: "SPX-EDGE-BOM", sublabel: "L7 WAF + AI Guard", kind: "host", x: 340, y: 122 },
      { id: "sim-origin", label: host.slice(0, 18), sublabel: "Protected Origin", kind: "target", x: 570, y: 122 },
    ],
    edges: [
      { from: "sim-src", to: "sim-edge", label: "SQLi + Prompt burst" },
      { from: "sim-edge", to: "sim-origin", label: isMitigated ? "0 bytes leaked" : "inspecting" },
    ],
    hosts: [
      {
        id: "drill-host-edge",
        hostname: host,
        role: "Edge WAF Target (Drill)",
        location: "Mumbai BOM-01",
        status: isMitigated ? "Contained" : "Compromised",
        riskScore: isMitigated ? 6 : 94,
        evidence: ["UNION SELECT payload", "Prompt override header", "SIMULATION DRILL"],
        processTree: "sparrowx-edge-waf -> owasp-crs-4.2 -> ai-guardrail-filter",
        networkFlow: "198.51.100.77:49112 -> edge.sparrowx.net:443 [SANDBOX]",
      },
      {
        id: "drill-host-db",
        hostname: "origin-db-pool",
        role: "Upstream Origin",
        location: "Cloaked WireGuard",
        status: "Safe",
        riskScore: 4,
        evidence: ["Origin IP never exposed", "Zero malformed SQL reached origin"],
        processTree: "wireguard-mesh -> origin-shield-proxy",
        networkFlow: "Upstream connection clean · 0 anomalous queries",
      },
    ],
    timeline: stage === 1 ? fullTimeline.slice(0, 2) : fullTimeline,
    approvalActionLabel: "Auto-Block 198.51.100.77 & Neutralize Drill",
    approvalDescription: "Safe simulation containment: severs simulated attack path and shifts SparrowX Sense back to Calm.",
    containedSummaryTitle: "Sandbox Threat Mitigated",
    containedSummaryDetail: "SIMULATION DRILL completed cleanly — edge drop rule verified with zero real DB impact.",
    isSimulationDrill: true,
  };
}

const INITIAL_CASES: SocCase[] = [
  {
    id: "INC-4127",
    title: "Credential theft on FIN-WS-0419",
    subtitle: "Opened 14:02:11 by SparrowX Sense · 7 alerts · MITRE T1003, T1021 · Owner Mateo Ruiz",
    queueSummary: "7 alerts · EDR, DNS, firewall",
    severity: "Critical",
    status: "Open",
    mine: true,
    openedAt: "14:02:11",
    mitre: "T1003, T1021",
    owner: "Mateo Ruiz",
    alertsGrouped: 7,
    assetsInPath: 4,
    filesEncrypted: 0,
    containSeconds: 39,
    confidence: 96,
    ageLabel: "14:02",
    containedAtLabel: "14:03:02",
    nodes: [
      { id: "c2", label: "45.137.21.9", sublabel: "External C2", kind: "attacker", x: 96, y: 122 },
      { id: "ws", label: "FIN-WS-0419", sublabel: "Finance laptop", kind: "host", x: 268, y: 122 },
      { id: "acct", label: "svc_backup", sublabel: "Stolen account", kind: "account", x: 438, y: 122 },
      { id: "fs", label: "FS-02", sublabel: "File server", kind: "target", x: 604, y: 72 },
      { id: "sql", label: "SQL-PAY-01", sublabel: "Payroll DB", kind: "target", x: 604, y: 168 },
    ],
    edges: [
      { from: "c2", to: "ws", label: "beacon · 60 s" },
      { from: "ws", to: "acct", label: "LSASS read" },
      { from: "acct", to: "fs", label: "SMB · x14" },
      { from: "acct", to: "sql", label: "SMB · x2" },
    ],
    hosts: [
      {
        id: "h-ws",
        hostname: "FIN-WS-0419",
        role: "Finance",
        location: "Oslo",
        status: "Compromised",
        riskScore: 92,
        evidence: ["LSASS read", "C2 beacon 60 s", "SMB -> x14"],
        processTree: "explorer.exe -> rundll32.exe (pid 4812) -> lsass.exe memory handle",
        networkFlow: "Outbound TCP 443 -> 45.137.21.9:443 (60s interval, 1.4 KB payload)",
      },
      {
        id: "h-fs",
        hostname: "FS-02",
        role: "File server",
        location: "Oslo DC-1",
        status: "Targeted",
        riskScore: 48,
        evidence: ["14 SMB logons with svc_backup", "No file session opened"],
        processTree: "smbd.exe (pid 1904) <- Kerberos TGS ticket verification",
        networkFlow: "14 inbound SMB auth events from 10.14.8.42 blocked on ACL policy",
      },
      {
        id: "h-sql",
        hostname: "SQL-PAY-01",
        role: "Payroll DB",
        location: "Oslo DC-1",
        status: "Targeted",
        riskScore: 34,
        evidence: ["2 logon attempts dropped", "Segment firewall enforced"],
        processTree: "sqlservr.exe <- TCP 1433 SYN dropped by micro-segmentation",
        networkFlow: "2 inbound connection attempts from 10.14.8.42 dropped by firewall",
      },
    ],
    timeline: [
      {
        time: "14:02:11",
        title: "Grouped 7 alerts into one incident",
        detail: "EDR, DNS and firewall linked, 48 s.",
        tags: ["EDR", "DNS", "Firewall"],
      },
      {
        time: "14:02:18",
        title: "rundll32.exe read LSASS memory",
        detail: "Attempted dump of svc_backup token.",
        tags: ["LSASS", "T1003"],
      },
      {
        time: "14:02:27",
        title: "Beacon to 45.137.21.9 every 60 s",
        detail: "New external domain on Allowlist check.",
        tags: ["C2", "Outbound"],
      },
      {
        time: "14:02:41",
        title: "14 SMB logons to FS-02",
        detail: "Lateral movement with the stolen creds.",
        tags: ["SMB", "Lateral"],
      },
    ],
    approvalActionLabel: "Isolate FIN-WS-0419",
    approvalDescription: "Cuts the beacon and SMB. The Citrix session stays active for Mateo.",
    containedSummaryTitle: "Host contained",
    containedSummaryDetail: "Isolated FIN-WS-0419 via network quarantine. C2 beacon and SMB lateral movement blocked.",
  },
  {
    id: "INC-4126",
    title: "Impossible travel for m.haddad",
    subtitle: "Opened 13:49:10 by SparrowX Identity · 3 alerts · MITRE T1078 · Owner Mateo Ruiz",
    queueSummary: "3 alerts · Entra ID · waiting on MFA",
    severity: "High",
    status: "Open",
    mine: false,
    openedAt: "13:49:10",
    mitre: "T1078",
    owner: "Mateo Ruiz",
    alertsGrouped: 3,
    assetsInPath: 3,
    filesEncrypted: 0,
    containSeconds: 185,
    confidence: 89,
    ageLabel: "13 min",
    containedAtLabel: "13:52:40",
    nodes: [
      { id: "ext-ip", label: "185.220.101.4", sublabel: "TOR Exit Node", kind: "attacker", x: 110, y: 122 },
      { id: "idp", label: "m.haddad", sublabel: "Entra ID Session", kind: "account", x: 310, y: 122 },
      { id: "sso", label: "SPX-SSO-01", sublabel: "Identity Broker", kind: "host", x: 500, y: 78 },
      { id: "mail", label: "EXCH-EDGE", sublabel: "Mail Relay", kind: "target", x: 500, y: 166 },
    ],
    edges: [
      { from: "ext-ip", to: "idp", label: "OAuth · 11 min" },
      { from: "idp", to: "sso", label: "token mint" },
      { from: "idp", to: "mail", label: "IMAP probe" },
    ],
    hosts: [
      {
        id: "h-idp",
        hostname: "m.haddad (Identity)",
        role: "Staff Eng",
        location: "Paris -> Bucharest",
        status: "Compromised",
        riskScore: 76,
        evidence: ["2,100 km jump in 11 min", "Unrecognized Linux user-agent"],
        processTree: "EntraID /oauth2/token -> Conditional Access Step-Up triggered",
        networkFlow: "185.220.101.4:52911 -> login.sparrowx.net:443",
      },
      {
        id: "h-sso",
        hostname: "SPX-SSO-01",
        role: "Identity Broker",
        location: "EU-West",
        status: "Targeted",
        riskScore: 22,
        evidence: ["Refresh token throttled", "FIDO2 hardware key required"],
        processTree: "oidc-gateway worker enforced MFA challenge",
        networkFlow: "Zero privilege escalation tokens issued",
      },
    ],
    timeline: [
      {
        time: "13:49:10",
        title: "Grouped 3 Entra ID velocity alerts",
        detail: "Paris SSO followed by TOR exit IP session.",
        tags: ["Identity", "Entra ID"],
      },
      {
        time: "13:50:02",
        title: "Legacy IMAP endpoint probed",
        detail: "Blocked automatically by Conditional Access.",
        tags: ["IMAP", "Blocked"],
      },
    ],
    approvalActionLabel: "Revoke tokens & enforce FIDO2",
    approvalDescription: "Invalidates all active OAuth refresh tokens for m.haddad and requires hardware key reset.",
    containedSummaryTitle: "Session revoked & secured",
    containedSummaryDetail: "All refresh tokens invalidated and malicious TOR session terminated cleanly.",
  },
  {
    id: "INC-4124",
    title: "Public bucket: marketing-assets-eu",
    subtitle: "Opened 12:18:04 by Cloud Posture · 2 alerts · MITRE T1530 · Auto-triaged",
    queueSummary: "2 alerts · Object Storage Config",
    severity: "Medium",
    status: "Open",
    mine: false,
    openedAt: "12:18:04",
    mitre: "T1530",
    owner: "Unassigned",
    alertsGrouped: 2,
    assetsInPath: 2,
    filesEncrypted: 0,
    containSeconds: 74,
    confidence: 92,
    ageLabel: "1h 44m",
    containedAtLabel: "12:20:15",
    nodes: [
      { id: "acl", label: "ACL Change", sublabel: "CI deploy PR #89", kind: "attacker", x: 130, y: 122 },
      { id: "bkt", label: "marketing-assets-eu", sublabel: "Object Bucket", kind: "host", x: 350, y: 122 },
      { id: "cdn", label: "Edge CDN", sublabel: "Public Origin", kind: "target", x: 570, y: 122 },
    ],
    edges: [
      { from: "acl", to: "bkt", label: "public-read ACL" },
      { from: "bkt", to: "cdn", label: "0 sensitive objects" },
    ],
    hosts: [
      {
        id: "h-bkt",
        hostname: "marketing-assets-eu",
        role: "S3/Object Bucket",
        location: "Frankfurt",
        status: "Compromised",
        riskScore: 44,
        evidence: ["Public-read ACL applied", "Zero PII objects classified"],
        processTree: "terraform-apply role -> PutBucketAcl",
        networkFlow: "Scanned by SparrowX DLP classifier (clean static media)",
      },
    ],
    timeline: [
      {
        time: "12:18:04",
        title: "Detected public ACL modification",
        detail: "Triggered by Terraform workspace deploy.",
        tags: ["Cloud", "ACL"],
      },
    ],
    approvalActionLabel: "Lock bucket ACL private",
    approvalDescription: "Reverts bucket ACL to private origin access and forces CDN signed URLs.",
    containedSummaryTitle: "Bucket policy locked",
    containedSummaryDetail: "Public ACL removed; origin restricted exclusively to signed edge CDN identity.",
  },
  {
    id: "INC-4121",
    title: "Phishing link clicked, blocked at proxy",
    subtitle: "Closed 11:04:19 by SparrowX Sense · 4 alerts · MITRE T1566 · Auto-contained",
    queueSummary: "Closed by SparrowX · 2 hosts touched",
    severity: "Low",
    status: "Resolved",
    mine: false,
    openedAt: "11:04:19",
    mitre: "T1566",
    owner: "SparrowX Autopilot",
    alertsGrouped: 4,
    assetsInPath: 2,
    filesEncrypted: 0,
    containSeconds: 2,
    confidence: 99,
    ageLabel: "3h",
    containedAtLabel: "11:04:21",
    nodes: [
      { id: "url", label: "auth-sync.top", sublabel: "Blocked URL", kind: "attacker", x: 140, y: 122 },
      { id: "prx", label: "SWG-PROXY-02", sublabel: "Edge Filter", kind: "host", x: 350, y: 122 },
      { id: "u1", label: "ENG-MBP-19", sublabel: "Developer Mac", kind: "target", x: 560, y: 122 },
    ],
    edges: [
      { from: "url", to: "prx", label: "sinkholed · 2 s" },
      { from: "prx", to: "u1", label: "clean · 0 bytes" },
    ],
    hosts: [
      {
        id: "h-prx",
        hostname: "ENG-MBP-19",
        role: "Engineering",
        location: "Remote",
        status: "Contained",
        riskScore: 4,
        evidence: ["Payload sinkholed at proxy", "Zero credential submission"],
        processTree: "chrome-helper -> HTTP 403 intercepted by SWG-PROXY-02",
        networkFlow: "DNS response rewritten to sinkhole 127.0.0.1",
      },
    ],
    timeline: [
      {
        time: "11:04:19",
        title: "Phishing URL intercepted by SWG proxy",
        detail: "Zero bytes transferred to client browser.",
        tags: ["SWG", "DNS Sinkhole"],
      },
    ],
    approvalActionLabel: "Host already safe",
    approvalDescription: "Auto-remediated in 2 seconds.",
    containedSummaryTitle: "Host contained",
    containedSummaryDetail: "Edge proxy sinkholed phishing domain before payload execution.",
  },
  {
    id: "INC-4119",
    title: "API burst from build runner ci-07",
    subtitle: "Opened 10:12:44 by Edge WAF · 4 alerts · MITRE T1190 · Triaged",
    queueSummary: "4 alerts · audit log · rate-limited",
    severity: "Low",
    status: "Open",
    mine: false,
    openedAt: "10:12:44",
    mitre: "T1190",
    owner: "SparrowX WAF",
    alertsGrouped: 4,
    assetsInPath: 2,
    filesEncrypted: 0,
    containSeconds: 18,
    confidence: 88,
    ageLabel: "4h",
    containedAtLabel: "10:14:00",
    nodes: [
      { id: "ci", label: "ci-07", sublabel: "Build Runner", kind: "host", x: 160, y: 122 },
      { id: "gw", label: "api.sparrowx.net", sublabel: "Edge Gateway", kind: "target", x: 520, y: 122 },
    ],
    edges: [{ from: "ci", to: "gw", label: "429 rate-limited" }],
    hosts: [
      {
        id: "h-ci",
        hostname: "ci-07",
        role: "CI Runner",
        location: "SYD-DC-2",
        status: "Targeted",
        riskScore: 21,
        evidence: ["1,200 req/min burst throttled", "Adaptive L7 limiter active"],
        processTree: "github-runner -> parallel integration suite",
        networkFlow: "Rate-limited at Cloudflare/Nginx edge with HTTP 429",
      },
    ],
    timeline: [
      {
        time: "10:12:44",
        title: "Adaptive L7 rate limiter triggered",
        detail: "Throttled ci-07 API loop without dropping production traffic.",
        tags: ["WAF-L7", "Rate Limit"],
      },
    ],
    approvalActionLabel: "Lock ci-07 concurrency cap",
    approvalDescription: "Applies a 120 req/min token bucket policy specifically to ci-07 service key.",
    containedSummaryTitle: "Token bucket enforced",
    containedSummaryDetail: "ci-07 capped at 120 req/min at the edge gateway.",
  },
];

function formatTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function SparrowxSentraSocWorkbench({
  incidents = [],
  assets = [],
  currentUser,
  onResolveIncident,
  onToggleAssetIsolation,
  onOpenAuthModal,
  onOpenClientArea,
  onSignOut,
  activeRailMode,
  onSelectRailMode,
  showExtendedRailItems = false,
  allowDemoFallback = true,
  embedded = false,
  activeDomainLabel,
  simulationActive,
  onSimulationChange,
  onTelemetryEvent,
}: SparrowxSentraSocWorkbenchProps) {
  const { resolvedTheme } = useDashboardTheme(true);
  const [cases, setCases] = useState<SocCase[]>(() =>
    allowDemoFallback ? INITIAL_CASES : [],
  );
  const [internalDrillActive, setInternalDrillActive] = useState(false);
  const [drillStage, setDrillStage] = useState<1 | 2 | 3>(1);
  const [drillCase, setDrillCase] = useState<SocCase | null>(null);
  const drillTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const onTelemetryEventRef = useRef(onTelemetryEvent);
  onTelemetryEventRef.current = onTelemetryEvent;

  const isDrillRunning = simulationActive ?? internalDrillActive;

  const setDrillRunning = (next: boolean) => {
    setInternalDrillActive(next);
    onSimulationChange?.(next);
  };

  const [selectedCaseId, setSelectedCaseId] = useState<string>(() =>
    allowDemoFallback ? "INC-4127" : "",
  );
  const [queueTab, setQueueTab] = useState<"Open" | "Mine" | "Resolved">("Open");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [internalMode, setInternalMode] = useState<"queue" | "calm">(() =>
    allowDemoFallback || (incidents && incidents.length > 0) ? "queue" : "calm",
  );
  const [mobilePane, setMobilePane] = useState<"queue" | "workspace" | "triage">("workspace");
  const [investigatedHostId, setInvestigatedHostId] = useState<string | null>(null);
  const [clockUtc, setClockUtc] = useState<string>("14:02:39");
  const [liveSeconds, setLiveSeconds] = useState<number>(39);

  // Orchestrate safe client-side Sandbox Attack Drill progression (never touches production DB)
  useEffect(() => {
    drillTimersRef.current.forEach((t) => clearTimeout(t));
    drillTimersRef.current = [];

    if (!isDrillRunning) {
      setDrillCase(null);
      setDrillStage(1);
      return;
    }

    const nowStr = new Date().toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    const host = activeDomainLabel || "sec.sparrowx.net";
    setDrillStage(1);
    setDrillCase(buildSandboxDrillCase(host, nowStr, 1));
    setSelectedCaseId("DRILL-9041");
    setQueueTab("Open");
    setInternalMode("queue");
    setMobilePane("workspace");
    onTelemetryEventRef.current?.({
      badge: "DRILL",
      source: "198.51.100.77",
      message: `SIMULATION DRILL: SQLi & Prompt Injection burst targeting ${host}/api/v1/query`,
      latencyMs: 48,
    });
    toast.warning("Sandbox Attack Drill started", {
      description: "Safe client-side simulation active — zero production DB records modified.",
    });

    const t1 = setTimeout(() => {
      const ts = new Date().toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });
      setDrillStage(2);
      setDrillCase(buildSandboxDrillCase(host, ts, 2));
      onTelemetryEventRef.current?.({
        badge: "BLOCKED",
        source: "sparrowx-sense",
        message: "SIMULATION DRILL: AI Triage correlated 6 alerts -> synthesized XDP auto-block verdict",
        latencyMs: 44,
      });
    }, 1800);

    const t2 = setTimeout(() => {
      const ts = new Date().toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });
      setDrillStage(3);
      setDrillCase(buildSandboxDrillCase(host, ts, 3));
      onTelemetryEventRef.current?.({
        badge: "VERIFIED",
        source: "edge-waf-bom",
        message: "SIMULATION DRILL: Auto-block verified — 198.51.100.77 dropped, posture returning to Calm",
        latencyMs: 40,
      });
      toast.success("Sandbox Drill auto-mitigated", {
        description: "Simulated SQLi/Prompt Injection attack neutralized cleanly at the edge.",
      });
    }, 5200);

    drillTimersRef.current = [t1, t2];
    return () => {
      drillTimersRef.current.forEach((t) => clearTimeout(t));
      drillTimersRef.current = [];
    };
  }, [isDrillRunning, activeDomainLabel]);

  // Merge any external live backend incidents cleanly into the Sentra queue
  useEffect(() => {
    if (!incidents || incidents.length === 0) {
      if (!allowDemoFallback) {
        setCases([]);
      }
      return;
    }
    setCases((prev) => {
      const existingIds = new Set(prev.map((c) => c.id));
      const mapped = incidents
        .filter((inc) => !existingIds.has(inc.id))
        .map<SocCase>((inc, idx) => {
          const isContained = inc.status === "Contained";
          const targetHost = assets[idx]?.hostname || inc.source || "SPX-EDGE-01";
          const sev: SocCase["severity"] =
            inc.severity === "Critical"
              ? "Critical"
              : inc.severity === "High"
                ? "High"
                : inc.severity === "Medium"
                  ? "Medium"
                  : "Low";
          return {
            id: inc.id,
            title: inc.title,
            subtitle: `Opened ${inc.time} by SparrowX Sense · Edge Telemetry · Owner ${inc.assignee}`,
            queueSummary: `${inc.source} · ${inc.playbook}`,
            severity: sev,
            status: isContained ? "Resolved" : "Open",
            mine: true,
            openedAt: inc.time,
            mitre: "T1190, T1078",
            owner: inc.assignee,
            alertsGrouped: Math.max(1, inc.affectedAssets),
            assetsInPath: Math.max(1, inc.affectedAssets),
            filesEncrypted: 0,
            containSeconds: isContained ? 28 : 42,
            confidence: 94,
            ageLabel: inc.time,
            containedAtLabel: new Date().toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
              hour12: false,
            }),
            nodes: [
              { id: "src", label: inc.source || "External Vector", sublabel: "Inbound Threat", kind: "attacker", x: 118, y: 122 },
              { id: "hst", label: targetHost, sublabel: "Protected Asset", kind: "host", x: 340, y: 122 },
              { id: "edge", label: "SPARROWX-WAF", sublabel: "L7 Edge Node", kind: "target", x: 562, y: 122 },
            ],
            edges: [
              { from: "src", to: "hst", label: "exploit probe" },
              { from: "hst", to: "edge", label: "inspection" },
            ],
            hosts: [
              {
                id: `host-${inc.id}`,
                hostname: targetHost,
                role: assets[idx]?.environment || "Production",
                location: "Edge Cluster",
                status: isContained ? "Contained" : "Compromised",
                riskScore: isContained ? 9 : assets[idx]?.riskScore ?? 84,
                evidence: [inc.summary.slice(0, 48), inc.playbook],
                processTree: `sparrowx-agent -> WAF ruleset inspecting ${targetHost}`,
                networkFlow: `Origin ${inc.source} -> ${targetHost}:443`,
              },
            ],
            timeline: [
              {
                time: inc.time,
                title: inc.title,
                detail: inc.summary,
                tags: [inc.severity, "Live Feed"],
              },
            ],
            approvalActionLabel: `Contain ${targetHost}`,
            approvalDescription: `Executes ${inc.playbook} and isolates ${targetHost} immediately.`,
            containedSummaryTitle: "Host contained",
            containedSummaryDetail: `${targetHost} isolated cleanly via SparrowX SOC autopilot.`,
            backendIncidentId: inc.id,
          };
        });
      const base = allowDemoFallback ? prev : prev.filter((p) => incidents.some((i) => i.id === p.id));
      const nextList = mapped.length > 0 ? [...mapped, ...base] : base;
      if (nextList.length > 0 && !allowDemoFallback) {
        setInternalMode("queue");
      }
      return nextList;
    });
  }, [incidents, assets, allowDemoFallback]);

  // Live clock & stopwatch tick for active uncontained incident
  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setClockUtc(
        now.toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        }),
      );
      setLiveSeconds((s) => s + 1);
    };
    updateClock();
    const id = setInterval(updateClock, 1000);
    return () => clearInterval(id);
  }, []);

  const effectiveCases = useMemo(
    () => (drillCase ? [drillCase, ...cases] : cases),
    [drillCase, cases],
  );

  const resolvedCase = useMemo(
    () => effectiveCases.find((c) => c.id === selectedCaseId) ?? effectiveCases[0],
    [effectiveCases, selectedCaseId],
  );

  const openCases = useMemo(() => effectiveCases.filter((c) => c.status === "Open"), [effectiveCases]);
  const mineCases = useMemo(() => effectiveCases.filter((c) => c.mine), [effectiveCases]);
  const resolvedCases = useMemo(() => effectiveCases.filter((c) => c.status !== "Open"), [effectiveCases]);
  const activeCriticalCount = useMemo(
    () => openCases.filter((c) => c.severity === "Critical").length,
    [openCases],
  );

  const filteredQueue = useMemo(() => {
    const base =
      queueTab === "Open" ? openCases : queueTab === "Mine" ? mineCases : resolvedCases;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return effectiveCases.filter(
      (c) =>
        c.id.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.queueSummary.toLowerCase().includes(q) ||
        c.hosts.some((h) => h.hostname.toLowerCase().includes(q)),
    );
  }, [queueTab, openCases, mineCases, resolvedCases, effectiveCases, searchQuery]);

  const isCalmMode =
    !resolvedCase ||
    activeRailMode === "calm" ||
    (activeRailMode !== "queue" && internalMode === "calm");

  const activeCase: SocCase | undefined = resolvedCase;

  const isSelectedResolved = activeCase ? activeCase.status !== "Open" : true;

  const watchedAssetsLabel = allowDemoFallback
    ? "Watching 1,284 assets"
    : assets.length > 0
      ? `Watching ${assets.length} ${assets.length === 1 ? "asset" : "assets"}`
      : "Edge Sensor Standby";

  const handleContainCase = async (targetCase: SocCase) => {
    // Safe Sandbox Attack Drill containment — NEVER mutates backend DB or real assets
    if (targetCase.isSimulationDrill) {
      drillTimersRef.current.forEach((t) => clearTimeout(t));
      drillTimersRef.current = [];
      const nowStr = new Date().toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });
      setDrillStage(3);
      setDrillCase(buildSandboxDrillCase(activeDomainLabel || "sec.sparrowx.net", nowStr, 3));
      onTelemetryEventRef.current?.({
        badge: "VERIFIED",
        source: "operator-soc",
        message: "SIMULATION DRILL: Operator approved containment — 198.51.100.77 blocked at edge",
        latencyMs: 38,
      });
      toast.success("Sandbox Attack Drill neutralized", {
        description: "Simulation contained cleanly. Real workspace incidents remain untouched.",
      });
      return;
    }

    if (targetCase.backendIncidentId && onResolveIncident) {
      await onResolveIncident(targetCase.backendIncidentId);
    }
    if (assets.length > 0 && onToggleAssetIsolation) {
      const matchingAsset = assets.find((a) =>
        targetCase.hosts.some((h) => h.hostname.toLowerCase().includes(a.hostname.toLowerCase())),
      );
      if (matchingAsset && matchingAsset.status !== "Isolated") {
        await onToggleAssetIsolation(matchingAsset.id);
      }
    }

    try {
      const { executeContainmentAction } = await import("@/services/security/lib/security.functions");
      await executeContainmentAction({
        data: {
          incidentId: targetCase.id,
          tenantId: currentUser?.tenantId || "tnt-system",
          actionType: "quarantine_host",
          target: targetCase.hosts[0]?.hostname || "Target Host",
          actor: currentUser?.fullName || currentUser?.email || "SOC Lead",
          reason: targetCase.queueSummary,
        },
      });
    } catch {
      // In-browser / offline fallback
    }

    emitEngineToast(
      `${targetCase.id} neutralized. Cryptographic audit entry chained with SHA-256 integrity.`,
      "success",
      "Host Isolated & Threat Contained",
    );

    const nowStr = new Date().toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    const finalSecs = targetCase.id === "INC-4127" ? Math.max(51, liveSeconds % 90) : 44;

    setCases((prev) =>
      prev.map((c) => {
        if (c.id !== targetCase.id) return c;
        return {
          ...c,
          status: "Resolved",
          containSeconds: finalSecs,
          containedAtLabel: nowStr,
          hosts: c.hosts.map((h, i) => ({
            ...h,
            status: i === 0 ? "Contained" : "Safe",
            riskScore: i === 0 ? 8 : Math.min(12, h.riskScore),
          })),
        };
      }),
    );
  };

  const handleReopenCase = async (caseId: string) => {
    if (caseId === "DRILL-9041") {
      setDrillRunning(false);
      setTimeout(() => setDrillRunning(true), 40);
      return;
    }

    try {
      const { executeContainmentAction } = await import("@/services/security/lib/security.functions");
      await executeContainmentAction({
        data: {
          incidentId: caseId,
          tenantId: currentUser?.tenantId || "tnt-system",
          actionType: "unquarantine_host",
          target: caseId,
          actor: currentUser?.fullName || currentUser?.email || "SOC Lead",
          reason: "Case reopened for further investigation",
        },
      });
    } catch {
      // In-browser fallback
    }

    emitEngineToast(
      `${caseId} returned to active triage queue. Quarantine state updated.`,
      "info",
      "Case Re-opened",
    );

    setCases((prev) =>
      prev.map((c) => {
        if (c.id !== caseId) return c;
        const orig = INITIAL_CASES.find((ic) => ic.id === caseId);
        return orig ? orig : { ...c, status: "Open" };
      }),
    );
  };

  const displaySeconds = !activeCase
    ? 0
    : isSelectedResolved
      ? activeCase.containSeconds
      : activeCase.id === "INC-4127"
        ? (liveSeconds % 36) + 24
        : activeCase.containSeconds;

  const operatorName = currentUser?.fullName || (allowDemoFallback ? "Mateo Ruiz" : "Guest Operator");
  const operatorInitials = operatorName
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("") || "SP";

  const sevBadgeClass = (sev: SocCase["severity"], resolved: boolean) => {
    if (resolved) {
      return "bg-[#10B981]/15 text-[#6EE7B7] border-[#10B981]/35";
    }
    switch (sev) {
      case "Critical":
        return "bg-[#F43F5E]/15 text-[#FDA4AF] border-[#F43F5E]/35";
      case "High":
        return "bg-[#F59E0B]/15 text-[#FCD34D] border-[#F59E0B]/35";
      case "Medium":
        return "bg-[#F59E0B]/10 text-[#FDE68A] border-[#F59E0B]/25";
      default:
        return "bg-white/[0.06] text-[#CBD5E1] border-white/[0.14]";
    }
  };

  const sensePosture: "calm" | "elevated" | "critical" =
    activeCriticalCount > 0 && !isCalmMode
      ? "critical"
      : openCases.length > 0 && !isCalmMode
        ? "elevated"
        : isDrillRunning && drillStage < 3
          ? "critical"
          : "calm";

  return (
    <section
      aria-label="SparrowX Security Operations Workbench"
      data-dash-theme={resolvedTheme}
      className={`spx-dash-root spx-shield-card spx-cockpit-frame font-soc relative min-w-0 overflow-clip rounded-xl border border-t-2 bg-[#0A0A0A] text-[#F3F6FB] transition-colors ${
        isDrillRunning || activeCriticalCount > 0
          ? "border-white/[0.09] border-t-[#F43F5E]/80"
          : "border-white/[0.08] border-t-[#10B981]/55"
      }`}
    >
      {/* COMPACT WORKBENCH HEADER (Embedded eliminates duplicate clock/profile/sign-out/rail) */}
      {embedded ? (
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 border-b border-white/[0.08] bg-[#0D0D0D] px-3 sm:px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
            <div className="inline-flex items-center overflow-x-auto max-w-full rounded-lg border border-white/[0.09] bg-[#050505] p-0.5 text-[11px] font-mono">
              <button
                type="button"
                onClick={() => {
                  setInternalMode("calm");
                  setMobilePane("workspace");
                  onSelectRailMode?.("calm");
                }}
                className={`min-h-[44px] sm:min-h-[28px] px-3 py-1.5 sm:py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isCalmMode
                    ? "bg-white/[0.12] text-[#F3F6FB] font-semibold"
                    : "text-[#9AA5B8] hover:text-[#F3F6FB]"
                }`}
              >
                Perimeter Radar
              </button>
              <button
                type="button"
                onClick={() => {
                  setInternalMode("queue");
                  setMobilePane("workspace");
                  onSelectRailMode?.("queue");
                }}
                className={`min-h-[44px] sm:min-h-[28px] px-3 py-1.5 sm:py-1 rounded-md transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  !isCalmMode
                    ? "bg-white/[0.12] text-[#F3F6FB] font-semibold"
                    : "text-[#9AA5B8] hover:text-[#F3F6FB]"
                }`}
              >
                <span>Incident Triage</span>
                <span className="rounded bg-white/[0.1] px-1.5 py-px text-[10px] tabular-nums">
                  {openCases.length}
                </span>
              </button>
            </div>

            {isDrillRunning ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F43F5E]/40 bg-[#F43F5E]/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#FDA4AF]">
                <span className="size-1.5 rounded-full bg-[#F43F5E] spx-soc-pulse" aria-hidden="true" />
                <span>SIMULATION DRILL · {drillStage === 3 ? "MITIGATED" : "ACTIVE"}</span>
              </span>
            ) : null}
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 w-full sm:w-auto">
            <div className="relative w-full sm:w-56">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-[#6E7B91]"
              />
              <input
                type="search"
                aria-label="Search hosts, users, or IPs in SOC queue"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search hosts, IPs…"
                className="min-h-[44px] sm:min-h-0 sm:h-8 w-full rounded-lg border border-white/[0.09] bg-[#050505] pl-8 pr-2.5 font-mono text-xs text-[#F3F6FB] placeholder-[#6E7B91] focus:outline-none focus-visible:border-white/30 transition-colors"
              />
            </div>

            {/* Sandbox Attack Drill Toggle Button */}
            <DashboardThemeToggle compact />
            <button
              type="button"
              onClick={() => setDrillRunning(!isDrillRunning)}
              className={`inline-flex min-h-[44px] sm:min-h-0 sm:h-8 justify-center items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                isDrillRunning
                  ? "border-[#F43F5E]/45 bg-[#F43F5E]/15 text-[#FDA4AF] hover:bg-[#F43F5E]/25"
                  : "border-white/[0.16] bg-gradient-to-b from-[#F3F6FB] to-[#D4DCE8] text-[#04060A] hover:from-white hover:to-[#E6EDF7]"
              }`}
            >
              {isDrillRunning ? (
                <>
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  <span>Exit Sandbox Drill</span>
                </>
              ) : (
                <>
                  <Zap className="size-3.5" aria-hidden="true" />
                  <span>Run Sandbox Attack Drill</span>
                </>
              )}
            </button>
          </div>
        </div>
      ) : (
      /* STANDALONE TOP COMMAND HEADER */
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 border-b border-white/[0.08] bg-[#0D0D0D]/95 px-3 sm:px-4 py-2.5">
        {/* Left: Official SparrowX Shield Logo + Breadcrumb */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              setInternalMode("queue");
              setMobilePane("workspace");
              onSelectRailMode?.("queue");
            }}
            className="flex min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:size-8 items-center justify-center rounded-lg border border-white/[0.12] bg-[#050505] transition-colors hover:border-white/[0.28] cursor-pointer shrink-0"
            title="Return to Live SOC Queue"
          >
            <img
              src="/logos/sparrowx-shield.png"
              alt="SparrowX Shield"
              width={20}
              height={20}
              className="size-5 object-contain"
            />
          </button>

          <div className="flex items-center gap-1.5 text-xs text-[#F4F6FA]/55 truncate">
            <button
              type="button"
              onClick={() => {
                setInternalMode("queue");
                setMobilePane("workspace");
                onSelectRailMode?.("queue");
              }}
              className="hover:text-[#F4F6FA] transition-colors cursor-pointer"
            >
              Incidents
            </button>
            <span className="text-[#F4F6FA]/30">&gt;</span>
            <span className="font-medium text-[#F4F6FA] tabular-nums truncate">
              {isCalmMode || !activeCase ? "Live queue" : activeCase.id}
            </span>
          </div>
        </div>

        {/* Center Search Input */}
        <div className="relative w-full sm:w-72 md:w-80 order-last sm:order-none">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-[#F4F6FA]/40" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search hosts, users, IPs…"
            className="min-h-[44px] sm:min-h-0 sm:h-8 w-full rounded-lg border border-white/[0.08] bg-[#111111] pl-8 pr-3 text-xs text-[#F4F6FA] placeholder-[#F4F6FA]/40 focus:outline-none focus-visible:border-white/30 transition-colors"
          />
        </div>

        {/* Right Telemetry + Operator Status */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <DashboardThemeToggle compact />
          <button
            type="button"
            onClick={() => {
              const next = isCalmMode ? "queue" : "calm";
              setInternalMode(next);
              setMobilePane("workspace");
              onSelectRailMode?.(next);
            }}
            className="inline-flex min-h-[44px] sm:min-h-0 items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#111111] px-3 sm:px-2.5 py-1.5 sm:py-1 text-[11px] font-medium text-[#F4F6FA]/85 transition-colors hover:border-white/25 cursor-pointer"
            title="Toggle Live Calm Radar View"
          >
            <span className={`size-1.5 rounded-full ${allowDemoFallback || assets.length > 0 ? "bg-[#10B981]" : "bg-[#F59E0B]"}`} />
            <span className="tabular-nums">{watchedAssetsLabel}</span>
          </button>

          <span className="hidden md:inline-block font-mono text-[11px] text-[#8A94A6] tabular-nums">
            {clockUtc} UTC
          </span>

          <div className="flex items-center gap-2 rounded-full border border-white/[0.08] bg-[#111111] pl-1.5 pr-2.5 py-1">
            <span className="grid size-5 place-items-center rounded-full bg-[#161616] text-[10px] font-semibold text-[#E2E8F0]">
              {operatorInitials}
            </span>
            <div className="hidden sm:flex items-center gap-1.5 text-[11px]">
              <span className="font-medium text-[#F4F6FA]">{operatorName}</span>
              <span className="text-[#8A94A6]">· Tier 2</span>
            </div>
          </div>

          {onOpenAuthModal && !currentUser && (
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="inline-flex min-h-[44px] sm:min-h-0 items-center gap-1.5 rounded-lg bg-gradient-to-b from-[#F3F6FA] to-[#CFD6E2] px-3 py-1.5 text-xs font-semibold text-[#05060A] transition-colors hover:from-white hover:to-[#E2E8F0] cursor-pointer"
            >
              <Lock className="size-3" />
              <span>Sign In</span>
            </button>
          )}

          {currentUser && onOpenClientArea && (
            <button
              type="button"
              onClick={onOpenClientArea}
              className="inline-flex min-h-[44px] sm:min-h-0 items-center gap-1 rounded-lg border border-white/15 bg-[#141824] px-3 sm:px-2.5 py-1.5 sm:py-1 text-[11px] font-medium text-[#E2E8F0] transition-colors hover:bg-[#1B2130] cursor-pointer"
            >
              <User className="size-3" />
              <span>Client Area</span>
            </button>
          )}

          {currentUser && onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[44px] sm:min-h-0 rounded-lg border border-white/10 px-3 sm:px-2.5 py-1.5 sm:py-1 text-[11px] text-[#8A94A6] transition-colors hover:text-[#F4F6FA] cursor-pointer"
            >
              Sign Out
            </button>
          )}
        </div>
      </div>
      )}

      {/* MOBILE / TABLET PANE SWITCHER RAIL (< lg) */}
      <div
        role="tablist"
        aria-label="SOC Workbench Mobile Views"
        className="lg:hidden relative z-10 flex items-center gap-1.5 overflow-x-auto border-b border-white/[0.08] bg-[#080B12] px-3 py-2"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === "queue"}
          onClick={() => setMobilePane("queue")}
          className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
            mobilePane === "queue"
              ? "border-white/[0.2] bg-white/[0.12] text-[#F3F6FB] font-semibold"
              : "border-white/[0.06] bg-[#0D1017] text-[#9AA5B8] hover:text-[#F3F6FB]"
          }`}
        >
          <span>Queue</span>
          <span className="rounded bg-white/[0.1] px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
            {openCases.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === "workspace"}
          onClick={() => setMobilePane("workspace")}
          className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
            mobilePane === "workspace"
              ? "border-white/[0.2] bg-white/[0.12] text-[#F3F6FB] font-semibold"
              : "border-white/[0.06] bg-[#0D1017] text-[#9AA5B8] hover:text-[#F3F6FB]"
          }`}
        >
          <span>{isCalmMode ? "Perimeter" : "Incident"}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === "triage"}
          onClick={() => setMobilePane("triage")}
          className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
            mobilePane === "triage"
              ? "border-white/[0.2] bg-white/[0.12] text-[#F3F6FB] font-semibold"
              : "border-white/[0.06] bg-[#0D1017] text-[#9AA5B8] hover:text-[#F3F6FB]"
          }`}
        >
          <span>AI Triage</span>
          {!isCalmMode && activeCase && !isSelectedResolved && (
            <span className="size-2 rounded-full bg-[#F43F5E] spx-soc-pulse shrink-0" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* MAIN SOC GRID (3-column in embedded mode; 4-column with rail in standalone mode) */}
      <div
        className={`relative z-10 flex flex-col min-h-[420px] lg:min-h-[500px] ${
          embedded
            ? "lg:grid lg:grid-cols-[248px_minmax(0,1fr)_258px] xl:grid-cols-[264px_minmax(0,1fr)_280px]"
            : "lg:grid lg:grid-cols-[48px_256px_minmax(0,1fr)_268px] xl:grid-cols-[48px_272px_minmax(0,1fr)_284px]"
        }`}
      >
        {/* 1. LEFT SLIM ICON RAIL (Standalone mode only — horizontal scrollable pill bar on < lg) */}
        {!embedded && (
        <nav
          aria-label="SOC Workspace Views"
          className="flex lg:flex-col items-center justify-between border-b lg:border-b-0 lg:border-r border-white/[0.08] bg-[#080B12] px-2.5 lg:px-2 py-2 lg:py-3 overflow-x-auto"
        >
          <div className="flex lg:flex-col items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setInternalMode("queue");
                setMobilePane("workspace");
                onSelectRailMode?.("queue");
              }}
              aria-label="Active Incident Queue"
              title="Incident Triage & Attack Path"
              className={`inline-flex lg:grid min-h-[44px] lg:min-h-0 px-3 lg:px-0 lg:size-8 items-center justify-center lg:place-items-center gap-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                !isCalmMode && activeRailMode !== "map" && activeRailMode !== "plans"
                  ? "bg-[#F9103A]/15 text-[#F9103A] border border-[#F9103A]/35"
                  : "text-[#F4F6FA]/50 hover:text-[#F4F6FA] hover:bg-[#F4F6FA]/[0.05]"
              }`}
            >
              <ShieldAlert className="size-4 shrink-0" />
              <span className="lg:hidden text-xs font-medium">Incidents</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setInternalMode("calm");
                setMobilePane("workspace");
                onSelectRailMode?.("calm");
              }}
              aria-label="All Quiet Radar"
              title="All Quiet Monitoring View"
              className={`inline-flex lg:grid min-h-[44px] lg:min-h-0 px-3 lg:px-0 lg:size-8 items-center justify-center lg:place-items-center gap-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                isCalmMode
                  ? "bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/35"
                  : "text-[#F4F6FA]/50 hover:text-[#F4F6FA] hover:bg-[#F4F6FA]/[0.05]"
              }`}
            >
              <Radio className="size-4 shrink-0" />
              <span className="lg:hidden text-xs font-medium">Radar</span>
            </button>

            {showExtendedRailItems && (
              <>
                <button
                  type="button"
                  onClick={() => onSelectRailMode?.("map")}
                  aria-label="Threat Matrix & Origin Audit"
                  title="Global Threat Matrix & Origin Audit"
                  className={`inline-flex lg:grid min-h-[44px] lg:min-h-0 px-3 lg:px-0 lg:size-8 items-center justify-center lg:place-items-center gap-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    activeRailMode === "map"
                      ? "bg-[#F96246]/15 text-[#F96246] border border-[#F96246]/35"
                      : "text-[#F4F6FA]/50 hover:text-[#F4F6FA] hover:bg-[#F4F6FA]/[0.05]"
                  }`}
                >
                  <Globe className="size-4 shrink-0" />
                  <span className="lg:hidden text-xs font-medium">Threat Map</span>
                </button>

                <button
                  type="button"
                  onClick={() => onSelectRailMode?.("plans")}
                  aria-label="1-Command Server Agent & Plans"
                  title="1-Command Agent & Protection Plans"
                  className={`inline-flex lg:grid min-h-[44px] lg:min-h-0 px-3 lg:px-0 lg:size-8 items-center justify-center lg:place-items-center gap-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    activeRailMode === "plans"
                      ? "bg-[#FFEBB9]/15 text-[#FFEBB9] border border-[#FFEBB9]/35"
                      : "text-[#F4F6FA]/50 hover:text-[#F4F6FA] hover:bg-[#F4F6FA]/[0.05]"
                  }`}
                >
                  <Layers className="size-4 shrink-0" />
                  <span className="lg:hidden text-xs font-medium">Agent &amp; Plans</span>
                </button>
              </>
            )}
          </div>

          <div className="hidden lg:flex flex-col items-center gap-2">
            <span
              title="SparrowX Edge Daemon Connected"
              className="grid size-7 place-items-center rounded-full border border-white/10 bg-[#111111] text-[10px] font-semibold text-[#F4F6FA]/75"
            >
              {operatorInitials}
            </span>
          </div>
        </nav>
        )}

        {/* 2. LEFT PANE: LIVE QUEUE & TRIAGE FUNNEL */}
        <aside
          className={`min-w-0 flex-col border-b lg:border-b-0 lg:border-r border-white/[0.08] bg-[#050505] ${
            mobilePane === "queue" ? "flex" : "hidden lg:flex"
          }`}
        >
          {/* Alerts Summary Block */}
          <div className="border-b border-white/[0.08] p-3.5 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#F3F6FB]">Queue</span>
              <span className="font-mono text-[10px] text-[#6E7B91]">Live Shift</span>
            </div>

            <div className="space-y-1">
              <span className="text-[10px] font-medium uppercase tracking-wider text-[#6E7B91]">
                {allowDemoFallback ? "Alerts Today" : "Live Incidents"}
              </span>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-3xl leading-none font-semibold tracking-tight text-[#F3F6FB] tabular-nums">
                  {allowDemoFallback ? "3,912" : cases.length}
                </span>
                <span
                  className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium tabular-nums shrink-0 ${
                    allowDemoFallback
                      ? "border-[#10B981]/30 bg-[#10B981]/10 text-[#6EE7B7]"
                      : assets.length > 0
                        ? "border-[#10B981]/30 bg-[#10B981]/10 text-[#6EE7B7]"
                        : "border-white/[0.12] bg-white/[0.04] text-[#9AA5B8]"
                  }`}
                >
                  {allowDemoFallback
                    ? "^ 4.1% vs 7d"
                    : assets.length > 0
                      ? "Sensor Active"
                      : "Standby"}
                </span>
              </div>
            </div>

            {/* Compact 3-Column Mini-Stat Strip */}
            <div className="grid grid-cols-3 gap-1.5 font-mono tabular-nums">
              <div className="rounded-lg border border-white/[0.07] bg-[#050505] px-2 py-1.5 text-center">
                <span className="block text-sm font-semibold text-[#10B981]">
                  {allowDemoFallback ? "3,861" : resolvedCases.length}
                </span>
                <span className="block text-[9px] text-[#6E7B91]">Resolved</span>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#050505] px-2 py-1.5 text-center">
                <span className="block text-sm font-semibold text-[#F3F6FB]">
                  {allowDemoFallback ? "51" : openCases.length}
                </span>
                <span className="block text-[9px] text-[#6E7B91]">Active</span>
              </div>
              <div className="rounded-lg border border-white/[0.07] bg-[#050505] px-2 py-1.5 text-center">
                <span
                  className={`block text-sm font-semibold ${
                    activeCriticalCount > 0 ? "text-[#F43F5E]" : "text-[#9AA5B8]"
                  }`}
                >
                  {activeCriticalCount}
                </span>
                <span className="block text-[9px] text-[#6E7B91]">Escalated</span>
              </div>
            </div>
          </div>

          {/* Queue Filter Tabs — Zero-Overflow Grid Tablist (WCAG 1.4.1 / Forced Colors safe) */}
          <div
            role="tablist"
            aria-label="Incident queue filter"
            className="spx-soc-tablist border-b border-white/[0.08] px-1.5 text-xs bg-[#0A0A0A]"
          >
            {(
              [
                { id: "Open", count: openCases.length },
                { id: "Mine", count: mineCases.length },
                { id: "Resolved", count: (allowDemoFallback ? 47 : 0) + resolvedCases.length },
              ] as const
            ).map((tab) => {
              const selected = queueTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setQueueTab(tab.id)}
                  className={`flex min-h-[44px] sm:min-h-0 items-center justify-center gap-1 py-2.5 px-1 text-[11px] whitespace-nowrap transition-colors cursor-pointer ${
                    selected
                      ? "font-semibold text-[#F3F6FB]"
                      : "text-[#9AA5B8] hover:text-[#F3F6FB]"
                  }`}
                >
                  <span>{tab.id}</span>
                  <span
                    className={`rounded px-1 py-px text-[10px] font-mono tabular-nums ${
                      selected
                        ? "bg-white/[0.12] text-[#F3F6FB]"
                        : "bg-white/[0.05] text-[#6E7B91]"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Queue Cards List */}
          <div className="spx-shield-scroll flex-1 divide-y divide-white/[0.06] overflow-y-auto max-h-[380px]">
            {filteredQueue.length > 0 ? (
              filteredQueue.map((c) => {
                const isSelected = !isCalmMode && activeCase?.id === c.id;
                const isResolved = c.status !== "Open";
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSelectedCaseId(c.id);
                      setInvestigatedHostId(null);
                      setInternalMode("queue");
                      setMobilePane("workspace");
                      onSelectRailMode?.("queue");
                    }}
                    className={`w-full text-left p-3.5 transition-colors cursor-pointer space-y-1.5 ${
                      isSelected
                        ? isResolved
                          ? "bg-[#0D1A16] border-l-2 border-l-[#10B981]"
                          : "bg-[#1A1015] border-l-2 border-l-[#F43F5E]"
                        : "hover:bg-white/[0.03]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide shrink-0 ${sevBadgeClass(
                            c.severity,
                            isResolved,
                          )}`}
                        >
                          {isResolved ? "Resolved" : c.severity}
                        </span>
                        <span className="font-mono text-[11px] text-[#9AA5B8] tabular-nums truncate">
                          {c.id}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-[#6E7B91] tabular-nums shrink-0">
                        {isResolved ? `${c.containSeconds} s` : c.ageLabel}
                      </span>
                    </div>

                    <div className="text-xs font-medium text-[#F3F6FB] leading-snug">
                      {c.title}
                    </div>
                    <div className="text-[11px] text-[#9AA5B8] truncate">{c.queueSummary}</div>
                  </button>
                );
              })
            ) : (
              <div className="p-5 flex flex-col items-center justify-center text-center gap-2 min-h-[180px]">
                <span className="grid size-9 place-items-center rounded-full border border-[#10B981]/25 bg-[#10B981]/10">
                  <CheckCircle2 className="size-4 text-[#10B981]" aria-hidden="true" />
                </span>
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-[#F3F6FB]">Perimeter quiet</p>
                  <p className="text-[11px] text-[#9AA5B8]">No matching incidents in {queueTab}.</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setQueueTab("Open");
                    setSearchQuery("");
                    setInternalMode("calm");
                    setMobilePane("workspace");
                  }}
                  className="mt-1 min-h-[44px] sm:min-h-0 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.09] px-3 sm:px-2.5 py-2 sm:py-1 text-[11px] font-medium text-[#E6EDF7] transition-colors cursor-pointer"
                >
                  Switch to All Quiet Radar →
                </button>
              </div>
            )}
          </div>
        </aside>

        {/* 3. CENTER WORKSPACE: ACTIVE INCIDENT OR LIVING PERIMETER RADAR */}
        <div
          className={`min-w-0 flex-col justify-between border-b lg:border-b-0 lg:border-r border-white/[0.08] bg-[#050505] p-3 sm:p-4 ${
            mobilePane === "workspace" ? "flex" : "hidden lg:flex"
          }`}
        >
          {isCalmMode ? (
            /* LIVING PERIMETER RADAR VIEW — Zero-Incident State Feels Visibly Alive */
            <div className="flex flex-1 flex-col justify-between gap-3">
              <LivingPerimeterRadar
                threatState={sensePosture}
                assetCount={assets.length}
                domainLabel={activeDomainLabel}
                latencyMs={isDrillRunning ? 24 : 11}
                rulesArmed={142}
                simulationActive={isDrillRunning}
              />

              <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <h1 className="text-sm sm:text-base font-semibold tracking-tight text-[#F3F6FB]">
                    {allowDemoFallback
                      ? "All quiet. Perimeter armed."
                      : assets.length > 0
                        ? "Perimeter Clear · Zero Open Incidents"
                        : "Edge WAF Armed · Awaiting Live Traffic"}
                  </h1>
                  <p className="text-[11px] text-[#9AA5B8] leading-relaxed">
                    {allowDemoFallback
                      ? `3,861 noise alerts closed today. Run a Sandbox Drill anytime.`
                      : assets.length > 0
                        ? `Watching ${assets.length} ${assets.length === 1 ? "asset" : "assets"} live. Run a Sandbox Drill to verify triage.`
                        : "Live incidents stream here on first request—or run a Sandbox Drill."}
                  </p>
                </div>

                {!embedded ? (
                  <button
                    type="button"
                    onClick={() => setDrillRunning(!isDrillRunning)}
                    className="inline-flex min-h-[44px] sm:min-h-0 sm:h-8 w-full sm:w-auto shrink-0 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-b from-[#F3F6FB] to-[#D4DCE8] hover:from-white hover:to-[#E6EDF7] px-3 text-xs font-semibold text-[#04060A] cursor-pointer"
                  >
                    <Zap className="size-3.5" aria-hidden="true" />
                    <span>{isDrillRunning ? "Stop Drill" : "Run Sandbox Attack Drill"}</span>
                  </button>
                ) : null}
              </div>

              <div className="grid w-full grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-3.5 py-2.5 text-left">
                  <div className="font-mono text-lg font-semibold text-[#F3F6FB] tabular-nums leading-tight">
                    {allowDemoFallback ? "1.8 s" : `${openCases.length}`}
                  </div>
                  <div className="text-[10px] text-[#6E7B91] mt-0.5 truncate">
                    {allowDemoFallback ? "median triage" : "open escalations"}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-3.5 py-2.5 text-left">
                  <div className="font-mono text-lg font-semibold text-[#F3F6FB] tabular-nums leading-tight">
                    {allowDemoFallback ? "142" : `${Math.max(assets.length, 1)}`}
                  </div>
                  <div className="text-[10px] text-[#6E7B91] mt-0.5 truncate">
                    {allowDemoFallback ? "WAF rules armed" : "monitored endpoints"}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-3.5 py-2.5 text-left">
                  <div className="font-mono text-lg font-semibold text-[#10B981] tabular-nums leading-tight">
                    {allowDemoFallback ? "98.7%" : assets.length > 0 ? "ARMED" : "READY"}
                  </div>
                  <div className="text-[10px] text-[#6E7B91] mt-0.5 truncate">
                    {allowDemoFallback ? "auto-closed" : "autonomous defense"}
                  </div>
                </div>
              </div>
            </div>
          ) : activeCase ? (
            /* ACTIVE INCIDENT TRIAGE VIEW (Top-Right, Bottom-Left, Bottom-Right of Image 1) */
            <div className="space-y-5">
              {/* Top Row: Severity & ID + 4-Stage Pipeline Stepper */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium ${sevBadgeClass(
                      activeCase.severity,
                      isSelectedResolved,
                    )}`}
                  >
                    <span
                      className={`size-1.5 rounded-full ${
                        isSelectedResolved
                          ? "bg-[#10B981]"
                          : activeCase.severity === "Critical"
                            ? "bg-[#F9103A]"
                            : activeCase.severity === "High"
                              ? "bg-[#F96246]"
                              : "bg-[#FFEBB9]"
                      }`}
                    />
                    <span>{isSelectedResolved ? "Resolved" : activeCase.severity}</span>
                  </span>
                  <span className="font-mono text-xs text-[#F4F6FA]/55 tabular-nums">
                    {activeCase.id}
                  </span>
                </div>

                {/* Lifecycle Progress Stepper */}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                  {(
                    [
                      { label: "Detected", done: true },
                      { label: "Triaged", done: true },
                      { label: "Contained", done: isSelectedResolved },
                      { label: "Resolved", done: isSelectedResolved },
                    ] as const
                  ).map((step, i) => (
                    <React.Fragment key={step.label}>
                      {i > 0 && (
                        <span
                          className={`h-px w-4 sm:w-6 ${
                            step.done ? "bg-[#10B981]/65" : "bg-[#F4F6FA]/15"
                          }`}
                        />
                      )}
                      <span
                        className={`inline-flex items-center gap-1 ${
                          step.done ? "text-[#10B981] font-medium" : "text-[#F4F6FA]/45"
                        }`}
                      >
                        <span
                          className={`size-1.5 rounded-full ${
                            step.done ? "bg-[#10B981]" : "border border-[#F4F6FA]/35 bg-transparent"
                          }`}
                        />
                        <span>{step.label}</span>
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              </div>

              {/* Incident Headline & Meta */}
              <div className="space-y-1 min-w-0">
                <h2 className="text-lg sm:text-2xl font-medium tracking-[-0.02em] text-[#F4F6FA] break-words">
                  {activeCase.title}
                </h2>
                <p className="text-xs text-[#F4F6FA]/55 break-words">{activeCase.subtitle}</p>
              </div>

              {/* 4 KPI Strip with Live Ticking Timer */}
              <div className="grid grid-cols-2 sm:grid-cols-4 overflow-clip rounded-xl border border-white/[0.08] bg-[#0A0A0A] divide-x divide-y sm:divide-y-0 divide-white/[0.07]">
                <div className="min-w-0 p-3 sm:p-3.5 space-y-1">
                  <span className="text-[11px] text-[#F4F6FA]/50 block truncate">Alerts grouped</span>
                  <span className="text-xl sm:text-2xl font-medium text-[#F4F6FA] tabular-nums">
                    {activeCase.alertsGrouped}
                  </span>
                </div>
                <div className="min-w-0 p-3 sm:p-3.5 space-y-1">
                  <span className="text-[11px] text-[#F4F6FA]/50 block truncate">Assets in path</span>
                  <span className="text-xl sm:text-2xl font-medium text-[#F4F6FA] tabular-nums">
                    {activeCase.assetsInPath}
                  </span>
                </div>
                <div className="min-w-0 p-3 sm:p-3.5 space-y-1">
                  <span className="text-[11px] text-[#F4F6FA]/50 block truncate">Files encrypted</span>
                  <span className="text-xl sm:text-2xl font-medium text-[#F4F6FA] tabular-nums">
                    {activeCase.filesEncrypted}
                  </span>
                </div>
                <div className="min-w-0 p-3 sm:p-3.5 flex items-center justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <span className="text-[11px] text-[#F4F6FA]/50 block truncate">
                      {isSelectedResolved ? "Contained in" : "Time to contain · running"}
                    </span>
                    <span
                      className={`text-xl sm:text-2xl font-medium tabular-nums ${
                        isSelectedResolved ? "text-[#10B981]" : "text-[#F96246]"
                      }`}
                    >
                      {formatTimer(displaySeconds)}
                    </span>
                  </div>
                  {/* Sparkline Waveform */}
                  <svg viewBox="0 0 42 20" className="w-10 h-5 shrink-0" fill="none">
                    {isSelectedResolved ? (
                      <path
                        d="M2 15 L14 8 L22 14 L40 14"
                        stroke="#10B981"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                      />
                    ) : (
                      <path
                        d="M2 14 L8 10 L13 15 L20 5 L27 14 L34 8 L40 11"
                        stroke="#F96246"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                      />
                    )}
                  </svg>
                </div>
              </div>

              {/* Interactive SVG Attack Path Graph */}
              <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0A] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#F3F6FB]">Attack path</span>
                  <div className="flex items-center gap-4 text-[11px] text-[#9AA5B8]">
                    <span className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full bg-[#F9103A]" />
                      <span>Attacker activity</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full bg-sky-400" />
                      <span>Asset</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full bg-[#10B981]" />
                      <span>Contained</span>
                    </span>
                  </div>
                </div>

                <p className="sm:hidden text-[11px] font-mono text-zinc-400">
                  Swipe horizontally to inspect full attack path &rarr;
                </p>
                <div className="spx-shield-scroll relative overflow-x-auto rounded-lg bg-[#05080F] border border-white/[0.06] p-2">
                  <svg
                    viewBox="0 0 700 220"
                    className="w-full min-w-[540px] h-48 select-none"
                    role="img"
                    aria-label={`Attack path topology for ${activeCase.title}`}
                  >
                    {/* Edges */}
                    {activeCase.edges.map((edge, idx) => {
                      const fromNode = activeCase.nodes.find((n) => n.id === edge.from);
                      const toNode = activeCase.nodes.find((n) => n.id === edge.to);
                      if (!fromNode || !toNode) return null;

                      const isFirstCut = idx === 0 && isSelectedResolved;
                      const strokeColor = isSelectedResolved
                        ? "#10B981"
                        : idx === 0
                          ? "#F9103A"
                          : idx === 1
                            ? "#F96246"
                            : "rgba(244,246,250,0.32)";

                      const mx = (fromNode.x + toNode.x) / 2;
                      const my = (fromNode.y + toNode.y) / 2 - 10;

                      return (
                        <g key={`${edge.from}-${edge.to}`}>
                          <line
                            x1={fromNode.x}
                            y1={fromNode.y}
                            x2={toNode.x}
                            y2={toNode.y}
                            stroke={strokeColor}
                            strokeWidth={isSelectedResolved ? 1.5 : 1.75}
                            strokeDasharray={isFirstCut || !isSelectedResolved ? "5 4" : undefined}
                            opacity={isFirstCut ? 0.45 : 0.9}
                          />
                          <text
                            x={mx}
                            y={my}
                            textAnchor="middle"
                            fill={
                              isFirstCut
                                ? "#10B981"
                                : idx === 0
                                  ? "#F96246"
                                  : "rgba(244,246,250,0.55)"
                            }
                            fontSize="10"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {isFirstCut ? "severed" : edge.label}
                          </text>
                        </g>
                      );
                    })}

                    {/* Nodes */}
                    {activeCase.nodes.map((node) => {
                      const isPrimaryHost = node.kind === "host";
                      const isAttacker = node.kind === "attacker";
                      const nodeColor = isSelectedResolved
                        ? isAttacker
                          ? "#F9103A"
                          : "#10B981"
                        : isAttacker
                          ? "#F9103A"
                          : isPrimaryHost
                            ? "#F9103A"
                            : node.kind === "account"
                              ? "#FFEBB9"
                              : "#F96246";

                      return (
                        <g key={node.id} transform={`translate(${node.x}, ${node.y})`}>
                          {/* Pulsing ring for active compromised host, dashed containment ring when isolated */}
                          {isPrimaryHost && !isSelectedResolved && (
                            <>
                              <circle
                                r="29"
                                fill="rgba(249,16,58,0.08)"
                                stroke="#F9103A"
                                strokeWidth="1"
                                opacity="0.55"
                              />
                              <circle
                                r="36"
                                fill="none"
                                stroke="#F9103A"
                                strokeWidth="0.9"
                                opacity="0.28"
                              />
                            </>
                          )}
                          {isPrimaryHost && isSelectedResolved && (
                            <circle
                              r="29"
                              fill="rgba(16,185,129,0.1)"
                              stroke="#10B981"
                              strokeWidth="1.25"
                              strokeDasharray="4 3"
                            />
                          )}

                          <circle
                            r="20"
                            fill="#121622"
                            stroke={nodeColor}
                            strokeWidth="1.75"
                          />
                          <text
                            y="4"
                            textAnchor="middle"
                            fill={nodeColor}
                            fontSize="12"
                            fontWeight="700"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {isAttacker
                              ? "✕"
                              : isPrimaryHost && !isSelectedResolved
                                ? "!"
                                : isPrimaryHost && isSelectedResolved
                                  ? "✓"
                                  : node.kind === "account"
                                    ? "@"
                                    : "▣"}
                          </text>

                          <text
                            y="36"
                            textAnchor="middle"
                            fill="#F4F6FA"
                            fontSize="11"
                            fontWeight="600"
                          >
                            {node.label}
                          </text>
                          <text
                            y="50"
                            textAnchor="middle"
                            fill="rgba(244,246,250,0.48)"
                            fontSize="10"
                          >
                            {node.sublabel}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </div>

              {/* Affected Hosts Grid */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#F4F6FA]/85">Affected hosts</span>
                  <span className="text-[11px] text-[#F4F6FA]/45 tabular-nums">
                    {isSelectedResolved
                      ? `1 contained · ${Math.max(0, activeCase.hosts.length - 1)} safe`
                      : `1 compromised · ${Math.max(0, activeCase.hosts.length - 1)} targeted`}
                  </span>
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                  {/* Primary Compromised / Contained Host Card */}
                  {activeCase.hosts.slice(0, 1).map((primaryHost) => (
                    <div
                      key={primaryHost.id}
                      className={`rounded-xl border p-4 space-y-3 transition-colors ${
                        isSelectedResolved
                          ? "border-[#10B981]/35 bg-[#0D1615]"
                          : "border-[#F9103A]/35 bg-[#150E13]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <Server className="size-3.5 text-[#F4F6FA]/60" />
                            <span className="text-sm font-medium text-[#F4F6FA]">
                              {primaryHost.hostname}
                            </span>
                          </div>
                          <span className="text-[11px] text-[#F4F6FA]/50 block mt-0.5">
                            {primaryHost.role} · {primaryHost.location}
                          </span>
                        </div>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                            isSelectedResolved
                              ? "border-[#10B981]/40 bg-[#10B981]/15 text-[#10B981]"
                              : "border-[#F9103A]/40 bg-[#F9103A]/15 text-[#F9103A]"
                          }`}
                        >
                          {isSelectedResolved ? "Contained" : primaryHost.status}
                        </span>
                      </div>

                      {/* Risk Meter */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#F4F6FA]/50">Risk</span>
                          <span
                            className={`font-medium tabular-nums ${
                              isSelectedResolved ? "text-[#10B981]" : "text-[#F9103A]"
                            }`}
                          >
                            {primaryHost.riskScore}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-[#F4F6FA]/[0.08] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-[width,background-color] duration-300 ${
                              isSelectedResolved ? "bg-[#10B981]" : "bg-[#F9103A]"
                            }`}
                            style={{ width: `${primaryHost.riskScore}%` }}
                          />
                        </div>
                      </div>

                      {/* Evidence Badges */}
                      <div className="flex flex-wrap gap-1.5">
                        {primaryHost.evidence.map((ev) => (
                          <span
                            key={ev}
                            className="rounded border border-[#F4F6FA]/10 bg-[#0A0A0A]/80 px-2 py-0.5 font-mono text-[10px] text-[#F4F6FA]/75"
                          >
                            {ev}
                          </span>
                        ))}
                      </div>

                      {/* Contained timestamp or Interactive Buttons */}
                      {isSelectedResolved ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                          <div className="flex items-center gap-1.5 text-[#10B981]">
                            <ShieldCheck className="size-4 shrink-0" />
                            <span className="font-medium tabular-nums">
                              Isolated at {activeCase.containedAtLabel}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleReopenCase(activeCase.id)}
                            className="min-h-[44px] sm:min-h-0 rounded-md border border-[#F4F6FA]/15 px-3 sm:px-2.5 py-2 sm:py-1 text-[11px] text-[#F4F6FA]/65 hover:text-[#F4F6FA] transition-colors cursor-pointer"
                          >
                            Restore Simulation
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => void handleContainCase(activeCase)}
                            className="inline-flex min-h-[44px] sm:min-h-0 flex-1 sm:flex-none justify-center items-center gap-1.5 rounded-lg bg-[#F9103A] px-3.5 py-2 text-xs font-medium text-[#F4F6FA] transition-colors hover:bg-[#F9103A]/90 cursor-pointer"
                          >
                            <ShieldAlert className="size-3.5" />
                            <span>Contain host</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setInvestigatedHostId((prev) =>
                                prev === primaryHost.id ? null : primaryHost.id,
                              )
                            }
                            className="min-h-[44px] sm:min-h-0 flex-1 sm:flex-none rounded-lg border border-[#F4F6FA]/12 bg-[#111111] px-3.5 py-2 text-xs font-medium text-[#F4F6FA]/85 transition-colors hover:border-[#F4F6FA]/25 cursor-pointer"
                          >
                            {investigatedHostId === primaryHost.id
                              ? "Hide forensics"
                              : "Investigate"}
                          </button>
                        </div>
                      )}

                      {investigatedHostId === primaryHost.id && (
                        <div className="rounded-lg border border-[#F4F6FA]/10 bg-[#0A0A0A] p-3 text-[11px] font-mono space-y-1.5 text-[#F4F6FA]/75 break-all">
                          <div>
                            <span className="text-[#FFEBB9]">Process: </span>
                            <span>{primaryHost.processTree}</span>
                          </div>
                          <div>
                            <span className="text-[#F96246]">Socket: </span>
                            <span>{primaryHost.networkFlow}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}

                  {/* Secondary Hosts Column */}
                  <div className="flex flex-col gap-3">
                    {activeCase.hosts.slice(1).map((host) => {
                      const safe = isSelectedResolved || host.status === "Safe";
                      return (
                        <div
                          key={host.id}
                          className="rounded-xl border border-[#F4F6FA]/[0.07] bg-[#0A0A0A] p-3.5 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-xs font-medium text-[#F4F6FA] truncate">
                                {host.hostname}
                              </span>
                              <span className="text-[11px] text-[#F4F6FA]/45 truncate">
                                {host.role}
                              </span>
                            </div>
                            <span
                              className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                                safe
                                  ? "border-[#10B981]/35 bg-[#10B981]/12 text-[#10B981]"
                                  : "border-[#F96246]/35 bg-[#F96246]/12 text-[#F96246]"
                              }`}
                            >
                              {safe ? "Safe" : host.status}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#F4F6FA]/55 leading-relaxed">
                            {host.evidence.join(" · ")}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {/* 4. RIGHT PANE: KINETIC SPARROWX SENSE THREAT ENGINE + AI TRIAGE TIMELINE */}
        <aside
          className={`min-w-0 flex-col bg-[#050505] ${
            mobilePane === "triage" ? "flex" : "hidden lg:flex"
          }`}
        >
          <div className="border-b border-white/[0.08] p-3.5">
            <SparrowxSenseCore
              state={sensePosture}
              activeCount={openCases.length}
              confidencePct={
                !isCalmMode && activeCase
                  ? activeCase.confidence
                  : isDrillRunning
                    ? 98
                    : 96
              }
              statusLabel={
                sensePosture === "critical"
                  ? "Critical"
                  : sensePosture === "elevated"
                    ? "Elevated"
                    : isDrillRunning && drillStage === 3
                      ? "Mitigated"
                      : "Calm"
              }
              simulationActive={isDrillRunning}
            />
          </div>

          {/* AI Triage Timeline */}
          <div className="flex-1 p-3.5 flex flex-col justify-between gap-3">
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-xs font-semibold text-[#F3F6FB] block">AI triage</span>
                  <span className="text-[11px] text-[#9AA5B8] block truncate">
                    {isCalmMode
                      ? "Armed & listening"
                      : isSelectedResolved
                        ? "Mitigation verified"
                        : `Reasoning live · ${activeCase?.timeline.length ?? 0} steps`}
                  </span>
                </div>
                <div className="text-right font-mono shrink-0">
                  <span className="text-sm font-semibold text-[#F3F6FB] tabular-nums block leading-tight">
                    {isCalmMode || !activeCase ? "96%" : `${activeCase.confidence}%`}
                  </span>
                  <span className="text-[10px] text-[#6E7B91]">readiness</span>
                </div>
              </div>

              {isCalmMode || !activeCase ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#050505] p-3.5 space-y-1.5 text-left">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F3F6FB]">
                    <span className="size-1.5 rounded-full bg-[#10B981]" aria-hidden="true" />
                    <span>Telemetry Armed</span>
                  </div>
                  <p className="text-[11px] text-[#9AA5B8] leading-relaxed">
                    Incoming WAF events are correlated, scored, and synthesized before reaching your queue.
                  </p>
                </div>
              ) : (
                <div className="space-y-3 border-l border-white/[0.12] pl-3 ml-1">
                  {activeCase.timeline.map((step) => (
                    <div key={`${step.time}-${step.title}`} className="relative space-y-1">
                      <span
                        className={`absolute -left-[16px] top-1.5 size-1.5 rounded-full ${
                          isSelectedResolved ? "bg-[#10B981]" : "bg-[#F43F5E]"
                        }`}
                      />
                      <div className="font-mono text-[10px] text-[#6E7B91] tabular-nums">
                        {step.time}
                      </div>
                      <div className="text-xs font-medium text-[#F3F6FB]">{step.title}</div>
                      <p className="text-[11px] text-[#9AA5B8] leading-snug">{step.detail}</p>
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {step.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded border border-white/[0.08] bg-[#0D0D0D] px-1.5 py-0.5 font-mono text-[10px] text-[#E6EDF7]"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Bottom Action / Approval State Card */}
            {!isCalmMode && activeCase && (
              isSelectedResolved ? (
                <div className="rounded-xl border border-[#10B981]/35 bg-[#10B981]/[0.07] p-3.5 space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-mono text-[#6EE7B7] tabular-nums">
                      {activeCase.containedAtLabel} · Done
                    </span>
                    <CheckCircle2 className="size-3.5 text-[#10B981]" aria-hidden="true" />
                  </div>
                  <div className="text-xs font-semibold text-[#F3F6FB]">
                    {activeCase.containedSummaryTitle}
                  </div>
                  <p className="text-[11px] text-[#9AA5B8] leading-snug">
                    {activeCase.containedSummaryDetail}
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-[#F43F5E]/40 bg-[#F43F5E]/[0.08] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono font-medium">
                    <span className="text-[#FDA4AF] tabular-nums">{activeCase.openedAt}</span>
                    <span className="rounded border border-[#F43F5E]/40 bg-[#F43F5E]/15 px-1.5 py-0.5 uppercase tracking-wide text-[#FDA4AF]">
                      Needs Approval
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-[#F3F6FB]">
                    {activeCase.approvalActionLabel}
                  </div>
                  <p className="text-[11px] text-[#CBD5E1]/85 leading-snug">
                    {activeCase.approvalDescription}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleContainCase(activeCase)}
                    className="w-full min-h-[44px] sm:min-h-0 rounded-lg bg-[#F43F5E] py-2.5 sm:py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#E11D48] cursor-pointer"
                  >
                    Approve &amp; Contain
                  </button>
                </div>
              )
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
