import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { SovereignDatabaseStudio } from "@/services/database/components/SovereignDatabaseStudio";
import { BackgroundEngineToaster } from "@/services/platform/components/BackgroundEngineToaster";
import { ServiceDisabledNotice } from "@/services/support/components/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/services/platform/lib/service-availability";
import { buildRouteHeadFromProfile, SEO_PROFILES } from "@/services/platform/lib/seo-profiles";

export const Route = createFileRoute("/db")({
  head: () => buildRouteHeadFromProfile(SEO_PROFILES.db),
  component: SparrowxDbRoute,
});

function SparrowxDbRoute() {
  useEffect(() => {
    const host = window.location.hostname.toLowerCase();
    if (host === "sparrowx.net" || host === "www.sparrowx.net") {
      window.location.replace(`https://db.sparrowx.net${window.location.search}${window.location.hash}`);
    }
  }, []);

  if (isServiceTemporarilyDisabled("db")) {
    return (
      <>
        <ServiceDisabledNotice service="db" />
        <BackgroundEngineToaster />
      </>
    );
  }

  return (
    <>
      <SovereignDatabaseStudio
        isStandaloneDomain={true}
        onOpenClientArea={() => {
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
      />
      <BackgroundEngineToaster />
    </>
  );
}
