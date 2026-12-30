import { createFileRoute } from "@tanstack/react-router";
import { ArrowRight, ArrowUpRight, Mail, MessageCircle, Shield, FileText } from "lucide-react";
import { buildMasterHref } from "@/services/platform/lib/routing";
import { SparrowxFooter } from "@/services/platform/components/SparrowxFooter";
import { SERVICE_DOC_LIST } from "@/services/platform/lib/service-docs";
import { ENGINEERING_GUIDES } from "@/services/platform/lib/guides-catalog";
import {
  buildWhatsAppSupportUrl,
  DISCORD_SUPPORT_URL,
  WHATSAPP_SUPPORT_DISPLAY,
} from "@/services/support/lib/whatsapp-support";
import { SPARROWX_INSTAGRAM_URL } from "@/services/platform/lib/seo-profiles";
import { IAAS_ONLY_REVIEW_MODE } from "@/services/security/lib/compliance-mode";

export const Route = createFileRoute("/docs/")({
  head: () => ({
    meta: [
      { title: "Documentation & Engineering Support Hub — SparrowX" },
      {
        name: "description",
        content:
          "Official SparrowX documentation hub with quickstart guides for Cloud DB (PostgreSQL 16 & PgBouncer), Cloud Infra (KVM VPS/VDS), Game Hosting, Drop Vault, and API Gateway, plus direct engineering support channels.",
      },
      {
        name: "keywords",
        content:
          "sparrowx docs, sparrowx documentation, postgresql 16 quickstart, pgbouncer pooling, cloud vps docs, api gateway docs, sparrowx support",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "SparrowX" },
      { property: "og:title", content: "Documentation & Support Hub — SparrowX" },
      {
        property: "og:description",
        content:
          "Quickstart documentation for every SparrowX platform, featured engineering guides, and direct support channels.",
      },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "en_US" },
      { property: "og:url", content: "https://sparrowx.net/docs" },
      { property: "og:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "1024" },
      { property: "og:image:height", content: "1024" },
      { property: "og:image:alt", content: "SparrowX Support & Documentation Hub" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Documentation & Support Hub — SparrowX" },
      {
        name: "twitter:description",
        content:
          "Quickstart references, connection string guides, engineering tutorials, and direct support from SparrowX.",
      },
      { name: "twitter:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { name: "twitter:image:alt", content: "SparrowX Support & Documentation Hub" },
    ],
    links: [
      { rel: "canonical", href: "https://sparrowx.net/docs" },
      { rel: "alternate", hrefLang: "en", href: "https://sparrowx.net/docs" },
      { rel: "alternate", hrefLang: "x-default", href: "https://sparrowx.net/docs" },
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
              name: "Documentation & Engineering Support Hub — SparrowX",
              url: "https://sparrowx.net/docs",
              inLanguage: "en",
              description:
                "Official SparrowX documentation hub with platform quickstarts, code examples, engineering guides, and direct support channels.",
              publisher: {
                "@type": "Organization",
                name: "SparrowX Technologies",
                url: "https://sparrowx.net/",
                contactPoint: {
                  "@type": "ContactPoint",
                  email: "support@sparrowx.net",
                  telephone: "+91-90250-56678",
                  contactType: "customer service",
                  availableLanguage: ["English"],
                },
              },
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
                { "@type": "ListItem", position: 2, name: "Documentation", item: "https://sparrowx.net/docs" },
              ],
            },
          ],
        }),
      },
    ],
  }),
  component: DocsSupportPage,
});

function DocsSupportPage() {
  const masterHomeHref = buildMasterHref("/");
  const whatsAppUrl = buildWhatsAppSupportUrl(
    "Hi SparrowX Support, I need help with my account or infrastructure.",
  );

  const supportChannels = [
    {
      label: "General Support",
      value: "support@sparrowx.net",
      href: "mailto:support@sparrowx.net",
      icon: Mail,
      external: false,
    },
    {
      label: "Engineering / Founder",
      value: "founder@sparrowx.net",
      href: "mailto:founder@sparrowx.net",
      icon: Mail,
      external: false,
    },
    {
      label: "Security & Abuse",
      value: "security@sparrowx.net",
      href: "mailto:security@sparrowx.net",
      icon: Shield,
      external: false,
    },
    {
      label: "WhatsApp Support",
      value: WHATSAPP_SUPPORT_DISPLAY,
      href: whatsAppUrl,
      icon: MessageCircle,
      external: true,
    },
    {
      label: "Contact Form",
      value: "sparrowx.net/contact",
      href: buildMasterHref("/contact"),
      icon: FileText,
      external: false,
    },
    {
      label: "Instagram",
      value: "@sparrowxsec",
      href: SPARROWX_INSTAGRAM_URL,
      icon: ArrowUpRight,
      external: true,
    },
    ...(!IAAS_ONLY_REVIEW_MODE
      ? [
          {
            label: "Discord Support Desk",
            value: "discord.gg/JutnArETVD",
            href: DISCORD_SUPPORT_URL,
            icon: ArrowUpRight,
            external: true,
          },
        ]
      : []),
  ];

  const policyLinks = [
    { label: "Privacy Policy", href: buildMasterHref("/privacy") },
    { label: "Terms of Service", href: buildMasterHref("/terms") },
    { label: "Refund Policy", href: buildMasterHref("/refund") },
    { label: "Data Security", href: buildMasterHref("/security") },
    { label: "Contact", href: buildMasterHref("/contact") },
  ];

  const featuredGuides = ENGINEERING_GUIDES.slice(0, 6);

  return (
    <div className="min-h-screen bg-[#06070A] text-white flex flex-col">
      <header className="sticky top-0 z-20 border-b border-white/10 bg-[#06070A]/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a
            href={masterHomeHref}
            className="flex items-center gap-2.5 font-bold text-sm text-white hover:opacity-90"
          >
            <img
              src="/sparrowx-logo.png"
              alt="SparrowX"
              width={28}
              height={28}
              className="size-7 object-contain"
            />
            <span className="font-display tracking-[0.14em] uppercase text-[13px]">
              SparrowX
            </span>
          </a>
          <nav aria-label="Docs header navigation" className="hidden sm:flex items-center gap-5 text-xs font-medium text-zinc-400">
            <a href={masterHomeHref} className="hover:text-white transition-colors">
              Home
            </a>
            <a href={buildMasterHref("/guides")} className="hover:text-white transition-colors">
              Guides
            </a>
            <a href={buildMasterHref("/contact")} className="hover:text-white transition-colors">
              Contact
            </a>
            <a href={buildMasterHref("/privacy")} className="hover:text-white transition-colors">
              Privacy
            </a>
          </nav>
          <a
            href={masterHomeHref}
            className="px-3 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-200 transition-colors"
          >
            Back to Home
          </a>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-14">
        {/* Hero */}
        <section className="space-y-4 max-w-3xl">
          <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
            Platform Documentation &amp; Quickstarts
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-white">
            Documentation &amp; Engineering Support
          </h1>
          <p className="text-sm sm:text-base text-zinc-300 leading-relaxed">
            Reference documentation for deploying, connecting, and operating SparrowX Cloud DB,
            Cloud Infra, Game Hosting, Drop File Vault, and API Gateway. Every quickstart below
            reflects real production endpoints, ports, and security defaults.
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            {SERVICE_DOC_LIST.map((doc) => (
              <a
                key={doc.id}
                href={`#doc-${doc.id}`}
                className="px-3 py-1.5 rounded-lg border border-white/10 bg-[#0A0D14] hover:border-white/25 text-xs font-medium text-zinc-200 transition-colors"
              >
                {doc.name.replace("SparrowX ", "")}
              </a>
            ))}
            <a
              href="#support-channels"
              className="px-3 py-1.5 rounded-lg border border-white/10 bg-[#0A0D14] hover:border-white/25 text-xs font-medium text-zinc-200 transition-colors"
            >
              Support Channels
            </a>
          </div>
        </section>

        {/* Full Quickstart Reference Sections rendered directly from SERVICE_DOCS */}
        <section className="space-y-10" aria-label="Service Quickstart Documentation">
          {SERVICE_DOC_LIST.map((doc) => (
            <article
              key={doc.id}
              id={`doc-${doc.id}`}
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#0A0D14] p-6 sm:p-8 space-y-6"
            >
              <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/[0.08] pb-5">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={doc.logo}
                    alt={doc.name}
                    width={36}
                    height={36}
                    className="size-9 object-contain shrink-0 rounded-lg border border-white/10 bg-black p-1"
                  />
                  <div className="min-w-0">
                    <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                      {doc.name}
                    </h2>
                    <p className="text-xs sm:text-sm text-zinc-400">{doc.tagline}</p>
                  </div>
                </div>
                <span className="font-mono text-xs text-zinc-400 shrink-0">{doc.domain}</span>
              </header>

              <div className="space-y-6">
                {doc.sections.map((sec) => (
                  <div key={sec.id} className="space-y-3">
                    <h3 className="text-base sm:text-lg font-semibold text-white">
                      {sec.title}
                    </h3>
                    <p className="text-sm text-zinc-300 leading-relaxed">{sec.summary}</p>
                    {sec.bullets && sec.bullets.length > 0 && (
                      <ul className="list-disc pl-5 space-y-1.5 text-sm text-zinc-400 leading-relaxed">
                        {sec.bullets.map((bullet, idx) => (
                          <li key={idx}>{bullet}</li>
                        ))}
                      </ul>
                    )}
                    {sec.code && (
                      <div className="rounded-xl border border-white/10 bg-[#05060A] overflow-hidden">
                        <div className="px-4 py-2 border-b border-white/10 bg-white/[0.02] font-mono text-[11px] text-zinc-400">
                          {sec.code.label}
                        </div>
                        <pre className="p-4 text-xs font-mono text-zinc-200 overflow-x-auto leading-relaxed">
                          <code>{sec.code.snippet}</code>
                        </pre>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </article>
          ))}
        </section>

        {/* Featured Engineering Guides */}
        <section className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-1">
              <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
                Deep Dives &amp; Tutorials
              </p>
              <h2 className="text-2xl font-bold text-white tracking-tight">
                Featured Engineering Guides
              </h2>
            </div>
            <a
              href={buildMasterHref("/guides")}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#FFA14A] hover:underline"
            >
              <span>Browse all {ENGINEERING_GUIDES.length} guides</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </a>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {featuredGuides.map((guide) => (
              <a
                key={guide.slug}
                href={`/guides/${guide.slug}`}
                className="group rounded-xl border border-white/10 bg-[#0A0D14] hover:border-white/25 p-5 space-y-2.5 transition-colors"
              >
                <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
                  <span className="text-[#FFA14A]">{guide.category}</span>
                  <span>{guide.readTimeMinutes} min</span>
                </div>
                <h3 className="text-sm font-bold text-white leading-snug group-hover:text-[#FFA14A] transition-colors">
                  {guide.title}
                </h3>
                <p className="text-xs text-zinc-400 leading-relaxed">{guide.description}</p>
              </a>
            ))}
          </div>
        </section>

        {/* Direct Engineering Support Channels */}
        <section id="support-channels" className="scroll-mt-24 space-y-5">
          <div className="space-y-1">
            <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
              Direct Engineering Help
            </p>
            <h2 className="text-2xl font-bold text-white tracking-tight">
              Support Channels
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {supportChannels.map((item) => {
              const Icon = item.icon;
              return (
                <a
                  key={item.label}
                  href={item.href}
                  target={item.external ? "_blank" : undefined}
                  rel={item.external ? "noopener noreferrer" : undefined}
                  className="group rounded-xl border border-white/10 bg-[#0A0D14] hover:border-white/25 px-5 py-4 flex items-center justify-between gap-4 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="size-9 rounded-lg border border-white/10 bg-white/[0.04] grid place-items-center text-zinc-300 group-hover:text-white shrink-0">
                      <Icon className="size-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white truncate">{item.label}</div>
                      <div className="text-xs font-mono text-zinc-400 truncate">{item.value}</div>
                    </div>
                  </div>
                  <ArrowUpRight
                    className="size-4 text-zinc-500 group-hover:text-white shrink-0 transition-colors"
                    aria-hidden="true"
                  />
                </a>
              );
            })}
          </div>
        </section>

        <div className="pt-6 border-t border-white/10 flex flex-wrap items-center gap-5 text-xs text-zinc-400">
          <span className="text-zinc-500">Policies:</span>
          {policyLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="hover:text-white transition-colors underline underline-offset-4 decoration-white/20"
            >
              {link.label}
            </a>
          ))}
        </div>
      </main>

      <SparrowxFooter />
    </div>
  );
}
