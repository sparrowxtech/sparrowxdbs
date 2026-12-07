import { createFileRoute } from "@tanstack/react-router";
import { ShieldEdgeCheckingPage } from "@/components/shield/ShieldEdgeCheckingPage";
import { buildNoIndexHead } from "@/lib/seo-profiles";

export const Route = createFileRoute("/shield-check")({
  head: () =>
    buildNoIndexHead(
      "Just a moment... — SparrowX Shield Security Check",
      "SparrowX Shield is verifying your browser connection before routing you to the origin server.",
      "/logos/sparrowx-shield.png",
    ),
  component: ShieldCheckRoute,
});

function ShieldCheckRoute() {
  const params =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams();
  const domain = params.get("domain") || "sparrowx.net";
  const redirectUrl = params.get("redirect") || null;

  return <ShieldEdgeCheckingPage domain={domain} redirectUrl={redirectUrl} />;
}
