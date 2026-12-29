import { describe, expect, it } from "vitest";
import {
  buildHostRobotsTxt,
  buildHostSitemapXml,
  buildNoIndexHead,
  buildRouteHeadFromProfile,
  isRetiredSeoRequest,
  MASTER_FAQ_ITEMS,
  resolveCanonicalSubdomainRedirect,
  resolveCanonicalUrlForRequest,
  resolveSeoProfileForHost,
  SEO_PROFILES,
} from "@/services/platform/lib/seo-profiles";
import { IAAS_ONLY_REVIEW_MODE } from "@/services/security/lib/compliance-mode";

describe("Zero-Collision Multi-Subdomain SEO Architecture", () => {
  it("maps every production subdomain to its dedicated isolated SEO profile", () => {
    expect(resolveSeoProfileForHost("sparrowx.net").key).toBe("master");
    expect(resolveSeoProfileForHost("www.sparrowx.net").key).toBe("master");
    expect(resolveSeoProfileForHost("db.sparrowx.net").key).toBe("db");
    expect(resolveSeoProfileForHost("file.sparrowx.net").key).toBe("drop");
    expect(resolveSeoProfileForHost("infra.sparrowx.net").key).toBe("infra");
  });

  it("ensures every profile has a unique canonical URL and unique title", () => {
    const profiles = Object.values(SEO_PROFILES);
    const canonicals = new Set(profiles.map((p) => p.canonicalUrl));
    const titles = new Set(profiles.map((p) => p.title));
    expect(canonicals.size).toBe(profiles.length);
    expect(titles.size).toBe(profiles.length);
  });

  it("keeps sparrowx.net master brand-focused without colliding with product keywords", () => {
    const masterKeywords = SEO_PROFILES.master.keywords.toLowerCase();
    expect(masterKeywords).toContain("sparrowx");
    expect(masterKeywords).not.toContain("website security scanner");
    expect(masterKeywords).not.toContain("fivem");
    expect(masterKeywords).not.toContain("managed postgresql");
    expect(masterKeywords).not.toContain("offline password generator");
    expect(masterKeywords).not.toContain("encrypted file transfer");

    expect(SEO_PROFILES.db.canonicalUrl).toBe("https://db.sparrowx.net/");
    expect(SEO_PROFILES.game.canonicalUrl).toBe("https://sparrowx.net/game");
    expect(SEO_PROFILES.game.keywords.toLowerCase()).toContain("game hosting");
  });

  it("generates single-host sitemaps with zero cross-subdomain or duplicate-path pollution", () => {
    const masterSitemap = buildHostSitemapXml("sparrowx.net");
    expect(masterSitemap).toContain("https://sparrowx.net/");
    if (IAAS_ONLY_REVIEW_MODE) {
      expect(masterSitemap).not.toContain("https://sparrowx.net/game");
    } else {
      expect(masterSitemap).toContain("https://sparrowx.net/game");
    }
    expect(masterSitemap).not.toContain("https://sec.sparrowx.net/");
    expect(masterSitemap).not.toContain("https://db.sparrowx.net/");
    expect(masterSitemap).not.toContain("https://sparrowx.net/shield");
    expect(masterSitemap).not.toContain("https://sparrowx.net/db");
    expect(masterSitemap).not.toContain("https://game.sparrowx.net/");

    const dbSitemap = buildHostSitemapXml("db.sparrowx.net");
    expect(dbSitemap).toContain("https://db.sparrowx.net/");
    expect(dbSitemap).not.toContain("https://sparrowx.net/");
  });

  it("generates host-specific robots.txt blocking duplicate subdomain paths on sparrowx.net", () => {
    const masterRobots = buildHostRobotsTxt("sparrowx.net");
    expect(masterRobots).toContain("Disallow: /db");
    expect(masterRobots).toContain("Disallow: /drop");
    expect(masterRobots).toContain("Disallow: /infra");
    expect(masterRobots).toContain("Sitemap: https://sparrowx.net/sitemap.xml");

    const dbRobots = buildHostRobotsTxt("db.sparrowx.net");
    expect(dbRobots).toContain("Sitemap: https://db.sparrowx.net/sitemap.xml");
  });

  it("resolves HTTP 301 redirects for legacy path mirrors on sparrowx.net and www canonicalization", () => {
    expect(resolveCanonicalSubdomainRedirect("sparrowx.net", "/db", "?tab=sql")).toBe(
      "https://db.sparrowx.net/?tab=sql",
    );
    expect(resolveCanonicalSubdomainRedirect("sparrowx.net", "/drop", "")).toBe(
      "https://file.sparrowx.net/",
    );
    expect(resolveCanonicalSubdomainRedirect("sparrowx.net", "/infra", "")).toBe(
      "https://infra.sparrowx.net/",
    );
    expect(resolveCanonicalSubdomainRedirect("sparrowx.net", "/infra/configure", "?plan=vps-1")).toBe(
      "https://infra.sparrowx.net/infra/configure?plan=vps-1",
    );
    expect(resolveCanonicalSubdomainRedirect("sparrowx.net", "/deploy", "")).toBe(
      "https://deploy.sparrowx.net/",
    );
    expect(resolveCanonicalSubdomainRedirect("sparrowx.net", "/gateway", "")).toBe(
      "https://api.sparrowx.net/",
    );
    // Strict cross-subdomain leak protection
    expect(resolveCanonicalSubdomainRedirect("db.sparrowx.net", "/infra", "")).toBe(
      "https://infra.sparrowx.net/",
    );
    expect(resolveCanonicalSubdomainRedirect("db.sparrowx.net", "/story", "")).toBe(
      "https://sparrowx.net/story",
    );
    expect(resolveCanonicalSubdomainRedirect("api.sparrowx.net", "/db", "")).toBe(
      "https://db.sparrowx.net/",
    );
    // Canonical subdomain root self-duplicate collapse & game/trailing-slash normalization
    expect(resolveCanonicalSubdomainRedirect("db.sparrowx.net", "/db", "?tab=sql")).toBe(
      "https://db.sparrowx.net/?tab=sql",
    );
    expect(resolveCanonicalSubdomainRedirect("infra.sparrowx.net", "/infra", "")).toBe(
      "https://infra.sparrowx.net/",
    );
    expect(resolveCanonicalSubdomainRedirect("file.sparrowx.net", "/drop", "")).toBe(
      "https://file.sparrowx.net/",
    );
    expect(resolveCanonicalSubdomainRedirect("deploy.sparrowx.net", "/deploy", "")).toBe(
      "https://deploy.sparrowx.net/",
    );
    expect(resolveCanonicalSubdomainRedirect("api.sparrowx.net", "/gateway", "")).toBe(
      "https://api.sparrowx.net/",
    );
    expect(resolveCanonicalSubdomainRedirect("game.sparrowx.net", "/", "")).toBe(
      "https://sparrowx.net/game",
    );
    expect(resolveCanonicalSubdomainRedirect("game.dash.sparrowx.net", "/", "")).toBe(
      "https://sparrowx.net/game/dashboard",
    );
    expect(resolveCanonicalSubdomainRedirect("sparrowx.net", "/story/", "")).toBe(
      "https://sparrowx.net/story",
    );
    expect(resolveCanonicalSubdomainRedirect("sparrowx.net", "/docs/", "")).toBe(
      "https://sparrowx.net/docs",
    );
    expect(resolveCanonicalSubdomainRedirect("infra.sparrowx.net", "/infra/configure/", "")).toBe(
      "https://infra.sparrowx.net/infra/configure",
    );
    expect(resolveCanonicalSubdomainRedirect("infra.sparrowx.net", "/infra/configure", "")).toBeNull();
    expect(resolveCanonicalSubdomainRedirect("www.sparrowx.net", "/game", "")).toBe(
      "https://sparrowx.net/game",
    );
    expect(resolveCanonicalSubdomainRedirect("db.sparrowx.net", "/", "")).toBeNull();
    expect(resolveCanonicalSubdomainRedirect("localhost", "/db", "")).toBeNull();
  });

  it("classifies retired hosts/paths for 410 Gone and resolves query-stripped HTTP canonicals", () => {
    expect(isRetiredSeoRequest("sec.sparrowx.net", "/")).toBe(true);
    expect(isRetiredSeoRequest("password.sparrowx.net", "/")).toBe(true);
    expect(isRetiredSeoRequest("sparrowx.net", "/shield")).toBe(true);
    expect(isRetiredSeoRequest("sparrowx.net", "/keys")).toBe(true);
    expect(isRetiredSeoRequest("sparrowx.net", "/ai")).toBe(true);
    expect(isRetiredSeoRequest("sparrowx.net", "/dpdp")).toBe(true);
    expect(isRetiredSeoRequest("ingest.sec.sparrowx.net", "/")).toBe(false);
    expect(isRetiredSeoRequest("sparrowx.net", "/")).toBe(false);
    expect(isRetiredSeoRequest("infra.sparrowx.net", "/")).toBe(false);
    expect(isRetiredSeoRequest("netsec.sparrowx.net", "/")).toBe(false);

    expect(resolveCanonicalUrlForRequest("sparrowx.net", "/")).toBe("https://sparrowx.net/");
    expect(resolveCanonicalUrlForRequest("sparrowx.net", "/story")).toBe("https://sparrowx.net/story");
    expect(resolveCanonicalUrlForRequest("sparrowx.net", "/docs")).toBe("https://sparrowx.net/docs");
    expect(resolveCanonicalUrlForRequest("infra.sparrowx.net", "/infra/configure")).toBe(
      IAAS_ONLY_REVIEW_MODE ? null : "https://infra.sparrowx.net/infra/configure",
    );
    expect(resolveCanonicalUrlForRequest("db.sparrowx.net", "/")).toBe("https://db.sparrowx.net/");
    expect(resolveCanonicalUrlForRequest("sparrowx.net", "/billing")).toBeNull();
    expect(resolveCanonicalUrlForRequest("sparrowx.net", "/login")).toBeNull();
    expect(resolveCanonicalUrlForRequest("sparrowx.net", "/game/dashboard")).toBeNull();
    expect(resolveCanonicalUrlForRequest("sparrowx.net", "/api/health")).toBeNull();
  });

  it("builds valid TanStack Router head objects with canonical and JSON-LD", () => {
    const head = buildRouteHeadFromProfile(SEO_PROFILES.db);
    expect(head.links.find((l) => l.rel === "canonical")?.href).toBe("https://db.sparrowx.net/");
    expect(head.scripts[0]?.type).toBe("application/ld+json");
    expect(head.scripts[0]?.children).toContain("SparrowX");
  });

  it("provides dedicated FAQPage, BreadcrumbList, unique descriptions, and zero banned vendor terms for every service profile", () => {
    const profiles = Object.values(SEO_PROFILES);
    const descriptions = new Set(profiles.map((p) => p.description));
    expect(descriptions.size).toBe(profiles.length);

    const masterGraph = (SEO_PROFILES.master.jsonLd as { "@graph": Array<Record<string, unknown>> })["@graph"];
    const org = masterGraph.find((n) => n["@type"] === "Organization") as {
      hasOfferCatalog?: { itemListElement?: unknown[] };
    };
    expect(org.hasOfferCatalog?.itemListElement?.length).toBe(IAAS_ONLY_REVIEW_MODE ? 5 : 7);

    for (const profile of profiles) {
      const serialized = JSON.stringify(profile).toLowerCase();
      expect(serialized).not.toContain("gemini");
      expect(serialized).not.toContain("gamesec");
      expect(serialized).not.toContain("proxmox");
      expect(serialized).not.toContain("hetzner");
      expect(serialized).not.toContain("sparrowx shield");
      expect(serialized).not.toContain("sparrowx keys");
      expect(serialized).not.toMatch(/(?<![a-z0-9-])sec\.sparrowx\.net/);
      expect(serialized).not.toMatch(/(?<![a-z0-9-])password\.sparrowx\.net/);

      if (profile.key !== "master") {
        const graph = (profile.jsonLd as { "@graph"?: Array<Record<string, unknown>> })["@graph"] ?? [];
        const types = graph.map((n) => n["@type"]);
        expect(types, `${profile.key} missing FAQPage`).toContain("FAQPage");
        expect(types, `${profile.key} missing BreadcrumbList`).toContain("BreadcrumbList");
      }
    }

    const faqText = JSON.stringify(MASTER_FAQ_ITEMS).toLowerCase();
    expect(faqText).not.toContain("sparrowx shield");
    expect(faqText).not.toContain("sparrowx keys");
    expect(faqText).toContain("mumbai");

    const infraText = JSON.stringify(SEO_PROFILES.infra).toLowerCase();
    expect(infraText).toContain("mumbai");
    expect(infraText).toContain("india");
    expect(infraText).not.toContain("singapore");
    expect(infraText).not.toContain("sydney");

    // Clean non-redirecting master sitemap & subdomain sitemaps
    const masterSitemap = buildHostSitemapXml("sparrowx.net");
    expect(masterSitemap).toContain("https://sparrowx.net/docs");
    if (IAAS_ONLY_REVIEW_MODE) {
      expect(masterSitemap).not.toContain("https://sparrowx.net/free-hosting");
    } else {
      expect(masterSitemap).toContain("https://sparrowx.net/free-hosting");
    }
    for (const redirectingDocSlug of ["db", "infra", "game", "drop", "api", "errors"]) {
      expect(masterSitemap).not.toContain(`https://sparrowx.net/docs/${redirectingDocSlug}`);
    }
    expect(buildHostSitemapXml("infra.sparrowx.net")).toContain("https://infra.sparrowx.net/infra/configure");
    expect(buildHostSitemapXml("netsec.sparrowx.net")).toContain("https://netsec.sparrowx.net/docs");

    // Private route helper strictly emits noindex, nofollow
    const noIndex = buildNoIndexHead("Sign In — SparrowX", "Private login page");
    const robotsMeta = noIndex.meta.find((m) => "name" in m && m.name === "robots");
    expect(robotsMeta && "content" in robotsMeta ? robotsMeta.content : "").toContain("noindex");
    expect(robotsMeta && "content" in robotsMeta ? robotsMeta.content : "").toContain("nofollow");
  });

  it("escapes XML special characters in every subdomain sitemap and blocks private /billing & /errors routes", () => {
    const hosts = [
      "sparrowx.net",
      "infra.sparrowx.net",
      "db.sparrowx.net",
      "file.sparrowx.net",
      "api.sparrowx.net",
      "netsec.sparrowx.net",
      "deploy.sparrowx.net",
    ];
    for (const host of hosts) {
      const xml = buildHostSitemapXml(host);
      // Must never contain raw unescaped ampersands (breaks Google Search Console XML parsing)
      expect(xml, `${host} sitemap contains unescaped '&'`).not.toMatch(/&(?!(?:amp|lt|gt|quot|apos);)/);
      expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
      expect(xml).toContain("</urlset>");

      const robots = buildHostRobotsTxt(host);
      expect(robots).toContain("Disallow: /billing");
      expect(robots).toContain("Disallow: /errors");
    }
  });

  it("emits accurate real asset dimensions for og:image metadata instead of hardcoded 1200x630", () => {
    const masterHead = buildRouteHeadFromProfile(SEO_PROFILES.master);
    expect(
      masterHead.meta.find((m) => "property" in m && m.property === "og:image:width"),
    ).toMatchObject({ content: "1024" });
    expect(
      masterHead.meta.find((m) => "property" in m && m.property === "og:image:height"),
    ).toMatchObject({ content: "1024" });

    const infraHead = buildRouteHeadFromProfile(SEO_PROFILES.infra);
    expect(
      infraHead.meta.find((m) => "property" in m && m.property === "og:image:width"),
    ).toMatchObject({ content: "800" });
    expect(
      infraHead.meta.find((m) => "property" in m && m.property === "og:image:height"),
    ).toMatchObject({ content: "800" });

    const netsecHead = buildRouteHeadFromProfile(SEO_PROFILES.netsec);
    expect(
      netsecHead.meta.find((m) => "property" in m && m.property === "og:image:width"),
    ).toMatchObject({ content: "256" });
    expect(
      netsecHead.meta.find((m) => "property" in m && m.property === "og:image:height"),
    ).toMatchObject({ content: "256" });
  });
});
