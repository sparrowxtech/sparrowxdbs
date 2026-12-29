import { useEffect } from "react";
import { createFileRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { SparrowxDeployDashboard } from "@/services/deploy/components/SparrowxDeployDashboard";
import { BackgroundEngineToaster } from "@/services/platform/components/BackgroundEngineToaster";
import { ServiceDemoGate } from "@/services/support/components/ServiceDemoGate";
import { ServiceDisabledNotice } from "@/services/support/components/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/services/platform/lib/service-availability";
import { buildRouteHeadFromProfile, SEO_PROFILES } from "@/services/platform/lib/seo-profiles";

export const Route = createFileRoute("/deploy")({
  head: () => buildRouteHeadFromProfile(SEO_PROFILES.deploy),
  component: SparrowxDeployRoute,
});

function SparrowxDeployRoute() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isChildRoute = pathname.startsWith("/deploy/") && pathname !== "/deploy/";

  useEffect(() => {
    const host = window.location.hostname.toLowerCase();
    if (host === "sparrowx.net" || host === "www.sparrowx.net") {
      window.location.replace(
        `https://deploy.sparrowx.net${window.location.pathname}${window.location.search}${window.location.hash}`,
      );
    }
  }, []);

  if (isServiceTemporarilyDisabled("deploy")) {
    return (
      <>
        <ServiceDisabledNotice service="deploy" />
        <BackgroundEngineToaster />
      </>
    );
  }

  return (
    <>
      <ServiceDemoGate service="deploy" serviceName="SparrowX Deploy PaaS">
        {isChildRoute ? <Outlet /> : <SparrowxDeployDashboard />}
      </ServiceDemoGate>
      <BackgroundEngineToaster />
    </>
  );
}
