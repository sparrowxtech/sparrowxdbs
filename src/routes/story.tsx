import { createFileRoute } from "@tanstack/react-router";
import { SparrowxStoryPage } from "@/components/SparrowxStoryPage";
import { BackgroundEngineToaster } from "@/components/BackgroundEngineToaster";
import { useDashboardTheme } from "@/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";

export const Route = createFileRoute("/story")({
  head: () => ({
    meta: [
      { title: "Our Story: Built in the Dark, Made for Builders Like You — SparrowX" },
      {
        name: "description",
        content:
          "How SparrowX started at 3:14 AM with zero outside funding—building radically honest, security-first cloud and server infrastructure across India, Singapore, and Sydney.",
      },
      {
        name: "keywords",
        content:
          "sparrowx story, built in the dark, indie cloud infrastructure, india singapore sydney servers, honest vps vds pricing, ddos protected hosting, sparrowx technologies",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "SparrowX" },
      { property: "og:title", content: "Our Story: Built in the Dark, Made for Builders Like You — SparrowX" },
      {
        property: "og:description",
        content:
          "No investors. No shortcuts. How SparrowX was engineered from the ground up across India, Singapore, and Sydney for builders who deserve radical honesty.",
      },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "en_US" },
      { property: "og:url", content: "https://sparrowx.net/story" },
      { property: "og:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "1024" },
      { property: "og:image:height", content: "1024" },
      { property: "og:image:alt", content: "SparrowX — Built in the Dark, Made for Builders Like You" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Our Story: Built in the Dark — SparrowX" },
      {
        name: "twitter:description",
        content:
          "Born at 3:14 AM with zero outside funding: radically honest cloud and server infrastructure across India, Singapore, and Sydney.",
      },
      { name: "twitter:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { name: "twitter:image:alt", content: "SparrowX — Built in the Dark, Made for Builders Like You" },
    ],
    links: [
      { rel: "canonical", href: "https://sparrowx.net/story" },
      { rel: "alternate", hrefLang: "en", href: "https://sparrowx.net/story" },
      { rel: "alternate", hrefLang: "x-default", href: "https://sparrowx.net/story" },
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
              "@type": "AboutPage",
              name: "Our Story: Built in the Dark, Made for Builders Like You",
              url: "https://sparrowx.net/story",
              inLanguage: "en",
              description:
                "Born at 3:14 AM with zero outside funding: radically honest, security-first cloud and server infrastructure spanning India, Singapore, and Sydney.",
              publisher: {
                "@type": "Organization",
                name: "SparrowX Technologies",
                url: "https://sparrowx.net/",
                logo: "https://sparrowx.net/logos/sparrowx-main.jpg",
              },
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
                { "@type": "ListItem", position: 2, name: "Our Story", item: "https://sparrowx.net/story" },
              ],
            },
          ],
        }),
      },
    ],
  }),
  component: SparrowxStoryRoute,
});

function SparrowxStoryRoute() {
  const { resolvedTheme } = useDashboardTheme(true);
  return (
    <div data-dash-theme={resolvedTheme} className="spx-dash-root relative">
      <div className="fixed bottom-4 left-4 z-50">
        <DashboardThemeToggle compact />
      </div>
      <SparrowxStoryPage />
      <BackgroundEngineToaster />
    </div>
  );
}
