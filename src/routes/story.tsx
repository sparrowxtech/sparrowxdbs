import { createFileRoute } from "@tanstack/react-router";
import { SparrowxStoryPage } from "@/components/SparrowxStoryPage";
import { BackgroundEngineToaster } from "@/components/BackgroundEngineToaster";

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
      { property: "og:title", content: "Our Story: Built in the Dark, Made for Builders Like You — SparrowX" },
      {
        property: "og:description",
        content:
          "No investors. No shortcuts. How SparrowX was engineered from the ground up across India, Singapore, and Sydney for builders who deserve radical honesty.",
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "https://sparrowx.net/story" },
      { property: "og:image", content: "https://sparrowx.net/logos/sparrowx-network.jpg" },
      { property: "og:image:alt", content: "SparrowX — Built in the Dark, Made for Builders Like You" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Our Story: Built in the Dark — SparrowX" },
      {
        name: "twitter:description",
        content:
          "Born at 3:14 AM with zero outside funding: radically honest cloud and server infrastructure across India, Singapore, and Sydney.",
      },
      { name: "twitter:image", content: "https://sparrowx.net/logos/sparrowx-network.jpg" },
      { name: "twitter:image:alt", content: "SparrowX Sovereign Cloud Mission & Story" },
    ],
    links: [
      { rel: "canonical", href: "https://sparrowx.net/story" },
      { rel: "icon", href: "/logos/sparrowx-network.png", type: "image/png" },
      { rel: "shortcut icon", href: "/logos/sparrowx-network.png" },
      { rel: "apple-touch-icon", href: "/logos/sparrowx-network.png" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "AboutPage",
          "name": "Our Story: Built in the Dark, Made for Builders Like You",
          "url": "https://sparrowx.net/story",
          "description":
            "Born at 3:14 AM with zero outside funding: radically honest, security-first cloud and server infrastructure spanning India, Singapore, and Sydney.",
          "publisher": {
            "@type": "Organization",
            "name": "SparrowX Technologies",
            "url": "https://sparrowx.net",
            "logo": "https://sparrowx.net/logos/sparrowx-main.jpg",
          },
        }),
      },
    ],
  }),
  component: SparrowxStoryRoute,
});

function SparrowxStoryRoute() {
  return (
    <>
      <SparrowxStoryPage />
      <BackgroundEngineToaster />
    </>
  );
}
