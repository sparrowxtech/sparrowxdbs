import { createFileRoute } from "@tanstack/react-router";
import { SparrowxLegalCenter } from "@/services/platform/components/SparrowxLegalCenter";
import { BackgroundEngineToaster } from "@/services/platform/components/BackgroundEngineToaster";
import { IAAS_ONLY_REVIEW_MODE } from "@/services/security/lib/compliance-mode";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";

export const Route = createFileRoute("/refund")({
  head: () => ({
    meta: [
      { title: "Strict Refund & Cancellation Policy — SparrowX Cloud Infrastructure" },
      {
        name: "description",
        content: IAAS_ONLY_REVIEW_MODE
          ? "Official Refund & Cancellation Policy for SparrowX Technologies. Transparent terms covering Managed PostgreSQL, Deploy PaaS, API Gateway, and edge security services."
          : "Official Refund & Cancellation Policy for SparrowX Technologies. Transparent terms covering Cloud VPS, Dedicated VDS, Game Hosting, and database deployments.",
      },
      {
        name: "keywords",
        content:
          "sparrowx refund policy, cancellation policy, cloud billing terms, vps refund policy, sparrowx technologies",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "SparrowX" },
      { property: "og:title", content: "Refund & Cancellation Policy — SparrowX Technologies" },
      {
        property: "og:description",
        content: "Transparent refund and cancellation terms across SparrowX cloud, database, and security services.",
      },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "en_US" },
      { property: "og:url", content: "https://sparrowx.net/refund" },
      { property: "og:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "1024" },
      { property: "og:image:height", content: "1024" },
      { property: "og:image:alt", content: "SparrowX Technologies Refund & Cancellation Policy" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Refund & Cancellation Policy — SparrowX Technologies" },
      {
        name: "twitter:description",
        content: "Official refund and cancellation policy covering SparrowX cloud, database, and security services.",
      },
      { name: "twitter:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { name: "twitter:image:alt", content: "SparrowX Technologies Refund & Cancellation Policy" },
    ],
    links: [
      { rel: "canonical", href: "https://sparrowx.net/refund" },
      { rel: "alternate", hrefLang: "en", href: "https://sparrowx.net/refund" },
      { rel: "alternate", hrefLang: "x-default", href: "https://sparrowx.net/refund" },
      { rel: "icon", href: "/sparrowx-logo.png", type: "image/png" },
      { rel: "shortcut icon", href: "/sparrowx-logo.png" },
      { rel: "apple-touch-icon", href: "/sparrowx-logo.png" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "WebPage",
              name: "Refund & Cancellation Policy — SparrowX Technologies",
              url: "https://sparrowx.net/refund",
              inLanguage: "en",
              description:
                "Official refund and cancellation terms governing SparrowX Technologies cloud, database, and security services.",
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
                { "@type": "ListItem", position: 2, name: "Refund Policy", item: "https://sparrowx.net/refund" },
              ],
            },
          ],
        }),
      },
    ],
  }),
  component: RefundRoute,
});

function RefundRoute() {
  const { resolvedTheme } = useDashboardTheme(true);
  return (
    <div data-dash-theme={resolvedTheme} className="spx-dash-root relative">
      <div className="fixed bottom-4 left-4 z-50">
        <DashboardThemeToggle compact />
      </div>
      <SparrowxLegalCenter initialTab="refund" />
      <BackgroundEngineToaster />
    </div>
  );
}
