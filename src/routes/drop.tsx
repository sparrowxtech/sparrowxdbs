import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { SparrowxDropEngine } from "@/components/SparrowxDropEngine";
import { BackgroundEngineToaster } from "@/components/BackgroundEngineToaster";
import { buildRouteHeadFromProfile, SEO_PROFILES } from "@/lib/seo-profiles";
import { ADSENSE_HEAD_META, ADSENSE_HEAD_SCRIPTS, FreeServiceAdSense } from "@/lib/adsense";

export const Route = createFileRoute("/drop")({
  head: () => {
    const base = buildRouteHeadFromProfile(SEO_PROFILES.drop);
    return {
      ...base,
      meta: [...(base.meta ?? []), ...ADSENSE_HEAD_META],
      scripts: [...((base as { scripts?: Array<Record<string, unknown>> }).scripts ?? []), ...ADSENSE_HEAD_SCRIPTS],
    };
  },
  component: SparrowxDropRoute,
});

function SparrowxDropRoute() {
  useEffect(() => {
    const host = window.location.hostname.toLowerCase();
    if (host === "sparrowx.net" || host === "www.sparrowx.net") {
      window.location.replace(`https://file.sparrowx.net${window.location.search}${window.location.hash}`);
    }
  }, []);

  return (
    <>
      <FreeServiceAdSense />
      <SparrowxDropEngine />
      <BackgroundEngineToaster />
    </>
  );
}
