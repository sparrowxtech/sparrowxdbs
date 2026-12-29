import { createFileRoute } from "@tanstack/react-router";
import { ArrowUpRight, Mail, MessageCircle, Shield, FileText } from "lucide-react";
import { buildMasterHref } from "@/services/platform/lib/routing";
import { SparrowxFooter } from "@/services/platform/components/SparrowxFooter";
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
      { title: "Support & Documentation — SparrowX" },
      {
        name: "description",
        content:
          "Official SparrowX documentation hub and engineering support channels. Reach our team via email, WhatsApp, Discord, or contact form, and access security and policy guides.",
      },
      {
        name: "keywords",
        content:
          "sparrowx docs, sparrowx support, sparrowx engineering help, cloud vps support, managed postgres support, sparrowx contact",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "SparrowX" },
      { property: "og:title", content: "Support & Documentation — SparrowX" },
      {
        property: "og:description",
        content:
          "Official SparrowX documentation hub and direct engineering support channels via email, WhatsApp, Discord, and contact form.",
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
      { name: "twitter:title", content: "Support & Documentation — SparrowX" },
      {
        name: "twitter:description",
        content:
          "Reach SparrowX engineering directly via email, WhatsApp, Discord, or the contact form, and review security and policy docs.",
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
              name: "Support & Documentation — SparrowX",
              url: "https://sparrowx.net/docs",
              inLanguage: "en",
              description:
                "Official SparrowX documentation hub and engineering support channels.",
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
                { "@type": "ListItem", position: 2, name: "Support & Documentation", item: "https://sparrowx.net/docs" },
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
      value: "sparrowx.net/#contact",
      href: buildMasterHref("/#contact"),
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
    { label: "Terms of Service", href: buildMasterHref("/terms") },
    { label: "Refund Policy", href: buildMasterHref("/refund") },
    { label: "Data Security", href: buildMasterHref("/security") },
  ];

  return (
    <div className="min-h-screen bg-[#06070A] text-white flex flex-col">
      <header className="sticky top-0 z-20 border-b border-white/10 bg-[#06070A]/90 backdrop-blur-md">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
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
          <a
            href={masterHomeHref}
            className="px-3 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-200 transition-colors"
          >
            Back to Home
          </a>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-14 sm:py-20 space-y-10">
        <div className="space-y-3 max-w-2xl">
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
            Support &amp; Documentation
          </h1>
          <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
            Our documentation is being rewritten from scratch. While we publish the new guides,
            reach our team directly through any channel below.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
