import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { SparrowxAgentsPlatform } from "@/components/SparrowxAgentsPlatform";
import { BackgroundEngineToaster } from "@/components/BackgroundEngineToaster";
import { buildRouteHeadFromProfile, SEO_PROFILES } from "@/lib/seo-profiles";

export const Route = createFileRoute("/agents")({
  head: () => buildRouteHeadFromProfile(SEO_PROFILES.agents),
  component: SparrowxAgentsRoute,
});

function SparrowxAgentsRoute() {
  useEffect(() => {
    const host = window.location.hostname.toLowerCase();
    if (host === "sparrowx.net" || host === "www.sparrowx.net") {
      window.location.replace(`https://agents.sparrowx.net${window.location.search}${window.location.hash}`);
    }
  }, []);

  return (
    <>
      <SparrowxAgentsPlatform />
      <BackgroundEngineToaster />
    </>
  );
}
