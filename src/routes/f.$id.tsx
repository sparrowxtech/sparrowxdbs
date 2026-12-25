import { createFileRoute } from "@tanstack/react-router";
import { SparrowxDropEngine } from "@/components/SparrowxDropEngine";
import { BackgroundEngineToaster } from "@/components/BackgroundEngineToaster";
import { buildNoIndexHead } from "@/lib/seo-profiles";
import { FreeServiceAdSense } from "@/lib/adsense";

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
