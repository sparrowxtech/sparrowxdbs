import { createFileRoute } from "@tanstack/react-router";
import { SparrowxLegalCenter } from "@/components/SparrowxLegalCenter";
import { BackgroundEngineToaster } from "@/components/BackgroundEngineToaster";

export const Route = createFileRoute("/security")({
  head: () => ({
    meta: [
      { title: "Enterprise Data Security & Sovereignty Guarantee — SparrowX" },
      {
        name: "description",
        content:
          "SparrowX Data Security Guarantee: Zero-Knowledge encryption, zero 3rd-party data selling, hypervisor-level KVM isolation, and automated self-healing disaster recovery.",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "SparrowX" },
      { property: "og:title", content: "Data Security Guarantee — SparrowX Technologies" },
      {
        property: "og:description",
        content: "Your data is completely sovereign, encrypted, and isolated. Learn about our zero-knowledge and hardware protection standards.",
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "https://sparrowx.net/security" },
      { property: "og:image", content: "https://sparrowx.net/logos/sparrowx-shield.png" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Data Security Guarantee — SparrowX Technologies" },
      {
        name: "twitter:description",
        content: "Zero-knowledge encryption, KVM isolation, and transparent security disclosures at SparrowX.",
      },
    ],
    links: [
      { rel: "canonical", href: "https://sparrowx.net/security" },
      { rel: "icon", href: "/sparrowx-logo.png", type: "image/png" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "WebPage",
              name: "Enterprise Data Security & Sovereignty Guarantee — SparrowX",
              url: "https://sparrowx.net/security",
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
                { "@type": "ListItem", position: 2, name: "Data Security", item: "https://sparrowx.net/security" },
              ],
            },
          ],
        }),
      },
    ],
  }),
  component: SecurityRoute,
});

function SecurityRoute() {
  return (
    <>
      <SparrowxLegalCenter initialTab="security" />
      <BackgroundEngineToaster />
    </>
  );
}
