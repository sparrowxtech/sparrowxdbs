import { createFileRoute } from "@tanstack/react-router";
import { Mail, MapPin, Clock, Shield, Building2 } from "lucide-react";
import { ContactSection } from "@/services/platform/components/landing/ContactSection";
import { SparrowxFooter } from "@/services/platform/components/SparrowxFooter";
import { buildMasterHref } from "@/services/platform/lib/routing";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";

export const Route = createFileRoute("/contact")({
  head: () => ({
    meta: [
      { title: "Contact SparrowX Technologies — Engineering Support & Inquiries" },
      {
        name: "description",
        content:
          "Contact SparrowX Technologies for cloud infrastructure support, managed PostgreSQL inquiries, billing questions, privacy requests, and security disclosures.",
      },
      {
        name: "keywords",
        content:
          "contact sparrowx, sparrowx support, cloud infrastructure support india, sparrowx email, security disclosure contact",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "SparrowX" },
      { property: "og:title", content: "Contact SparrowX Technologies" },
      {
        property: "og:description",
        content:
          "Reach SparrowX engineering support, billing, privacy, and security teams directly via email, WhatsApp, or our contact form.",
      },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "en_US" },
      { property: "og:url", content: "https://sparrowx.net/contact" },
      { property: "og:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "1024" },
      { property: "og:image:height", content: "1024" },
      { property: "og:image:alt", content: "Contact SparrowX Technologies" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Contact SparrowX Technologies" },
      {
        name: "twitter:description",
        content:
          "Direct engineering support, billing, privacy, and security contact channels for SparrowX Technologies.",
      },
      { name: "twitter:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { name: "twitter:image:alt", content: "Contact SparrowX Technologies" },
    ],
    links: [
      { rel: "canonical", href: "https://sparrowx.net/contact" },
      { rel: "alternate", hrefLang: "en", href: "https://sparrowx.net/contact" },
      { rel: "alternate", hrefLang: "x-default", href: "https://sparrowx.net/contact" },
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
              "@type": "ContactPage",
              name: "Contact SparrowX Technologies",
              url: "https://sparrowx.net/contact",
              inLanguage: "en",
              description:
                "Contact page for SparrowX Technologies engineering support, billing, privacy, and security disclosures.",
            },
            {
              "@type": "Organization",
              name: "SparrowX Technologies",
              url: "https://sparrowx.net/",
              email: "support@sparrowx.net",
              telephone: "+91-90250-56678",
              areaServed: ["IN", "Global"],
              contactPoint: [
                {
                  "@type": "ContactPoint",
                  email: "support@sparrowx.net",
                  contactType: "customer support",
                  availableLanguage: ["English"],
                },
                {
                  "@type": "ContactPoint",
                  email: "privacy@sparrowx.net",
                  contactType: "privacy",
                  availableLanguage: ["English"],
                },
                {
                  "@type": "ContactPoint",
                  email: "security@sparrowx.net",
                  contactType: "security",
                  availableLanguage: ["English"],
                },
              ],
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
                { "@type": "ListItem", position: 2, name: "Contact", item: "https://sparrowx.net/contact" },
              ],
            },
          ],
        }),
      },
    ],
  }),
  component: ContactRoute,
});

function ContactRoute() {
  const { resolvedTheme } = useDashboardTheme(true);
  const masterHomeHref = buildMasterHref("/");

  return (
    <div
      data-dash-theme={resolvedTheme}
      className="spx-dash-root min-h-dvh overflow-x-clip bg-[#05060A] text-[#F4F6FA] flex flex-col font-sans antialiased"
    >
      <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#05060A]/90 backdrop-blur-md pt-safe">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a href={masterHomeHref} className="flex items-center gap-2.5 shrink-0">
            <img
              src="/sparrowx-logo.png"
              alt="SparrowX Technologies Logo"
              width={28}
              height={28}
              className="size-7 object-contain shrink-0"
            />
            <span className="font-display font-bold text-[13px] tracking-[0.14em] text-white uppercase">
              SPARROWX
            </span>
          </a>

          <nav aria-label="Contact page navigation" className="hidden sm:flex items-center gap-5 text-xs font-medium text-zinc-400">
            <a href={masterHomeHref} className="hover:text-white transition-colors">
              Home
            </a>
            <a href={buildMasterHref("/guides")} className="hover:text-white transition-colors">
              Guides
            </a>
            <a href={buildMasterHref("/docs")} className="hover:text-white transition-colors">
              Docs
            </a>
            <a href={buildMasterHref("/privacy")} className="hover:text-white transition-colors">
              Privacy
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <DashboardThemeToggle compact />
            <a
              href={masterHomeHref}
              className="px-3 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-200 transition-colors whitespace-nowrap"
            >
              Back to Home
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full">
        <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-12 pb-6 space-y-4">
          <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
            SparrowX Technologies · Support &amp; Inquiries
          </p>
          <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-white">
            Contact SparrowX
          </h1>
          <p className="text-sm sm:text-base text-zinc-400 max-w-2xl leading-relaxed">
            Reach our engineering, billing, privacy, and security teams directly. Whether you are evaluating
            Mumbai cloud infrastructure, troubleshooting a PostgreSQL cluster, or submitting a privacy
            request, we reply from real engineers.
          </p>
        </section>

        <ContactSection />

        <section className="border-t border-white/[0.08] bg-[#06070C] px-4 sm:px-6 py-12">
          <div className="max-w-7xl mx-auto space-y-6">
            <div className="space-y-1">
              <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                Organization Details
              </p>
              <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                Business &amp; Support Directory
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-white/[0.08] bg-[#0A0D14] p-5 space-y-2">
                <Building2 className="size-4 text-[#FFA14A]" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-white">Publisher &amp; Operator</h3>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  SparrowX Technologies<br />
                  Primary Hub: <span className="font-mono text-zinc-300">sparrowx.net</span>
                </p>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#0A0D14] p-5 space-y-2">
                <MapPin className="size-4 text-sky-400" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-white">Infrastructure Region</h3>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Mumbai, Maharashtra, India (IN · BOM)<br />
                  Serving developers across India &amp; globally.
                </p>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#0A0D14] p-5 space-y-2">
                <Clock className="size-4 text-emerald-400" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-white">Response Targets</h3>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Engineering &amp; Support: within 4 hours<br />
                  Privacy &amp; Data Requests: within 7 business days
                </p>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#0A0D14] p-5 space-y-2">
                <Mail className="size-4 text-violet-400" aria-hidden="true" />
                <h3 className="text-sm font-semibold text-white">Dedicated Mailboxes</h3>
                <ul className="space-y-1 text-xs font-mono text-zinc-300">
                  <li>
                    <a href="mailto:support@sparrowx.net" className="hover:text-white underline decoration-white/20">
                      support@sparrowx.net
                    </a>
                  </li>
                  <li>
                    <a href="mailto:billing@sparrowx.net" className="hover:text-white underline decoration-white/20">
                      billing@sparrowx.net
                    </a>
                  </li>
                  <li>
                    <a href="mailto:privacy@sparrowx.net" className="hover:text-white underline decoration-white/20">
                      privacy@sparrowx.net
                    </a>
                  </li>
                  <li className="flex items-center gap-1.5">
                    <Shield className="size-3 text-emerald-400" aria-hidden="true" />
                    <a href="mailto:security@sparrowx.net" className="hover:text-white underline decoration-white/20">
                      security@sparrowx.net
                    </a>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>
      </main>

      <SparrowxFooter />
    </div>
  );
}
