import React, { useState, useEffect, useRef, useCallback, useMemo, useId } from "react";
import { Floating3DVisual } from "@/components/ui/Floating3DVisual";
import { PurchasePolicyNotice } from "@/components/PurchasePolicyNotice";
import { OAuthSignInButtons } from "@/components/GoogleSignInButton";
import { FreeServiceAdSense } from "@/lib/adsense";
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
  Sparkles,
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
} from "lucide-react";
import { SparrowxFooter } from "@/components/SparrowxFooter";
import { requestGlobalEmailVerification } from "@/components/EmailVerificationModal";
import { SparrowxWalletPill } from "@/components/SparrowxWalletPill";
import { RowieEmoji } from "@/components/SparrowxMascot";
import { UpiAutoPayModal } from "@/components/UpiAutoPayModal";
import { SparrowxCoinIcon } from "@/components/SparrowxCoinVisuals";
import {
  authenticateAppUserFromBackend,
  fetchAppUserByEmailFromBackend,
  persistAppUserToBackend,
  type AppUser,
} from "@/lib/supabase";
import {
  clearSessionToken,
  issueSignedSessionToken,
  verifySessionToken,
} from "@/lib/advanced-features";
import { matchProductSubdomain } from "@/lib/routing";
import { clearMasterSsoSession, fetchMasterSsoUser } from "@/lib/developer-connection";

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

export function SparrowxDropEngine() {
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

  const activeDropTier = useMemo(() => {
    const planLabel = (dropEntitlement?.plan || "").toLowerCase();
    if (dropEntitlement?.active && (planLabel.includes("1 tb") || planLabel.includes("pro max"))) {
      return { id: "drop-pro-max" as const, label: "Pro Max (1 TB)", quotaLabel: "1.00 TB" };
    }
    if (
      dropEntitlement?.active &&
      (planLabel.includes("500 gb") || planLabel.includes("pro vault") || planLabel.includes("drop pro") || planLabel.includes("administrator"))
    ) {
      return { id: "drop-pro-vault" as const, label: "Pro Vault (500 GB)", quotaLabel: "500.00 GB" };
    }
    return { id: "starter" as const, label: "10 GB Free Vault", quotaLabel: "10.00 GB" };
  }, [dropEntitlement]);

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
  const [fileSearchQuery, setFileSearchQuery] = useState<string>("");
  const [copiedPersistentId, setCopiedPersistentId] = useState<string | null>(null);
  const persistentInputRef = useRef<HTMLInputElement | null>(null);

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

  // Handle file upload to persistent disk
  const handleUploadPersistentFile = async (rawFile: File) => {
    setUploadingPersistent(true);
    setUploadProgress(10);

    try {
      const reader = new FileReader();
      const base64Promise = new Promise<string>((resolve, reject) => {
        reader.onload = () => {
          const res = reader.result as string;
          const base64 = res.split(",")[1] ?? "";
          resolve(base64);
        };
        reader.onerror = reject;
      });
      reader.readAsDataURL(rawFile);
      setUploadProgress(40);

      const base64Data = await base64Promise;
      setUploadProgress(70);

      const res = await fetch("/api/storage/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: rawFile.name,
          type: rawFile.type,
          base64Data,
        }),
      });

      setUploadProgress(95);

      if (res.ok) {
        const json = await res.json();
        if (json.file) {
          setPersistentFiles((prev) => [json.file, ...prev]);
        }
      } else {
        // Client resilient fallback (stores base64Data so recipient in this browser can view and download)
        const fileId = `spx_f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const origin = typeof window !== "undefined" ? window.location.origin : "https://file.sparrowx.net";
        const newRecord: PersistentFile & { base64Data?: string } = {
          id: fileId,
          name: rawFile.name,
          size: rawFile.size,
          type: rawFile.type || "application/octet-stream",
          createdAt: new Date().toISOString(),
          downloads: 0,
          url: `${origin}/f/${fileId}`,
          base64Data,
        };
        setPersistentFiles((prev) => {
          const updated = [newRecord, ...prev];
          localStorage.setItem("sparrowx_persistent_files", JSON.stringify(updated));
          return updated;
        });
      }
    } catch {
      const fileId = `spx_f_${Date.now().toString(36)}`;
      const origin = typeof window !== "undefined" ? window.location.origin : "https://file.sparrowx.net";
      const newRecord: PersistentFile = {
        id: fileId,
        name: rawFile.name,
        size: rawFile.size,
        type: rawFile.type || "application/octet-stream",
        createdAt: new Date().toISOString(),
        downloads: 0,
        url: `${origin}/f/${fileId}`,
      };
      setPersistentFiles((prev) => {
        const updated = [newRecord, ...prev];
        localStorage.setItem("sparrowx_persistent_files", JSON.stringify(updated));
        return updated;
      });
    } finally {
      setUploadProgress(100);
      setTimeout(() => {
        setUploadingPersistent(false);
        setUploadProgress(0);
      }, 500);
    }
  };

  // Delete persistent file
  const handleDeletePersistentFile = async (id: string, name: string) => {
    if (!confirm(`Permanently delete "${name}" from server NVMe disk? This action cannot be undone.`)) {
      return;
    }
    try {
      await fetch(`/api/storage/files/${id}`, { method: "DELETE" });
    } catch {
      // Ignored
    }
    setPersistentFiles((prev) => {
      const updated = prev.filter((f) => f.id !== id);
      localStorage.setItem("sparrowx_persistent_files", JSON.stringify(updated));
      return updated;
    });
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
    if (rawFile.size > 100 * 1024 * 1024) {
      setBurnNotice("File exceeds maximum allowable size of 100MB for zero-disk RAM transfer.");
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

      // Base64 encode for RAM storage & relay
      let binary = "";
      const len = combined.byteLength;
      for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(combined[i] ?? 0);
      }
      const base64Ciphertext = btoa(binary);

      const dropId = `spx_drop_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

      // Post encrypted ciphertext into server RAM (Zero bytes to disk) & capture deleteToken
      let uploadedToServer = false;
      let serverDeleteToken: string | null = null;
      try {
        const res = await fetch(`/api/drop/payload/${dropId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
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
      } catch {
        setBurnNotice("Edge RAM relay unreachable. Link is cached in this browser tab only.");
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
    } catch {
      setBurnNotice("Failed to encrypt file in browser memory.");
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
    <div className="min-h-screen bg-[#05060A] text-white flex flex-col font-sans selection:bg-[#A855F7] selection:text-white">
      <FreeServiceAdSense />
      {/* STICKY HEADER */}
      <header className="border-b border-white/[0.08] bg-[#05060A]/85 sticky top-0 z-40 backdrop-blur-xl">
        <div className="max-w-5xl mx-auto h-15 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 shrink-0">
            <img
              src="/logos/sparrowx-drop.png"
              alt="SparrowX Drop"
              width={32}
              height={32}
              className="size-8 object-contain shrink-0 drop-shadow-[0_4px_12px_rgba(255,255,255,0.2)]"
            />
            <span className="font-semibold text-sm tracking-tight text-white">SparrowX</span>
            <span className="px-2 py-0.5 rounded-full bg-purple-500/12 border border-purple-500/25 text-[11px] font-medium text-purple-300">
              Drop
            </span>
          </div>

          {/* Center Navigation & Mode Switcher */}
          <div className="hidden md:flex items-center gap-5">
            <nav aria-label="Drop Mode Switcher" className="flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#0B0D14] p-1 text-xs font-medium">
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
                <Zap className="size-3.5" aria-hidden="true" />
                <span>Ephemeral</span>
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
                <span>Persistent Vault</span>
              </button>
            </nav>

            <a href="#drop-pricing" className="text-xs font-medium text-zinc-400 hover:text-white transition-colors">
              Pricing
            </a>
          </div>

          {/* Right Vault Account Controls */}
          <div className="flex items-center gap-2 text-xs">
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
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-purple-500/12 border border-purple-500/30 text-purple-200 hover:bg-purple-500/20 transition-colors cursor-pointer font-mono text-[11px]"
                >
                  <ShieldCheck className="size-3.5 shrink-0 text-purple-300" aria-hidden="true" />
                  <span className="max-w-[140px] truncate">{vaultUser.email}</span>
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
                  className="h-9 px-3 rounded-lg border border-white/[0.1] bg-[#0B0D14] hover:border-white/25 text-zinc-300 hover:text-white transition-colors cursor-pointer font-medium"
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
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] text-white font-semibold transition-colors cursor-pointer shadow-sm"
              >
                <Lock className="size-3.5" aria-hidden="true" />
                <span>Vault Sign In</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
        {/* Compact Mobile Mode Switcher */}
        {(!incomingDrop && !incomingPersistentId) && (
          <div className="flex md:hidden justify-center w-full">
            <div className="w-full grid grid-cols-2 p-1 rounded-xl border border-white/[0.08] bg-[#0B0D14] gap-1">
              <button
                type="button"
                aria-pressed={activeMode === "ephemeral"}
                onClick={() => {
                  setActiveMode("ephemeral");
                  setIncomingDrop(null);
                  setIncomingPersistentId(null);
                }}
                className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                  activeMode === "ephemeral"
                    ? "bg-[#A855F7] text-white font-semibold"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <Zap className="size-3.5 shrink-0" aria-hidden="true" />
                <span>Ephemeral</span>
              </button>

              <button
                type="button"
                aria-pressed={activeMode === "storage"}
                onClick={() => {
                  setActiveMode("storage");
                  setIncomingDrop(null);
                  setIncomingPersistentId(null);
                }}
                className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                  activeMode === "storage"
                    ? "bg-[#A855F7] text-white font-semibold"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <Lock className="size-3.5 shrink-0" aria-hidden="true" />
                <span>Persistent Vault</span>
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
              <div className="rounded-2xl border border-white/[0.09] bg-[#0B0D14] p-12 text-center space-y-4 shadow-[0_24px_80px_rgba(0,0,0,0.55)]">
                <RefreshCw className="size-8 text-purple-400 animate-spin mx-auto" aria-hidden="true" />
                <h1 className="text-xl font-semibold text-white tracking-tight">
                  Connecting to Sovereign Storage...
                </h1>
                <p className="text-xs text-zinc-400 font-mono">
                  Querying NVMe cluster for file ID: <span className="text-purple-300">{incomingPersistentId}</span>
                </p>
              </div>
            )}

            {/* 2. File Not Found State for Persistent File */}
            {incomingPersistentId && !persistentLoading && !persistentFileInfo && (
              <div className="rounded-2xl border border-purple-500/30 bg-[#0B0D14] p-10 text-center space-y-5 shadow-[0_24px_80px_rgba(0,0,0,0.55)]">
                <div className="size-12 rounded-xl bg-purple-500/12 border border-purple-500/25 text-purple-300 grid place-items-center mx-auto">
                  <AlertTriangle className="size-6" aria-hidden="true" />
                </div>
                <div className="space-y-2">
                  <h1 className="text-2xl font-semibold text-white tracking-tight">
                    File not found or link expired
                  </h1>
                  <p className="text-sm text-zinc-400 max-w-md mx-auto leading-relaxed">
                    The requested file is no longer available on the server. The owner may have deleted it, or the link may be inaccurate.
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
                  <span>Go to SparrowX File Vault</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* 3. Persistent File Welcoming Receiver Card */}
            {incomingPersistentId && !persistentLoading && persistentFileInfo && (
              <div className="rounded-2xl border border-white/[0.09] bg-[#0B0D14] p-6 sm:p-10 shadow-[0_24px_80px_rgba(0,0,0,0.55)] space-y-7 relative overflow-hidden">
                <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-96 h-36 bg-purple-500/10 blur-3xl pointer-events-none" aria-hidden="true" />

                {/* Hero Greeting */}
                <div className="text-center space-y-2.5 relative z-10">
                  <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                    You&apos;ve received a shared file
                  </h1>
                  <p className="text-sm text-zinc-400 max-w-lg mx-auto leading-relaxed">
                    Hosted on dedicated bare-metal NVMe storage. Download directly with zero ads, zero countdown queues, and unthrottled speeds.
                  </p>
                </div>

                {/* File Showcase Box */}
                <div className="p-5 rounded-xl bg-[#07090F] border border-white/[0.08] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 relative z-10">
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="size-14 rounded-xl bg-[#0E111B] border border-white/[0.09] grid place-items-center shrink-0">
                      {getLargeFileIcon(persistentFileInfo.name)}
                    </div>
                    <div className="min-w-0">
                      <div className="text-base sm:text-lg font-semibold text-white truncate tracking-tight" title={persistentFileInfo.name}>
                        {persistentFileInfo.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1 font-mono text-xs text-zinc-400 tabular-nums">
                        <span className="font-semibold text-purple-300">{formatSize(persistentFileInfo.size)}</span>
                        <span className="text-zinc-600" aria-hidden="true">•</span>
                        <span>NVMe Storage</span>
                        <span className="text-zinc-600" aria-hidden="true">•</span>
                        <span>{new Date(persistentFileInfo.createdAt).toLocaleDateString()}</span>
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-purple-500/12 border border-purple-500/25 text-purple-300 text-xs font-medium">
                      <Check className="size-3.5" aria-hidden="true" />
                      SHA-256 Verified
                    </span>
                  </div>
                </div>

                {/* Download Success Banner */}
                {persistentDownloadSuccess && (
                  <div role="status" aria-live="polite" className="p-4 rounded-xl bg-purple-500/10 border border-purple-500/30 text-purple-200 text-xs flex items-center gap-3">
                    <CheckCircle2 className="size-5 text-purple-400 shrink-0" aria-hidden="true" />
                    <div>
                      <p className="font-semibold text-white">Download initiated</p>
                      <p className="text-zinc-400">Your download is streaming directly from the server. Check your browser&apos;s download shelf.</p>
                    </div>
                  </div>
                )}

                {/* Main Action Buttons */}
                <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1 relative z-10">
                  <button
                    type="button"
                    onClick={handleDownloadPersistentFileDirect}
                    className="w-full sm:w-auto px-7 py-3 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] text-white font-semibold text-sm shadow-sm transition-colors flex items-center justify-center gap-2.5 cursor-pointer group"
                  >
                    <Download className="size-4 group-hover:translate-y-0.5 transition-transform" aria-hidden="true" />
                    <span>Download file ({formatSize(persistentFileInfo.size)})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIncomingPersistentId(null);
                      resetDropVaultHistoryPath();
                    }}
                    className="w-full sm:w-auto px-5 py-3 rounded-lg border border-white/[0.1] bg-[#07090F] hover:bg-white/[0.06] text-zinc-200 text-sm font-medium transition-colors cursor-pointer"
                  >
                    Upload your own files
                  </button>
                </div>

                {/* Direct Link & Download Endpoint */}
                <div className="p-3.5 rounded-xl bg-[#07090F] border border-white/[0.07] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
                  <div className="text-zinc-400 flex items-center gap-2 truncate w-full sm:w-auto font-mono">
                    <span className="text-zinc-500 shrink-0 font-sans">Direct link</span>
                    <span className="text-purple-300 truncate select-all">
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
                      className="min-h-[32px] px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#0E111B] hover:bg-white/[0.08] text-zinc-200 transition-colors cursor-pointer flex items-center gap-1.5 font-medium"
                    >
                      {copiedPersistentId === persistentFileInfo.id ? <Check className="size-3.5 text-purple-300" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
                      <span>{copiedPersistentId === persistentFileInfo.id ? "Copied" : "Copy link"}</span>
                    </button>
                    <a
                      href={`/api/storage/download/${persistentFileInfo.id}`}
                      className="min-h-[32px] px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#0E111B] hover:bg-white/[0.08] text-zinc-200 transition-colors flex items-center gap-1.5 font-medium"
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
                  <div className="p-4 rounded-xl bg-[#07090F] border border-white/[0.06] space-y-1">
                    <div className="flex items-center gap-2 text-white text-xs font-semibold">
                      <Zap className="size-3.5 text-purple-400" aria-hidden="true" />
                      <span>Unthrottled gigabit pipe</span>
                    </div>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      Direct bare-metal NVMe stream with unlimited direct bandwidth.
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-[#07090F] border border-white/[0.06] space-y-1">
                    <div className="flex items-center gap-2 text-white text-xs font-semibold">
                      <Shield className="size-3.5 text-purple-400" aria-hidden="true" />
                      <span>Zero adware or popups</span>
                    </div>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      Clean transfer without countdown timers, ad networks, or captchas.
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-[#07090F] border border-white/[0.06] space-y-1">
                    <div className="flex items-center gap-2 text-white text-xs font-semibold">
                      <Lock className="size-3.5 text-purple-400" aria-hidden="true" />
                      <span>Sovereign storage</span>
                    </div>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      Encrypted at rest on isolated OVH dedicated server NVMe hardware.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* 4. Ephemeral Drop Welcoming Receiver Card */}
            {incomingDrop && (
              <div className="rounded-2xl border border-purple-500/30 bg-[#0B0D14] p-6 sm:p-10 shadow-[0_24px_80px_rgba(0,0,0,0.55)] space-y-7 text-center relative overflow-hidden">
                <div className="space-y-2.5">
                  <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                    Encrypted file ready for decryption
                  </h1>
                  <p className="text-sm text-zinc-400 max-w-lg mx-auto leading-relaxed">
                    Sealed in the sender&apos;s browser RAM with AES-256-GCM. The key arrived strictly via the URL hash and decrypts locally on your device.
                  </p>
                </div>

                <div className="p-5 rounded-xl bg-[#07090F] border border-white/[0.08] flex items-center justify-between gap-3 text-left">
                  <div className="flex items-center gap-4 truncate min-w-0">
                    <div className="size-12 rounded-xl bg-purple-500/12 border border-purple-500/25 text-purple-300 grid place-items-center shrink-0">
                      {getLargeFileIcon(incomingDrop.filename)}
                    </div>
                    <div className="truncate min-w-0">
                      <div className="text-base font-semibold text-white truncate">
                        {incomingDrop.filename}
                      </div>
                      <div className="text-xs text-zinc-400 mt-0.5 font-mono">
                        Key fingerprint: {incomingDrop.keyHex ? `${incomingDrop.keyHex.slice(0, 16)}…` : "None"}
                      </div>
                    </div>
                  </div>

                  <span className="shrink-0 rounded-full bg-purple-500/12 text-purple-300 border border-purple-500/25 px-3 py-1 text-xs font-mono font-medium">
                    AES-GCM-256
                  </span>
                </div>

                {decryptError && (
                  <div role="alert" className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/25 text-red-300 text-xs text-left flex items-center gap-2.5">
                    <AlertCircle className="size-4 shrink-0 text-red-400" aria-hidden="true" />
                    <span>{decryptError}</span>
                  </div>
                )}

                {downloadSuccess && (
                  <div role="status" aria-live="polite" className="p-3.5 rounded-xl bg-purple-500/10 border border-purple-500/25 text-purple-200 text-xs text-left flex items-center gap-2.5">
                    <CheckCircle2 className="size-4 shrink-0 text-purple-400" aria-hidden="true" />
                    <span>File decrypted in RAM and saved to your downloads folder.</span>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={handleDecryptAndDownloadIncoming}
                    disabled={decrypting}
                    className="w-full sm:w-auto px-7 py-3 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] text-white font-semibold text-sm shadow-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {decrypting ? <RefreshCw className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}
                    <span>{decrypting ? "Decrypting in RAM..." : `Decrypt & download`}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIncomingDrop(null)}
                    className="w-full sm:w-auto px-5 py-3 rounded-lg border border-white/[0.1] bg-[#07090F] hover:bg-white/[0.06] text-zinc-200 text-sm font-medium transition-colors cursor-pointer"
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
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0B0D14] hover:bg-white/[0.06] text-zinc-300 hover:text-white border border-white/[0.08] text-xs font-medium transition-colors cursor-pointer"
              >
                <span>Open Sovereign Storage Vault</span>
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
              <div className="rounded-2xl border border-white/[0.09] bg-[#0B0D14] overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.55)] grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr]">
                {/* Left Column: Vault Overview, Quota & Capabilities */}
                <div className="p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-7 border-b lg:border-b-0 lg:border-r border-white/[0.08]">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h1 className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                        Persistent Sovereign Vault
                      </h1>
                      <span className="text-xs font-medium text-purple-300 bg-purple-500/12 border border-purple-500/25 px-2.5 py-0.5 rounded-full">
                        10 GB free
                      </span>
                    </div>
                    <p className="text-sm text-zinc-400 leading-relaxed max-w-lg">
                      Unlock permanent NVMe file hosting, real-time download counters, and password-protected direct links under your SparrowX account.
                    </p>
                  </div>

                  {/* Storage Allocation Bar */}
                  <div className="rounded-xl border border-white/[0.07] bg-[#07090F] p-4 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-zinc-400">Free storage allocation</span>
                      <span className="text-white font-mono font-medium tabular-nums">0.00 / 10.00 GB</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-white/[0.06] overflow-hidden">
                      <div className="h-full bg-purple-500 w-0 transition-all duration-300" />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-zinc-500">
                      <span>Permanent NVMe storage</span>
                      <span className="font-mono tabular-nums">RAID-1 mirrored</span>
                    </div>
                  </div>

                  {/* Compact 2x2 Capability Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="flex items-start gap-3">
                      <span className="size-8 rounded-lg bg-purple-500/10 border border-purple-500/20 flex items-center justify-center shrink-0 mt-0.5">
                        <ExternalLink className="size-4 text-purple-400" aria-hidden="true" />
                      </span>
                      <div className="space-y-0.5">
                        <h2 className="text-xs font-semibold text-white">Permanent URLs</h2>
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          Direct links that stay active until you delete them.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <span className="size-8 rounded-lg bg-purple-500/10 border border-purple-500/20 flex items-center justify-center shrink-0 mt-0.5">
                        <Activity className="size-4 text-purple-400" aria-hidden="true" />
                      </span>
                      <div className="space-y-0.5">
                        <h2 className="text-xs font-semibold text-white">Download analytics</h2>
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          Live hit counts and bandwidth metrics per hosted file.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <span className="size-8 rounded-lg bg-purple-500/10 border border-purple-500/20 flex items-center justify-center shrink-0 mt-0.5">
                        <Lock className="size-4 text-purple-400" aria-hidden="true" />
                      </span>
                      <div className="space-y-0.5">
                        <h2 className="text-xs font-semibold text-white">Password shares</h2>
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          Optional AES passphrase gating for sensitive downloads.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3">
                      <span className="size-8 rounded-lg bg-purple-500/10 border border-purple-500/20 flex items-center justify-center shrink-0 mt-0.5">
                        <HardDrive className="size-4 text-purple-400" aria-hidden="true" />
                      </span>
                      <div className="space-y-0.5">
                        <h2 className="text-xs font-semibold text-white">RAID-1 NVMe</h2>
                        <p className="text-xs text-zinc-400 leading-relaxed">
                          Mirrored bare-metal drives inside the SparrowX cluster.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Column: Embedded Sign-In Panel */}
                <div className="relative p-6 sm:p-8 lg:p-10 bg-[#07090F] flex flex-col justify-center overflow-hidden">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(168,85,247,0.12),transparent_65%)]"
                  />
                  <div className="relative space-y-5 max-w-sm mx-auto w-full">
                    <div className="space-y-1.5 text-center lg:text-left">
                      <h2
                        id="vault-auth-heading"
                        className="text-lg font-semibold text-white tracking-tight"
                      >
                        Unlock your free 10 GB vault
                      </h2>
                      <p className="text-xs text-zinc-400 leading-relaxed">
                        Sign in with Google or GitHub to start storing and sharing persistent files.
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
                      <p className="text-[11px] text-center lg:text-left text-zinc-500 leading-relaxed">
                        Passwordless OAuth 2.0 SSO. Your 10 GB encrypted vault provisions automatically on first sign-in.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              /* LOGGED IN: FULL SOVEREIGN FILE MANAGER WORKSPACE */
              <div className="space-y-7">
                {/* User Session Bar */}
                <div className="border border-white/[0.08] bg-[#0B0D14] px-4 py-2.5 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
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

                {/* Aligned 2-Column Hero */}
                <div className="grid grid-cols-1 md:grid-cols-[1fr_200px] items-center gap-6">
                  <div className="text-left space-y-3">
                    <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white leading-[1.12]">
                      Store files permanently, share with one link.
                    </h1>
                    <p className="text-sm sm:text-[15px] text-zinc-400 leading-relaxed max-w-xl">
                      Upload any file to your private sovereign vault. Every upload receives a permanent direct URL that stays active until you delete it.
                    </p>
                  </div>
                  <div className="hidden md:flex justify-end">
                    <div className="w-44 shrink-0">
                      <Floating3DVisual
                        src="/3d/drop-encrypted-vault.svg"
                        alt="3D floating encrypted file storage vault cube"
                        accent="violet"
                        size="sm"
                        priority="lcp"
                        width={260}
                        height={260}
                      />
                    </div>
                  </div>
                </div>

                {/* Storage Hardware Telemetry HUD */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                  <div className="rounded-xl border border-white/[0.08] bg-[#0B0D14] p-4 space-y-1.5">
                    <div className="text-xs text-zinc-400 flex items-center justify-between">
                      <span>NVMe disk used</span>
                      <HardDrive className="size-3.5 text-purple-400" aria-hidden="true" />
                    </div>
                    <div className="text-xl font-semibold text-white font-mono tabular-nums">{formatSize(totalDiskUsedBytes)}</div>
                    <p className="text-[11px] text-zinc-500 font-mono tabular-nums">Quota: {activeDropTier.quotaLabel}</p>
                  </div>

                  <div className="rounded-xl border border-white/[0.08] bg-[#0B0D14] p-4 space-y-1.5">
                    <div className="text-xs text-zinc-400 flex items-center justify-between">
                      <span>Hosted files</span>
                      <FolderOpen className="size-3.5 text-purple-400" aria-hidden="true" />
                    </div>
                    <div className="text-xl font-semibold text-white font-mono tabular-nums">{persistentFiles.length}</div>
                    <p className="text-[11px] text-zinc-500">Retained until deleted</p>
                  </div>

                  <div className="rounded-xl border border-white/[0.08] bg-[#0B0D14] p-4 space-y-1.5">
                    <div className="text-xs text-zinc-400 flex items-center justify-between">
                      <span>Total downloads</span>
                      <Download className="size-3.5 text-purple-400" aria-hidden="true" />
                    </div>
                    <div className="text-xl font-semibold text-purple-300 font-mono tabular-nums">{totalDownloads}</div>
                    <p className="text-[11px] text-zinc-500">Unthrottled bandwidth</p>
                  </div>

                  <div className="rounded-xl border border-white/[0.08] bg-[#0B0D14] p-4 space-y-1.5">
                    <div className="text-xs text-zinc-400 flex items-center justify-between">
                      <span>Encryption</span>
                      <Lock className="size-3.5 text-purple-400" aria-hidden="true" />
                    </div>
                    <div className="text-xl font-semibold text-white font-mono">AES-256</div>
                    <p className="text-[11px] text-zinc-500">At rest on NVMe</p>
                  </div>
                </div>

                {/* Persistent Upload Dropzone */}
                <div className="rounded-2xl border border-white/[0.09] bg-[#0B0D14] p-5 shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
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
                    className={`rounded-xl border-2 border-dashed p-8 sm:p-11 text-center transition-all flex flex-col items-center justify-center gap-4 ${
                      isDraggingPersistent
                        ? "border-purple-400 bg-purple-500/[0.08] shadow-[inset_0_0_40px_rgba(168,85,247,0.14)]"
                        : "border-white/[0.12] hover:border-purple-500/45 bg-[#07090F]"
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
                    <div className={`size-12 rounded-xl border grid place-items-center transition-transform ${
                      isDraggingPersistent
                        ? "bg-purple-500/20 border-purple-400/50 text-purple-200 scale-105"
                        : "bg-purple-500/10 border-purple-500/25 text-purple-300"
                    }`}>
                      <UploadCloud className="size-6" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-white">
                        {uploadingPersistent
                          ? "Storing file to NVMe disk..."
                          : isDraggingPersistent
                            ? "Release to upload to your persistent vault"
                            : "Drag and drop a file to store permanently"}
                      </p>
                      <p className="text-xs text-zinc-400">
                        Up to 100 MB per file · Generates a permanent direct download link
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={uploadingPersistent}
                      onClick={() => persistentInputRef.current?.click()}
                      className="inline-flex items-center gap-2 h-9 px-4 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      {uploadingPersistent ? (
                        <RefreshCw className="size-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <UploadCloud className="size-3.5" aria-hidden="true" />
                      )}
                      <span>{uploadingPersistent ? "Uploading..." : "Select a file"}</span>
                    </button>

                    {uploadingPersistent && (
                      <div className="w-full max-w-sm pt-1 space-y-1.5">
                        <progress
                          value={uploadProgress}
                          max={100}
                          aria-label="Upload progress"
                          className="w-full h-2 rounded-full overflow-hidden accent-purple-500 bg-white/[0.08]"
                        />
                        <span className="block text-[11px] font-mono text-purple-300 tabular-nums">
                          Writing to NVMe disk: {uploadProgress}%
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Hosted Files Explorer Table */}
                <div className="rounded-2xl border border-white/[0.08] bg-[#0B0D14] overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.45)]">
                  {/* Table Toolbar */}
                  <div className="border-b border-white/[0.07] bg-[#0E111B] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <FolderOpen className="size-4 text-purple-400" aria-hidden="true" />
                      <h2 className="text-xs font-semibold text-white">
                        Hosted files ({persistentFiles.length})
                      </h2>
                    </div>

                    <div className="flex items-center gap-2">
                      <div className="relative">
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
                          className="h-8 w-48 sm:w-56 rounded-lg border border-white/[0.1] bg-[#07090F] pl-8 pr-3 text-xs text-zinc-200 placeholder-zinc-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={fetchPersistentFiles}
                        aria-label="Refresh file list"
                        className="size-8 rounded-lg border border-white/[0.1] bg-[#07090F] text-zinc-400 hover:text-white hover:border-white/25 cursor-pointer grid place-items-center transition-colors"
                      >
                        <RefreshCw className={`size-3.5 ${loadingFiles ? "animate-spin" : ""}`} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {/* Table */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <caption className="sr-only">Hosted persistent vault files</caption>
                      <thead className="bg-[#07090F] border-b border-white/[0.07] text-zinc-400">
                        <tr>
                          <th scope="col" className="px-5 py-3 font-medium">File name</th>
                          <th scope="col" className="px-4 py-3 font-medium">Size</th>
                          <th scope="col" className="px-4 py-3 font-medium">Permanent URL</th>
                          <th scope="col" className="px-4 py-3 font-medium">Downloads</th>
                          <th scope="col" className="px-5 py-3 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {filteredPersistentFiles.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="p-10 text-center text-zinc-400">
                              No files found in your vault. Upload your first file above.
                            </td>
                          </tr>
                        ) : (
                          filteredPersistentFiles.map((file) => (
                            <tr key={file.id} className="hover:bg-white/[0.025] transition-colors">
                              <td className="px-5 py-3.5 font-medium text-white">
                                <div className="flex items-center gap-2.5 truncate max-w-xs">
                                  {getFileIcon(file.name)}
                                  <span className="truncate">{file.name}</span>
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
                                    onClick={() => copyPersistentLink(file)}
                                    className="inline-flex items-center gap-1 min-h-[30px] rounded-lg border border-white/[0.08] bg-[#07090F] hover:bg-white/[0.07] text-zinc-200 px-2.5 text-xs font-medium cursor-pointer transition-colors"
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
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* MODE 2: EPHEMERAL ZERO-DISK P2P DROP (RAM Burn) */}
        {/* ================================================================= */}
        {activeMode === "ephemeral" && !incomingDrop && !incomingPersistentId && (
          <div className="space-y-7">
            {/* Aligned 2-Column Hero */}
            <div className="grid grid-cols-1 md:grid-cols-[1fr_200px] items-center gap-6">
              <div className="text-left space-y-3">
                <h1 className="text-3xl sm:text-4xl lg:text-[40px] font-semibold tracking-tight text-white leading-[1.12]">
                  Zero-knowledge file drop, sealed in browser RAM.
                </h1>
                <p className="text-sm sm:text-[15px] text-zinc-400 leading-relaxed max-w-xl">
                  Files are encrypted locally with AES-256-GCM before leaving your device. Close this tab and memory is zeroed out without a trace.
                </p>
                <div className="pt-0.5 text-xs text-zinc-400 flex flex-wrap items-center gap-1.5">
                  <span>Need permanent links?</span>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveMode("storage");
                      setIncomingDrop(null);
                      setIncomingPersistentId(null);
                    }}
                    className="inline-flex items-center gap-1 font-medium text-purple-300 hover:text-purple-200 underline underline-offset-4 decoration-purple-500/40 hover:decoration-purple-300 transition-colors cursor-pointer"
                  >
                    <span>Switch to Persistent Vault</span>
                    <ArrowRight className="size-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div className="hidden md:flex justify-end">
                <div className="w-44 shrink-0">
                  <Floating3DVisual
                    src="/3d/drop-encrypted-vault.svg"
                    alt="3D floating encrypted memory vault cube"
                    accent="violet"
                    size="sm"
                    priority="lcp"
                    width={260}
                    height={260}
                  />
                </div>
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
              <div className="rounded-2xl border border-white/[0.09] bg-[#0B0D14] shadow-[0_24px_80px_rgba(0,0,0,0.55)] overflow-hidden">
                {/* 1. Integrated Control Bar */}
                <div className="bg-[#0E111B] border-b border-white/[0.07] px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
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
                        Burn after first download
                      </label>
                      <span id={burnDescId} className="text-[11px] text-zinc-400">
                        {burnAfterDownload ? "1-read self-destruct" : "Allows multiple downloads"}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs text-zinc-400">Auto-purge</span>
                    <div role="group" aria-label="Auto-purge lifetime" className="inline-flex items-center gap-0.5 rounded-lg bg-[#07090F] border border-white/[0.08] p-0.5">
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
                          className={`min-h-[30px] px-2.5 rounded-md text-xs font-mono tabular-nums cursor-pointer transition-colors ${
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
                <div className="p-4 sm:p-6">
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
                    className={`relative rounded-xl border-2 border-dashed p-10 sm:p-14 text-center transition-all flex flex-col items-center justify-center gap-5 overflow-hidden ${
                      isDraggingEphemeral
                        ? "border-purple-400 bg-purple-500/[0.08] shadow-[inset_0_0_48px_rgba(168,85,247,0.16)]"
                        : "border-white/[0.12] hover:border-purple-500/45 bg-[#07090F]"
                    }`}
                  >
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(168,85,247,0.08),transparent_60%)]"
                    />
                    <input
                      type="file"
                      ref={ephemeralInputRef}
                      onChange={(e) => {
                        if (e.target.files && e.target.files[0]) {
                          processAndEncryptFile(e.target.files[0]);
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
                            ? "Encrypting file in browser RAM..."
                            : isDraggingEphemeral
                              ? "Release to encrypt in browser RAM"
                              : "Drop a file for zero-disk transfer"}
                        </p>
                        <p className="text-xs text-zinc-400">
                          or select a file from your device · up to 100 MB
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={encrypting}
                        onClick={() => ephemeralInputRef.current?.click()}
                        className="inline-flex items-center justify-center gap-2 h-10 px-5 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] disabled:opacity-60 text-white text-sm font-semibold shadow-sm transition-colors cursor-pointer"
                      >
                        <UploadCloud className="size-4" aria-hidden="true" />
                        <span>{encrypting ? "Encrypting in RAM..." : "Select a file"}</span>
                      </button>
                    </div>

                    {/* Live Dynamic Policy Chips */}
                    <div className="relative z-10 flex flex-wrap items-center justify-center gap-2 pt-1 text-[11px] font-mono">
                      <span className="px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/[0.08] text-zinc-300">
                        AES-256-GCM
                      </span>
                      <span className="px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/[0.08] text-zinc-300">
                        SHA-256 verified
                      </span>
                      <span className="px-2.5 py-1 rounded-full bg-purple-500/10 border border-purple-500/25 text-purple-200 tabular-nums">
                        {burnAfterDownload ? "Burns after 1st download" : "Multi-download"} · {selectedTtlMinutes >= 60 ? `${selectedTtlMinutes / 60}h` : `${selectedTtlMinutes}m`} TTL
                      </span>
                    </div>
                  </div>
                </div>

                {/* 3. Micro-Pipeline Footer Strip */}
                <div className="bg-[#07090F] border-t border-white/[0.06] px-5 py-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs text-zinc-400">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />
                    <span>1. Encrypted locally in RAM</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Flame className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />
                    <span>2. Zero bytes written to disk</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <KeyRound className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />
                    <span>3. Key stays in #URL hash</span>
                  </div>
                </div>
              </div>
            ) : (
              /* ACTIVE EPHEMERAL SESSION CARD */
              <div className="rounded-2xl border border-purple-500/30 bg-[#0B0D14] p-6 space-y-6 shadow-[0_24px_80px_rgba(0,0,0,0.55)]">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
                  <div className="flex items-center gap-3">
                    <span className="relative flex size-2.5 shrink-0" aria-hidden="true">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-purple-400 opacity-75" />
                      <span className="relative inline-flex rounded-full size-2.5 bg-purple-500" />
                    </span>
                    <div>
                      <div className="text-sm font-semibold text-white">
                        Session active — keep this tab open until downloaded
                      </div>
                      <p className="text-xs text-zinc-400">
                        Closing this tab zeros RAM immediately. File purges automatically on expiry or first download.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 rounded-full border border-purple-500/30 bg-purple-500/10 px-3 py-1.5 font-mono text-xs text-purple-200 tabular-nums">
                    <Clock className="size-3.5 text-purple-400" aria-hidden="true" />
                    <span>TTL</span>
                    <span className="font-semibold text-white">{formatTtl(ttlSeconds)}</span>
                  </div>
                </div>

                {ephemeralFile && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#07090F] p-4 text-xs">
                    <div className="flex items-center gap-3 truncate min-w-0">
                      <div className="size-10 rounded-lg bg-purple-500/10 border border-purple-500/20 grid place-items-center text-purple-300 shrink-0">
                        <FileText className="size-5" aria-hidden="true" />
                      </div>
                      <div className="truncate min-w-0">
                        <p className="font-semibold text-white truncate">{ephemeralFile.name}</p>
                        <p className="text-[11px] text-zinc-400 font-mono tabular-nums truncate">
                          {formatSize(ephemeralFile.size)} · Encrypted {formatSize(ephemeralFile.encryptedBytesLength)} · SHA-256 {ephemeralFile.hash.slice(0, 12)}… · {relayMode === "server_ram" ? "Edge RAM relay" : "Local tab only"}
                        </p>
                      </div>
                    </div>
                    <span className="rounded-full bg-purple-500/12 border border-purple-500/25 text-purple-300 px-2.5 py-0.5 text-[11px] font-mono">
                      AES-GCM-256
                    </span>
                  </div>
                )}

                <div className="space-y-4">
                  {/* Canonical Link */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-medium text-zinc-300 flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <span className="size-1.5 rounded-full bg-purple-400" aria-hidden="true" />
                        Canonical link (file.sparrowx.net)
                      </span>
                      <span className="text-[11px] font-mono text-zinc-500">Key in #hash</span>
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <div className="flex-1 rounded-lg border border-white/[0.08] bg-[#07090F] px-3 py-2.5 font-mono text-xs text-purple-300 truncate select-all">
                        {ephemeralShareLink}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(ephemeralShareLink);
                          setCopiedLink(true);
                          setTimeout(() => setCopiedLink(false), 2000);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] text-white font-semibold px-4 h-10 text-xs shadow-sm cursor-pointer shrink-0 transition-colors"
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
                          Direct gateway link (active host)
                        </span>
                        <span className="text-[11px] text-zinc-500">Zero-config fallback</span>
                      </div>

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <div className="flex-1 rounded-lg border border-white/[0.08] bg-[#07090F] px-3 py-2.5 font-mono text-xs text-purple-200 truncate select-all">
                          {directShareLink}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(directShareLink);
                            setCopiedDirectLink(true);
                            setTimeout(() => setCopiedDirectLink(false), 2000);
                          }}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-500/15 hover:bg-purple-500/25 text-purple-100 font-semibold px-4 h-10 text-xs cursor-pointer shrink-0 transition-colors"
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

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
                  <div className="text-xs text-zinc-400 flex items-center gap-1.5">
                    <Shield className="size-3.5 text-purple-400" aria-hidden="true" />
                    <span>Zero telemetry · Zero disk footprint</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => burnSession("Session manually purged and burned by sender.")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-red-300 px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    <span>Burn &amp; purge session now</span>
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
              Built for teams that never trust unencrypted transit.
            </h2>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Every file dropped into SparrowX Drop is sealed in your browser with AES-256-GCM before a single byte leaves your device.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-white/[0.08] bg-[#0B0D14] p-6 space-y-3">
              <div className="size-10 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400">
                <Flame className="size-5" aria-hidden="true" />
              </div>
              <h3 className="text-base font-semibold text-white">Ephemeral RAM burn</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Send files up to 100 MB without creating an account. Payloads live strictly in volatile memory and self-destruct after download or TTL expiry.
              </p>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#0B0D14] p-6 space-y-3">
              <div className="size-10 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400">
                <Lock className="size-5" aria-hidden="true" />
              </div>
              <h3 className="text-base font-semibold text-white">Client-side AES-256-GCM</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Decryption keys stay in the URL fragment or your local passcode. Servers only ever relay opaque ciphertext — never plaintext bytes.
              </p>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#0B0D14] p-6 space-y-3">
              <div className="size-10 rounded-xl bg-purple-500/10 border border-purple-500/20 flex items-center justify-center text-purple-400">
                <HardDrive className="size-5" aria-hidden="true" />
              </div>
              <h3 className="text-base font-semibold text-white">Persistent 10 GB vault</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Need permanent direct links, download counters, and instant revocation? Switch to Persistent Vault for 10 GB of free encrypted storage.
              </p>
            </div>
          </div>
        </div>

        {/* Business Model / Pricing Tiers */}
        <div id="drop-pricing" className="space-y-6 scroll-mt-20">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-2">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white inline-flex flex-wrap items-center gap-2">
                <span>Simple, predictable storage pricing.</span>
                <RowieEmoji
                  pose="victory"
                  size="md"
                  prompt="How do SparrowX Drop encryption and Pro Vault Coins upgrades work?"
                  title="Ask Rowie about Drop Vault"
                />
              </h2>
              <p className="text-sm text-zinc-400">
                No egress traps. Upgrade or cancel anytime.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-white/[0.08] bg-[#0B0D14] p-6 flex flex-col justify-between space-y-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-zinc-200">Starter</span>
                  <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-purple-500/12 text-purple-300 border border-purple-500/25">
                    Included
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                  <div className="flex items-baseline gap-1">
                    <span className="text-3xl font-semibold text-white">₹0</span>
                    <span className="text-xs text-zinc-400">/month</span>
                  </div>
                  <span className="text-xs text-zinc-500">($0)</span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Instant zero-login RAM drops plus a free 10 GB persistent vault.
                </p>
                <ul className="space-y-2.5 pt-2 text-xs text-zinc-300">
                  <li className="flex items-center gap-2"><CheckCircle2 className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />Unlimited ephemeral RAM drops</li>
                  <li className="flex items-center gap-2"><CheckCircle2 className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />10 GB persistent encrypted vault</li>
                  <li className="flex items-center gap-2"><CheckCircle2 className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />Client-side AES-256-GCM sealing</li>
                </ul>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveMode("storage");
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className="w-full h-10 rounded-lg border border-white/[0.12] bg-[#07090F] hover:bg-white/[0.06] text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                Open free 10 GB vault
              </button>
            </div>

            <div className="rounded-2xl border border-purple-500/45 bg-[#0D0F18] p-6 flex flex-col justify-between space-y-6 shadow-[0_16px_48px_rgba(168,85,247,0.12)] relative overflow-hidden">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(ellipse_at_top,rgba(168,85,247,0.16),transparent_75%)]"
              />
              <div className="relative space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-purple-200">Pro Vault</span>
                  <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#A855F7] text-white">
                    Popular
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                  <div className="flex items-baseline gap-1">
                    <span className="text-3xl font-semibold text-white">₹199</span>
                    <span className="text-xs text-zinc-400">/month</span>
                  </div>
                  <span className="text-xs text-purple-300/80">($2.39)</span>
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  High-capacity encrypted file delivery for freelancers and indie studios.
                </p>
                <ul className="space-y-2.5 pt-2 text-xs text-zinc-200">
                  <li className="flex items-center gap-2"><CheckCircle2 className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />500 GB persistent vault storage</li>
                  <li className="flex items-center gap-2"><CheckCircle2 className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />Up to 5 GB single-file transfers</li>
                  <li className="flex items-center gap-2"><CheckCircle2 className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />Custom link expiry &amp; download caps</li>
                </ul>
              </div>
              <button
                type="button"
                disabled={activeDropTier.id === "drop-pro-vault"}
                onClick={() =>
                  handleStartDropUpgrade({
                    planId: "drop-pro-vault",
                    planName: "SparrowX Drop Pro Vault (500 GB)",
                    amountInr: 199,
                  })
                }
                className="relative w-full h-10 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#A855F7] hover:bg-[#9333EA] disabled:bg-emerald-500/20 disabled:text-emerald-300 disabled:border disabled:border-emerald-500/35 disabled:cursor-default text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                {activeDropTier.id === "drop-pro-vault" ? (
                  <>
                    <CheckCircle2 className="size-3.5" aria-hidden="true" />
                    <span>Current plan active</span>
                  </>
                ) : (
                  <>
                    <SparrowxCoinIcon className="size-3.5" />
                    <span>Upgrade (199 Coins / UPI)</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </>
                )}
              </button>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#0B0D14] p-6 flex flex-col justify-between space-y-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-zinc-200">Pro Max</span>
                  <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-white/[0.06] text-zinc-300 border border-white/[0.1]">
                    1 TB
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
                  <div className="flex items-baseline gap-1">
                    <span className="text-3xl font-semibold text-white">₹499</span>
                    <span className="text-xs text-zinc-400">/month</span>
                  </div>
                  <span className="text-xs text-zinc-500">($5.99)</span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Shared encrypted dropboxes, audit trails, and priority edge throughput.
                </p>
                <ul className="space-y-2.5 pt-2 text-xs text-zinc-300">
                  <li className="flex items-center gap-2"><CheckCircle2 className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />1 TB pooled organization storage</li>
                  <li className="flex items-center gap-2"><CheckCircle2 className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />Audit logs &amp; IP-locked share links</li>
                  <li className="flex items-center gap-2"><CheckCircle2 className="size-3.5 text-purple-400 shrink-0" aria-hidden="true" />Dedicated AP-Southeast NVMe nodes</li>
                </ul>
              </div>
              <button
                type="button"
                disabled={activeDropTier.id === "drop-pro-max"}
                onClick={() =>
                  handleStartDropUpgrade({
                    planId: "drop-pro-max",
                    planName: "SparrowX Drop Pro Max (1 TB)",
                    amountInr: 499,
                  })
                }
                className="w-full h-10 inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#07090F] hover:bg-white/[0.06] disabled:bg-emerald-500/20 disabled:text-emerald-300 disabled:border disabled:border-emerald-500/35 disabled:cursor-default text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                {activeDropTier.id === "drop-pro-max" ? (
                  <>
                    <CheckCircle2 className="size-3.5" aria-hidden="true" />
                    <span>Current plan active</span>
                  </>
                ) : (
                  <>
                    <SparrowxCoinIcon className="size-3.5" />
                    <span>Upgrade (499 Coins / UPI)</span>
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </>
                )}
              </button>
            </div>
          </div>
          <PurchasePolicyNotice className="max-w-2xl mx-auto" />
        </div>

        {/* Standalone FAQ */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0D14]/80 p-5 space-y-1.5">
            <h3 className="text-xs font-semibold text-white">Are ephemeral files written to disk?</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              No. Ephemeral drops stay strictly in memory and are wiped immediately after the receiver downloads or the timer expires.
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0D14]/80 p-5 space-y-1.5">
            <h3 className="text-xs font-semibold text-white">Can SparrowX read my files?</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              No. Encryption happens locally in your browser via WebCrypto AES-256-GCM before upload. Only holders of the share secret can decrypt.
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-[#0B0D14]/80 p-5 space-y-1.5">
            <h3 className="text-xs font-semibold text-white">How do I upgrade beyond 10 GB?</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Sign in to Persistent Vault and upgrade directly above to Pro Vault (500 GB) or Pro Max (1 TB) using SparrowX Coins, UPI, or Binance USDT.
            </p>
          </div>
        </div>
      </section>

      <SparrowxFooter service="file" />
      <UpiAutoPayModal
        open={Boolean(dropCheckoutPlan)}
        onClose={() => setDropCheckoutPlan(null)}
        service="drop"
        planId={dropCheckoutPlan?.planId || "drop-pro-vault"}
        planName={dropCheckoutPlan?.planName || "SparrowX Drop Pro Vault (500 GB)"}
        amountInr={dropCheckoutPlan?.amountInr || 199}
        customerEmail={vaultUser?.email || ""}
        onPaymentConfirmed={() => {
          void refreshDropEntitlement();
        }}
      />
    </div>
  );
}
