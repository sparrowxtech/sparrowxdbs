import React, { useState, useEffect } from "react";
import {
  Server,
  Database,
  Shield,
  Key,
  Copy,
  Check,
  Code2,
  ExternalLink,
  Zap,
  Globe,
  Terminal,
  Activity,
  Play,
  ArrowRight,
  ShieldCheck,
  Layers,
  Lock,
  RefreshCw,
  LogOut,
  RotateCcw,
  Trash2,
  Plus,
  ChevronDown,
} from "lucide-react";
import {
  authenticateAppUserFromBackend,
  fetchAppUserByEmailFromBackend,
  persistAppUserToBackend,
  type AppUser,
} from "@/lib/supabase";
import {
  verifySessionToken,
  issueSignedSessionToken,
  clearSessionToken,
} from "@/lib/advanced-features";
import { OAuthSignInButtons } from "@/components/GoogleSignInButton";
import { ServiceDemoGate } from "@/components/support/ServiceDemoGate";
import { ServiceBillingDrawer, type BillingDrawerMode } from "@/components/billing/ServiceBillingDrawer";
import { useDashboardTheme } from "@/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";
import { clearMasterSsoSession, fetchMasterSsoUser } from "@/lib/developer-connection";
import { SparrowxFooter } from "@/components/SparrowxFooter";
import { buildMasterHref, buildProductHref } from "@/lib/routing";
import { requestGlobalEmailVerification } from "@/components/EmailVerificationModal";
import { SparrowxLoginLayout } from "@/components/auth/SparrowxLoginLayout";
import { LOGIN_SERVICE_PROFILES } from "@/lib/login-service-profiles";
import { SparrowxMascotAvatar } from "@/components/SparrowxMascot";
import { SparrowxWalletPill } from "@/components/SparrowxWalletPill";

const API_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface EndpointMeta {
  path: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  description: string;
  category: "Database Tables" | "Schema Discovery" | "System Health";
  exampleQuery: string;
  payload?: string;
}

interface GatewayKeyRecord {
  id: string;
  label: string;
  prefix: string;
  dbName: string;
  scopes: ("read" | "write")[];
  createdAt: string;
  lastUsedAt: string | null;
  usageCount: number;
}

const BASE_ENDPOINTS: EndpointMeta[] = [
  {
    path: "/api/gateway/v1",
    method: "GET",
    description: "Discover all public PostgreSQL tables in your selected SparrowX Cloud DB.",
    category: "Schema Discovery",
    exampleQuery: "meta=tables",
  },
  {
    path: "/api/v1/health",
    method: "GET",
    description: "Edge health probe reporting node availability and latency.",
    category: "System Health",
    exampleQuery: "",
  },
  {
    path: "/api/db/health",
    method: "GET",
    description: "Sovereign PostgreSQL 16 cluster connectivity and provisioner status.",
    category: "System Health",
    exampleQuery: "",
  },
];

export function SparrowxApiGatewayPortal() {
  const { resolvedTheme } = useDashboardTheme(true);
  const [sessionUser, setSessionUser] = useState<AppUser | null>(null);
  const [billingDrawer, setBillingDrawer] = useState<BillingDrawerMode>({ open: false });

  useEffect(() => {
    const verified = verifySessionToken();
    if (verified) {
      setSessionUser({
        id: verified.sub,
        email: verified.email,
        fullName: verified.fullName || verified.email.split("@")[0] || "Operator",
        password: "",
        admin: verified.role === "admin" ? "yes" : "no",
        tenantId: verified.tenantId,
      });
      return;
    }
    let active = true;
    void fetchMasterSsoUser().then((ssoUser) => {
      if (!active || !ssoUser) return;
      issueSignedSessionToken({
        id: ssoUser.id,
        email: ssoUser.email,
        fullName: ssoUser.fullName,
        role: ssoUser.role,
        tenantId: ssoUser.tenantId,
      });
      setSessionUser({
        id: ssoUser.id,
        email: ssoUser.email,
        fullName: ssoUser.fullName,
        password: "",
        admin: ssoUser.role === "admin" ? "yes" : "no",
        tenantId: ssoUser.tenantId,
      });
    });
    return () => {
      active = false;
    };
  }, []);

  const [authMode, setAuthMode] = useState<"signin" | "register">("signin");
  const [fullName, setFullName] = useState("");
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [gatewayKeys, setGatewayKeys] = useState<GatewayKeyRecord[]>([]);
  const [userDatabases, setUserDatabases] = useState<string[]>([]);
  const [selectedDbName, setSelectedDbName] = useState<string>("");
  const [discoveredTables, setDiscoveredTables] = useState<string[]>([]);
  const [newlyMintedSecret, setNewlyMintedSecret] = useState<string>("");
  const [newKeyLabel, setNewKeyLabel] = useState<string>("Production App Key");
  const [newKeyWriteScope, setNewKeyWriteScope] = useState<boolean>(false);
  const [keyBusy, setKeyBusy] = useState<boolean>(false);
  const [keyNotice, setKeyNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [selectedEndpoint, setSelectedEndpoint] = useState<EndpointMeta>(() => BASE_ENDPOINTS[0]!);
  const [requestMethod, setRequestMethod] = useState<"GET" | "POST" | "PATCH" | "DELETE">("GET");
  const [requestBody, setRequestBody] = useState<string>('{\n  "name": "example"\n}');
  const [customParams, setCustomParams] = useState(BASE_ENDPOINTS[0]?.exampleQuery ?? "");
  const [apiResponse, setApiResponse] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [statusCode, setStatusCode] = useState<number | null>(null);
  const [latencyMs, setLatencyMs] = useState<string>("—");
  const [activeCodeTab, setActiveCodeTab] = useState<"curl" | "typescript" | "python">("curl");
  const [apiBaseUrl, setApiBaseUrl] = useState("https://api.sparrowx.net");
  const [mobileCatalogOpen, setMobileCatalogOpen] = useState(true);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setApiBaseUrl(window.location.origin);
    }
  }, []);

  const loadGatewayWorkspace = async () => {
    if (!sessionUser) return;
    try {
      const [dbRes, keyRes] = await Promise.all([
        fetch(`/api/db/summary?email=${encodeURIComponent(sessionUser.email)}`, { credentials: "include" }),
        fetch("/api/gateway/keys", { credentials: "include" }),
      ]);
      if (dbRes.ok) {
        const dbData = (await dbRes.json()) as { databases?: Array<{ dbName: string }> };
        const names = (dbData.databases ?? []).map((d) => d.dbName).filter(Boolean);
        setUserDatabases(names);
        if (names.length > 0 && !selectedDbName) {
          setSelectedDbName(names[0]!);
        }
      }
      if (keyRes.ok) {
        const keyData = (await keyRes.json()) as { keys?: GatewayKeyRecord[] };
        setGatewayKeys(Array.isArray(keyData.keys) ? keyData.keys : []);
      }
    } catch {
      // ignore transient network failure
    }
  };

  useEffect(() => {
    if (sessionUser) {
      void loadGatewayWorkspace();
    } else {
      setGatewayKeys([]);
      setUserDatabases([]);
      setSelectedDbName("");
      setDiscoveredTables([]);
      setNewlyMintedSecret("");
    }
  }, [sessionUser]);

  useEffect(() => {
    if (!sessionUser || !selectedDbName) {
      setDiscoveredTables([]);
      return;
    }
    let active = true;
    void fetch(`/api/gateway/v1?meta=tables&dbName=${encodeURIComponent(selectedDbName)}`, {
      credentials: "include",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { tables?: string[] } | null) => {
        if (active && Array.isArray(data?.tables)) {
          setDiscoveredTables(data.tables);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [sessionUser, selectedDbName]);

  const endpointsCatalog: EndpointMeta[] = [
    ...discoveredTables.map((tbl) => ({
      path: "/api/gateway/v1",
      method: "GET" as const,
      description: `Live CRUD endpoint for public.${tbl} in ${selectedDbName || "your database"}.`,
      category: "Database Tables" as const,
      exampleQuery: `table=${encodeURIComponent(tbl)}&limit=25${selectedDbName ? `&dbName=${encodeURIComponent(selectedDbName)}` : ""}`,
    })),
    ...BASE_ENDPOINTS.map((ep) =>
      ep.path === "/api/gateway/v1" && selectedDbName
        ? { ...ep, exampleQuery: `meta=tables&dbName=${encodeURIComponent(selectedDbName)}` }
        : ep,
    ),
  ];

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    const emailClean = loginEmail.trim().toLowerCase();
    if (!API_EMAIL_PATTERN.test(emailClean)) {
      setLoginError("Please enter a valid account email address.");
      return;
    }
    if (!loginPassword || loginPassword.length < 6) {
      setLoginError("Password must be at least 6 characters.");
      return;
    }
    setLoggingIn(true);
    try {
      if (authMode === "signin") {
        const res = await authenticateAppUserFromBackend(emailClean, loginPassword);
        if (!res.user) {
          setLoginError(res.error || "Invalid email or password. Sign in with your registered SparrowX account.");
          return;
        }
        issueSignedSessionToken({
          id: res.user.id,
          email: res.user.email,
          fullName: res.user.fullName || res.user.email.split("@")[0] || "Operator",
          role: res.user.admin === "yes" ? "admin" : "client",
          tenantId: res.user.tenantId,
        });
        setSessionUser(res.user);
      } else {
        if (!fullName.trim()) {
          setLoginError("Please enter your full name to register an API account.");
          return;
        }
        const existing = await fetchAppUserByEmailFromBackend(emailClean);
        if (existing) {
          setLoginError("An account with this email already exists. Please sign in instead.");
          return;
        }
        const newUser: AppUser = {
          id: `USR-${Date.now().toString().slice(-4)}`,
          email: emailClean,
          password: loginPassword,
          fullName: fullName.trim(),
          admin: "no",
          tenantId: `TENANT-API-${Date.now().toString().slice(-4)}`,
        };
        await persistAppUserToBackend(newUser);
        const safeUser: AppUser = { ...newUser, password: "" };
        issueSignedSessionToken({
          id: safeUser.id,
          email: safeUser.email,
          fullName: safeUser.fullName,
          role: "client",
          tenantId: safeUser.tenantId,
        });
        requestGlobalEmailVerification({
          email: safeUser.email,
          fullName: safeUser.fullName,
          serviceName: "SparrowX PostgREST API",
        });
        setSessionUser(safeUser);
      }
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setLoggingIn(false);
    }
  };

  const handleCreateGatewayKey = async () => {
    if (!sessionUser || keyBusy) return;
    setKeyBusy(true);
    setKeyNotice(null);
    try {
      const res = await fetch("/api/gateway/keys", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dbName: selectedDbName || undefined,
          label: newKeyLabel.trim() || "Production App Key",
          scopes: newKeyWriteScope ? ["read", "write"] : ["read"],
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        key?: GatewayKeyRecord;
        rawSecret?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok || !data.rawSecret || !data.key) {
        setKeyNotice(data?.error || "Could not create API key. Provision a database in DB Studio first.");
        return;
      }
      setNewlyMintedSecret(data.rawSecret);
      setGatewayKeys((prev) => [data.key!, ...prev]);
      setKeyNotice("New scoped API key minted. Copy the secret now — it is hashed (SHA-256) on the server and won't be shown again.");
    } catch {
      setKeyNotice("Network error while minting API key.");
    } finally {
      setKeyBusy(false);
    }
  };

  const handleRevokeGatewayKey = async (id: string) => {
    if (!sessionUser || keyBusy) return;
    setKeyBusy(true);
    try {
      const res = await fetch(`/api/gateway/keys?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (res.ok) {
        setGatewayKeys((prev) => prev.filter((k) => k.id !== id));
        setKeyNotice("API key permanently revoked.");
      }
    } finally {
      setKeyBusy(false);
    }
  };

  const handleSignOut = async () => {
    clearSessionToken();
    setSessionUser(null);
    setApiResponse(null);
    setStatusCode(null);
    setNewlyMintedSecret("");
    await clearMasterSsoSession();
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleRunRequest = async () => {
    if (!sessionUser) return;
    setLoading(true);
    setApiResponse(null);
    setStatusCode(null);
    const start = performance.now();
    try {
      const fullUrl = `${apiBaseUrl}${selectedEndpoint.path}${
        customParams ? `?${customParams}` : ""
      }`;
      const headers: Record<string, string> = {
        Accept: "application/json",
      };
      if (newlyMintedSecret) {
        headers["x-sparrowx-gateway-key"] = newlyMintedSecret;
      }
      const init: RequestInit = {
        method: requestMethod,
        credentials: "include",
        headers,
      };
      if (requestMethod === "POST" || requestMethod === "PATCH") {
        headers["Content-Type"] = "application/json";
        init.body = requestBody;
      }
      const res = await fetch(fullUrl, init);
      const end = performance.now();
      setLatencyMs((end - start).toFixed(1) + "ms");
      setStatusCode(res.status);
      const text = await res.text();
      try {
        setApiResponse(JSON.stringify(JSON.parse(text), null, 2));
      } catch {
        setApiResponse(text);
      }
      if (newlyMintedSecret) {
        void loadGatewayWorkspace();
      }
    } catch (err) {
      const end = performance.now();
      setLatencyMs((end - start).toFixed(1) + "ms");
      setStatusCode(503);
      setApiResponse(
        JSON.stringify(
          {
            error: "Gateway Unreachable",
            detail: err instanceof Error ? err.message : "Network error connecting to hosted DB API.",
          },
          null,
          2,
        ),
      );
    } finally {
      setLoading(false);
    }
  };

  // Generate real working code snippets using standard HTTP / fetch / requests
  const getCodeSnippet = () => {
    const activeKey =
      newlyMintedSecret ||
      (gatewayKeys[0] ? `${gatewayKeys[0].prefix}...YOUR_SECRET` : "spx_gw_create_key_above");
    const fullUrl = `${apiBaseUrl}${selectedEndpoint.path}${
      customParams ? `?${customParams}` : ""
    }`;
    const hasBody = requestMethod === "POST" || requestMethod === "PATCH";
    const compactBody = requestBody.replace(/\s+/g, " ").trim();

    if (activeCodeTab === "curl") {
      return `curl -X ${requestMethod} "${fullUrl}" \\
  -H "x-sparrowx-gateway-key: ${activeKey}" \\
  -H "Accept: application/json"${hasBody ? ` \\\n  -H "Content-Type: application/json" \\\n  -d '${compactBody}'` : ""}`;
    }

    if (activeCodeTab === "typescript") {
      return `const response = await fetch("${fullUrl}", {
  method: "${requestMethod}",
  headers: {
    "x-sparrowx-gateway-key": "${activeKey}",
    Accept: "application/json",${hasBody ? '\n    "Content-Type": "application/json",' : ""}
  },${hasBody ? `\n  body: JSON.stringify(${requestBody}),` : ""}
});

const payload = await response.json();
console.log(payload);`;
    }

    return `import requests

url = "${fullUrl}"
headers = {
    "x-sparrowx-gateway-key": "${activeKey}",
    "Accept": "application/json",
}

response = requests.request("${requestMethod}", url, headers=headers${hasBody ? `, json=${compactBody}` : ""})
print(response.json())`;
  };

  if (!sessionUser) {
    return (
      <SparrowxLoginLayout
        profile={LOGIN_SERVICE_PROFILES.gateway}
        backAction={
          <a
            href={buildProductHref("db")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:text-white transition-colors"
          >
            <span>Open DB Studio</span>
          </a>
        }
      >
        <div className="relative rounded-2xl border border-white/[0.10] bg-[#0A0A0A] p-4 sm:p-6 lg:p-8 space-y-6 shadow-2xl min-w-0">

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <img
                src="/logos/sparrowx-network.png"
                alt="SparrowX API Gateway Logo"
                width={28}
                height={28}
                className="size-7 rounded object-contain shrink-0"
              />
              <div className="ml-auto">
                <SparrowxMascotAvatar size="sm" showOnlineDot />
              </div>
            </div>

            <div className="space-y-1">
              <h2 className="text-xl font-semibold text-white tracking-tight">
                Sign in to API Gateway
              </h2>
              <p className="text-xs text-zinc-400 leading-relaxed">
                For your security, SparrowX does not expose database schemas, endpoints, or API
                keys publicly. Sign in with your account to view and generate your personal API
                credentials.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <OAuthSignInButtons nextPath="/gateway" />
            <p className="text-[11px] text-center text-zinc-400 leading-relaxed">
              Passwordless Google &amp; GitHub OAuth SSO — your isolated database API credentials
              unlock automatically.
            </p>
          </div>

          <div className="pt-4 border-t border-white/[0.08] flex items-center justify-between text-[11px] font-mono text-zinc-400">
            <a href={buildMasterHref("/")} className="hover:text-white transition-colors">
              ← sparrowx.net
            </a>
            <a href={buildProductHref("db")} className="text-emerald-400 hover:underline">
              Manage in DB Studio →
            </a>
          </div>
        </div>
      </SparrowxLoginLayout>
    );
  }

  return (
    <div
      className="spx-dash-root min-h-screen bg-[#050505] text-[#F3F4F6] flex flex-col font-sans selection:bg-white selection:text-black overflow-x-clip"
      data-dash-theme={resolvedTheme}
    >
      {/* Header */}
      <header className="border-b border-white/[0.08] bg-[#0A0A0A] px-3 sm:px-5 lg:px-6 py-3 sm:py-3.5 border-t border-white/[0.16]">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <img
              src="/sparrowx-logo.png"
              alt="SparrowX API Gateway"
              width={36}
              height={36}
              className="size-8 sm:size-9 object-contain shrink-0 drop-shadow-[0_4px_12px_rgba(255,255,255,0.22)]"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-xs sm:text-base tracking-tight text-white font-mono truncate">
                  SPARROWX // HOSTED DB API
                </span>
              </div>
              <p className="text-[10px] text-[#64748B] font-mono truncate">
                Signed in as {sessionUser.email}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs font-mono shrink-0">
            <DashboardThemeToggle compact />
            <SparrowxWalletPill compact customerEmail={sessionUser.email} />
            <button
              type="button"
              onClick={() => setBillingDrawer({ open: true, mode: "client", tab: "invoices" })}
              className="hidden md:inline-flex items-center gap-1.5 border border-white/[0.08] bg-[#111111] hover:border-white/25 px-2.5 py-1.5 rounded-sm text-[#9CA3AF] hover:text-white transition-colors cursor-pointer"
            >
              <span>Billing &amp; Tickets</span>
            </button>
            <a
              href={buildProductHref("db")}
              className="hidden md:inline-flex items-center gap-1.5 border border-white/[0.08] bg-[#111111] hover:border-white/25 px-2.5 py-1.5 rounded-sm text-[#9CA3AF] hover:text-white transition-colors"
            >
              <span>DB Studio</span>
            </a>
            <a
              href={buildMasterHref("/")}
              className="hidden md:inline-flex items-center gap-1.5 border border-white/[0.08] bg-[#111111] hover:border-white/25 px-2.5 py-1.5 rounded-sm text-[#9CA3AF] hover:text-white transition-colors"
            >
              <span>Portal</span>
            </a>
            <button
              type="button"
              onClick={handleSignOut}
              className="min-h-[44px] sm:min-h-[34px] flex items-center gap-1.5 border border-white/[0.08] bg-[#111111] hover:bg-red-500/10 hover:text-red-400 px-3 sm:px-2.5 py-1.5 rounded-sm text-[#9CA3AF] transition-colors cursor-pointer"
            >
              <LogOut className="size-3.5 sm:size-3" />
              <span className="hidden xs:inline sm:inline">Sign Out</span>
            </button>
          </div>
        </div>

        {/* Mobile/Tablet Quick Navigation Rail (< md) */}
        <nav
          aria-label="Gateway quick links"
          className="md:hidden max-w-7xl mx-auto mt-2.5 pt-2.5 border-t border-white/[0.06] flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar text-xs font-mono"
        >
          <button
            type="button"
            onClick={() => setBillingDrawer({ open: true, mode: "client", tab: "invoices" })}
            className="min-h-[44px] shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 border border-white/[0.08] bg-[#111111] hover:border-white/25 px-3 py-1.5 rounded-sm text-[#9CA3AF] hover:text-white transition-colors cursor-pointer"
          >
            <span>Billing &amp; Tickets</span>
          </button>
          <a
            href={buildProductHref("db")}
            className="min-h-[44px] shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 border border-white/[0.08] bg-[#111111] hover:border-white/25 px-3 py-1.5 rounded-sm text-[#9CA3AF] hover:text-white transition-colors"
          >
            <span>DB Studio</span>
          </a>
          <a
            href={buildMasterHref("/")}
            className="min-h-[44px] shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 border border-white/[0.08] bg-[#111111] hover:border-white/25 px-3 py-1.5 rounded-sm text-[#9CA3AF] hover:text-white transition-colors"
          >
            <span>Portal</span>
          </a>
        </nav>
      </header>

      {/* Main Two-Pane Technical Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-5 lg:px-6 py-5 sm:py-8 space-y-5 sm:space-y-6 min-w-0">
        <ServiceBillingDrawer
          state={billingDrawer}
          onClose={() => setBillingDrawer({ open: false })}
          serviceFilter="gateway"
          customerEmail={sessionUser.email}
        />
        <ServiceDemoGate
          service="gateway"
          serviceName="SparrowX API Gateway"
          embedded
          description="Expose your hosted PostgreSQL tables over authenticated REST APIs with scoped credentials. Contact our team on Discord or WhatsApp for a live walkthrough."
        >
        {/* Top Technical Banner & Server-Backed Scoped Key Vault */}
        <div className="border border-white/[0.08] bg-[#0A0A0A] rounded-md p-6 space-y-5">
          <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white font-mono">
                Your Hosted Database REST API
              </h1>
              <p className="text-xs text-[#9CA3AF] max-w-xl">
                Scoped SHA-256 API keys (read / write) over your isolated PostgreSQL 16 database.
              </p>
            </div>

            {/* Active Database Selector & Mint Form */}
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
              {userDatabases.length > 0 ? (
                <select
                  value={selectedDbName}
                  onChange={(e) => setSelectedDbName(e.target.value)}
                  className="rounded border border-white/15 bg-[#111111] px-2.5 py-1.5 text-emerald-300"
                  aria-label="Target PostgreSQL Database"
                >
                  {userDatabases.map((db) => (
                    <option key={db} value={db}>
                      DB: {db}
                    </option>
                  ))}
                </select>
              ) : (
                <a
                  href={buildProductHref("db")}
                  className="rounded border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-amber-300 hover:bg-amber-500/20"
                >
                  + Provision DB in Studio
                </a>
              )}

              <input
                type="text"
                value={newKeyLabel}
                onChange={(e) => setNewKeyLabel(e.target.value)}
                placeholder="Key label..."
                className="w-40 rounded border border-white/15 bg-[#111111] px-2.5 py-1.5 text-white placeholder:text-zinc-500"
              />

              <label className="inline-flex items-center gap-1.5 rounded border border-white/10 bg-[#111111] px-2.5 py-1.5 text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newKeyWriteScope}
                  onChange={(e) => setNewKeyWriteScope(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span>Allow Write</span>
              </label>

              <button
                type="button"
                disabled={keyBusy}
                onClick={() => void handleCreateGatewayKey()}
                className="px-3 py-1.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 transition-colors cursor-pointer flex items-center gap-1 disabled:opacity-50"
              >
                <Plus className="size-3.5" />
                <span>{keyBusy ? "Minting..." : "Mint Scoped Key"}</span>
              </button>
            </div>
          </div>

          {keyNotice && (
            <div className="rounded border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-mono text-emerald-200 flex flex-wrap items-center justify-between gap-2">
              <span>{keyNotice}</span>
              {newlyMintedSecret && (
                <div className="flex items-center gap-2">
                  <code className="rounded bg-black/60 px-2 py-1 text-emerald-300 select-all">
                    {newlyMintedSecret}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopy(newlyMintedSecret, "minted-secret")}
                    className="px-2.5 py-1 rounded bg-white text-black font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === "minted-secret" ? <Check className="size-3" /> : <Copy className="size-3" />}
                    <span>{copiedKey === "minted-secret" ? "Copied" : "Copy Secret"}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {gatewayKeys.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs font-mono">
              {gatewayKeys.map((k) => (
                <div
                  key={k.id}
                  className="rounded border border-white/[0.08] bg-[#111111] px-3 py-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-white truncate">{k.label}</span>
                      <span className="rounded bg-emerald-500/10 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] text-emerald-300">
                        {k.scopes.join("+")}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#9CA3AF] truncate mt-0.5">
                      {k.prefix}… · {k.dbName} · {k.usageCount} reqs
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRevokeGatewayKey(k.id)}
                    className="p-1.5 rounded text-zinc-400 hover:text-red-400 hover:bg-red-500/10 cursor-pointer shrink-0"
                    title="Revoke API key"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Two-Pane Workspace Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start min-w-0">
          {/* Left Pane: Live Auto-Discovered Endpoint Catalog (collapsible on < lg) */}
          <div className="lg:col-span-4 border border-white/[0.08] bg-[#0A0A0A] rounded-md overflow-hidden space-y-0 min-w-0">
            <button
              type="button"
              onClick={() => setMobileCatalogOpen((prev) => !prev)}
              className="w-full min-h-[44px] lg:min-h-0 border-b border-white/[0.08] bg-[#111111] px-4 py-2.5 flex items-center justify-between text-xs font-mono lg:cursor-default cursor-pointer"
              aria-expanded={mobileCatalogOpen}
            >
              <span className="font-bold text-white uppercase text-[11px]">Endpoints Catalog</span>
              <span className="inline-flex items-center gap-1.5 text-[10px] text-[#64748B]">
                <span>{endpointsCatalog.length} Routes</span>
                <ChevronDown
                  className={`size-3.5 lg:hidden transition-transform ${
                    mobileCatalogOpen ? "rotate-180" : ""
                  }`}
                />
              </span>
            </button>

            <div
              className={`divide-y divide-white/[0.06] max-h-[300px] lg:max-h-[640px] overflow-y-auto ${
                mobileCatalogOpen ? "block" : "hidden lg:block"
              }`}
            >
              {endpointsCatalog.map((ep, idx) => {
                const isSelected =
                  selectedEndpoint.path === ep.path &&
                  selectedEndpoint.exampleQuery === ep.exampleQuery;
                return (
                  <button
                    key={`${ep.path}-${ep.exampleQuery}-${idx}`}
                    type="button"
                    onClick={() => {
                      setSelectedEndpoint(ep);
                      setRequestMethod(ep.method);
                      setCustomParams(ep.exampleQuery);
                      setApiResponse(null);
                      setStatusCode(null);
                    }}
                    className={`w-full text-left p-3.5 transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-white/[0.06] border-l-2 border-emerald-400"
                        : "hover:bg-white/[0.02]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[10px] font-mono font-bold px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                        {ep.method}
                      </span>
                      <span className="text-[10px] text-[#64748B] font-mono">{ep.category}</span>
                    </div>
                    <code className="text-xs font-mono text-white block truncate">
                      {ep.path}{ep.exampleQuery ? `?${ep.exampleQuery}` : ""}
                    </code>
                    <p className="text-[11px] text-[#9CA3AF] mt-1 line-clamp-1">{ep.description}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Pane: Live Request & Multi-Language Code Builder */}
          <div className="lg:col-span-8 border border-white/[0.08] bg-[#0A0A0A] rounded-md overflow-hidden space-y-0">
            {/* Request Builder Header */}
            <div className="border-b border-white/[0.08] bg-[#111111] px-3.5 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs font-mono min-w-0">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <select
                    value={requestMethod}
                    onChange={(e) => setRequestMethod(e.target.value as "GET" | "POST" | "PATCH" | "DELETE")}
                    className="min-h-[44px] sm:min-h-[30px] rounded border border-emerald-500/30 bg-emerald-500/10 px-2.5 sm:px-2 py-1 sm:py-0.5 text-[11px] font-bold text-emerald-300 shrink-0"
                    aria-label="HTTP Method"
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                    <option value="PATCH">PATCH</option>
                    <option value="DELETE">DELETE</option>
                  </select>
                  <span className="font-bold text-white text-xs sm:text-sm break-all">
                    {selectedEndpoint.path}
                  </span>
                </div>
                <div className="text-[11px] text-[#9CA3AF] break-words">
                  {selectedEndpoint.description}
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleRunRequest()}
                disabled={loading}
                className="min-h-[44px] sm:min-h-[36px] w-full sm:w-auto px-4 py-2 rounded bg-white text-black font-semibold text-xs hover:bg-neutral-200 transition-colors flex items-center justify-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-50 shrink-0"
              >
                {loading ? <RefreshCw className="size-3 animate-spin" /> : <Play className="size-3 fill-current" />}
                <span>{loading ? "Executing..." : "Execute Query"}</span>
              </button>
            </div>

            {/* URL Parameter & Body Editor */}
            <div className="p-3.5 sm:p-5 border-b border-white/[0.08] bg-[#050505] space-y-3 font-mono text-xs min-w-0">
              <div className="space-y-1.5 min-w-0">
                <label className="text-[10px] text-[#64748B] uppercase block">Gateway Query Parameters:</label>
                <div className="flex flex-col sm:flex-row sm:items-center rounded border border-white/10 bg-[#111111] px-3 py-2 gap-1.5 sm:gap-0 min-w-0">
                  <span className="text-emerald-400 shrink-0 select-none text-[11px] break-all sm:truncate max-w-full">
                    {apiBaseUrl}{selectedEndpoint.path}?
                  </span>
                  <input
                    type="text"
                    value={customParams}
                    onChange={(e) => setCustomParams(e.target.value)}
                    placeholder="table=users&limit=25"
                    className="min-h-[36px] sm:min-h-0 bg-transparent text-white focus:outline-none flex-1 sm:ml-1 text-xs min-w-0 w-full"
                  />
                </div>
              </div>

              {(requestMethod === "POST" || requestMethod === "PATCH") && (
                <div className="space-y-1.5 min-w-0">
                  <label className="text-[10px] text-[#64748B] uppercase block">
                    JSON Request Body ({requestMethod === "PATCH" ? "pass &pkCol=id&pkVal=1 in query" : "columns to insert"}):
                  </label>
                  <textarea
                    rows={4}
                    value={requestBody}
                    onChange={(e) => setRequestBody(e.target.value)}
                    className="w-full min-w-0 rounded border border-white/10 bg-[#111111] p-3 text-xs text-emerald-300 focus:outline-none focus:border-emerald-500/50"
                  />
                </div>
              )}
            </div>

            {/* Code Snippet Multi-Language Tabs */}
            <div className="border-b border-white/[0.08] bg-[#0A0A0A] p-3.5 sm:p-5 space-y-3 font-mono text-xs min-w-0">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-w-0">
                <div className="flex flex-nowrap items-center gap-1 bg-[#111111] p-1 rounded border border-white/[0.08] overflow-x-auto no-scrollbar max-w-full">
                  <button
                    type="button"
                    onClick={() => setActiveCodeTab("curl")}
                    className={`min-h-[40px] sm:min-h-[28px] shrink-0 whitespace-nowrap px-3 py-1 rounded text-xs transition-colors cursor-pointer ${
                      activeCodeTab === "curl" ? "bg-white text-black font-semibold" : "text-[#9CA3AF] hover:text-white"
                    }`}
                  >
                    cURL
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveCodeTab("typescript")}
                    className={`min-h-[40px] sm:min-h-[28px] shrink-0 whitespace-nowrap px-3 py-1 rounded text-xs transition-colors cursor-pointer ${
                      activeCodeTab === "typescript" ? "bg-white text-black font-semibold" : "text-[#9CA3AF] hover:text-white"
                    }`}
                  >
                    <span>TypeScript (fetch)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveCodeTab("python")}
                    className={`min-h-[40px] sm:min-h-[28px] shrink-0 whitespace-nowrap px-3 py-1 rounded text-xs transition-colors cursor-pointer ${
                      activeCodeTab === "python" ? "bg-white text-black font-semibold" : "text-[#9CA3AF] hover:text-white"
                    }`}
                  >
                    Python
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopy(getCodeSnippet(), "code-snippet")}
                  className="min-h-[44px] sm:min-h-[30px] self-end sm:self-auto px-2.5 rounded border border-white/[0.08] sm:border-transparent text-[#9CA3AF] hover:text-white flex items-center gap-1.5 text-xs sm:text-[11px] cursor-pointer shrink-0"
                >
                  {copiedKey === "code-snippet" ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
                  <span>Copy Code</span>
                </button>
              </div>

              <div className="spx-terminal-dark p-3 sm:p-3.5 rounded bg-[#050505] border border-white/[0.08] text-[11px] text-emerald-400 overflow-x-auto max-w-full">
                <pre className="whitespace-pre leading-relaxed">{getCodeSnippet()}</pre>
              </div>
            </div>

            {/* Response Viewer */}
            <div className="p-3.5 sm:p-5 bg-[#050505] space-y-3 font-mono text-xs min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] text-[#64748B] uppercase">Live HTTP Response Payload</span>
                <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                  {statusCode !== null && (
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        statusCode >= 200 && statusCode < 300
                          ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                          : "bg-red-500/15 text-red-400 border border-red-500/30"
                      }`}
                    >
                      HTTP {statusCode}
                    </span>
                  )}
                  <span className="text-[10px] text-[#64748B] tabular-nums">LATENCY: {latencyMs}</span>
                </div>
              </div>

              <div className="spx-terminal-dark p-3 sm:p-4 rounded bg-[#0A0A0A] border border-white/[0.08] min-h-[160px] max-h-[300px] overflow-auto max-w-full">
                {loading ? (
                  <div className="h-28 flex flex-col items-center justify-center text-xs text-[#64748B] gap-2 text-center">
                    <RefreshCw className="size-4 text-emerald-400 animate-spin" />
                    <span>Querying PostgreSQL schema via PostgREST...</span>
                  </div>
                ) : apiResponse ? (
                  <pre className="text-xs text-white whitespace-pre-wrap break-all sm:break-words">{apiResponse}</pre>
                ) : (
                  <div className="h-28 flex flex-col items-center justify-center text-xs text-[#64748B] gap-1 text-center">
                    <Terminal className="size-4 text-[#64748B]" />
                    <span>Click &quot;Execute Query&quot; above to inspect the live JSON response.</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        </ServiceDemoGate>
      </main>

      {/* Footer */}
      <SparrowxFooter service="api" />
    </div>
  );
}
