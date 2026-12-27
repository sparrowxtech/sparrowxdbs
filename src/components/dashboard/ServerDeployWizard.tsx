import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Dices,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  Layers,
  Loader2,
  Lock,
  MessageCircle,
  Minus,
  Plus,
  Rocket,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PurchasePolicyNotice } from "@/components/PurchasePolicyNotice";
import { SparrowxCoinIcon } from "@/components/SparrowxCoinVisuals";
import { deployPlan, getEggConfigDetails } from "@/lib/portal.functions";
import { formatRam, planCostCoins, SERVICES, type ServiceId } from "@/lib/services";
import type { EggResourceProfile, SmartPlanTier } from "@/lib/egg-smart-plans";
import {
  analyzeEggVariables,
  generateStrongConfigPassword,
  validateAnalyzedVariables,
  type AnalyzedEggVariable,
} from "@/lib/egg-variable-intelligence";
import { sanitizePublicUiError } from "@/lib/sanitize-public-error";
import {
  buildWhatsAppSupportUrl,
  DISCORD_SUPPORT_URL,
  WHATSAPP_SUPPORT_DISPLAY,
} from "@/lib/whatsapp-support";
import { DiscordLogo } from "@/components/support/SupportChannelButtons";
import type { EggCatalogItem } from "@/routes/api/game/eggs-catalog";
import { cn } from "@/lib/utils";
import { useRefreshAll } from "./hooks";

type WizardStep = 1 | 2 | 3;

const KNOWN_VARIABLE_LABELS: Record<string, string> = {
  FIVEM_LICENSE: "FiveM License Key",
  STEAM_WEBAPIKEY: "Steam Web API Key",
  STEAM_API_KEY: "Steam Web API Key",
  MAX_PLAYERS: "Max Players",
  MAX_CLIENTS: "Max Players",
  SERVER_SLOTS: "Max Players",
  MAXPLAYERS: "Max Players",
  SV_MAXCLIENTS: "Max Players",
  FIVEM_VERSION: "FiveM Version",
  TXADMIN_ENABLE: "Enable txAdmin",
  TXADMIN_PORT: "txAdmin Port",
  FIVEM_DOWNLOAD_URL: "FiveM Download URL",
  ONESYNC: "OneSync",
  RCON_PASSWORD: "RCON Password",
  HOSTNAME: "Server Hostname",
  SERVER_NAME: "Server Name",
  SV_HOSTNAME: "Server Hostname",
  GAMEMODE0: "Gamemode 0",
  SERVER_JARFILE: "Server Jar File",
  MC_VERSION: "Minecraft Version",
  MINECRAFT_VERSION: "Minecraft Version",
  EULA: "Minecraft EULA",
  AUTO_UPDATE: "Auto Update",
  BOT_TOKEN: "Discord Bot Token",
  DISCORD_TOKEN: "Discord Bot Token",
  SRCDS_TOKEN: "Steam GSLT Token",
};

const WORD_OVERRIDES: Record<string, string> = {
  fivem: "FiveM",
  redm: "RedM",
  txadmin: "txAdmin",
  onesync: "OneSync",
  cfx: "Cfx.re",
  samp: "SA-MP",
  rcon: "RCON",
  api: "API",
  apikey: "API Key",
  webapikey: "Web API Key",
  url: "URL",
  id: "ID",
  ip: "IP",
  ssl: "SSL",
  db: "DB",
  sql: "SQL",
  mysql: "MySQL",
  eula: "EULA",
  gslt: "GSLT",
  motd: "MOTD",
  pvp: "PvP",
  pve: "PvE",
  ram: "RAM",
  cpu: "CPU",
  ui: "UI",
  jar: "Jar",
  jarfile: "Jar File",
  fxserver: "FXServer",
  steam: "Steam",
  discord: "Discord",
};

export function humanizeVariableLabel(envKey: string, rawName?: string): string {
  const upperKey = envKey.trim().toUpperCase();
  if (KNOWN_VARIABLE_LABELS[upperKey]) {
    return KNOWN_VARIABLE_LABELS[upperKey]!;
  }

  const source = (rawName?.trim() || envKey.trim())
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!source) return "Setting";

  return source
    .split(" ")
    .map((word) => {
      const lower = word.toLowerCase();
      if (WORD_OVERRIDES[lower]) return WORD_OVERRIDES[lower]!;
      // Preserve intentional internal capitals like "SA-MP" or "Java21" when already mixed-case
      if (/[a-z]/.test(word) && /[A-Z]/.test(word)) return word;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function isSlotEnvKey(envKey: string): boolean {
  return /(^MAX_PLAYERS$|^MAX_CLIENTS$|^SERVER_SLOTS$|^MAXPLAYERS$|^SV_MAXCLIENTS$)/i.test(envKey);
}

export function getEffectiveNumericBounds(
  item: AnalyzedEggVariable,
  planSlots?: number,
): { min?: number; max?: number } {
  let min = item.min;
  let max = item.max;

  if (isSlotEnvKey(item.variable.envVariable) && planSlots !== undefined && planSlots > 0) {
    max = max !== undefined ? Math.min(max, planSlots) : planSlots;
  }

  if (min !== undefined && max !== undefined && min > max) {
    min = max;
  }

  return {
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
  };
}

export function clampInitialVariableValue(
  item: AnalyzedEggVariable,
  planSlots?: number,
): string {
  const val = item.initialValue;
  if (item.controlKind !== "numeric" || !val.trim()) {
    return val;
  }
  const n = Number(val);
  if (!Number.isFinite(n)) return val;

  const { min, max } = getEffectiveNumericBounds(item, planSlots);
  let clamped = n;
  if (max !== undefined && clamped > max) clamped = max;
  if (min !== undefined && clamped < min) clamped = min;
  return String(clamped);
}

const URL_MATCH_RE =
  /(?:https?:\/\/[^\s<>"')]+|\b(?:runtime\.fivem\.net|portal\.cfx\.re|keymaster\.fivem\.net|steamcommunity\.com|discord\.com|docs\.fivem\.net|github\.com)(?:\/[^\s<>"'),]*)?)/gi;

function inferActionLinkLabel(url: string, fallback?: string): string {
  if (/keymaster\.fivem\.net|portal\.cfx\.re|steamcommunity\.com\/dev\/apikey|steamcommunity\.com\/dev\/managegameservers|discord\.com\/developers/i.test(url)) {
    return "Get key";
  }
  if (/runtime\.fivem\.net/i.test(url)) {
    return "View builds";
  }
  if (fallback) {
    return fallback.replace(/\s*→\s*$/, "");
  }
  return "Learn more";
}

export function formatVariableDescription(
  rawHint: string,
  item: AnalyzedEggVariable,
): { text: string; actionLink?: { label: string; url: string } } {
  const extractedUrls: string[] = [];
  const stripped = rawHint
    .replace(URL_MATCH_RE, (match) => {
      const cleanedUrl = match.replace(/[.,;:!?)]+$/, "");
      if (cleanedUrl) {
        extractedUrls.push(/^https?:\/\//i.test(cleanedUrl) ? cleanedUrl : `https://${cleanedUrl}`);
      }
      return "";
    })
    // Strip raw env variable tokens like (FIVEM_LICENSE) or standalone uppercase env keys
    .replace(new RegExp(`\\(\\s*${item.variable.envVariable}\\s*\\)`, "gi"), "")
    .replace(/\(\s*\)/g, "")
    // Strip dangling prepositions left after URL removal
    .replace(/\b(?:available|found|generated|obtain(?:ed)?|get\s+(?:one|yours|it))?\s*(?:at|from|via|on|see|visit)\s*(?:[:.,;-]\s*|$)/gi, ". ")
    .replace(/\bPterodactyl\s+Panel\b/gi, "Game Control Panel")
    .replace(/\bPterodactyl\b/gi, "Game Control Panel")
    .replace(/\bProxmox\s+VE\b/gi, "Cloud Platform")
    .replace(/\bProxmox\b/gi, "Cloud Platform")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\.{2,}/g, ".")
    .replace(/^[.,;:\s-]+/, "")
    .replace(/\s+/g, " ")
    .trim();

  let actionLink: { label: string; url: string } | undefined;
  if (item.helperLink) {
    actionLink = {
      label: inferActionLinkLabel(item.helperLink.url, item.helperLink.label),
      url: item.helperLink.url,
    };
  } else if (extractedUrls[0]) {
    actionLink = {
      label: inferActionLinkLabel(extractedUrls[0]),
      url: extractedUrls[0],
    };
  }

  return { text: stripped, ...(actionLink ? { actionLink } : {}) };
}

function validateWizardVariables(
  analyzed: AnalyzedEggVariable[],
  values: Record<string, string>,
  planSlots?: number,
): Record<string, string> {
  const baseErrors = validateAnalyzedVariables(analyzed, values);
  const errors: Record<string, string> = {};

  for (const item of analyzed) {
    const key = item.variable.envVariable;
    const label = humanizeVariableLabel(key, item.variable.name);
    const val = (values[key] ?? "").trim();

    if (baseErrors[key]) {
      // Rewrite raw egg variable name in error to clean humanized label
      errors[key] = baseErrors[key]!.replace(item.variable.name, label);
      continue;
    }

    if (item.controlKind === "numeric" && val) {
      const n = Number(val);
      const { min, max } = getEffectiveNumericBounds(item, planSlots);
      if (!Number.isFinite(n)) {
        errors[key] = `${label} must be a valid number.`;
      } else if (min !== undefined && n < min) {
        errors[key] = `Must be at least ${min}.`;
      } else if (max !== undefined && n > max) {
        errors[key] = `Cannot exceed ${max} on this plan.`;
      }
    }
  }

  return errors;
}

export function ServerDeployWizard({
  open,
  onClose,
  coins,
  service,
  profile,
  initialPlan,
  selectedEgg,
  onNeedCoins,
  onDeployed,
}: {
  open: boolean;
  onClose: () => void;
  coins: number;
  service: ServiceId;
  profile: EggResourceProfile;
  initialPlan: SmartPlanTier;
  selectedEgg?: EggCatalogItem | null;
  onNeedCoins: () => void;
  onDeployed?: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const stepHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const titleId = useId();
  const baseId = useId();
  const refresh = useRefreshAll();

  const [step, setStep] = useState<WizardStep>(1);
  const [activePlan, setActivePlan] = useState<SmartPlanTier>(initialPlan);
  const [serverName, setServerName] = useState("");
  const [nameError, setNameError] = useState("");
  const [dockerImage, setDockerImage] = useState("");
  const [envValues, setEnvValues] = useState<Record<string, string>>({});
  const [touchedFields, setTouchedFields] = useState<Record<string, boolean>>({});
  const [attemptedStep2Submit, setAttemptedStep2Submit] = useState(false);
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
  const [expandedDescriptions, setExpandedDescriptions] = useState<Record<string, boolean>>({});
  const [showOptionalSettings, setShowOptionalSettings] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [deployError, setDeployError] = useState<string | null>(null);

  const eggQueryParams = useMemo(() => {
    if (selectedEgg?.installed && selectedEgg.nestId && selectedEgg.eggId) {
      return { nestId: selectedEgg.nestId, eggId: selectedEgg.eggId };
    }
    return { service };
  }, [selectedEgg, service]);

  const {
    data: eggDetails,
    isLoading: eggLoading,
    error: eggLoadError,
  } = useQuery({
    queryKey: ["wizard-egg-details", eggQueryParams],
    queryFn: () => getEggConfigDetails({ data: eggQueryParams }),
    enabled: open,
    staleTime: 60_000,
  });

  // Reset wizard state cleanly whenever opened with a new plan/egg
  useEffect(() => {
    if (!open) return;
    setStep(1);
    setActivePlan(initialPlan);
    setServerName("");
    setNameError("");
    setTouchedFields({});
    setAttemptedStep2Submit(false);
    setRevealedKeys({});
    setExpandedDescriptions({});
    setShowOptionalSettings(true);
    setShowAdvanced(false);
    setDeployError(null);
  }, [open, initialPlan, selectedEgg?.id]);

  // Native <dialog> open/close control
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    } else if (!open && dialog.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
  }, [open]);

  // Support Esc key & native close cleanly
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !open) return;
    const onNativeClose = () => {
      dialog.returnValue = "";
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        dialog.close();
        onClose();
      }
    };
    dialog.addEventListener("close", onNativeClose);
    dialog.addEventListener("keydown", onKeyDown);
    return () => {
      dialog.removeEventListener("close", onNativeClose);
      dialog.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  // Analyze live egg variables whenever egg details load
  const analyzedVars = useMemo(() => {
    if (!eggDetails) return [];
    const trimmedName = serverName.trim();
    return analyzeEggVariables(eggDetails.variables, {
      ...(trimmedName ? { serverName: trimmedName } : {}),
      ...(activePlan.slots !== undefined ? { planSlots: activePlan.slots } : {}),
      eggName: selectedEgg?.name ?? eggDetails.name,
    });
  }, [eggDetails, activePlan.slots, selectedEgg?.name, serverName]);

  // Seed initial docker image & plan-clamped variable values once egg details arrive
  const seededEggKeyRef = useRef<string>("");
  useEffect(() => {
    if (!open || !eggDetails) return;
    const seedKey = `${eggDetails.nestId}:${eggDetails.eggId}:${initialPlan.id}`;
    if (seededEggKeyRef.current === seedKey) return;
    seededEggKeyRef.current = seedKey;

    setDockerImage(eggDetails.dockerImage || Object.values(eggDetails.dockerImages)[0] || "");
    const initialMap: Record<string, string> = {};
    const trimmedName = serverName.trim();
    const initialAnalyzed = analyzeEggVariables(eggDetails.variables, {
      ...(trimmedName ? { serverName: trimmedName } : {}),
      ...(activePlan.slots !== undefined ? { planSlots: activePlan.slots } : {}),
      eggName: selectedEgg?.name ?? eggDetails.name,
    });
    for (const item of initialAnalyzed) {
      initialMap[item.variable.envVariable] = clampInitialVariableValue(item, activePlan.slots);
    }
    setEnvValues(initialMap);
  }, [open, eggDetails, initialPlan.id, activePlan.slots, selectedEgg?.name, serverName]);

  // Reset seed key when wizard closes so reopening refreshes defaults cleanly
  useEffect(() => {
    if (!open) seededEggKeyRef.current = "";
  }, [open]);

  // Sync user's custom Server Name into HOSTNAME / SERVER_NAME / SV_HOSTNAME if untouched
  useEffect(() => {
    const cleanName = serverName.trim();
    if (!cleanName || analyzedVars.length === 0) return;
    setEnvValues((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const item of analyzedVars) {
        const key = item.variable.envVariable;
        if (
          /(^HOSTNAME$|^SERVER_NAME$|^SV_HOSTNAME$|^SERVER_TITLE$)/i.test(key) &&
          !touchedFields[key]
        ) {
          if (next[key] !== cleanName) {
            next[key] = cleanName;
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
  }, [serverName, analyzedVars, touchedFields]);

  // Sync & clamp plan slot limits into MAX_PLAYERS / MAX_CLIENTS when user changes plan tier
  useEffect(() => {
    const planSlots = activePlan.slots;
    if (!planSlots || analyzedVars.length === 0) return;
    setEnvValues((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const item of analyzedVars) {
        const key = item.variable.envVariable;
        if (isSlotEnvKey(key) && !touchedFields[key]) {
          const { min, max } = getEffectiveNumericBounds(item, planSlots);
          let target = planSlots;
          if (max !== undefined && target > max) target = max;
          if (min !== undefined && target < min) target = min;
          const val = String(target);
          if (next[key] !== val) {
            next[key] = val;
            changed = true;
          }
        }
      }
      return changed ? next : prev;
    });
  }, [activePlan.slots, analyzedVars, touchedFields]);

  const requiredVars = useMemo(() => analyzedVars.filter((v) => v.priority === "required"), [analyzedVars]);
  const recommendedVars = useMemo(() => analyzedVars.filter((v) => v.priority === "recommended"), [analyzedVars]);
  const advancedVars = useMemo(() => analyzedVars.filter((v) => v.priority === "advanced"), [analyzedVars]);

  const liveValidationErrors = useMemo(
    () => validateWizardVariables(analyzedVars, envValues, activePlan.slots),
    [analyzedVars, envValues, activePlan.slots],
  );

  const requiredReadyCount = useMemo(
    () => requiredVars.filter((v) => !liveValidationErrors[v.variable.envVariable]).length,
    [requiredVars, liveValidationErrors],
  );
  const missingRequiredCount = requiredVars.length - requiredReadyCount;
  const step2InvalidCount = Object.keys(liveValidationErrors).length;
  const isStep2Blocked = eggLoading || step2InvalidCount > 0;

  const step2BlockedReason = useMemo(() => {
    if (eggLoading) return "Loading configuration options…";
    if (missingRequiredCount > 0) {
      return `Complete ${missingRequiredCount} required ${missingRequiredCount === 1 ? "field" : "fields"} to continue`;
    }
    if (step2InvalidCount > 0) {
      return `Fix ${step2InvalidCount} invalid ${step2InvalidCount === 1 ? "field" : "fields"} to continue`;
    }
    return undefined;
  }, [eggLoading, missingRequiredCount, step2InvalidCount]);

  const deploy = useMutation({
    onMutate: () => {
      setDeployError(null);
    },
    mutationFn: () => {
      const cleanName = serverName.trim();
      const targetNestId = selectedEgg?.installed && selectedEgg.nestId ? selectedEgg.nestId : eggDetails?.nestId;
      const targetEggId = selectedEgg?.installed && selectedEgg.eggId ? selectedEgg.eggId : eggDetails?.eggId;

      return deployPlan({
        data: {
          planId: activePlan.id,
          serverName: cleanName,
          ...(targetNestId && targetEggId
            ? {
                eggOverride: {
                  nestId: targetNestId,
                  eggId: targetEggId,
                  ...(dockerImage ? { dockerImage } : {}),
                  ...(Object.keys(envValues).length > 0 ? { environment: envValues } : {}),
                },
              }
            : {}),
        },
      });
    },
    onSuccess: async (r) => {
      setDeployError(null);
      await refresh();
      toast.success(`${r.serverName} provisioned & starting!`, {
        description: `All custom settings synced to your server · Balance: ${r.coins} SparrowCoins.`,
      });
      onDeployed?.();
      dialogRef.current?.close();
      onClose();
      document.getElementById("servers")?.scrollIntoView({ behavior: "smooth" });
    },
    onError: (e) => {
      const message = sanitizePublicUiError(
        e,
        "Could not launch your server right now. Please try again or contact support.",
      );
      setDeployError(message);
      toast.error(message);
    },
  });

  const goToStep = (next: WizardStep) => {
    setDeployError(null);
    setStep(next);
    requestAnimationFrame(() => stepHeadingRef.current?.focus());
  };

  const handleStep1Next = () => {
    const trimmed = serverName.trim();
    if (trimmed.length < 2) {
      setNameError("Enter a custom server name (at least 2 characters) — don't leave it blank.");
      document.getElementById(`${baseId}-server-name`)?.focus();
      return;
    }
    if (!/^[\w .\-']*$/.test(trimmed)) {
      setNameError("Use letters, numbers, spaces, hyphens, periods, or apostrophes only.");
      document.getElementById(`${baseId}-server-name`)?.focus();
      return;
    }
    setNameError("");
    goToStep(2);
  };

  const handleStep2Next = () => {
    if (eggLoading) return;
    setAttemptedStep2Submit(true);
    const errors = validateWizardVariables(analyzedVars, envValues, activePlan.slots);
    const firstKey = Object.keys(errors)[0];
    if (firstKey) {
      if (recommendedVars.some((v) => v.variable.envVariable === firstKey)) {
        setShowOptionalSettings(true);
      }
      if (advancedVars.some((v) => v.variable.envVariable === firstKey)) {
        setShowAdvanced(true);
      }
      toast.error("Complete required server configuration first", {
        description: errors[firstKey],
      });
      requestAnimationFrame(() => {
        const el = document.getElementById(`${baseId}-var-${firstKey}`);
        el?.scrollIntoView?.({ behavior: "smooth", block: "center" });
        el?.focus();
      });
      return;
    }
    goToStep(3);
  };

  const updateVarValue = (key: string, value: string) => {
    setTouchedFields((prev) => ({ ...prev, [key]: true }));
    setEnvValues((prev) => ({ ...prev, [key]: value }));
  };

  const handleStepNumeric = (item: AnalyzedEggVariable, delta: number) => {
    const key = item.variable.envVariable;
    const { min, max } = getEffectiveNumericBounds(item, activePlan.slots);
    const current = Number(envValues[key] ?? "");
    const base = Number.isFinite(current) ? current : (min ?? 0);
    let next = base + delta;
    if (min !== undefined && next < min) next = min;
    if (max !== undefined && next > max) next = max;
    updateVarValue(key, String(next));
  };

  const handleGeneratePassword = (key: string, label: string) => {
    const pw = generateStrongConfigPassword(16);
    updateVarValue(key, pw);
    setRevealedKeys((prev) => ({ ...prev, [key]: true }));
    toast.success(`Generated strong ${label}`, {
      description: "Saved into your server config — you can view or edit it anytime in your dashboard.",
    });
  };

  const handleGenerateAllRequiredPasswords = () => {
    let generated = 0;
    for (const item of requiredVars) {
      const key = item.variable.envVariable;
      if (item.canGeneratePassword && !(envValues[key] ?? "").trim()) {
        const pw = generateStrongConfigPassword(16);
        updateVarValue(key, pw);
        setRevealedKeys((prev) => ({ ...prev, [key]: true }));
        generated += 1;
      }
    }
    if (generated > 0) {
      toast.success(`Generated ${generated} secure password${generated > 1 ? "s" : ""}`);
    }
  };

  const handleStep2KeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "BUTTON" || tag === "A" || tag === "TEXTAREA" || tag === "SELECT") return;
    e.preventDefault();
    if (!isStep2Blocked) {
      handleStep2Next();
    } else {
      handleStep2Next();
    }
  };

  const renderVariableField = (item: AnalyzedEggVariable) => {
    const v = item.variable;
    const key = v.envVariable;
    const label = humanizeVariableLabel(key, v.name);
    const inputId = `${baseId}-var-${key}`;
    const helpId = `${inputId}-help`;
    const errId = `${inputId}-err`;
    const val = envValues[key] ?? "";
    const liveErr = liveValidationErrors[key];
    const isTouchedOrSubmitted = Boolean(touchedFields[key] || attemptedStep2Submit);
    const showError = Boolean(liveErr && isTouchedOrSubmitted);
    const revealed = Boolean(revealedKeys[key]);
    const isSecret = item.controlKind === "password" || item.controlKind === "secret-key";
    const { min, max } = item.controlKind === "numeric" ? getEffectiveNumericBounds(item, activePlan.slots) : {};
    const { text: cleanDesc, actionLink } = formatVariableDescription(item.smartHint, item);
    const isLongDesc = cleanDesc.length > 110;
    const descExpanded = Boolean(expandedDescriptions[key]);

    const numericVal = item.controlKind === "numeric" ? Number(val) : NaN;
    const atMin = min !== undefined && Number.isFinite(numericVal) && numericVal <= min;
    const atMax = max !== undefined && Number.isFinite(numericVal) && numericVal >= max;

    return (
      <div
        key={key}
        className={cn(
          "min-w-0 rounded-2xl border p-4 space-y-2.5 transition-colors",
          showError
            ? "border-rose-500/55 bg-rose-500/[0.06]"
            : item.isRequired && val.trim() && !liveErr
              ? "border-emerald-500/35 bg-[#0A0A0A]"
              : "border-white/[0.08] bg-[#0A0A0A]",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <label htmlFor={inputId} className="text-xs font-semibold text-white break-words">
              {label}
            </label>
            {item.isRequired && (
              <span className="font-mono text-[10px] font-medium text-amber-300/90 shrink-0">
                Required
              </span>
            )}
            {item.wasPlaceholderDefault && !val.trim() && (
              <span className="font-mono text-[10px] font-medium text-zinc-400 shrink-0">
                Default Cleared
              </span>
            )}
          </div>
          {actionLink && (
            <a
              href={actionLink.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-300 hover:text-sky-200 hover:underline shrink-0"
            >
              <span>{actionLink.label} →</span>
              <ExternalLink className="size-3" aria-hidden="true" />
            </a>
          )}
        </div>

        {/* Smart Control Renderer */}
        {item.controlKind === "boolean" && item.booleanFormat ? (
          (() => {
            const checked = val.toLowerCase() === item.booleanFormat.trueVal.toLowerCase();
            return (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#000000] px-3 py-2.5">
                <span className="text-xs text-zinc-200 select-none">
                  {checked ? "Enabled" : "Disabled"}
                </span>
                <button
                  id={inputId}
                  type="button"
                  role="switch"
                  aria-checked={checked}
                  aria-label={label}
                  aria-describedby={cleanDesc ? helpId : undefined}
                  onClick={() =>
                    updateVarValue(
                      key,
                      checked ? item.booleanFormat!.falseVal : item.booleanFormat!.trueVal,
                    )
                  }
                  className={cn(
                    "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400",
                    checked
                      ? "border-emerald-400/60 bg-emerald-500"
                      : "border-white/15 bg-zinc-800",
                  )}
                >
                  <span
                    className={cn(
                      "pointer-events-none block size-3.5 rounded-full bg-white transition-transform",
                      checked ? "translate-x-4" : "translate-x-0.5",
                    )}
                  />
                </button>
              </div>
            );
          })()
        ) : item.controlKind === "radio" && item.options ? (
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby={inputId}>
            {item.options.map((opt) => {
              const optId = `${inputId}-${opt}`;
              const checked = val === opt;
              return (
                <label
                  key={opt}
                  htmlFor={optId}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-mono cursor-pointer transition-colors",
                    checked
                      ? "border-emerald-400 bg-emerald-500/15 text-emerald-200"
                      : "border-white/[0.08] bg-[#000000] text-zinc-400 hover:text-white",
                  )}
                >
                  <input
                    id={optId}
                    type="radio"
                    name={key}
                    value={opt}
                    checked={checked}
                    onChange={() => updateVarValue(key, opt)}
                    className="accent-emerald-500"
                  />
                  <span>{opt}</span>
                </label>
              );
            })}
          </div>
        ) : item.controlKind === "select" && item.options ? (
          <select
            id={inputId}
            name={key}
            value={val}
            aria-required={item.isRequired || undefined}
            aria-invalid={showError ? "true" : undefined}
            aria-describedby={`${cleanDesc ? helpId : ""}${showError ? ` ${errId}` : ""}`.trim() || undefined}
            onChange={(e) => updateVarValue(key, e.target.value)}
            onBlur={() => setTouchedFields((prev) => ({ ...prev, [key]: true }))}
            className="h-10 w-full min-w-0 rounded-xl border border-white/[0.08] bg-[#000000] px-3 font-mono text-xs text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
          >
            {!item.options.includes(val) && <option value="">Select {label}…</option>}
            {item.options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        ) : item.controlKind === "numeric" ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={`Decrease ${label}`}
                disabled={atMin}
                onClick={() => handleStepNumeric(item, -1)}
                className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/[0.08] bg-[#000000] text-zinc-300 hover:border-white/25 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <Minus className="size-3.5" aria-hidden="true" />
              </button>
              <input
                id={inputId}
                name={key}
                type="text"
                inputMode="numeric"
                value={val}
                aria-required={item.isRequired || undefined}
                aria-invalid={showError ? "true" : undefined}
                aria-describedby={`${cleanDesc ? helpId : ""}${showError ? ` ${errId}` : ""}`.trim() || undefined}
                placeholder={`Enter ${label.toLowerCase()}…`}
                onChange={(e) => updateVarValue(key, e.target.value)}
                onBlur={() => setTouchedFields((prev) => ({ ...prev, [key]: true }))}
                className={cn(
                  "h-10 w-full min-w-0 rounded-xl border bg-[#000000] px-3 text-center font-mono text-xs text-white placeholder:text-zinc-500 tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30",
                  showError ? "border-rose-500/70" : "border-white/[0.08]",
                )}
              />
              <button
                type="button"
                aria-label={`Increase ${label}`}
                disabled={atMax}
                onClick={() => handleStepNumeric(item, 1)}
                className="grid size-10 shrink-0 place-items-center rounded-xl border border-white/[0.08] bg-[#000000] text-zinc-300 hover:border-white/25 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                <Plus className="size-3.5" aria-hidden="true" />
              </button>
            </div>
            {(min !== undefined || max !== undefined) && (
              <p className="font-mono text-[10px] text-zinc-400 tabular-nums">
                {min !== undefined && max !== undefined
                  ? `Range: ${min}–${max}${isSlotEnvKey(key) && activePlan.slots ? " (plan limit)" : ""}`
                  : max !== undefined
                    ? `Maximum: ${max}${isSlotEnvKey(key) && activePlan.slots ? " (plan limit)" : ""}`
                    : `Minimum: ${min}`}
              </p>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 min-w-0">
            <div className="relative flex-1 min-w-0">
              <input
                id={inputId}
                name={key}
                type={isSecret && !revealed ? "password" : "text"}
                value={val}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-required={item.isRequired || undefined}
                aria-invalid={showError ? "true" : undefined}
                aria-describedby={`${cleanDesc ? helpId : ""}${showError ? ` ${errId}` : ""}`.trim() || undefined}
                placeholder={
                  item.wasPlaceholderDefault
                    ? `Enter your own ${label.toLowerCase()}…`
                    : item.controlKind === "password"
                      ? `Set secure ${label.toLowerCase()}…`
                      : `Enter ${label.toLowerCase()}…`
                }
                onChange={(e) => updateVarValue(key, e.target.value)}
                onBlur={() => setTouchedFields((prev) => ({ ...prev, [key]: true }))}
                className={cn(
                  "h-10 w-full min-w-0 rounded-xl border bg-[#000000] px-3 font-mono text-xs text-white placeholder:text-zinc-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30",
                  isSecret ? "pr-9" : "pr-3",
                  showError ? "border-rose-500/70" : "border-white/[0.08]",
                )}
              />
              {isSecret && (
                <button
                  type="button"
                  aria-pressed={revealed}
                  aria-label={revealed ? `Hide ${label}` : `Show ${label}`}
                  onClick={() => setRevealedKeys((prev) => ({ ...prev, [key]: !prev[key] }))}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
                >
                  {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </button>
              )}
            </div>

            {item.canGeneratePassword && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-10 shrink-0 rounded-xl px-3 text-xs border border-emerald-500/35 text-emerald-200 hover:bg-emerald-500/15"
                onClick={() => handleGeneratePassword(key, label)}
              >
                <Dices className="size-3.5" aria-hidden="true" />
                <span>Generate</span>
              </Button>
            )}
          </div>
        )}

        {cleanDesc && (
          <div className="min-w-0 space-y-1">
            <p
              id={helpId}
              className={cn(
                "text-[11px] leading-relaxed text-zinc-400 break-words [overflow-wrap:anywhere]",
                isLongDesc && !descExpanded && "line-clamp-2",
              )}
            >
              {cleanDesc}
            </p>
            {isLongDesc && (
              <button
                type="button"
                aria-expanded={descExpanded}
                onClick={() =>
                  setExpandedDescriptions((prev) => ({ ...prev, [key]: !prev[key] }))
                }
                className="text-[11px] font-medium text-zinc-300 hover:text-white underline-offset-2 hover:underline cursor-pointer"
              >
                {descExpanded ? "Less" : "More"}
              </button>
            )}
          </div>
        )}

        {showError && (
          <p id={errId} role="alert" className="flex items-center gap-1.5 text-[11px] font-medium text-rose-300 break-words">
            <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{liveErr}</span>
          </p>
        )}
      </div>
    );
  };

  const eggTitle = selectedEgg?.name ?? eggDetails?.name ?? SERVICES[service].name;
  const cost = planCostCoins(activePlan);
  const short = Math.max(0, cost - coins);
  const hasBlankAutoGenPasswords = requiredVars.some(
    (item) => item.canGeneratePassword && !(envValues[item.variable.envVariable] ?? "").trim(),
  );

  const stepsMeta: Array<{ num: WizardStep; title: string; subtitle: string }> = [
    { num: 1, title: "Identity & Plan", subtitle: "Name, Tier & Runtime" },
    {
      num: 2,
      title: "Required Setup",
      subtitle: requiredVars.length > 0 ? `${requiredReadyCount}/${requiredVars.length} Required` : "Server Settings",
    },
    { num: 3, title: "Review & Launch", subtitle: `${cost.toLocaleString("en-IN")} Coins` },
  ];

  const closedByProps = { closedby: "any" } as Record<string, string>;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="spx-native-dialog theme-dashboard"
      {...closedByProps}
    >
      {/* Top Wizard Header + Stepper */}
      <header className="shrink-0 border-b border-white/[0.08] bg-[#050505] px-5 sm:px-6 py-4 space-y-4">
        <div className="flex items-start justify-between gap-4 min-w-0">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 min-w-0">
              <img
                src="/sparrowx-logo.png"
                alt=""
                aria-hidden="true"
                className="size-4 shrink-0 object-contain"
              />
              <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-zinc-400 truncate">
                Server Creator · {eggTitle} · {activePlan.name} · {formatRam(activePlan.ramMb)} · {activePlan.vcpu} vCPU
              </p>
            </div>
            <h2 id={titleId} className="font-display text-lg font-bold text-white truncate">
              Configure &amp; Create Your {eggTitle} Server
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              dialogRef.current?.close();
              onClose();
            }}
            aria-label="Close server creation wizard"
            className="grid size-8 place-items-center rounded-lg border border-white/[0.08] bg-[#0A0A0A] text-zinc-400 hover:border-white/25 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        {/* Accessible 3-Step Progress Tracker */}
        <nav aria-label="Server creation steps">
          <ol className="grid grid-cols-3 gap-2">
            {stepsMeta.map((s) => {
              const active = step === s.num;
              const completed = step > s.num;
              return (
                <li key={s.num} aria-current={active ? "step" : undefined} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (s.num < step) goToStep(s.num);
                      else if (s.num === 2 && step === 1) handleStep1Next();
                      else if (s.num === 3 && step === 2) handleStep2Next();
                    }}
                    className={cn(
                      "w-full min-w-0 rounded-xl border px-2.5 sm:px-3 py-2 text-left transition-colors flex items-center gap-2 cursor-pointer",
                      active
                        ? "border-emerald-500/60 bg-[#0A0A0A] text-white"
                        : completed
                          ? "border-emerald-500/35 bg-[#0A0A0A] text-emerald-200 hover:border-emerald-400/60"
                          : "border-white/[0.08] bg-[#000000] text-zinc-400 hover:text-zinc-200",
                    )}
                  >
                    <span
                      className={cn(
                        "grid size-6 shrink-0 place-items-center rounded-full font-mono text-[11px] font-bold",
                        completed
                          ? "bg-emerald-500 text-black"
                          : active
                            ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400"
                            : "bg-[#0A0A0A] border border-white/[0.08] text-zinc-400",
                      )}
                    >
                      {completed ? <Check className="size-3.5" aria-hidden="true" /> : s.num}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate">{s.title}</p>
                      <p className="font-mono text-[10px] text-zinc-400 truncate tabular-nums hidden sm:block">{s.subtitle}</p>
                    </div>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      </header>

      {/* Scrollable Step Body — strictly zero horizontal overflow */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden bg-[#000000] px-5 sm:px-6 py-5 space-y-5">
        {/* STEP 1: Identity, Smart Plan Tier & Runtime */}
        {step === 1 && (
          <div className="space-y-5 min-w-0">
            <h3 ref={stepHeadingRef} tabIndex={-1} className="text-sm font-bold text-white focus:outline-none">
              Step 1 · Name Your Server &amp; Pick Hardware Runtime
            </h3>

            {/* Server Name Input */}
            <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A0A] p-4 space-y-2 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor={`${baseId}-server-name`} className="text-xs font-semibold text-white">
                  Custom Server Name <span className="text-amber-300/90 font-mono text-[10px] ml-1">Required</span>
                </label>
                <span className="font-mono text-[10px] text-zinc-400">Auto-syncs to Hostname</span>
              </div>
              <input
                id={`${baseId}-server-name`}
                name="serverName"
                type="text"
                autoFocus
                maxLength={60}
                value={serverName}
                aria-required="true"
                aria-invalid={nameError ? "true" : undefined}
                placeholder={`e.g. My ${eggTitle} Community Server`}
                onChange={(e) => {
                  setServerName(e.target.value);
                  if (nameError) setNameError("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    handleStep1Next();
                  }
                }}
                className={cn(
                  "h-11 w-full min-w-0 rounded-xl border bg-[#000000] px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30",
                  nameError ? "border-rose-500/70" : "border-white/[0.08]",
                )}
              />
              {nameError ? (
                <p role="alert" className="flex items-center gap-1.5 text-xs text-rose-300">
                  <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{nameError}</span>
                </p>
              ) : (
                <p className="text-[11px] text-zinc-400">
                  Give your server a real identity — we&apos;ll automatically populate your game hostname with it too.
                </p>
              )}
            </div>

            {/* 5 Smart Egg-Themed Plan Tiers */}
            <fieldset className="space-y-2.5 min-w-0">
              <legend className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Selected {profile.themeLabel ?? eggTitle} Plan ({profile.ramRangeLabel})
              </legend>
              <div className="grid gap-2 grid-cols-2 sm:grid-cols-5">
                {profile.plans.map((tier) => {
                  const picked = tier.id === activePlan.id;
                  return (
                    <button
                      key={tier.id}
                      type="button"
                      onClick={() => setActivePlan(tier)}
                      className={cn(
                        "min-w-0 rounded-xl border p-3 text-left transition-colors cursor-pointer",
                        picked
                          ? "border-emerald-500/70 bg-[#0A0A0A] ring-1 ring-emerald-500/40"
                          : "border-white/[0.08] bg-[#050505] hover:border-white/25",
                      )}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-display text-xs font-bold text-white truncate">{tier.name}</span>
                        {picked && <CheckCircle2 className="size-3.5 text-emerald-400 shrink-0" aria-hidden="true" />}
                      </div>
                      <p className="mt-1 font-mono text-xs font-bold text-emerald-300 tabular-nums">{formatRam(tier.ramMb)}</p>
                      <p className="font-mono text-[10px] text-zinc-400 tabular-nums truncate">
                        {tier.vcpu} vCPU · {tier.diskGb}GB
                      </p>
                      <p className="mt-1.5 font-mono text-xs font-semibold text-white tabular-nums">
                        {planCostCoins(tier).toLocaleString("en-IN")} <span className="text-[10px] text-zinc-400">coins</span>
                      </p>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* Live Container Runtime Selector */}
            <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A0A] p-4 space-y-2 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor={`${baseId}-docker`} className="text-xs font-semibold text-white">
                  Container Runtime
                </label>
                {eggLoading ? (
                  <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-sky-300">
                    <Loader2 className="size-3 animate-spin" /> Syncing options…
                  </span>
                ) : eggDetails ? (
                  <span className="font-mono text-[10px] text-emerald-300 tabular-nums">
                    {eggDetails.variables.length} egg variables loaded live
                  </span>
                ) : null}
              </div>

              {eggDetails && Object.keys(eggDetails.dockerImages).length > 0 ? (
                <select
                  id={`${baseId}-docker`}
                  value={dockerImage}
                  onChange={(e) => setDockerImage(e.target.value)}
                  className="h-10 w-full min-w-0 rounded-xl border border-white/[0.08] bg-[#000000] px-3 font-mono text-xs text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
                >
                  {Object.entries(eggDetails.dockerImages).map(([label, img]) => (
                    <option key={img} value={img}>
                      {label}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="rounded-xl border border-white/[0.08] bg-[#000000] px-3 py-2.5 font-mono text-[11px] text-zinc-400 truncate">
                  Configured automatically on deployment.
                </p>
              )}
            </div>
          </div>
        )}

        {/* STEP 2: Required & Optional Configuration */}
        {step === 2 && (
          <div className="space-y-5 min-w-0" onKeyDown={handleStep2KeyDown}>
            <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
              <div className="min-w-0">
                <h3 ref={stepHeadingRef} tabIndex={-1} className="text-sm font-bold text-white focus:outline-none">
                  Step 2 · Required {eggTitle} Configuration
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Configure required keys and passwords before launching your server.
                </p>
              </div>

              {requiredVars.length > 0 && (
                <div
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold shrink-0",
                    missingRequiredCount === 0
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                      : "border-amber-500/40 bg-amber-500/10 text-amber-200",
                  )}
                >
                  {missingRequiredCount === 0 ? (
                    <>
                      <ShieldCheck className="size-3.5" aria-hidden="true" />
                      <span>All {requiredVars.length} Required Ready</span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="size-3.5" aria-hidden="true" />
                      <span>{missingRequiredCount} Required Missing</span>
                    </>
                  )}
                </div>
              )}
            </div>

            {eggLoading ? (
              <div className="flex flex-col items-center justify-center gap-3 py-12 text-zinc-400">
                <Loader2 className="size-6 animate-spin text-emerald-400" />
                <p className="font-mono text-xs">Loading live {eggTitle} configuration options…</p>
              </div>
            ) : eggLoadError ? (
              <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs space-y-1.5">
                <p className="font-semibold text-amber-200">Unable to load configuration options</p>
                <p className="text-zinc-300">
                  {sanitizePublicUiError(
                    eggLoadError,
                    "We ran into an error loading configuration options. Please try again or contact support.",
                  )}
                </p>
              </div>
            ) : analyzedVars.length === 0 ? (
              <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-5 text-xs text-emerald-200">
                <p className="font-semibold flex items-center gap-2">
                  <CheckCircle2 className="size-4" aria-hidden="true" /> No manual startup variables required for {eggTitle}
                </p>
                <p className="mt-1 text-zinc-300">
                  This runtime is ready to boot immediately with your selected hardware tier ({formatRam(activePlan.ramMb)} RAM).
                </p>
              </div>
            ) : (
              <>
                {/* 2A. REQUIRED VARIABLES */}
                {requiredVars.length > 0 && (
                  <section className="space-y-3 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                        <Lock className="size-3.5" aria-hidden="true" />
                        <span>Required Setup ({requiredVars.length})</span>
                      </h4>
                      {hasBlankAutoGenPasswords && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          className="h-7 rounded-lg px-2.5 text-[11px] border border-emerald-500/40 text-emerald-200"
                          onClick={handleGenerateAllRequiredPasswords}
                        >
                          <Dices className="size-3" aria-hidden="true" />
                          <span>Auto-Generate Secure Passwords</span>
                        </Button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      {requiredVars.map(renderVariableField)}
                    </div>
                  </section>
                )}

                {/* 2B. OPTIONAL / RECOMMENDED CUSTOMIZATION (Collapsible Advanced Settings) */}
                {recommendedVars.length > 0 && (
                  <section className="space-y-3 min-w-0">
                    <button
                      type="button"
                      aria-expanded={showOptionalSettings}
                      onClick={() => setShowOptionalSettings((v) => !v)}
                      className="flex w-full items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-4 py-2.5 text-xs font-semibold text-zinc-200 hover:border-white/25 cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Sliders className="size-3.5 text-zinc-400 shrink-0" aria-hidden="true" />
                        <span className="truncate">Advanced settings · Optional customization ({recommendedVars.length})</span>
                      </span>
                      {showOptionalSettings ? (
                        <ChevronUp className="size-4 shrink-0 text-zinc-400" />
                      ) : (
                        <ChevronDown className="size-4 shrink-0 text-zinc-400" />
                      )}
                    </button>
                    {showOptionalSettings && (
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {recommendedVars.map(renderVariableField)}
                      </div>
                    )}
                  </section>
                )}

                {/* 2C. ADDITIONAL RUNTIME OPTIONS */}
                {advancedVars.length > 0 && (
                  <section className="space-y-3 min-w-0">
                    <button
                      type="button"
                      aria-expanded={showAdvanced}
                      onClick={() => setShowAdvanced((v) => !v)}
                      className="flex w-full items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0A0A0A] px-4 py-2.5 text-xs font-semibold text-zinc-300 hover:border-white/25 cursor-pointer"
                    >
                      <span className="truncate">More runtime options ({advancedVars.length})</span>
                      {showAdvanced ? (
                        <ChevronUp className="size-4 shrink-0 text-zinc-400" />
                      ) : (
                        <ChevronDown className="size-4 shrink-0 text-zinc-400" />
                      )}
                    </button>
                    {showAdvanced && (
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        {advancedVars.map(renderVariableField)}
                      </div>
                    )}
                  </section>
                )}
              </>
            )}
          </div>
        )}

        {/* STEP 3: Pre-Flight Review, Summary & Deploy */}
        {step === 3 && (
          <div className="space-y-5 min-w-0">
            <h3 ref={stepHeadingRef} tabIndex={-1} className="text-sm font-bold text-white focus:outline-none">
              Step 3 · Review Configuration &amp; Launch Server
            </h3>

            {/* Server & Hardware Summary Card */}
            <div className="grid gap-3 sm:grid-cols-2 min-w-0">
              <div className="min-w-0 rounded-2xl border border-emerald-500/35 bg-[#0A0A0A] p-4 space-y-2">
                <p className="font-mono text-[10px] uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                  <Server className="size-3" aria-hidden="true" /> Server Blueprint
                </p>
                <p className="font-display text-base font-bold text-white break-words">{serverName}</p>
                <p className="text-xs text-zinc-300 flex items-center gap-1.5 min-w-0">
                  <Layers className="size-3.5 text-emerald-300 shrink-0" aria-hidden="true" />
                  <span className="truncate">{eggTitle}</span>
                </p>
                <p className="text-[11px] text-zinc-400 flex items-center gap-1.5">
                  <Globe className="size-3 text-zinc-400 shrink-0" aria-hidden="true" />
                  <span>Region: Singapore (sg-sin)</span>
                </p>
              </div>

              <div className="min-w-0 rounded-2xl border border-white/[0.08] bg-[#0A0A0A] p-4 space-y-2">
                <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                  {activePlan.name} · {profile.themeLabel ?? profile.label}
                </p>
                <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-xs tabular-nums">
                  <div className="rounded-lg border border-white/[0.06] bg-[#000000] p-2">
                    <p className="text-[10px] text-zinc-400">RAM</p>
                    <p className="font-bold text-white">{formatRam(activePlan.ramMb)}</p>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-[#000000] p-2">
                    <p className="text-[10px] text-zinc-400 flex items-center gap-1"><Cpu className="size-2.5" /> CPU</p>
                    <p className="font-bold text-white">{activePlan.vcpu} vCPU</p>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-[#000000] p-2">
                    <p className="text-[10px] text-zinc-400 flex items-center gap-1"><HardDrive className="size-2.5" /> NVMe</p>
                    <p className="font-bold text-white">{activePlan.diskGb} GB</p>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-[#000000] p-2">
                    <p className="text-[10px] text-zinc-400">{activePlan.slots ? "Slots" : "Backups"}</p>
                    <p className="font-bold text-white">{activePlan.slots ? `${activePlan.slots}` : "Auto"}</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Configured Settings Audit */}
            {analyzedVars.length > 0 && (
              <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A0A] p-4 space-y-3 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-white">
                    Configured Settings ({analyzedVars.length})
                  </p>
                  <button
                    type="button"
                    onClick={() => goToStep(2)}
                    className="text-[11px] font-medium text-sky-300 hover:underline cursor-pointer"
                  >
                    ← Edit Settings
                  </button>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 max-h-48 overflow-y-auto pr-1">
                  {analyzedVars.map((item) => {
                    const key = item.variable.envVariable;
                    const label = humanizeVariableLabel(key, item.variable.name);
                    const val = envValues[key] ?? "";
                    const isSecret = item.controlKind === "password" || item.controlKind === "secret-key";
                    const displayVal = !val
                      ? "—"
                      : isSecret
                        ? "••••••••••"
                        : item.controlKind === "boolean" && item.booleanFormat
                          ? val.toLowerCase() === item.booleanFormat.trueVal.toLowerCase()
                            ? "Enabled"
                            : "Disabled"
                          : val;
                    return (
                      <div
                        key={key}
                        className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#000000] px-3 py-1.5 text-[11px] min-w-0"
                      >
                        <span className="text-zinc-400 truncate">{label}</span>
                        <span className="font-mono text-emerald-300 truncate max-w-[55%]">
                          {displayVal}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Billing & Coin Balance Summary */}
            <div className="rounded-2xl border border-white/[0.08] bg-[#050505] p-4 text-sm space-y-1.5 tabular-nums">
              <div className="flex justify-between gap-2">
                <span className="text-zinc-400">Plan Cost (30 days)</span>
                <span className="font-mono font-semibold text-white flex items-center gap-1.5 shrink-0">
                  <SparrowxCoinIcon className="size-4" /> {cost.toLocaleString("en-IN")} SparrowCoins
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-400">Your Wallet Balance</span>
                <span className="font-mono text-zinc-200">{coins.toLocaleString("en-IN")} coins</span>
              </div>
              <div className="flex justify-between gap-2 border-t border-white/[0.08] pt-2 font-semibold text-white">
                <span>Balance After Creation</span>
                <span className={cn("font-mono", short > 0 ? "text-rose-400" : "text-emerald-400")}>
                  {(coins - cost).toLocaleString("en-IN")} coins
                </span>
              </div>
            </div>

            <PurchasePolicyNotice compact />

            {deployError && (
              <div
                role="alert"
                className="rounded-2xl border border-rose-500/45 bg-rose-500/12 px-4 py-3 text-xs text-rose-100 flex items-start gap-2.5"
              >
                <AlertCircle className="size-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1 min-w-0">
                  <p className="font-semibold text-rose-200">Unable to launch server</p>
                  <p className="leading-relaxed text-rose-100/90 break-words">{deployError}</p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Sticky Wizard Footer Controls + Live Cost Summary */}
      <footer className="shrink-0 border-t border-white/[0.08] bg-[#050505] px-5 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {step > 1 ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="rounded-xl"
              onClick={() => goToStep((step - 1) as WizardStep)}
            >
              <ArrowLeft className="size-3.5" />
              <span>Back</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="rounded-xl text-zinc-400 hover:text-white"
              onClick={() => {
                dialogRef.current?.close();
                onClose();
              }}
            >
              Cancel
            </Button>
          )}
          {step === 3 && (
            <div className="hidden md:inline-flex items-center gap-2">
              <a
                href={DISCORD_SUPPORT_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#5865F2]/40 bg-[#5865F2]/15 px-3 py-2 text-xs font-medium text-indigo-200 hover:bg-[#5865F2]/28"
              >
                <DiscordLogo className="size-3.5 text-[#8B95FF]" />
                <span>Discord</span>
              </a>
              <a
                href={buildWhatsAppSupportUrl(
                  `Hi SparrowX, I want help launching ${eggTitle} - ${activePlan.name} (${cost} Coins / 30d, Server: ${serverName || eggTitle}).`,
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
              >
                <MessageCircle className="size-3.5" />
                <span>WhatsApp ({WHATSAPP_SUPPORT_DISPLAY})</span>
              </a>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3">
          {/* Live Cost Summary */}
          <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0A0A0A] px-2.5 py-1.5 font-mono text-xs tabular-nums">
            <SparrowxCoinIcon className="size-3.5 shrink-0" />
            <span className="font-semibold text-white">{cost.toLocaleString("en-IN")}</span>
            <span className="text-[10px] text-zinc-400">coins/30d</span>
          </div>

          {step === 1 && (
            <Button type="button" variant="ivory" size="sm" className="rounded-xl px-4" onClick={handleStep1Next}>
              <span>Next: Required Setup</span>
              <ArrowRight className="size-3.5" />
            </Button>
          )}

          {step === 2 && (
            <div className="flex items-center gap-2.5">
              {step2BlockedReason && (
                <span className="hidden sm:inline text-[11px] font-medium text-amber-300/90">
                  {step2BlockedReason}
                </span>
              )}
              <Button
                type="button"
                variant={isStep2Blocked ? "secondary" : "ivory"}
                size="sm"
                aria-disabled={isStep2Blocked ? "true" : undefined}
                title={step2BlockedReason}
                className={cn(
                  "rounded-xl px-4 transition-opacity",
                  isStep2Blocked && "opacity-55 cursor-not-allowed border border-white/[0.08] bg-[#0A0A0A] text-zinc-400 hover:bg-[#0A0A0A]",
                )}
                onClick={handleStep2Next}
              >
                <span>Next: Review &amp; Launch</span>
                <ArrowRight className="size-3.5" />
              </Button>
            </div>
          )}

          {step === 3 && (
            short > 0 ? (
              <Button
                type="button"
                variant="ivory"
                size="sm"
                className="rounded-xl px-4 font-semibold"
                onClick={() => {
                  dialogRef.current?.close();
                  onClose();
                  onNeedCoins();
                }}
              >
                <SparrowxCoinIcon className="size-4" />
                <span>Add {short.toLocaleString("en-IN")} SparrowCoins</span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="ivory"
                size="sm"
                className="rounded-xl px-5 font-semibold"
                disabled={deploy.isPending}
                onClick={() => deploy.mutate()}
              >
                {deploy.isPending ? <Loader2 className="size-4 animate-spin" /> : <Rocket className="size-4" />}
                <span>
                  {deploy.isPending ? "Provisioning Server…" : `Create & Launch Server (${cost.toLocaleString("en-IN")} Coins)`}
                </span>
              </Button>
            )
          )}
        </div>
      </footer>
    </dialog>
  );
}
