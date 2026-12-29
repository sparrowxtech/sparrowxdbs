import { createFileRoute } from "@tanstack/react-router";
import { SparrowxLegalCenter } from "@/services/platform/components/SparrowxLegalCenter";
import { BackgroundEngineToaster } from "@/services/platform/components/BackgroundEngineToaster";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [
      { title: "Terms of Service — SparrowX Cloud Infrastructure & Security" },
      {
        name: "description",
        content:
          "SparrowX Technologies Master Services Agreement, Acceptable Use Policy, and Terms of Service across Cloud Infra, Cloud DB, Deploy PaaS, NetSec Guard, Game Hosting, API Gateway, and Drop Vault.",
      },
      {
        name: "keywords",
        content:
          "sparrowx terms of service, acceptable use policy, sla terms, cloud hosting terms, sparrowx technologies legal",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "SparrowX" },
      { property: "og:title", content: "Terms of Service — SparrowX Technologies" },
      {
        property: "og:description",
        content: "Transparent legal terms, SLA commitments, and acceptable use guidelines for developers and enterprises.",
      },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "en_US" },
      { property: "og:url", content: "https://sparrowx.net/terms" },
      { property: "og:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "1024" },
      { property: "og:image:height", content: "1024" },
      { property: "og:image:alt", content: "SparrowX Technologies Terms of Service" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Terms of Service — SparrowX Technologies" },
      {
        name: "twitter:description",
        content: "Master Services Agreement, Acceptable Use Policy, and SLA commitments across SparrowX services.",
      },
      { name: "twitter:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { name: "twitter:image:alt", content: "SparrowX Technologies Terms of Service" },
    ],
    links: [
      { rel: "canonical", href: "https://sparrowx.net/terms" },
      { rel: "alternate", hrefLang: "en", href: "https://sparrowx.net/terms" },
      { rel: "alternate", hrefLang: "x-default", href: "https://sparrowx.net/terms" },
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
              name: "Terms of Service — SparrowX Technologies",
              url: "https://sparrowx.net/terms",
              inLanguage: "en",
              description:
                "Master Services Agreement, Acceptable Use Policy, and Terms of Service for SparrowX Technologies cloud and security platforms.",
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
                { "@type": "ListItem", position: 2, name: "Terms of Service", item: "https://sparrowx.net/terms" },
              ],
            },
          ],
        }),
      },
    ],
  }),
  component: TermsRoute,
});

function TermsRoute() {
  const { resolvedTheme } = useDashboardTheme(true);
  return (
    <div data-dash-theme={resolvedTheme} className="spx-dash-root relative">
      <div className="fixed bottom-4 left-4 z-50">
        <DashboardThemeToggle compact />
      </div>
      <SparrowxLegalCenter initialTab="terms" />
      <BackgroundEngineToaster />
    </div>
  );
}
