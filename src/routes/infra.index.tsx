import { useEffect } from "react";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { SparrowxInfraEngine } from "@/components/SparrowxInfraEngine";
import { BackgroundEngineToaster } from "@/components/BackgroundEngineToaster";
import { buildRouteHeadFromProfile, SEO_PROFILES } from "@/lib/seo-profiles";
import { IAAS_ONLY_REVIEW_MODE, resolveComplianceRedirectTarget } from "@/lib/compliance-mode";

export const Route = createFileRoute("/infra/")({
  beforeLoad: () => {
    if (IAAS_ONLY_REVIEW_MODE) {
      const target = resolveComplianceRedirectTarget();
      if (target.href) throw redirect({ href: target.href });
      throw redirect({ to: "/", replace: true });
    }
  },
  head: () => buildRouteHeadFromProfile(SEO_PROFILES.infra),
  component: SparrowxInfraRoute,
});

function SparrowxInfraRoute() {
  useEffect(() => {
    if (IAAS_ONLY_REVIEW_MODE) return;
    const host = window.location.hostname.toLowerCase();
    if (host === "sparrowx.net" || host === "www.sparrowx.net") {
      window.location.replace(`https://infra.sparrowx.net${window.location.search}${window.location.hash}`);
    }
  }, []);

  return (
    <>
      <SparrowxInfraEngine />
      <BackgroundEngineToaster />
    </>
  );
}
