import { createFileRoute } from "@tanstack/react-router";
import { SparrowxDropEngine } from "@/components/SparrowxDropEngine";
import { BackgroundEngineToaster } from "@/components/BackgroundEngineToaster";
import { buildNoIndexHead } from "@/lib/seo-profiles";
import { FreeServiceAdSense } from "@/lib/adsense";

export const Route = createFileRoute("/f/$id")({
  head: () =>
    buildNoIndexHead(
      "SparrowX Drop — Encrypted Private File Transfer",
      "Download a zero-knowledge AES-256-GCM encrypted file shared privately via SparrowX Drop.",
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
