import { createFileRoute } from "@tanstack/react-router";
import { ArrowRight, BookOpen, ShieldAlert } from "lucide-react";
import { SERVICE_DOC_LIST } from "@/lib/service-docs";
import { buildMasterHref } from "@/lib/routing";
import { SparrowxFooter } from "@/components/SparrowxFooter";
import { RowieEmoji } from "@/components/SparrowxMascot";
import { IAAS_ONLY_REVIEW_MODE } from "@/lib/compliance-mode";

export const Route = createFileRoute("/docs/")({
  head: () => ({
    meta: [
      { title: "SparrowX Documentation Hub — Dedicated Guides Per Service" },
      {
        name: "description",
        content: IAAS_ONLY_REVIEW_MODE
          ? "Dedicated technical documentation, quickstarts, SDKs, and setup guides for SparrowX Cloud DB, Cloud Infra (IaaS), Shield WAF, Drop Vault, Offline Keys, and API Gateway."
          : "Dedicated technical documentation, quickstarts, SDKs, and setup guides for SparrowX Cloud DB, Cloud Infra, Shield WAF, Game Hosting, Drop Vault, Offline Keys, and API Gateway.",
      },
      {
        name: "keywords",
        content: IAAS_ONLY_REVIEW_MODE
          ? "sparrowx docs, sparrowx documentation, postgresql setup guide, vps ssh guide, edge waf setup, iaas cloud docs, sparrowx api sdk"
          : "sparrowx docs, sparrowx documentation, postgresql setup guide, vps ssh guide, edge waf setup, game hosting docs, sparrowx api sdk",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "SparrowX Docs" },
      { property: "og:title", content: "SparrowX Documentation Hub — Dedicated Guides Per Service" },
      {
        property: "og:description",
        content:
          "Quickstarts, CLI references, SDK snippets, and architecture guides for every SparrowX cloud and security platform.",
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "https://sparrowx.net/docs" },
      { property: "og:image", content: "https://sparrowx.net/logos/sparrowx-main.png" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "SparrowX Documentation Hub" },
      {
        name: "twitter:description",
        content: "Official quickstarts, SDK guides, and troubleshooting references for every SparrowX service.",
      },
    ],
    links: [
      { rel: "canonical", href: "https://sparrowx.net/docs" },
      { rel: "icon", href: "/sparrowx-logo.png", type: "image/png" },
      { rel: "shortcut icon", href: "/sparrowx-logo.png" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "CollectionPage",
              name: "SparrowX Documentation Hub",
              url: "https://sparrowx.net/docs",
              description: IAAS_ONLY_REVIEW_MODE
                ? "Official per-service developer documentation for SparrowX Infrastructure as a Service (IaaS), managed PostgreSQL, DDoS security, and zero-knowledge utilities."
                : "Official per-service developer documentation for SparrowX cloud infrastructure, managed PostgreSQL, DDoS security, game hosting, and zero-knowledge utilities.",
            },
            {
              "@type": "ItemList",
              itemListElement: SERVICE_DOC_LIST.map((doc, idx) => ({
                "@type": "ListItem",
                position: idx + 1,
                name: `${doc.name} Documentation`,
                url: `https://sparrowx.net/docs/${doc.id}`,
              })),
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
  component: DocsHubPage,
});

function DocsHubPage() {
  const masterHomeHref = buildMasterHref("/");
  return (
    <div className="min-h-screen bg-[#05060A] text-white flex flex-col">
      <header className="sticky top-0 z-20 border-b border-white/10 bg-[#05060A]/90 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <a href={masterHomeHref} className="flex items-center gap-2.5 font-bold text-sm text-white hover:opacity-90">
              <img src="/logos/sparrowx-main.png" alt="SparrowX" width={28} height={28} className="size-7 object-contain" />
              <span>SparrowX</span>
            </a>
            <span className="text-zinc-600">/</span>
            <span className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-zinc-300">
              <BookOpen className="size-3.5 text-sky-400" />
              Documentation Hub
            </span>
          </div>
          <a
            href={masterHomeHref}
            className="px-3 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-200 transition-colors"
          >
            ← Back to SparrowX
          </a>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-12 space-y-10">
        <div className="space-y-3 max-w-2xl">
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-sky-400">
            Dedicated Per-Service Documentation
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight inline-flex flex-wrap items-center gap-2.5">
            <span>SparrowX Platform Documentation</span>
            <RowieEmoji
              pose="coding"
              size="lg"
              prompt="Help me find quickstart documentation for SparrowX services"
              title="Ask Rowie Docs Helper"
            />
          </h1>
          <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
            Every SparrowX platform has its own isolated documentation portal — pick a service below for quickstarts, CLI guides, SDK examples, and deployment references.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {SERVICE_DOC_LIST.map((doc) => (
            <a
              key={doc.id}
              href={`/docs/${doc.id}`}
              className="group rounded-2xl border border-white/10 bg-[#0A0D14] hover:border-white/25 p-6 flex flex-col justify-between gap-5 transition-all"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <img src={doc.logo} alt={doc.name} width={32} height={32} className="size-8 object-contain" />
                    <h2 className="font-semibold text-base text-white">{doc.name}</h2>
                  </div>
                  <span className={`px-2 py-0.5 rounded border text-[10px] font-mono ${doc.badgeClass}`}>
                    /docs/{doc.id}
                  </span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">{doc.tagline}</p>
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-white/10 text-xs">
                <span className="font-mono text-zinc-500">{doc.domain}</span>
                <span className={`inline-flex items-center gap-1 font-medium group-hover:translate-x-0.5 transition-transform ${doc.accentClass}`}>
                  Read Docs <ArrowRight className="size-3.5" />
                </span>
              </div>
            </a>
          ))}

          <a
            href="/docs/errors"
            className="group rounded-2xl border border-white/10 bg-[#0A0D14] hover:border-white/25 p-6 flex flex-col justify-between gap-5 transition-all"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="size-8 rounded-lg bg-amber-500/15 border border-amber-400/30 grid place-items-center text-amber-300">
                    <ShieldAlert className="size-4" />
                  </div>
                  <h2 className="font-semibold text-base text-white">Error Reference</h2>
                </div>
                <span className="px-2 py-0.5 rounded border border-amber-400/30 bg-amber-500/10 text-[10px] font-mono text-amber-300">
                  /docs/errors
                </span>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Searchable error code knowledgebase, HTTP/SSL diagnostics, and step-by-step troubleshooting across all services.
              </p>
            </div>
            <div className="flex items-center justify-between pt-3 border-t border-white/10 text-xs">
              <span className="font-mono text-zinc-500">Knowledgebase</span>
              <span className="inline-flex items-center gap-1 font-medium text-amber-300 group-hover:translate-x-0.5 transition-transform">
                Browse Codes <ArrowRight className="size-3.5" />
              </span>
            </div>
          </a>
        </div>
      </main>

      <SparrowxFooter />
    </div>
  );
}
