import { createFileRoute } from "@tanstack/react-router";
import { SparrowxLegalCenter } from "@/components/SparrowxLegalCenter";
import { BackgroundEngineToaster } from "@/components/BackgroundEngineToaster";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [
      { title: "Terms of Service — SparrowX Cloud Infrastructure & Security" },
      {
        name: "description",
        content:
          "SparrowX Technologies Master Services Agreement, Acceptable Use Policy, and Terms of Service across Cloud Infra, Cloud DB, Deploy PaaS, NetSec Guard, Game Hosting, API Gateway, and Drop Vault.",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "SparrowX" },
      { property: "og:title", content: "Terms of Service — SparrowX Technologies" },
      {
        property: "og:description",
        content: "Transparent legal terms, SLA commitments, and acceptable use guidelines for developers and enterprises.",
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "https://sparrowx.net/terms" },
      { property: "og:image", content: "https://sparrowx.net/sparrowx-logo.png" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "canonical", href: "https://sparrowx.net/terms" },
      { rel: "icon", href: "/sparrowx-logo.png", type: "image/png" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            { "@type": "WebPage", name: "Terms of Service — SparrowX Technologies", url: "https://sparrowx.net/terms" },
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
  return (
    <>
      <SparrowxLegalCenter initialTab="terms" />
      <BackgroundEngineToaster />
    </>
  );
}
