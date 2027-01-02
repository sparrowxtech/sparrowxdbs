import React, { useState, useEffect, useRef, useCallback, useMemo, useId } from "react";
import { PurchasePolicyNotice } from "@/services/billing/components/PurchasePolicyNotice";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CardListSkeleton, Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { OAuthSignInButtons } from "@/services/auth/components/GoogleSignInButton";
import { FreeServiceAdSense } from "@/services/platform/lib/adsense";
import {
  UploadCloud,
  Shield,
  Lock,
  KeyRound,
  Copy,
  Check,
  Trash2,
  Clock,
  Activity,
  FileText,
  AlertTriangle,
  RefreshCw,
  ExternalLink,
  ChevronRight,
  Zap,
  Flame,
  HardDrive,
  Download,
  Share2,
  FolderOpen,
  FileArchive,
  FileCode,
  FileImage,
  FileVideo,
  FileAudio,
  Search,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  ArrowRight,
  ArrowUpRight,
  Layers,
  Database,
  Eye,
  EyeOff,
  Mail,
  User,
  Send,
  X,
} from "lucide-react";
import { SparrowxFooter } from "@/services/platform/components/SparrowxFooter";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { requestGlobalEmailVerification } from "@/services/auth/components/EmailVerificationModal";
import { AdminQuickClientInspector } from "@/services/support/components/AdminQuickClientInspector";
import { SparrowxWalletPill } from "@/services/billing/components/SparrowxWalletPill";
import { UpiAutoPayModal } from "@/services/billing/components/UpiAutoPayModal";
import { SparrowxCoinIcon } from "@/services/billing/components/SparrowxCoinVisuals";
import {
  authenticateAppUserFromBackend,
  fetchAppUserByEmailFromBackend,
  persistAppUserToBackend,
  type AppUser,
} from "@/services/database/lib/supabase";
import {
  clearSessionToken,
  issueSignedSessionToken,
  verifySessionToken,
} from "@/services/platform/lib/advanced-features";
import { matchProductSubdomain } from "@/services/platform/lib/routing";
import {
  buildFileFingerprint,
  chooseTorrentPieceSize,
  computeBlobSha256Hex,
  decodeBitfieldBase64,
  encodeBitfieldBase64,
  getPieceCount,
  runTorrentPieceSwarm,
  type TorrentSwarmSnapshot,
  type TorrentUploadError,
} from "@/services/drop/lib/torrent-upload";
import { clearMasterSsoSession, fetchMasterSsoUser } from "@/services/gateway/lib/developer-connection";
import {
  DROP_MAX_UPLOAD_LIMIT_GB,
  DROP_PAID_PLANS,
  DROP_STARTER_PLAN,
  resolveDropPlanFromEntitlement,
} from "@/services/drop/lib/drop-plans";

/** Returns the clean Vault base path for the current host and removes /f/:id from history. */
function resetDropVaultHistoryPath(): void {
  if (typeof window === "undefined" || !window.location.pathname.startsWith("/f/")) return;
  const sub = matchProductSubdomain(window.location.hostname);
  window.history.pushState({}, "", sub?.product === "drop" ? "/" : "/drop");
}

function readInitialVaultUser(): AppUser | null {
  if (typeof window === "undefined") return null;
  const verified = verifySessionToken();
  if (verified) {
    return {
      id: verified.sub,
      email: verified.email,
      fullName: verified.fullName || verified.email.split("@")[0] || "Vault User",
      password: "",
      admin: verified.role === "admin" ? "yes" : "no",
      tenantId: verified.tenantId,
    };
  }
  const rawAuthUser = localStorage.getItem("sparrowx_auth_user");
  if (rawAuthUser) {
    try {
      const parsed = JSON.parse(rawAuthUser) as Partial<AppUser>;
      if (parsed && typeof parsed.email === "string" && parsed.email.includes("@")) {
        return {
          id: String(parsed.id || "USR-VAULT"),
          email: parsed.email,
          fullName: String(parsed.fullName || parsed.email.split("@")[0]),
          password: "",
          admin: parsed.admin === "yes" ? "yes" : "no",
          tenantId: parsed.tenantId ?? null,
        };
      }
    } catch {
      // Ignore malformed sparrowx_auth_user
    }
  }
  return null;
}

interface StagedFile {
  name: string;
  size: number;
  type: string;
  encryptedBytesLength: number;
  hash: string;
}

export interface PersistentFile {
  id: string;
  name: string;
  size: number;
  type: string;
  createdAt: string;
  downloads: number;
  url: string;
}

export type TargetDeliveryMode = "http_put" | "http_post" | "webhook_json" | "ptero_pull" | "sftp" | "ftp";

export interface TargetDeliveryJob {
  id: string;
  fileId: string;
  filename: string;
  fileSize: number;
  mode: TargetDeliveryMode;
  targetHost: string;
  targetPort?: number;
  useTls?: boolean;
  targetDirectory?: string;
  label: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  bytesSent: number;
  totalBytes: number;
  percent: number;
  speedBps: number;
  etaSec: number;
  attempts: number;
  maxAttempts: number;
  httpStatus: number | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt?: string;
  hasAuthHeader: boolean;
}

export function SparrowxDropEngine() {
  const { resolvedTheme: dashTheme } = useDashboardTheme(true);
  // Service Mode: "ephemeral" (default no-login zero-disk RAM burn) or "storage" (10GB persistent vault)
  const [activeMode, setActiveMode] = useState<"storage" | "ephemeral">("ephemeral");
  const burnSwitchId = useId();
  const burnDescId = useId();
  const fileSearchId = useId();
  const [isDraggingEphemeral, setIsDraggingEphemeral] = useState(false);
  const ephemeralDragDepthRef = useRef(0);
  const [isDraggingPersistent, setIsDraggingPersistent] = useState(false);
  const persistentDragDepthRef = useRef(0);

  // Vault authentication state (hydrated on client mount to keep SSR HTML identical)
  const [vaultUser, setVaultUser] = useState<AppUser | null>(null);
  const [isVaultAuthenticated, setIsVaultAuthenticated] = useState<boolean>(false);

  useEffect(() => {
    const isGoogleReturn =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("google_auth") === "1";
    const initial = readInitialVaultUser();
    if (initial) {
      setVaultUser(initial);
      setIsVaultAuthenticated(true);
      if (isGoogleReturn) setActiveMode("storage");
      return undefined;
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
      const hydrated: AppUser = {
        id: ssoUser.id,
        email: ssoUser.email,
        fullName: ssoUser.fullName,
        password: "",
        admin: ssoUser.role === "admin" ? "yes" : "no",
        tenantId: ssoUser.tenantId,
      };
      try {
        localStorage.setItem("sparrowx_auth_user", JSON.stringify(hydrated));
      } catch {
        // ignore
      }
      setVaultUser(hydrated);
      setIsVaultAuthenticated(true);
      if (isGoogleReturn) setActiveMode("storage");
    });
    return () => {
      active = false;
    };
  }, []);
  const [vaultAuthMode, setVaultAuthMode] = useState<"signin" | "register">("signin");
  const [dropCheckoutPlan, setDropCheckoutPlan] = useState<{
    planId: string;
    planName: string;
    amountInr: number;
  } | null>(null);
  const [dropEntitlement, setDropEntitlement] = useState<{
    active: boolean;
    plan?: string;
    expiresAt?: string;
  } | null>(null);

  const refreshDropEntitlement = useCallback(async () => {
    try {
      const res = await fetch("/api/client/entitlements", {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        setDropEntitlement(null);
        return;
      }
      const json = (await res.json()) as {
        authenticated?: boolean;
        isAdmin?: boolean;
        services?: {
          drop?: { active?: boolean; plan?: string; expiresAt?: string };
        };
      };
      const svc = json.services?.drop;
      if (svc?.active) {
        setDropEntitlement({
          active: true,
          ...(svc.plan ? { plan: svc.plan } : {}),
          ...(svc.expiresAt ? { expiresAt: svc.expiresAt } : {}),
        });
      } else {
        setDropEntitlement(null);
      }
    } catch {
      // Keep current entitlement state on transient network error
    }
  }, []);

  useEffect(() => {
    if (!isVaultAuthenticated) {
      setDropEntitlement(null);
      return;
    }
    void refreshDropEntitlement();
  }, [isVaultAuthenticated, refreshDropEntitlement]);

  const activeDropPlan = useMemo(
    () => resolveDropPlanFromEntitlement(dropEntitlement),
    [dropEntitlement],
  );

  const activeDropTier = useMemo(
    () => ({
      id: activeDropPlan.id,
      label:
        activeDropPlan.id === "starter"
          ? "10 GB Free Vault"
          : `${activeDropPlan.name} (${activeDropPlan.maxUploadLabel} upload · ${activeDropPlan.shortQuotaLabel})`,
      quotaLabel: activeDropPlan.storageQuotaLabel,
      maxUploadLabel: activeDropPlan.maxUploadLabel,
      maxUploadBytes: activeDropPlan.maxUploadBytes,
      tierIndex: activeDropPlan.tierIndex,
    }),
    [activeDropPlan],
  );

  const isDropPremium = activeDropPlan.tierIndex > 0;

  const requirePremiumTargetAccess = useCallback(() => {
    if (isDropPremium) return true;
    setUploadError(
      "Background Target Delivery (Pterodactyl, folder push & any-link transfer) is included on all paid Vault plans (Vault 10 ₹99 – Vault 60 Max ₹599).",
    );
    if (typeof document !== "undefined") {
      document.getElementById("drop-pricing")?.scrollIntoView({ behavior: "smooth" });
    }
    return false;
  }, [isDropPremium]);

  const handleStartDropUpgrade = (plan: {
    planId: string;
    planName: string;
    amountInr: number;
  }) => {
    if (!isVaultAuthenticated || !vaultUser?.email) {
      setActiveMode("storage");
      setAuthError("Please sign in to your SparrowX account before upgrading your storage plan.");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setAuthError("");
    setDropCheckoutPlan(plan);
  };
  const [authFullName, setAuthFullName] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState("");
  const [showAuthPassword, setShowAuthPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{
    fullName?: string;
    email?: string;
    password?: string;
  }>({});
  const authNameRef = useRef<HTMLInputElement | null>(null);
  const authEmailRef = useRef<HTMLInputElement | null>(null);
  const authPasswordRef = useRef<HTMLInputElement | null>(null);

  // =========================================================================
  // 1. PERSISTENT CLOUD STORAGE STATE (MediaFire style)
  // =========================================================================
  const [persistentFiles, setPersistentFiles] = useState<PersistentFile[]>([]);
  const [loadingFiles, setLoadingFiles] = useState<boolean>(false);
  const [uploadingPersistent, setUploadingPersistent] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadTelemetry, setUploadTelemetry] = useState<{
    uploadedBytes: number;
    totalBytes: number;
    mbps: number;
    mbPerSec: number;
    etaSec: number;
    filename: string;
  } | null>(null);
  const [resumableUpload, setResumableUpload] = useState<{
    uploadId: string;
    filename: string;
    size: number;
    receivedBytes: number;
    chunkSizeBytes: number;
    bitfield?: string | undefined;
    pieceCount?: number | undefined;
    verifiedPiecesCount?: number | undefined;
  } | null>(null);
  const [torrentSwarm, setTorrentSwarm] = useState<TorrentSwarmSnapshot | null>(null);
  const [smartUploadStatus, setSmartUploadStatus] = useState<{
    mode: "full_speed" | "smart_mode";
    message: string;
    etaSec?: number | undefined;
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [completedUpload, setCompletedUpload] = useState<{
    file: PersistentFile;
    elapsedSec: number;
    avgMbps: number;
  } | null>(null);
  const [recentlyUploadedIds, setRecentlyUploadedIds] = useState<string[]>([]);
  const [fileSearchQuery, setFileSearchQuery] = useState<string>("");
  const [copiedPersistentId, setCopiedPersistentId] = useState<string | null>(null);

  // Background Target Delivery state (server-side push, runs even after closing tab)
  const [targetJobs, setTargetJobs] = useState<TargetDeliveryJob[]>([]);
  const [loadingTargetJobs, setLoadingTargetJobs] = useState<boolean>(false);
  const [targetModalFile, setTargetModalFile] = useState<PersistentFile | null>(null);
  const [targetLinkModalOpen, setTargetLinkModalOpen] = useState<boolean>(false);
  const [targetSourceUrl, setTargetSourceUrl] = useState<string>("");
  const [targetFilename, setTargetFilename] = useState<string>("");
  const [targetDirectory, setTargetDirectory] = useState<string>("/");
  const [targetUrl, setTargetUrl] = useState<string>("");
  const [targetPort, setTargetPort] = useState<string>("");
  const [targetUsername, setTargetUsername] = useState<string>("");
  const [targetPassword, setTargetPassword] = useState<string>("");
  const [targetUseTls, setTargetUseTls] = useState<boolean>(false);
  const [targetMode, setTargetMode] = useState<TargetDeliveryMode>("sftp");
  const [targetLabel, setTargetLabel] = useState<string>("");
  const [targetAuthHeader, setTargetAuthHeader] = useState<string>("");
  const [targetSubmitting, setTargetSubmitting] = useState<boolean>(false);
  const [targetError, setTargetError] = useState<string | null>(null);
  const [autoTargetEnabled, setAutoTargetEnabled] = useState<boolean>(false);
  const [autoTargetUrl, setAutoTargetUrl] = useState<string>("");
  const [autoTargetPort, setAutoTargetPort] = useState<string>("");
  const [autoTargetUsername, setAutoTargetUsername] = useState<string>("");
  const [autoTargetPassword, setAutoTargetPassword] = useState<string>("");
  const [autoTargetUseTls, setAutoTargetUseTls] = useState<boolean>(false);
  const [autoTargetMode, setAutoTargetMode] = useState<TargetDeliveryMode>("sftp");
  const [autoTargetDirectory, setAutoTargetDirectory] = useState<string>("/");
  const [autoTargetAuthHeader, setAutoTargetAuthHeader] = useState<string>("");
  const activeTargetJobIdsRef = useRef<Set<string>>(new Set());

  const fetchTargetJobs = useCallback(async () => {
    setLoadingTargetJobs(true);
    try {
      const res = await fetch("/api/storage/target-jobs", {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as { jobs?: TargetDeliveryJob[] };
      if (!Array.isArray(data.jobs)) return;
      const nextJobs = data.jobs;

      // Notify if any previously queued/running job just completed
      if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
        for (const job of nextJobs) {
          if (job.status === "completed" && activeTargetJobIdsRef.current.has(job.id)) {
            try {
              const note = new Notification("Target delivery complete — SparrowX Drop", {
                body: `${job.filename} was delivered to ${job.label || job.targetHost}.`,
                icon: "/logos/sparrowx-drop.png",
                tag: `spx-target-${job.id}`,
              });
              note.onclick = () => {
                window.focus();
                note.close();
              };
            } catch {
              // ignore notification error
            }
          }
        }
      }
      activeTargetJobIdsRef.current = new Set(
        nextJobs.filter((j) => j.status === "queued" || j.status === "running").map((j) => j.id),
      );
      setTargetJobs(nextJobs);
    } catch {
      // ignore transient network error
    } finally {
      setLoadingTargetJobs(false);
    }
  }, []);

  useEffect(() => {
    if (!isVaultAuthenticated) {
      setTargetJobs([]);
      return;
    }
    void fetchTargetJobs();
  }, [isVaultAuthenticated, fetchTargetJobs]);

  const hasActiveTargetJobs = useMemo(
    () => targetJobs.some((j) => j.status === "queued" || j.status === "running"),
    [targetJobs],
  );

  useEffect(() => {
    if (!isVaultAuthenticated || !hasActiveTargetJobs) return;
    const timer = window.setInterval(() => {
      void fetchTargetJobs();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [isVaultAuthenticated, hasActiveTargetJobs, fetchTargetJobs]);

  const enqueueTargetJob = useCallback(
    async (params: {
      fileId?: string;
      sourceUrl?: string;
      filename?: string;
      targetUrl: string;
      port?: number;
      username?: string;
      password?: string;
      useTls?: boolean;
      targetDirectory?: string;
      mode: TargetDeliveryMode;
      label?: string;
      authHeader?: string;
    }) => {
      const res = await fetch("/api/storage/target-jobs", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
      });
      const json = (await res.json().catch(() => null)) as { job?: TargetDeliveryJob; error?: string } | null;
      if (!res.ok || !json?.job) {
        throw new Error(json?.error || `Failed to queue target delivery (HTTP ${res.status}).`);
      }
      activeTargetJobIdsRef.current.add(json.job.id);
      setTargetJobs((prev) => [json.job!, ...prev.filter((j) => j.id !== json.job!.id)]);
      return json.job;
    },
    [],
  );

  const handleSubmitTargetModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const isLinkOnlyMode = !targetModalFile && targetLinkModalOpen;
    if (!targetModalFile && !isLinkOnlyMode) return;
    const isSftpOrFtp = targetMode === "sftp" || targetMode === "ftp";
    const trimmedUrl = targetUrl.trim();
    if (!trimmedUrl) {
      setTargetError(
        isSftpOrFtp
          ? `Please enter your ${targetMode.toUpperCase()} server host or IP.`
          : targetMode === "ptero_pull"
            ? "Please enter your Pterodactyl server URL."
            : "Please enter a destination HTTP/HTTPS URL.",
      );
      return;
    }
    if (isLinkOnlyMode && !targetSourceUrl.trim()) {
      setTargetError("Please paste the direct HTTP/HTTPS file download link.");
      return;
    }
    if (isSftpOrFtp && (!targetUsername.trim() || !targetPassword)) {
      setTargetError(`Please enter your ${targetMode.toUpperCase()} username and password.`);
      return;
    }
    if (targetMode === "ptero_pull" && !targetAuthHeader.trim()) {
      setTargetError("Please enter your Pterodactyl Client API key (ptlc_...).");
      return;
    }
    const parsedPort = targetPort.trim() ? Number(targetPort.trim()) : undefined;
    if (isSftpOrFtp && parsedPort !== undefined && (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535)) {
      setTargetError("Port must be a number between 1 and 65535.");
      return;
    }
    setTargetSubmitting(true);
    setTargetError(null);
    try {
      if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
        void Notification.requestPermission().catch(() => {});
      }
      await enqueueTargetJob({
        ...(targetModalFile ? { fileId: targetModalFile.id } : {}),
        ...(isLinkOnlyMode ? { sourceUrl: targetSourceUrl.trim(), filename: targetFilename.trim() } : {}),
        targetUrl: trimmedUrl,
        ...(isSftpOrFtp
          ? {
              ...(parsedPort ? { port: parsedPort } : {}),
              username: targetUsername.trim(),
              password: targetPassword,
              ...(targetMode === "ftp" ? { useTls: targetUseTls } : {}),
              targetDirectory: targetDirectory.trim() || "/",
            }
          : {}),
        ...(targetMode === "ptero_pull" ? { targetDirectory: targetDirectory.trim() || "/" } : {}),
        mode: targetMode,
        label: targetLabel.trim(),
        ...(isSftpOrFtp ? {} : { authHeader: targetAuthHeader.trim() }),
      });
      setTargetModalFile(null);
      setTargetLinkModalOpen(false);
      setTargetSourceUrl("");
      setTargetFilename("");
      setTargetDirectory("/");
      setTargetUrl("");
      setTargetPort("");
      setTargetUsername("");
      setTargetPassword("");
      setTargetUseTls(false);
      setTargetLabel("");
      setTargetAuthHeader("");
    } catch (err) {
      setTargetError(err instanceof Error ? err.message : "Could not schedule target delivery.");
    } finally {
      setTargetSubmitting(false);
    }
  };

  const handleRetryTargetJob = async (jobId: string) => {
    try {
      const res = await fetch(`/api/storage/target-jobs/${encodeURIComponent(jobId)}/retry`, {
        method: "POST",
        credentials: "include",
      });
      const json = (await res.json().catch(() => null)) as { job?: TargetDeliveryJob; error?: string } | null;
      if (res.ok && json?.job) {
        activeTargetJobIdsRef.current.add(json.job.id);
        setTargetJobs((prev) => prev.map((j) => (j.id === jobId ? json.job! : j)));
      } else {
        setUploadError(json?.error || `Could not retry target job (HTTP ${res.status}).`);
      }
    } catch {
      setUploadError("Network error while retrying target delivery.");
    }
  };

  const handleDeleteTargetJob = async (jobId: string) => {
    const previousJobs = targetJobs;
    setTargetJobs((prev) => prev.filter((j) => j.id !== jobId));
    try {
      const res = await fetch(`/api/storage/target-jobs/${encodeURIComponent(jobId)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        setTargetJobs(previousJobs);
      } else {
        void fetchTargetJobs();
      }
    } catch {
      setTargetJobs(previousJobs);
    }
  };
  const persistentInputRef = useRef<HTMLInputElement | null>(null);
  const resumeInputRef = useRef<HTMLInputElement | null>(null);
  const originalTitleRef = useRef<string>("");
  const pauseRequestedRef = useRef<boolean>(false);
  const activeXhrsRef = useRef<Set<XMLHttpRequest>>(new Set());

  const abortAllActiveUploads = () => {
    for (const xhr of Array.from(activeXhrsRef.current)) {
      try {
        xhr.abort();
      } catch {
        // ignore already-finished XHR
      }
    }
    activeXhrsRef.current.clear();
  };

  // Check on mount (and when signing in) for ANY unfinished upload on the server or in localStorage
  // Survives tab close, browser restart, cache clear, and even switching devices!
  useEffect(() => {
    if (typeof window === "undefined") return;
    let cancelled = false;
    const recoverActiveUpload = async () => {
      try {
        // 1. Prefer server-side truth: list unfinished uploads owned by this account straight from disk
        const activeRes = await fetch("/api/storage/upload/active", {
          credentials: "include",
          cache: "no-store",
        });
        if (activeRes.ok) {
          const payload = (await activeRes.json()) as {
            uploads?: Array<{
              uploadId: string;
              filename: string;
              expectedSize: number;
              receivedBytes: number;
              chunkSizeBytes: number;
              pieceSizeBytes?: number;
              pieceCount?: number;
              verifiedPiecesCount?: number;
              bitfield?: string;
            }>;
          };
          const first = payload.uploads?.[0];
          if (!cancelled && first && first.receivedBytes < first.expectedSize) {
            const pSize = first.pieceSizeBytes || first.chunkSizeBytes || chooseTorrentPieceSize(first.expectedSize);
            setResumableUpload({
              uploadId: first.uploadId,
              filename: first.filename,
              size: first.expectedSize,
              receivedBytes: first.receivedBytes,
              chunkSizeBytes: pSize,
              bitfield: first.bitfield,
              pieceCount: first.pieceCount || getPieceCount(first.expectedSize, pSize),
              verifiedPiecesCount: first.verifiedPiecesCount,
            });
            return;
          }
        }
      } catch {
        // Fall through to localStorage check
      }

      // 2. Fallback: check localStorage pointer against /api/storage/upload/status/:uploadId
      try {
        const raw = localStorage.getItem("spx_active_vault_upload");
        if (!raw) return;
        const saved = JSON.parse(raw) as { uploadId?: string; filename?: string; size?: number };
        if (!saved?.uploadId || !saved?.filename || !saved?.size) return;
        const r = await fetch(`/api/storage/upload/status/${encodeURIComponent(saved.uploadId)}`, {
          credentials: "include",
          cache: "no-store",
        });
        if (r.ok) {
          const data = (await r.json()) as {
            uploadId?: string;
            filename?: string;
            expectedSize?: number;
            receivedBytes?: number;
            chunkSizeBytes?: number;
            pieceSizeBytes?: number;
            pieceCount?: number;
            verifiedPiecesCount?: number;
            bitfield?: string;
            completed?: boolean;
          };
          if (data?.completed) {
            localStorage.removeItem("spx_active_vault_upload");
            return;
          }
          if (!cancelled && data?.uploadId && typeof data.receivedBytes === "number" && typeof data.expectedSize === "number" && data.receivedBytes < data.expectedSize) {
            const pSize = data.pieceSizeBytes || data.chunkSizeBytes || chooseTorrentPieceSize(data.expectedSize);
            setResumableUpload({
              uploadId: data.uploadId,
              filename: data.filename || saved.filename || "file",
              size: data.expectedSize,
              receivedBytes: data.receivedBytes,
              chunkSizeBytes: pSize,
              bitfield: data.bitfield,
              pieceCount: data.pieceCount || getPieceCount(data.expectedSize, pSize),
              verifiedPiecesCount: data.verifiedPiecesCount,
            });
          } else {
            localStorage.removeItem("spx_active_vault_upload");
          }
        } else if (r.status === 404) {
          localStorage.removeItem("spx_active_vault_upload");
        }
      } catch {
        // ignore malformed localStorage
      }
    };
    void recoverActiveUpload();
    return () => {
      cancelled = true;
    };
  }, [isVaultAuthenticated]);

  // Warn before accidentally closing/refreshing tab while upload is running
  useEffect(() => {
    if (!uploadingPersistent) return;
    const handleUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "Your file upload is still in progress. Leaving will pause it.";
    };
    window.addEventListener("beforeunload", handleUnload);
    return () => window.removeEventListener("beforeunload", handleUnload);
  }, [uploadingPersistent]);

  // Reflect live upload % and Mbps in the browser tab title so users can switch tabs freely
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (uploadingPersistent && uploadTelemetry) {
      if (!originalTitleRef.current) originalTitleRef.current = document.title;
      document.title = `${uploadProgress}% · ${uploadTelemetry.mbps.toFixed(1)} Mbps — SparrowX Drop`;
    } else if (originalTitleRef.current) {
      document.title = originalTitleRef.current;
      originalTitleRef.current = "";
    }
  }, [uploadingPersistent, uploadProgress, uploadTelemetry]);

  // Fetch persistent files from /api/storage/files
  const fetchPersistentFiles = useCallback(async () => {
    setLoadingFiles(true);
    try {
      const res = await fetch("/api/storage/files");
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          setPersistentFiles(data);
          return;
        }
      }
      // Fallback from localStorage (never seed fake non-existent files)
      const local = localStorage.getItem("sparrowx_persistent_files");
      if (local) {
        const parsed = JSON.parse(local);
        setPersistentFiles(Array.isArray(parsed) ? parsed : []);
      } else {
        setPersistentFiles([]);
      }
    } catch {
      const local = localStorage.getItem("sparrowx_persistent_files");
      if (local) setPersistentFiles(JSON.parse(local));
    } finally {
      setLoadingFiles(false);
    }
  }, []);

  useEffect(() => {
    fetchPersistentFiles();
  }, [fetchPersistentFiles]);

  const formatUploadEta = (secs: number) => {
    if (!Number.isFinite(secs) || secs <= 0) return "< 1s";
    if (secs < 60) return `${Math.ceil(secs)}s`;
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = Math.floor(secs % 60);
    if (h > 0) return `${h}h ${m.toString().padStart(2, "0")}m ${s.toString().padStart(2, "0")}s`;
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  };

  const formatByteProgress = (bytes: number) => {
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  };

  // Upload one SHA-256 verified binary piece via XHR with real-time byte-level progress, timeout protection, and multi-stream tracking
  const uploadChunkWithProgress = (
    url: string,
    blob: Blob,
    onBytesSent: (loadedInChunk: number) => void,
    pieceSha256?: string | null,
  ): Promise<{
    pieceIndex?: number;
    verified?: boolean;
    skippedDuplicate?: boolean;
    receivedBytes?: number;
    verifiedPiecesCount?: number;
    pieceCount?: number;
    bitfield?: string;
    smartStatus?: { mode?: "full_speed" | "smart_mode"; activeTransfers?: number; estimatedUploadSeconds?: number };
  }> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      activeXhrsRef.current.add(xhr);
      const cleanup = () => {
        activeXhrsRef.current.delete(xhr);
      };
      xhr.open("PUT", url, true);
      xhr.withCredentials = true;
      xhr.timeout = 180_000; // 3 min per piece so slow mobile links succeed while hung sockets auto-recover
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      if (pieceSha256) {
        xhr.setRequestHeader("X-Piece-Sha256", pieceSha256);
      }
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) onBytesSent(ev.loaded);
      };
      xhr.onload = () => {
        cleanup();
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText || "{}"));
          } catch {
            resolve({});
          }
        } else {
          let errMsg = `HTTP ${xhr.status}`;
          let serverReceived: number | undefined;
          let bitfield: string | undefined;
          try {
            const parsed = JSON.parse(xhr.responseText || "{}") as {
              error?: string;
              receivedBytes?: number;
              bitfield?: string;
            };
            if (parsed.error) errMsg = parsed.error;
            if (typeof parsed.receivedBytes === "number") serverReceived = parsed.receivedBytes;
            if (typeof parsed.bitfield === "string") bitfield = parsed.bitfield;
          } catch {
            // keep fallback
          }
          const retryAfterRaw = xhr.getResponseHeader("Retry-After");
          const retryAfterNum = retryAfterRaw ? Number(retryAfterRaw) : NaN;
          const err = new Error(errMsg) as TorrentUploadError;
          err.status = xhr.status;
          err.receivedBytes = serverReceived;
          err.bitfield = bitfield;
          if (Number.isFinite(retryAfterNum) && retryAfterNum > 0) {
            err.retryAfterSec = retryAfterNum;
          }
          reject(err);
        }
      };
      xhr.onerror = () => {
        cleanup();
        const err = new Error("Network connection dropped") as TorrentUploadError;
        err.status = 0;
        reject(err);
      };
      xhr.ontimeout = () => {
        cleanup();
        const err = new Error("Piece request timed out") as TorrentUploadError;
        err.status = 408;
        reject(err);
      };
      xhr.onabort = () => {
        cleanup();
        const err = new Error("UPLOAD_PAUSED") as TorrentUploadError;
        err.status = -1;
        reject(err);
      };
      xhr.send(blob);
    });

  // Handle file upload to persistent disk via BitTorrent-style parallel verified piece swarm
  // (adaptive concurrency, per-piece SHA-256 verification, offline auto-recovery & instant resume)
  const handleUploadPersistentFile = async (
    rawFile: File,
    resumeFrom?: {
      uploadId: string;
      receivedBytes: number;
      chunkSizeBytes: number;
      bitfield?: string | undefined;
      pieceCount?: number | undefined;
      verifiedPiecesCount?: number | undefined;
    },
  ) => {
    setUploadingPersistent(true);
    setCompletedUpload(null);
    setUploadProgress(resumeFrom ? Math.round((resumeFrom.receivedBytes / Math.max(1, rawFile.size)) * 100) : 1);
    setUploadError(null);
    setSmartUploadStatus(null);
    setTorrentSwarm(null);
    setUploadTelemetry({
      uploadedBytes: resumeFrom?.receivedBytes || 0,
      totalBytes: rawFile.size,
      mbps: 0,
      mbPerSec: 0,
      etaSec: 0,
      filename: rawFile.name,
    });

    // Ask desktop notification permission up front (non-blocking) so we can alert when upload completes
    try {
      if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
        void Notification.requestPermission().catch(() => {});
      }
    } catch {
      // Ignore unsupported/blocked Notification API
    }

    // Best-effort screen Wake Lock so device doesn't sleep during long uploads
    let wakeLock: { release?: () => Promise<void> } | null = null;
    try {
      const nav = navigator as Navigator & { wakeLock?: { request?: (t: string) => Promise<{ release?: () => Promise<void> }> } };
      if (nav.wakeLock?.request) {
        wakeLock = await nav.wakeLock.request("screen");
      }
    } catch {
      // Optional API, ignore denial
    }

    try {
      const fingerprint = buildFileFingerprint(rawFile);
      let uploadId = resumeFrom?.uploadId || "";
      let chunkSize = resumeFrom?.chunkSizeBytes || chooseTorrentPieceSize(rawFile.size);
      let pieceCount = resumeFrom?.pieceCount || getPieceCount(rawFile.size, chunkSize);
      let initialBitfield = resumeFrom?.bitfield || "";
      let startOffset = resumeFrom?.receivedBytes || 0;

      // 1. Check live Smart Mode bandwidth / queue status before sending bytes
      try {
        const remainingBytes = Math.max(0, rawFile.size - startOffset);
        const statusRes = await fetch(`/api/storage/smart-status?sizeBytes=${encodeURIComponent(String(remainingBytes))}`, {
          credentials: "include",
          cache: "no-store",
        });
        if (statusRes.ok) {
          const st = (await statusRes.json()) as {
            mode?: "full_speed" | "smart_mode";
            activeTransfers?: number;
            estimatedUploadSeconds?: number;
          };
          setSmartUploadStatus({
            mode: st.mode === "smart_mode" ? "smart_mode" : "full_speed",
            etaSec: st.estimatedUploadSeconds,
            message:
              st.mode === "smart_mode"
                ? `Server busy (${st.activeTransfers ?? 0} active) · Smart Mode ON — fair-share pacing`
                : `Torrent swarm ready · Full bandwidth active`,
          });
        }
      } catch {
        // Non-fatal
      }

      // 2. Initialize or auto-resume existing server-verified torrent session
      if (uploadId) {
        // Fetch latest server bitfield before resuming so we never re-upload already-verified pieces
        try {
          const stRes = await fetch(`/api/storage/upload/status/${encodeURIComponent(uploadId)}`, {
            credentials: "include",
            cache: "no-store",
          });
          if (stRes.ok) {
            const stJson = (await stRes.json()) as {
              completed?: boolean;
              file?: PersistentFile;
              pieceSizeBytes?: number;
              chunkSizeBytes?: number;
              pieceCount?: number;
              receivedBytes?: number;
              bitfield?: string;
            };
            if (stJson.completed && stJson.file) {
              setPersistentFiles((prev) => [stJson.file!, ...prev.filter((f) => f.id !== stJson.file!.id)]);
              setCompletedUpload({ file: stJson.file, elapsedSec: 0.1, avgMbps: 0 });
              setResumableUpload(null);
              localStorage.removeItem("spx_active_vault_upload");
              return;
            }
            if (stJson.pieceSizeBytes || stJson.chunkSizeBytes) {
              chunkSize = stJson.pieceSizeBytes || stJson.chunkSizeBytes || chunkSize;
            }
            if (typeof stJson.pieceCount === "number" && stJson.pieceCount > 0) {
              pieceCount = stJson.pieceCount;
            }
            if (typeof stJson.receivedBytes === "number") {
              startOffset = stJson.receivedBytes;
            }
            if (typeof stJson.bitfield === "string") {
              initialBitfield = stJson.bitfield;
            }
          }
        } catch {
          // Proceed with known resume metadata
        }
      } else {
        const initRes = await fetch("/api/storage/upload/init", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            filename: rawFile.name,
            size: rawFile.size,
            type: rawFile.type || "application/octet-stream",
            fingerprint,
            resumeIfExists: true,
          }),
        });

        if (!initRes.ok) {
          const errJson = (await initRes.json().catch(() => null)) as { error?: string } | null;
          throw new Error(errJson?.error || `Upload rejected (HTTP ${initRes.status}). Please sign in and retry.`);
        }

        const initData = (await initRes.json()) as {
          uploadId: string;
          resumed?: boolean;
          chunkSizeBytes?: number;
          pieceSizeBytes?: number;
          pieceCount?: number;
          receivedBytes?: number;
          verifiedPiecesCount?: number;
          bitfield?: string;
        };
        uploadId = initData.uploadId;
        chunkSize = initData.pieceSizeBytes || initData.chunkSizeBytes || chooseTorrentPieceSize(rawFile.size);
        pieceCount = initData.pieceCount || getPieceCount(rawFile.size, chunkSize);
        startOffset = typeof initData.receivedBytes === "number" ? initData.receivedBytes : 0;
        initialBitfield = typeof initData.bitfield === "string" ? initData.bitfield : "";
        if (initData.resumed && startOffset > 0) {
          setSmartUploadStatus({
            mode: "full_speed",
            message: `Auto-resumed ${initData.verifiedPiecesCount ?? 0}/${pieceCount} verified pieces from server`,
          });
        }
      }

      try {
        localStorage.setItem(
          "spx_active_vault_upload",
          JSON.stringify({ uploadId, filename: rawFile.name, size: rawFile.size }),
        );
      } catch {
        // ignore storage errors
      }
      pauseRequestedRef.current = false;
      setResumableUpload(null);

      // 3. Run BitTorrent-style parallel piece swarm with per-piece SHA-256 verification & adaptive concurrency
      const initialVerifiedSet = decodeBitfieldBase64(initialBitfield, pieceCount);
      if (initialVerifiedSet.size === 0 && startOffset > 0) {
        const legacyWhole = Math.min(pieceCount, Math.floor(startOffset / chunkSize));
        for (let i = 0; i < legacyWhole; i += 1) initialVerifiedSet.add(i);
      }

      const startTime = performance.now();
      let lastSampleTime = startTime;
      let lastSampleBytes = startOffset;
      let smoothedBps = 0;
      let latestVerifiedSet = new Set<number>(initialVerifiedSet);
      let latestVerifiedBytes = startOffset;
      let hadError = false;

      const updateTelemetry = (sentBytesTotal: number) => {
        const now = performance.now();
        const dtSec = (now - lastSampleTime) / 1000;
        const dBytes = sentBytesTotal - lastSampleBytes;
        if (dtSec >= 0.35 && dBytes >= 0) {
          const instBps = dBytes / dtSec;
          smoothedBps = smoothedBps === 0 ? instBps : smoothedBps * 0.65 + instBps * 0.35;
          lastSampleTime = now;
          lastSampleBytes = sentBytesTotal;
        }
        const elapsedSec = Math.max(0.1, (now - startTime) / 1000);
        const avgBps = Math.max(0, (sentBytesTotal - startOffset) / elapsedSec);
        const effectiveBps = smoothedBps > 0 ? smoothedBps : avgBps;
        const remainingBytes = Math.max(0, rawFile.size - sentBytesTotal);
        const etaSec = effectiveBps > 0 ? remainingBytes / effectiveBps : 0;
        const pct = rawFile.size > 0 ? Math.min(99, Math.round((sentBytesTotal / rawFile.size) * 100)) : 99;
        setUploadProgress(pct);
        setUploadTelemetry({
          uploadedBytes: sentBytesTotal,
          totalBytes: rawFile.size,
          mbps: (effectiveBps * 8) / 1_000_000,
          mbPerSec: effectiveBps / (1024 * 1024),
          etaSec,
          filename: rawFile.name,
        });
      };

      const waitForOnline = () =>
        new Promise<void>((resolveOnline) => {
          if (typeof navigator === "undefined" || navigator.onLine !== false) {
            resolveOnline();
            return;
          }
          const done = () => {
            window.removeEventListener("online", done);
            resolveOnline();
          };
          window.addEventListener("online", done);
        });

      const syncServerBitfield = async () => {
        const stRes = await fetch(`/api/storage/upload/status/${encodeURIComponent(uploadId)}`, {
          credentials: "include",
          cache: "no-store",
        });
        if (!stRes.ok) return null;
        const stJson = (await stRes.json()) as { bitfield?: string; receivedBytes?: number };
        if (stJson.bitfield) {
          latestVerifiedSet = decodeBitfieldBase64(stJson.bitfield, pieceCount);
        }
        if (typeof stJson.receivedBytes === "number") {
          latestVerifiedBytes = stJson.receivedBytes;
        }
        return { bitfield: stJson.bitfield, receivedBytes: stJson.receivedBytes };
      };

      const runSwarmWithVerifiedSet = async (verifiedInput: Set<number>) => {
        const res = await runTorrentPieceSwarm({
          totalBytes: rawFile.size,
          pieceSizeBytes: chunkSize,
          initialVerifiedPieces: verifiedInput,
          isPaused: () => pauseRequestedRef.current,
          waitForOnline,
          syncServerStatus: syncServerBitfield,
          uploadPiece: async (piece, _attempt, onBytesProgress) => {
            const blob = rawFile.slice(piece.start, piece.end);
            const pieceSha256 = await computeBlobSha256Hex(blob);
            const pieceUrl = `/api/storage/upload/chunk/${encodeURIComponent(uploadId)}?index=${piece.index}&offset=${piece.start}`;
            const chunkRes = await uploadChunkWithProgress(pieceUrl, blob, onBytesProgress, pieceSha256);
            latestVerifiedSet.add(piece.index);
            if (typeof chunkRes.receivedBytes === "number") {
              latestVerifiedBytes = chunkRes.receivedBytes;
            }
            if (chunkRes.bitfield) {
              latestVerifiedSet = decodeBitfieldBase64(chunkRes.bitfield, pieceCount);
            }
            return chunkRes;
          },
          onSnapshot: (snap) => {
            latestVerifiedBytes = snap.verifiedBytes;
            setTorrentSwarm(snap);
            updateTelemetry(snap.totalSentBytes);
            if (snap.statusMessage) {
              setSmartUploadStatus({
                mode: "smart_mode",
                message: snap.statusMessage,
              });
            }
          },
          onSmartStatus: (st) => {
            setSmartUploadStatus({
              mode: st.mode === "smart_mode" ? "smart_mode" : "full_speed",
              etaSec: st.estimatedUploadSeconds,
              message:
                st.mode === "smart_mode"
                  ? `Smart Mode ON (${st.activeTransfers ?? 0} active) · Fair-share pacing`
                  : `Swarm active · SHA-256 verified pieces`,
            });
          },
        });
        latestVerifiedSet = res.verifiedPieces;
        latestVerifiedBytes = res.verifiedBytes;
      };

      try {
        await runSwarmWithVerifiedSet(latestVerifiedSet);
      } catch (loopErr) {
        hadError = true;
        abortAllActiveUploads();
        // Preserve exact server-verified bitfield so Resume continues with zero lost pieces
        if (uploadId) {
          setResumableUpload({
            uploadId,
            filename: rawFile.name,
            size: rawFile.size,
            receivedBytes: latestVerifiedBytes,
            chunkSizeBytes: chunkSize,
            bitfield: encodeBitfieldBase64(latestVerifiedSet, pieceCount),
            pieceCount,
            verifiedPiecesCount: latestVerifiedSet.size,
          });
        }
        throw loopErr;
      }

      // 4. Finalize upload atomically on server (with auto-retry & missing-piece self-healing)
      let finishedFile: PersistentFile | undefined;
      for (let finAttempt = 0; finAttempt < 8; finAttempt += 1) {
        if (pauseRequestedRef.current) throw new Error("UPLOAD_PAUSED");
        try {
          const completeRes = await fetch(`/api/storage/upload/complete/${encodeURIComponent(uploadId)}`, {
            method: "POST",
            credentials: "include",
          });
          if (completeRes.ok) {
            const json = (await completeRes.json()) as { file?: PersistentFile };
            finishedFile = json.file;
            break;
          }
          const errJson = (await completeRes.json().catch(() => null)) as {
            error?: string;
            code?: string;
            bitfield?: string;
          } | null;

          // Self-heal if server reports any missing pieces before finalization
          if (completeRes.status === 409 && errJson?.bitfield) {
            setSmartUploadStatus({
              mode: "smart_mode",
              message: "Re-verifying missing pieces with server before finalizing...",
            });
            latestVerifiedSet = decodeBitfieldBase64(errJson.bitfield, pieceCount);
            await runSwarmWithVerifiedSet(latestVerifiedSet);
            continue;
          }

          if (completeRes.status === 404) {
            try {
              localStorage.removeItem("spx_active_vault_upload");
            } catch {
              // ignore
            }
            setResumableUpload(null);
            void fetchPersistentFiles();
            const staleErr = new Error("SESSION_ALREADY_FINALIZED") as TorrentUploadError;
            staleErr.status = 404;
            throw staleErr;
          }

          if (completeRes.status === 401 || completeRes.status === 403 || completeRes.status === 507) {
            throw new Error(errJson?.error || `Failed to finalize upload (HTTP ${completeRes.status}).`);
          }

          if (finAttempt < 7) {
            const waitMs = Math.min(12_000, 1200 * Math.pow(1.6, finAttempt));
            setSmartUploadStatus({
              mode: "smart_mode",
              message: `Finalizing hiccup (HTTP ${completeRes.status}) — retrying finish (${finAttempt + 1}/8)...`,
            });
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
          throw new Error(errJson?.error || `Failed to finalize upload (HTTP ${completeRes.status}).`);
        } catch (finErr) {
          const typed = finErr as TorrentUploadError;
          if (
            typed.message === "UPLOAD_PAUSED" ||
            typed.message === "SESSION_ALREADY_FINALIZED" ||
            typed.status === 401 ||
            typed.status === 403 ||
            typed.status === 404 ||
            typed.status === 507
          ) {
            hadError = true;
            if (typed.message !== "SESSION_ALREADY_FINALIZED") {
              setResumableUpload({
                uploadId,
                filename: rawFile.name,
                size: rawFile.size,
                receivedBytes: latestVerifiedBytes,
                chunkSizeBytes: chunkSize,
                bitfield: encodeBitfieldBase64(latestVerifiedSet, pieceCount),
                pieceCount,
                verifiedPiecesCount: latestVerifiedSet.size,
              });
            }
            throw typed;
          }
          if (finAttempt < 7) {
            await waitForOnline();
            const waitMs = Math.min(12_000, 1200 * Math.pow(1.6, finAttempt));
            setSmartUploadStatus({
              mode: "smart_mode",
              message: `Network blip while finalizing — auto-retrying (${finAttempt + 1}/8)...`,
            });
            await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
          hadError = true;
          setResumableUpload({
            uploadId,
            filename: rawFile.name,
            size: rawFile.size,
            receivedBytes: latestVerifiedBytes,
            chunkSizeBytes: chunkSize,
            bitfield: encodeBitfieldBase64(latestVerifiedSet, pieceCount),
            pieceCount,
            verifiedPiecesCount: latestVerifiedSet.size,
          });
          throw finErr;
        }
      }

      if (finishedFile) {
        setPersistentFiles((prev) => [finishedFile!, ...prev.filter((f) => f.id !== finishedFile!.id)]);
        setRecentlyUploadedIds((prev) =>
          prev.includes(finishedFile!.id) ? prev : [finishedFile!.id, ...prev],
        );
        const totalElapsedSec = Math.max(0.1, (performance.now() - startTime) / 1000);
        const bytesTransferred = Math.max(0, rawFile.size - startOffset);
        const avgMbps = ((bytesTransferred / totalElapsedSec) * 8) / 1_000_000;
        setCompletedUpload({
          file: finishedFile,
          elapsedSec: totalElapsedSec,
          avgMbps,
        });
        // Auto-queue background target delivery if user enabled it before upload
        if (autoTargetEnabled && autoTargetUrl.trim()) {
          try {
            const isAutoSftpOrFtp = autoTargetMode === "sftp" || autoTargetMode === "ftp";
            const parsedAutoPort = autoTargetPort.trim() ? Number(autoTargetPort.trim()) : undefined;
            await enqueueTargetJob({
              fileId: finishedFile.id,
              targetUrl: autoTargetUrl.trim(),
              mode: autoTargetMode,
              ...(isAutoSftpOrFtp
                ? {
                    ...(parsedAutoPort ? { port: parsedAutoPort } : {}),
                    username: autoTargetUsername.trim(),
                    password: autoTargetPassword,
                    ...(autoTargetMode === "ftp" ? { useTls: autoTargetUseTls } : {}),
                    targetDirectory: autoTargetDirectory.trim() || "/",
                  }
                : {}),
              ...(autoTargetMode === "ptero_pull" ? { targetDirectory: autoTargetDirectory.trim() || "/" } : {}),
              ...(isAutoSftpOrFtp ? {} : { authHeader: autoTargetAuthHeader.trim() }),
            });
          } catch (targetErr) {
            setUploadError(
              `File uploaded, but target delivery could not start: ${
                targetErr instanceof Error ? targetErr.message : "Invalid target URL."
              }`,
            );
          }
        }
      }
      try {
        localStorage.removeItem("spx_active_vault_upload");
      } catch {
        // ignore
      }
      setUploadProgress(100);
      // Fire desktop notification once upload finishes (even if user switched tabs)
      try {
        if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
          const note = new Notification("Upload complete — SparrowX Drop", {
            body: `${rawFile.name} (${formatByteProgress(rawFile.size)}) is saved in your Vault and ready to share.`,
            icon: "/logos/sparrowx-drop.png",
            tag: `spx-upload-${uploadId}`,
          });
          note.onclick = () => {
            window.focus();
            note.close();
          };
        }
      } catch {
        // Ignore Notification errors
      }
      if (!hadError) {
        setUploadProgress(0);
        setUploadTelemetry(null);
        setSmartUploadStatus(null);
        setTorrentSwarm(null);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Upload paused due to a network error.";
      if (msg === "UPLOAD_PAUSED") {
        setUploadError(null);
      } else if (msg === "SESSION_ALREADY_FINALIZED") {
        setUploadError("This upload session already completed or expired — refreshed your file list above.");
      } else {
        setUploadError(`${msg} Every verified piece is saved — click Resume or drop the same file to continue.`);
      }
    } finally {
      abortAllActiveUploads();
      if (wakeLock?.release) {
        void wakeLock.release().catch(() => {});
      }
      setUploadingPersistent(false);
    }
  };

  const [deleteFileTarget, setDeleteFileTarget] = useState<{ id: string; name: string } | null>(null);
  const [deletingFile, setDeletingFile] = useState(false);

  // Delete persistent file
  const handleDeletePersistentFile = (id: string, name: string) => {
    setDeleteFileTarget({ id, name });
  };

  const confirmDeletePersistentFile = async () => {
    if (!deleteFileTarget) return;
    const { id, name } = deleteFileTarget;
    const previousFiles = persistentFiles;
    // Optimistic instant UI removal — rollback automatically if server rejects
    setDeleteFileTarget(null);
    setDeletingFile(true);
    setPersistentFiles((prev) => {
      const updated = prev.filter((f) => f.id !== id);
      try {
        localStorage.setItem("sparrowx_persistent_files", JSON.stringify(updated));
      } catch {
        // ignore storage quota errors
      }
      return updated;
    });
    try {
      const res = await fetch(`/api/storage/files/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok && res.status !== 404) {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch {
      setPersistentFiles(previousFiles);
      try {
        localStorage.setItem("sparrowx_persistent_files", JSON.stringify(previousFiles));
      } catch {
        // ignore storage quota errors
      }
      setUploadError(`Could not delete ${name}. Please retry.`);
    } finally {
      setDeletingFile(false);
    }
  };

  const copyPersistentLink = (file: PersistentFile) => {
    navigator.clipboard.writeText(file.url);
    setCopiedPersistentId(file.id);
    setTimeout(() => setCopiedPersistentId(null), 2000);
  };

  // =========================================================================
  // 2. EPHEMERAL ZERO-DISK P2P DROP STATE (15-min RAM Burn)
  // =========================================================================
  const [ephemeralFile, setEphemeralFile] = useState<StagedFile | null>(null);
  const [encrypting, setEncrypting] = useState<boolean>(false);
  const [secretKeyHex, setSecretKeyHex] = useState<string>("");
  const [ephemeralShareLink, setEphemeralShareLink] = useState<string>("");
  const [directShareLink, setDirectShareLink] = useState<string>("");
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [copiedDirectLink, setCopiedDirectLink] = useState<boolean>(false);
  const [ttlSeconds, setTtlSeconds] = useState<number>(15 * 60);
  const [selectedTtlMinutes, setSelectedTtlMinutes] = useState<number>(15);
  const [burnAfterDownload, setBurnAfterDownload] = useState<boolean>(true);
  const [activeDropId, setActiveDropId] = useState<string | null>(null);
  const [activeDeleteToken, setActiveDeleteToken] = useState<string | null>(null);
  const [relayMode, setRelayMode] = useState<"server_ram" | "local_only">("server_ram");
  const [sessionActive, setSessionActive] = useState<boolean>(false);
  const [burnNotice, setBurnNotice] = useState<string | null>(null);
  const [verifiedIncomingSha256, setVerifiedIncomingSha256] = useState<string | null>(null);

  // Incoming Drop Receiver State (for visitors opening a drop link)
  const [incomingDrop, setIncomingDrop] = useState<{
    dropId: string | null;
    keyHex: string | null;
    filename: string;
  } | null>(null);
  const [decrypting, setDecrypting] = useState<boolean>(false);
  const [decryptError, setDecryptError] = useState<string | null>(null);
  const [downloadSuccess, setDownloadSuccess] = useState<boolean>(false);

  // Incoming Persistent File Receiver State (for visitors opening /f/:id or ?f=:id)
  const [incomingPersistentId, setIncomingPersistentId] = useState<string | null>(null);
  const [persistentFileInfo, setPersistentFileInfo] = useState<PersistentFile | null>(null);
  const [persistentLoading, setPersistentLoading] = useState<boolean>(false);
  const [persistentDownloadSuccess, setPersistentDownloadSuccess] = useState<boolean>(false);

  // Check URL on mount for incoming drop or file parameters
  useEffect(() => {
    if (typeof window === "undefined") return;
    const pathname = window.location.pathname;
    const searchParams = new URLSearchParams(window.location.search);
    const hashStr = window.location.hash.replace(/^#/, "");
    const hashParams = new URLSearchParams(hashStr);

    // 1. Check for ephemeral drop
    const dropId = searchParams.get("drop") || hashParams.get("drop");
    const keyHex = hashParams.get("key") || searchParams.get("key");
    const rawName = searchParams.get("name") || hashParams.get("name");

    if (dropId || keyHex) {
      setIncomingDrop({
        dropId: dropId || null,
        keyHex: keyHex || null,
        filename: rawName ? decodeURIComponent(rawName) : "encrypted-drop.bin",
      });
      setActiveMode("ephemeral");
    }

    // 2. Check for persistent file (/f/:id or ?f=:id)
    const matchF = pathname.match(/^\/f\/([a-zA-Z0-9_-]+)/);
    const queryF = searchParams.get("f");
    const fileId = matchF ? matchF[1] : queryF;

    if (fileId) {
      setIncomingPersistentId(fileId);
      setPersistentLoading(true);

      const checkLocalFallback = () => {
        try {
          const local = localStorage.getItem("sparrowx_persistent_files");
          if (local) {
            const parsed: PersistentFile[] = JSON.parse(local);
            const found = parsed.find((item) => item.id === fileId);
            if (found) {
              setPersistentFileInfo(found);
              return true;
            }
          }
        } catch {
          // Ignore malformed localStorage cache
        }
        return false;
      };

      fetch(`/api/storage/file/${fileId}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data && data.name) {
            setPersistentFileInfo(data);
          } else {
            fetch("/api/storage/files")
              .then((r) => r.json())
              .then((list: PersistentFile[]) => {
                const found = Array.isArray(list) ? list.find((item) => item.id === fileId) : null;
                if (found) {
                  setPersistentFileInfo(found);
                } else {
                  checkLocalFallback();
                }
              })
              .catch(() => {
                checkLocalFallback();
              });
          }
        })
        .catch(() => {
          checkLocalFallback();
        })
        .finally(() => setPersistentLoading(false));
    }
  }, []);

  const handleDownloadPersistentFileDirect = () => {
    if (!incomingPersistentId) return;

    // Direct browser RAM download for client-stored / fallback payloads
    const persistentBase64 = (persistentFileInfo as (PersistentFile & { base64Data?: string }) | null)?.base64Data;
    if (persistentFileInfo && persistentBase64) {
      const a = document.createElement("a");
      a.href = `data:${persistentFileInfo.type || "application/octet-stream"};base64,${persistentBase64}`;
      a.download = persistentFileInfo.name || "downloaded-file";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setPersistentDownloadSuccess(true);
      return;
    }

    const a = document.createElement("a");
    a.href = `/api/storage/download/${incomingPersistentId}`;
    a.download = persistentFileInfo?.name || "downloaded-file";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setPersistentDownloadSuccess(true);
  };

  const fileBufferRef = useRef<ArrayBuffer | null>(null);
  const ephemeralInputRef = useRef<HTMLInputElement | null>(null);

  const processAndEncryptFile = async (rawFile: File) => {
    const MAX_BURN_RAW_BYTES = 18 * 1024 * 1024; // ~24 MB after base64 + JSON (fits server 25 MB RAM cap)
    if (rawFile.size > MAX_BURN_RAW_BYTES) {
      if (isDropPremium) {
        setBurnNotice(null);
        setActiveMode("storage");
        void handleUploadPersistentFile(rawFile);
        return;
      }
      setBurnNotice(
        "File exceeds 18 MB limit for Burn RAM transfer (25 MB encrypted). Switch to Vault or upgrade for larger chunked uploads.",
      );
      return;
    }
    setEncrypting(true);
    setBurnNotice(null);

    try {
      const buffer = await rawFile.arrayBuffer();
      // Compute real cryptographic SHA-256 digest of plaintext for end-to-end integrity verification
      const digestBuf = await window.crypto.subtle.digest("SHA-256", buffer);
      const plaintextSha256 = Array.from(new Uint8Array(digestBuf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");

      const key = await window.crypto.subtle.generateKey(
        { name: "AES-GCM", length: 256 },
        true,
        ["encrypt", "decrypt"]
      );

      const exportedKey = await window.crypto.subtle.exportKey("raw", key);
      const keyHex = Array.from(new Uint8Array(exportedKey))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");

      const iv = window.crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await window.crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        key,
        buffer
      );

      // Combine IV (12 bytes) + Encrypted ciphertext
      const combined = new Uint8Array(iv.length + encrypted.byteLength);
      combined.set(iv, 0);
      combined.set(new Uint8Array(encrypted), iv.length);

      // Fast chunked Base64 encoding (prevents O(n^2) string-concat freeze on multi-MB files)
      const CHUNK_SIZE = 0x4000; // 16 KB chunks — safe on all JS engines
      const binaryChunks: string[] = [];
      for (let i = 0; i < combined.byteLength; i += CHUNK_SIZE) {
        binaryChunks.push(String.fromCharCode(...combined.subarray(i, i + CHUNK_SIZE)));
      }
      const base64Ciphertext = btoa(binaryChunks.join(""));

      const dropIdBytes = new Uint8Array(12);
      crypto.getRandomValues(dropIdBytes);
      const dropId = `spx_drop_${Array.from(dropIdBytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;

      // Post encrypted ciphertext into server RAM (Zero bytes to disk) with 30s timeout so UI never hangs
      let uploadedToServer = false;
      let serverDeleteToken: string | null = null;
      const uploadAbort = new AbortController();
      const uploadTimer = window.setTimeout(() => uploadAbort.abort(), 30_000);
      try {
        const res = await fetch(`/api/drop/payload/${dropId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: uploadAbort.signal,
          body: JSON.stringify({
            id: dropId,
            ciphertext: base64Ciphertext,
            filename: rawFile.name,
            type: rawFile.type,
            size: rawFile.size,
            sha256: plaintextSha256,
            burnAfterDownload,
            maxDownloads: burnAfterDownload ? 1 : 25,
            ttlMinutes: selectedTtlMinutes,
          }),
        });
        if (res.ok) {
          uploadedToServer = true;
          const payload = (await res.json().catch(() => null)) as { deleteToken?: string } | null;
          serverDeleteToken = payload?.deleteToken ?? null;
        } else {
          const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
          setBurnNotice(
            errJson?.error
              ? `Server RAM relay rejected payload (${errJson.error}). Link is cached in this browser tab only.`
              : `Server RAM relay unavailable (HTTP ${res.status}). Link works in this browser only.`,
          );
        }
      } catch (uploadErr) {
        const isTimeout = uploadErr instanceof Error && uploadErr.name === "AbortError";
        setBurnNotice(
          isTimeout
            ? "Upload timed out after 30s (server busy or 502). Link is cached in this browser tab only — please retry."
            : "Edge RAM relay unreachable. Link is cached in this browser tab only.",
        );
      } finally {
        window.clearTimeout(uploadTimer);
      }

      // Also cache in sessionStorage so same-browser / local tab always succeeds
      try {
        sessionStorage.setItem(`spx_drop_${dropId}`, JSON.stringify({
          ciphertext: base64Ciphertext,
          filename: rawFile.name,
          type: rawFile.type,
          size: rawFile.size,
          sha256: plaintextSha256,
        }));
      } catch {
        // Ignore sessionStorage quota limits for large files
      }

      fileBufferRef.current = combined.buffer;
      const staged: StagedFile = {
        name: rawFile.name,
        size: rawFile.size,
        type: rawFile.type || "application/octet-stream",
        encryptedBytesLength: combined.byteLength,
        hash: plaintextSha256,
      };

      setEphemeralFile(staged);
      setActiveDropId(dropId);
      setActiveDeleteToken(serverDeleteToken);
      setRelayMode(uploadedToServer ? "server_ram" : "local_only");
      setSecretKeyHex(keyHex);

      const origin = typeof window !== "undefined" ? window.location.origin : "https://file.sparrowx.net";
      const isFileDomain =
        typeof window !== "undefined" &&
        (window.location.hostname.startsWith("file.") ||
          window.location.hostname.startsWith("drop.") ||
          window.location.hostname.startsWith("share."));

      // Canonical link on file.sparrowx.net
      const canonicalLink = `https://file.sparrowx.net/?drop=${dropId}#key=${keyHex}&name=${encodeURIComponent(rawFile.name)}`;
      // Direct origin link (guaranteed to work immediately on current domain)
      const currentHostLink = isFileDomain
        ? `${origin}/?drop=${dropId}#key=${keyHex}&name=${encodeURIComponent(rawFile.name)}`
        : `${origin}/drop?drop=${dropId}#key=${keyHex}&name=${encodeURIComponent(rawFile.name)}`;

      setEphemeralShareLink(isFileDomain ? canonicalLink : currentHostLink);
      setDirectShareLink(currentHostLink);
      setSessionActive(true);
      setTtlSeconds(selectedTtlMinutes * 60);
    } catch (err) {
      const detail = err instanceof Error && err.message ? ` (${err.message})` : "";
      setBurnNotice(`Failed to encrypt file in browser memory${detail}.`);
    } finally {
      setEncrypting(false);
    }
  };

  // Receiver decryption & download handler
  const handleDecryptAndDownloadIncoming = async () => {
    if (!incomingDrop?.keyHex) {
      setDecryptError("Decryption key missing from URL hash. Make sure you copy the entire link with #key=...");
      return;
    }

    setDecrypting(true);
    setDecryptError(null);

    try {
      let base64Ciphertext = "";
      let expectedSha256 = "";

      // 1. Fetch from server RAM endpoint
      if (incomingDrop.dropId) {
        try {
          const res = await fetch(`/api/drop/payload/${incomingDrop.dropId}`);
          if (res.ok) {
            const data = await res.json();
            base64Ciphertext = data.ciphertext;
            if (typeof data.sha256 === "string") expectedSha256 = data.sha256;
          }
        } catch {
          // Silent fallback to local cache
        }
      }

      // 2. Fallback to local sessionStorage if on same browser
      if (!base64Ciphertext && incomingDrop.dropId) {
        try {
          const cached = sessionStorage.getItem(`spx_drop_${incomingDrop.dropId}`);
          if (cached) {
            const parsed = JSON.parse(cached);
            base64Ciphertext = parsed.ciphertext;
            if (typeof parsed.sha256 === "string") expectedSha256 = parsed.sha256;
          }
        } catch {
          // Ignore malformed localStorage cache
        }
      }

      if (!base64Ciphertext) {
        throw new Error(
          "Encrypted drop not found in RAM, already burned after download, or TTL has expired. Please request a new drop from the sender."
        );
      }

      // Convert base64 to Uint8Array
      const binary = atob(base64Ciphertext);
      const combined = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        combined[i] = binary.charCodeAt(i);
      }

      if (combined.byteLength < 13) {
        throw new Error("Ciphertext too small or invalid IV");
      }

      // First 12 bytes is IV, remainder is ciphertext
      const iv = combined.slice(0, 12);
      const ciphertext = combined.slice(12);

      // Validate & import 256-bit hex key safely
      const keyHex = incomingDrop.keyHex.trim();
      if (!/^[0-9a-fA-F]{64}$/.test(keyHex)) {
        throw new Error("Malformed decryption key in URL fragment (expected 64 hex characters).");
      }
      const hexPairs = keyHex.match(/.{2}/g);
      if (!hexPairs) {
        throw new Error("Malformed decryption key in URL fragment.");
      }
      const keyBytes = new Uint8Array(hexPairs.map((byte) => parseInt(byte, 16)));

      const cryptoKey = await window.crypto.subtle.importKey(
        "raw",
        keyBytes,
        { name: "AES-GCM" },
        false,
        ["decrypt"]
      );

      const decrypted = await window.crypto.subtle.decrypt(
        { name: "AES-GCM", iv },
        cryptoKey,
        ciphertext
      );

      // Verify SHA-256 plaintext digest when provided by sender
      const actualDigestBuf = await window.crypto.subtle.digest("SHA-256", decrypted);
      const actualSha256 = Array.from(new Uint8Array(actualDigestBuf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      if (expectedSha256 && expectedSha256.toLowerCase() !== actualSha256.toLowerCase()) {
        throw new Error("SHA-256 integrity verification failed! Payload may have been altered.");
      }
      setVerifiedIncomingSha256(actualSha256);

      // Trigger file download
      const blob = new Blob([decrypted], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = incomingDrop.filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setDownloadSuccess(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "";
      setDecryptError(msg || "Failed to decrypt file. Key mismatch or corrupted bytes.");
    } finally {
      setDecrypting(false);
    }
  };

  const burnSession = useCallback(
    (reason = "Session destroyed by sender") => {
      if (activeDropId) {
        try {
          sessionStorage.removeItem(`spx_drop_${activeDropId}`);
        } catch {
          // ignore
        }
        const headers: Record<string, string> = {};
        if (activeDeleteToken) {
          headers["x-drop-delete-token"] = activeDeleteToken;
        }
        void fetch(`/api/drop/payload/${encodeURIComponent(activeDropId)}`, {
          method: "DELETE",
          credentials: "include",
          headers,
        }).catch(() => {});
      }
      if (fileBufferRef.current) {
        new Uint8Array(fileBufferRef.current).fill(0);
        fileBufferRef.current = null;
      }
      setActiveDropId(null);
      setActiveDeleteToken(null);
      setEphemeralFile(null);
      setSecretKeyHex("");
      setEphemeralShareLink("");
      setSessionActive(false);
      setBurnNotice(reason);
    },
    [activeDropId, activeDeleteToken],
  );

  useEffect(() => {
    const handleBeforeUnload = () => {
      if (sessionActive && fileBufferRef.current) {
        new Uint8Array(fileBufferRef.current).fill(0);
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [sessionActive]);

  useEffect(() => {
    if (!sessionActive) return;
    const interval = setInterval(() => {
      setTtlSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          burnSession("TTL expired: 15-minute session lifetime reached. File purged from RAM.");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [sessionActive, burnSession]);

  const formatTtl = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  };

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const getFileIcon = (mimeOrName: string) => {
    const lower = mimeOrName.toLowerCase();
    if (lower.includes("image") || lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".svg"))
      return <FileImage className="size-4 text-purple-400" />;
    if (lower.includes("video") || lower.endsWith(".mp4") || lower.endsWith(".mov"))
      return <FileVideo className="size-4 text-blue-400" />;
    if (lower.includes("audio") || lower.endsWith(".mp3") || lower.endsWith(".wav"))
      return <FileAudio className="size-4 text-purple-400" />;
    if (lower.includes("zip") || lower.includes("tar") || lower.endsWith(".gz") || lower.endsWith(".7z"))
      return <FileArchive className="size-4 text-purple-400" />;
    if (lower.includes("json") || lower.includes("javascript") || lower.endsWith(".ts") || lower.endsWith(".py") || lower.endsWith(".sql"))
      return <FileCode className="size-4 text-purple-400" />;
    return <FileText className="size-4 text-zinc-400" />;
  };

  const getLargeFileIcon = (mimeOrName: string) => {
    const lower = mimeOrName.toLowerCase();
    if (lower.includes("image") || lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".svg") || lower.endsWith(".webp") || lower.endsWith(".gif"))
      return <FileImage className="size-12 text-purple-400" />;
    if (lower.includes("video") || lower.endsWith(".mp4") || lower.endsWith(".mov") || lower.endsWith(".mkv") || lower.endsWith(".webm") || lower.endsWith(".avi"))
      return <FileVideo className="size-12 text-blue-400" />;
    if (lower.includes("audio") || lower.endsWith(".mp3") || lower.endsWith(".wav") || lower.endsWith(".ogg") || lower.endsWith(".flac"))
      return <FileAudio className="size-12 text-purple-400" />;
    if (lower.includes("zip") || lower.includes("tar") || lower.endsWith(".gz") || lower.endsWith(".7z") || lower.endsWith(".rar") || lower.endsWith(".iso"))
      return <FileArchive className="size-12 text-purple-400" />;
    if (lower.includes("json") || lower.includes("javascript") || lower.endsWith(".ts") || lower.endsWith(".py") || lower.endsWith(".sql") || lower.endsWith(".html") || lower.endsWith(".css") || lower.endsWith(".sh"))
      return <FileCode className="size-12 text-purple-400" />;
    return <FileText className="size-12 text-zinc-300" />;
  };

  // Filtered persistent files
  const filteredPersistentFiles = persistentFiles.filter((f) =>
    f.name.toLowerCase().includes(fileSearchQuery.toLowerCase())
  );

  const totalDiskUsedBytes = persistentFiles.reduce((acc, f) => acc + f.size, 0);
  const totalDownloads = persistentFiles.reduce((acc, f) => acc + (f.downloads || 0), 0);

  return (
    <div
      className="spx-dash-root min-h-[100dvh] bg-[#000000] text-white flex flex-col font-sans overflow-x-clip selection:bg-[#A855F7] selection:text-white"
      data-dash-theme={dashTheme}
    >
      <FreeServiceAdSense />
      {/* STICKY HEADER */}
      <header className="border-b border-white/[0.08] bg-[#000000]/85 sticky top-0 z-40 backdrop-blur-xl">
        <div className="max-w-5xl mx-auto h-14 sm:h-15 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0 min-w-0">
            <img
              src="/logos/sparrowx-drop.png"
              alt="SparrowX Drop"
              width={32}
              height={32}
              className="size-7 sm:size-8 object-contain shrink-0 drop-shadow-[0_4px_12px_rgba(255,255,255,0.2)]"
            />
            <span className="font-semibold text-sm tracking-tight text-white">SparrowX</span>
            <span className="px-2 py-0.5 rounded-full bg-purple-500/12 border border-purple-500/25 text-[11px] font-medium text-purple-300">
              Drop
            </span>
          </div>

          {/* Center Navigation & Mode Switcher */}
          <div className="hidden md:flex items-center gap-5">
            <nav aria-label="Drop Mode Switcher" className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#080808] p-1 text-xs font-medium">
              <button
                type="button"
                aria-pressed={activeMode === "ephemeral"}
                onClick={() => {
                  setActiveMode("ephemeral");
                  setIncomingDrop(null);
                  setIncomingPersistentId(null);
                }}
                className={`h-8 px-3 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 ${
                  activeMode === "ephemeral"
                    ? "bg-[#A855F7] text-white font-semibold shadow-sm"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <span aria-hidden="true">🔥</span>
                <span>Burn</span>
              </button>
              <button
                type="button"
                aria-pressed={activeMode === "storage"}
                onClick={() => {
                  setActiveMode("storage");
                  setIncomingDrop(null);
                  setIncomingPersistentId(null);
                }}
                className={`h-8 px-3 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 ${
                  activeMode === "storage"
                    ? "bg-[#A855F7] text-white font-semibold shadow-sm"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <Lock className="size-3.5" aria-hidden="true" />
                <span>Vault</span>
              </button>
            </nav>

            <a href="#drop-pricing" className="text-xs font-medium text-zinc-400 hover:text-white transition-colors">
              Pricing
            </a>
          </div>

          {/* Right Vault Account Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 text-xs shrink-0">
            <DashboardThemeToggle compact />
            <SparrowxWalletPill className="hidden sm:inline-flex h-9" compact customerEmail={vaultUser?.email || ""} />
            {isVaultAuthenticated && vaultUser ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setActiveMode("storage");
                    setIncomingDrop(null);
                    setIncomingPersistentId(null);
                  }}
                  aria-label={`Open vault for ${vaultUser.email}`}
                  className="inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-0 sm:h-9 px-2.5 sm:px-3 rounded-lg bg-purple-500/12 border border-purple-500/30 text-purple-200 hover:bg-purple-500/20 transition-colors cursor-pointer font-mono text-[11px]"
                >
                  <ShieldCheck className="size-3.5 shrink-0 text-purple-300" aria-hidden="true" />
                  <span className="hidden sm:inline max-w-[140px] truncate">{vaultUser.email}</span>
                  <span className="sm:hidden">Vault</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearSessionToken();
                    localStorage.removeItem("sparrowx_vault_session");
                    localStorage.removeItem("sparrowx_auth_user");
                    setVaultUser(null);
                    setIsVaultAuthenticated(false);
                    void clearMasterSsoSession();
                  }}
                  className="min-h-[40px] sm:min-h-0 sm:h-9 px-2.5 sm:px-3 rounded-lg border border-white/[0.1] bg-[#080808] hover:border-white/25 text-zinc-300 hover:text-white transition-colors cursor-pointer font-medium whitespace-nowrap"
                >
                  Sign Out
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setActiveMode("storage");
                  setIncomingDrop(null);
                  setIncomingPersistentId(null);
                }}
                className="inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-0 sm:h-9 px-3 sm:px-3.5 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] text-white font-semibold transition-colors cursor-pointer shadow-sm whitespace-nowrap"
              >
                <Lock className="size-3.5" aria-hidden="true" />
                <span>Vault Sign In</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-8 py-8 sm:py-14 space-y-8 sm:space-y-10 min-w-0">
        {/* Compact Mobile Mode Switcher */}
        {(!incomingDrop && !incomingPersistentId) && (
          <div className="flex md:hidden justify-center w-full">
            <div className="w-full grid grid-cols-2 p-1 rounded-xl border border-white/[0.08] bg-[#080808] gap-1">
              <button
                type="button"
                aria-pressed={activeMode === "ephemeral"}
                onClick={() => {
                  setActiveMode("ephemeral");
                  setIncomingDrop(null);
                  setIncomingPersistentId(null);
                }}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                  activeMode === "ephemeral"
                    ? "bg-[#A855F7] text-white font-semibold"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <span aria-hidden="true">🔥</span>
                <span>Burn</span>
              </button>

              <button
                type="button"
                aria-pressed={activeMode === "storage"}
                onClick={() => {
                  setActiveMode("storage");
                  setIncomingDrop(null);
                  setIncomingPersistentId(null);
                }}
                className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                  activeMode === "storage"
                    ? "bg-[#A855F7] text-white font-semibold"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <Lock className="size-3.5 shrink-0" aria-hidden="true" />
                <span>Vault</span>
              </button>
            </div>
          </div>
        )}
        {/* ================================================================= */}
        {/* WELCOMING RECEIVER DOWNLOAD PORTAL (For Incoming Shared Links)   */}
        {/* ================================================================= */}
        {(incomingDrop || incomingPersistentId) && (
          <div className="space-y-8 max-w-3xl mx-auto">
            {/* 1. Loading State for Persistent File */}
            {incomingPersistentId && persistentLoading && (
              <div
                role="status"
                aria-live="polite"
                aria-label="Loading shared file…"
                className="rounded-2xl border border-white/[0.09] bg-[#080808] p-6 sm:p-8 space-y-6 shadow-2xl"
              >
                <span className="sr-only">Loading file {incomingPersistentId}…</span>
                <div className="flex items-start gap-4">
                  <Skeleton className="size-12 rounded-xl shrink-0" />
                  <div className="space-y-2.5 flex-1 min-w-0">
                    <Skeleton className="h-6 w-56 max-w-full" />
                    <Skeleton className="h-3.5 w-40 max-w-full" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Skeleton className="h-14 rounded-xl" />
                  <Skeleton className="h-14 rounded-xl" />
                  <Skeleton className="h-14 rounded-xl" />
                </div>
                <Skeleton className="h-11 w-full rounded-xl" />
              </div>
            )}

            {/* 2. File Not Found State for Persistent File */}
            {incomingPersistentId && !persistentLoading && !persistentFileInfo && (
              <div className="rounded-2xl border border-purple-500/30 bg-[#080808] p-10 text-center space-y-5 shadow-2xl">
                <div className="size-12 rounded-xl bg-purple-500/12 border border-purple-500/25 text-purple-300 grid place-items-center mx-auto">
                  <AlertTriangle className="size-6" aria-hidden="true" />
                </div>
                <div className="space-y-2">
                  <h1 className="text-2xl font-semibold text-white tracking-tight">
                    File not found
                  </h1>
                  <p className="text-sm text-zinc-400 max-w-md mx-auto leading-relaxed">
                    This file was deleted or the link has expired.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIncomingPersistentId(null);
                    resetDropVaultHistoryPath();
                  }}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] text-white font-semibold text-xs cursor-pointer shadow-sm transition-colors"
                >
                  <span>Go to SparrowX Drop</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* 3. Persistent File Welcoming Receiver Card */}
            {incomingPersistentId && !persistentLoading && persistentFileInfo && (
              <div className="rounded-2xl border border-white/[0.09] bg-[#080808] p-4 sm:p-8 md:p-10 shadow-2xl space-y-6 sm:space-y-7 relative overflow-hidden min-w-0">
                <div className="text-center space-y-2.5 relative z-10">
                  <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                    Your file is ready
                  </h1>
                  <p className="text-sm text-zinc-400 max-w-lg mx-auto leading-relaxed">
                    Direct download — no ads, no wait timers, no speed limits.
                  </p>
                </div>

                {/* File Showcase Box */}
                <div className="p-4 sm:p-5 rounded-xl bg-[#000000] border border-white/[0.08] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 relative z-10 min-w-0">
                  <div className="flex items-center gap-3 sm:gap-4 min-w-0 w-full sm:w-auto">
                    <div className="size-12 sm:size-14 rounded-xl bg-[#0D0D0D] border border-white/[0.09] grid place-items-center shrink-0">
                      {getLargeFileIcon(persistentFileInfo.name)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm sm:text-lg font-semibold text-white break-words sm:truncate tracking-tight" title={persistentFileInfo.name}>
                        {persistentFileInfo.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1 font-mono text-xs text-zinc-400 tabular-nums">
                        <span className="font-semibold text-purple-300">{formatSize(persistentFileInfo.size)}</span>
                        <span className="text-zinc-600" aria-hidden="true">•</span>
                        <span>{new Date(persistentFileInfo.createdAt).toLocaleDateString()}</span>
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-purple-500/12 border border-purple-500/25 text-purple-300 text-xs font-medium">
                      <Check className="size-3.5" aria-hidden="true" />
                      Verified
                    </span>
                  </div>
                </div>

                {/* Download Success Banner */}
                {persistentDownloadSuccess && (
                  <div role="status" aria-live="polite" className="p-4 rounded-xl bg-purple-500/10 border border-purple-500/30 text-purple-200 text-xs flex items-center gap-3">
                    <CheckCircle2 className="size-5 text-purple-400 shrink-0" aria-hidden="true" />
                    <div>
                      <p className="font-semibold text-white">Download started</p>
                      <p className="text-zinc-400">Check your browser&apos;s downloads.</p>
                    </div>
                  </div>
                )}

                {/* Main Action Buttons */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-1 relative z-10">
                  <button
                    type="button"
                    onClick={handleDownloadPersistentFileDirect}
                    className="w-full sm:w-auto min-h-[44px] px-6 sm:px-7 py-3 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] text-white font-semibold text-sm shadow-sm transition-colors flex items-center justify-center gap-2.5 cursor-pointer group"
                  >
                    <Download className="size-4 group-hover:translate-y-0.5 transition-transform shrink-0" aria-hidden="true" />
                    <span className="truncate">Download file ({formatSize(persistentFileInfo.size)})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIncomingPersistentId(null);
                      resetDropVaultHistoryPath();
                    }}
                    className="w-full sm:w-auto min-h-[44px] px-5 py-3 rounded-lg border border-white/[0.1] bg-[#000000] hover:bg-white/[0.06] text-zinc-200 text-sm font-medium transition-colors cursor-pointer"
                  >
                    Upload your own files
                  </button>
                </div>

                {/* Direct Link & Download Endpoint */}
                <div className="p-3.5 rounded-xl bg-[#000000] border border-white/[0.07] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 text-xs min-w-0">
                  <div className="text-zinc-400 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 min-w-0 font-mono">
                    <span className="text-zinc-500 shrink-0 font-sans">Direct link</span>
                    <span className="text-purple-300 break-all sm:truncate select-all">
                      {typeof window !== "undefined" ? `${window.location.origin}/f/${persistentFileInfo.id}` : `/f/${persistentFileInfo.id}`}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof window !== "undefined") {
                          navigator.clipboard.writeText(`${window.location.origin}/f/${persistentFileInfo.id}`);
                          setCopiedPersistentId(persistentFileInfo.id);
                          setTimeout(() => setCopiedPersistentId(null), 2500);
                        }
                      }}
                      className="flex-1 sm:flex-initial min-h-[44px] sm:min-h-[32px] px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#0D0D0D] hover:bg-white/[0.08] text-zinc-200 transition-colors cursor-pointer flex items-center justify-center gap-1.5 font-medium"
                    >
                      {copiedPersistentId === persistentFileInfo.id ? <Check className="size-3.5 text-purple-300" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
                      <span>{copiedPersistentId === persistentFileInfo.id ? "Copied" : "Copy link"}</span>
                    </button>
                    <a
                      href={`/api/storage/download/${persistentFileInfo.id}`}
                      className="flex-1 sm:flex-initial min-h-[44px] sm:min-h-[32px] px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#0D0D0D] hover:bg-white/[0.08] text-zinc-200 transition-colors flex items-center justify-center gap-1.5 font-medium"
                      target="_blank"
                      rel="noreferrer"
                    >
                      <ExternalLink className="size-3.5" aria-hidden="true" />
                      <span>Raw stream</span>
                    </a>
                  </div>
                </div>

                {/* Trust Guarantees */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-4 border-t border-white/[0.07]">
                  <div className="p-4 rounded-xl bg-[#000000] border border-white/[0.06] space-y-1">
                    <div className="flex items-center gap-2 text-white text-xs font-semibold">
                      <Zap className="size-3.5 text-purple-400" aria-hidden="true" />
                      <span>Full speed</span>
                    </div>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      Direct download with no throttling.
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-[#000000] border border-white/[0.06] space-y-1">
                    <div className="flex items-center gap-2 text-white text-xs font-semibold">
                      <Shield className="size-3.5 text-purple-400" aria-hidden="true" />
                      <span>No ads or timers</span>
                    </div>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      Click once and download right away.
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-[#000000] border border-white/[0.06] space-y-1">
                    <div className="flex items-center gap-2 text-white text-xs font-semibold">
                      <Lock className="size-3.5 text-purple-400" aria-hidden="true" />
                      <span>Stored safely</span>
                    </div>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      Encrypted on SparrowX servers.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* 4. Ephemeral Drop Welcoming Receiver Card */}
            {incomingDrop && (
              <div className="rounded-2xl border border-purple-500/30 bg-[#080808] p-4 sm:p-8 md:p-10 shadow-2xl space-y-6 sm:space-y-7 text-center relative overflow-hidden min-w-0">
                <div className="space-y-2.5">
                  <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                    Encrypted file ready
                  </h1>
                  <p className="text-sm text-zinc-400 max-w-lg mx-auto leading-relaxed">
                    This file unlocks right in your browser using the key in your link.
                  </p>
                </div>

                <div className="p-4 sm:p-5 rounded-xl bg-[#000000] border border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-left min-w-0">
                  <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                    <div className="size-12 rounded-xl bg-purple-500/12 border border-purple-500/25 text-purple-300 grid place-items-center shrink-0">
                      {getLargeFileIcon(incomingDrop.filename)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm sm:text-base font-semibold text-white break-words sm:truncate">
                        {incomingDrop.filename}
                      </div>
                      <div className="text-xs text-zinc-400 mt-0.5">
                        Private encrypted file
                      </div>
                    </div>
                  </div>

                  <span className="self-start sm:self-center shrink-0 rounded-full bg-purple-500/12 text-purple-300 border border-purple-500/25 px-3 py-1 text-xs font-medium">
                    Encrypted
                  </span>
                </div>

                {decryptError && (
                  <div role="alert" className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/25 text-red-300 text-xs text-left flex items-center gap-2.5">
                    <AlertCircle className="size-4 shrink-0 text-red-400" aria-hidden="true" />
                    <span className="break-words min-w-0">{decryptError}</span>
                  </div>
                )}

                {downloadSuccess && (
                  <div role="status" aria-live="polite" className="p-3.5 rounded-xl bg-purple-500/10 border border-purple-500/25 text-purple-200 text-xs text-left flex items-center gap-2.5">
                    <CheckCircle2 className="size-4 shrink-0 text-purple-400" aria-hidden="true" />
                    <span>File unlocked and saved to your downloads.</span>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={handleDecryptAndDownloadIncoming}
                    disabled={decrypting}
                    className="w-full sm:w-auto min-h-[44px] px-7 py-3 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] text-white font-semibold text-sm shadow-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {decrypting ? <RefreshCw className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}
                    <span>{decrypting ? "Unlocking..." : "Unlock & download"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIncomingDrop(null)}
                    className="w-full sm:w-auto min-h-[44px] px-5 py-3 rounded-lg border border-white/[0.1] bg-[#000000] hover:bg-white/[0.06] text-zinc-200 text-sm font-medium transition-colors cursor-pointer"
                  >
                    Upload your own files
                  </button>
                </div>
              </div>
            )}

            {/* Bottom Vault Switcher */}
            <div className="text-center pt-2">
              <button
                type="button"
                onClick={() => {
                  setIncomingDrop(null);
                  setIncomingPersistentId(null);
                  resetDropVaultHistoryPath();
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#080808] hover:bg-white/[0.06] text-zinc-300 hover:text-white border border-white/[0.08] text-xs font-medium transition-colors cursor-pointer"
              >
                <span>Share your own files</span>
                <ArrowRight className="size-3.5 text-purple-400" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* ================================================================= */}
        {/* MODE 1: PERSISTENT CLOUD STORAGE (MediaFire Style) */}
        {/* ================================================================= */}
        {activeMode === "storage" && !incomingDrop && !incomingPersistentId && (
          <div className="space-y-6">
            {!isVaultAuthenticated ? (
              /* 10 GB FREE VAULT UNLOCK (BALANCED 2-COLUMN SPLIT CARD) */
              <div className="rounded-2xl border border-white/[0.09] bg-[#080808] overflow-hidden shadow-2xl grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr]">
                {/* Left Column: Vault Overview, Quota & Capabilities */}
                <div className="p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-7 border-b lg:border-b-0 lg:border-r border-white/[0.08]">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                        Saved Vault
                      </h1>
                      <span className="text-xs font-medium text-purple-300 bg-purple-500/12 border border-purple-500/25 px-2.5 py-0.5 rounded-full">
                        10 GB free
                      </span>
                    </div>
                    <p className="text-sm text-zinc-400 leading-relaxed max-w-lg">
                      Keep files online with permanent links and download counts.
                    </p>
                  </div>

                  {/* Storage Allocation Bar */}
                  <div className="rounded-xl border border-white/[0.07] bg-[#000000] p-4 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-zinc-400">Storage</span>
                      <span className="text-white font-mono font-medium tabular-nums">0.00 / 10.00 GB</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-white/[0.06] overflow-hidden">
                      <div className="h-full bg-purple-500 w-0 transition-all duration-300" />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-zinc-500">
                      <span>Permanent storage</span>
                      <span>Encrypted</span>
                    </div>
                  </div>

                  {/* Compact 2x2 Capability Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="flex items-start gap-3">
                      <span className="size-8 rounded-lg bg-purple-500/10 border border-purple-500/20 flex items-center justify-center shrink-0 mt-0.5">
                        <ExternalLink className="size-4 text-purple-400" aria-hidden="true" />
                      </span>
                      <div className="space-y-0.5">
                        <h2 className="text-xs font-semibold text-white">Permanent links</h2>
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          Share links that stay active until you delete them.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <span className="size-8 rounded-lg bg-purple-500/10 border border-purple-500/20 flex items-center justify-center shrink-0 mt-0.5">
                        <Activity className="size-4 text-purple-400" aria-hidden="true" />
                      </span>
                      <div className="space-y-0.5">
                        <h2 className="text-xs font-semibold text-white">Download counts</h2>
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          See how many times each file is downloaded.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <span className="size-8 rounded-lg bg-purple-500/10 border border-purple-500/20 flex items-center justify-center shrink-0 mt-0.5">
                        <Lock className="size-4 text-purple-400" aria-hidden="true" />
                      </span>
                      <div className="space-y-0.5">
                        <h2 className="text-xs font-semibold text-white">Password lock</h2>
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          Add a password to sensitive files.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <span className="size-8 rounded-lg bg-purple-500/10 border border-purple-500/20 flex items-center justify-center shrink-0 mt-0.5">
                        <HardDrive className="size-4 text-purple-400" aria-hidden="true" />
                      </span>
                      <div className="space-y-0.5">
                        <h2 className="text-xs font-semibold text-white">Fast &amp; reliable</h2>
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          Backed up on mirrored SSD storage.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Column: Embedded Sign-In Panel */}
                <div className="relative p-6 sm:p-8 lg:p-10 bg-[#000000] flex flex-col justify-center overflow-hidden">
                  <div className="relative space-y-5 max-w-sm mx-auto w-full">
                    <div className="space-y-1.5 text-center lg:text-left">
                      <h2
                        id="vault-auth-heading"
                        className="text-lg font-semibold text-white tracking-tight"
                      >
                        Sign in to open your vault
                      </h2>
                      <p className="text-xs text-zinc-400 leading-relaxed">
                        10 GB encrypted vault.
                      </p>
                    </div>

                    {authError && (
                      <div
                        role="alert"
                        aria-live="polite"
                        className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-xs flex items-start gap-2"
                      >
                        <AlertCircle className="size-4 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{authError}</span>
                      </div>
                    )}

                    <div className="space-y-3">
                      <OAuthSignInButtons nextPath="/drop" />
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              /* LOGGED IN: FULL SOVEREIGN FILE MANAGER WORKSPACE */
              <div className="space-y-9">
                {/* User Session Bar */}
                <div className="border border-white/[0.08] bg-[#080808] px-4 py-2.5 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="size-2 rounded-full bg-purple-400" aria-hidden="true" />
                    <span className="text-white font-medium">{activeDropTier.label}</span>
                    {vaultUser && (
                      <>
                        <span className="text-zinc-600" aria-hidden="true">•</span>
                        <span className="text-purple-300 font-mono text-[11px]">
                          {vaultUser.email}
                        </span>
                      </>
                    )}
                    <span className="text-zinc-600" aria-hidden="true">•</span>
                    <span className="text-zinc-400 font-mono text-[11px] tabular-nums">{formatSize(totalDiskUsedBytes)} / {activeDropTier.quotaLabel}</span>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      clearSessionToken();
                      setVaultUser(null);
                      setIsVaultAuthenticated(false);
                      await clearMasterSsoSession();
                    }}
                    className="text-zinc-400 hover:text-white transition-colors text-xs cursor-pointer font-medium"
                  >
                    Lock vault
                  </button>
                </div>

                {/* Vault Hero */}
                <div className="space-y-3">
                  <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white leading-[1.12]">
                    Store files and share with one link.
                  </h1>
                  <p className="text-sm sm:text-[15px] text-zinc-400 leading-relaxed max-w-xl">
                    Upload any file to get a permanent link. It stays live until you delete it.
                  </p>
                </div>

                {/* Storage Hardware Telemetry HUD */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-5">
                  <div className="rounded-xl border border-white/[0.08] bg-[#080808] p-4 sm:p-5 space-y-2 min-w-0">
                    <div className="text-xs text-zinc-400 flex items-center justify-between gap-1">
                      <span className="truncate">Storage used</span>
                      <HardDrive className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />
                    </div>
                    <div className="text-lg sm:text-xl font-semibold text-white font-mono tabular-nums truncate">{formatSize(totalDiskUsedBytes)}</div>
                    <p className="text-[11px] text-zinc-500 font-mono tabular-nums truncate">Quota: {activeDropTier.quotaLabel}</p>
                  </div>

                  <div className="rounded-xl border border-white/[0.08] bg-[#080808] p-4 sm:p-5 space-y-2 min-w-0">
                    <div className="text-xs text-zinc-400 flex items-center justify-between gap-1">
                      <span className="truncate">Files</span>
                      <FolderOpen className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />
                    </div>
                    <div className="text-lg sm:text-xl font-semibold text-white font-mono tabular-nums">{persistentFiles.length}</div>
                    <p className="text-[11px] text-zinc-500 truncate">Saved until deleted</p>
                  </div>

                  <div className="rounded-xl border border-white/[0.08] bg-[#080808] p-4 sm:p-5 space-y-2 min-w-0">
                    <div className="text-xs text-zinc-400 flex items-center justify-between gap-1">
                      <span className="truncate">Downloads</span>
                      <Download className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />
                    </div>
                    <div className="text-lg sm:text-xl font-semibold text-purple-300 font-mono tabular-nums">{totalDownloads}</div>
                    <p className="text-[11px] text-zinc-500 truncate">No speed limits</p>
                  </div>
                </div>

                {/* Persistent Upload Dropzone */}
                <div className="rounded-2xl border border-white/[0.09] bg-[#080808] p-5 sm:p-6 shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
                  <div
                    onDragEnter={(e) => {
                      e.preventDefault();
                      persistentDragDepthRef.current += 1;
                      setIsDraggingPersistent(true);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      persistentDragDepthRef.current = Math.max(0, persistentDragDepthRef.current - 1);
                      if (persistentDragDepthRef.current === 0) setIsDraggingPersistent(false);
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      persistentDragDepthRef.current = 0;
                      setIsDraggingPersistent(false);
                      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                        handleUploadPersistentFile(e.dataTransfer.files[0]);
                      }
                    }}
                    className={`rounded-xl border-2 border-dashed p-6 sm:p-11 text-center transition-all flex flex-col items-center justify-center gap-4 ${
                      isDraggingPersistent
                        ? "border-purple-400 bg-purple-500/[0.08] shadow-[inset_0_0_40px_rgba(168,85,247,0.14)]"
                        : "border-white/[0.12] hover:border-purple-500/45 bg-[#000000]"
                    }`}
                  >
                    <input
                      type="file"
                      ref={persistentInputRef}
                      onChange={(e) => {
                        if (e.target.files && e.target.files[0]) {
                          handleUploadPersistentFile(e.target.files[0]);
                        }
                      }}
                      className="hidden"
                    />
                    {!uploadingPersistent && !completedUpload ? (
                      <>
                        <div className={`size-12 rounded-xl border grid place-items-center transition-transform ${
                          isDraggingPersistent
                            ? "bg-purple-500/20 border-purple-400/50 text-purple-200 scale-105"
                            : "bg-purple-500/10 border-purple-500/25 text-purple-300"
                        }`}>
                          <UploadCloud className="size-6" aria-hidden="true" />
                        </div>
                        <div className="space-y-1">
                          <p className="text-sm font-medium text-white">
                            {isDraggingPersistent
                              ? "Drop to upload"
                              : "Drop a file to save in your vault"}
                          </p>
                          <p className="text-xs text-zinc-400">
                            {isDropPremium
                              ? `Up to ${activeDropTier.maxUploadLabel} per upload · Unlimited downloads · Smart bandwidth`
                              : "Up to 100 MB per file · Permanent share link"}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => persistentInputRef.current?.click()}
                          className="inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-0 sm:h-9 px-5 sm:px-4 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] text-white text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <UploadCloud className="size-3.5" aria-hidden="true" />
                          <span>Choose file</span>
                        </button>
                      </>
                    ) : !uploadingPersistent && completedUpload ? (
                      <div className="w-full max-w-xl rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-4 sm:p-5 text-left space-y-4 shadow-[0_0_40px_rgba(16,185,129,0.14)]">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="size-10 rounded-lg border border-emerald-500/40 bg-emerald-500/15 grid place-items-center shrink-0">
                              <CheckCircle2 className="size-5 text-emerald-400" aria-hidden="true" />
                            </div>
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-sm font-semibold text-emerald-200">
                                Upload Complete
                              </p>
                              <p className="text-xs text-white truncate">
                                {completedUpload.file.name}
                              </p>
                            </div>
                          </div>
                          <span className="text-xl font-bold font-mono text-emerald-300 tabular-nums leading-none shrink-0">
                            100%
                          </span>
                        </div>

                        <div
                          role="progressbar"
                          aria-valuenow={100}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label="Upload complete"
                          className="h-2.5 w-full rounded-full bg-emerald-950/60 overflow-hidden border border-emerald-500/30"
                        >
                          <div className="h-full w-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-300 shadow-[0_0_16px_rgba(16,185,129,0.55)]" />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-emerald-200/90">
                          <span>{formatByteProgress(completedUpload.file.size)} saved to Vault</span>
                          <span>
                            {completedUpload.avgMbps > 0 ? `${completedUpload.avgMbps.toFixed(1)} Mbps avg · ` : ""}
                            Done in {formatUploadEta(completedUpload.elapsedSec)}
                          </span>
                        </div>

                        <a
                          href={completedUpload.file.url}
                          target="_blank"
                          rel="noreferrer"
                          className="block rounded-lg border border-emerald-500/25 bg-[#000000]/75 px-3 py-2 text-[11px] font-mono text-emerald-300 truncate hover:underline"
                        >
                          {completedUpload.file.url}
                        </a>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => copyPersistentLink(completedUpload.file)}
                            className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-semibold cursor-pointer transition-colors"
                          >
                            {copiedPersistentId === completedUpload.file.id ? (
                              <>
                                <Check className="size-3.5" aria-hidden="true" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="size-3.5" aria-hidden="true" />
                                <span>Copy Link</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (!requirePremiumTargetAccess()) return;
                              setTargetModalFile(completedUpload.file);
                              setTargetLinkModalOpen(false);
                              setTargetError(null);
                            }}
                            className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg border border-purple-500/35 bg-purple-500/15 hover:bg-purple-500/25 text-purple-200 text-xs font-medium cursor-pointer transition-colors"
                          >
                            {isDropPremium ? (
                              <Send className="size-3.5" aria-hidden="true" />
                            ) : (
                              <Lock className="size-3.5" aria-hidden="true" />
                            )}
                            <span>Send to Target</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCompletedUpload(null);
                              persistentInputRef.current?.click();
                            }}
                            className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg border border-white/[0.12] bg-[#000000]/70 hover:bg-white/[0.08] text-zinc-200 text-xs font-medium cursor-pointer transition-colors ml-auto"
                          >
                            <UploadCloud className="size-3.5" aria-hidden="true" />
                            <span>Upload Another</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="w-full max-w-xl rounded-xl border border-purple-500/30 bg-[#0A0A0D] p-4 sm:p-5 text-left space-y-4 shadow-[0_0_40px_rgba(168,85,247,0.12)]">
                        {/* Top Row: File identity + large % + Pause */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="size-10 rounded-lg border border-purple-500/30 bg-purple-500/10 grid place-items-center shrink-0">
                              {getFileIcon(uploadTelemetry?.filename || "")}
                            </div>
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-sm font-semibold text-white truncate">
                                {uploadTelemetry?.filename || "Uploading file..."}
                              </p>
                              <p className="text-[11px] text-purple-300/90 flex items-center gap-1.5">
                                <RefreshCw className="size-3 animate-spin shrink-0" aria-hidden="true" />
                                <span>
                                  {torrentSwarm
                                    ? `Torrent Swarm · ${torrentSwarm.activeWorkers || 1}/${torrentSwarm.targetConcurrency} streams · SHA-256 verified`
                                    : "Uploading to Vault"}
                                </span>
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0">
                            <span className="text-2xl font-bold font-mono text-white tabular-nums leading-none">
                              {uploadProgress}%
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                pauseRequestedRef.current = true;
                                abortAllActiveUploads();
                              }}
                              className="h-8 px-3 rounded-lg border border-white/[0.12] bg-white/[0.03] hover:bg-white/[0.08] text-xs text-zinc-200 font-medium cursor-pointer transition-colors"
                            >
                              Pause
                            </button>
                          </div>
                        </div>

                        {/* Native semantic progress (screen readers) + styled visual bar */}
                        <progress
                          value={uploadProgress}
                          max={100}
                          aria-label="Upload progress"
                          className="sr-only"
                        />
                        <div
                          aria-hidden="true"
                          className="relative h-2.5 w-full rounded-full bg-white/[0.07] overflow-hidden border border-white/[0.06]"
                        >
                          <div
                            style={{ width: `${Math.max(2, Math.min(100, uploadProgress))}%` }}
                            className="relative h-full rounded-full bg-gradient-to-r from-[#7E22CE] via-[#A855F7] to-[#D8B4FE] shadow-[0_0_16px_rgba(168,85,247,0.65)] transition-[width] duration-300 ease-out"
                          >
                            <span className="absolute right-0 top-0 bottom-0 w-6 rounded-full bg-gradient-to-r from-transparent to-white/60 animate-pulse" />
                          </div>
                        </div>

                        {/* BitTorrent-Style Live Piece Map */}
                        {torrentSwarm && torrentSwarm.buckets.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
                              <span>
                                Pieces:{" "}
                                <strong className="text-zinc-200">
                                  {torrentSwarm.verifiedPiecesCount}/{torrentSwarm.pieceCount}
                                </strong>{" "}
                                verified ({formatByteProgress(torrentSwarm.pieceSizeBytes)}/piece)
                              </span>
                              <span>
                                {torrentSwarm.totalRetries > 0
                                  ? `Auto-healed ${torrentSwarm.totalRetries} blip${torrentSwarm.totalRetries === 1 ? "" : "s"}`
                                  : "Disconnect-proof resume"}
                              </span>
                            </div>
                            <div
                              aria-hidden="true"
                              className="flex items-center gap-[2px] h-2 w-full rounded bg-[#000000]/80 p-[2px] border border-white/[0.07]"
                            >
                              {torrentSwarm.buckets.map((state, idx) => (
                                <span
                                  key={idx}
                                  className={`h-full flex-1 rounded-[1px] transition-colors duration-200 ${
                                    state === "done"
                                      ? "bg-emerald-400/90"
                                      : state === "retrying"
                                        ? "bg-amber-400 animate-pulse"
                                        : state === "active"
                                          ? "bg-purple-400 animate-pulse"
                                          : state === "partial"
                                            ? "bg-emerald-500/45"
                                            : "bg-white/[0.08]"
                                  }`}
                                />
                              ))}
                            </div>
                          </div>
                        )}

                        {/* 3-Column Live Telemetry Grid */}
                        <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-2.5">
                          <div className="rounded-lg border border-white/[0.07] bg-[#000000]/80 px-3 py-2.5 min-w-0">
                            <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                              Transferred
                            </div>
                            <div className="mt-1 text-xs sm:text-sm font-semibold font-mono text-white tabular-nums truncate">
                              {formatByteProgress(uploadTelemetry?.uploadedBytes || 0)}
                            </div>
                            <div className="text-[10px] font-mono text-zinc-400 tabular-nums truncate">
                              / {formatByteProgress(uploadTelemetry?.totalBytes || 0)}
                            </div>
                          </div>

                          <div className="rounded-lg border border-white/[0.07] bg-[#000000]/80 px-3 py-2.5 min-w-0">
                            <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                              Speed
                            </div>
                            <div className="mt-1 text-xs sm:text-sm font-semibold font-mono text-purple-200 tabular-nums truncate">
                              {(uploadTelemetry?.mbps || 0).toFixed(1)} Mbps
                            </div>
                            <div className="text-[10px] font-mono text-zinc-400 tabular-nums truncate">
                              {(uploadTelemetry?.mbPerSec || 0).toFixed(1)} MB/s
                            </div>
                          </div>

                          <div className="rounded-lg border border-white/[0.07] bg-[#000000]/80 px-3 py-2.5 min-w-0">
                            <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                              Time left
                            </div>
                            <div className="mt-1 text-xs sm:text-sm font-semibold font-mono text-white tabular-nums truncate">
                              {uploadTelemetry && uploadTelemetry.etaSec > 0
                                ? formatUploadEta(uploadTelemetry.etaSec)
                                : "Calculating..."}
                            </div>
                            <div className="text-[10px] font-mono text-zinc-400 truncate">
                              ETA live
                            </div>
                          </div>
                        </div>

                        {/* Bottom Status Strip */}
                        <div
                          role="status"
                          aria-live="polite"
                          className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/[0.06]"
                        >
                          {smartUploadStatus ? (
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-mono ${
                                smartUploadStatus.mode === "smart_mode"
                                  ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
                                  : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                              }`}
                            >
                              <span
                                className={`size-1.5 rounded-full animate-pulse ${
                                  smartUploadStatus.mode === "smart_mode" ? "bg-amber-400" : "bg-emerald-400"
                                }`}
                                aria-hidden="true"
                              />
                              <span>{smartUploadStatus.message}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-[10px] font-mono text-zinc-400">
                              <Activity className="size-3 text-purple-400" aria-hidden="true" />
                              <span>Streaming SHA-256 verified pieces...</span>
                            </span>
                          )}
                          <span className="text-[10px] text-zinc-400">
                            Safe to disconnect · verified every piece
                          </span>
                        </div>
                      </div>
                    )}

                    {resumableUpload && !uploadingPersistent && (
                      <div className="w-full max-w-md rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left">
                        <div className="space-y-0.5 min-w-0">
                          <p className="font-semibold text-amber-100 truncate">Resume interrupted upload</p>
                          <p className="text-[11px] font-mono text-amber-200/80 truncate">
                            {resumableUpload.filename} ({formatByteProgress(resumableUpload.receivedBytes)} / {formatByteProgress(resumableUpload.size)}
                            {resumableUpload.pieceCount
                              ? ` · ${resumableUpload.verifiedPiecesCount ?? 0}/${resumableUpload.pieceCount} pieces`
                              : ""}
                            )
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <input
                            type="file"
                            ref={resumeInputRef}
                            className="hidden"
                            onChange={(e) => {
                              const picked = e.target.files?.[0];
                              e.target.value = "";
                              if (!picked) return;
                              if (picked.size !== resumableUpload.size || picked.name !== resumableUpload.filename) {
                                setUploadError(`Please select the exact file "${resumableUpload.filename}" (${formatByteProgress(resumableUpload.size)}) to resume.`);
                                return;
                              }
                              void handleUploadPersistentFile(picked, resumableUpload);
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => resumeInputRef.current?.click()}
                            className="h-7 px-2.5 rounded-md bg-amber-500 hover:bg-amber-400 text-black font-semibold text-[11px] cursor-pointer"
                          >
                            Resume
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const toCancel = resumableUpload?.uploadId;
                              try {
                                localStorage.removeItem("spx_active_vault_upload");
                              } catch {
                                // ignore
                              }
                              if (toCancel) {
                                void fetch(`/api/storage/upload/${encodeURIComponent(toCancel)}`, {
                                  method: "DELETE",
                                  credentials: "include",
                                }).catch(() => {});
                              }
                              setResumableUpload(null);
                            }}
                            className="h-7 px-2 rounded-md border border-amber-400/30 hover:bg-amber-500/20 text-amber-200 text-[11px] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                    {uploadError && !uploadingPersistent && (
                      <div className="w-full max-w-md rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-200 flex items-center gap-2">
                        <AlertCircle className="size-3.5 shrink-0 text-red-400" aria-hidden="true" />
                        <span>{uploadError}</span>
                      </div>
                    )}
                  </div>

                  {/* Pre-upload Auto Target Delivery toggle */}
                  <div className="mt-3 pt-3 border-t border-white/[0.07] space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={autoTargetEnabled}
                          onChange={(e) => {
                            if (e.target.checked && !requirePremiumTargetAccess()) return;
                            setAutoTargetEnabled(e.target.checked);
                          }}
                          className="accent-purple-500 rounded cursor-pointer"
                        />
                        <Send className="size-3.5 text-purple-400" aria-hidden="true" />
                        <span className="font-medium text-white">Auto-send to Target after upload</span>
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-purple-500/20 border border-purple-500/35 text-purple-200">
                          Pro
                        </span>
                      </label>
                      <span className="text-[11px] text-zinc-400">
                        Runs server-side — safe to close tab once upload finishes
                      </span>
                    </div>
                    {autoTargetEnabled && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                          <select
                            aria-label="Auto-send delivery mode"
                            value={autoTargetMode}
                            onChange={(e) => setAutoTargetMode(e.target.value as TargetDeliveryMode)}
                            className="sm:col-span-3 h-9 rounded-lg border border-white/[0.12] bg-[#000000] px-2.5 text-xs text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                          >
                            <option value="sftp">SFTP (Server / Ptero)</option>
                            <option value="ftp">FTP / FTPS Server</option>
                            <option value="ptero_pull">Pterodactyl API</option>
                            <option value="http_put">Direct Push (PUT)</option>
                            <option value="http_post">Direct Push (POST)</option>
                            <option value="webhook_json">Webhook Link (JSON)</option>
                          </select>
                          {autoTargetMode === "sftp" || autoTargetMode === "ftp" ? (
                            <>
                              <input
                                type="text"
                                placeholder={
                                  autoTargetMode === "sftp"
                                    ? "sftp://node.example.com:2022"
                                    : "ftp.example.com"
                                }
                                value={autoTargetUrl}
                                onChange={(e) => setAutoTargetUrl(e.target.value)}
                                className="sm:col-span-5 h-9 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                              />
                              <input
                                type="number"
                                min={1}
                                max={65535}
                                placeholder={autoTargetMode === "sftp" ? "Port (2022/22)" : "Port (21)"}
                                value={autoTargetPort}
                                onChange={(e) => setAutoTargetPort(e.target.value)}
                                className="sm:col-span-2 h-9 rounded-lg border border-white/[0.12] bg-[#000000] px-2.5 text-xs font-mono text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                              />
                              <input
                                type="text"
                                placeholder="/ or /plugins"
                                value={autoTargetDirectory}
                                onChange={(e) => setAutoTargetDirectory(e.target.value)}
                                className="sm:col-span-2 h-9 rounded-lg border border-white/[0.12] bg-[#000000] px-2.5 text-xs font-mono text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                              />
                            </>
                          ) : (
                            <>
                              <input
                                type="url"
                                placeholder={
                                  autoTargetMode === "ptero_pull"
                                    ? "https://panel.example.com/server/a1b2c3d4"
                                    : "https://target.example.com/upload or folder/"
                                }
                                value={autoTargetUrl}
                                onChange={(e) => setAutoTargetUrl(e.target.value)}
                                className="sm:col-span-6 h-9 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                              />
                              <input
                                type="password"
                                autoComplete="off"
                                placeholder={
                                  autoTargetMode === "ptero_pull"
                                    ? "Ptero API key (ptlc_...)"
                                    : "Auth header (optional)"
                                }
                                value={autoTargetAuthHeader}
                                onChange={(e) => setAutoTargetAuthHeader(e.target.value)}
                                className="sm:col-span-3 h-9 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                              />
                            </>
                          )}
                        </div>
                        {(autoTargetMode === "sftp" || autoTargetMode === "ftp") && (
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                            <input
                              type="text"
                              autoComplete="off"
                              placeholder="Username (e.g. user.a1b2c3d4)"
                              value={autoTargetUsername}
                              onChange={(e) => setAutoTargetUsername(e.target.value)}
                              className="sm:col-span-5 h-8 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                            />
                            <input
                              type="password"
                              autoComplete="off"
                              placeholder="Password (wiped after delivery)"
                              value={autoTargetPassword}
                              onChange={(e) => setAutoTargetPassword(e.target.value)}
                              className="sm:col-span-5 h-8 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                            />
                            {autoTargetMode === "ftp" && (
                              <label className="sm:col-span-2 inline-flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={autoTargetUseTls}
                                  onChange={(e) => setAutoTargetUseTls(e.target.checked)}
                                  className="accent-purple-500 rounded cursor-pointer"
                                />
                                <span>Secure (FTPS)</span>
                              </label>
                            )}
                          </div>
                        )}
                        {autoTargetMode === "ptero_pull" && (
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-zinc-400 shrink-0">Target directory:</span>
                            <input
                              type="text"
                              placeholder="/ or /plugins or /world"
                              value={autoTargetDirectory}
                              onChange={(e) => setAutoTargetDirectory(e.target.value)}
                              className="h-8 w-full sm:w-64 rounded-lg border border-white/[0.12] bg-[#000000] px-2.5 text-xs font-mono text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Hosted Files Explorer Table */}
                <div className="rounded-2xl border border-white/[0.08] bg-[#080808] overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
                  {/* Table Toolbar */}
                  <div className="border-b border-white/[0.07] bg-[#0D0D0D] px-3.5 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <FolderOpen className="size-4 text-purple-400 shrink-0" aria-hidden="true" />
                      <h2 className="text-xs font-semibold text-white">
                        Your files ({persistentFiles.length})
                      </h2>
                    </div>

                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <div className="relative flex-1 sm:flex-initial min-w-0">
                        <label htmlFor={fileSearchId} className="sr-only">
                          Filter hosted files
                        </label>
                        <Search className="size-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                        <input
                          id={fileSearchId}
                          type="search"
                          placeholder="Filter files..."
                          value={fileSearchQuery}
                          onChange={(e) => setFileSearchQuery(e.target.value)}
                          className="min-h-[40px] sm:min-h-0 sm:h-8 w-full sm:w-56 rounded-lg border border-white/[0.1] bg-[#000000] pl-8 pr-3 text-xs text-zinc-200 placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (!requirePremiumTargetAccess()) return;
                          setTargetModalFile(null);
                          setTargetLinkModalOpen(true);
                          setTargetMode("ptero_pull");
                          setTargetError(null);
                        }}
                        className="inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-0 sm:h-8 px-3 rounded-lg border border-purple-500/35 bg-purple-500/10 hover:bg-purple-500/20 text-[11px] font-medium text-purple-200 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                      >
                        {isDropPremium ? (
                          <Send className="size-3 shrink-0" aria-hidden="true" />
                        ) : (
                          <Lock className="size-3 shrink-0" aria-hidden="true" />
                        )}
                        <span>Send Any Link</span>
                      </button>
                      <button
                        type="button"
                        onClick={fetchPersistentFiles}
                        aria-label="Refresh file list"
                        className="size-10 sm:size-8 rounded-lg border border-white/[0.1] bg-[#000000] text-zinc-400 hover:text-white hover:border-white/25 cursor-pointer grid place-items-center transition-colors shrink-0"
                      >
                        <RefreshCw className={`size-3.5 ${loadingFiles ? "animate-spin" : ""}`} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Mobile Card List (< md) */}
                  <div className="md:hidden divide-y divide-white/[0.06]">
                    {loadingFiles && persistentFiles.length === 0 ? (
                      <CardListSkeleton rows={3} label="Loading vault files…" />
                    ) : filteredPersistentFiles.length === 0 ? (
                      persistentFiles.length === 0 ? (
                        <EmptyState
                          compact
                          icon={<FolderOpen className="size-5" />}
                          title="Your vault is empty"
                          description="Upload any file above to store it on NVMe and share instant download links."
                          action={{
                            label: "Upload first file",
                            onClick: () => persistentInputRef.current?.click(),
                            icon: <UploadCloud className="size-3.5" aria-hidden="true" />,
                          }}
                        />
                      ) : (
                        <EmptyState
                          compact
                          icon={<Search className="size-5" />}
                          title="No matching files"
                          description={`No files matched "${fileSearchQuery.trim()}".`}
                          action={{
                            label: "Clear search",
                            onClick: () => setFileSearchQuery(""),
                            variant: "secondary",
                          }}
                        />
                      )
                    ) : (
                      filteredPersistentFiles.map((file) => {
                        const isNew = recentlyUploadedIds.includes(file.id);
                        return (
                        <div
                          key={file.id}
                          className={`p-3.5 space-y-3 min-w-0 transition-colors ${
                            isNew ? "bg-emerald-500/[0.09] border-l-2 border-l-emerald-400" : ""
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2 min-w-0">
                            <div className="flex items-start gap-2.5 min-w-0">
                              <span className="mt-0.5 shrink-0">{getFileIcon(file.name)}</span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-white break-words">
                                  <span>{file.name}</span>
                                  {isNew && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/35 text-[10px] font-semibold text-emerald-300 leading-none">
                                      New
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] font-mono text-zinc-400 tabular-nums">
                                  <span>{formatSize(file.size)}</span>
                                  <span>·</span>
                                  <span>{file.downloads || 0} hits</span>
                                </div>
                              </div>
                            </div>
                          </div>
                          <a
                            href={file.url}
                            target="_blank"
                            rel="noreferrer"
                            className="block rounded-lg border border-white/[0.07] bg-[#000000] px-2.5 py-1.5 text-[11px] font-mono text-purple-300 truncate hover:underline"
                          >
                            {file.url}
                          </a>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                if (!requirePremiumTargetAccess()) return;
                                setTargetModalFile(file);
                                setTargetLinkModalOpen(false);
                                setTargetError(null);
                              }}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-purple-500/35 bg-purple-500/10 hover:bg-purple-500/20 text-purple-200 px-3 text-xs font-medium cursor-pointer transition-colors"
                              aria-label={`Send ${file.name} to target`}
                            >
                              {isDropPremium ? (
                                <Send className="size-3.5" aria-hidden="true" />
                              ) : (
                                <Lock className="size-3.5" aria-hidden="true" />
                              )}
                              <span>Target</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => copyPersistentLink(file)}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-white/[0.08] bg-[#000000] hover:bg-white/[0.07] text-zinc-200 px-3 text-xs font-medium cursor-pointer transition-colors"
                              aria-label={`Copy link for ${file.name}`}
                            >
                              {copiedPersistentId === file.id ? (
                                <>
                                  <Check className="size-3.5 text-purple-300" aria-hidden="true" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="size-3.5" aria-hidden="true" />
                                  <span>Copy link</span>
                                </>
                              )}
                            </button>
                            <a
                              href={`/api/storage/download/${encodeURIComponent(file.id)}`}
                              download={file.name}
                              className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg bg-[#A855F7] hover:bg-[#9333EA] text-white font-semibold px-3 text-xs cursor-pointer transition-colors"
                              aria-label={`Download ${file.name}`}
                            >
                              <Download className="size-3.5" aria-hidden="true" />
                              <span>Download</span>
                            </a>
                            <button
                              type="button"
                              onClick={() => handleDeletePersistentFile(file.id, file.name)}
                              className="size-11 rounded-lg border border-white/[0.08] bg-[#000000] text-zinc-400 hover:text-red-400 hover:bg-red-950/40 cursor-pointer grid place-items-center transition-colors shrink-0"
                              aria-label={`Delete ${file.name}`}
                            >
                              <Trash2 className="size-4" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                        );
                      })
                    )}
                  </div>

                  {/* Desktop/Tablet Table (md+) */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <caption className="sr-only">Hosted persistent vault files</caption>
                      <thead className="bg-[#000000] border-b border-white/[0.07] text-zinc-400">
                        <tr>
                          <th scope="col" className="px-5 py-3 font-medium">File</th>
                          <th scope="col" className="px-4 py-3 font-medium">Size</th>
                          <th scope="col" className="px-4 py-3 font-medium">Share link</th>
                          <th scope="col" className="px-4 py-3 font-medium">Downloads</th>
                          <th scope="col" className="px-5 py-3 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {loadingFiles && persistentFiles.length === 0 ? (
                          [0, 1, 2, 3].map((row) => (
                            <tr key={row} aria-hidden="true">
                              <td className="px-5 py-3.5">
                                <div className="flex items-center gap-2.5">
                                  <Skeleton className="size-5 rounded shrink-0" />
                                  <Skeleton className="h-3.5 w-44" />
                                </div>
                              </td>
                              <td className="px-4 py-3.5">
                                <Skeleton className="h-3.5 w-16" />
                              </td>
                              <td className="px-4 py-3.5">
                                <Skeleton className="h-3.5 w-48" />
                              </td>
                              <td className="px-4 py-3.5">
                                <Skeleton className="h-3.5 w-10" />
                              </td>
                              <td className="px-5 py-3.5">
                                <div className="flex justify-end gap-1.5">
                                  <Skeleton className="h-7 w-16 rounded-md" />
                                  <Skeleton className="h-7 w-16 rounded-md" />
                                  <Skeleton className="h-7 w-7 rounded-md" />
                                </div>
                              </td>
                            </tr>
                          ))
                        ) : filteredPersistentFiles.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="p-2">
                              {persistentFiles.length === 0 ? (
                                <EmptyState
                                  compact
                                  icon={<FolderOpen className="size-5" />}
                                  title="Your vault is empty"
                                  description="Upload any file above to host it on NVMe storage with direct share links."
                                  action={{
                                    label: "Upload first file",
                                    onClick: () => persistentInputRef.current?.click(),
                                    icon: <UploadCloud className="size-3.5" aria-hidden="true" />,
                                  }}
                                />
                              ) : (
                                <EmptyState
                                  compact
                                  icon={<Search className="size-5" />}
                                  title="No matching files"
                                  description={`No files matched "${fileSearchQuery.trim()}".`}
                                  action={{
                                    label: "Clear search",
                                    onClick: () => setFileSearchQuery(""),
                                    variant: "secondary",
                                  }}
                                />
                              )}
                            </td>
                          </tr>
                        ) : (
                          filteredPersistentFiles.map((file) => {
                            const isNew = recentlyUploadedIds.includes(file.id);
                            return (
                            <tr
                              key={file.id}
                              className={`transition-colors ${
                                isNew
                                  ? "bg-emerald-500/[0.09] hover:bg-emerald-500/[0.13] border-l-2 border-l-emerald-400"
                                  : "hover:bg-white/[0.025]"
                              }`}
                            >
                              <td className="px-5 py-3.5 font-medium text-white">
                                <div className="flex items-center gap-2 truncate max-w-xs">
                                  {getFileIcon(file.name)}
                                  <span className="truncate">{file.name}</span>
                                  {isNew && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/35 text-[10px] font-semibold text-emerald-300 leading-none shrink-0">
                                      New
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-4 py-3.5 text-zinc-300 font-mono tabular-nums whitespace-nowrap">{formatSize(file.size)}</td>
                              <td className="px-4 py-3.5 text-purple-300 font-mono truncate max-w-xs">
                                <a
                                  href={file.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="hover:underline inline-flex items-center gap-1.5 max-w-full"
                                >
                                  <span className="truncate">{file.url}</span>
                                  <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
                                </a>
                              </td>
                              <td className="px-4 py-3.5 text-zinc-400 font-mono tabular-nums whitespace-nowrap">
                                <span className="rounded-full bg-white/[0.05] border border-white/[0.07] px-2.5 py-0.5 text-[11px] text-zinc-300">
                                  {file.downloads || 0} hits
                                </span>
                              </td>
                              <td className="px-5 py-3.5 text-right whitespace-nowrap">
                                <div className="flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (!requirePremiumTargetAccess()) return;
                                      setTargetModalFile(file);
                                      setTargetLinkModalOpen(false);
                                      setTargetError(null);
                                    }}
                                    className="inline-flex items-center gap-1 min-h-[30px] rounded-lg border border-purple-500/35 bg-purple-500/10 hover:bg-purple-500/20 text-purple-200 px-2.5 text-xs font-medium cursor-pointer transition-colors"
                                    aria-label={`Send ${file.name} to target`}
                                  >
                                    {isDropPremium ? (
                                      <Send className="size-3" aria-hidden="true" />
                                    ) : (
                                      <Lock className="size-3" aria-hidden="true" />
                                    )}
                                    <span>Target</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => copyPersistentLink(file)}
                                    className="inline-flex items-center gap-1 min-h-[30px] rounded-lg border border-white/[0.08] bg-[#000000] hover:bg-white/[0.07] text-zinc-200 px-2.5 text-xs font-medium cursor-pointer transition-colors"
                                    aria-label={`Copy link for ${file.name}`}
                                  >
                                    {copiedPersistentId === file.id ? (
                                      <>
                                        <Check className="size-3 text-purple-300" aria-hidden="true" />
                                        <span>Copied</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="size-3" aria-hidden="true" />
                                        <span>Copy</span>
                                      </>
                                    )}
                                  </button>

                                  <a
                                    href={`/api/storage/download/${encodeURIComponent(file.id)}`}
                                    download={file.name}
                                    className="inline-flex items-center gap-1 min-h-[30px] rounded-lg bg-[#A855F7] hover:bg-[#9333EA] text-white font-semibold px-2.5 text-xs cursor-pointer transition-colors"
                                    aria-label={`Download ${file.name}`}
                                  >
                                    <Download className="size-3" aria-hidden="true" />
                                    <span>Get</span>
                                  </a>

                                  <button
                                    type="button"
                                    onClick={() => handleDeletePersistentFile(file.id, file.name)}
                                    className="size-[30px] rounded-lg text-zinc-400 hover:text-red-400 hover:bg-red-950/40 cursor-pointer grid place-items-center transition-colors"
                                    aria-label={`Delete ${file.name}`}
                                  >
                                    <Trash2 className="size-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Background Target Deliveries Panel */}
                {targetJobs.length > 0 && (
                  <div className="rounded-2xl border border-white/[0.08] bg-[#080808] overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
                    <div className="border-b border-white/[0.07] bg-[#0D0D0D] px-3.5 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <Send className="size-4 text-purple-400 shrink-0" aria-hidden="true" />
                          <h2 className="text-xs font-semibold text-white">
                            Background Target Deliveries ({targetJobs.length})
                          </h2>
                        </div>
                        <p className="text-[11px] text-zinc-400">
                          Runs on SparrowX servers — safe to close tab and sleep. Check back anytime.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void fetchTargetJobs()}
                        aria-label="Refresh target deliveries"
                        className="size-9 sm:size-8 rounded-lg border border-white/[0.1] bg-[#000000] text-zinc-400 hover:text-white hover:border-white/25 cursor-pointer grid place-items-center transition-colors shrink-0"
                      >
                        <RefreshCw className={`size-3.5 ${loadingTargetJobs ? "animate-spin" : ""}`} aria-hidden="true" />
                      </button>
                    </div>

                    <div className="divide-y divide-white/[0.06]">
                      {targetJobs.map((job) => {
                        const isActive = job.status === "queued" || job.status === "running";
                        const mbps = job.speedBps > 0 ? (job.speedBps * 8) / 1_000_000 : 0;
                        const mbPerSec = job.speedBps > 0 ? job.speedBps / (1024 * 1024) : 0;
                        const statusStyles =
                          job.status === "completed"
                            ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                            : job.status === "running"
                              ? "bg-purple-500/20 text-purple-200 border-purple-500/35"
                              : job.status === "queued"
                                ? "bg-amber-500/15 text-amber-200 border-amber-500/30"
                                : job.status === "cancelled"
                                  ? "bg-zinc-500/15 text-zinc-300 border-white/[0.1]"
                                  : "bg-red-500/15 text-red-200 border-red-500/30";
                        const statusLabel =
                          job.status === "completed"
                            ? "Delivered"
                            : job.status === "running"
                              ? "Sending"
                              : job.status === "queued"
                                ? "Queued"
                                : job.status === "cancelled"
                                  ? "Cancelled"
                                  : "Failed";
                        const modeBadge =
                          job.mode === "sftp"
                            ? "SFTP"
                            : job.mode === "ftp"
                              ? job.useTls
                                ? "FTPS"
                                : "FTP"
                              : job.mode === "http_put"
                                ? "PUT"
                                : job.mode === "http_post"
                                  ? "POST"
                                  : job.mode === "ptero_pull"
                                    ? "Ptero"
                                    : "Webhook";
                        return (
                          <div key={job.id} className="p-4 sm:px-5 space-y-2.5">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-semibold text-white truncate max-w-[260px] sm:max-w-md">
                                    {job.filename}
                                  </span>
                                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.08] text-zinc-300">
                                    {modeBadge}
                                  </span>
                                  <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${statusStyles}`}>
                                    {statusLabel}
                                  </span>
                                </div>
                                <p className="text-[11px] font-mono text-zinc-400 truncate">
                                  → {job.label ? `${job.label} (${job.targetHost}${job.targetPort ? `:${job.targetPort}` : ""})` : `${job.targetHost}${job.targetPort ? `:${job.targetPort}` : ""}`}
                                  {(job.mode === "ptero_pull" || job.mode === "sftp" || job.mode === "ftp") && job.targetDirectory ? ` · dir: ${job.targetDirectory}` : ""}
                                  {job.attempts > 0 ? ` · Attempt ${job.attempts}/${job.maxAttempts}` : ""}
                                  {job.httpStatus ? ` · HTTP ${job.httpStatus}` : ""}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {(job.status === "failed" ||
                                  (job.status === "cancelled" &&
                                    (job.hasAuthHeader ||
                                      (job.mode !== "sftp" &&
                                        job.mode !== "ftp" &&
                                        job.mode !== "ptero_pull")))) && (
                                  <button
                                    type="button"
                                    onClick={() => void handleRetryTargetJob(job.id)}
                                    className="h-7 px-2.5 rounded-lg border border-purple-500/35 bg-purple-500/10 hover:bg-purple-500/20 text-[11px] font-medium text-purple-200 cursor-pointer transition-colors"
                                  >
                                    Retry
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteTargetJob(job.id)}
                                  className="h-7 px-2.5 rounded-lg border border-white/[0.1] bg-[#000000] hover:bg-red-950/40 hover:text-red-300 hover:border-red-500/30 text-[11px] font-medium text-zinc-300 cursor-pointer transition-colors"
                                >
                                  {isActive ? "Cancel" : "Remove"}
                                </button>
                              </div>
                            </div>

                            {(job.status === "running" || job.status === "queued" || job.status === "completed") && (
                              <div className="space-y-1">
                                <div
                                  role="progressbar"
                                  aria-valuenow={job.status === "completed" ? 100 : job.percent}
                                  aria-valuemin={0}
                                  aria-valuemax={100}
                                  aria-label={`Delivery progress for ${job.filename}`}
                                  className="relative h-2 w-full rounded-full bg-white/[0.07] overflow-hidden border border-white/[0.06]"
                                >
                                  <div
                                    style={{
                                      width: `${Math.max(job.status === "queued" ? 4 : 2, Math.min(100, job.status === "completed" ? 100 : job.percent))}%`,
                                    }}
                                    className={`relative h-full rounded-full transition-[width] duration-300 ease-out ${
                                      job.status === "completed"
                                        ? "bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.5)]"
                                        : "bg-gradient-to-r from-[#7E22CE] via-[#A855F7] to-[#D8B4FE] shadow-[0_0_14px_rgba(168,85,247,0.6)]"
                                    }`}
                                  >
                                    {job.status === "running" && (
                                      <span className="absolute right-0 top-0 bottom-0 w-5 rounded-full bg-gradient-to-r from-transparent to-white/60 animate-pulse" />
                                    )}
                                  </div>
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-zinc-400">
                                  <span>
                                    {job.percent}% · {formatByteProgress(job.bytesSent)} / {formatByteProgress(job.totalBytes)}
                                  </span>
                                  {job.status === "running" && job.speedBps > 0 && (
                                    <span className="text-purple-300">
                                      {mbps.toFixed(1)} Mbps ({mbPerSec.toFixed(1)} MB/s) · {formatUploadEta(job.etaSec)} left
                                    </span>
                                  )}
                                  {job.status === "completed" && job.completedAt && (
                                    <span className="text-emerald-300">
                                      Delivered {new Date(job.completedAt).toLocaleString()}
                                    </span>
                                  )}
                                </div>
                              </div>
                            )}

                            {job.error && (
                              <p className={`text-[11px] ${job.status === "failed" ? "text-red-300" : "text-amber-200"}`}>
                                {job.error}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* MODE 2: EPHEMERAL ZERO-DISK P2P DROP (RAM Burn) */}
        {/* ================================================================= */}
        {activeMode === "ephemeral" && !incomingDrop && !incomingPersistentId && (
          <div className="space-y-7">
            {/* Ephemeral Hero */}
            <div className="space-y-3">
              <h1 className="text-3xl sm:text-4xl lg:text-[40px] font-semibold tracking-tight text-white leading-[1.12]">
                Send files privately. Nothing gets saved.
              </h1>
              <p className="text-sm sm:text-[15px] text-zinc-400 leading-relaxed max-w-xl">
                Encrypted in your browser before upload. Once downloaded or closed, it&apos;s gone.
              </p>
              <div className="pt-0.5 text-xs text-zinc-400 flex flex-wrap items-center gap-1.5">
                <span>Want to keep files?</span>
                <button
                  type="button"
                  onClick={() => {
                    setActiveMode("storage");
                    setIncomingDrop(null);
                    setIncomingPersistentId(null);
                  }}
                  className="inline-flex items-center gap-1 font-medium text-purple-300 hover:text-purple-200 underline underline-offset-4 decoration-purple-500/40 hover:decoration-purple-300 transition-colors cursor-pointer"
                >
                  <span>Switch to Vault</span>
                  <ArrowRight className="size-3" aria-hidden="true" />
                </button>
              </div>
            </div>

            {burnNotice && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-xl border border-purple-500/30 bg-purple-500/10 px-4 py-3 text-xs text-purple-200 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Flame className="size-4 text-purple-400 shrink-0" aria-hidden="true" />
                  <span>{burnNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBurnNotice(null)}
                  className="min-h-[32px] px-2.5 rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0 font-medium"
                >
                  Dismiss
                </button>
              </div>
            )}

            {!sessionActive ? (
              /* UNIFIED TRANSFER CONSOLE */
              <div className="rounded-2xl border border-white/[0.09] bg-[#080808] shadow-2xl overflow-hidden">
                {/* 1. Integrated Control Bar */}
                <div className="bg-[#0D0D0D] border-b border-white/[0.07] px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <button
                      id={burnSwitchId}
                      type="button"
                      role="switch"
                      aria-checked={burnAfterDownload}
                      aria-describedby={burnDescId}
                      onClick={() => setBurnAfterDownload((prev) => !prev)}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                        burnAfterDownload
                          ? "bg-[#A855F7] border-purple-400/60"
                          : "bg-white/[0.08] border-white/[0.12]"
                      }`}
                    >
                      <span
                        className={`pointer-events-none block size-4 rounded-full bg-white shadow-sm transition-transform ${
                          burnAfterDownload ? "translate-x-[22px]" : "translate-x-[3px]"
                        }`}
                      />
                    </button>
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <label htmlFor={burnSwitchId} className="text-xs font-medium text-white cursor-pointer">
                        Delete after first download
                      </label>
                      <span id={burnDescId} className="text-[11px] text-zinc-400">
                        {burnAfterDownload ? "Self-destructs after 1 download" : "Allows multiple downloads"}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-zinc-400">Expires in</span>
                    <div role="group" aria-label="Auto-purge lifetime" className="inline-flex flex-wrap items-center gap-0.5 rounded-lg bg-[#000000] border border-white/[0.08] p-0.5">
                      {[
                        { label: "15m", mins: 15 },
                        { label: "1h", mins: 60 },
                        { label: "6h", mins: 360 },
                        { label: "24h", mins: 1440 },
                      ].map((opt) => (
                        <button
                          key={opt.mins}
                          type="button"
                          aria-pressed={selectedTtlMinutes === opt.mins}
                          onClick={() => setSelectedTtlMinutes(opt.mins)}
                          className={`min-h-[36px] sm:min-h-[30px] px-2.5 rounded-md text-xs font-mono tabular-nums cursor-pointer transition-colors ${
                            selectedTtlMinutes === opt.mins
                              ? "bg-[#A855F7] text-white font-semibold"
                              : "text-zinc-400 hover:text-white"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 2. Interactive Dropzone Well */}
                <div className="p-3.5 sm:p-6">
                  <div
                    onDragEnter={(e) => {
                      e.preventDefault();
                      ephemeralDragDepthRef.current += 1;
                      setIsDraggingEphemeral(true);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      ephemeralDragDepthRef.current = Math.max(0, ephemeralDragDepthRef.current - 1);
                      if (ephemeralDragDepthRef.current === 0) setIsDraggingEphemeral(false);
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      ephemeralDragDepthRef.current = 0;
                      setIsDraggingEphemeral(false);
                      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                        processAndEncryptFile(e.dataTransfer.files[0]);
                      }
                    }}
                    className={`relative rounded-xl border-2 border-dashed p-6 sm:p-12 md:p-14 text-center transition-all flex flex-col items-center justify-center gap-5 overflow-hidden ${
                      isDraggingEphemeral
                        ? "border-purple-400 bg-purple-500/[0.08]"
                        : "border-white/[0.12] hover:border-purple-500/45 bg-[#000000]"
                    }`}
                  >
                    <input
                      type="file"
                      ref={ephemeralInputRef}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) {
                          processAndEncryptFile(file);
                        }
                      }}
                      className="hidden"
                    />

                    <div
                      className={`relative z-10 size-14 rounded-2xl border grid place-items-center transition-transform ${
                        isDraggingEphemeral
                          ? "bg-purple-500/20 border-purple-400/50 text-purple-200 scale-105"
                          : "bg-purple-500/10 border-purple-500/25 text-purple-300"
                      }`}
                    >
                      {encrypting ? (
                        <RefreshCw className="size-7 animate-spin" aria-hidden="true" />
                      ) : (
                        <UploadCloud className="size-7" aria-hidden="true" />
                      )}
                    </div>

                    <div className="relative z-10 space-y-3">
                      <div className="space-y-1">
                        <p className="text-base font-medium text-white">
                          {encrypting
                            ? "Encrypting file..."
                            : isDraggingEphemeral
                              ? "Drop to encrypt and share"
                              : "Drop a file to share"}
                        </p>
                        <p className="text-xs text-zinc-400">
                          {isDropPremium
                            ? `Up to 18 MB in RAM · Larger files (up to ${activeDropTier.maxUploadLabel}) auto-route to your ${activeDropPlan.name}`
                            : "Up to 18 MB · Private link"}
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={encrypting}
                        onClick={() => ephemeralInputRef.current?.click()}
                        className="inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-0 sm:h-10 w-full sm:w-auto px-5 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] disabled:opacity-60 text-white text-sm font-semibold shadow-sm transition-colors cursor-pointer"
                      >
                        <UploadCloud className="size-4" aria-hidden="true" />
                        <span>{encrypting ? "Encrypting..." : "Choose file"}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              /* ACTIVE EPHEMERAL SESSION CARD */
              <div className="rounded-2xl border border-purple-500/30 bg-[#080808] p-4 sm:p-6 space-y-5 sm:space-y-6 shadow-2xl min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
                  <div className="flex items-center gap-3">
                    <span className="relative flex size-2.5 shrink-0" aria-hidden="true">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-purple-400 opacity-75" />
                      <span className="relative inline-flex rounded-full size-2.5 bg-purple-500" />
                    </span>
                    <div>
                      <div className="text-sm font-semibold text-white">
                        Link ready
                      </div>
                      <p className="text-xs text-zinc-400">
                        Keep this tab open until your file is downloaded.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 rounded-full border border-purple-500/30 bg-purple-500/10 px-3 py-1.5 font-mono text-xs text-purple-200 tabular-nums">
                    <Clock className="size-3.5 text-purple-400" aria-hidden="true" />
                    <span className="font-sans">Expires in</span>
                    <span className="font-semibold text-white">{formatTtl(ttlSeconds)}</span>
                  </div>
                </div>

                {ephemeralFile && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#000000] p-4 text-xs">
                    <div className="flex items-center gap-3 truncate min-w-0">
                      <div className="size-10 rounded-lg bg-purple-500/10 border border-purple-500/20 grid place-items-center text-purple-300 shrink-0">
                        <FileText className="size-5" aria-hidden="true" />
                      </div>
                      <div className="truncate min-w-0">
                        <p className="font-semibold text-white truncate">{ephemeralFile.name}</p>
                        <p className="text-[11px] text-zinc-400 tabular-nums truncate">
                          {formatSize(ephemeralFile.size)} · Encrypted
                        </p>
                      </div>
                    </div>
                    <span className="rounded-full bg-purple-500/12 border border-purple-500/25 text-purple-300 px-2.5 py-0.5 text-[11px] font-medium">
                      Encrypted
                    </span>
                  </div>
                )}

                <div className="space-y-4">
                  {/* Canonical Link */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-medium text-zinc-300 flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <span className="size-1.5 rounded-full bg-purple-400" aria-hidden="true" />
                        Share link
                      </span>
                      <span className="text-[11px] text-zinc-500">Key included</span>
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 min-w-0">
                      <div className="flex-1 min-w-0 rounded-lg border border-white/[0.08] bg-[#000000] px-3 py-2.5 font-mono text-xs text-purple-300 overflow-x-auto whitespace-nowrap select-all">
                        {ephemeralShareLink}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(ephemeralShareLink);
                          setCopiedLink(true);
                          setTimeout(() => setCopiedLink(false), 2000);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] text-white font-semibold px-4 min-h-[44px] sm:min-h-0 sm:h-10 text-xs shadow-sm cursor-pointer shrink-0 transition-colors"
                      >
                        {copiedLink ? (
                          <>
                            <Check className="size-3.5" aria-hidden="true" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="size-3.5" aria-hidden="true" />
                            <span>Copy link</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Direct Gateway Link */}
                  {directShareLink && directShareLink !== ephemeralShareLink && (
                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-zinc-300 flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-purple-300">
                          <span className="size-1.5 rounded-full bg-purple-400" aria-hidden="true" />
                          Backup link
                        </span>
                        <span className="text-[11px] text-zinc-500">Direct host</span>
                      </div>

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 min-w-0">
                        <div className="flex-1 min-w-0 rounded-lg border border-white/[0.08] bg-[#000000] px-3 py-2.5 font-mono text-xs text-purple-200 overflow-x-auto whitespace-nowrap select-all">
                          {directShareLink}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(directShareLink);
                            setCopiedDirectLink(true);
                            setTimeout(() => setCopiedDirectLink(false), 2000);
                          }}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-500/15 hover:bg-purple-500/25 text-purple-100 font-semibold px-4 min-h-[44px] sm:min-h-0 sm:h-10 text-xs cursor-pointer shrink-0 transition-colors"
                        >
                          {copiedDirectLink ? (
                            <>
                              <Check className="size-3.5" aria-hidden="true" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="size-3.5" aria-hidden="true" />
                              <span>Copy link</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
                  <div className="text-xs text-zinc-400 flex items-center gap-1.5">
                    <Shield className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />
                    <span>Private · Not saved to disk</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => burnSession("Session manually purged and burned by sender.")}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-red-300 px-3.5 min-h-[44px] sm:min-h-0 sm:py-2 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    <span>Delete link now</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Standalone Product Architecture, Business Tiers, FAQ & Footer */}
      <section className="mx-auto max-w-5xl w-full px-4 sm:px-6 pt-12 pb-20 space-y-16 border-t border-white/[0.07] mt-8">
        {/* 3 Core Pillars */}
        <div className="space-y-6">
          <div className="max-w-2xl space-y-2">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
              Simple, private file sharing.
            </h2>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Every file is encrypted in your browser before it leaves your device.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-white/[0.08] bg-[#080808] p-6 space-y-3">
              <div className="size-10 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400">
                <Flame className="size-5" aria-hidden="true" />
              </div>
              <h3 className="text-base font-semibold text-white">Quick ephemeral drops</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Send files up to 100 MB without signing in. They disappear after download or when the timer ends.
              </p>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#080808] p-6 space-y-3">
              <div className="size-10 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400">
                <Lock className="size-5" aria-hidden="true" />
              </div>
              <h3 className="text-base font-semibold text-white">Private by default</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Your browser locks the file before upload. Only people with your link can open it.
              </p>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#080808] p-6 space-y-3">
              <div className="size-10 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400">
                <HardDrive className="size-5" aria-hidden="true" />
              </div>
              <h3 className="text-base font-semibold text-white">10 GB free vault</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Need links that last? Switch to Vault for permanent links, download counts, and 10 GB free.
              </p>
            </div>
          </div>
        </div>

        {/* Business Model / 6-Tier Upload Plans (10 GB -> 60 GB max allowed) */}
        <div id="drop-pricing" className="space-y-6 scroll-mt-20">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-2">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
                Simple pricing. Up to {DROP_MAX_UPLOAD_LIMIT_GB} GB per upload.
              </h2>
              <p className="text-sm text-zinc-400">
                6 storage plans — every higher tier adds +10 GB to your max upload limit (10 GB to {DROP_MAX_UPLOAD_LIMIT_GB} GB total allowed). Cancel anytime.
              </p>
            </div>
            <div className="text-xs font-mono text-zinc-400 shrink-0">
              Current tier: <span className="text-purple-300 font-semibold">{activeDropPlan.name} ({activeDropPlan.maxUploadLabel} max)</span>
            </div>
          </div>

          {/* Free Starter Vault Banner */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#080808] p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-5">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-base font-semibold text-white">{DROP_STARTER_PLAN.name}</span>
                <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-purple-500/12 text-purple-300 border border-purple-500/25">
                  ₹0 / month ($0)
                </span>
                <span className="text-[11px] font-mono text-zinc-400">
                  {DROP_STARTER_PLAN.maxUploadLabel} upload · {DROP_STARTER_PLAN.shortQuotaLabel} vault
                </span>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                {DROP_STARTER_PLAN.summary} Private browser encryption included free.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveMode("storage");
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className="shrink-0 h-10 px-5 rounded-lg border border-white/[0.12] bg-[#000000] hover:bg-white/[0.06] text-xs font-semibold text-white transition-colors cursor-pointer"
            >
              Open free 10 GB vault
            </button>
          </div>

          {/* 6 Paid Tiers: +10 GB Upload Limit Per Tier (10 GB -> 60 GB Max) */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {DROP_PAID_PLANS.map((plan) => {
              const isCurrent = activeDropPlan.id === plan.id;
              const isPopular = Boolean(plan.popular);
              const isMaxTier = plan.maxUploadGb === DROP_MAX_UPLOAD_LIMIT_GB;
              return (
                <div
                  key={plan.id}
                  className={`rounded-2xl p-6 flex flex-col justify-between space-y-6 relative overflow-hidden ${
                    isPopular
                      ? "border border-purple-500/45 bg-[#0A0A0A]"
                      : isMaxTier
                        ? "border border-white/[0.18] bg-[#09090D]"
                        : "border border-white/[0.08] bg-[#080808]"
                  }`}
                >
                  <div className="relative space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-sm font-semibold ${isPopular ? "text-purple-200" : "text-zinc-100"}`}>
                        {plan.name}
                      </span>
                      <span
                        className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full shrink-0 ${
                          isPopular
                            ? "bg-[#A855F7] text-white"
                            : isMaxTier
                              ? "bg-white text-black"
                              : "font-mono bg-white/[0.06] text-zinc-300 border border-white/[0.1]"
                        }`}
                      >
                        {plan.badge ?? `${plan.maxUploadLabel} Upload`}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                      <div className="flex items-baseline gap-1">
                        <span className="text-3xl font-semibold text-white">₹{plan.priceMonthlyInr}</span>
                        <span className="text-xs text-zinc-400">/month</span>
                      </div>
                      <span className="text-xs text-zinc-500">(${plan.priceMonthlyUsd.toFixed(2)})</span>
                    </div>

                    <div className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#000000] px-3 py-2 font-mono text-[11px]">
                      <span className="text-zinc-400">Max upload</span>
                      <span className="text-white font-semibold">
                        {plan.maxUploadLabel}
                        {plan.tierIndex > 1 ? " (+10 GB)" : ""}
                      </span>
                    </div>

                    <p className="text-xs text-zinc-400 leading-relaxed">{plan.summary}</p>

                    <ul className="space-y-2 pt-1 text-xs text-zinc-300">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <CheckCircle2 className="size-3.5 text-purple-400 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    disabled={isCurrent}
                    onClick={() =>
                      handleStartDropUpgrade({
                        planId: plan.id,
                        planName: plan.fullName,
                        amountInr: plan.priceMonthlyInr,
                      })
                    }
                    className={`w-full h-10 inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:bg-emerald-500/20 disabled:text-emerald-300 disabled:border disabled:border-emerald-500/35 disabled:cursor-default ${
                      isPopular
                        ? "bg-[#A855F7] hover:bg-[#9333EA] text-white"
                        : isMaxTier
                          ? "bg-white hover:bg-zinc-200 text-black"
                          : "border border-white/[0.12] bg-[#000000] hover:bg-white/[0.06] text-white"
                    }`}
                  >
                    {isCurrent ? (
                      <>
                        <CheckCircle2 className="size-3.5" aria-hidden="true" />
                        <span>Current plan active</span>
                      </>
                    ) : (
                      <>
                        <SparrowxCoinIcon className="size-3.5" />
                        <span>Upgrade to {plan.name} (₹{plan.priceMonthlyInr})</span>
                        <ArrowRight className="size-3.5" aria-hidden="true" />
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
          <PurchasePolicyNotice className="max-w-2xl mx-auto" />
        </div>

        {/* Standalone FAQ */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <div className="rounded-xl border border-white/[0.07] bg-[#080808]/80 p-5 space-y-1.5">
            <h3 className="text-xs font-semibold text-white">Are ephemeral files saved?</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              No. They stay in temporary memory and vanish once downloaded or expired.
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-[#080808]/80 p-5 space-y-1.5">
            <h3 className="text-xs font-semibold text-white">Can SparrowX see my files?</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              No. Files are encrypted in your browser before upload.
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-[#080808]/80 p-5 space-y-1.5">
            <h3 className="text-xs font-semibold text-white">How high can I upload?</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Sign in to Vault and choose from 6 plans (Vault 10 to Vault 60 Max) — each tier adds +10 GB to your upload limit, up to {DROP_MAX_UPLOAD_LIMIT_GB} GB per file and 2 TB vault storage.
            </p>
          </div>
        </div>
      </section>

      <SparrowxFooter service="file" />
      <UpiAutoPayModal
        open={Boolean(dropCheckoutPlan)}
        onClose={() => setDropCheckoutPlan(null)}
        service="drop"
        planId={dropCheckoutPlan?.planId || "drop-vault-10"}
        planName={dropCheckoutPlan?.planName || "SparrowX Drop Vault 10 (10 GB Upload · 100 GB)"}
        amountInr={dropCheckoutPlan?.amountInr || 99}
        customerEmail={vaultUser?.email || ""}
        onPaymentConfirmed={() => {
          void refreshDropEntitlement();
        }}
      />
      <ConfirmDialog
        open={Boolean(deleteFileTarget)}
        title="Delete file permanently?"
        description={
          <>
            This permanently deletes{" "}
            <strong className="text-white">{deleteFileTarget?.name}</strong> from NVMe storage. This
            action cannot be undone.
          </>
        }
        confirmLabel="Delete file"
        tone="danger"
        busy={deletingFile}
        onCancel={() => {
          if (!deletingFile) setDeleteFileTarget(null);
        }}
        onConfirm={() => void confirmDeletePersistentFile()}
      />

      {/* Send to Target Modal (Background Server-Side Delivery & Any-Link Pterodactyl Pull) */}
      {(targetModalFile || targetLinkModalOpen) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="target-delivery-title"
          onClick={() => {
            if (!targetSubmitting) {
              setTargetModalFile(null);
              setTargetLinkModalOpen(false);
            }
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0B0B0B] p-5 sm:p-6 shadow-2xl space-y-5 max-h-[90dvh] overflow-y-auto overscroll-contain"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <h2 id="target-delivery-title" className="text-base font-semibold text-white flex items-center gap-2">
                  <Send className="size-4 text-purple-400 shrink-0" aria-hidden="true" />
                  <span>{targetModalFile ? "Send to Target" : "Send Any Link to Target"}</span>
                </h2>
                <p className="text-xs text-zinc-400 truncate">
                  {targetModalFile
                    ? `${targetModalFile.name} · ${formatSize(targetModalFile.size)}`
                    : "Send any direct HTTP/HTTPS link to Pterodactyl, a folder URL, S3/R2, or webhook"}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                disabled={targetSubmitting}
                onClick={() => {
                  setTargetModalFile(null);
                  setTargetLinkModalOpen(false);
                }}
                className="size-8 rounded-lg border border-white/[0.1] bg-[#000000] text-zinc-400 hover:text-white grid place-items-center cursor-pointer shrink-0"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitTargetModal(e)} className="space-y-4">
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-zinc-300">Delivery mode</span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(
                    [
                      { id: "sftp", label: "SFTP" },
                      { id: "ftp", label: "FTP / FTPS" },
                      { id: "ptero_pull", label: "Pterodactyl" },
                      { id: "http_put", label: "Push (PUT)" },
                      { id: "http_post", label: "Push (POST)" },
                      { id: "webhook_json", label: "Webhook" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTargetMode(opt.id)}
                      className={`min-h-[40px] sm:min-h-[36px] rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                        targetMode === opt.id
                          ? "bg-[#A855F7] border-[#A855F7] text-white font-semibold"
                          : "bg-[#000000] border-white/[0.12] text-zinc-300 hover:text-white"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {!targetModalFile && targetLinkModalOpen && (
                <>
                  <div className="space-y-1.5">
                    <label htmlFor="target-source-url-input" className="block text-xs font-medium text-zinc-300">
                      Source Download Link
                    </label>
                    <input
                      id="target-source-url-input"
                      type="url"
                      required
                      placeholder="https://example.com/world.zip"
                      value={targetSourceUrl}
                      onChange={(e) => setTargetSourceUrl(e.target.value)}
                      className="w-full h-10 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="target-filename-input" className="block text-xs font-medium text-zinc-300">
                      Filename <span className="text-zinc-500">(optional)</span>
                    </label>
                    <input
                      id="target-filename-input"
                      type="text"
                      maxLength={240}
                      placeholder="e.g. world.zip (auto-detected if blank)"
                      value={targetFilename}
                      onChange={(e) => setTargetFilename(e.target.value)}
                      className="w-full h-10 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                    />
                  </div>
                </>
              )}

              {targetMode === "sftp" || targetMode === "ftp" ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div className="sm:col-span-2 space-y-1.5">
                      <label htmlFor="target-url-input" className="block text-xs font-medium text-zinc-300">
                        Server Host / IP
                      </label>
                      <input
                        id="target-url-input"
                        type="text"
                        required
                        placeholder={
                          targetMode === "sftp"
                            ? "sftp://node1.example.com:2022"
                            : "ftp.example.com"
                        }
                        value={targetUrl}
                        onChange={(e) => setTargetUrl(e.target.value)}
                        className="w-full h-10 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="target-port-input" className="block text-xs font-medium text-zinc-300">
                        Port
                      </label>
                      <input
                        id="target-port-input"
                        type="number"
                        min={1}
                        max={65535}
                        placeholder={targetMode === "sftp" ? "2022 / 22" : "21"}
                        value={targetPort}
                        onChange={(e) => setTargetPort(e.target.value)}
                        className="w-full h-10 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs font-mono text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1.5">
                      <label htmlFor="target-user-input" className="block text-xs font-medium text-zinc-300">
                        Username
                      </label>
                      <input
                        id="target-user-input"
                        type="text"
                        required
                        autoComplete="off"
                        placeholder={targetMode === "sftp" ? "user.a1b2c3d4" : "ftpuser"}
                        value={targetUsername}
                        onChange={(e) => setTargetUsername(e.target.value)}
                        className="w-full h-10 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="target-pass-input" className="block text-xs font-medium text-zinc-300">
                        Password
                      </label>
                      <input
                        id="target-pass-input"
                        type="password"
                        required
                        autoComplete="off"
                        placeholder="Server password"
                        value={targetPassword}
                        onChange={(e) => setTargetPassword(e.target.value)}
                        className="w-full h-10 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="target-dir-input" className="block text-xs font-medium text-zinc-300">
                      Remote Folder
                    </label>
                    <input
                      id="target-dir-input"
                      type="text"
                      maxLength={200}
                      placeholder="/ or /plugins or /world or /public_html"
                      value={targetDirectory}
                      onChange={(e) => setTargetDirectory(e.target.value)}
                      className="w-full h-10 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs font-mono text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                    />
                  </div>

                  {targetMode === "ftp" && (
                    <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={targetUseTls}
                        onChange={(e) => setTargetUseTls(e.target.checked)}
                        className="accent-purple-500 rounded cursor-pointer"
                      />
                      <span>Use secure FTP (FTPS)</span>
                    </label>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="target-label-input" className="block text-xs font-medium text-zinc-300">
                      Label <span className="text-zinc-500">(optional)</span>
                    </label>
                    <input
                      id="target-label-input"
                      type="text"
                      maxLength={100}
                      placeholder="e.g. Survival MC SFTP or Backup Server"
                      value={targetLabel}
                      onChange={(e) => setTargetLabel(e.target.value)}
                      className="w-full h-10 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <label htmlFor="target-url-input" className="block text-xs font-medium text-zinc-300">
                      {targetMode === "ptero_pull" ? "Pterodactyl Server URL" : "Target URL"}
                    </label>
                    <input
                      id="target-url-input"
                      type="url"
                      required
                      placeholder={
                        targetMode === "ptero_pull"
                          ? "https://panel.example.com/server/a1b2c3d4"
                          : targetMode === "webhook_json"
                            ? "https://api.yourclient.com/webhook/file-ready"
                            : "https://cloud.example.com/folder/ or presigned S3/R2 URL"
                      }
                      value={targetUrl}
                      onChange={(e) => setTargetUrl(e.target.value)}
                      className="w-full h-10 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                    />
                  </div>

                  {targetMode === "ptero_pull" && (
                    <div className="space-y-1.5">
                      <label htmlFor="target-dir-input" className="block text-xs font-medium text-zinc-300">
                        Target Directory
                      </label>
                      <input
                        id="target-dir-input"
                        type="text"
                        maxLength={200}
                        placeholder="/ or /plugins or /world"
                        value={targetDirectory}
                        onChange={(e) => setTargetDirectory(e.target.value)}
                        className="w-full h-10 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs font-mono text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="target-label-input" className="block text-xs font-medium text-zinc-300">
                      Label <span className="text-zinc-500">(optional)</span>
                    </label>
                    <input
                      id="target-label-input"
                      type="text"
                      maxLength={100}
                      placeholder={targetMode === "ptero_pull" ? "e.g. Survival MC Server" : "e.g. Client S3 Bucket or Webhook"}
                      value={targetLabel}
                      onChange={(e) => setTargetLabel(e.target.value)}
                      className="w-full h-10 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="target-auth-input" className="block text-xs font-medium text-zinc-300">
                      {targetMode === "ptero_pull" ? (
                        "Pterodactyl Client API Key (required)"
                      ) : (
                        <>
                          Authorization header <span className="text-zinc-500">(optional)</span>
                        </>
                      )}
                    </label>
                    <input
                      id="target-auth-input"
                      type="password"
                      autoComplete="off"
                      required={targetMode === "ptero_pull"}
                      maxLength={2048}
                      placeholder={targetMode === "ptero_pull" ? "ptlc_..." : "Bearer your-token"}
                      value={targetAuthHeader}
                      onChange={(e) => setTargetAuthHeader(e.target.value)}
                      className="w-full h-10 rounded-lg border border-white/[0.12] bg-[#000000] px-3 text-xs text-white placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                    />
                  </div>
                </>
              )}

              <div className="rounded-lg border border-purple-500/25 bg-purple-500/[0.08] px-3 py-2.5 text-[11px] text-purple-200 leading-relaxed">
                {targetMode === "sftp" || targetMode === "ftp"
                  ? "Streams directly from SparrowX servers to your SFTP/FTP server in the background. You can close your laptop and sleep — your password is wiped automatically once delivered."
                  : targetMode === "ptero_pull"
                    ? "Triggers Pterodactyl Wings to pull the file directly in the background. You can close your tab and sleep peacefully — your API key is wiped after delivery."
                    : "Runs completely in the background on SparrowX servers with automatic retries. You can close your tab and sleep peacefully — check status anytime when you return."}
              </div>

              {targetError && (
                <div className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-200 flex items-center gap-2">
                  <AlertCircle className="size-3.5 shrink-0 text-red-400" aria-hidden="true" />
                  <span>{targetError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={targetSubmitting}
                  onClick={() => {
                    setTargetModalFile(null);
                    setTargetLinkModalOpen(false);
                  }}
                  className="h-9 px-4 rounded-lg border border-white/[0.12] bg-[#000000] hover:bg-white/[0.06] text-xs font-medium text-zinc-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={targetSubmitting}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] disabled:opacity-60 text-xs font-semibold text-white cursor-pointer"
                >
                  {targetSubmitting ? (
                    <RefreshCw className="size-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="size-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {targetSubmitting
                      ? "Scheduling..."
                      : targetMode === "ptero_pull"
                        ? "Pull to Pterodactyl"
                        : "Start Background Delivery"}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <AdminQuickClientInspector isAdmin={user?.admin === "yes"} />
    </div>
  );
}
