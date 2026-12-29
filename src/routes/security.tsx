import { createFileRoute } from "@tanstack/react-router";
import { SparrowxLegalCenter } from "@/services/platform/components/SparrowxLegalCenter";
import { BackgroundEngineToaster } from "@/services/platform/components/BackgroundEngineToaster";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";

export const Route = createFileRoute("/security")({
  head: () => ({
    meta: [
      { title: "Enterprise Data Security & Sovereignty Guarantee — SparrowX" },
      {
        name: "description",
        content:
          "SparrowX Data Security Guarantee: Zero-Knowledge encryption, zero 3rd-party data selling, hypervisor-level KVM isolation, and automated self-healing disaster recovery.",
      },
      {
        name: "keywords",
        content:
          "sparrowx security, zero-knowledge encryption, data sovereignty, kvm isolation, aes-256-gcm, security disclosure, rfc 9116 security.txt",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "SparrowX" },
      { property: "og:title", content: "Data Security Guarantee — SparrowX Technologies" },
      {
        property: "og:description",
        content: "Your data is completely sovereign, encrypted, and isolated. Learn about our zero-knowledge and hardware protection standards.",
      },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "en_US" },
      { property: "og:url", content: "https://sparrowx.net/security" },
      { property: "og:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "1024" },
      { property: "og:image:height", content: "1024" },
      { property: "og:image:alt", content: "SparrowX Technologies Data Security Guarantee" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Data Security Guarantee — SparrowX Technologies" },
      {
        name: "twitter:description",
        content: "Zero-knowledge encryption, KVM isolation, and transparent security disclosures at SparrowX.",
      },
      { name: "twitter:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { name: "twitter:image:alt", content: "SparrowX Technologies Data Security Guarantee" },
    ],
    links: [
      { rel: "canonical", href: "https://sparrowx.net/security" },
      { rel: "alternate", hrefLang: "en", href: "https://sparrowx.net/security" },
      { rel: "alternate", hrefLang: "x-default", href: "https://sparrowx.net/security" },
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
              name: "Enterprise Data Security & Sovereignty Guarantee — SparrowX",
              url: "https://sparrowx.net/security",
              inLanguage: "en",
              description:
                "Zero-Knowledge encryption, zero 3rd-party data selling, hypervisor-level KVM isolation, and automated self-healing disaster recovery at SparrowX Technologies.",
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
  const { resolvedTheme } = useDashboardTheme(true);
  return (
    <div className="spx-dash-root min-h-dvh overflow-x-clip" data-dash-theme={resolvedTheme}>
      <SparrowxLegalCenter initialTab="security" />
      <BackgroundEngineToaster />
    </div>
  );
}
