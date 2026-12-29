import { createFileRoute } from "@tanstack/react-router";
import { SparrowxDropEngine } from "@/services/drop/components/SparrowxDropEngine";
import { BackgroundEngineToaster } from "@/services/platform/components/BackgroundEngineToaster";
import { buildNoIndexHead } from "@/services/platform/lib/seo-profiles";
import { FreeServiceAdSense } from "@/services/platform/lib/adsense";

export const Route = createFileRoute("/f/$id")({
  head: () =>
    buildNoIndexHead(
      "SparrowX Drop — Encrypted Private File Transfer",
      "Download a private encrypted file shared via SparrowX Drop.",
      "/logos/sparrowx-drop.png",
    ),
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
