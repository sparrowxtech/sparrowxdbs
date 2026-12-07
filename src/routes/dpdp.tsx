import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { SparrowxDpdpPlatform } from "@/components/SparrowxDpdpPlatform";
import { BackgroundEngineToaster } from "@/components/BackgroundEngineToaster";
import { buildRouteHeadFromProfile, SEO_PROFILES } from "@/lib/seo-profiles";

export const Route = createFileRoute("/dpdp")({
  head: () => buildRouteHeadFromProfile(SEO_PROFILES.dpdp),
  component: SparrowxDpdpRoute,
});

function SparrowxDpdpRoute() {
  useEffect(() => {
    const host = window.location.hostname.toLowerCase();
    if (host === "sparrowx.net" || host === "www.sparrowx.net") {
      window.location.replace(`https://dpdp.sparrowx.net${window.location.search}${window.location.hash}`);
    }
  }, []);

  return (
    <>
      <SparrowxDpdpPlatform />
      <BackgroundEngineToaster />
    </>
  );
}
