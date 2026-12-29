import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { SparrowxApiGatewayPortal } from "@/components/SparrowxApiGatewayPortal";
import { BackgroundEngineToaster } from "@/components/BackgroundEngineToaster";
import { ServiceDisabledNotice } from "@/components/support/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/lib/service-availability";
import { SEO_PROFILES, buildRouteHeadFromProfile } from "@/lib/seo-profiles";
import { useDashboardTheme } from "@/lib/dashboard-theme";

export const Route = createFileRoute("/gateway")({
  head: () => buildRouteHeadFromProfile(SEO_PROFILES.gateway),
  component: ApiGatewayRoutePage,
});

function ApiGatewayRoutePage() {
  const { resolvedTheme } = useDashboardTheme(true);
  useEffect(() => {
    const host = window.location.hostname.toLowerCase();
    if (host === "sparrowx.net" || host === "www.sparrowx.net") {
      window.location.replace(`https://api.sparrowx.net${window.location.search}${window.location.hash}`);
    }
  }, []);

  if (isServiceTemporarilyDisabled("gateway")) {
    return (
      <>
        <ServiceDisabledNotice service="gateway" />
        <BackgroundEngineToaster />
      </>
    );
  }

  return (
    <div className="spx-dash-root min-h-dvh overflow-x-clip" data-dash-theme={resolvedTheme}>
      <SparrowxApiGatewayPortal />
      <BackgroundEngineToaster />
    </div>
  );
}
