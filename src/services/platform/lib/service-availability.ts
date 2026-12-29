import servicesConfig from "../../../../services.config.json";

export type ServiceSwitchStatus = "enabled" | "disabled" | "retired";

export type SwitchableServiceKey =
  | "db"
  | "deploy"
  | "gateway"
  | "infra"
  | "game"
  | "security"
  | "drop"
  | "ai"
  | "billing"
  | "phpmyadmin"
  | "smtp";

export type TemporarilyDisabledServiceKey = "db" | "gateway" | "deploy";

export interface ServiceSwitchEntry {
  key: SwitchableServiceKey;
  status: ServiceSwitchStatus;
  serviceName: string;
  domain: string;
  logoSrc: string;
  logoAlt: string;
  title: string;
  message: string;
  detail: string;
  apiPrefixes: readonly string[];
  pagePrefixes: readonly string[];
  buildExcludePrefixes: readonly string[];
  dockerServices: readonly string[];
  updateHooks: readonly string[];
}

export interface TemporarilyDisabledServiceConfig {
  key: SwitchableServiceKey;
  status: ServiceSwitchStatus;
  disabled: boolean;
  retired: boolean;
  serviceName: string;
  domain: string;
  logoSrc: string;
  logoAlt: string;
  title: string;
  message: string;
  detail: string;
}

type RawServicesConfig = {
  version: number;
  services: Record<
    SwitchableServiceKey,
    {
      status: string;
      serviceName: string;
      domain: string;
      logoSrc: string;
      logoAlt: string;
      title: string;
      message: string;
      detail: string;
      apiPrefixes: string[];
      pagePrefixes: string[];
      buildExcludePrefixes: string[];
      dockerServices: string[];
      updateHooks: string[];
    }
  >;
};

function normalizeStatus(raw: string | undefined): ServiceSwitchStatus {
  const s = (raw ?? "enabled").trim().toLowerCase();
  if (s === "disabled") return "disabled";
  if (s === "retired") return "retired";
  return "enabled";
}

const rawServices = (servicesConfig as RawServicesConfig).services;

/**
 * Master switchboard loaded from `/services.config.json`.
 * Change any service status there (or via `scripts/service-switch.sh` / `.ps1`)
 * to `"enabled"`, `"disabled"`, or `"retired"`.
 */
export const SERVICE_SWITCHBOARD: Record<SwitchableServiceKey, ServiceSwitchEntry> = (
  Object.keys(rawServices) as SwitchableServiceKey[]
).reduce(
  (acc, key) => {
    const item = rawServices[key];
    acc[key] = {
      key,
      status: normalizeStatus(item.status),
      serviceName: item.serviceName,
      domain: item.domain,
      logoSrc: item.logoSrc,
      logoAlt: item.logoAlt,
      title: item.title,
      message: item.message,
      detail: item.detail,
      apiPrefixes: item.apiPrefixes ?? [],
      pagePrefixes: item.pagePrefixes ?? [],
      buildExcludePrefixes: item.buildExcludePrefixes ?? [],
      dockerServices: item.dockerServices ?? [],
      updateHooks: item.updateHooks ?? [],
    };
    return acc;
  },
  {} as Record<SwitchableServiceKey, ServiceSwitchEntry>,
);

function toNoticeConfig(entry: ServiceSwitchEntry): TemporarilyDisabledServiceConfig {
  const retired = entry.status === "retired";
  return {
    key: entry.key,
    status: entry.status,
    disabled: entry.status !== "enabled",
    retired,
    serviceName: entry.serviceName,
    domain: entry.domain,
    logoSrc: entry.logoSrc,
    logoAlt: entry.logoAlt,
    title: retired ? `${entry.serviceName} has been retired` : entry.title,
    message: retired
      ? `${entry.serviceName} has been permanently retired and disconnected from SparrowX.`
      : entry.message,
    detail: retired
      ? "This service is no longer active or maintained. Reach out to our support team if you need historical assistance."
      : entry.detail,
  };
}

/**
 * Backwards-compatible map derived from `services.config.json`.
 */
export const TEMPORARILY_DISABLED_SERVICES: Record<
  TemporarilyDisabledServiceKey,
  TemporarilyDisabledServiceConfig
> = {
  db: toNoticeConfig(SERVICE_SWITCHBOARD.db),
  gateway: toNoticeConfig(SERVICE_SWITCHBOARD.gateway),
  deploy: toNoticeConfig(SERVICE_SWITCHBOARD.deploy),
};

export function getServiceStatus(service: SwitchableServiceKey): ServiceSwitchStatus {
  return SERVICE_SWITCHBOARD[service]?.status ?? "enabled";
}

export function isServiceEnabled(service: SwitchableServiceKey): boolean {
  return getServiceStatus(service) === "enabled";
}

export function isServiceDisabled(service: SwitchableServiceKey): boolean {
  return getServiceStatus(service) === "disabled";
}

export function isServiceRetired(service: SwitchableServiceKey): boolean {
  return getServiceStatus(service) === "retired";
}

export function isServiceTemporarilyDisabled(service: SwitchableServiceKey): boolean {
  return getServiceStatus(service) !== "enabled";
}

export function getTemporarilyDisabledConfig(
  service: SwitchableServiceKey,
): TemporarilyDisabledServiceConfig {
  return toNoticeConfig(SERVICE_SWITCHBOARD[service]);
}

export function getServiceSwitchSummary(): {
  enabled: SwitchableServiceKey[];
  disabled: SwitchableServiceKey[];
  retired: SwitchableServiceKey[];
} {
  const enabled: SwitchableServiceKey[] = [];
  const disabled: SwitchableServiceKey[] = [];
  const retired: SwitchableServiceKey[] = [];
  for (const key of Object.keys(SERVICE_SWITCHBOARD) as SwitchableServiceKey[]) {
    const status = SERVICE_SWITCHBOARD[key].status;
    if (status === "enabled") enabled.push(key);
    else if (status === "disabled") disabled.push(key);
    else retired.push(key);
  }
  return { enabled, disabled, retired };
}

function matchesPathPrefix(pathname: string, prefix: string): boolean {
  const cleanPrefix = prefix.replace(/\/+$/, "");
  if (!cleanPrefix) return false;
  return pathname === cleanPrefix || pathname.startsWith(`${cleanPrefix}/`);
}

export function matchDisabledOrRetiredRequest(
  hostname: string,
  pathname: string,
): {
  key: SwitchableServiceKey;
  status: "disabled" | "retired";
  isApi: boolean;
  serviceName: string;
  domain: string;
} | null {
  const host = (hostname || "").split(":")[0]?.trim().toLowerCase() ?? "";
  const path = (pathname || "/").trim();

  const entries = Object.values(SERVICE_SWITCHBOARD).filter((e) => e.status !== "enabled");

  // 1. Check API prefixes first
  for (const entry of entries) {
    if (entry.apiPrefixes.some((p) => matchesPathPrefix(path, p))) {
      return {
        key: entry.key,
        status: entry.status === "retired" ? "retired" : "disabled",
        isApi: true,
        serviceName: entry.serviceName,
        domain: entry.domain,
      };
    }
  }

  // 2. Check page prefixes & dedicated subdomains (never block root sparrowx.net!)
  const isApiOrAsset =
    path.startsWith("/api/") ||
    path.startsWith("/assets/") ||
    path.startsWith("/_") ||
    path === "/robots.txt" ||
    path === "/sitemap.xml" ||
    path === "/ads.txt" ||
    path === "/llms.txt";

  for (const entry of entries) {
    if (entry.pagePrefixes.some((p) => matchesPathPrefix(path, p))) {
      return {
        key: entry.key,
        status: entry.status === "retired" ? "retired" : "disabled",
        isApi: false,
        serviceName: entry.serviceName,
        domain: entry.domain,
      };
    }
    const entryDomain = entry.domain.toLowerCase();
    const isDedicatedHost =
      entryDomain !== "" && entryDomain !== "sparrowx.net" && entryDomain !== "www.sparrowx.net";
    if (!isApiOrAsset && isDedicatedHost && host === entryDomain) {
      return {
        key: entry.key,
        status: entry.status === "retired" ? "retired" : "disabled",
        isApi: false,
        serviceName: entry.serviceName,
        domain: entry.domain,
      };
    }
  }

  return null;
}
