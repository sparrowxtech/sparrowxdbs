import { emitEngineActivity, emitEngineToast } from "@/services/platform/components/BackgroundEngineToaster";
import { SparrowxCoinIcon } from "@/services/billing/components/SparrowxCoinVisuals";
import { AdminCoinsManager } from "@/services/billing/components/AdminCoinsManager";
import { AdminFreeHostingManager } from "@/services/game/components/AdminFreeHostingManager";
import { AdminPromoManager } from "@/services/billing/components/AdminPromoManager";
import { AdminPteroSecurityAuditor } from "@/services/game/components/AdminPteroSecurityAuditor";
import { ClientBillingHub } from "@/services/billing/components/ClientBillingHub";
import { AdminBillingConsole } from "@/services/billing/components/AdminBillingConsole";
import { AdminQuickClientInspector } from "@/services/support/components/AdminQuickClientInspector";
import {
  ServiceBillingDrawer,
  type BillingDrawerMode,
} from "@/services/billing/components/ServiceBillingDrawer";
import { deriveFiveDigitUid, formatUserUid, normalizeFiveDigitUid } from "@/services/auth/lib/user-uid";
import { SupportChannelButtons } from "@/services/support/components/SupportChannelButtons";
import { useState, useEffect } from "react";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  Brain,
  Check,
  CheckCircle2,
  ChevronRight,
  Coins,
  CreditCard,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  FileSearch,
  Globe2,
  KeyRound,
  Layers,
  LifeBuoy,
  LockKeyhole,
  Mail,
  Menu,
  Plus,
  Radio,
  RefreshCw,
  Rocket,
  Search,
  Server,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Sliders,
  Terminal,
  Trash2,
  User,
  Users,
  Wrench,
  X,
  Zap,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { CyberEmblem, CyberPill, type CyberEmblemVariant } from "@/components/ui/CyberBadge";
import { CountryFlag } from "@/components/ui/CountryFlag";
import { ClientIntegrationModal } from "@/services/gateway/components/ClientIntegrationModal";
import { XdpDdosLayerCard } from "@/services/security/components/XdpDdosLayerCard";
import { ServiceOnboardingWizard } from "@/services/platform/components/ServiceOnboardingWizard";
import {
  AdminRevenueAndOutreachEngine,
  ClientOnboardingWizard,
  LandingLiveSecurityScanner,
  LandingPricingSection,
  ViralTrustBadgeAndOutreachSection,
} from "@/services/billing/components/GrowthAndMonetizationHub";
import { PaymentGatewayModal } from "@/services/billing/components/PaymentGatewayModal";
import { OAuthSignInButtons } from "@/services/auth/components/GoogleSignInButton";
import { SparrowxLoginLayout } from "@/services/auth/components/SparrowxLoginLayout";
import { LOGIN_SERVICE_PROFILES } from "@/services/auth/lib/login-service-profiles";
import { SystemReadinessMatrix } from "@/components/ui/NotConfiguredNotice";
import type {
  UnifiedClientOverview,
  UnifiedServiceItem,
} from "@/services/platform/server/unified-client-services.server";
import {
  DEVELOPER_CONNECTION_EVENT,
  ensureDeveloperConnection,
  fetchMasterSsoUser,
  getCachedDeveloperConnection,
  getNetsecSsoUrl,
  syncMasterSsoSession,
  type DeveloperDbConnectionInfo,
} from "@/services/gateway/lib/developer-connection";
import {
  calculateServiceCost,
  downloadPrintableInvoiceHtml,
  downloadTransactionReceipt,
  fetchBillingTransactions,
  getStoredBillingTransactions,
  getStoredCreditBalance,
  recordBillingTransaction,
  refundBillingTransaction,
  saveStoredCreditBalance,
  CREDIT_PACKAGES,
  type BillingTransaction,
} from "@/services/billing/lib/billing-credits";
import {
  SPARROWX_PLANS,
  getPlanById,
  getClientActiveSubscription,
  subscribeToPlan,
  type SparrowxPlan,
  type ClientSubscriptionRecord,
} from "@/services/billing/lib/sparrowx-plans";
import { generateComplianceReportDocument } from "@/services/gateway/lib/client-sdk-generator";
import {
  type AppUser,
  type Asset,
  type AuditLogEntry,
  authenticateAppUserFromBackend,
  type ClientTenant,
  type Incident,
  maskSecretKey,
  persistAuditLogToBackend,
  persistClientTenantToBackend,
  type PlanTier,
  type ProtectedService,
  type ReportItem,
  type ServiceModuleId,
  type ThreatIndicator,
  type Vulnerability,
} from "@/services/database/lib/supabase";
import {
  type AiBrainChatTurn,
  collectUnifiedPlatformContext,
  getAiBrainConfig,
  getLearnedThreatPatterns,
  getStoredBrainChat,
  harvestTelemetryIntoAiMemory,
  querySparrowxGeminiBrain,
  saveAiBrainConfig,
  saveStoredBrainChat,
  type SparrowxBrainModel,
} from "@/services/ai/lib/sparrowx-ai-brain";
import { SERVICE_MODULES } from "@/services/platform/lib/service-modules";

export { SERVICE_MODULES };

export interface SparrowxCatalogService {
  id: string;
  name: string;
  tagline: string;
  domain: string;
  prodUrl: string;
  url: string;
  external?: boolean;
  badge: string;
}

export const SPARROWX_ROUTING_SERVICES: SparrowxCatalogService[] = [
  {
    id: "infra",
    name: "SparrowX Cloud Infra (VPS & VDS)",
    tagline: "Affordable Indian cloud KVM VPS, Dedicated VDS, and Bare Metal servers.",
    domain: "infra.sparrowx.net",
    prodUrl: "https://infra.sparrowx.net/infra/dashboard",
    url: "/infra/dashboard",
    badge: "Compute",
  },
  {
    id: "deploy",
    name: "SparrowX Deploy (Cloud PaaS)",
    tagline: "Git-to-Edge Next.js, Vite, React, Node.js, Python & Docker deployments with live build logs.",
    domain: "deploy.sparrowx.net",
    prodUrl: "https://deploy.sparrowx.net",
    url: "/deploy",
    badge: "PaaS",
  },
  {
    id: "game-hosting",
    name: "SparrowX Game Hosting",
    tagline: "NVMe Gen4 FiveM, SA-MP, Minecraft & Discord Bot servers with 1-click Game Control Panel SSO.",
    domain: "game.sparrowx.net",
    prodUrl: "https://game.sparrowx.net",
    url: "https://game.sparrowx.net",
    badge: "Game Cloud",
  },
  {
    id: "cloud-db",
    name: "SparrowX Cloud DB",
    tagline: "Managed PostgreSQL 16, pgvector AI embeddings, instant REST API & PgBouncer pooler.",
    domain: "db.sparrowx.net",
    prodUrl: "https://db.sparrowx.net",
    url: "/db",
    badge: "PostgreSQL",
  },
  {
    id: "api-gateway",
    name: "SparrowX API Gateway",
    tagline: "Instant PostgREST API gateway over your PostgreSQL schemas with scoped API keys & SDKs.",
    domain: "api.sparrowx.net",
    prodUrl: "https://api.sparrowx.net",
    url: "/gateway",
    badge: "REST API",
  },
  {
    id: "agents",
    name: "SparrowX Autonomous Agents",
    tagline: "Deploy event-driven AI agents with pgvector memory, authorized tools & live execution traces.",
    domain: "agents.sparrowx.net",
    prodUrl: "https://agents.sparrowx.net",
    url: "/agents",
    badge: "Agentics",
  },
  {
    id: "drop",
    name: "SparrowX Drop (Encrypted Vault)",
    tagline: "Private expiring file transfers and a 10 GB saved vault.",
    domain: "file.sparrowx.net",
    prodUrl: "https://file.sparrowx.net",
    url: "/drop",
    badge: "Storage",
  },
];

function isProductionSparrowxHost(): boolean {
  return (
    typeof window !== "undefined" &&
    window.location.hostname.toLowerCase().includes("sparrowx.net")
  );
}

function resolveCatalogUrl(svc: SparrowxCatalogService): string {
  return isProductionSparrowxHost() ? svc.prodUrl : svc.url;
}

function resolveServiceDashboardUrl(srv: ClientTenant, isAdmin = false): string {
  const prod = isProductionSparrowxHost();
  const hay = `${srv.name} ${srv.primaryDomain} ${srv.enabledModules.join(" ")}`.toLowerCase();
  if (isAdmin && (hay.includes("netsec") || hay.includes("ddos") || hay.includes("xdp"))) {
    return getNetsecSsoUrl({ autoSso: true });
  }
  if (
    hay.includes("game") ||
    hay.includes("fivem") ||
    hay.includes("minecraft") ||
    hay.includes("samp") ||
    hay.includes("discord")
  ) {
    return prod ? "https://sparrowx.net/game/dashboard" : "/game/dashboard";
  }
  if (hay.includes("deploy") || hay.includes("paas") || hay.includes("vercel")) {
    return prod ? "https://deploy.sparrowx.net" : "/deploy";
  }
  if (hay.includes("agent")) {
    return prod ? "https://agents.sparrowx.net" : "/agents";
  }
  if (hay.includes("gateway") || hay.includes("api.")) {
    return prod ? "https://api.sparrowx.net" : "/gateway";
  }
  if (hay.includes("db") || hay.includes("postgres") || hay.includes("database")) {
    return prod ? "https://db.sparrowx.net" : "/db";
  }
  if (hay.includes("drop") || hay.includes("file") || hay.includes("vault")) {
    return prod ? "https://file.sparrowx.net" : "/drop";
  }
  if (hay.includes("infra") || hay.includes("vps") || hay.includes("vds") || hay.includes("metal")) {
    return prod ? "https://infra.sparrowx.net/infra/dashboard" : "/infra/dashboard";
  }
  return prod ? "https://infra.sparrowx.net/infra/dashboard" : "/infra/dashboard";
}

function resolveServicePlatformLabel(srv: ClientTenant): string {
  const hay = `${srv.name} ${srv.primaryDomain} ${srv.enabledModules.join(" ")}`.toLowerCase();
  if (hay.includes("netsec") || hay.includes("ddos") || hay.includes("xdp")) return "SparrowX Edge Shield";
  if (hay.includes("game") || hay.includes("fivem") || hay.includes("minecraft") || hay.includes("samp") || hay.includes("discord")) return "SparrowX Game Hosting";
  if (hay.includes("deploy") || hay.includes("paas") || hay.includes("vercel")) return "SparrowX Deploy";
  if (hay.includes("agent")) return "SparrowX Agents";
  if (hay.includes("dpdp") || hay.includes("compliance")) return "SparrowX DPDP";
  if (hay.includes("ai_shield") || hay.includes("ai.") || hay.includes("llm") || hay.includes("guardrail")) return "SparrowX AI Gateway";
  if (hay.includes("gateway") || hay.includes("api.")) return "SparrowX API Gateway";
  if (hay.includes("db") || hay.includes("postgres") || hay.includes("database")) return "SparrowX Cloud DB";
  if (hay.includes("drop") || hay.includes("file") || hay.includes("vault")) return "SparrowX Drop";
  if (hay.includes("infra") || hay.includes("vps") || hay.includes("vds") || hay.includes("metal")) return "SparrowX Cloud Infra";
  return "SparrowX Cloud";
}

export function ClientPortalView({
  activeNav,
  onNavigate,
  tenants,
  selectedTenantId,
  onSelectTenant,
  onCreateTenant,
  onRenameOrUpdateTenant,
  onDeleteTenant,
  onToggleTenantModule,
  onVerifyTenantSdk,
  onOpenServiceSdk,
  currentUser,
  onUpdateUserProfile,
  onSignOut,
  protectedServices,
  assets,
  vulnerabilities,
  reports,
  incidents,
  onGenerateReport,
  showToast,
}: {
  activeNav: string;
  onNavigate: (nav: string) => void;
  tenants: ClientTenant[];
  selectedTenantId: string | null;
  onSelectTenant: (id: string) => void;
  onCreateTenant: (input: {
    name: string;
    contactEmail: string;
    primaryDomain: string;
    planTier: PlanTier;
    enabledModules: ServiceModuleId[];
  }) => Promise<void>;
  onRenameOrUpdateTenant: (
    tenantId: string,
    updates: Partial<Pick<ClientTenant, "name" | "primaryDomain" | "planTier">>,
  ) => Promise<void>;
  onDeleteTenant: (tenantId: string) => Promise<void>;
  onToggleTenantModule: (tenantId: string, moduleId: ServiceModuleId) => Promise<void>;
  onVerifyTenantSdk: (tenant: ClientTenant) => Promise<void>;
  onOpenServiceSdk: (serviceId: string) => void;
  currentUser: { fullName: string; email: string; role?: string } | null;
  onUpdateUserProfile: (updates: {
    fullName: string;
    email: string;
    newPassword?: string;
  }) => Promise<void>;
  onSignOut: () => void;
  protectedServices: ProtectedService[];
  assets: Asset[];
  vulnerabilities: Vulnerability[];
  reports: ReportItem[];
  incidents: Incident[];
  onGenerateReport: (framework: ReportItem["framework"]) => Promise<void>;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  showToast: (msg: string) => void;
}) {
  const isAdmin = currentUser?.role === "admin";
  // Add Service Modal / Form state in Client Area
  const [showAddServiceForm, setShowAddServiceForm] = useState(false);
  const [selectedCatalogServiceId, setSelectedCatalogServiceId] = useState<string>(
    SPARROWX_ROUTING_SERVICES[0]?.id ?? "cloud-db",
  );
  const [onboardingWizardTenant, setOnboardingWizardTenant] = useState<ClientTenant | null>(null);

  const launchServiceDestination = (url: string, label?: string) => {
    if (typeof window === "undefined") return;
    if (label) showToast(`Routing to ${label}...`);
    window.location.href = url;
  };
  const [serviceName, setServiceName] = useState("");
  const [primaryDomain, setPrimaryDomain] = useState("");
  const [planTier, setPlanTier] = useState<PlanTier>("Growth");
  const [selectedModules, setSelectedModules] = useState<ServiceModuleId[]>(["web_security"]);

  // Clicked Service 2-Option Modal ("Go to Dashboard" vs "Manage Service: Rename or Delete")
  const [clickedServiceId, setClickedServiceId] = useState<string | null>(null);
  const [manageSubView, setManageSubView] = useState<"choose" | "manage">("choose");
  const [renameValue, setRenameValue] = useState("");
  const [domainValue, setDomainValue] = useState("");
  const [planValue, setPlanValue] = useState<PlanTier>("Growth");

  // Profile Management state
  const [profileName, setProfileName] = useState(currentUser?.fullName ?? "");
  const [profileEmail, setProfileEmail] = useState(currentUser?.email ?? "");
  const [profileNewPassword, setProfileNewPassword] = useState("");
  const [autoRenewBilling, setAutoRenewBilling] = useState(true);
  const activeTenant = tenants.find((t) => t.id === selectedTenantId) ?? tenants[0] ?? null;
  const [integrationTenant, setIntegrationTenant] = useState<ClientTenant | null>(null);
  const [devDbConnection, setDevDbConnection] = useState<DeveloperDbConnectionInfo | null>(() =>
    currentUser?.email
      ? getCachedDeveloperConnection(activeTenant?.id ?? null, currentUser.email)
      : null,
  );
  const [syncingDevDb, setSyncingDevDb] = useState(false);
  const [copiedDevUri, setCopiedDevUri] = useState(false);

  useEffect(() => {
    if (!currentUser?.email) {
      setDevDbConnection(null);
      return;
    }
    let active = true;
    setSyncingDevDb(true);
    void ensureDeveloperConnection({
      id: activeTenant?.id || `USR-${currentUser.email.slice(0, 6)}`,
      email: currentUser.email,
      ...(currentUser.fullName ? { fullName: currentUser.fullName } : {}),
      tenantId: activeTenant?.id ?? null,
      ...(activeTenant?.name ? { projectName: activeTenant.name } : {}),
    }).then((info) => {
      if (!active) return;
      if (info) setDevDbConnection(info);
      setSyncingDevDb(false);
    });

    const handleConnectionEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<DeveloperDbConnectionInfo | null>).detail;
      if (detail) setDevDbConnection(detail);
    };
    window.addEventListener(DEVELOPER_CONNECTION_EVENT, handleConnectionEvent);
    return () => {
      active = false;
      window.removeEventListener(DEVELOPER_CONNECTION_EVENT, handleConnectionEvent);
    };
  }, [currentUser?.email, currentUser?.fullName, activeTenant?.id, activeTenant?.name]);

  const handleCopyDevUri = async () => {
    const uri =
      devDbConnection?.connectionString ||
      (devDbConnection
        ? `postgresql://${devDbConnection.dbUser}@${devDbConnection.dbHost}:${devDbConnection.dbPort}/${devDbConnection.dbName}`
        : "");
    if (!uri || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedDevUri(true);
      showToast("PostgreSQL Developer Connection URI copied");
      setTimeout(() => setCopiedDevUri(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };
  // Authoritative SparrowX Coins balance always defaults to 0 and hydrates strictly
  // from `/api/client/overview` (PostgreSQL `public.clients.coins`), never stale localStorage.
  const [creditBalance, setCreditBalance] = useState<number>(0);
  const [billingTransactions, setBillingTransactions] = useState<BillingTransaction[]>(() =>
    getStoredBillingTransactions(activeTenant?.id),
  );
  const [unifiedOverview, setUnifiedOverview] = useState<UnifiedClientOverview | null>(null);
  const [loadingUnifiedOverview, setLoadingUnifiedOverview] = useState(false);
  const [overviewDegraded, setOverviewDegraded] = useState<string | null>(null);
  const [billingDrawer, setBillingDrawer] = useState<BillingDrawerMode>({ open: false });
  const [serviceCategoryFilter, setServiceCategoryFilter] = useState<
    "all" | "infra" | "game" | "db" | "deploy" | "shield" | "gateway" | "drop"
  >("all");
  const [serviceTierFilter, setServiceTierFilter] = useState<"all" | "paid" | "free">("all");
  const [serviceActionBusyId, setServiceActionBusyId] = useState<string | null>(null);
  const [serviceSearchQuery, setServiceSearchQuery] = useState("");
  const [copiedEndpointKey, setCopiedEndpointKey] = useState<string | null>(null);

  const handleQuickRenewFreeServer = async (item: UnifiedServiceItem) => {
    if (!item.freeServerId) return;
    setServiceActionBusyId(item.id);
    try {
      const res = await fetch(
        `/api/free-hosting/renew/${encodeURIComponent(item.freeServerId)}`,
        { method: "POST", credentials: "include" },
      );
      const json = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Unable to renew free server right now.");
      }
      showToast(json.message || `Renewed ${item.name} successfully.`);
      await loadUnifiedOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Free server renewal failed.");
    } finally {
      setServiceActionBusyId(null);
    }
  };

  const handleQuickToggleAutoRenew = async (item: UnifiedServiceItem) => {
    if (!item.paymenterServiceId) return;
    if (item.paymenterServiceId.startsWith("paym_svc_")) {
      launchServiceDestination(item.dashboardUrl, item.name);
      return;
    }
    const nextAutoRenew = !item.autoRenew;
    setServiceActionBusyId(item.id);
    setUnifiedOverview((prev) =>
      prev
        ? {
            ...prev,
            services: prev.services.map((s) =>
              s.id === item.id ? { ...s, autoRenew: nextAutoRenew } : s,
            ),
          }
        : prev,
    );
    try {
      const res = await fetch("/api/billing/services", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "toggle_auto_renew",
          serviceId: item.paymenterServiceId,
          autoRenew: nextAutoRenew,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || "Could not update auto-renew.");
      showToast(`Auto-renew ${nextAutoRenew ? "enabled" : "disabled"} for ${item.name}.`);
      void loadUnifiedOverview();
    } catch (err) {
      setUnifiedOverview((prev) =>
        prev
          ? {
              ...prev,
              services: prev.services.map((s) =>
                s.id === item.id ? { ...s, autoRenew: item.autoRenew } : s,
              ),
            }
          : prev,
      );
      showToast(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setServiceActionBusyId(null);
    }
  };

  const handleQuickRenewPaidService = async (item: UnifiedServiceItem) => {
    if (!item.paymenterServiceId) return;
    if (item.paymenterServiceId.startsWith("paym_svc_")) {
      launchServiceDestination(item.dashboardUrl, item.name);
      return;
    }
    setServiceActionBusyId(item.id);
    try {
      const res = await fetch("/api/billing/services", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "renew_now",
          serviceId: item.paymenterServiceId,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; invoice?: { invoiceNumber?: string } };
      if (!res.ok || !json.ok) throw new Error(json.error || "Could not create renewal invoice.");
      showToast(`Renewal invoice ${json.invoice?.invoiceNumber ?? ""} ready.`);
      setBillingDrawer({ open: true, mode: "client", tab: "invoices" });
      void loadUnifiedOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Renewal failed.");
    } finally {
      setServiceActionBusyId(null);
    }
  };

  const loadUnifiedOverview = async () => {
    if (typeof window === "undefined" || !currentUser?.email) return;
    setLoadingUnifiedOverview(true);
    try {
      const res = await fetch("/api/client/overview", {
        method: "GET",
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        setOverviewDegraded(
          "Live billing & service sync is temporarily degraded. Showing cached workspace state.",
        );
        return;
      }
      const payload = (await res.json()) as UnifiedClientOverview;
      if (payload?.ok) {
        setUnifiedOverview(payload);
        setOverviewDegraded(
          payload.billing?.degraded
            ? payload.billing.degradedReason ||
            "Billing upstream is temporarily degraded. Your active services remain accessible."
            : null,
        );
        if (payload.wallet.connected) {
          setCreditBalance(Math.max(0, Number(payload.wallet.coins) || 0));
        }
      }
    } catch {
      setOverviewDegraded(
        "Unable to reach live billing status. Showing cached services — click Sync Services to retry.",
      );
    } finally {
      setLoadingUnifiedOverview(false);
    }
  };

  const handleCopyServiceEndpoint = async (key: string, value: string, label: string) => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(value);
      }
      setCopiedEndpointKey(key);
      showToast(`Copied ${label}`);
      window.setTimeout(() => setCopiedEndpointKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      showToast("Clipboard unavailable");
    }
  };

  const resolvedAccountUid = currentUser?.email
    ? normalizeFiveDigitUid(unifiedOverview?.user?.uid) ?? deriveFiveDigitUid(currentUser.email)
    : null;
  const [copiedAccountUid, setCopiedAccountUid] = useState(false);

  const handleCopyAccountUid = () => {
    if (!resolvedAccountUid || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(resolvedAccountUid);
    setCopiedAccountUid(true);
    showToast(`Copied Account UID #${resolvedAccountUid}`);
    setTimeout(() => setCopiedAccountUid(false), 1500);
  };

  // Synchronize live transactions & ALL connected SparrowX services (including authoritative wallet)
  useEffect(() => {
    setCreditBalance(0);
    setUnifiedOverview(null);
    void fetchBillingTransactions(activeTenant?.id, currentUser?.email).then((cloudTxs) => {
      setBillingTransactions(cloudTxs);
    });
    void loadUnifiedOverview();
    const handleWalletRefresh = () => {
      void loadUnifiedOverview();
    };
    window.addEventListener("sparrowx:wallet-updated", handleWalletRefresh);
    return () => {
      window.removeEventListener("sparrowx:wallet-updated", handleWalletRefresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTenant?.id, currentUser?.email]);

  const effectiveCreditBalance = unifiedOverview?.wallet.connected
    ? Math.max(0, Number(unifiedOverview.wallet.coins) || 0)
    : Math.max(0, Number(creditBalance) || 0);
  const unifiedServices: UnifiedServiceItem[] = unifiedOverview?.services ?? [];
  const unifiedSubscriptions = unifiedOverview?.subscriptions ?? [];
  const totalActiveServicesCount = unifiedServices.length + tenants.length;

  const formatRealDate = (iso: string | null | undefined) => {
    if (!iso) return "Active";
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return iso.slice(0, 10);
    return parsed.toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  };
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [neededCreditsForService, setNeededCreditsForService] = useState<number | undefined>(
    undefined,
  );

  // Local interactive rules for Web & AI modules
  const [wafSqliBlock, setWafSqliBlock] = useState(true);
  const [wafBotChallenge, setWafBotChallenge] = useState(true);
  const [wafStrictTls, setWafStrictTls] = useState(true);
  const [aiPromptShield, setAiPromptShield] = useState(true);
  const [aiMcpFirewall, setAiMcpFirewall] = useState(true);
  const [aiPiiRedaction, setAiPiiRedaction] = useState(true);

  const [activeSubscription, setActiveSubscription] = useState<ClientSubscriptionRecord>(() =>
    getClientActiveSubscription(activeTenant?.id),
  );
  const [showCostArchitectureBreakdown, setShowCostArchitectureBreakdown] = useState(false);

  useEffect(() => {
    setActiveSubscription(getClientActiveSubscription(activeTenant?.id));
  }, [activeTenant?.id]);

  const clickedService = tenants.find((t) => t.id === clickedServiceId) ?? null;

  const getPlanPrice = (tier: PlanTier) => {
    const t = String(tier);
    if (t === "Developer Starter" || t === "Starter") return 29;
    if (t === "Startup Shield" || t === "Growth") return 79;
    if (t === "Business Pro") return 199;
    if (t === "AI Agent & LLM Shield" || t === "AI Agent Shield") return 399;
    if (t === "Enterprise Sovereign SOC" || t === "Enterprise SOC" || t === "Enterprise") return 799;
    if (t === "Hyperscale Defense & Custom Mesh" || t === "Hyperscale Defense") return 1499;
    return 79;
  };

  const getDueDateLabel = (index = 0) => {
    const due = new Date();
    due.setDate(due.getDate() + 30 - (index % 7));
    return due.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  };

  const toggleWizardModule = (id: ServiceModuleId) => {
    setSelectedModules((prev) =>
      prev.includes(id)
        ? prev.length > 1
          ? prev.filter((item) => item !== id)
          : prev
        : [...prev, id],
    );
  };

  const handleAddServiceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serviceName.trim() || !primaryDomain.trim()) return;

    await onCreateTenant({
      name: serviceName.trim(),
      contactEmail: currentUser?.email ?? "client@company.com",
      primaryDomain: primaryDomain.trim(),
      planTier,
      enabledModules: selectedModules,
    });

    showToast(
      `Successfully provisioned ${serviceName.trim()} under your SparrowX account!`,
    );
    setServiceName("");
    setPrimaryDomain("");
    setShowAddServiceForm(false);
  };

  // ============================================================================
  // CLIENT AREA HUB: 1) My Services  2) Subscriptions & Due Dates  3) Profile
  // ============================================================================
  const isClientAreaView =
    activeNav === "My Services" ||
    activeNav === "Subscriptions & Due Dates" ||
    activeNav === "Invoices & Billing" ||
    activeNav === "Support Tickets" ||
    activeNav === "Billing & Credits" ||
    activeNav === "Profile Management" ||
    !activeTenant;

  if (isClientAreaView) {
    const currentAreaTab =
      activeNav === "Subscriptions & Due Dates" ||
        activeNav === "Invoices & Billing" ||
        activeNav === "Support Tickets" ||
        activeNav === "Billing & Credits" ||
        activeNav === "Plans & Subscriptions" ||
        activeNav === "Profile Management"
        ? activeNav === "Plans & Subscriptions"
          ? "Billing & Credits"
          : activeNav
        : "My Services";

    return (
      <div className="flex min-w-0 max-w-full flex-col gap-6">
        {/* Client Area Top Banner */}
        <section className="flex flex-col justify-between gap-4 border border-border bg-card p-4 sm:p-5 sm:flex-row sm:items-center">
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase text-primary">
              <img
                src="/logos/sparrowx-silver.png"
                alt="SparrowX Logo"
                width={16}
                height={16}
                className="size-4 object-contain inline-block shrink-0"
              />
              <span>SparrowX Client Area</span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-semibold text-foreground break-words">
                Welcome, {currentUser?.fullName || "Client Account"}
              </h1>
              {resolvedAccountUid && (
                <button
                  type="button"
                  onClick={handleCopyAccountUid}
                  title="Your unique 5-digit SparrowX Account UID — click to copy"
                  className="inline-flex items-center gap-1.5 rounded-md border border-primary/35 bg-primary/10 px-2.5 py-1 font-mono text-xs font-bold text-primary hover:bg-primary/20 transition-colors cursor-pointer"
                >
                  <span>{formatUserUid(resolvedAccountUid)}</span>
                  {copiedAccountUid ? (
                    <Check className="size-3 text-emerald-500" />
                  ) : (
                    <Copy className="size-3 opacity-80" />
                  )}
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Unified account hub &amp; service router. View active services, renewal due dates, and SparrowX Coins — click any service to launch its dedicated dashboard.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => onNavigate("Billing & Credits")}
              className="min-h-[44px] sm:min-h-0 flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 sm:py-1.5 text-xs font-semibold text-primary hover:bg-primary/20 transition-all shadow-sm cursor-pointer"
              type="button"
              title="View SparrowX Coins wallet & plans"
            >
              <SparrowxCoinIcon className="size-4 shrink-0" />
              <span>SparrowX Coins: {effectiveCreditBalance.toLocaleString("en-IN")}</span>
            </button>
            <Button
              onClick={() => void loadUnifiedOverview()}
              size="sm"
              variant="outline"
              className="min-h-[44px] sm:min-h-0"
              disabled={loadingUnifiedOverview}
              title="Refresh live services across all SparrowX platforms"
            >
              <RefreshCw className={`size-3.5 ${loadingUnifiedOverview ? "animate-spin" : ""}`} />
              <span>Sync Services</span>
            </Button>
            <Button
              onClick={() => {
                onNavigate("My Services");
                setShowAddServiceForm(true);
              }}
              size="sm"
              className="min-h-[44px] sm:min-h-0"
            >
              <Plus className="size-4" /> Add Service
            </Button>
            <Button onClick={onSignOut} size="sm" variant="outline" className="min-h-[44px] sm:min-h-0">
              <LockKeyhole className="size-3.5" /> Log Out
            </Button>
          </div>
        </section>

        {/* Client Area Sub-Navigation Tabs */}
        <div className="flex items-center gap-2 border-b border-border pb-3 overflow-x-auto max-w-full no-scrollbar sm:flex-wrap">
          {[
            { label: "My Services", icon: Boxes, count: totalActiveServicesCount },
            {
              label: "Subscriptions & Due Dates",
              icon: Activity,
              count: unifiedSubscriptions.length + tenants.length > 0 ? unifiedSubscriptions.length + tenants.length : undefined,
            },
            {
              label: "Billing & SparrowX Coins",
              icon: SparrowxCoinIcon,
              targetNav: "Billing & Credits",
            },
            { label: "Invoices & Billing", icon: CreditCard },
            { label: "Support Tickets", icon: Mail },
            { label: "Profile Management", icon: Users },
          ].map((tab) => {
            const Icon = tab.icon;
            const active =
              currentAreaTab === tab.label ||
              (currentAreaTab === "Billing & Credits" && tab.label === "Billing & SparrowX Coins");
            return (
              <button
                className={`min-h-[44px] sm:min-h-0 flex items-center gap-2 rounded-md border px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card text-muted-foreground hover:text-foreground"
                  }`}
                key={tab.label}
                onClick={() => onNavigate(tab.targetNav || tab.label)}
                type="button"
              >
                <Icon className="size-3.5 shrink-0" />
                <span>{tab.label}</span>
                {typeof tab.count === "number" && (
                  <span className="rounded-full bg-background/20 px-1.5 py-0.5 text-[10px]">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* TAB 1: MY SERVICES (Clean Service Routing Pipeline & Product Catalog) */}
        {currentAreaTab === "My Services" && (
          <>
            {showAddServiceForm && (() => {
              const chosen =
                SPARROWX_ROUTING_SERVICES.find((s) => s.id === selectedCatalogServiceId) ??
                SPARROWX_ROUTING_SERVICES[0]!;
              return (
                <section className="rounded-xl border border-primary/40 bg-card p-5 space-y-4 shadow-xl">
                  <div className="flex items-center justify-between border-b border-border pb-3">
                    <div>
                      <span className="text-[10px] font-mono font-semibold uppercase tracking-wider text-primary">
                        SparrowX Service Directory
                      </span>
                      <h2 className="text-base font-semibold text-foreground">
                        Choose a Service to Launch &amp; Provision
                      </h2>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Select any SparrowX product below and click Continue to go directly to its dedicated website &amp; dashboard.
                      </p>
                    </div>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-8"
                      onClick={() => setShowAddServiceForm(false)}
                    >
                      ✕
                    </Button>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {SPARROWX_ROUTING_SERVICES.map((svc) => {
                      const isSelected = svc.id === chosen.id;
                      return (
                        <button
                          key={svc.id}
                          type="button"
                          onClick={() => setSelectedCatalogServiceId(svc.id)}
                          className={`rounded-lg border p-3.5 text-left transition-all cursor-pointer ${isSelected
                              ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                              : "border-border bg-background/60 hover:border-primary/40"
                            }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-foreground">{svc.name}</span>
                            <span className="rounded bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] text-primary">
                              {svc.badge}
                            </span>
                          </div>
                          <p className="mt-1.5 text-[11px] text-muted-foreground leading-relaxed">
                            {svc.tagline}
                          </p>
                          <p className="mt-2 font-mono text-[10px] text-primary/90">{svc.domain}</p>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                    <span className="text-xs text-muted-foreground">
                      Selected: <strong className="text-foreground">{chosen.name}</strong> ({chosen.domain})
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setShowAddServiceForm(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => launchServiceDestination(resolveCatalogUrl(chosen), chosen.name)}
                      >
                        Continue to {chosen.name} <ArrowRight className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                </section>
              );
            })()}

            {/* Unified Quick-Command & Health Strip */}
            {(() => {
              const billingKpi = unifiedOverview?.billing;
              const normalizedQuery = serviceSearchQuery.trim().toLowerCase();
              const dueSoonServicesCount =
                billingKpi?.dueSoonCount ??
                unifiedServices.filter((s) => s.dueSoon).length;
              const nextRenewalIso =
                billingKpi?.nextRenewalAt ??
                unifiedServices
                  .map((s) => s.expiresAt)
                  .filter((d): d is string => Boolean(d))
                  .sort()[0] ??
                null;
              const nextRenewalDays = nextRenewalIso
                ? Math.ceil((Date.parse(nextRenewalIso) - Date.now()) / 86_400_000)
                : null;
              const nextRenewalLabel =
                nextRenewalIso && nextRenewalDays !== null && Number.isFinite(nextRenewalDays)
                  ? nextRenewalDays < 0
                    ? `Overdue ${Math.abs(nextRenewalDays)}d`
                    : nextRenewalDays === 0
                      ? "Today"
                      : nextRenewalDays <= 7
                        ? `In ${nextRenewalDays}d`
                        : formatRealDate(nextRenewalIso)
                  : "—";

              const matchesCategoryAndSearch = (
                kind: string,
                haystack: string,
              ) => {
                if (serviceCategoryFilter !== "all" && kind !== serviceCategoryFilter) return false;
                if (normalizedQuery && !haystack.toLowerCase().includes(normalizedQuery)) return false;
                return true;
              };

              const filteredUnified = unifiedServices.filter((item) => {
                const isFreeItem = item.tierKind === "free" || item.priceCoins === 0;
                if (serviceTierFilter === "free" && !isFreeItem) return false;
                if (serviceTierFilter === "paid" && isFreeItem) return false;
                return matchesCategoryAndSearch(
                  item.kind,
                  `${item.name} ${item.planName} ${item.platformLabel} ${item.endpoint} ${item.id} ${item.invoiceNumber ?? ""} ${item.paymenterServiceId ?? ""}`,
                );
              });
              const inferTenantKind = (srv: ClientTenant): string => {
                const hay = `${srv.name} ${srv.primaryDomain} ${srv.enabledModules.join(" ")}`.toLowerCase();
                if (hay.includes("game") || hay.includes("fivem") || hay.includes("minecraft") || hay.includes("samp")) return "game";
                if (hay.includes("db") || hay.includes("postgres")) return "db";
                if (hay.includes("deploy") || hay.includes("paas")) return "deploy";
                if (hay.includes("gateway") || hay.includes("api.")) return "gateway";
                if (hay.includes("drop") || hay.includes("file") || hay.includes("vault")) return "drop";
                if (hay.includes("infra") || hay.includes("vps") || hay.includes("vds")) return "infra";
                return "shield";
              };
              const filteredTenants =
                serviceTierFilter === "free"
                  ? []
                  : tenants.filter((srv) =>
                matchesCategoryAndSearch(
                  inferTenantKind(srv),
                  `${srv.name} ${srv.primaryDomain} ${srv.id} ${srv.planTier} ${resolveServicePlatformLabel(srv)}`,
                ),
              );

              const healthBadgeClass = (state?: UnifiedServiceItem["healthState"]) => {
                switch (state) {
                  case "suspended":
                  case "offline":
                    return "border-rose-500/35 bg-rose-500/10 text-rose-300";
                  case "degraded":
                    return "border-amber-500/40 bg-amber-500/15 text-amber-300";
                  case "warning":
                    return "border-amber-500/35 bg-amber-500/10 text-amber-200";
                  default:
                    return "border-emerald-500/35 bg-emerald-500/10 text-emerald-300";
                }
              };

              const healthDotClass = (state?: UnifiedServiceItem["healthState"]) => {
                switch (state) {
                  case "suspended":
                  case "offline":
                    return "bg-rose-400";
                  case "degraded":
                  case "warning":
                    return "bg-amber-400";
                  default:
                    return "bg-emerald-400";
                }
              };

              const healthLabel = (state?: UnifiedServiceItem["healthState"]) => {
                switch (state) {
                  case "suspended":
                    return "Suspended";
                  case "offline":
                    return "Offline";
                  case "degraded":
                    return "Action Needed";
                  case "warning":
                    return "Due Soon";
                  default:
                    return "Healthy";
                }
              };

              const categories: Array<{ id: typeof serviceCategoryFilter; label: string }> = [
                { id: "all", label: "All" },
                { id: "infra", label: "Infra" },
                { id: "game", label: "Game" },
                { id: "db", label: "DB" },
                { id: "deploy", label: "Deploy" },
                { id: "shield", label: "Edge Shield" },
                { id: "gateway", label: "API Gateway" },
                { id: "drop", label: "Drop" },
              ];

              return (
                <>
                  {overviewDegraded && (
                    <div
                      role="status"
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-100"
                    >
                      <span>{overviewDegraded}</span>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-[11px] border-amber-400/40 text-amber-100"
                        onClick={() => void loadUnifiedOverview()}
                      >
                        Retry Sync
                      </Button>
                    </div>
                  )}

                  {/* Quick-Command KPI Strip */}
                  <section
                    aria-label="Unified client account KPIs"
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => setServiceCategoryFilter("all")}
                      className="min-w-0 text-left rounded-xl border border-white/[0.09] bg-[#080808] p-3.5 hover:border-white/25 transition-colors cursor-pointer"
                    >
                      <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 block">
                        Active Services
                      </span>
                      <span className="mt-1 text-xl font-bold text-white tabular-nums block">
                        {totalActiveServicesCount}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setBillingDrawer({ open: true, mode: "client", tab: "invoices" })
                      }
                      className="min-w-0 text-left rounded-xl border border-white/[0.09] bg-[#080808] p-3.5 hover:border-amber-400/40 transition-colors cursor-pointer"
                    >
                      <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 block">
                        Unpaid Invoices
                      </span>
                      <span className="mt-1 text-xl font-bold text-amber-300 tabular-nums block">
                        {billingKpi?.unpaidInvoicesCount ?? 0}
                      </span>
                      <span className="text-[10px] font-mono text-zinc-400">
                        ₹{(billingKpi?.unpaidInvoicesTotalInr ?? 0).toLocaleString("en-IN")} due
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setBillingDrawer({ open: true, mode: "client", tab: "services" })
                      }
                      className="min-w-0 text-left rounded-xl border border-white/[0.09] bg-[#080808] p-3.5 hover:border-white/25 transition-colors cursor-pointer"
                    >
                      <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 block">
                        Next Renewal
                      </span>
                      <span
                        className={`mt-1 text-base font-bold tabular-nums block ${dueSoonServicesCount > 0 ? "text-amber-300" : "text-white"
                          }`}
                      >
                        {nextRenewalLabel}
                      </span>
                      {dueSoonServicesCount > 0 && (
                        <span className="text-[10px] font-mono text-amber-300">
                          {dueSoonServicesCount} due ≤7d
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setBillingDrawer({ open: true, mode: "client", tab: "tickets" })
                      }
                      className="min-w-0 text-left rounded-xl border border-white/[0.09] bg-[#080808] p-3.5 hover:border-sky-400/40 transition-colors cursor-pointer"
                    >
                      <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 block">
                        Open Tickets
                      </span>
                      <span className="mt-1 text-xl font-bold text-sky-300 tabular-nums block">
                        {billingKpi?.openTicketsCount ?? 0}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setBillingDrawer({ open: true, mode: "client", tab: "credits" })
                      }
                      className="min-w-0 text-left rounded-xl border border-white/[0.09] bg-[#080808] p-3.5 hover:border-emerald-400/40 transition-colors cursor-pointer sm:col-span-2 lg:col-span-4 xl:col-span-1"
                    >
                      <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 block">
                        Wallet Balance
                      </span>
                      <span className="mt-1 text-xl font-bold text-emerald-300 tabular-nums block truncate">
                        ₹{effectiveCreditBalance.toLocaleString("en-IN")}
                      </span>
                      <span className="text-[10px] font-mono text-zinc-400">
                        {effectiveCreditBalance.toLocaleString("en-IN")} Coins
                      </span>
                    </button>
                  </section>

                  {/* Category Filter & Quick Search */}
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 rounded-xl border border-border bg-card/70 p-3 min-w-0">
                    <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-0.5">
                      {(
                        [
                          { id: "all", label: "All Tiers" },
                          { id: "paid", label: "Paid" },
                          { id: "free", label: "Free" },
                        ] as const
                      ).map((tier) => (
                        <button
                          key={tier.id}
                          type="button"
                          aria-pressed={serviceTierFilter === tier.id}
                          onClick={() => setServiceTierFilter(tier.id)}
                          className={`min-h-[40px] sm:min-h-0 shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1.5 sm:py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                            serviceTierFilter === tier.id
                              ? "bg-primary text-primary-foreground"
                              : "border border-white/[0.12] bg-[#080808] text-zinc-300 hover:text-white"
                          }`}
                        >
                          {tier.label}
                        </button>
                      ))}
                      <span className="mx-1 h-4 w-px bg-border shrink-0" aria-hidden="true" />
                      {categories.map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          aria-pressed={serviceCategoryFilter === cat.id}
                          onClick={() => setServiceCategoryFilter(cat.id)}
                          className={`min-h-[40px] sm:min-h-0 shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1.5 sm:py-1 text-[11px] font-medium transition-colors cursor-pointer ${serviceCategoryFilter === cat.id
                              ? "bg-white text-black font-semibold"
                              : "border border-white/[0.1] bg-[#080808] text-zinc-300 hover:text-white"
                            }`}
                        >
                          {cat.label}
                        </button>
                      ))}
                    </div>
                    <div className="relative flex items-center gap-2 w-full md:w-auto">
                      <Search
                        className="size-3.5 text-zinc-400 absolute left-2.5 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        aria-label="Search services"
                        value={serviceSearchQuery}
                        onChange={(e) => setServiceSearchQuery(e.target.value)}
                        placeholder="Search service, endpoint, invoice…"
                        className="h-11 sm:h-8 w-full md:w-64 rounded-lg border border-white/[0.12] bg-[#000000] pl-8 pr-8 text-xs text-white placeholder:text-zinc-500 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
                      />
                      {serviceSearchQuery && (
                        <button
                          type="button"
                          aria-label="Clear service search"
                          onClick={() => setServiceSearchQuery("")}
                          className="absolute right-2 text-zinc-400 hover:text-white cursor-pointer"
                        >
                          <X className="size-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Live Cross-Service Connector Status Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card/70 px-4 py-2.5 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono uppercase tracking-wider text-muted-foreground">
                        Connected Backends:
                      </span>
                      {(
                        [
                          { key: "game", label: "Game Hosting" },
                          { key: "db", label: "Cloud DB" },
                          { key: "deploy", label: "Deploy PaaS" },
                          { key: "infra", label: "Cloud Infra" },
                        ] as const
                      ).map((c) => {
                        const status = unifiedOverview?.connectors[c.key];
                        const isConnected = status === "connected";
                        const count = unifiedServices.filter((s) => s.kind === c.key).length;
                        return (
                          <span
                            key={c.key}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] ${isConnected
                                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                                : "border-border bg-background/60 text-muted-foreground"
                              }`}
                          >
                            <span
                              className={`size-1.5 rounded-full ${isConnected ? "bg-emerald-400" : "bg-zinc-500"
                                }`}
                            />
                            <span>{c.label}</span>
                            {count > 0 && <strong className="text-foreground">({count})</strong>}
                          </span>
                        );
                      })}
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                        <span className="size-1.5 rounded-full bg-emerald-400" />
                        <span>Shield</span>
                        {tenants.length > 0 && <strong className="text-foreground">({tenants.length})</strong>}
                      </span>
                    </div>
                    {loadingUnifiedOverview && (
                      <span className="font-mono text-[10px] text-primary">Syncing live services…</span>
                    )}
                  </div>

                  {totalActiveServicesCount > 0 ? (
                    filteredUnified.length === 0 && filteredTenants.length === 0 ? (
                      <section className="rounded-xl border border-border bg-card px-6 py-8 text-center space-y-2">
                        <p className="text-sm font-semibold text-foreground">
                          No matching services found
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Try clearing your search or category filter.
                        </p>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setServiceCategoryFilter("all");
                            setServiceSearchQuery("");
                          }}
                        >
                          Clear Filters
                        </Button>
                      </section>
                    ) : (
                      <section className="grid gap-5 sm:gap-6 sm:grid-cols-2 lg:grid-cols-3">
                        {filteredUnified.map((item) => {
                          const isActiveStatus =
                            item.status.toLowerCase() === "active" ||
                            item.status.toLowerCase() === "online" ||
                            item.status.toLowerCase() === "running";
                          const computedDays =
                            typeof item.daysUntilRenewal === "number"
                              ? item.daysUntilRenewal
                              : item.expiresAt
                                ? Math.ceil((Date.parse(item.expiresAt) - Date.now()) / 86_400_000)
                                : null;
                          const isDueSoon =
                            Boolean(item.dueSoon) ||
                            (computedDays !== null && Number.isFinite(computedDays) && computedDays >= -3 && computedDays <= 7);
                          const hasUnpaid =
                            item.invoiceStatus === "unpaid" || item.invoiceStatus === "overdue";
                          const copyId = `copy-${item.id}`;
                          return (
                            <article
                              className="group flex flex-col justify-between rounded-xl border border-border bg-card p-6 transition-all hover:border-primary hover:shadow-md"
                              key={item.id}
                            >
                              <div>
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="font-mono text-[10px] uppercase tracking-wider text-primary truncate">
                                      {item.platformLabel}
                                    </span>
                                    <span
                                      className={`rounded px-1.5 py-0.2 font-mono text-[9px] font-semibold uppercase shrink-0 ${
                                        item.tierKind === "free" || item.priceCoins === 0
                                          ? "bg-sky-500/15 text-sky-300 border border-sky-500/30"
                                          : "bg-purple-500/15 text-purple-300 border border-purple-500/30"
                                      }`}
                                    >
                                      {item.tierKind === "free" || item.priceCoins === 0 ? "Free" : "Paid"}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span
                                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${healthBadgeClass(
                                        item.healthState,
                                      )}`}
                                    >
                                      <span
                                        className={`size-1.5 rounded-full ${healthDotClass(
                                          item.healthState,
                                        )}`}
                                      />
                                      {healthLabel(item.healthState)}
                                    </span>
                                    <span
                                      className={`rounded-sm border px-2 py-0.5 text-[10px] font-semibold ${isActiveStatus
                                          ? "border-success/30 bg-success/10 text-success"
                                          : "border-destructive/30 bg-destructive/10 text-destructive"
                                        }`}
                                    >
                                      {item.status}
                                    </span>
                                  </div>
                                </div>

                                <h3 className="mt-2.5 text-base font-semibold group-hover:text-primary">
                                  {item.name}
                                </h3>
                                <p className="mt-0.5 font-mono text-xs text-muted-foreground truncate">
                                  {item.endpoint}
                                </p>

                                {item.specs.length > 0 && (
                                  <div className="mt-3 flex flex-wrap gap-1.5">
                                    {item.specs.map((spec) => (
                                      <span
                                        className="rounded-sm border border-primary/30 bg-primary/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-primary"
                                        key={spec}
                                      >
                                        {spec}
                                      </span>
                                    ))}
                                  </div>
                                )}

                                {(isDueSoon || item.invoiceStatus) && (
                                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                                    {isDueSoon && computedDays !== null && (
                                      <span
                                        className={`rounded border px-1.5 py-0.5 font-semibold ${computedDays < 0
                                            ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                                            : "border-amber-500/40 bg-amber-500/15 text-amber-300"
                                          }`}
                                      >
                                        {computedDays < 0
                                          ? `Overdue ${Math.abs(computedDays)}d`
                                          : computedDays === 0
                                            ? "Due today"
                                            : `Due in ${computedDays}d`}
                                      </span>
                                    )}
                                    {item.invoiceStatus && (
                                      <span
                                        className={`rounded border px-1.5 py-0.5 uppercase ${hasUnpaid
                                            ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                                            : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                                          }`}
                                      >
                                        {item.invoiceNumber ? `${item.invoiceNumber}: ` : "Invoice: "}
                                        {item.invoiceStatus}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>

                              <div className="mt-5 border-t border-border pt-3 text-xs">
                                <div className="flex items-center justify-between gap-2 text-muted-foreground">
                                  <span className="truncate">
                                    Plan: <strong className="text-foreground">{item.planName}</strong>
                                    {item.priceCoins !== null ? ` · ${item.priceCoins} Coins` : ""}
                                  </span>
                                  {item.expiresAt && (
                                    <span className="shrink-0">Due: {formatRealDate(item.expiresAt)}</span>
                                  )}
                                </div>
                                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                                  <Button
                                    className="h-7 px-3 text-xs"
                                    onClick={() => launchServiceDestination(item.dashboardUrl, item.name)}
                                    size="sm"
                                  >
                                    Open Dashboard <ArrowRight className="ml-1 size-3.5" />
                                  </Button>
                                  {item.secondaryActionLabel && item.secondaryActionUrl && (
                                    <Button asChild className="h-7 px-2.5 text-xs" size="sm" variant="outline">
                                      <a href={item.secondaryActionUrl} target="_blank" rel="noreferrer">
                                        {item.secondaryActionLabel} <ArrowUpRight className="ml-1 size-3" />
                                      </a>
                                    </Button>
                                  )}
                                  {item.canRenewFree && item.freeServerId && (
                                    <Button
                                      className="h-7 px-2.5 text-[11px]"
                                      size="sm"
                                      variant="outline"
                                      disabled={serviceActionBusyId === item.id}
                                      onClick={() => void handleQuickRenewFreeServer(item)}
                                    >
                                      {serviceActionBusyId === item.id ? "Renewing…" : "Renew Free (+5d)"}
                                    </Button>
                                  )}
                                  {item.paymenterServiceId && !item.paymenterServiceId.startsWith("paym_svc_") && (
                                    <>
                                      <Button
                                        className="h-7 px-2 text-[11px]"
                                        size="sm"
                                        variant="outline"
                                        disabled={serviceActionBusyId === item.id}
                                        onClick={() => void handleQuickToggleAutoRenew(item)}
                                      >
                                        {item.autoRenew ? "Auto-Renew: On" : "Auto-Renew: Off"}
                                      </Button>
                                      <Button
                                        className="h-7 px-2 text-[11px]"
                                        size="sm"
                                        variant="outline"
                                        disabled={serviceActionBusyId === item.id}
                                        onClick={() => void handleQuickRenewPaidService(item)}
                                      >
                                        Renew
                                      </Button>
                                    </>
                                  )}
                                  <Button
                                    className="h-7 px-2 text-[11px]"
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      setBillingDrawer({
                                        open: true,
                                        mode: "client",
                                        tab: hasUnpaid ? "invoices" : "services",
                                      })
                                    }
                                  >
                                    {hasUnpaid ? "Pay Invoice" : "Billing"}
                                  </Button>
                                  <Button
                                    className="h-7 px-2 text-[11px]"
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`Copy endpoint for ${item.name}`}
                                    onClick={() =>
                                      void handleCopyServiceEndpoint(
                                        copyId,
                                        item.endpoint || item.id,
                                        item.name,
                                      )
                                    }
                                  >
                                    {copiedEndpointKey === copyId ? (
                                      <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
                                    ) : (
                                      <Copy className="size-3.5" aria-hidden="true" />
                                    )}
                                  </Button>
                                  <Button
                                    className="h-7 px-2 text-[11px]"
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`Open support ticket for ${item.name}`}
                                    onClick={() =>
                                      setBillingDrawer({
                                        open: true,
                                        mode: "client",
                                        tab: "tickets",
                                        ticketContext: {
                                          serviceId: item.paymenterServiceId || item.id,
                                          invoiceId: item.invoiceNumber || item.invoiceId || undefined,
                                          serviceName: item.name,
                                          department: hasUnpaid ? "billing" : "technical",
                                          subject: `Support for ${item.name} (${item.paymenterServiceId || item.id})`,
                                          openNewTicket: true,
                                        },
                                      })
                                    }
                                  >
                                    <LifeBuoy className="size-3.5" aria-hidden="true" />
                                  </Button>
                                </div>
                              </div>
                            </article>
                          );
                        })}

                        {filteredTenants.map((srv, idx) => {
                          const srvModules = SERVICE_MODULES.filter((m) =>
                            srv.enabledModules.includes(m.id),
                          );
                          const destUrl = resolveServiceDashboardUrl(srv, isAdmin);
                          const copyId = `copy-tnt-${srv.id}`;
                          return (
                            <article
                              className="group flex flex-col justify-between rounded-xl border border-border bg-card p-6 transition-all hover:border-primary hover:shadow-md"
                              key={srv.id}
                            >
                              <div>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono text-[11px] text-muted-foreground">
                                    {srv.id}
                                  </span>
                                  <span
                                    className={`rounded-sm border px-2 py-0.5 text-[10px] font-semibold ${srv.status === "Active"
                                        ? "border-success/30 bg-success/10 text-success"
                                        : "border-destructive/30 bg-destructive/10 text-destructive"
                                      }`}
                                  >
                                    {srv.status}
                                  </span>
                                </div>

                                <h3 className="mt-2.5 text-base font-semibold group-hover:text-primary">
                                  {srv.name}
                                </h3>
                                <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                                  {srv.primaryDomain}
                                </p>

                                <div className="mt-3 flex flex-wrap gap-1.5">
                                  {srvModules.map((m) => (
                                    <span
                                      className="rounded-sm border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary"
                                      key={m.id}
                                    >
                                      {m.shortLabel}
                                    </span>
                                  ))}
                                </div>
                              </div>

                              <div className="mt-5 border-t border-border pt-3 text-xs">
                                <div className="flex items-center justify-between text-muted-foreground">
                                  <span>
                                    Service: <strong className="text-foreground">{resolveServicePlatformLabel(srv)}</strong> · {srv.planTier}
                                  </span>
                                  <span>Renewal: {getDueDateLabel(idx)}</span>
                                </div>
                                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                                  <Button
                                    className="h-7 px-3 text-xs"
                                    onClick={() => launchServiceDestination(destUrl, srv.name)}
                                    size="sm"
                                  >
                                    Open Dashboard <ArrowRight className="ml-1 size-3.5" />
                                  </Button>
                                  <Button
                                    className="h-7 px-2 text-[11px]"
                                    onClick={() =>
                                      setBillingDrawer({ open: true, mode: "client", tab: "services" })
                                    }
                                    size="sm"
                                    variant="outline"
                                  >
                                    Billing
                                  </Button>
                                  <Button
                                    className="h-7 px-2 text-[11px]"
                                    onClick={() => {
                                      setClickedServiceId(srv.id);
                                      setManageSubView("manage");
                                      setRenameValue(srv.name);
                                      setDomainValue(srv.primaryDomain);
                                      setPlanValue(srv.planTier);
                                    }}
                                    size="sm"
                                    variant="outline"
                                  >
                                    Manage
                                  </Button>
                                  <Button
                                    className="h-7 px-2 text-[11px]"
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`Copy endpoint for ${srv.name}`}
                                    onClick={() =>
                                      void handleCopyServiceEndpoint(
                                        copyId,
                                        srv.primaryDomain || srv.id,
                                        srv.name,
                                      )
                                    }
                                  >
                                    {copiedEndpointKey === copyId ? (
                                      <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
                                    ) : (
                                      <Copy className="size-3.5" aria-hidden="true" />
                                    )}
                                  </Button>
                                  <Button
                                    className="h-7 px-2 text-[11px]"
                                    size="sm"
                                    variant="ghost"
                                    aria-label={`Open support ticket for ${srv.name}`}
                                    onClick={() =>
                                      setBillingDrawer({
                                        open: true,
                                        mode: "client",
                                        tab: "tickets",
                                        ticketContext: {
                                          serviceId: srv.id,
                                          serviceName: srv.name,
                                          department: "technical",
                                          subject: `Support for ${srv.name} (${srv.id})`,
                                          openNewTicket: true,
                                        },
                                      })
                                    }
                                  >
                                    <LifeBuoy className="size-3.5" aria-hidden="true" />
                                  </Button>
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </section>
                    )
                  ) : (
                    <section className="border border-border bg-card px-6 py-8 text-center">
                      <Boxes className="mx-auto size-7 text-primary" />
                      <h2 className="mt-3 text-base font-semibold">No active services yet</h2>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Choose any SparrowX service below and click Continue to go directly to its dedicated website &amp; dashboard.
                      </p>
                      <Button className="mt-4" onClick={() => setShowAddServiceForm(true)} size="sm">
                        <Plus className="size-4" /> Add Your First Service
                      </Button>
                    </section>
                  )}
                </>
              );
            })()}

            {/* Always-Visible SparrowX Services Routing Catalog */}
            <section className="space-y-4 pt-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    All SparrowX Services We Provide
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Each product runs its own independent dashboard &amp; API keys. Click any service to continue directly to its website.
                  </p>
                </div>
              </div>
              <div className="grid gap-4 sm:gap-5 sm:grid-cols-2 xl:grid-cols-3">
                {SPARROWX_ROUTING_SERVICES.map((svc) => (
                  <div
                    key={svc.id}
                    className="flex flex-col justify-between rounded-lg border border-border bg-card p-5 hover:border-primary/50 transition-colors"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-foreground">{svc.name}</span>
                        <span className="rounded bg-primary/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-primary">
                          {svc.badge}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed">
                        {svc.tagline}
                      </p>
                    </div>
                    <div className="mt-4 flex items-center justify-between border-t border-border pt-3">
                      <span className="font-mono text-[11px] text-muted-foreground">{svc.domain}</span>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => launchServiceDestination(resolveCatalogUrl(svc), svc.name)}
                      >
                        Continue <ArrowRight className="ml-1 size-3" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* 2-OPTION SERVICE ACTION MODAL: 1) Go to Dashboard  2) Manage Service (Rename / Delete) */}
            {clickedService && (
              <div
                aria-label="Service options"
                className="fixed inset-0 z-50 grid place-items-center bg-background/75 p-3 sm:p-4 backdrop-blur-xs"
                role="dialog"
              >
                <div className="w-full max-w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-xl border border-border bg-card p-4 sm:p-6 shadow-2xl">
                  <div className="flex items-start justify-between gap-2 border-b border-border pb-3">
                    <div className="min-w-0">
                      <span className="text-[10px] font-semibold uppercase text-primary">
                        {clickedService.id} · {resolveServicePlatformLabel(clickedService)}
                      </span>
                      <h2 className="mt-0.5 text-lg font-semibold break-words">{clickedService.name}</h2>
                      <p className="font-mono text-xs text-muted-foreground break-all">
                        {clickedService.primaryDomain}
                      </p>
                    </div>
                    <Button
                      className="min-h-[44px] min-w-[44px] sm:size-8 shrink-0"
                      onClick={() => setClickedServiceId(null)}
                      size="icon"
                      variant="ghost"
                    >
                      ✕
                    </Button>
                  </div>

                  {manageSubView === "choose" ? (
                    <div className="mt-5 space-y-3">
                      <p className="text-xs text-muted-foreground">
                        What would you like to do with <strong>{clickedService.name}</strong>?
                      </p>

                      {/* OPTION 1: GO TO DASHBOARD */}
                      <button
                        className="flex w-full items-center justify-between rounded-md border border-primary bg-primary/10 p-4 text-left transition-colors hover:bg-primary/20"
                        onClick={() => {
                          onSelectTenant(clickedService.id);
                          setClickedServiceId(null);
                          onNavigate("Client Overview");
                        }}
                        type="button"
                      >
                        <div>
                          <div className="text-sm font-semibold text-primary">
                            1. Go to Service Dashboard
                          </div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            Open the dedicated security dashboard showing only{" "}
                            {clickedService.enabledModules
                              .map((id) => SERVICE_MODULES.find((m) => m.id === id)?.shortLabel)
                              .join(", ")}{" "}
                            controls.
                          </div>
                        </div>
                        <ArrowRight className="size-4 shrink-0 text-primary" />
                      </button>

                      {/* OPTION 2: AUTOMATED CONNECTION & SDK */}
                      <button
                        className="flex w-full items-center justify-between rounded-md border border-primary/40 bg-primary/5 p-4 text-left transition-colors hover:bg-primary/10"
                        onClick={() => {
                          setIntegrationTenant(clickedService);
                          setClickedServiceId(null);
                        }}
                        type="button"
                      >
                        <div>
                          <div className="text-sm font-semibold text-primary">
                            2. Automated Connection & Diagnostics (SDK)
                          </div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            Open multi-framework integration guide (Next.js, Python, Express, MCP),
                            run automated 4-step probes, and transmit live telemetry beacons.
                          </div>
                        </div>
                        <Terminal className="size-4 shrink-0 text-primary" />
                      </button>

                      {/* OPTION 3: MANAGE SERVICE (RENAME OR DELETE) */}
                      <button
                        className="flex w-full items-center justify-between rounded-md border border-border bg-background p-4 text-left transition-colors hover:border-primary/40"
                        onClick={() => setManageSubView("manage")}
                        type="button"
                      >
                        <div>
                          <div className="text-sm font-semibold text-foreground">
                            3. Manage Service (Rename or Delete)
                          </div>
                          <div className="mt-0.5 text-xs text-muted-foreground">
                            Rename this service, update its target domain/plan, or delete it from
                            your account.
                          </div>
                        </div>
                        <Wrench className="size-4 shrink-0 text-muted-foreground" />
                      </button>
                    </div>
                  ) : (
                    <div className="mt-4 space-y-4">
                      <div>
                        <label
                          className="text-xs font-medium text-muted-foreground"
                          htmlFor="rename-srv-input"
                        >
                          Rename Service
                        </label>
                        <input
                          className="mt-1 h-11 sm:h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground outline-none"
                          id="rename-srv-input"
                          onChange={(e) => setRenameValue(e.target.value)}
                          value={renameValue}
                        />
                      </div>

                      <div>
                        <label
                          className="text-xs font-medium text-muted-foreground"
                          htmlFor="domain-srv-input"
                        >
                          Target Domain / Endpoint
                        </label>
                        <input
                          className="mt-1 h-11 sm:h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground outline-none"
                          id="domain-srv-input"
                          onChange={(e) => setDomainValue(e.target.value)}
                          value={domainValue}
                        />
                      </div>

                      <div>
                        <label
                          className="text-xs font-medium text-muted-foreground"
                          htmlFor="plan-srv-input"
                        >
                          Subscription Plan
                        </label>
                        <select
                          className="mt-1 h-11 sm:h-9 w-full rounded-md border border-border bg-background px-3 text-xs text-foreground outline-none"
                          id="plan-srv-input"
                          onChange={(e) => setPlanValue(e.target.value as PlanTier)}
                          value={planValue}
                        >
                          <option value="Developer Starter">Developer Starter (₹2,465/mo · $29)</option>
                          <option value="Startup Shield">Startup Shield (₹6,715/mo · $79)</option>
                          <option value="Business Pro">Business Pro (₹16,915/mo · $199)</option>
                          <option value="AI Agent & LLM Shield">AI Agent & LLM Shield (₹33,915/mo · $399)</option>
                          <option value="Enterprise Sovereign SOC">Enterprise Sovereign SOC (₹67,915/mo · $799)</option>
                          <option value="Hyperscale Defense & Custom Mesh">Hyperscale Defense (₹1,27,415/mo · $1,499)</option>
                        </select>
                      </div>

                      <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 border-t border-border pt-4">
                        <Button
                          className="min-h-[44px] sm:min-h-0 text-destructive hover:text-destructive"
                          onClick={async () => {
                            await onDeleteTenant(clickedService.id);
                            setClickedServiceId(null);
                          }}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          <Trash2 className="size-3.5" /> Delete Service
                        </Button>

                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <Button
                            className="min-h-[44px] sm:min-h-0"
                            onClick={() => setManageSubView("choose")}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            Back
                          </Button>
                          <Button
                            className="min-h-[44px] sm:min-h-0"
                            onClick={async () => {
                              await onRenameOrUpdateTenant(clickedService.id, {
                                name: renameValue.trim() || clickedService.name,
                                primaryDomain: domainValue.trim() || clickedService.primaryDomain,
                                planTier: planValue,
                              });
                              setClickedServiceId(null);
                            }}
                            size="sm"
                            type="button"
                          >
                            <Check className="size-3.5" /> Save Changes
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {/* TAB 2: SUBSCRIPTIONS, PLANS & DUE DATES */}
        {currentAreaTab === "Subscriptions & Due Dates" && (
          <section className="space-y-6">
            <div className="grid gap-5 sm:grid-cols-3">
              <div className="border border-border bg-card p-5">
                <span className="text-xs text-muted-foreground">Active Services</span>
                <div className="mt-2 font-display text-2xl font-semibold">{totalActiveServicesCount}</div>
                <span className="mt-1 block text-[11px] text-success">
                  Live synced across all SparrowX platforms
                </span>
              </div>
              <div className="border border-border bg-card p-5">
                <span className="text-xs text-muted-foreground">SparrowX Central Wallet</span>
                <div className="mt-2 font-display text-2xl font-semibold flex items-center gap-2 text-[#C7D2FE]">
                  <SparrowxCoinIcon className="size-6" />
                  {effectiveCreditBalance.toLocaleString("en-IN")} Coins
                </div>
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  1 Coin = ₹1.00 INR · Universal department balance
                </span>
              </div>
              <div className="border border-border bg-card p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Auto-Renew Protection</span>
                  <Button
                    className="h-7 px-2.5 text-xs"
                    onClick={() => {
                      setAutoRenewBilling(!autoRenewBilling);
                      showToast(`Auto-renewal ${!autoRenewBilling ? "enabled" : "disabled"}`);
                    }}
                    size="sm"
                    variant={autoRenewBilling ? "default" : "outline"}
                  >
                    {autoRenewBilling ? "Enabled" : "Disabled"}
                  </Button>
                </div>
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Ensures continuous WAF, NVMe Gen5 compute, Game Hosting &amp; DDoS scrubbing across all departments.
                </p>
              </div>
            </div>

            <div className="border border-border bg-card">
              <div className="border-b border-border px-5 py-4">
                <h2 className="text-base font-semibold">
                  Active Department Services &amp; Renewal Status
                </h2>
                <p className="text-xs text-muted-foreground">
                  Verified live subscriptions across Game Hosting, Sovereign DB, Deploy PaaS, Cloud Infra, and AI Hosting.
                </p>
              </div>
              <div className="divide-y divide-border">
                {unifiedSubscriptions.length > 0 || tenants.length > 0 ? (
                  <>
                    {unifiedSubscriptions.map((sub) => (
                      <div
                        className="flex flex-col justify-between gap-3 px-5 py-4 sm:flex-row sm:items-center"
                        key={sub.id}
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold">{sub.serviceName}</span>
                            <span className="rounded-sm bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
                              {sub.platformLabel} · {sub.status}
                            </span>
                          </div>
                          <div className="mt-1 text-xs text-muted-foreground">
                            Price: <strong className="text-foreground">{sub.priceCoins.toLocaleString("en-IN")} Coins</strong> ·
                            Next Due Date:{" "}
                            <strong className="text-foreground">{formatRealDate(sub.expiresAt)}</strong>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            className="h-8 px-3 text-xs"
                            onClick={() => launchServiceDestination(sub.dashboardUrl, sub.serviceName)}
                            size="sm"
                          >
                            Renew / Open Dashboard <ArrowRight className="ml-1 size-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                    {tenants.map((srv, idx) => (
                      <div
                        className="flex flex-col justify-between gap-3 px-5 py-4 sm:flex-row sm:items-center"
                        key={srv.id}
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold">{srv.name}</span>
                            <span className="rounded-sm bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
                              {resolveServicePlatformLabel(srv)} · {srv.status}
                            </span>
                          </div>
                          <div className="mt-1 text-xs text-muted-foreground">
                            Domain: <code className="text-foreground">{srv.primaryDomain}</code> ·
                            Next Due Date:{" "}
                            <strong className="text-foreground">{getDueDateLabel(idx)}</strong>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            className="h-8 px-3 text-xs"
                            onClick={() =>
                              launchServiceDestination(resolveServiceDashboardUrl(srv, isAdmin), srv.name)
                            }
                            size="sm"
                          >
                            Renew / Open Dashboard <ArrowRight className="ml-1 size-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </>
                ) : (
                  <div className="px-5 py-8 text-center text-xs text-muted-foreground">
                    No active subscriptions yet. Add a service in My Services to begin.
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* TAB: BILLING & SPARROWX COINS (UNIFIED PLATFORM WALLET) */}
        {/* PAYMENTER CLIENT BILLING HUB (Invoices & Orders) */}
        {currentAreaTab === "Invoices & Billing" && (
          <ClientBillingHub initialTab="invoices" customerEmail={currentUser?.email} />
        )}

        {/* PAYMENTER CLIENT SUPPORT TICKETS */}
        {currentAreaTab === "Support Tickets" && (
          <ClientBillingHub initialTab="tickets" customerEmail={currentUser?.email} />
        )}

        {currentAreaTab === "Billing & Credits" && (() => {
          return (
            <section className="space-y-8 min-w-0">
              {/* 1. Hero SparrowX Coins Central Wallet HUD */}
              <div className="relative overflow-hidden rounded-2xl border border-white/[0.1] bg-[#050505] p-6 sm:p-8">
                <div className="relative grid grid-cols-1 lg:grid-cols-12 items-center gap-8">
                  <div className="lg:col-span-7 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#C7D2FE]">
                      <SparrowxCoinIcon className="size-5 shrink-0" />
                      <span>SparrowX Central Wallet</span>
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-mono text-emerald-400">
                        <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        Universal Auto-Debit Active
                      </span>
                      <span className="rounded-md bg-[#8B9CFF]/20 border border-[#A5B4FC]/40 px-2.5 py-0.5 text-[10px] font-bold text-[#E0E7FF]">
                        1 Coin = ₹1.00 INR
                      </span>
                    </div>
                    <div className="mt-3 flex items-center gap-3">
                      <SparrowxCoinIcon className="size-8 sm:size-10 shrink-0" size={40} />
                      <div className="flex flex-wrap items-baseline gap-2 min-w-0">
                        <span className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white tabular-nums">
                          {effectiveCreditBalance.toLocaleString("en-IN")}
                        </span>
                        <span className="font-mono text-base sm:text-lg font-bold text-[#A5B4FC]">
                          SparrowX Coins
                        </span>
                        <span className="text-xs text-muted-foreground font-mono">
                          (≈ ₹{effectiveCreditBalance.toLocaleString("en-IN")} INR)
                        </span>
                      </div>
                    </div>
                    {unifiedOverview?.wallet.connected && (
                      <div className="mt-2 flex flex-wrap items-center gap-4 font-mono text-[11px] text-zinc-400">
                        <span className="text-emerald-300">
                          +{unifiedOverview.wallet.credited.toLocaleString("en-IN")} Credited
                        </span>
                        <span className="text-zinc-200">
                          -{unifiedOverview.wallet.netSpent.toLocaleString("en-IN")} Net Spent
                        </span>
                      </div>
                    )}
                    <p className="mt-2.5 text-xs text-zinc-300 max-w-xl leading-relaxed">
                      SparrowX Coins power instant Game Hosting server deployments and renewals. Need a live demo or activation for Cloud Infra, Shield WAF, Deploy PaaS, AI, or Managed DB? Contact our team on Discord or WhatsApp.
                    </p>
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <Button
                        onClick={() => {
                          setNeededCreditsForService(undefined);
                          setShowPaymentModal(true);
                        }}
                        size="lg"
                        className="border border-white/20 bg-white font-bold text-black hover:bg-zinc-200 cursor-pointer"
                      >
                        <SparrowxCoinIcon className="size-4 mr-1.5" /> Top-Up SparrowX Coins
                      </Button>
                    </div>
                    <div className="mt-3 max-w-md">
                      <SupportChannelButtons
                        size="sm"
                        compact
                        discordLabel="Book Demo · Discord"
                        whatsappLabel="Demo · WhatsApp"
                        whatsappMessage={`Hi SparrowX, I'd like a live demo and plan activation (${currentUser?.email || "client"}).`}
                      />
                    </div>
                  </div>

                  {/* Official 3D SparrowX Coins Stack Marketing Visual */}
                  <div className="lg:col-span-5 flex justify-center lg:justify-end">
                    <div className="group relative w-full max-w-[320px] overflow-hidden rounded-2xl border border-white/[0.1] bg-[#000000]">
                      <picture>
                        <source type="image/webp" srcSet="/images/sparrowx-coins-stack.webp" />
                        <img
                          src="/images/sparrowx-coins-stack.jpg"
                          alt="SparrowX 3D metallic coins stack"
                          width={960}
                          height={746}
                          loading="lazy"
                          decoding="async"
                          className="block w-full h-auto object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                        />
                      </picture>
                    </div>
                  </div>
                </div>

                {/* Department Auto-Debit Integration Bar */}
                <div className="mt-8 pt-6 border-t border-border/70 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-center">
                  <div className="rounded-xl border border-border/60 bg-background/50 p-4">
                    <div className="text-[10px] uppercase font-semibold text-muted-foreground">SparrowX Edge Shield</div>
                    <div className="mt-1 font-mono text-xs font-bold text-emerald-400">Always-on WAF</div>
                    <div className="text-[9px] text-muted-foreground mt-0.5">Included edge protection</div>
                  </div>
                  <div className="rounded-xl border border-border/60 bg-background/50 p-4">
                    <div className="text-[10px] uppercase font-semibold text-muted-foreground">Cloud Database</div>
                    <div className="mt-1 font-mono text-xs font-bold text-sky-400">Storage &amp; PgBouncer</div>
                    <div className="text-[9px] text-muted-foreground mt-0.5">0% Egress tax</div>
                  </div>
                  <div className="rounded-xl border border-border/60 bg-background/50 p-4">
                    <div className="text-[10px] uppercase font-semibold text-muted-foreground">Cloud Infra</div>
                    <div className="mt-1 font-mono text-xs font-bold text-orange-400">Cloud VPS / VDS</div>
                    <div className="text-[9px] text-muted-foreground mt-0.5">Monthly billing via Coins</div>
                  </div>
                  <div className="rounded-xl border border-border/60 bg-background/50 p-4">
                    <div className="text-[10px] uppercase font-semibold text-muted-foreground">Game Hosting</div>
                    <div className="mt-1 font-mono text-xs font-bold text-purple-400">FiveM / SA-MP / MC</div>
                    <div className="text-[9px] text-muted-foreground mt-0.5">Pterodactyl panel nodes</div>
                  </div>
                </div>
              </div>

              {/* 2. SparrowX Coins Purchase Packages */}
              <div>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                  <div>
                    <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                      <SparrowxCoinIcon className="size-5" />
                      <span>Purchase SparrowX Coins</span>
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Fund your wallet instantly using UPI, Cards, or NetBanking. Zero subscription lock-in.
                    </p>
                  </div>
                  <div className="text-xs font-mono text-primary font-semibold">
                    1 Coin = ₹1 INR • Instant Delivery
                  </div>
                </div>

                <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
                  {[
                    {
                      id: "starter",
                      name: "Starter Pack",
                      coins: 500,
                      priceInr: 500,
                      priceUsd: 6,
                      bonus: "0 Bonus",
                      desc: "Ideal for prototype APIs, single databases & basic WAF.",
                    },
                    {
                      id: "builder",
                      name: "Builder Pack",
                      coins: 1500,
                      priceInr: 1500,
                      priceUsd: 18,
                      bonus: "+100 Bonus Coins",
                      popular: true,
                      desc: "Powers production Shield WAF, databases, and Discord bots.",
                    },
                    {
                      id: "scale",
                      name: "Scale Pack",
                      coins: 3000,
                      priceInr: 3000,
                      priceUsd: 36,
                      bonus: "+300 Bonus Coins",
                      desc: "High-traffic game servers, VPS compute, and multi-tenant DB.",
                    },
                    {
                      id: "enterprise",
                      name: "Enterprise Pack",
                      coins: 10000,
                      priceInr: 10000,
                      priceUsd: 120,
                      bonus: "+1,500 Bonus Coins",
                      desc: "Dedicated VDS, hyperscale defense & full cluster mesh.",
                    },
                  ].map((pkg) => (
                    <div
                      key={pkg.id}
                      className={`relative flex flex-col justify-between rounded-2xl border p-6 transition-colors ${pkg.popular
                          ? "border-white/25 bg-[#0A0A0A] hover:border-white/40"
                          : "border-white/[0.08] bg-[#050505] hover:border-white/20"
                        }`}
                    >
                      {pkg.popular && (
                        <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-primary px-3 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-black">
                          Most Popular
                        </span>
                      )}

                      <div>
                        <div className="flex items-center justify-between text-xs text-muted-foreground mb-2">
                          <span className="font-semibold">{pkg.name}</span>
                          <span className="rounded bg-emerald-500/15 text-emerald-400 font-mono text-[10px] px-2 py-0.5 font-bold">
                            {pkg.bonus}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 mt-2">
                          <SparrowxCoinIcon className="size-7" size={28} />
                          <span className="font-display text-3xl font-extrabold text-foreground tabular-nums">
                            {pkg.coins.toLocaleString()}
                          </span>
                          <span className="text-xs font-semibold text-[#A5B4FC] font-mono">
                            Coins
                          </span>
                        </div>

                        <div className="mt-1 text-xs text-muted-foreground font-mono">
                          ₹{pkg.priceInr.toLocaleString()} INR · (${pkg.priceUsd} USD)
                        </div>

                        <p className="mt-3 text-xs text-zinc-400 leading-relaxed">
                          {pkg.desc}
                        </p>
                      </div>

                      <div className="mt-5 pt-3 border-t border-border/70">
                        <Button
                          type="button"
                          onClick={() => {
                            setNeededCreditsForService(pkg.coins);
                            setShowPaymentModal(true);
                          }}
                          size="sm"
                          className="w-full bg-primary font-bold text-black hover:opacity-95 shadow-md shadow-primary/20 cursor-pointer"
                        >
                          <SparrowxCoinIcon className="size-4 mr-1.5" />
                          Buy {pkg.coins.toLocaleString()} Coins
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 3. SparrowX Ecosystem Architecture Clarification Card */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-6 sm:p-7 space-y-4">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="size-5 text-primary" />
                  <h3 className="text-sm font-bold text-foreground">
                    Unified Platform Architecture: Zero Fragmented Subscriptions
                  </h3>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  <strong>Cloud DB</strong>, <strong>Cloud Infra</strong>, <strong>Deploy PaaS</strong>, and <strong>Game Hosting</strong> are integrated departments of SparrowX. Instead of forcing you into rigid, siloed monthly subscription tiers (such as legacy single-domain or request caps), the entire platform runs on a unified <strong>SparrowX Coins wallet</strong>.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 text-[11px] text-zinc-300">
                  <div className="rounded-xl border border-border/60 bg-background/60 p-4">
                    <strong className="text-white block mb-0.5">1. Universal Wallet</strong>
                    One coin balance pays for your edge protection, PostgreSQL queries, VPS compute, and game server slots.
                  </div>
                  <div className="rounded-xl border border-border/60 bg-background/60 p-4">
                    <strong className="text-white block mb-0.5">2. No Forced Lock-in</strong>
                    Stop or pause services at any time. Unused SparrowX Coins never expire and remain safe in your sovereign account.
                  </div>
                  <div className="rounded-xl border border-border/60 bg-background/60 p-4">
                    <strong className="text-white block mb-0.5">3. Bank-Grade Security</strong>
                    Encrypted storage with instant payment verification.
                  </div>
                </div>
              </div>

              {/* 5. Subscription Invoices & Receipts Ledger */}
              <div className="rounded-xl border border-border bg-card shadow-sm overflow-hidden">
                <div className="border-b border-border px-4 sm:px-5 py-4 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-foreground">Official Subscription Invoices & Tax Receipts</h3>
                    <p className="text-xs text-muted-foreground">
                      Download official verified VAT/Tax invoices and cryptographic payment proofs.
                    </p>
                  </div>
                  <span className="text-xs font-mono text-muted-foreground shrink-0">
                    {billingTransactions.length} Recorded Invoices
                  </span>
                </div>

                <div className="divide-y divide-border overflow-x-auto">
                  {billingTransactions.length > 0 ? (
                    billingTransactions.map((tx) => (
                      <div
                        key={tx.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 sm:px-5 py-3.5 text-xs hover:bg-muted/10 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-foreground break-words">{tx.title}</span>
                            <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground break-all">
                              {tx.receiptNumber}
                            </span>
                          </div>
                          <div className="mt-0.5 text-muted-foreground flex flex-wrap items-center gap-2 text-[11px]">
                            <span>{tx.timestamp}</span>
                            <span>·</span>
                            <span>Via {tx.paymentMethod}</span>
                            <span>·</span>
                            <span className="font-mono break-all">{tx.id}</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 sm:gap-3 shrink-0">
                          <div className="text-left sm:text-right">
                            <div className="font-mono font-bold text-sm text-foreground">
                              ${(tx.costUsd ?? 0).toFixed(2)} USD
                            </div>
                            <div className="text-[10px] text-emerald-400 font-semibold uppercase">
                              {(tx.status ?? "completed")}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <Button
                              onClick={() => downloadTransactionReceipt(tx)}
                              size="sm"
                              variant="outline"
                              className="min-h-[36px] sm:h-7 px-2.5 text-xs"
                              title="Download Official Receipt (.txt)"
                            >
                              <Download className="size-3 mr-1" /> Receipt
                            </Button>
                            <Button
                              onClick={() =>
                                downloadPrintableInvoiceHtml(tx, currentUser?.email, activeTenant?.name)
                              }
                              size="sm"
                              variant="outline"
                              className="min-h-[36px] sm:h-7 px-2.5 text-xs"
                              title="Download Printable Tax Invoice (.html)"
                            >
                              <Download className="size-3 mr-1" /> Invoice
                            </Button>
                          </div>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="py-8 text-center text-xs text-muted-foreground">
                      No wallet transactions or coin purchases recorded yet.
                    </div>
                  )}
                </div>
              </div>
            </section>
          );
        })()}

        {/* TAB 3: PROFILE MANAGEMENT */}
        {currentAreaTab === "Profile Management" && (
          <section className="max-w-2xl border border-border bg-card p-4 sm:p-6">
            <h2 className="text-base font-semibold">Profile & Account Security</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Update your account holder name, email address, and password.
            </p>
            <form
              className="mt-5 space-y-4"
              onSubmit={async (e) => {
                e.preventDefault();
                await onUpdateUserProfile({
                  fullName: profileName.trim() || "Client User",
                  email: profileEmail.trim(),
                  ...(profileNewPassword.trim() ? { newPassword: profileNewPassword.trim() } : {}),
                });
                setProfileNewPassword("");
              }}
            >
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3.5 py-2.5">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Unique Account UID
                  </div>
                  <div className="font-mono text-sm font-bold text-primary">
                    {resolvedAccountUid ? formatUserUid(resolvedAccountUid) : "Pending assignment"}
                  </div>
                </div>
                {resolvedAccountUid && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleCopyAccountUid}
                    className="min-h-[36px] sm:h-7 gap-1.5 text-xs font-mono"
                  >
                    {copiedAccountUid ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
                    {copiedAccountUid ? "Copied" : "Copy UID"}
                  </Button>
                )}
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-medium text-muted-foreground" htmlFor="prof-name">
                    Full Name
                  </label>
                  <input
                    className="mt-1.5 h-11 sm:h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground outline-none"
                    id="prof-name"
                    onChange={(e) => setProfileName(e.target.value)}
                    required
                    value={profileName}
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground" htmlFor="prof-email">
                    Email Address
                  </label>
                  <input
                    className="mt-1.5 h-11 sm:h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground outline-none"
                    id="prof-email"
                    onChange={(e) => setProfileEmail(e.target.value)}
                    required
                    type="email"
                    value={profileEmail}
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground" htmlFor="prof-pass">
                  New Password (leave blank to keep current password)
                </label>
                <input
                  className="mt-1.5 h-11 sm:h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground outline-none"
                  id="prof-pass"
                  onChange={(e) => setProfileNewPassword(e.target.value)}
                  placeholder="••••••••••••"
                  type="password"
                  value={profileNewPassword}
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3 border-t border-border pt-4">
                <Button
                  className="min-h-[44px] sm:min-h-0 text-destructive hover:text-destructive"
                  onClick={onSignOut}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <LockKeyhole className="size-3.5" /> Log Out of Account
                </Button>
                <Button size="sm" type="submit" className="min-h-[44px] sm:min-h-0">
                  <Check className="size-3.5" /> Save Profile Changes
                </Button>
              </div>
            </form>
          </section>
        )}

        {/* Payment Gateway Modal for Buying Security Credits */}
        {showPaymentModal && (
          <PaymentGatewayModal
            currentBalance={creditBalance}
            neededCredits={neededCreditsForService}
            tenantId={activeTenant?.id}
            tenantName={activeTenant?.name}
            userEmail={currentUser?.email}
            onClose={() => {
              setShowPaymentModal(false);
              setNeededCreditsForService(undefined);
            }}
            onCreditsAdded={(newBal) => {
              setCreditBalance(newBal);
              saveStoredCreditBalance(newBal, activeTenant?.id, currentUser?.email);
              void fetchBillingTransactions(activeTenant?.id, currentUser?.email).then(
                (cloudTxs) => {
                  setBillingTransactions(cloudTxs);
                },
              );
            }}
            showToast={showToast}
          />
        )}

        {/* Client Integration & Diagnostic Modal */}
        {integrationTenant && (
          <ClientIntegrationModal
            onClose={() => setIntegrationTenant(null)}
            onVerificationComplete={async () => {
              await onVerifyTenantSdk(integrationTenant);
            }}
            service={{
              id: integrationTenant.id,
              name: integrationTenant.name,
              endpoint: integrationTenant.primaryDomain,
              apiKey: integrationTenant.apiKey,
              category: integrationTenant.enabledModules.join(", "),
            }}
            showToast={showToast}
            onOpenAttackSimulator={() => {
              setIntegrationTenant(null);
              if (isAdmin && typeof window !== "undefined") {
                window.open(getNetsecSsoUrl({ autoSso: true }), "_blank", "noopener,noreferrer");
                showToast("Opened SparrowX NetSec (Admin Only).");
                return;
              }
              showToast("Edge DDoS protection is managed automatically by SparrowX infrastructure.");
            }}
          />
        )}

        <ServiceBillingDrawer
          state={billingDrawer}
          onClose={() => {
            setBillingDrawer({ open: false });
            void loadUnifiedOverview();
          }}
          customerEmail={currentUser?.email}
        />

        <AdminQuickClientInspector isAdmin={currentUser?.role === "admin"} />
      </div>
    );
  }

  const enabledModuleObjects = SERVICE_MODULES.filter((m) =>
    activeTenant.enabledModules.includes(m.id),
  );

  const clientSdkSnippet = `// SparrowX Automated Client Guardrail SDK
// Service: ${activeTenant.name} (${activeTenant.id})
// Subscribed Modules: ${activeTenant.enabledModules.join(", ")}
const SPARROWX_INGEST_ENDPOINT = "https://ingest.sparrowx.io/api/v1/ingest";
const TENANT_API_KEY = process.env.SPARROWX_API_KEY ?? "${maskSecretKey(activeTenant.apiKey)}";

export async function emitSecurityTelemetry(event: {
  title: string;
  severity: "Critical" | "High" | "Medium";
  summary: string;
}) {
  await fetch(SPARROWX_INGEST_ENDPOINT, {
    method: "POST",
    headers: {
      "x-sparrowx-key": TENANT_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      id: \`INC-\${Date.now().toString().slice(-4)}\`,
      title: \`[${activeTenant.name}] \${event.title}\`,
      source: "${activeTenant.primaryDomain}",
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      severity: event.severity,
      status: "Investigating",
      assignee: "Autonomous Guardrail",
      summary: event.summary,
      playbook: "Client Automated Containment",
      affected_assets: 1,
    }),
  });
}`;

  return (
    <div className="flex flex-col gap-6">
      {/* Top Service Dashboard Bar with "← Back to Client Area" */}
      <section className="flex flex-col justify-between gap-4 border border-border bg-card p-4 sm:flex-row sm:items-center sm:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <Button
            className="h-8 px-2.5 text-xs"
            onClick={() => onNavigate("My Services")}
            size="sm"
            variant="outline"
          >
            ← Back to Client Area
          </Button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold text-foreground">{activeTenant.name}</h1>
              <span className="rounded-sm border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                {activeTenant.planTier} Plan
              </span>
              <span
                className={`rounded-sm border px-2 py-0.5 text-[10px] font-semibold ${activeTenant.status === "Active"
                    ? "border-success/30 bg-success/10 text-success"
                    : "border-destructive/30 bg-destructive/10 text-destructive"
                  }`}
              >
                {activeTenant.status}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Target: <code className="text-foreground">{activeTenant.primaryDomain}</code> ·
              Showing <strong>{enabledModuleObjects.length}</strong> subscribed module(s) for this
              service
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            className="h-8 px-3 text-xs"
            onClick={() => onNavigate("Subscription & Modules")}
            size="sm"
            variant="outline"
          >
            <Wrench className="size-3.5" /> Manage Service Modules
          </Button>
          <Button className="h-8 px-3 text-xs" onClick={() => onNavigate("My Services")} size="sm">
            <Boxes className="size-3.5" /> All My Services
          </Button>
        </div>
      </section>

      {/* 1. CLIENT OVERVIEW & GUIDED AUTOMATION */}
      {(activeNav === "Client Overview" || activeNav === "Overview") && (
        <>
          {/* Guided 3-Step Automation Checklist */}
          <section className="border border-primary/30 bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold uppercase text-primary">
                  Automated Setup & Protection Guide
                </div>
                <h2 className="mt-1 text-base font-semibold">
                  3-Step Autonomous Onboarding Progress
                </h2>
              </div>
              <span className="rounded-sm bg-success/15 px-2.5 py-1 text-xs font-semibold text-success">
                {activeTenant.sdkVerified ? "3 / 3 Completed (Live)" : "2 / 3 Completed"}
              </span>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <article className="border border-success/30 bg-background p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-success">
                  <span>Step 1 · Modules Provisioned</span>
                  <Check className="size-4" />
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Your dashboard is tailored to:{" "}
                  <strong className="text-foreground">
                    {enabledModuleObjects.map((m) => m.shortLabel).join(", ")}
                  </strong>
                  .
                </p>
              </article>

              <article
                className={`border p-4 ${activeTenant.sdkVerified
                    ? "border-success/30 bg-background"
                    : "border-primary bg-primary/5"
                  }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className={activeTenant.sdkVerified ? "text-success" : "text-primary"}>
                    Step 2 · Verify Telemetry Webhook
                  </span>
                  {activeTenant.sdkVerified ? (
                    <Check className="size-4 text-success" />
                  ) : (
                    <Zap className="size-4 text-primary" />
                  )}
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Send an automated verification ping to confirm your endpoint streams to SparrowX
                  Cloud.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button
                    className="h-7 px-2.5 text-[11px]"
                    onClick={() => setIntegrationTenant(activeTenant)}
                    size="sm"
                  >
                    <Terminal className="size-3 mr-1" />
                    {activeTenant.sdkVerified
                      ? "Re-Test & View SDK Code"
                      : "Open Connect & Diagnostic Tool"}
                  </Button>
                  {!activeTenant.sdkVerified && (
                    <Button
                      className="h-7 px-2 text-[11px]"
                      onClick={() => onVerifyTenantSdk(activeTenant)}
                      size="sm"
                      variant="outline"
                    >
                      Quick Ping
                    </Button>
                  )}
                </div>
              </article>

              <article className="border border-success/30 bg-background p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-success">
                  <span>Step 3 · Autonomous Shield Active</span>
                  <Check className="size-4" />
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  Key <code className="text-foreground">{activeTenant.apiKey.slice(0, 16)}...</code>{" "}
                  is active and enforcing real-time guardrails.
                </p>
              </article>
            </div>
          </section>

          {/* Dynamic Module Cards (Only shows what the client subscribed to!) */}
          <section className="grid gap-4 sm:grid-cols-2">
            {enabledModuleObjects.map((mod) => (
              <article
                className="flex flex-col justify-between border border-border bg-card p-5"
                key={mod.id}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="rounded-sm bg-primary/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-primary">
                      Subscribed Module
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
                      <span className="size-2 rounded-full bg-success" /> Active
                    </span>
                  </div>
                  <h3 className="mt-3 text-base font-semibold">{mod.title}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">{mod.description}</p>
                  <ul className="mt-3 space-y-1.5 border-t border-border pt-3 text-xs text-muted-foreground">
                    {mod.features.map((feat) => (
                      <li className="flex items-center gap-2" key={feat}>
                        <Check className="size-3.5 text-success" /> {feat}
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="mt-5 flex justify-end border-t border-border pt-3">
                  <Button
                    className="h-8 px-3 text-xs"
                    onClick={() => onNavigate(mod.navLabel)}
                    size="sm"
                  >
                    Open {mod.shortLabel} Dashboard <ArrowRight className="size-3.5" />
                  </Button>
                </div>
              </article>
            ))}
          </section>

          {/* Auto-Generated Tenant SDK Snippet */}
          <section className="border border-border bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold">
                  Automated Integration Snippet ({activeTenant.name})
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Drop this snippet into your application or AI agent runner to stream events
                  directly into your workspace.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  className="h-8 px-3 text-xs"
                  onClick={() => {
                    navigator.clipboard?.writeText(clientSdkSnippet);
                    showToast("Copied tenant SDK snippet to clipboard");
                  }}
                  size="sm"
                  variant="outline"
                >
                  <Copy className="size-3.5" /> Copy SDK Code
                </Button>
                <Button
                  className="h-8 px-3 text-xs"
                  onClick={() => onVerifyTenantSdk(activeTenant)}
                  size="sm"
                >
                  <Zap className="size-3.5" /> Send Test Verification Ping
                </Button>
              </div>
            </div>
            <pre className="mt-3 max-h-60 overflow-x-auto border border-border bg-background p-3.5 font-mono text-xs text-foreground">
              {clientSdkSnippet}
            </pre>
          </section>
        </>
      )}

      {/* 2. DEDICATED WEB & WAF SECURITY DASHBOARD */}
      {activeNav === "Web & WAF Security" && (
        <>
          <section className="border border-border bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold uppercase text-primary">
                  Web & Website Security Module
                </div>
                <h2 className="mt-1 text-xl font-semibold">
                  Edge WAF, Bot Mitigation & Domain Protection
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Protecting <code className="text-foreground">{activeTenant.primaryDomain}</code>{" "}
                  against OWASP Top 10, SQL injection, XSS, and automated credential stuffing.
                </p>
              </div>
              <span className="rounded-sm border border-success/30 bg-success/10 px-2.5 py-1 text-xs font-semibold text-success">
                Edge WAF Enforced
              </span>
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              <div className="border border-border bg-background p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">OWASP SQLi & XSS Block</span>
                  <Button
                    className="h-7 px-2.5 text-xs"
                    onClick={() => {
                      const next = !wafSqliBlock;
                      setWafSqliBlock(next);
                      void persistAuditLogToBackend({
                        id: `AUD-${Date.now().toString().slice(-4)}`,
                        actor: currentUser?.fullName || "Client Operator",
                        role: "Client",
                        action: `Edge WAF: SQLi & XSS Inspection ${next ? "Enforced" : "Paused"}`,
                        target: activeTenant.name,
                        severity: "Info",
                        timestamp: "Just now",
                      });
                      showToast(
                        `SQLi/XSS Edge Block ${next ? "enabled & logged to SparrowX Vault" : "disabled & logged"}`,
                      );
                    }}
                    size="sm"
                    variant={wafSqliBlock ? "default" : "outline"}
                  >
                    {wafSqliBlock ? "Active" : "Paused"}
                  </Button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Inspects query strings, JSON bodies, and headers at edge for injection payloads.
                </p>
              </div>

              <div className="border border-border bg-background p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">DDoS & Bot JS Challenge</span>
                  <Button
                    className="h-7 px-2.5 text-xs"
                    onClick={() => {
                      setWafBotChallenge(!wafBotChallenge);
                      showToast(`Bot challenge ${!wafBotChallenge ? "enabled" : "disabled"}`);
                    }}
                    size="sm"
                    variant={wafBotChallenge ? "default" : "outline"}
                  >
                    {wafBotChallenge ? "Active" : "Paused"}
                  </Button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Automatically rate-limits headless scrapers and credential-stuffing bursts.
                </p>
              </div>

              <div className="border border-border bg-background p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">Strict HSTS & TLS 1.3</span>
                  <Button
                    className="h-7 px-2.5 text-xs"
                    onClick={() => {
                      setWafStrictTls(!wafStrictTls);
                      showToast(`Strict TLS ${!wafStrictTls ? "enforced" : "relaxed"}`);
                    }}
                    size="sm"
                    variant={wafStrictTls ? "default" : "outline"}
                  >
                    {wafStrictTls ? "Enforced" : "Optional"}
                  </Button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Enforces HTTPS redirects, CSP headers, and valid certificate chains.
                </p>
              </div>
            </div>
          </section>

          <section className="border border-border bg-card p-5">
            <h3 className="text-sm font-semibold">Onboarded Web Domains & Endpoints</h3>
            <div className="mt-3 divide-y divide-border">
              <div className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs">
                <div>
                  <span className="font-mono font-semibold text-foreground">
                    {activeTenant.primaryDomain}
                  </span>
                  <span className="ml-2 rounded-sm bg-secondary px-1.5 py-0.5 text-[10px]">
                    Primary Domain
                  </span>
                </div>
                <span className="text-success">SSL Valid · WAF Active Shield</span>
              </div>
              {protectedServices
                .filter((s) => s.category === "Web App & Website")
                .map((srv) => (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"
                    key={srv.id}
                  >
                    <div>
                      <span className="font-semibold">{srv.name}</span> ·{" "}
                      <code className="text-muted-foreground">{srv.endpoint}</code>
                    </div>
                    <Button
                      className="h-7 px-2.5 text-xs"
                      onClick={() => onOpenServiceSdk(srv.id)}
                      size="sm"
                      variant="outline"
                    >
                      <Terminal className="size-3" /> SDK Code
                    </Button>
                  </div>
                ))}
            </div>
          </section>
        </>
      )}

      {/* 3. DEDICATED AI AGENT & LLM SHIELD DASHBOARD */}
      {activeNav === "AI Agent & LLM Shield" && (
        <>
          <section className="border border-border bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold uppercase text-primary">
                  AI Agent & LLM Shield Module
                </div>
                <h2 className="mt-1 text-xl font-semibold">
                  Autonomous AI Agent, Prompt & MCP Tool-Call Guardrails
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Real-time inspection of LLM prompts, completions, and Model Context Protocol (MCP)
                  tool executions.
                </p>
              </div>
              <span className="rounded-sm border border-success/30 bg-success/10 px-2.5 py-1 text-xs font-semibold text-success">
                AI Guardrails Enforced
              </span>
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              <div className="border border-border bg-background p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">Prompt Injection Shield</span>
                  <Button
                    className="h-7 px-2.5 text-xs"
                    onClick={() => {
                      const next = !aiPromptShield;
                      setAiPromptShield(next);
                      void persistAuditLogToBackend({
                        id: `AUD-${Date.now().toString().slice(-4)}`,
                        actor: currentUser?.fullName || "Client Operator",
                        role: "Client",
                        action: `AI Shield: Prompt Injection Guardrail ${next ? "Activated" : "Paused"}`,
                        target: activeTenant.name,
                        severity: "Info",
                        timestamp: "Just now",
                      });
                      showToast(
                        `Prompt Shield ${next ? "enabled & logged to SparrowX Vault" : "disabled & logged"}`,
                      );
                    }}
                    size="sm"
                    variant={aiPromptShield ? "default" : "outline"}
                  >
                    {aiPromptShield ? "Active" : "Paused"}
                  </Button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Blocks system-instruction overrides, indirect prompt injections, and jailbreaks.
                </p>
              </div>

              <div className="border border-border bg-background p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">MCP Tool-Call Firewall</span>
                  <Button
                    className="h-7 px-2.5 text-xs"
                    onClick={() => {
                      setAiMcpFirewall(!aiMcpFirewall);
                      showToast(`MCP Tool Firewall ${!aiMcpFirewall ? "enabled" : "disabled"}`);
                    }}
                    size="sm"
                    variant={aiMcpFirewall ? "default" : "outline"}
                  >
                    {aiMcpFirewall ? "Active" : "Paused"}
                  </Button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Halts unauthorized destructive SQL queries, shell commands, or data exports by AI
                  agents.
                </p>
              </div>

              <div className="border border-border bg-background p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">PII & Secret Redaction</span>
                  <Button
                    className="h-7 px-2.5 text-xs"
                    onClick={() => {
                      setAiPiiRedaction(!aiPiiRedaction);
                      showToast(`PII Redaction ${!aiPiiRedaction ? "enabled" : "disabled"}`);
                    }}
                    size="sm"
                    variant={aiPiiRedaction ? "default" : "outline"}
                  >
                    {aiPiiRedaction ? "Active" : "Paused"}
                  </Button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Masks SSNs, credit cards, and bearer tokens before prompts leave your environment.
                </p>
              </div>
            </div>
          </section>
        </>
      )}

      {/* 4. DEDICATED CLOUD & ENDPOINT SECURITY DASHBOARD */}
      {activeNav === "Cloud & Endpoint Security" && (
        <>
          <section className="border border-border bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold uppercase text-success">
                  Cloud API & Infrastructure Module
                </div>
                <h2 className="mt-1 text-xl font-semibold">
                  Monitored Cloud Nodes, API Gateways & CVEs
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  {assets.length} registered host(s) · {vulnerabilities.length} tracked CVE(s)
                </p>
              </div>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="border border-border bg-background p-4">
                <div className="text-xs font-semibold">Registered Infrastructure Hosts</div>
                <p className="mt-1 text-2xl font-semibold">{assets.length}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Nodes monitored with instant network isolation capability.
                </p>
              </div>
              <div className="border border-border bg-background p-4">
                <div className="text-xs font-semibold">Open Vulnerabilities (CVEs)</div>
                <p className="mt-1 text-2xl font-semibold">
                  {vulnerabilities.filter((v) => v.status !== "Patched").length}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Unpatched package advisories across production workloads.
                </p>
              </div>
            </div>
          </section>

          <XdpDdosLayerCard
            serviceName={activeTenant.name}
            endpoint={activeTenant.primaryDomain}
            showToast={showToast}
          />
        </>
      )}

      {/* 5. DEDICATED COMPLIANCE & EVIDENCE DASHBOARD */}
      {activeNav === "Compliance & Evidence" && (
        <section className="border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold uppercase text-info">
                Automated Compliance & Audit Module
              </div>
              <h2 className="mt-1 text-xl font-semibold">
                Continuous SOC 2 Type II & ISO 27001 Evidence
              </h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Generate audit-ready posture attestations from your live security controls.
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                className="h-8 px-3 text-xs"
                onClick={() => onGenerateReport("SOC 2 Type II")}
                size="sm"
                variant="outline"
              >
                <Plus className="size-3.5" /> Generate SOC 2 Bundle
              </Button>
              <Button
                className="h-8 px-3 text-xs"
                onClick={() => onGenerateReport("ISO 27001")}
                size="sm"
              >
                <Plus className="size-3.5" /> Generate ISO 27001 Bundle
              </Button>
            </div>
          </div>

          <div className="mt-4 divide-y divide-border border-t border-border">
            {reports.length > 0 ? (
              reports.map((r) => (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"
                  key={r.id}
                >
                  <div>
                    <span className="font-semibold">{r.title}</span> ·{" "}
                    <span className="text-muted-foreground">{r.generatedAt}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-sm bg-success/15 px-2 py-0.5 text-[10px] font-semibold text-success">
                      {r.status}
                    </span>
                    <Button
                      className="h-7 px-2.5 text-xs"
                      onClick={() => {
                        const fw = (
                          ["SOC 2 Type II", "ISO 27001", "NIST CSF", "Executive Summary"].includes(
                            r.framework,
                          )
                            ? r.framework
                            : "SOC 2 Type II"
                        ) as "SOC 2 Type II" | "ISO 27001" | "NIST CSF" | "Executive Summary";
                        const doc = generateComplianceReportDocument(fw, {
                          tenantName: activeTenant.name,
                          domain: activeTenant.primaryDomain,
                          activeIncidentsCount: incidents.length,
                          protectedAssetsCount: assets.length,
                          guardrailStatus: activeTenant.sdkVerified
                            ? "Enforced & Active"
                            : "Pending Ingestion Probe",
                          author: currentUser?.fullName ?? "SparrowX Security Officer",
                        });
                        const blob = new Blob([doc.content], { type: doc.mimeType });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = doc.filename;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(url);
                        showToast(`Downloaded verified ${doc.filename}`);
                      }}
                      size="sm"
                      variant="outline"
                    >
                      <Download className="size-3 mr-1" /> Attestation (.md)
                    </Button>
                  </div>
                </div>
              ))
            ) : (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No compliance bundles generated yet. Click a generator button above to create one.
              </p>
            )}
          </div>
        </section>
      )}

      {/* 6. SUBSCRIPTION & DYNAMIC MODULE TOGGLES */}
      {activeNav === "Subscription & Modules" && (
        <section className="border border-border bg-card p-5">
          <div>
            <div className="text-xs font-semibold uppercase text-primary">
              Dynamic Workspace Customization
            </div>
            <h2 className="mt-1 text-xl font-semibold">
              Manage Subscribed Security Modules ({activeTenant.name})
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Enable or disable modules below. Notice how the left sidebar immediately updates to
              show only the options you need—no junk menus.
            </p>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {SERVICE_MODULES.map((mod) => {
              const isEnabled = activeTenant.enabledModules.includes(mod.id);
              return (
                <div
                  className={`flex flex-col justify-between border p-4 ${isEnabled ? "border-primary bg-primary/5" : "border-border bg-background"
                    }`}
                  key={mod.id}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">{mod.title}</h3>
                      <span
                        className={`rounded-sm px-2 py-0.5 text-[10px] font-semibold ${isEnabled
                            ? "bg-success/15 text-success"
                            : "bg-secondary text-muted-foreground"
                          }`}
                      >
                        {isEnabled ? "Enabled in Sidebar" : "Hidden"}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-muted-foreground">{mod.description}</p>
                  </div>
                  <div className="mt-4 flex justify-end border-t border-border pt-3">
                    <Button
                      className="h-8 px-3 text-xs"
                      onClick={() => onToggleTenantModule(activeTenant.id, mod.id)}
                      size="sm"
                      variant={isEnabled ? "outline" : "default"}
                    >
                      {isEnabled ? "Disable Module" : "Enable Module"}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
      {/* Payment Gateway Modal for Buying Security Credits */}
      {showPaymentModal && (
        <PaymentGatewayModal
          currentBalance={creditBalance}
          neededCredits={neededCreditsForService}
          tenantId={activeTenant?.id}
          tenantName={activeTenant?.name}
          userEmail={currentUser?.email}
          onClose={() => {
            setShowPaymentModal(false);
            setNeededCreditsForService(undefined);
          }}
          onCreditsAdded={(newBal) => {
            setCreditBalance(newBal);
            saveStoredCreditBalance(newBal, activeTenant?.id, currentUser?.email);
            void fetchBillingTransactions(activeTenant?.id, currentUser?.email).then((cloudTxs) => {
              setBillingTransactions(cloudTxs);
            });
          }}
          showToast={showToast}
        />
      )}

      {/* Client Integration & Diagnostic Modal */}
      {integrationTenant && (
        <ClientIntegrationModal
          onClose={() => setIntegrationTenant(null)}
          onVerificationComplete={async () => {
            await onVerifyTenantSdk(integrationTenant);
          }}
          service={{
            id: integrationTenant.id,
            name: integrationTenant.name,
            endpoint: integrationTenant.primaryDomain,
            apiKey: integrationTenant.apiKey,
            category: integrationTenant.enabledModules.join(", "),
          }}
          showToast={showToast}
          onOpenAttackSimulator={() => {
            setIntegrationTenant(null);
            if (isAdmin && typeof window !== "undefined") {
              window.open(getNetsecSsoUrl({ autoSso: true }), "_blank", "noopener,noreferrer");
              showToast("Opened SparrowX NetSec (Admin Only).");
              return;
            }
            showToast("Edge DDoS protection is managed automatically by SparrowX infrastructure.");
          }}
        />
      )}
    </div>
  );
}

function AdminMasterAiBrainConsole({
  activeNav,
  tenants,
  reports = [],
  incidents = [],
  vulnerabilities = [],
  assets = [],
  protectedServices = [],
  threatIndicators = [],
  auditLogs,
  onPreviewClientPortal,
  onEnforceGlobalAutoBlock,
  onRecordAudit,
}: {
  activeNav: string;
  tenants: ClientTenant[];
  reports?: ReportItem[] | undefined;
  incidents?: Incident[] | undefined;
  vulnerabilities?: Vulnerability[] | undefined;
  assets?: Asset[] | undefined;
  protectedServices?: ProtectedService[] | undefined;
  threatIndicators?: ThreatIndicator[] | undefined;
  auditLogs: AuditLogEntry[];
  onPreviewClientPortal: (tenantId: string) => void;
  onEnforceGlobalAutoBlock?: ((learnedCount: number) => Promise<void> | void) | undefined;
  onRecordAudit: (
    action: string,
    target: string,
    severity?: AuditLogEntry["severity"],
  ) => Promise<void>;
  isAdmin?: boolean;
}) {
  const [selectedTenantId, setSelectedTenantId] = useState<string>("ALL");
  const [brainModel, setBrainModel] = useState<SparrowxBrainModel>(
    () => getAiBrainConfig().model ?? "sparrowx-carbon-medium",
  );
  const [chatHistory, setChatHistory] = useState<AiBrainChatTurn[]>(() => getStoredBrainChat());
  const [promptInput, setPromptInput] = useState("");
  const [isThinking, setIsThinking] = useState(false);

  const focusedTenant =
    selectedTenantId !== "ALL" ? tenants.find((t) => t.id === selectedTenantId) : undefined;

  const verifiedCount = tenants.filter((t) => t.sdkVerified).length;
  const totalBlockedAcrossUsers = tenants.reduce((acc, t) => acc + t.blockedThreats, 0);

  const handleModelChange = (model: SparrowxBrainModel) => {
    setBrainModel(model);
    saveAiBrainConfig({ model });
    emitEngineToast("Admin AI Brain active on SparrowX AI Carbon (Medium)");
  };

  const askAdminBrain = async (rawPrompt: string, overrideTenantId?: string) => {
    const trimmed = rawPrompt.trim();
    if (!trimmed || isThinking) return;
    const targetTenantId = overrideTenantId ?? selectedTenantId;
    setPromptInput("");
    setIsThinking(true);

    const userTurn: AiBrainChatTurn = {
      id: `admin-turn-u-${Date.now()}`,
      role: "user",
      content: trimmed,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
    const updatedWithUser = [...chatHistory, userTurn];
    setChatHistory(updatedWithUser);
    saveStoredBrainChat(updatedWithUser);

    const digest = collectUnifiedPlatformContext({
      activeNav: `Admin Master Console · ${activeNav}`,
      portalMode: "admin",
      incidents,
      threatIndicators,
      assets,
      vulnerabilities,
      protectedServices,
      clientTenants: tenants,
      auditLogs,
      reports,
      focusedTenantId: targetTenantId === "ALL" ? null : targetTenantId,
    });

    const harvested = harvestTelemetryIntoAiMemory({
      incidents,
      threatIndicators,
      vulnerabilities,
      protectedServices,
    });

    const cfg = getAiBrainConfig();
    const res = await querySparrowxGeminiBrain({
      prompt: trimmed,
      digest,
      model: brainModel,
      previousInteractionId: cfg.lastInteractionId,
    });

    const aiTurn: AiBrainChatTurn = {
      id: `admin-turn-a-${Date.now()}`,
      role: "assistant",
      content: res.text,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      modelUsed: res.modelUsed,
      interactionId: res.interactionId,
      learnedPatternsCount: harvested.allPatterns.length,
    };
    const finalTurns = [...updatedWithUser, aiTurn];
    setChatHistory(finalTurns);
    saveStoredBrainChat(finalTurns);
    setIsThinking(false);

    await onRecordAudit(
      `Admin AI Brain queried (${res.modelUsed})`,
      targetTenantId === "ALL"
        ? `All ${tenants.length} User Dashboards & ${reports.length} Reports`
        : `User Dashboard ${targetTenantId}`,
      "Info",
    );
  };

  const handleExportMultiUserReport = () => {
    const content = [
      `SPARROWX MASTER ADMIN AI BRAIN — MULTI-USER DASHBOARD & COMPLIANCE REPORT`,
      `Generated At: ${new Date().toISOString()}`,
      `AI Brain Engine: SparrowX AI Autonomous Core`,
      `Total User Workspaces: ${tenants.length} (${verifiedCount} SDK Verified)`,
      `Total Blocked Threats Across Users: ${totalBlockedAcrossUsers}`,
      `Total Compliance & Security Reports: ${reports.length}`,
      ``,
      `=== 1. ALL USER / CLIENT DASHBOARDS ===`,
      ...tenants.map(
        (t, idx) =>
          `${idx + 1}. ${t.name} (${t.contactEmail}) | Domain: ${t.primaryDomain} | Tier: ${t.planTier} | Status: ${t.status} | SDK Verified: ${t.sdkVerified ? "YES" : "NO"} | Guardrails: ${t.guardrailsActive ? "ACTIVE" : "PAUSED"} | Blocked Threats: ${t.blockedThreats} | Traffic: ${t.requestsPerMin} req/min | Latency: ${t.avgLatencyMs}ms | Quota: ${t.quotaUsedPct}% | Modules: ${t.enabledModules.join(", ")}`,
      ),
      ``,
      `=== 2. GENERATED SECURITY & COMPLIANCE REPORTS ===`,
      ...reports.map(
        (r, idx) =>
          `${idx + 1}. [${r.id}] ${r.title} (${r.framework}) | Period: ${r.period} | Status: ${r.status} | Generated: ${r.generatedAt} | Author: ${r.author}`,
      ),
      ``,
      `=== 3. LATEST AI BRAIN EXECUTIVE SYNTHESIS ===`,
      chatHistory.filter((t) => t.role === "assistant").slice(-1)[0]?.content ??
      "Run an AI Brain query to include live conversational analysis.",
    ].join("\n");

    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sparrowx-admin-ai-brain-all-users-report-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    emitEngineToast("Downloaded Admin AI Brain Multi-User & Compliance Report.");
  };

  const latestAssistantTurns = chatHistory.slice(-6);

  return (
    <section className="overflow-hidden rounded-xl border border-white/[0.1] bg-[#050505] p-5">
      {/* Header Bar */}
      <div className="flex flex-col justify-between gap-4 border-b border-border/80 pb-4 lg:flex-row lg:items-center">
        <div>
          <p className="mb-1.5 font-mono text-[11px] uppercase tracking-[0.12em] text-zinc-400">
            Master Admin AI Brain · {tenants.length} User Dashboards · {reports.length} Reports Connected
          </p>
          <h2 className="text-lg font-bold text-foreground sm:text-xl">
            Ask SparrowX AI Brain About Any User Dashboard, Tenant Posture, or Compliance Report
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Your SparrowX AI Brain has live read/analyze access to all{" "}
            <strong className="text-foreground">{tenants.length} client user dashboards</strong>,{" "}
            <strong className="text-foreground">
              {reports.length} security & compliance reports
            </strong>
            , <strong className="text-foreground">{incidents.length} SOC incidents</strong>, and{" "}
            <strong className="text-foreground">{auditLogs.length} audit events</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select SparrowX AI Brain Engine Mode"
            value="sparrowx-carbon-medium"
            onChange={(e) => handleModelChange(e.target.value as SparrowxBrainModel)}
            className="h-9 rounded-lg border border-border bg-background px-3 font-mono text-xs text-foreground outline-none focus:border-primary"
          >
            <option value="sparrowx-carbon-medium">SparrowX AI Carbon (Medium)</option>
          </select>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleExportMultiUserReport}
            className="h-9 gap-1.5 text-xs"
          >
            <Download className="size-3.5 text-primary" />
            Export All-Users AI Report
          </Button>

          {onEnforceGlobalAutoBlock && (
            <Button
              type="button"
              size="sm"
              onClick={async () => {
                await onEnforceGlobalAutoBlock(getLearnedThreatPatterns().length);
                emitEngineToast(
                  "Admin AI Brain enforced learned threat signatures across all user dashboards.",
                );
              }}
              className="h-9 gap-1.5 bg-primary text-xs font-semibold text-primary-foreground"
            >
              <ShieldCheck className="size-3.5" />
              Auto-Shield All Users
            </Button>
          )}
        </div>
      </div>

      {/* User / Tenant Scope Selector + Live User Dashboards Strip */}
      <div className="mt-4 grid gap-4 lg:grid-cols-12">
        <div className="flex flex-col gap-3 lg:col-span-5">
          <div className="flex items-center justify-between">
            <label
              htmlFor="admin-brain-user-select"
              className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
            >
              1. Inspect User Dashboard Scope
            </label>
            <span className="font-mono text-[11px] text-primary">
              {verifiedCount}/{tenants.length} Verified
            </span>
          </div>

          <select
            id="admin-brain-user-select"
            value={selectedTenantId}
            onChange={(e) => setSelectedTenantId(e.target.value)}
            className="h-10 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground outline-none focus:border-primary"
          >
            <option value="ALL">
              🌐 All Users & Client Dashboards ({tenants.length} Workspaces + {reports.length}{" "}
              Reports)
            </option>
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>
                👤 {t.name} ({t.contactEmail}) · {t.primaryDomain} [{t.planTier} ·{" "}
                {t.sdkVerified ? "SDK Verified" : "Unverified"}]
              </option>
            ))}
          </select>

          {/* Focused User or All-Users Quick Cards */}
          <div className="max-h-52 space-y-2 overflow-y-auto pr-1">
            {(focusedTenant ? [focusedTenant] : tenants).map((t) => (
              <div
                key={t.id}
                className={`flex flex-col gap-2 rounded-lg border p-3 transition-colors ${selectedTenantId === t.id
                    ? "border-primary/60 bg-primary/10"
                    : "border-border/80 bg-background/60 hover:border-primary/40"
                  }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-foreground">
                        {t.name}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${t.sdkVerified
                            ? "bg-emerald-500/15 text-emerald-400"
                            : "bg-amber-500/15 text-amber-400"
                          }`}
                      >
                        {t.sdkVerified ? "Verified" : "Unverified"}
                      </span>
                      <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {t.planTier}
                      </span>
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                      {t.contactEmail} · {t.primaryDomain}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTenantId(t.id);
                        void askAdminBrain(
                          `Analyze ${t.name}'s user dashboard (${t.primaryDomain}, contact: ${t.contactEmail}). Report their SDK verification status, blocked threats (${t.blockedThreats}), quota usage (${t.quotaUsedPct}%), active security modules, and what actions we should take to protect them.`,
                          t.id,
                        );
                      }}
                      className="rounded border border-primary/40 bg-primary/15 px-2 py-1 text-[10px] font-semibold text-primary hover:bg-primary/25"
                    >
                      Ask AI
                    </button>
                    <button
                      type="button"
                      onClick={() => onPreviewClientPortal(t.id)}
                      className="rounded border border-border bg-card px-2 py-1 text-[10px] font-medium text-foreground hover:border-primary/40"
                      title="Open this user's live dashboard"
                    >
                      Open Portal
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 border-t border-border/60 pt-1.5 font-mono text-[10px] text-muted-foreground">
                  <span>
                    Blocked: <strong className="text-foreground">{t.blockedThreats}</strong>
                  </span>
                  <span>
                    Traffic: <strong className="text-foreground">{t.requestsPerMin}/m</strong>
                  </span>
                  <span>
                    Quota: <strong className="text-foreground">{t.quotaUsedPct}%</strong>
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Connected Compliance & Executive Reports List */}
          {reports.length > 0 && (
            <div className="rounded-lg border border-border/80 bg-background/60 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  2. Connected Security & Compliance Reports ({reports.length})
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void askAdminBrain(
                      `Review all ${reports.length} compliance and executive security reports (${reports.map((r) => r.title).join(", ")}) alongside all ${tenants.length} user dashboards. Summarize key compliance findings, readiness gaps, and executive recommendations.`,
                    )
                  }
                  className="text-[11px] font-semibold text-primary hover:underline"
                >
                  Audit All Reports →
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {reports.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() =>
                      void askAdminBrain(
                        `Analyze report "${r.title}" [${r.framework}, Period: ${r.period}, Status: ${r.status}] generated by ${r.author} and cross-reference it with our ${tenants.length} client user dashboards and open incidents.`,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-left text-[11px] text-foreground transition-colors hover:border-primary/50 hover:bg-primary/10"
                  >
                    <FileSearch className="size-3 text-primary" />
                    <span className="truncate max-w-[180px] font-medium">{r.title}</span>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      ({r.framework})
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Live Admin AI Brain Chat Thread & Prompt Bar */}
        <div className="flex flex-col justify-between rounded-xl border border-border bg-background/80 p-4 lg:col-span-7">
          <div>
            {/* Quick Admin Prompt Presets with High-Tech Cyber Emblems */}
            <div className="mb-3 flex flex-wrap gap-1.5">
              {[
                {
                  variant: "chart" as CyberEmblemVariant,
                  label: "Summarize All Users' Dashboards",
                  prompt:
                    "Give me a complete executive briefing of all user dashboards, including each user's domain, plan tier, SDK verification status, blocked threats, quota usage, and any workspaces that need immediate attention.",
                },
                {
                  variant: "audit" as CyberEmblemVariant,
                  label: "Audit All Compliance Reports",
                  prompt:
                    "Inspect all generated compliance and executive reports (SOC 2 Type II, ISO 27001, NIST CSF, Executive Summary) and cross-reference them with live user dashboard telemetry and open vulnerabilities.",
                },
                {
                  variant: "warning" as CyberEmblemVariant,
                  label: "Find Unverified or At-Risk Users",
                  prompt:
                    "Which user dashboards currently have unverified SDKs, paused AI guardrails, lockdown state, or high quota utilization? Tell me how to remediate each one.",
                },
                {
                  variant: "shield-alert" as CyberEmblemVariant,
                  label: "Predict & Block Threats Across All Users",
                  prompt:
                    "Correlate all open SOC incidents, unblocked threat indicators, and CVEs across all client user dashboards and generate zero-trust WAF & AI guardrail rules to block future problems.",
                },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={isThinking}
                  onClick={() => void askAdminBrain(preset.prompt)}
                  className="flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-foreground transition-all hover:border-primary hover:bg-primary/20 disabled:opacity-50"
                >
                  <CyberEmblem variant={preset.variant} size="sm" className="size-4 p-0.5 rounded-sm" />
                  <span>{preset.label}</span>
                </button>
              ))}
            </div>

            {/* Conversation Stream */}
            <div className="max-h-80 min-h-[220px] space-y-3 overflow-y-auto rounded-lg border border-border/70 bg-card/60 p-3">
              {latestAssistantTurns.length === 0 ? (
                <div className="flex h-48 flex-col items-center justify-center text-center">
                  <Brain className="mb-2 size-7 text-primary" />
                  <div className="text-sm font-semibold text-foreground">
                    Admin Master AI Brain Ready
                  </div>
                  <p className="mt-1 max-w-md text-xs text-muted-foreground">
                    Select any user workspace on the left or click a preset above to talk with
                    SparrowX AI about all user dashboards, SDK verification states, blocked threats,
                    and compliance reports.
                  </p>
                </div>
              ) : (
                latestAssistantTurns.map((turn) => (
                  <div
                    key={turn.id}
                    className={`rounded-lg border p-3 text-xs leading-relaxed ${turn.role === "user"
                        ? "ml-6 border-primary/40 bg-primary/10 text-foreground"
                        : "mr-2 border-border bg-background/90 text-foreground"
                      }`}
                  >
                    <div className="mb-1 flex items-center justify-between text-[10px] text-muted-foreground">
                      <span className="font-semibold uppercase text-primary">
                        {turn.role === "user"
                          ? `Admin Operator ${focusedTenant ? `(Scope: ${focusedTenant.name})` : "(Global Scope)"}`
                          : `SparrowX AI Brain (${turn.modelUsed ? "Autonomous Core" : "Security Engine"})`}
                      </span>
                      <span className="font-mono">{turn.timestamp}</span>
                    </div>
                    <div className="whitespace-pre-wrap font-sans text-xs">{turn.content}</div>
                  </div>
                ))
              )}

              {isThinking && (
                <div className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 p-3 text-xs text-primary">
                  <RefreshCw className="size-3.5 animate-spin" />
                  <span>
                    SparrowX AI Brain is inspecting all {tenants.length} user
                    dashboards and {reports.length} compliance reports...
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Chat Input Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void askAdminBrain(promptInput);
            }}
            className="mt-3 flex flex-col sm:flex-row gap-2"
          >
            <input
              type="text"
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              placeholder={
                focusedTenant
                  ? `Ask AI Brain about ${focusedTenant.name}'s dashboard (${focusedTenant.primaryDomain}) or reports...`
                  : `Ask AI Brain about any user's dashboard, blocked threats, SDK status, or compliance report...`
              }
              className="h-11 sm:h-10 flex-1 rounded-lg border border-border bg-card px-3.5 text-xs text-foreground outline-none focus:border-primary"
            />
            <Button
              type="submit"
              disabled={isThinking || !promptInput.trim()}
              className="h-11 sm:h-10 gap-1.5 bg-primary px-4 text-xs font-semibold text-primary-foreground shrink-0"
            >
              <Brain className="size-3.5" />
              {isThinking ? "Analyzing..." : "Ask AI Brain"}
            </Button>
          </form>
        </div>
      </div>
    </section>
  );
}

export function AdminPortalView({
  activeNav,
  tenants,
  auditLogs,
  reports = [],
  incidents = [],
  vulnerabilities = [],
  assets = [],
  protectedServices = [],
  threatIndicators = [],
  onEnforceGlobalAutoBlock,
  onCreateTenant,
  onToggleTenantModule,
  onToggleTenantLockdown,
  onRotateTenantKey,
  onDeleteTenant,
  onPreviewClientPortal,
  onSelectAdminNav,
  staffMfaEnforced,
  setStaffMfaEnforced,
  jitTenantApproval,
  setJitTenantApproval,
  ipAllowlistStrict,
  setIpAllowlistStrict,
  onRecordAudit,
  isAdmin = true,
}: {
  activeNav: string;
  tenants: ClientTenant[];
  auditLogs: AuditLogEntry[];
  reports?: ReportItem[] | undefined;
  incidents?: Incident[] | undefined;
  vulnerabilities?: Vulnerability[] | undefined;
  assets?: Asset[] | undefined;
  protectedServices?: ProtectedService[] | undefined;
  threatIndicators?: ThreatIndicator[] | undefined;
  onEnforceGlobalAutoBlock?: ((learnedCount: number) => Promise<void> | void) | undefined;
  onCreateTenant: (input: {
    name: string;
    contactEmail: string;
    primaryDomain: string;
    planTier: PlanTier;
    enabledModules: ServiceModuleId[];
  }) => Promise<void>;
  onToggleTenantModule: (tenantId: string, moduleId: ServiceModuleId) => Promise<void>;
  onToggleTenantLockdown: (tenantId: string) => Promise<void>;
  onRotateTenantKey: (tenantId: string) => Promise<void>;
  onDeleteTenant: (tenantId: string) => Promise<void>;
  onPreviewClientPortal: (tenantId: string) => void;
  onSelectAdminNav?: ((nav: string) => void) | undefined;
  staffMfaEnforced: boolean;
  setStaffMfaEnforced: (v: boolean) => void;
  jitTenantApproval: boolean;
  setJitTenantApproval: (v: boolean) => void;
  ipAllowlistStrict: boolean;
  setIpAllowlistStrict: (v: boolean) => void;
  onRecordAudit: (
    action: string,
    target: string,
    severity?: AuditLogEntry["severity"],
  ) => Promise<void>;
  isAdmin?: boolean;
}) {
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newDomain, setNewDomain] = useState("");
  const [newTier, setNewTier] = useState<PlanTier>("Enterprise");
  const [newModules, setNewModules] = useState<ServiceModuleId[]>(["web_security", "ai_shield"]);
  const [showAdminPaymentModal, setShowAdminPaymentModal] = useState(false);
  const [adminPaymentCredits, setAdminPaymentCredits] = useState<number | undefined>(undefined);
  const [adminCreditBalance, setAdminCreditBalance] = useState<number>(() =>
    getStoredCreditBalance(),
  );
  const [adminActionBusy, setAdminActionBusy] = useState<string | null>(null);

  const toggleNewMod = (id: ServiceModuleId) => {
    setNewModules((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((m) => m !== id) : prev) : [...prev, id],
    );
  };

  const handleQuickProvision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newEmail.trim() || !newDomain.trim() || adminActionBusy) return;
    setAdminActionBusy("provision-tenant");
    try {
      await onCreateTenant({
        name: newName.trim(),
        contactEmail: newEmail.trim(),
        primaryDomain: newDomain.trim(),
        planTier: newTier,
        enabledModules: newModules,
      });
      setNewName("");
      setNewEmail("");
      setNewDomain("");
    } catch (err) {
      emitEngineToast(err instanceof Error ? err.message : "Failed to provision client tenant.");
    } finally {
      setAdminActionBusy(null);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-5 overflow-x-hidden">
      {/* Compact Admin Master Quick-Switch Command Bar */}
      <nav
        aria-label="Admin Master Tools"
        className="flex items-center gap-1.5 overflow-x-auto max-w-full rounded-xl border border-white/[0.08] bg-[#050505] p-1.5"
      >
        {[
          { nav: "Members & Clients", label: "Clients & Members" },
          { nav: "Services & Orders", label: "Services" },
          { nav: "Invoices & Gateways", label: "Invoices" },
          { nav: "Support Inbox", label: "Tickets" },
          { nav: "Coins & Users", label: "Coins" },
          { nav: "Promo Codes", label: "Promos" },
          { nav: "Free Hosting & Nodes", label: "Free Hosting" },
          { nav: "Ptero Security Audit", label: "Game Security Auditor" },
          { nav: "Client Subscriptions", label: "Overview & Tenants" },
          { nav: "Performance & Kill-Switch", label: "Kill-Switch" },
          { nav: "Access Control & Audit", label: "Audit Log" },
        ].map(({ nav, label }) => {
          const isActive = activeNav === nav;
          return (
            <button
              key={nav}
              type="button"
              onClick={() => onSelectAdminNav?.(nav)}
              className={`shrink-0 whitespace-nowrap min-h-[44px] sm:min-h-0 rounded-lg px-3 py-2 sm:py-1.5 text-xs font-medium transition-colors cursor-pointer ${isActive
                  ? "bg-sky-500 text-black font-semibold"
                  : "text-zinc-400 hover:bg-white/[0.06] hover:text-white"
                }`}
            >
              {label}
            </button>
          );
        })}
        <a
          href="/infra/configure"
          className="shrink-0 whitespace-nowrap min-h-[44px] sm:min-h-0 rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-3 py-2 sm:py-1.5 text-xs font-medium text-zinc-200 hover:border-white/25 hover:text-white inline-flex items-center gap-1.5 transition-colors"
        >
          <Server className="size-3.5 text-sky-400" aria-hidden="true" />
          <span>Infra Setup / IP Pool</span>
          <ArrowUpRight className="size-3.5 text-zinc-400" aria-hidden="true" />
        </a>
        {isAdmin && (
          <a
            href={getNetsecSsoUrl({ autoSso: true })}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 whitespace-nowrap min-h-[44px] sm:min-h-0 rounded-lg border border-white/[0.08] bg-[#000000] px-3 py-2 sm:py-1.5 text-xs font-medium text-zinc-100 hover:border-white/25 hover:text-white inline-flex items-center gap-1.5 transition-colors"
          >
            <Shield className="size-3.5 text-emerald-400" aria-hidden="true" />
            <span>NetSec Admin</span>
            <ArrowUpRight className="size-3.5 text-zinc-400" aria-hidden="true" />
          </a>
        )}
      </nav>

      {/* AI Brain Console — strictly scoped to its own nav tab so it never clutters real admin tools */}
      {activeNav === "SparrowX AI Brain" && (
        <AdminMasterAiBrainConsole
          activeNav={activeNav}
          tenants={tenants}
          reports={reports}
          incidents={incidents}
          vulnerabilities={vulnerabilities}
          assets={assets}
          protectedServices={protectedServices}
          threatIndicators={threatIndicators}
          auditLogs={auditLogs}
          onPreviewClientPortal={onPreviewClientPortal}
          onEnforceGlobalAutoBlock={onEnforceGlobalAutoBlock}
          onRecordAudit={onRecordAudit}
        />
      )}

      {/* 1.5 PAYMENTER ADMIN CONSOLE: MEMBERS, SERVICES, INVOICES, GATEWAYS & TICKETS */}
      {activeNav === "Members & Clients" && <AdminBillingConsole initialSection="members" />}
      {activeNav === "Services & Orders" && <AdminBillingConsole initialSection="services" />}
      {activeNav === "Invoices & Gateways" && <AdminBillingConsole initialSection="invoices" />}
      {activeNav === "Support Inbox" && <AdminBillingConsole initialSection="tickets" />}

      {/* 1.5 COINS & USERS WALLET MANAGER */}
      {activeNav === "Coins & Users" && <AdminCoinsManager />}

      {/* 1.6 FREE HOSTING & NODE POOL MANAGER */}
      {activeNav === "Free Hosting & Nodes" && <AdminFreeHostingManager />}

      {/* 1.7 PROMO CODES STUDIO */}
      {activeNav === "Promo Codes" && <AdminPromoManager />}

      {/* 1.8 PTERODACTYL REAL-TIME SECURITY AUDIT & AUTO-BAN */}
      {activeNav === "Ptero Security Audit" && <AdminPteroSecurityAuditor />}

      {/* 1. CLIENT SUBSCRIPTIONS & DYNAMIC MODULE CONTROL */}
      {activeNav === "Client Subscriptions" && (
        <>
          <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase text-primary">
                <img
                  src="/sparrowx-logo.png"
                  alt="SparrowX Logo"
                  width={16}
                  height={16}
                  className="size-4 object-contain inline-block shrink-0"
                />
                SparrowX Master Subscription & Tenant Control
              </div>
              <h1 className="text-2xl font-semibold text-foreground sm:text-[28px]">
                Client subscriptions & service modules
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                Provision client tenants, manage subscription tiers, and control which service
                modules appear in each client’s dynamic dashboard.
              </p>
            </div>
          </section>

          <AdminRevenueAndOutreachEngine
            onOpenPaymentModal={(needed) => {
              setAdminPaymentCredits(needed);
              setShowAdminPaymentModal(true);
            }}
            onConvertProspectToTenant={onCreateTenant}
            showToast={(msg) => emitEngineToast(msg)}
          />

          <SystemReadinessMatrix title="Platform Configuration & Integration Status" />

          <form
            className="flex flex-col gap-3 border border-border bg-card p-5"
            onSubmit={handleQuickProvision}
          >
            <div className="text-xs font-semibold uppercase text-muted-foreground">
              Provision New Client Tenant
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <input
                aria-label="Client organization name"
                className="h-11 sm:h-9 rounded-md border border-border bg-background px-3 text-sm text-foreground outline-none"
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Client name (e.g. Acme Corp)"
                required
                value={newName}
              />
              <input
                aria-label="Client contact email"
                className="h-11 sm:h-9 rounded-md border border-border bg-background px-3 text-sm text-foreground outline-none"
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="secops@yourcompany.com"
                required
                type="email"
                value={newEmail}
              />
              <input
                aria-label="Primary domain or URI"
                className="h-11 sm:h-9 rounded-md border border-border bg-background px-3 text-sm text-foreground outline-none"
                onChange={(e) => setNewDomain(e.target.value)}
                placeholder="https://app.yourcompany.com"
                required
                value={newDomain}
              />
              <select
                aria-label="Subscription tier"
                className="h-11 sm:h-9 rounded-md border border-border bg-background px-3 text-xs text-foreground outline-none"
                onChange={(e) => setNewTier(e.target.value as PlanTier)}
                value={newTier}
              >
                <option value="Starter">Starter Tier</option>
                <option value="Growth">Growth Tier</option>
                <option value="Enterprise">Enterprise Tier</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">Subscribed Modules:</span>
                {SERVICE_MODULES.map((m) => {
                  const active = newModules.includes(m.id);
                  return (
                    <button
                      className={`rounded-sm border px-2.5 py-1 text-xs font-medium transition-colors ${active
                          ? "border-primary bg-primary/15 text-primary"
                          : "border-border bg-background text-muted-foreground"
                        }`}
                      key={m.id}
                      onClick={() => toggleNewMod(m.id)}
                      type="button"
                    >
                      {active ? "✓ " : "+ "}
                      {m.shortLabel}
                    </button>
                  );
                })}
              </div>
              <Button size="sm" type="submit" disabled={adminActionBusy === "provision-tenant"}>
                <Plus className="size-3.5" /> {adminActionBusy === "provision-tenant" ? "Provisioning..." : "Provision Client Tenant"}
              </Button>
            </div>
          </form>

          {tenants.length > 0 ? (
            <section className="grid gap-4">
              {tenants.map((tenant) => (
                <article className="border border-border bg-card p-5" key={tenant.id}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold">{tenant.name}</h2>
                        <span className="font-mono text-xs text-muted-foreground">
                          ({tenant.id})
                        </span>
                        <span className="rounded-sm border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                          {tenant.planTier}
                        </span>
                        <span
                          className={`rounded-sm border px-2 py-0.5 text-[10px] font-semibold ${tenant.status === "Active"
                              ? "border-success/30 bg-success/10 text-success"
                              : "border-destructive/30 bg-destructive/10 text-destructive"
                            }`}
                        >
                          {tenant.status}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {tenant.contactEmail} · Target:{" "}
                        <code className="text-foreground">{tenant.primaryDomain}</code>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        className="h-8 px-3 text-xs"
                        onClick={() => onPreviewClientPortal(tenant.id)}
                        size="sm"
                        variant="secondary"
                      >
                        <Eye className="size-3.5" /> Inspect Tenant Console & SDK
                      </Button>
                      <Button
                        aria-label={`Delete ${tenant.name}`}
                        className="size-8 text-muted-foreground hover:text-destructive"
                        disabled={adminActionBusy !== null}
                        onClick={async () => {
                          if (!window.confirm(`Permanently delete tenant "${tenant.name}" (${tenant.primaryDomain})? This cannot be undone.`)) return;
                          setAdminActionBusy(`del-${tenant.id}`);
                          try {
                            await onDeleteTenant(tenant.id);
                          } finally {
                            setAdminActionBusy(null);
                          }
                        }}
                        size="icon"
                        variant="ghost"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </div>

                  <div className="mt-4 border-t border-border pt-4">
                    <div className="text-xs font-medium text-muted-foreground">
                      Active Dashboard Modules for {tenant.name} (Click to enable/disable in client
                      portal):
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {SERVICE_MODULES.map((mod) => {
                        const enabled = tenant.enabledModules.includes(mod.id);
                        return (
                          <Button
                            className="h-8 px-3 text-xs"
                            key={mod.id}
                            onClick={() => onToggleTenantModule(tenant.id, mod.id)}
                            size="sm"
                            variant={enabled ? "default" : "outline"}
                          >
                            {enabled && <Check className="size-3.5" />}
                            {mod.shortLabel}
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                </article>
              ))}
            </section>
          ) : (
            <section className="border border-border bg-card px-6 py-12 text-center">
              <Users className="mx-auto size-6 text-primary" />
              <h2 className="mt-3 text-sm font-semibold">No client tenants provisioned yet</h2>
              <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
                Use the form above or switch to the Client Portal to test automated self-onboarding.
              </p>
            </section>
          )}
        </>
      )}

      {/* 2. TENANT PERFORMANCE & KILL-SWITCH */}
      {activeNav === "Performance & Kill-Switch" && (
        <>
          <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase text-info">
                <Activity className="size-3.5" />
                Platform SLA & Telemetry Statistics
              </div>
              <h1 className="text-2xl font-semibold text-foreground sm:text-[28px]">
                Tenant performance & emergency lockdown
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                Monitor per-client ingestion volume, edge inspection latency, quota consumption, and
                API key kill-switches.
              </p>
            </div>
          </section>

          {tenants.length > 0 ? (
            <section className="grid gap-4 lg:grid-cols-2">
              {tenants.map((tenant) => (
                <article
                  className="flex flex-col justify-between border border-border bg-card p-5"
                  key={tenant.id}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-base font-semibold">{tenant.name}</h2>
                      <span
                        className={`rounded-sm border px-2 py-0.5 text-[10px] font-semibold ${tenant.status === "Active"
                            ? "border-success/30 bg-success/10 text-success"
                            : "border-destructive/30 bg-destructive/10 text-destructive"
                          }`}
                      >
                        {tenant.status}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                      {tenant.primaryDomain}
                    </p>

                    <div className="mt-4 grid grid-cols-3 gap-2 border-y border-border py-3 text-xs">
                      <div>
                        <div className="text-[10px] text-muted-foreground">Edge Latency</div>
                        <div className="mt-0.5 font-display text-sm font-semibold text-success">
                          {tenant.avgLatencyMs} ms
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-muted-foreground">Threats Blocked</div>
                        <div className="mt-0.5 font-display text-sm font-semibold text-primary">
                          {tenant.blockedThreats}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-muted-foreground">SDK Status</div>
                        <div className="mt-0.5 text-xs font-medium">
                          {tenant.sdkVerified ? "Verified Live" : "Awaiting Ping"}
                        </div>
                      </div>
                    </div>

                    <div className="mt-4">
                      <div className="flex justify-between text-xs">
                        <span className="text-muted-foreground">
                          Plan Quota Usage ({tenant.planTier})
                        </span>
                        <span className="font-semibold">{tenant.quotaUsedPct}%</span>
                      </div>
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-secondary">
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{ width: `${Math.min(100, tenant.quotaUsedPct)}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
                    <Button
                      className="h-8 px-3 text-xs"
                      disabled={adminActionBusy !== null}
                      onClick={async () => {
                        setAdminActionBusy(`rot-${tenant.id}`);
                        try {
                          await onRotateTenantKey(tenant.id);
                        } finally {
                          setAdminActionBusy(null);
                        }
                      }}
                      size="sm"
                      variant="outline"
                    >
                      <RefreshCw className={`size-3.5 ${adminActionBusy === `rot-${tenant.id}` ? "animate-spin" : ""}`} /> Rotate API Key
                    </Button>
                    <Button
                      className="h-8 px-3 text-xs"
                      disabled={adminActionBusy !== null}
                      onClick={async () => {
                        if (
                          tenant.status !== "Lockdown" &&
                          !window.confirm(`Activate Emergency Kill-Switch for "${tenant.name}"? All live traffic & API calls will be blocked immediately.`)
                        ) {
                          return;
                        }
                        setAdminActionBusy(`lock-${tenant.id}`);
                        try {
                          await onToggleTenantLockdown(tenant.id);
                        } finally {
                          setAdminActionBusy(null);
                        }
                      }}
                      size="sm"
                      variant={tenant.status === "Lockdown" ? "secondary" : "destructive"}
                    >
                      <LockKeyhole className="size-3.5" />{" "}
                      {tenant.status === "Lockdown" ? "Lift Lockdown" : "Emergency Kill-Switch"}
                    </Button>
                  </div>
                </article>
              ))}
            </section>
          ) : (
            <section className="border border-border bg-card px-6 py-12 text-center">
              <Activity className="mx-auto size-6 text-muted-foreground" />
              <p className="mt-3 text-sm font-medium">No active tenant telemetry</p>
            </section>
          )}
        </>
      )}

      {/* 3. INTERNAL ACCESS CONTROL & STAFF AUDIT LOG (OUR-SIDE SECURITY) */}
      {activeNav === "Access Control & Audit" && (
        <>
          <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase text-success">
                <LockKeyhole className="size-3.5" />
                SparrowX Internal Security & Governance
              </div>
              <h1 className="text-2xl font-semibold text-foreground sm:text-[28px]">
                Access control & immutable audit log
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                Protect our own operations side first—enforce strict staff access controls and audit
                every action across client tenants.
              </p>
            </div>
          </section>

          <section className="grid gap-3 sm:grid-cols-3">
            <div className="border border-border bg-card p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Hardware FIDO2 / WebAuthn MFA</span>
                <Button
                  className="h-7 px-2.5 text-xs"
                  onClick={() => {
                    const next = !staffMfaEnforced;
                    setStaffMfaEnforced(next);
                    void onRecordAudit(
                      `Hardware WebAuthn MFA ${next ? "enforced" : "relaxed"} for SparrowX staff`,
                      "Internal Security Policy",
                      next ? "Info" : "Warning",
                    );
                  }}
                  size="sm"
                  variant={staffMfaEnforced ? "default" : "outline"}
                >
                  {staffMfaEnforced ? "Enforced" : "Optional"}
                </Button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Requires hardware security keys before any staff member can view or modify client
                subscriptions.
              </p>
            </div>

            <div className="border border-border bg-card p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Just-In-Time (JIT) Tenant Access</span>
                <Button
                  className="h-7 px-2.5 text-xs"
                  onClick={() => {
                    const next = !jitTenantApproval;
                    setJitTenantApproval(next);
                    void onRecordAudit(
                      `JIT Tenant Access ${next ? "enabled" : "disabled"}`,
                      "Internal Security Policy",
                      "Info",
                    );
                  }}
                  size="sm"
                  variant={jitTenantApproval ? "default" : "outline"}
                >
                  {jitTenantApproval ? "Active" : "Disabled"}
                </Button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Automatically expires staff access tokens to client workspaces after 30 minutes.
              </p>
            </div>

            <div className="border border-border bg-card p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Strict SOC IP Allowlisting</span>
                <Button
                  className="h-7 px-2.5 text-xs"
                  onClick={() => {
                    const next = !ipAllowlistStrict;
                    setIpAllowlistStrict(next);
                    void onRecordAudit(
                      `SOC IP Allowlist ${next ? "locked to VPN CIDR" : "opened"}`,
                      "Internal Security Policy",
                      next ? "Info" : "Warning",
                    );
                  }}
                  size="sm"
                  variant={ipAllowlistStrict ? "default" : "outline"}
                >
                  {ipAllowlistStrict ? "Locked" : "Open"}
                </Button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Restricts SparrowX Admin Command Center actions to verified corporate VPN CIDRs.
              </p>
            </div>
          </section>

          <section className="border border-border bg-card">
            <div className="border-b border-border px-5 py-4">
              <h2 className="text-base font-semibold">Immutable Staff & Automation Audit Trail</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Every onboarding event, module change, API key rotation, and kill-switch action is
                recorded below.
              </p>
            </div>
            <div className="divide-y divide-border">
              {auditLogs.length > 0 ? (
                auditLogs.map((log) => (
                  <div
                    className="flex flex-col justify-between gap-2 px-5 py-3.5 text-xs sm:flex-row sm:items-center"
                    key={log.id}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold ${log.severity === "Critical"
                            ? "border-destructive/30 bg-destructive/10 text-destructive"
                            : log.severity === "Warning"
                              ? "border-warning/30 bg-warning/10 text-warning"
                              : "border-info/30 bg-info/10 text-info"
                          }`}
                      >
                        {log.severity}
                      </span>
                      <span className="font-medium text-foreground">{log.action}</span>
                      <span className="text-muted-foreground">· Target: {log.target}</span>
                    </div>
                    <div className="text-muted-foreground">
                      {log.actor} ({log.role}) · {log.timestamp}
                    </div>
                  </div>
                ))
              ) : (
                <div className="px-5 py-10 text-center text-xs text-muted-foreground">
                  No audit events recorded yet. Provision a client or toggle a security control to
                  see live audit logging.
                </div>
              )}
            </div>
          </section>
        </>
      )}

      {showAdminPaymentModal && (
        <PaymentGatewayModal
          currentBalance={adminCreditBalance}
          neededCredits={adminPaymentCredits}
          tenantName="SparrowX Master SOC"
          onClose={() => {
            setShowAdminPaymentModal(false);
            setAdminPaymentCredits(undefined);
          }}
          onCreditsAdded={(newBal) => {
            setAdminCreditBalance(newBal);
            saveStoredCreditBalance(newBal);
          }}
          showToast={(msg) => emitEngineToast(msg)}
        />
      )}
    </div>
  );
}

export function PortalLoginScreen({
  tenants,
  backendSource,
  onUserAuthenticated,
  onRegisterAndLoginUser,
}: {
  tenants: ClientTenant[];
  backendSource: "supabase" | "offline";
  onUserAuthenticated: (user: AppUser) => void;
  onRegisterAndLoginUser: (input: {
    fullName: string;
    email: string;
    password: string;
    orgName: string;
    primaryDomain: string;
    planTier: PlanTier;
    enabledModules: ServiceModuleId[];
  }) => Promise<{ error?: string }>;
}) {
  const [viewStage, setViewStage] = useState<"landing" | "auth">("landing");
  const [mode, setMode] = useState<"signin" | "signup">("signin");

  // Sign-In fields
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [showForgotNotice, setShowForgotNotice] = useState(false);

  // Sign-Up / Client Self-Onboarding fields
  const [fullName, setFullName] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [primaryDomain, setPrimaryDomain] = useState("");
  const [planTier, setPlanTier] = useState<PlanTier>("Growth");
  const [selectedModules, setSelectedModules] = useState<ServiceModuleId[]>([
    "web_security",
    "ai_shield",
  ]);
  const [isSigningUp, setIsSigningUp] = useState(false);
  const [signupError, setSignupError] = useState("");

  // Instant Landing Page Checkout & Payment Gateway State
  const [showLandingPaymentModal, setShowLandingPaymentModal] = useState(false);
  const [landingNeededCredits, setLandingNeededCredits] = useState<number | undefined>(500);
  const [landingPaymentLabel, setLandingPaymentLabel] = useState<string>("SparrowX Builder Shield");
  const [landingCreditBalance, setLandingCreditBalance] = useState<number>(() =>
    getStoredCreditBalance(),
  );

  // Floating Island Navbar & Active Scrollspy State
  const [scrolled, setScrolled] = useState(false);
  const [activeSection, setActiveSection] = useState("free-scanner");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Auto-hydrate verified Google / Master SSO cookie if already signed in
  useEffect(() => {
    let active = true;
    void fetchMasterSsoUser().then((sso) => {
      if (!active || !sso?.email) return;
      onUserAuthenticated({
        id: sso.id,
        email: sso.email,
        password: "",
        fullName: sso.fullName || sso.email.split("@")[0] || "Operator",
        admin: sso.role === "admin" ? "yes" : "no",
        tenantId: sso.tenantId,
      });
    });
    return () => {
      active = false;
    };
  }, [onUserAuthenticated]);

  useEffect(() => {
    let rafId = 0;
    const handleScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        setScrolled(window.scrollY > 20);
        const sections = ["free-scanner", "world-threats", "defense-grid", "pricing", "how-it-works"];
        const scrollPos = window.scrollY + 180;
        for (const sId of sections) {
          const el = document.getElementById(sId);
          if (el) {
            const top = el.offsetTop;
            const height = el.offsetHeight;
            if (scrollPos >= top && scrollPos < top + height) {
              setActiveSection(sId);
              break;
            }
          }
        }
      });
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", handleScroll);
    };
  }, []);

  const toggleModule = (id: ServiceModuleId) => {
    setSelectedModules((prev) =>
      prev.includes(id)
        ? prev.length > 1
          ? prev.filter((item) => item !== id)
          : prev
        : [...prev, id],
    );
  };

  const openAuthGateway = (targetMode: "signin" | "signup") => {
    setMode(targetMode);
    setLoginError("");
    setSignupError("");
    setViewStage("auth");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleSignIn = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoginError("");
    setIsSigningIn(true);

    const result = await authenticateAppUserFromBackend(loginEmail.trim(), loginPassword);
    setIsSigningIn(false);

    if (!result.user) {
      setLoginError(
        result.error ??
        "Invalid email or password. Please verify your credentials or create a new account.",
      );
      return;
    }

    // Check emergency lockdown
    if (result.user.admin !== "yes" && result.user.tenantId) {
      const linkedTenant = tenants.find((t) => t.id === result.user?.tenantId);
      if (linkedTenant && linkedTenant.status === "Lockdown") {
        setLoginError(
          `Access Denied: Workspace ${linkedTenant.name} is currently under Emergency Lockdown by SparrowX Security Operations.`,
        );
        return;
      }
    }

    await syncMasterSsoSession({
      email: result.user.email,
      password: loginPassword,
      mode: "signin",
      id: result.user.id,
      fullName: result.user.fullName,
      tenantId: result.user.tenantId,
    });
    await ensureDeveloperConnection({
      id: result.user.id,
      email: result.user.email,
      fullName: result.user.fullName,
      tenantId: result.user.tenantId,
    });
    onUserAuthenticated(result.user);
  };

  const handleSignUp = async (event: React.FormEvent) => {
    event.preventDefault();
    setSignupError("");
    if (!fullName.trim() || !signupEmail.trim() || !signupPassword) {
      setSignupError("Please provide your full name, work email address, and password.");
      return;
    }

    setIsSigningUp(true);
    const result = await onRegisterAndLoginUser({
      fullName: fullName.trim(),
      email: signupEmail.trim().toLowerCase(),
      password: signupPassword,
      orgName: orgName.trim(),
      primaryDomain: primaryDomain.trim(),
      planTier,
      enabledModules: selectedModules,
    });
    setIsSigningUp(false);

    if (result.error) {
      setSignupError(result.error);
    }
  };

  const modulePillars = [
    {
      id: "web_security" as ServiceModuleId,
      shortLabel: "Web & Edge WAF",
      title: "Web & API Edge Shield",
      desc: "Drop-in middleware blocking SQL injections, XSS payloads, SSRF probes, and malformed requests before they hit your application code.",
      badge: "Edge Inspection",
      icon: Globe2,
      accent: "from-orange-500/20 to-amber-500/10 text-orange-400 border-orange-500/30",
      capabilities: [
        "Automated OWASP Top 10 Threat Mitigation",
        "Realtime Packet Inspection",
        "Autonomous Botnet & Scraper Filtering",
      ],
    },
    {
      id: "ai_shield" as ServiceModuleId,
      shortLabel: "AI Agent Guardrails",
      title: "LLM & MCP Tool Firewall",
      desc: "Inspect prompt injections in a live sandbox, prevent system-prompt leakage, and gate dangerous AI agent tool executions.",
      badge: "AI Zero-Trust Sandbox",
      icon: Brain,
      accent: "from-purple-500/20 to-primary/10 text-purple-400 border-purple-500/30",
      capabilities: [
        "Real-Time LLM Prompt Injection & Jailbreak Defense",
        "Sensitive PII & System Secret Redaction",
        "Zero-Trust Guardrails for Autonomous MCP Tool Calls",
      ],
    },
    {
      id: "cloud_security" as ServiceModuleId,
      shortLabel: "SIEM & Firewall Export",
      title: "SIEM, MITRE Hunting & IP Export",
      desc: "Correlate telemetry across endpoints, map adversary TTPs to MITRE ATT&CK, and export 1-click iptables, UFW, or Cloudflare blocklists.",
      badge: "1-Click Rule Exporter",
      icon: Server,
      accent: "from-blue-500/20 to-cyan-500/10 text-blue-400 border-blue-500/30",
      capabilities: [
        "Cross-Endpoint Telemetry & Threat Correlation",
        "Interactive MITRE ATT&CK TTP Mapping",
        "Instant Export to iptables, UFW & Cloud Edge Rules",
      ],
    },
    {
      id: "compliance" as ServiceModuleId,
      shortLabel: "Live Ownership & Proof",
      title: "Live Connection Proof & Compliance",
      desc: "Verify domain ownership via DNS TXT / HTTP tokens, run live end-to-end diagnostic probes, and download cryptographic SOC certificates.",
      badge: "Verified Proof Center",
      icon: FileSearch,
      accent: "from-emerald-500/20 to-teal-500/10 text-emerald-400 border-emerald-500/30",
      capabilities: [
        "Tamper-Proof Cryptographic Ownership Handshake",
        "Automated Security Health & Diagnostic Probes",
        "Investor & Enterprise-Ready SOC Compliance Proofs",
      ],
    },
  ];


  const renderAuthCard = () => (
    <div className="relative w-full">
      <div className="relative rounded-2xl bg-[#0A0A0A] p-6 sm:p-8 border border-white/[0.1]">
        {/* Clean Identity Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#1F1F1F] pb-5">
          <div className="flex items-center gap-3.5">
            <img src="/sparrowx-logo.png" alt="SparrowX Autonomous Cybersecurity Operations Center" width={44} height={44} className="size-11 object-contain shrink-0 drop-shadow-[0_4px_12px_rgba(255,255,255,0.22)]" />
            <div>
              <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-white">
                Welcome to SparrowX
              </h2>
            </div>
          </div>
        </div>

        {/* Google & GitHub OAuth Only */}
        <div className="mt-6 space-y-4">
          <OAuthSignInButtons nextPath="/?google_auth=1" />
        </div>
      </div>
    </div>
  );

  if (viewStage === "auth") {
    return (
      <SparrowxLoginLayout
        profile={LOGIN_SERVICE_PROFILES.master}
        backAction={
          <button
            type="button"
            onClick={() => setViewStage("landing")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:text-white transition-colors cursor-pointer"
          >
            <span>← Back to Landing Page</span>
          </button>
        }
      >
        {renderAuthCard()}
      </SparrowxLoginLayout>
    );
  }

  return (
    <div className="relative min-h-svh w-full bg-black text-white selection:bg-primary/30 selection:text-white overflow-x-clip font-sans">
      {/* Subtle Matrix / Tactical Grid Overlay */}
      <div className="pointer-events-none fixed inset-0 vibe-subtle-grid z-0 opacity-45" />

      {/* Atmospheric Ambient Light Flares */}
      <div className="pointer-events-none fixed -top-48 -left-40 size-[480px] rounded-full bg-primary/15 blur-[160px] z-0" />
      <div className="pointer-events-none fixed top-1/3 -right-48 size-[440px] rounded-full bg-emerald-500/10 blur-[170px] z-0" />
      <div className="pointer-events-none fixed bottom-0 left-1/3 size-[380px] rounded-full bg-blue-500/10 blur-[160px] z-0" />

      {/* Top Fixed Liquid-Glass Cyber-Dock Navigation Bar (Zero Scroll Jitter, Always Follows) */}
      <header className="fixed top-0 left-0 right-0 z-50 w-full py-3 transform-gpu will-change-transform">
        <div className="mx-auto max-w-7xl px-3 sm:px-6">
          <div
            className={`relative flex items-center justify-between gap-3 sm:gap-4 rounded-2xl md:rounded-full border px-4 py-2.5 sm:px-6 backdrop-blur-2xl backdrop-saturate-150 transition-colors duration-300 ${scrolled
                ? "border-white/20 bg-black/55 shadow-[0_16px_48px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(255,255,255,0.22),0_0_24px_rgba(249,115,22,0.12)]"
                : "border-white/15 bg-black/40 shadow-[0_12px_36px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.18)]"
              }`}
          >
            {/* Ambient Top Hairline Shimmer */}
            <div className="pointer-events-none absolute -top-px left-8 right-8 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent" />
            <div className="pointer-events-none absolute -bottom-px left-1/4 right-1/4 h-px bg-gradient-to-r from-transparent via-primary/20 to-transparent" />

            {/* Left Brand Logo */}
            <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setViewStage("landing");
                  setMobileNavOpen(false);
                }}
                className="group flex items-center gap-2.5 text-left focus:outline-none"
              >
                <img
                  src="/sparrowx-logo.png"
                  alt="SparrowX Logo"
                  width={36}
                  height={36}
                  className="size-9 object-contain shrink-0 drop-shadow-[0_4px_12px_rgba(255,255,255,0.22)] group-hover:scale-105 transition-transform duration-200"
                />
                <div className="flex items-center gap-2 whitespace-nowrap">
                  <span className="font-display text-base font-extrabold tracking-tight text-white group-hover:text-zinc-100 transition-colors">
                    sparrow<span className="text-primary group-hover:text-orange-400">x</span>
                  </span>
                </div>
              </button>
            </div>

            {/* Center Quick Navigation Links (Capsule Cyber Dock) */}
            {viewStage === "landing" && (
              <nav className="hidden md:flex items-center gap-1 rounded-full border border-white/10 bg-black/40 px-2 py-1 text-xs font-medium text-zinc-400 backdrop-blur-xl shadow-inner">
                <a
                  href="#free-scanner"
                  onClick={() => setActiveSection("free-scanner")}
                  className={`inline-flex items-center rounded-full px-3 py-1.5 transition-all whitespace-nowrap ${activeSection === "free-scanner"
                      ? "bg-white/10 text-white font-semibold shadow-xs"
                      : "text-zinc-400 hover:text-white hover:bg-white/5"
                    }`}
                >
                  Free Scanner
                </a>

                <a
                  href="#world-threats"
                  onClick={() => setActiveSection("world-threats")}
                  className={`inline-flex items-center rounded-full px-3 py-1.5 transition-all whitespace-nowrap ${activeSection === "world-threats"
                      ? "bg-white/10 text-white font-semibold shadow-xs"
                      : "text-zinc-400 hover:text-white hover:bg-white/5"
                    }`}
                >
                  Threats We Stop
                </a>

                <a
                  href="#defense-grid"
                  onClick={() => setActiveSection("defense-grid")}
                  className={`inline-flex items-center rounded-full px-3 py-1.5 transition-all whitespace-nowrap ${activeSection === "defense-grid"
                      ? "bg-white/10 text-white font-semibold shadow-xs"
                      : "text-zinc-400 hover:text-white hover:bg-white/5"
                    }`}
                >
                  What We Do
                </a>

                <a
                  href="#pricing"
                  onClick={() => setActiveSection("pricing")}
                  className={`inline-flex items-center rounded-full px-3 py-1.5 transition-all whitespace-nowrap ${activeSection === "pricing"
                      ? "bg-white/10 text-white font-semibold shadow-xs"
                      : "text-zinc-400 hover:text-white hover:bg-white/5"
                    }`}
                >
                  Contact Us
                </a>

                <a
                  href="#how-it-works"
                  onClick={() => setActiveSection("how-it-works")}
                  className={`inline-flex items-center rounded-full px-3 py-1.5 transition-all whitespace-nowrap ${activeSection === "how-it-works"
                      ? "bg-white/10 text-white font-semibold shadow-xs"
                      : "text-zinc-400 hover:text-white hover:bg-white/5"
                    }`}
                >
                  Onboarding
                </a>

                <div className="h-4 w-px bg-white/20 mx-1" />

                <a
                  href={isProductionSparrowxHost() ? "https://db.sparrowx.net" : "/db"}
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-mono text-[#3ECF8E] hover:bg-[#3ECF8E]/10 border border-[#3ECF8E]/20 transition-all"
                  title="SparrowX DB - Sovereign BaaS Console (db.sparrowx.net)"
                >
                  <Database className="size-3" />
                  <span>db.sparrowx.net</span>
                </a>


                <a
                  href={isProductionSparrowxHost() ? "https://file.sparrowx.net" : "/drop"}
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-mono text-amber-300 hover:bg-amber-500/10 border border-amber-500/20 transition-all"
                  title="SparrowX Drop - Ephemeral Zero-Disk Share (file.sparrowx.net)"
                >
                  <LockKeyhole className="size-3" />
                  <span>file.sparrowx.net</span>
                </a>

              </nav>
            )}

            {/* Right Action CTAs & Mobile Toggle */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  openAuthGateway("signin");
                }}
                className="hidden sm:inline-flex group items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-3.5 py-1.5 sm:px-4 sm:py-2 text-xs font-semibold text-zinc-200 transition-all hover:border-white/30 hover:bg-white/[0.08] hover:text-white whitespace-nowrap shadow-xs"
              >
                <LockKeyhole className="size-3.5 text-primary group-hover:text-orange-400 group-hover:rotate-[-6deg] transition-transform duration-200" />
                <span>Sign In</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileNavOpen(false);
                  openAuthGateway("signup");
                }}
                className="inline-flex items-center gap-1.5 sm:gap-2 min-h-[40px] sm:min-h-0 rounded-full bg-white px-3 py-1.5 sm:px-5 sm:py-2 text-xs font-bold text-black transition-colors hover:bg-zinc-200 whitespace-nowrap"
              >
                <Shield className="size-3.5 text-black shrink-0" />
                <span>Get Protected</span>
                <ArrowRight className="size-3.5 text-black/80 shrink-0 hidden xs:inline-block sm:inline-block" />
              </button>

              {/* Mobile Menu Hamburger Toggle */}
              {viewStage === "landing" && (
                <button
                  type="button"
                  onClick={() => setMobileNavOpen((prev) => !prev)}
                  className="md:hidden flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-zinc-300 hover:text-white hover:border-white/25 hover:bg-white/[0.1] transition-all"
                  aria-label="Toggle navigation menu"
                >
                  {mobileNavOpen ? <X className="size-4 text-primary" /> : <Menu className="size-4" />}
                </button>
              )}
            </div>
          </div>

          {/* Creative Mobile Dropdown Menu Drawer */}
          {viewStage === "landing" && mobileNavOpen && (
            <div className="md:hidden mt-2 rounded-2xl border border-white/[0.1] bg-[#050505]/95 p-4 backdrop-blur-2xl">
              {/* Live Status Header */}
              <div className="flex items-center justify-between border-b border-white/10 pb-3 mb-3">
                <div className="flex items-center gap-2">
                  <span className="size-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="font-mono text-xs font-bold text-white">SPARROWX CYBER MESH</span>
                </div>
                <span className="font-mono text-[10px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded px-1.5 py-0.5">
                  WAF ACTIVE
                </span>
              </div>

              {/* Links List */}
              <div className="space-y-1">
                <a
                  href="#free-scanner"
                  onClick={() => {
                    setActiveSection("free-scanner");
                    setMobileNavOpen(false);
                  }}
                  className="flex items-center justify-between rounded-xl border border-primary/30 bg-primary/10 px-3.5 py-2.5 text-xs font-semibold text-orange-300 transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <Shield className="size-4 text-primary" />
                    <div>
                      <div>Free Vulnerability Scanner</div>
                      <div className="text-[10px] font-normal text-zinc-400">Instant OWASP & LLM threat probe</div>
                    </div>
                  </div>
                  <span className="rounded-full bg-primary/30 px-2 py-0.5 text-[9px] font-bold uppercase text-primary">
                    Live
                  </span>
                </a>

                <a
                  href="#world-threats"
                  onClick={() => {
                    setActiveSection("world-threats");
                    setMobileNavOpen(false);
                  }}
                  className="flex items-center justify-between rounded-xl px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/5 hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <ShieldAlert className="size-4 text-zinc-400" />
                    <span>Threats We Stop</span>
                  </div>
                  <span className="font-mono text-[10px] text-zinc-500">40+ Vectors</span>
                </a>

                <a
                  href="#defense-grid"
                  onClick={() => {
                    setActiveSection("defense-grid");
                    setMobileNavOpen(false);
                  }}
                  className="flex items-center justify-between rounded-xl px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/5 hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <Globe2 className="size-4 text-zinc-400" />
                    <span>What We Do</span>
                  </div>
                  <ChevronRight className="size-3.5 text-zinc-400" />
                </a>

                <a
                  href="#pricing"
                  onClick={() => {
                    setActiveSection("pricing");
                    setMobileNavOpen(false);
                  }}
                  className="flex items-center justify-between rounded-xl px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/5 hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <CreditCard className="size-4 text-zinc-400" />
                    <span>Pricing & Plans</span>
                  </div>
                  <ChevronRight className="size-3.5 text-zinc-400" />
                </a>

                <a
                  href="#how-it-works"
                  onClick={() => {
                    setActiveSection("how-it-works");
                    setMobileNavOpen(false);
                  }}
                  className="flex items-center justify-between rounded-xl px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/5 hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <Zap className="size-4 text-zinc-400" />
                    <span>Onboarding Guide</span>
                  </div>
                  <span className="font-mono text-[10px] text-zinc-500">60s Setup</span>
                </a>
              </div>

              {/* Mobile Quick CTAs */}
              <div className="mt-4 pt-3 border-t border-white/10 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    openAuthGateway("signin");
                  }}
                  className="min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 py-2 text-xs font-semibold text-zinc-200"
                >
                  <LockKeyhole className="size-3.5 text-primary" />
                  <span>Sign In</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    openAuthGateway("signup");
                  }}
                  className="min-h-[44px] flex items-center justify-center gap-1.5 rounded-xl bg-white py-2 text-xs font-bold text-black hover:bg-zinc-200 transition-colors"
                >
                  <Shield className="size-3.5" />
                  <span>Get Protected</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* EYE-CATCHING ANIMATED CYBER DEFENSE STARTUP LANDING PAGE */}
      <main className="relative z-10 pt-20 sm:pt-24">
        {/* TOP FIRST: LIVE PUBLIC DOMAIN & API VULNERABILITY SCANNER (FIRST THING VISITORS SEE & USE) */}
        <section id="free-scanner" className="mx-auto max-w-7xl px-4 sm:px-8 pt-4 pb-2 sm:pt-6 sm:pb-3 scroll-mt-24">
          <LandingLiveSecurityScanner
            onClaimAndProtectDomain={(domain, suggestedOrgName) => {
              setPrimaryDomain(domain);
              setOrgName(suggestedOrgName);
              openAuthGateway("signup");
            }}
            onOpenInstantCheckout={(_neededCredits, domain) => {
              if (domain) {
                setPrimaryDomain(domain);
              }
              openAuthGateway("signup");
            }}
          />
        </section>

        {/* HERO SECTION */}
        <section className="mx-auto max-w-7xl px-4 sm:px-8 pt-6 pb-12 lg:pt-10 lg:pb-16">
          <div className="grid gap-10 lg:grid-cols-12 items-center">
            {/* Hero Left: Concise Value Proposition */}
            <div className="lg:col-span-6 space-y-5">
              <h1 className="text-3xl sm:text-5xl lg:text-[52px] font-extrabold tracking-tight text-white leading-[1.08]">
                The threat world never sleeps.{" "}
                <span className="bg-gradient-to-r from-primary via-orange-400 to-amber-300 bg-clip-text text-transparent">
                  Neither does your shield.
                </span>
              </h1>

              <p className="text-sm sm:text-base leading-relaxed text-zinc-300 max-w-xl">
                Autonomous edge WAF, AI prompt guardrails, and dedicated per-tenant database
                isolation—deployed in 60 seconds.
              </p>

              {/* Primary Hero CTAs */}
              <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => openAuthGateway("signup")}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2.5 rounded-xl bg-white px-6 py-3.5 text-sm font-bold text-black transition-colors hover:bg-zinc-200"
                >
                  <Shield className="size-4 shrink-0" />
                  <span>Protect My App in 60s</span>
                  <ArrowRight className="size-4 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => openAuthGateway("signin")}
                  className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#262626] bg-[#0A0A0A] px-5 py-3.5 text-sm font-semibold text-white transition-all hover:border-zinc-600 hover:bg-zinc-900"
                >
                  <LockKeyhole className="size-4 text-primary shrink-0" />
                  <span>Sign In to SOC Console</span>
                </button>
              </div>
            </div>

            {/* Hero Right: Clean Sovereign Protection Card */}
            <div id="sovereign-architecture" className="lg:col-span-6">
              <div className="relative rounded-2xl border border-[#1F1F1F] bg-black p-5 sm:p-6 shadow-[0_0_50px_rgba(0,0,0,0.9)] overflow-hidden space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1F1F1F] pb-3.5">
                  <div className="flex items-center gap-2.5">
                    <span className="relative flex size-2.5">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex rounded-full size-2.5 bg-emerald-400" />
                    </span>
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-white">
                        Sovereign Protection Engine
                      </div>
                      <div className="text-[10px] font-mono text-zinc-400">
                        Status: <strong className="text-emerald-400">Isolated & Online</strong>
                      </div>
                    </div>
                  </div>
                </div>

                <p className="text-xs text-zinc-400 leading-relaxed">
                  Onboard your domain or server in seconds with isolated workspace telemetry and
                  live edge protection.
                </p>

                {/* Actions Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1F1F1F]">
                  <a
                    href="#free-scanner"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-zinc-300 hover:text-white"
                  >
                    <Search className="size-3.5 text-primary" />
                    <span>Use Public Domain Scanner</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => openAuthGateway("signup")}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-bold text-black hover:opacity-95 cursor-pointer shadow-sm"
                  >
                    <span>Connect Your Domain</span>
                    <ArrowUpRight className="size-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* LIVE 3D SATELLITE HOST CONNECTION GLOBE & THREATS WE STOP */}
        <section id="world-threats" className="mx-auto max-w-7xl px-4 sm:px-8 py-12 lg:py-16 border-t border-[#1F1F1F] scroll-mt-24">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="max-w-2xl">
              <div className="text-xs font-mono font-bold uppercase tracking-wider text-primary">
                LIVE SATELLITE HOST TELEMETRY
              </div>
              <h2 className="mt-1.5 text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
                Real-time host connections & threat interception.
              </h2>
            </div>
            <a
              href="#free-scanner"
              className="inline-flex items-center gap-2 self-start md:self-auto rounded-xl border border-primary/40 bg-primary/10 px-4 py-2.5 text-xs font-bold text-primary hover:bg-primary/20 transition-all"
            >
              <Search className="size-3.5" />
              <span>Scan Your Domain</span>
            </a>
          </div>

          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                code: "OWASP A03 · SQLi",
                threat: "SQL Injection & DB Shield",
                defense: "Drops malicious UNION/SELECT/DROP payloads at the edge.",
              },
              {
                code: "OWASP LLM01 · AI",
                threat: "AI Prompt Guardrails",
                defense: "Sanitizes prompts and blocks rogue MCP tool execution before LLM runs.",
              },
              {
                code: "MITRE T1110 · BOTNET",
                threat: "Botnet & Brute-Force Defense",
                defense: "Detects credential-stuffing bursts and exports 1-click firewall rules.",
              },
              {
                code: "OWASP A10 · SSRF",
                threat: "SSRF & Zero-Day Shield",
                defense: "Blocks internal metadata probes, dotfile leaks, and unpatched CVE scans.",
              },
            ].map((item) => (
              <div
                key={item.threat}
                className="rounded-2xl border border-[#1F1F1F] bg-[#0A0A0A] p-4 flex flex-col justify-between hover:border-zinc-700 transition-all"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-bold uppercase text-amber-400 bg-amber-500/10 border border-amber-500/25 px-2 py-0.5 rounded">
                      {item.code}
                    </span>
                    <ShieldCheck className="size-4 text-emerald-400 shrink-0" />
                  </div>
                  <h3 className="mt-2.5 text-sm font-bold text-white">{item.threat}</h3>
                  <p className="mt-1 text-xs text-zinc-400 leading-relaxed">{item.defense}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* 4 PILLARS OF AUTONOMOUS DEFENSE GRID */}
        <section
          id="defense-grid"
          className="border-t border-[#1F1F1F] bg-[#050505] py-16 lg:py-20 scroll-mt-24"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
                  Four defense engines. One pitch-black command center.
                </h2>
              </div>
              <button
                type="button"
                onClick={() => openAuthGateway("signup")}
                className="inline-flex items-center gap-2 self-start md:self-auto rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-black transition-all hover:bg-zinc-200"
              >
                <span>Select Your Modules & Launch</span>
                <ArrowRight className="size-3.5" />
              </button>
            </div>

            <div className="mt-10 grid gap-6 md:grid-cols-2">
              {modulePillars.map((mod) => {
                const IconComp = mod.icon;
                return (
                  <div
                    key={mod.id}
                    className="rounded-2xl border border-[#1F1F1F] bg-[#0A0A0A] p-6 transition-all hover:border-zinc-700 flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-3">
                        <span
                          className={`grid size-10 place-items-center rounded-xl border bg-gradient-to-br ${mod.accent}`}
                        >
                          <IconComp className="size-5" />
                        </span>
                        <span className="rounded-full border border-[#262626] bg-black px-3 py-1 text-[11px] font-mono text-zinc-300">
                          {mod.badge}
                        </span>
                      </div>
                      <h3 className="mt-4 text-lg font-bold text-white">{mod.title}</h3>
                      <p className="mt-1.5 text-xs sm:text-sm text-zinc-400 leading-relaxed">
                        {mod.desc}
                      </p>
                    </div>

                    <div className="mt-5 space-y-2 border-t border-[#1C1C1C] pt-4">
                      {mod.capabilities.map((cap, idx) => (
                        <div key={idx} className="flex items-center gap-2 text-xs text-zinc-300 font-sans">
                          <CheckCircle2 className="size-3.5 text-primary shrink-0" />
                          <span>{cap}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* PUBLIC PRICING, PACKAGES & 24-HOUR DONE-FOR-YOU AUDIT */}
        <LandingPricingSection
          onSelectPlanAndSignup={(selectedTier, modules) => {
            setPlanTier(selectedTier);
            setSelectedModules(modules);
            openAuthGateway("signup");
          }}
          onOpenDirectPaymentModal={(credits, label) => {
            setLandingNeededCredits(credits);
            setLandingPaymentLabel(label);
            setShowLandingPaymentModal(true);
          }}
        />

        {/* VIRAL TRUST BADGE GENERATOR & AGENCY RESELLER PITCH */}
        <ViralTrustBadgeAndOutreachSection
          defaultDomain={
            primaryDomain ? primaryDomain.replace(/^https?:\/\//, "") : "your-startup.io"
          }
          tenants={tenants}
        />

        {/* 3-STEP 60-SECOND ONBOARDING + EMBEDDED WORKSPACE LAUNCHPAD */}
        <section id="how-it-works" className="mx-auto max-w-7xl px-4 sm:px-8 py-16 lg:py-20 scroll-mt-24">
          <div className="grid gap-10 lg:grid-cols-12 items-start">
            {/* Left 5 Cols: 3-Step Onboarding Flow */}
            <div className="lg:col-span-5 space-y-6">
              <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                Go from exposed to verified & protected in 3 steps.
              </h2>
              <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                You don&apos;t need to re-architect your stack. Create your workspace right here,
                verify ownership of your domain or API, and drop in our lightweight SDK
                middleware.
              </p>

              <div className="space-y-4">
                {[
                  {
                    num: "1",
                    title: "Create Your Workspace & Choose Modules",
                    desc: "Pick Web Security, AI Shield, Cloud Endpoints, or Compliance modules tailored to your stack.",
                  },
                  {
                    num: "2",
                    title: "Prove Ownership & Connect Telemetry",
                    desc: "Verify your domain via DNS TXT or HTTP file and paste our 5-line Express, Next.js, Python, or Go middleware.",
                  },
                  {
                    num: "3",
                    title: "Monitor, Hunt & Block Threats Live",
                    desc: "Watch real-time telemetry, run end-to-end health probes, and export firewall blocklists from your SOC console.",
                  },
                ].map((step) => (
                  <div
                    key={step.num}
                    className="flex items-start gap-3.5 rounded-2xl border border-[#1F1F1F] bg-[#0A0A0A] p-4"
                  >
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary text-xs font-black text-white">
                      {step.num}
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-white">{step.title}</h3>
                      <p className="mt-1 text-xs text-zinc-400 leading-relaxed">{step.desc}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right 7 Cols: Embedded Auth / Workspace Launchpad */}
            <div className="lg:col-span-7">{renderAuthCard()}</div>
          </div>
        </section>

        {/* FOOTER */}
        <footer className="border-t border-[#1F1F1F] bg-black py-8 px-4 sm:px-8">
          <div className="mx-auto flex max-w-7xl flex-col sm:flex-row items-center justify-between gap-4 text-xs text-zinc-500">
            <div className="flex items-center gap-2.5">
              <img src="/sparrowx-logo.png" alt="SparrowX Cyber Defense Platform" width={26} height={26} className="size-6.5 object-contain shrink-0 drop-shadow-[0_2px_8px_rgba(255,255,255,0.2)]" />
              <span className="font-semibold text-zinc-300">SparrowX Cyber Defense</span>
              <span>
                · Built to protect builders, startups, and enterprises from modern cyber attacks.
              </span>
            </div>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => openAuthGateway("signin")}
                className="hover:text-white transition-colors"
              >
                Operator Sign In
              </button>
              <button
                type="button"
                onClick={() => openAuthGateway("signup")}
                className="text-primary font-semibold hover:underline"
              >
                Get Protected →
              </button>
            </div>
          </div>
        </footer>
      </main>

      {/* Instant Checkout Payment Modal on Landing Page */}
      {showLandingPaymentModal && (
        <PaymentGatewayModal
          currentBalance={landingCreditBalance}
          neededCredits={landingNeededCredits}
          tenantName={landingPaymentLabel}
          userEmail={signupEmail || loginEmail || undefined}
          onClose={() => {
            setShowLandingPaymentModal(false);
          }}
          onCreditsAdded={(newBal) => {
            setLandingCreditBalance(newBal);
            saveStoredCreditBalance(newBal);
            emitEngineToast(
              "Security Credits Added! Complete your workspace signup to activate protection.",
            );
          }}
          showToast={(msg) => emitEngineToast(msg)}
        />
      )}
    </div>
  );
}
