import { useEffect } from "react";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { SparrowxInfraEngine } from "@/services/infra/components/SparrowxInfraEngine";
import { BackgroundEngineToaster } from "@/services/platform/components/BackgroundEngineToaster";
import { buildRouteHeadFromProfile, SEO_PROFILES } from "@/services/platform/lib/seo-profiles";
import { IAAS_ONLY_REVIEW_MODE, resolveComplianceRedirectTarget } from "@/services/security/lib/compliance-mode";
import { ServiceDisabledNotice } from "@/services/support/components/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/services/platform/lib/service-availability";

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
      <SparrowxInfraEngine />
      <BackgroundEngineToaster />
    </>
  );
}
