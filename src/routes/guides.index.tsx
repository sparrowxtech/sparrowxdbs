import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ArrowRight, Clock, Search } from "lucide-react";
import {
  ENGINEERING_GUIDES,
  GUIDE_CATEGORIES,
  type GuideCategory,
} from "@/services/platform/lib/guides-catalog";
import { buildMasterHref } from "@/services/platform/lib/routing";
import { SparrowxFooter } from "@/services/platform/components/SparrowxFooter";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";

export const Route = createFileRoute("/guides/")({
  head: () => ({
    meta: [
      { title: "Engineering Guides & Tutorials — SparrowX Technologies" },
      {
        name: "description",
        content:
          "In-depth technical guides on PostgreSQL 16 tuning, PgBouncer pooling, pgvector RAG, Linux eBPF/XDP DDoS mitigation, WireGuard origin cloaking, Ubuntu 24.04 hardening, PaperMC, FiveM, and Discord bots.",
      },
      {
        name: "keywords",
        content:
          "sparrowx engineering guides, postgresql 16 guide, pgbouncer pooling, ebpf xdp ddos, wireguard origin cloaking, ubuntu 24.04 hardening, papermc optimization, fivem tuning",
      },
      { name: "robots", content: "index, follow, max-image-preview:large, max-snippet:-1" },
      { property: "og:site_name", content: "SparrowX" },
      { property: "og:title", content: "Engineering Guides & Tutorials — SparrowX" },
      {
        property: "og:description",
        content:
          "Original production engineering guides covering PostgreSQL, Linux security, low-latency India networking, zero-knowledge encryption, and game servers.",
      },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "en_US" },
      { property: "og:url", content: "https://sparrowx.net/guides" },
      { property: "og:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "1024" },
      { property: "og:image:height", content: "1024" },
      { property: "og:image:alt", content: "SparrowX Engineering Guides" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Engineering Guides & Tutorials — SparrowX" },
      {
        name: "twitter:description",
        content:
          "15 practical tutorials on PostgreSQL, Linux networking, security hardening, and high-tickrate game servers.",
      },
      { name: "twitter:image", content: "https://sparrowx.net/logos/sparrowx-main.jpg" },
      { name: "twitter:image:alt", content: "SparrowX Engineering Guides" },
    ],
    links: [
      { rel: "canonical", href: "https://sparrowx.net/guides" },
      { rel: "alternate", hrefLang: "en", href: "https://sparrowx.net/guides" },
      { rel: "alternate", hrefLang: "x-default", href: "https://sparrowx.net/guides" },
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
              "@type": "CollectionPage",
              name: "Engineering Guides & Tutorials — SparrowX",
              url: "https://sparrowx.net/guides",
              inLanguage: "en",
              description:
                "Practical engineering guides on databases, Linux networking, security hardening, cloud deployments, and game servers.",
            },
            {
              "@type": "ItemList",
              itemListElement: ENGINEERING_GUIDES.map((g, idx) => ({
                "@type": "ListItem",
                position: idx + 1,
                name: g.title,
                url: `https://sparrowx.net/guides/${g.slug}`,
              })),
            },
            {
              "@type": "BreadcrumbList",
              itemListElement: [
                { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
                { "@type": "ListItem", position: 2, name: "Engineering Guides", item: "https://sparrowx.net/guides" },
              ],
            },
          ],
        }),
      },
    ],
  }),
  component: GuidesIndexPage,
});

function GuidesIndexPage() {
  const { resolvedTheme } = useDashboardTheme(true);
  const masterHomeHref = buildMasterHref("/");
  const [selectedCategory, setSelectedCategory] = useState<"All" | GuideCategory>("All");
  const [query, setQuery] = useState("");

  const filteredGuides = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ENGINEERING_GUIDES.filter((guide) => {
      if (selectedCategory !== "All" && guide.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        guide.title.toLowerCase().includes(q) ||
        guide.description.toLowerCase().includes(q) ||
        guide.category.toLowerCase().includes(q) ||
        guide.keywords.some((kw) => kw.toLowerCase().includes(q))
      );
    });
  }, [selectedCategory, query]);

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

          <nav aria-label="Guides navigation" className="hidden sm:flex items-center gap-5 text-xs font-medium text-zinc-400">
            <a href={masterHomeHref} className="hover:text-white transition-colors">
              Home
            </a>
            <a href={buildMasterHref("/guides")} className="text-white">
              Guides
            </a>
            <a href={buildMasterHref("/docs")} className="hover:text-white transition-colors">
              Docs
            </a>
            <a href={buildMasterHref("/contact")} className="hover:text-white transition-colors">
              Contact
            </a>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <DashboardThemeToggle compact />
            <a
              href={buildMasterHref("/docs")}
              className="px-3 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-200 transition-colors whitespace-nowrap"
            >
              Docs Hub
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-10">
        <div className="space-y-4 max-w-3xl">
          <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
            SparrowX Engineering Knowledgebase
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-white">
            Engineering Guides &amp; Tutorials
          </h1>
          <p className="text-sm sm:text-base text-zinc-400 leading-relaxed">
            Practical, production-tested guides written by SparrowX engineers covering PostgreSQL 16
            performance, PgBouncer pooling, pgvector RAG, eBPF/XDP DDoS mitigation, WireGuard origin
            cloaking, Ubuntu 24.04 server hardening, low-latency India networking, and game server tuning.
          </p>
        </div>

        {/* Search & Category Filter */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-y border-white/[0.08] py-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter guides by category">
            {(["All", ...GUIDE_CATEGORIES] as const).map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? "bg-[#FFA14A] text-black font-semibold"
                      : "bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white border border-white/10"
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="size-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search guides (e.g. Postgres, XDP)"
              aria-label="Search engineering guides"
              className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg bg-[#0A0D14] border border-white/15 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-white/40"
            />
          </div>
        </div>

        {/* Guide Grid (All 15 guides rendered in SSR HTML by default) */}
        {filteredGuides.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#0A0D14] p-10 text-center space-y-3">
            <p className="text-sm text-zinc-300">No engineering guides matched your search.</p>
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setSelectedCategory("All");
              }}
              className="px-4 py-2 rounded-lg bg-white text-black text-xs font-semibold cursor-pointer"
            >
              Show all {ENGINEERING_GUIDES.length} guides
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredGuides.map((guide) => (
              <a
                key={guide.slug}
                href={`/guides/${guide.slug}`}
                className="group rounded-2xl border border-white/10 bg-[#0A0D14] hover:border-white/25 p-6 flex flex-col justify-between gap-5 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-zinc-400">
                    <span className="text-[#FFA14A]">{guide.category}</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="size-3" aria-hidden="true" />
                      {guide.readTimeMinutes} min read
                    </span>
                  </div>
                  <h2 className="text-lg font-bold text-white leading-snug group-hover:text-[#FFA14A] transition-colors">
                    {guide.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
                    {guide.description}
                  </p>
                </div>

                <div className="pt-4 border-t border-white/[0.06] flex items-center justify-between text-xs">
                  <span className="font-mono text-zinc-500">Updated {guide.updatedAt}</span>
                  <span className="inline-flex items-center gap-1 font-medium text-zinc-200 group-hover:text-white">
                    Read guide
                    <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                  </span>
                </div>
              </a>
            ))}
          </div>
        )}

        {/* Editorial Standards Section */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#0A0D14] p-6 sm:p-8 space-y-3">
          <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
            Editorial Standards
          </p>
          <h2 className="text-lg sm:text-xl font-bold text-white">
            Written From Real Production Operations
          </h2>
          <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed max-w-3xl">
            Every article in the SparrowX Engineering Guides library is authored and reviewed by our
            infrastructure engineers based on real Linux, PostgreSQL, networking, and game hosting
            operations in Mumbai, India. Configuration snippets are tested before publication, and
            guides are updated as upstream software releases evolve. Spotted an issue or want a new
            topic covered?{" "}
            <a href={buildMasterHref("/contact")} className="text-[#FFA14A] hover:underline">
              Contact our engineering team
            </a>
            .
          </p>
        </section>
      </main>

      <SparrowxFooter />
    </div>
  );
}
