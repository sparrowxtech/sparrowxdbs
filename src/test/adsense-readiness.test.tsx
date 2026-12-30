import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToString } from "react-dom/server";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { shouldLoadAdSenseOnPath } from "@/services/platform/lib/adsense";
import { SparrowxLegalCenter } from "@/services/platform/components/SparrowxLegalCenter";
import { SparrowxFooter } from "@/services/platform/components/SparrowxFooter";
import { ENGINEERING_GUIDES, isValidGuideSlug } from "@/services/platform/lib/guides-catalog";
import {
  buildHostRobotsTxt,
  buildHostSitemapXml,
  resolveCanonicalUrlForRequest,
} from "@/services/platform/lib/seo-profiles";
import { resolveAutoCorrectedPath } from "@/services/platform/lib/route-autocorrect";

function countGuideWords(guide: (typeof ENGINEERING_GUIDES)[number]): number {
  const parts: string[] = [
    guide.title,
    guide.description,
    ...guide.takeaways,
    ...guide.sections.flatMap((s) => [
      s.heading,
      ...s.paragraphs,
      ...(s.bullets ?? []),
      s.code?.label ?? "",
      s.code?.snippet ?? "",
    ]),
    ...guide.faqs.flatMap((f) => [f.question, f.answer]),
  ];
  return parts
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;
}

describe("Google AdSense Policy & Content Readiness", () => {
  it("gates adsbygoogle.js strictly to approved public content and free-service routes", () => {
    // Approved publisher content routes
    for (const allowed of [
      "/",
      "/guides",
      "/guides/",
      "/guides/postgresql-16-performance-tuning-guide",
      "/docs",
      "/free-hosting",
      "/game",
      "/story",
      "/drop",
      "/guides?utm_source=test",
    ]) {
      expect(shouldLoadAdSenseOnPath(allowed), `expected allowed: ${allowed}`).toBe(true);
    }

    // Prohibited non-content, auth, billing, error, legal, API, and dashboard routes
    for (const blocked of [
      "/login",
      "/billing",
      "/errors",
      "/privacy",
      "/terms",
      "/refund",
      "/security",
      "/contact",
      "/game/dashboard",
      "/game/panel-launch",
      "/infra/dashboard",
      "/deploy",
      "/deploy/new",
      "/deployments",
      "/domains",
      "/usage",
      "/projects/123",
      "/f/abc",
      "/api/health",
      "/rest/v1/users",
    ]) {
      expect(shouldLoadAdSenseOnPath(blocked), `expected blocked: ${blocked}`).toBe(false);
    }
  });

  it("renders mandatory Google AdSense cookie disclosures and opt-out links in Privacy Policy", () => {
    render(<SparrowxLegalCenter initialTab="privacy" />);

    expect(
      screen.getByText(/Google AdSense, Advertising Cookies & Third-Party Vendors/i),
    ).toBeDefined();
    expect(
      screen.getByText(/Third-party vendors, including Google, use cookies to serve ads/i),
    ).toBeDefined();
    expect(
      screen.getByText(/Google's use of advertising cookies enables it and its partners/i),
    ).toBeDefined();

    const adsSettings = screen.getByRole("link", {
      name: /https:\/\/www\.google\.com\/settings\/ads/i,
    });
    expect(adsSettings.getAttribute("href")).toBe("https://www.google.com/settings/ads");

    const partnerSites = screen.getByRole("link", {
      name: /https:\/\/policies\.google\.com\/technologies\/partner-sites/i,
    });
    expect(partnerSites.getAttribute("href")).toBe(
      "https://policies.google.com/technologies/partner-sites",
    );

    const aboutAds = screen.getByRole("link", {
      name: /https:\/\/www\.aboutads\.info\/choices\//i,
    });
    expect(aboutAds.getAttribute("href")).toBe("https://www.aboutads.info/choices/");
  });

  it("updates Security copy to stay consistent with AdSense on free public pages", () => {
    render(<SparrowxLegalCenter initialTab="security" />);
    expect(screen.getByText(/Zero Third-Party Data Brokers/i)).toBeDefined();
    expect(screen.getByText(/select free public guides and free-tier pages display Google AdSense ads/i)).toBeDefined();
    expect(screen.queryByText(/zero tracking pixels or behavioral ad scripts/i)).toBeNull();
  });

  it("links Privacy Policy to /privacy, Engineering Guides to /guides, and Contact to /contact in footer", () => {
    render(<SparrowxFooter />);
    expect(screen.getByRole("link", { name: /^Privacy Policy$/i }).getAttribute("href")).toBe("/privacy");
    expect(screen.getByRole("link", { name: /^Engineering Guides$/i }).getAttribute("href")).toBe("/guides");
    expect(screen.getByRole("link", { name: /^Contact$/i }).getAttribute("href")).toBe("/contact");
  });

  it("ships 15+ substantial, unique, vendor-clean engineering guides", () => {
    expect(ENGINEERING_GUIDES.length).toBeGreaterThanOrEqual(15);

    const slugs = new Set(ENGINEERING_GUIDES.map((g) => g.slug));
    const titles = new Set(ENGINEERING_GUIDES.map((g) => g.title));
    expect(slugs.size).toBe(ENGINEERING_GUIDES.length);
    expect(titles.size).toBe(ENGINEERING_GUIDES.length);

    const bannedPatterns = [
      /proxmox/i,
      /hetzner/i,
      /gemini/i,
      /gamesec/i,
      /sparrowx shield/i,
      /sparrowx keys/i,
      /(?<![a-z0-9-])sec\.sparrowx\.net/i,
      /password\.sparrowx\.net/i,
      /ai\.sparrowx\.net/i,
      /agents\.sparrowx\.net/i,
      /dpdp\.sparrowx\.net/i,
    ];

    for (const guide of ENGINEERING_GUIDES) {
      expect(isValidGuideSlug(guide.slug)).toBe(true);
      const words = countGuideWords(guide);
      expect(words, `${guide.slug} only has ${words} words`).toBeGreaterThanOrEqual(500);
      expect(guide.sections.length).toBeGreaterThanOrEqual(3);
      expect(guide.faqs.length).toBeGreaterThanOrEqual(2);
      const raw = JSON.stringify(guide);
      for (const re of bannedPatterns) {
        expect(raw, `${guide.slug} matched banned pattern ${re}`).not.toMatch(re);
      }
    }
  });

  it("includes /privacy, /contact, /guides, and all guide slugs in sitemap, robots, canonicals, and route-autocorrect", () => {
    const sitemap = buildHostSitemapXml("sparrowx.net");
    expect(sitemap).toContain("https://sparrowx.net/privacy");
    expect(sitemap).toContain("https://sparrowx.net/contact");
    expect(sitemap).toContain("https://sparrowx.net/guides");
    for (const g of ENGINEERING_GUIDES) {
      expect(sitemap).toContain(`https://sparrowx.net/guides/${g.slug}`);
      expect(resolveCanonicalUrlForRequest("sparrowx.net", `/guides/${g.slug}`)).toBe(
        `https://sparrowx.net/guides/${g.slug}`,
      );
      expect(resolveAutoCorrectedPath(`/guides/${g.slug}`, "sparrowx.net")).toBeNull();
    }

    const robots = buildHostRobotsTxt("sparrowx.net");
    expect(robots).toContain("Allow: /privacy");
    expect(robots).toContain("Allow: /contact");
    expect(robots).toContain("Allow: /guides");

    expect(resolveAutoCorrectedPath("/privacy", "sparrowx.net")).toBeNull();
    expect(resolveAutoCorrectedPath("/contact", "sparrowx.net")).toBeNull();
    expect(resolveAutoCorrectedPath("/guides", "sparrowx.net")).toBeNull();
    expect(resolveAutoCorrectedPath("/guides/non-existent-slug", "sparrowx.net")).toBe("/guides");
  });

  it("keeps /free-hosting SSR-enabled, /docs substantive, and all new routes SEO-complete", () => {
    const freeHostingSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/free-hosting.tsx"),
      "utf-8",
    );
    expect(freeHostingSrc).not.toMatch(/\bssr:\s*false\b/);
    expect(freeHostingSrc).toContain("SparrowxFooter");

    const docsSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/docs/index.tsx"),
      "utf-8",
    );
    expect(docsSrc.toLowerCase()).not.toContain("being rewritten from scratch");
    expect(docsSrc).toContain("SERVICE_DOC_LIST");

    for (const relPath of [
      "src/routes/privacy.tsx",
      "src/routes/contact.tsx",
      "src/routes/guides.index.tsx",
      "src/routes/guides.$slug.tsx",
    ]) {
      const src = fs.readFileSync(path.resolve(process.cwd(), relPath), "utf-8");
      expect(src, `${relPath} missing canonical`).toContain('rel: "canonical"');
      expect(src, `${relPath} missing og:image`).toContain('property: "og:image"');
      expect(src, `${relPath} missing og:locale`).toContain('property: "og:locale"');
      expect(src, `${relPath} missing twitter:image`).toContain('name: "twitter:image"');
      expect(src, `${relPath} missing hrefLang en`).toContain('hrefLang: "en"');
      expect(src, `${relPath} missing application/ld+json`).toContain("application/ld+json");
    }
  });

  it("renders Privacy, Contact, Docs, Guides index, and Guide detail cleanly via SSR", async () => {
    const originalWindow = globalThis.window;
    const { Route: PrivacyRoute } = await import("@/routes/privacy");
    const { Route: ContactRoute } = await import("@/routes/contact");
    const { Route: DocsRoute } = await import("@/routes/docs/index");
    const { Route: GuidesIndexRoute } = await import("@/routes/guides.index");

    try {
      vi.stubGlobal("window", undefined);
      for (const [name, route] of [
        ["privacy", PrivacyRoute],
        ["contact", ContactRoute],
        ["docs", DocsRoute],
        ["guides", GuidesIndexRoute],
      ] as const) {
        const Comp = route.options.component;
        if (!Comp) throw new Error(`Missing component for ${name}`);
        const html = renderToString(React.createElement(Comp));
        expect(html.length, `${name} SSR output too short`).toBeGreaterThan(500);
        expect(html, `${name} SSR error`).not.toContain("Minified React error");
      }
    } finally {
      vi.stubGlobal("window", originalWindow);
    }
  });
});
