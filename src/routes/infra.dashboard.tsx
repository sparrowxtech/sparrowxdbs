import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { SparrowxInfraDashboard } from "@/services/infra/components/SparrowxInfraDashboard";
import { BackgroundEngineToaster } from "@/services/platform/components/BackgroundEngineToaster";
import { ServiceDisabledNotice } from "@/services/support/components/ServiceDisabledNotice";
import { isServiceTemporarilyDisabled } from "@/services/platform/lib/service-availability";

export const Route = createFileRoute("/infra/dashboard")({
  head: () => ({
    meta: [
      {
        title: "SparrowX Cloud Panel — KVM VPS, VDS, IP & SSH Management",
      },
      { name: "robots", content: "noindex, nofollow, noarchive" },
      {
        name: "description",
        content:
          "Manage your SparrowX dedicated VDS and KVM VPS with power controls, browser SSH terminal, IPv4/IPv6 & WireGuard networking, snapshots, and unified billing.",
      },
    ],
  }),
  component: SparrowxInfraDashboardRoute,
});

function SparrowxInfraDashboardRoute() {
  useEffect(() => {
    const host = window.location.hostname.toLowerCase();
    if (host === "sparrowx.net" || host === "www.sparrowx.net") {
      window.location.replace(
        `https://infra.sparrowx.net/infra/dashboard${window.location.search}${window.location.hash}`,
      );
    }
  }, []);
  if (isServiceTemporarilyDisabled("infra")) {
    return (
      <>
        <ServiceDisabledNotice service="infra" />
        <BackgroundEngineToaster />
      </>
    );
  }
  return (
    <>
      <SparrowxInfraDashboard />
      <BackgroundEngineToaster />
    </>
  );
}
