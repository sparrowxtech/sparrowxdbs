import { useEffect } from "react";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { SparrowxInfraConfigurator } from "@/services/infra/components/SparrowxInfraConfigurator";
import { BackgroundEngineToaster } from "@/services/platform/components/BackgroundEngineToaster";
import type { BillingCycle, InfraRegionId } from "@/services/infra/lib/infra-plans";
import { IAAS_ONLY_REVIEW_MODE, resolveComplianceRedirectTarget } from "@/services/security/lib/compliance-mode";
import { ServiceDisabledNotice } from "@/services/support/components/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/services/platform/lib/service-availability";

type ConfigureSearch = {
  plan?: string | undefined;
  region?: InfraRegionId | undefined;
  cycle?: BillingCycle | undefined;
  currency?: "INR" | "USD" | undefined;
};

const VALID_REGIONS = new Set<InfraRegionId>([
  "in-mum",
]);
const VALID_CYCLES = new Set<BillingCycle>(["monthly", "quarterly", "annual"]);

export const Route = createFileRoute("/infra/configure")({
  beforeLoad: () => {
    if (IAAS_ONLY_REVIEW_MODE) {
      const target = resolveComplianceRedirectTarget();
      if (target.href) throw redirect({ href: target.href });
      throw redirect({ to: "/", replace: true });
    }
  },
  validateSearch: (s: Record<string, unknown>): ConfigureSearch => ({
    plan: typeof s.plan === "string" && /^[a-z0-9-]{1,60}$/i.test(s.plan) ? s.plan : undefined,
    region: typeof s.region === "string" && VALID_REGIONS.has(s.region as InfraRegionId)
      ? (s.region as InfraRegionId)
      : undefined,
    cycle: typeof s.cycle === "string" && VALID_CYCLES.has(s.cycle as BillingCycle)
      ? (s.cycle as BillingCycle)
      : undefined,
    currency: s.currency === "USD" || s.currency === "INR" ? s.currency : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Configure Server — SparrowX Cloud Infra (Mumbai, India · in-mum)" },
      {
        name: "description",
        content:
          "Configure your SparrowX VPS or Dedicated VDS in Mumbai, India (in-mum / BOM) with transparent India pricing, dedicated IPv4 allocation, soft-cap bandwidth, and full root SSH.",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      {
        name: "keywords",
        content:
          "configure vps india, configure vps mumbai, configure vds mumbai, kvm vps configurator india, cloud server configurator india, sparrowx infra",
      },
      { property: "og:site_name", content: "SparrowX Cloud Infra" },
      { property: "og:title", content: "Configure Your Mumbai, India VPS / VDS — SparrowX Cloud Infra" },
      {
        property: "og:description",
        content:
          "Choose your compute tier in Mumbai, India (in-mum / BOM) and deploy with dedicated IPv4 and zero surprise overage fees.",
      },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "en_US" },
      { property: "og:url", content: "https://infra.sparrowx.net/infra/configure" },
      { property: "og:image", content: "https://infra.sparrowx.net/3d/cloud-infra-server.jpg" },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "800" },
      { property: "og:image:height", content: "800" },
      { property: "og:image:alt", content: "SparrowX Cloud Infra — Mumbai, India Server Configurator" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Configure Mumbai, India VPS / VDS — SparrowX Cloud Infra" },
      {
        name: "twitter:description",
        content:
          "Custom VPS and VDS configurator in Mumbai, India (in-mum / BOM) with transparent INR & USD pricing.",
      },
      { name: "twitter:image", content: "https://infra.sparrowx.net/3d/cloud-infra-server.jpg" },
      { name: "twitter:image:alt", content: "SparrowX Cloud Infra — Mumbai, India Server Configurator" },
    ],
    links: [
      { rel: "canonical", href: "https://infra.sparrowx.net/infra/configure" },
      { rel: "alternate", hrefLang: "en", href: "https://infra.sparrowx.net/infra/configure" },
      { rel: "alternate", hrefLang: "x-default", href: "https://infra.sparrowx.net/infra/configure" },
      { rel: "icon", href: "/logos/sparrowx-silver.png", type: "image/png" },
      { rel: "shortcut icon", href: "/logos/sparrowx-silver.png" },
      { rel: "apple-touch-icon", href: "/logos/sparrowx-silver.png" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "WebPage",
              name: "Configure Server — SparrowX Cloud Infra",
              url: "https://infra.sparrowx.net/infra/configure",
              inLanguage: "en",
              description:
                "Interactive server configurator for VPS and Dedicated VDS plans in Mumbai, India (in-mum / BOM).",
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
                { "@type": "ListItem", position: 2, name: "Cloud Infra", item: "https://infra.sparrowx.net/" },
                { "@type": "ListItem", position: 3, name: "Configure Server", item: "https://infra.sparrowx.net/infra/configure" },
              ],
            },
          ],
        }),
      },
    ],
  }),
  component: SparrowxInfraConfigureRoute,
});

function SparrowxInfraConfigureRoute() {
  const { plan, region, cycle, currency } = Route.useSearch();
  useEffect(() => {
    const host = window.location.hostname.toLowerCase();
    if (host === "sparrowx.net" || host === "www.sparrowx.net") {
      window.location.replace(
        `https://infra.sparrowx.net/infra/configure${window.location.search}${window.location.hash}`,
      );
    }
  }, []);
  if (isServiceTemporarilyDisabled("infra")) {
    return (
      <>
        <ServiceDisabledNotice service="infra" />
        <BackgroundEngineToaster />
      </>
    );
  }
  return (
    <>
      <SparrowxInfraConfigurator
        initialPlanId={plan}
        initialRegion={region}
        initialCycle={cycle}
        initialCurrency={currency}
      />
      <BackgroundEngineToaster />
    </>
  );
}
