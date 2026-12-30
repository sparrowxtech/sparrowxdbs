/**
 * SparrowX Drop (`file.sparrowx.net`) — Single Source of Truth for Storage & Upload Plans.
 *
 * Free Starter allows 100 MB per upload with a 10 GB saved vault.
 * Six paid Vault tiers scale the single-file upload limit linearly in +10 GB steps:
 *   Vault 10 -> 10 GB | Vault 20 -> 20 GB | Vault 30 -> 30 GB
 *   Vault 40 -> 40 GB | Vault 50 -> 50 GB | Vault 60 Max -> 60 GB (max allowed)
 */

export const DROP_UPLOAD_STEP_GB = 10;
export const DROP_MAX_UPLOAD_LIMIT_GB = 60;

const MIB = 1024 * 1024;
const GIB = 1024 * 1024 * 1024;

export type DropPlanId =
  | "starter"
  | "drop-vault-10"
  | "drop-vault-20"
  | "drop-vault-30"
  | "drop-vault-40"
  | "drop-vault-50"
  | "drop-vault-60";

export interface DropPlan {
  id: DropPlanId;
  tierIndex: number;
  name: string;
  fullName: string;
  badge?: string;
  popular?: boolean;
  priceMonthlyInr: number;
  priceMonthlyUsd: number;
  maxUploadGb: number;
  maxUploadBytes: number;
  maxUploadLabel: string;
  storageQuotaGb: number;
  storageQuotaBytes: number;
  storageQuotaLabel: string;
  shortQuotaLabel: string;
  targetDeliveryIncluded: boolean;
  unlimitedDownloads: boolean;
  summary: string;
  features: string[];
}

export const DROP_STARTER_PLAN: DropPlan = {
  id: "starter",
  tierIndex: 0,
  name: "Starter",
  fullName: "SparrowX Drop Free Starter (10 GB Vault)",
  badge: "Included",
  priceMonthlyInr: 0,
  priceMonthlyUsd: 0,
  maxUploadGb: 0.1,
  maxUploadBytes: 100 * MIB,
  maxUploadLabel: "100 MB",
  storageQuotaGb: 10,
  storageQuotaBytes: 10 * GIB,
  storageQuotaLabel: "10.00 GB",
  shortQuotaLabel: "10 GB",
  targetDeliveryIncluded: false,
  unlimitedDownloads: false,
  summary: "Free quick ephemeral drops and a 10 GB saved vault.",
  features: [
    "Unlimited ephemeral drops (up to 100 MB)",
    "10 GB saved vault storage",
    "Browser-side AES-256-GCM encryption",
  ],
};

export const DROP_PAID_PLANS: readonly DropPlan[] = [
  {
    id: "drop-vault-10",
    tierIndex: 1,
    name: "Vault 10",
    fullName: "SparrowX Drop Vault 10 (10 GB Upload · 100 GB)",
    badge: "10 GB Upload",
    priceMonthlyInr: 99,
    priceMonthlyUsd: 1.19,
    maxUploadGb: 10,
    maxUploadBytes: 10 * GIB,
    maxUploadLabel: "10 GB",
    storageQuotaGb: 100,
    storageQuotaBytes: 100 * GIB,
    storageQuotaLabel: "100.00 GB",
    shortQuotaLabel: "100 GB",
    targetDeliveryIncluded: true,
    unlimitedDownloads: true,
    summary: "Starter paid tier with 10 GB per-file chunked uploads and 100 GB vault.",
    features: [
      "Up to 10 GB max upload per file",
      "100 GB saved vault storage",
      "Chunked resumable uploads with ETA",
      "Unlimited downloads (Smart Mode)",
      "Background Target Delivery (SFTP / Pterodactyl / links)",
    ],
  },
  {
    id: "drop-vault-20",
    tierIndex: 2,
    name: "Vault 20",
    fullName: "SparrowX Drop Vault 20 (20 GB Upload · 250 GB)",
    badge: "20 GB Upload",
    priceMonthlyInr: 199,
    priceMonthlyUsd: 2.39,
    maxUploadGb: 20,
    maxUploadBytes: 20 * GIB,
    maxUploadLabel: "20 GB",
    storageQuotaGb: 250,
    storageQuotaBytes: 250 * GIB,
    storageQuotaLabel: "250.00 GB",
    shortQuotaLabel: "250 GB",
    targetDeliveryIncluded: true,
    unlimitedDownloads: true,
    summary: "+10 GB upload boost for creators sharing large media, ISOs, and backups.",
    features: [
      "Up to 20 GB max upload per file (+10 GB)",
      "250 GB saved vault storage",
      "Custom expiry & download limits",
      "Unlimited downloads (Smart Mode)",
      "Background Target Delivery (SFTP / Pterodactyl / links)",
    ],
  },
  {
    id: "drop-vault-30",
    tierIndex: 3,
    name: "Vault 30",
    fullName: "SparrowX Drop Vault 30 (30 GB Upload · 500 GB)",
    badge: "Popular · 30 GB",
    popular: true,
    priceMonthlyInr: 299,
    priceMonthlyUsd: 3.59,
    maxUploadGb: 30,
    maxUploadBytes: 30 * GIB,
    maxUploadLabel: "30 GB",
    storageQuotaGb: 500,
    storageQuotaBytes: 500 * GIB,
    storageQuotaLabel: "500.00 GB",
    shortQuotaLabel: "500 GB",
    targetDeliveryIncluded: true,
    unlimitedDownloads: true,
    summary: "Sweet-spot 30 GB upload limit with 500 GB vault for active teams and studios.",
    features: [
      "Up to 30 GB max upload per file (+10 GB)",
      "500 GB saved vault storage",
      "Smart Mode bandwidth & priority resume",
      "Unlimited downloads (Smart Mode)",
      "Background Target Delivery (SFTP / Pterodactyl / links)",
    ],
  },
  {
    id: "drop-vault-40",
    tierIndex: 4,
    name: "Vault 40",
    fullName: "SparrowX Drop Vault 40 (40 GB Upload · 750 GB)",
    badge: "40 GB Upload",
    priceMonthlyInr: 399,
    priceMonthlyUsd: 4.79,
    maxUploadGb: 40,
    maxUploadBytes: 40 * GIB,
    maxUploadLabel: "40 GB",
    storageQuotaGb: 750,
    storageQuotaBytes: 750 * GIB,
    storageQuotaLabel: "750.00 GB",
    shortQuotaLabel: "750 GB",
    targetDeliveryIncluded: true,
    unlimitedDownloads: true,
    summary: "High-capacity 40 GB single-file transfers for heavy raw assets and archives.",
    features: [
      "Up to 40 GB max upload per file (+10 GB)",
      "750 GB saved vault storage",
      "High-speed creator & team transfer lanes",
      "Unlimited downloads (Smart Mode)",
      "Background Target Delivery (SFTP / Pterodactyl / links)",
    ],
  },
  {
    id: "drop-vault-50",
    tierIndex: 5,
    name: "Vault 50",
    fullName: "SparrowX Drop Vault 50 (50 GB Upload · 1 TB)",
    badge: "50 GB Upload",
    priceMonthlyInr: 499,
    priceMonthlyUsd: 5.99,
    maxUploadGb: 50,
    maxUploadBytes: 50 * GIB,
    maxUploadLabel: "50 GB",
    storageQuotaGb: 1024,
    storageQuotaBytes: 1024 * GIB,
    storageQuotaLabel: "1.00 TB",
    shortQuotaLabel: "1 TB",
    targetDeliveryIncluded: true,
    unlimitedDownloads: true,
    summary: "1 TB vault capacity with 50 GB max uploads for game packs and server backups.",
    features: [
      "Up to 50 GB max upload per file (+10 GB)",
      "1 TB saved vault storage",
      "Large archive & game-pack delivery",
      "Full speed when free, fair-share when busy",
      "Background Target Delivery (SFTP / Pterodactyl / links)",
    ],
  },
  {
    id: "drop-vault-60",
    tierIndex: 6,
    name: "Vault 60 Max",
    fullName: "SparrowX Drop Vault 60 Max (60 GB Upload · 2 TB)",
    badge: "Max 60 GB",
    priceMonthlyInr: 599,
    priceMonthlyUsd: 7.19,
    maxUploadGb: 60,
    maxUploadBytes: 60 * GIB,
    maxUploadLabel: "60 GB",
    storageQuotaGb: 2048,
    storageQuotaBytes: 2048 * GIB,
    storageQuotaLabel: "2.00 TB",
    shortQuotaLabel: "2 TB",
    targetDeliveryIncluded: true,
    unlimitedDownloads: true,
    summary: "Maximum 60 GB upload allowance per file backed by 2 TB of encrypted vault space.",
    features: [
      "Up to 60 GB max upload per file (+10 GB · Max Allowed)",
      "2 TB saved vault storage",
      "Top-priority Smart Mode bandwidth & resume",
      "Unlimited downloads (Smart Mode)",
      "Background Target Delivery (SFTP / Pterodactyl / links)",
    ],
  },
];

export const DROP_ALL_PLANS: readonly DropPlan[] = [DROP_STARTER_PLAN, ...DROP_PAID_PLANS];

export const DROP_LEGACY_PLAN_ALIASES: Record<string, DropPlanId> = {
  "drop-pro": "drop-vault-30",
  "drop-pro-vault": "drop-vault-30",
  "drop-pro-annual": "drop-vault-30",
  "drop-pro-max": "drop-vault-60",
  "drop-pro-max-annual": "drop-vault-60",
};

export function findDropPlanById(planId: string): DropPlan | null {
  const clean = (planId || "").trim().toLowerCase();
  if (!clean) return null;

  const aliased = DROP_LEGACY_PLAN_ALIASES[clean];
  const baseId = aliased ?? clean.replace(/-annual$/, "");

  const match = DROP_PAID_PLANS.find((p) => p.id === baseId);
  return match ?? null;
}

export function resolveDropPlanFromEntitlement(
  entitlement: { active?: boolean; plan?: string } | null | undefined,
): DropPlan {
  if (!entitlement?.active) return DROP_STARTER_PLAN;
  const label = (entitlement.plan || "").trim().toLowerCase();

  if (
    label.includes("drop-vault-60") ||
    label.includes("vault 60") ||
    label.includes("pro max") ||
    /\b60\s*gb\b/.test(label) ||
    /\b2\s*tb\b/.test(label) ||
    label.includes("administrator")
  ) {
    return DROP_PAID_PLANS[5]!;
  }
  if (
    label.includes("drop-vault-50") ||
    label.includes("vault 50") ||
    /\b50\s*gb\b/.test(label)
  ) {
    return DROP_PAID_PLANS[4]!;
  }
  if (
    label.includes("drop-vault-40") ||
    label.includes("vault 40") ||
    /\b40\s*gb\b/.test(label) ||
    /\b750\s*gb\b/.test(label)
  ) {
    return DROP_PAID_PLANS[3]!;
  }
  if (
    label.includes("drop-vault-30") ||
    label.includes("vault 30") ||
    /\b30\s*gb\b/.test(label) ||
    /\b500\s*gb\b/.test(label) ||
    label.includes("pro vault") ||
    label.includes("drop pro")
  ) {
    return DROP_PAID_PLANS[2]!;
  }
  if (
    label.includes("drop-vault-20") ||
    label.includes("vault 20") ||
    /\b20\s*gb\b/.test(label) ||
    /\b250\s*gb\b/.test(label)
  ) {
    return DROP_PAID_PLANS[1]!;
  }
  if (
    label.includes("drop-vault-10") ||
    label.includes("vault 10") ||
    /\b10\s*gb\b/.test(label) ||
    /\b100\s*gb\b/.test(label)
  ) {
    return DROP_PAID_PLANS[0]!;
  }
  // Legacy 1 TB tier label (only reached when no explicit Vault 10–50 label matched)
  if (/\b1\s*tb\b/.test(label)) {
    return DROP_PAID_PLANS[5]!;
  }
  return DROP_PAID_PLANS[0]!;
}
