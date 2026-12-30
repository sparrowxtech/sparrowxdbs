import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Clock, Copy } from "lucide-react";
import {
  ENGINEERING_GUIDES,
  getGuideBySlug,
  getRelatedGuides,
  type GuideCodeBlock,
} from "@/services/platform/lib/guides-catalog";
import { buildMasterHref } from "@/services/platform/lib/routing";
import { SparrowxFooter } from "@/services/platform/components/SparrowxFooter";
import { useDashboardTheme } from "@/services/platform/lib/dashboard-theme";
import { DashboardThemeToggle } from "@/components/ui/DashboardThemeToggle";

export const Route = createFileRoute("/guides/$slug")({
  head: ({ params }) => {
    const guide = getGuideBySlug(params.slug);
    const canonical = guide
      ? `https://sparrowx.net/guides/${guide.slug}`
      : "https://sparrowx.net/guides";
    const title = guide
      ? `${guide.title} — SparrowX Guides`
      : "Guide Not Found — SparrowX Engineering Guides";
    const description = guide
      ? guide.description
      : "Browse all practical engineering guides from SparrowX Technologies.";
    const ogImage = "https://sparrowx.net/logos/sparrowx-main.jpg";

    return {
      meta: [
        { title },
        { name: "description", content: description },
        {
          name: "keywords",
          content: guide
            ? guide.keywords.join(", ")
            : "sparrowx guides, engineering tutorials",
        },
        {
          name: "robots",
          content: guide
            ? "index, follow, max-image-preview:large, max-snippet:-1"
            : "noindex, follow",
        },
        { property: "og:site_name", content: "SparrowX" },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "article" },
        { property: "og:locale", content: "en_US" },
        { property: "og:url", content: canonical },
        { property: "og:image", content: ogImage },
        { property: "og:image:type", content: "image/jpeg" },
        { property: "og:image:width", content: "1024" },
        { property: "og:image:height", content: "1024" },
        { property: "og:image:alt", content: title },
        ...(guide
          ? [
              { property: "article:published_time", content: `${guide.publishedAt}T00:00:00Z` },
              { property: "article:modified_time", content: `${guide.updatedAt}T00:00:00Z` },
            ]
          : []),
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: description },
        { name: "twitter:image", content: ogImage },
        { name: "twitter:image:alt", content: title },
      ],
      links: [
        { rel: "canonical", href: canonical },
        { rel: "alternate", hrefLang: "en", href: canonical },
        { rel: "alternate", hrefLang: "x-default", href: canonical },
        { rel: "icon", href: "/sparrowx-logo.png", type: "image/png" },
        { rel: "shortcut icon", href: "/sparrowx-logo.png" },
        { rel: "apple-touch-icon", href: "/sparrowx-logo.png" },
      ],
      scripts: [
        {
          type: "application/ld+json",
          children: JSON.stringify({
            "@context": "https://schema.org",
            "@graph": guide
              ? [
                  {
                    "@type": "TechArticle",
                    headline: guide.title,
                    description: guide.description,
                    url: canonical,
                    image: ogImage,
                    inLanguage: "en",
                    datePublished: `${guide.publishedAt}T00:00:00Z`,
                    dateModified: `${guide.updatedAt}T00:00:00Z`,
                    author: {
                      "@type": "Organization",
                      name: guide.author,
                      url: "https://sparrowx.net/",
                    },
                    publisher: {
                      "@type": "Organization",
                      name: "SparrowX Technologies",
                      url: "https://sparrowx.net/",
                    },
                  },
                  {
                    "@type": "FAQPage",
                    mainEntity: guide.faqs.map((f) => ({
                      "@type": "Question",
                      name: f.question,
                      acceptedAnswer: {
                        "@type": "Answer",
                        text: f.answer,
                      },
                    })),
                  },
                  {
                    "@type": "BreadcrumbList",
                    itemListElement: [
                      { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
                      { "@type": "ListItem", position: 2, name: "Guides", item: "https://sparrowx.net/guides" },
                      { "@type": "ListItem", position: 3, name: guide.title, item: canonical },
                    ],
                  },
                ]
              : [
                  {
                    "@type": "WebPage",
                    name: "Guide Not Found — SparrowX",
                    url: "https://sparrowx.net/guides",
                  },
                ],
          }),
        },
      ],
    };
  },
  component: GuideDetailPage,
});

function CopyableCodeBlock({ code }: { code: GuideCodeBlock }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(code.snippet)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => {});
  };

  return (
    <div className="rounded-xl border border-white/10 bg-[#05060A] overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-white/10 bg-white/[0.02]">
        <span className="font-mono text-[11px] text-zinc-400 truncate">{code.label}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 text-[11px] font-mono text-zinc-400 hover:text-white shrink-0 cursor-pointer"
        >
          {copied ? (
            <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
          ) : (
            <Copy className="size-3.5" aria-hidden="true" />
          )}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className="p-4 text-xs font-mono text-zinc-200 overflow-x-auto leading-relaxed">
        <code>{code.snippet}</code>
      </pre>
    </div>
  );
}

function GuideDetailPage() {
  const { slug } = Route.useParams();
  const { resolvedTheme } = useDashboardTheme(true);
  const masterHomeHref = buildMasterHref("/");
  const guide = getGuideBySlug(slug);

  if (!guide) {
    return (
      <div
        data-dash-theme={resolvedTheme}
        className="spx-dash-root min-h-dvh overflow-x-clip bg-[#05060A] text-[#F4F6FA] flex flex-col font-sans antialiased"
      >
        <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#05060A]/90 backdrop-blur-md">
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
            <a
              href={buildMasterHref("/guides")}
              className="px-3 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-200"
            >
              All Guides
            </a>
          </div>
        </header>

        <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-16 space-y-8">
          <div className="space-y-3">
            <p className="font-mono text-xs uppercase tracking-wider text-zinc-400">
              Guide Not Found
            </p>
            <h1 className="text-3xl font-bold text-white">We could not find that guide.</h1>
            <p className="text-sm text-zinc-400">
              The article URL may have moved or been mistyped. Explore our active engineering guides below.
            </p>
            <a
              href={buildMasterHref("/guides")}
              className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-zinc-200"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              Back to all guides
            </a>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {ENGINEERING_GUIDES.slice(0, 4).map((item) => (
              <a
                key={item.slug}
                href={`/guides/${item.slug}`}
                className="rounded-xl border border-white/10 bg-[#0A0D14] hover:border-white/25 p-5 space-y-2 transition-colors"
              >
                <div className="text-[11px] font-mono text-[#FFA14A]">{item.category}</div>
                <div className="text-sm font-semibold text-white">{item.title}</div>
              </a>
            ))}
          </div>
        </main>

        <SparrowxFooter />
      </div>
    );
  }

  const related = getRelatedGuides(guide);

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

          <nav aria-label="Article navigation" className="hidden sm:flex items-center gap-5 text-xs font-medium text-zinc-400">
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
              href={buildMasterHref("/guides")}
              className="px-3 py-1.5 rounded-lg border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-200 transition-colors whitespace-nowrap"
            >
              All Guides
            </a>
          </div>
        </div>
      </header>

      <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-14 grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-10 items-start">
        {/* Sticky Table of Contents */}
        <aside className="hidden lg:block sticky top-24 space-y-5">
          <div className="rounded-xl border border-white/10 bg-[#0A0D14] p-4 space-y-2.5">
            <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500 px-2">
              On This Page
            </p>
            <nav aria-label="Table of contents" className="space-y-1">
              {guide.sections.map((sec) => (
                <a
                  key={sec.id}
                  href={`#${sec.id}`}
                  className="block px-2 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white hover:bg-white/5 transition-colors leading-snug"
                >
                  {sec.heading}
                </a>
              ))}
              {guide.faqs.length > 0 && (
                <a
                  href="#faq"
                  className="block px-2 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white hover:bg-white/5 transition-colors leading-snug"
                >
                  Frequently Asked Questions
                </a>
              )}
            </nav>
          </div>

          <a
            href={buildMasterHref("/guides")}
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#0A0D14] hover:border-white/25 px-4 py-3 text-xs font-medium text-zinc-300 hover:text-white transition-colors"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            <span>Back to all guides</span>
          </a>
        </aside>

        {/* Main Article */}
        <article className="min-w-0 space-y-10 max-w-3xl">
          {/* Breadcrumb */}
          <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-xs font-mono text-zinc-400">
            <a href={masterHomeHref} className="hover:text-white">
              Home
            </a>
            <span aria-hidden="true">/</span>
            <a href={buildMasterHref("/guides")} className="hover:text-white">
              Guides
            </a>
            <span aria-hidden="true">/</span>
            <span className="text-zinc-200 truncate">{guide.category}</span>
          </nav>

          {/* Header */}
          <header className="space-y-4 border-b border-white/[0.08] pb-8">
            <p className="font-mono text-xs uppercase tracking-wider text-[#FFA14A]">
              {guide.category}
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white leading-tight">
              {guide.title}
            </h1>
            <p className="text-base text-zinc-300 leading-relaxed">{guide.description}</p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-mono text-zinc-400 pt-1">
              <span>By {guide.author}</span>
              <span className="inline-flex items-center gap-1.5">
                <Clock className="size-3.5" aria-hidden="true" />
                {guide.readTimeMinutes} min read
              </span>
              <span>Published {guide.publishedAt}</span>
              <span>Updated {guide.updatedAt}</span>
            </div>
          </header>

          {/* Key Takeaways */}
          <section className="rounded-2xl border border-[#FFA14A]/25 bg-[#0A0D14] p-6 space-y-3">
            <h2 className="text-sm font-mono font-bold uppercase tracking-wider text-[#FFA14A]">
              Key Takeaways
            </h2>
            <ul className="space-y-2 text-sm text-zinc-200">
              {guide.takeaways.map((point, idx) => (
                <li key={idx} className="flex items-start gap-2.5 leading-relaxed">
                  <CheckCircle2 className="size-4 text-emerald-400 shrink-0 mt-1" aria-hidden="true" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* Body Sections */}
          <div className="space-y-10">
            {guide.sections.map((sec) => (
              <section key={sec.id} id={sec.id} className="scroll-mt-24 space-y-4">
                <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                  {sec.heading}
                </h2>
                {sec.paragraphs.map((p, idx) => (
                  <p key={idx} className="text-sm sm:text-base text-zinc-300 leading-relaxed">
                    {p}
                  </p>
                ))}
                {sec.bullets && sec.bullets.length > 0 && (
                  <ul className="list-disc pl-5 space-y-2 text-sm sm:text-base text-zinc-300 leading-relaxed">
                    {sec.bullets.map((b, idx) => (
                      <li key={idx}>{b}</li>
                    ))}
                  </ul>
                )}
                {sec.code && <CopyableCodeBlock code={sec.code} />}
              </section>
            ))}
          </div>

          {/* FAQ Section */}
          {guide.faqs.length > 0 && (
            <section id="faq" className="scroll-mt-24 pt-8 border-t border-white/[0.08] space-y-5">
              <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                Frequently Asked Questions
              </h2>
              <div className="space-y-4">
                {guide.faqs.map((faq, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-white/10 bg-[#0A0D14] p-5 space-y-2"
                  >
                    <h3 className="text-sm sm:text-base font-semibold text-white">{faq.question}</h3>
                    <p className="text-sm text-zinc-300 leading-relaxed">{faq.answer}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Author & Editorial Card */}
          <section className="rounded-2xl border border-white/10 bg-[#0A0D14] p-6 space-y-2">
            <div className="flex items-center gap-3">
              <img
                src="/sparrowx-logo.png"
                alt="SparrowX Engineering"
                width={32}
                height={32}
                className="size-8 object-contain shrink-0"
              />
              <div>
                <h2 className="text-sm font-bold text-white">{guide.author}</h2>
                <p className="text-xs text-zinc-400">
                  Cloud infrastructure, managed PostgreSQL, Linux networking &amp; security team
                </p>
              </div>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed pt-1">
              Every guide is reviewed against production configurations before publication. Have a
              question about applying this tutorial to your stack?{" "}
              <a href={buildMasterHref("/contact")} className="text-[#FFA14A] hover:underline">
                Reach out to our team
              </a>
              .
            </p>
          </section>

          {/* Related Guides */}
          {related.length > 0 && (
            <section className="pt-8 border-t border-white/[0.08] space-y-5">
              <h2 className="text-lg font-bold text-white">Related Engineering Guides</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {related.map((rel) => (
                  <a
                    key={rel.slug}
                    href={`/guides/${rel.slug}`}
                    className="group rounded-xl border border-white/10 bg-[#0A0D14] hover:border-white/25 p-4 flex flex-col justify-between gap-3 transition-colors"
                  >
                    <div className="space-y-1.5">
                      <span className="text-[11px] font-mono text-[#FFA14A]">{rel.category}</span>
                      <h3 className="text-sm font-semibold text-white leading-snug group-hover:text-[#FFA14A] transition-colors">
                        {rel.title}
                      </h3>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs text-zinc-400 group-hover:text-white">
                      Read
                      <ArrowRight className="size-3" aria-hidden="true" />
                    </span>
                  </a>
                ))}
              </div>
            </section>
          )}
        </article>
      </div>

      <SparrowxFooter />
    </div>
  );
}
