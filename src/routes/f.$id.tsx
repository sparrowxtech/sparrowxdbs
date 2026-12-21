import { createFileRoute } from "@tanstack/react-router";
import { SparrowxDropEngine } from "@/components/SparrowxDropEngine";
import { BackgroundEngineToaster } from "@/components/BackgroundEngineToaster";
import { buildNoIndexHead } from "@/lib/seo-profiles";
import { ADSENSE_HEAD_META, ADSENSE_HEAD_SCRIPTS, FreeServiceAdSense } from "@/lib/adsense";

export const Route = createFileRoute("/f/$id")({
  head: () => {
    const base = buildNoIndexHead(
      "SparrowX Drop — Encrypted Private File Transfer",
      "Download a zero-knowledge AES-256-GCM encrypted file shared privately via SparrowX Drop.",
      "/logos/sparrowx-drop.png",
    );
    return {
      ...base,
      meta: [...(base.meta ?? []), ...ADSENSE_HEAD_META],
      scripts: [...((base as { scripts?: Array<Record<string, unknown>> }).scripts ?? []), ...ADSENSE_HEAD_SCRIPTS],
    };
  },
  component: SparrowxFileDownloadRoute,
});

function SparrowxFileDownloadRoute() {
  return (
    <>
      <FreeServiceAdSense />
      <SparrowxDropEngine />
      <BackgroundEngineToaster />
    </>
  );
}
