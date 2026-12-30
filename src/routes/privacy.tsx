import { createFileRoute } from "@tanstack/react-router";
import { SparrowxLegalCenter } from "@/services/platform/components/SparrowxLegalCenter";
import { BackgroundEngineToaster } from "@/services/platform/components/BackgroundEngineToaster";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy & Cookie Disclosure — SparrowX Technologies" },
      {
        name: "description",
        content:
          "Official Privacy Policy and Cookie Disclosure for SparrowX Technologies covering personal data handling, essential cookies, Google AdSense advertising disclosures, opt-out choices, and user privacy rights.",
      },
      {
        name: "keywords",
        content:
          "sparrowx privacy policy, cookie disclosure, google adsense privacy, data protection, opt out personalized ads, sparrowx technologies",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "SparrowX" },
      { property: "og:title", content: "Privacy Policy & Cookie Disclosure — SparrowX Technologies" },
      {
        property: "og:description",
        content:
          "How SparrowX Technologies handles personal data, cookies, Google AdSense disclosures on free public pages, and privacy rights.",
      },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "en_US" },
      { property: "og:url", content: "https://sparrowx.net/privacy" },
      { property: "og:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "1024" },
      { property: "og:image:height", content: "1024" },
      { property: "og:image:alt", content: "SparrowX Technologies Privacy Policy" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Privacy Policy & Cookie Disclosure — SparrowX Technologies" },
      {
        name: "twitter:description",
        content:
          "Transparent data privacy practices, Google AdSense cookie disclosures, and user opt-out controls at SparrowX Technologies.",
      },
      { name: "twitter:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { name: "twitter:image:alt", content: "SparrowX Technologies Privacy Policy" },
    ],
    links: [
      { rel: "canonical", href: "https://sparrowx.net/privacy" },
      { rel: "alternate", hrefLang: "en", href: "https://sparrowx.net/privacy" },
      { rel: "alternate", hrefLang: "x-default", href: "https://sparrowx.net/privacy" },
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
              name: "Privacy Policy & Cookie Disclosure — SparrowX Technologies",
              url: "https://sparrowx.net/privacy",
              inLanguage: "en",
              description:
                "Official Privacy Policy and Cookie Disclosure covering personal data handling, Google AdSense disclosures, and user privacy rights at SparrowX Technologies.",
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
                { "@type": "ListItem", position: 2, name: "Privacy Policy", item: "https://sparrowx.net/privacy" },
              ],
            },
          ],
        }),
      },
    ],
  }),
  component: PrivacyRoute,
});

function PrivacyRoute() {
  const { resolvedTheme } = useDashboardTheme(true);
  return (
    <div data-dash-theme={resolvedTheme} className="spx-dash-root relative">
      <div className="fixed bottom-4 left-4 z-50">
        <DashboardThemeToggle compact />
      </div>
      <SparrowxLegalCenter initialTab="privacy" />
      <BackgroundEngineToaster />
    </div>
  );
}
