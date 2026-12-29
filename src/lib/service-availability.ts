export type TemporarilyDisabledServiceKey = "db" | "gateway" | "deploy";

export interface TemporarilyDisabledServiceConfig {
  key: TemporarilyDisabledServiceKey;
  disabled: boolean;
  serviceName: string;
  domain: string;
  logoSrc: string;
  logoAlt: string;
  title: string;
  message: string;
  detail: string;
}

/**
 * Central toggle for temporarily disabled SparrowX web services.
 * Set `disabled: false` to restore a service immediately.
 */
export const TEMPORARILY_DISABLED_SERVICES: Record<
  TemporarilyDisabledServiceKey,
  TemporarilyDisabledServiceConfig
> = {
  db: {
    key: "db",
    disabled: true,
    serviceName: "SparrowX Cloud DB",
    domain: "db.sparrowx.net",
    logoSrc: "/logos/sparrowx-db.png",
    logoAlt: "SparrowX Cloud DB",
    title: "SparrowX Cloud DB is temporarily disabled",
    message:
      "The Cloud DB web console is currently offline for maintenance and scheduled updates.",
    detail:
      "Existing database infrastructure is unaffected. Need urgent assistance with a cluster? Reach out to our support team below.",
  },
  gateway: {
    key: "gateway",
    disabled: true,
    serviceName: "SparrowX API Gateway",
    domain: "api.sparrowx.net",
    logoSrc: "/logos/sparrowx-network.png",
    logoAlt: "SparrowX API Gateway",
    title: "SparrowX API Gateway is temporarily disabled",
    message:
      "The API Gateway web portal is currently offline for maintenance and scheduled updates.",
    detail:
      "If you need access to gateway configuration or assistance with an existing integration, contact our support team below.",
  },
  deploy: {
    key: "deploy",
    disabled: true,
    serviceName: "SparrowX Deploy PaaS",
    domain: "deploy.sparrowx.net",
    logoSrc: "/logos/sparrowx-network.png",
    logoAlt: "SparrowX Deploy PaaS",
    title: "SparrowX Deploy PaaS is temporarily disabled",
    message:
      "The Deploy PaaS web dashboard is currently offline for maintenance and scheduled updates.",
    detail:
      "Need help with an existing project or deployment? Contact our support team below.",
  },
};

export function isServiceTemporarilyDisabled(
  service: TemporarilyDisabledServiceKey,
): boolean {
  return TEMPORARILY_DISABLED_SERVICES[service].disabled;
}

export function getTemporarilyDisabledConfig(
  service: TemporarilyDisabledServiceKey,
): TemporarilyDisabledServiceConfig {
  return TEMPORARILY_DISABLED_SERVICES[service];
}
