import { useEffect } from "react";
import { createFileRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { SparrowxDeployDashboard } from "@/components/SparrowxDeployDashboard";
import { BackgroundEngineToaster } from "@/components/BackgroundEngineToaster";
import { ServiceDemoGate } from "@/components/support/ServiceDemoGate";
import { ServiceDisabledNotice } from "@/components/support/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/lib/service-availability";
import { buildRouteHeadFromProfile, SEO_PROFILES } from "@/lib/seo-profiles";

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
