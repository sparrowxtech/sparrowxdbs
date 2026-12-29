import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { SparrowxDropEngine } from "@/services/drop/components/SparrowxDropEngine";
import { BackgroundEngineToaster } from "@/services/platform/components/BackgroundEngineToaster";
import { buildRouteHeadFromProfile, SEO_PROFILES } from "@/services/platform/lib/seo-profiles";
import { FreeServiceAdSense } from "@/services/platform/lib/adsense";
import { ServiceDisabledNotice } from "@/services/support/components/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/services/platform/lib/service-availability";

export const Route = createFileRoute("/drop")({
  head: () => buildRouteHeadFromProfile(SEO_PROFILES.drop),
  component: SparrowxDropRoute,
});

function SparrowxDropRoute() {
  useEffect(() => {
    const host = window.location.hostname.toLowerCase();
    if (host === "sparrowx.net" || host === "www.sparrowx.net") {
      window.location.replace(`https://file.sparrowx.net${window.location.search}${window.location.hash}`);
    }
  }, []);

  if (isServiceTemporarilyDisabled("drop")) {
    return (
      <>
        <ServiceDisabledNotice service="drop" />
        <BackgroundEngineToaster />
      </>
    );
  }

  return (
    <>
      <FreeServiceAdSense />
      <SparrowxDropEngine />
      <BackgroundEngineToaster />
    </>
  );
}
