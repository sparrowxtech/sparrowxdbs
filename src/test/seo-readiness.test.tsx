import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildHostRobotsTxt,
  buildRouteHeadFromProfile,
  MASTER_FAQ_ITEMS,
  SEO_PROFILES,
  SPARROWX_DISCORD_URL,
  SPARROWX_INSTAGRAM_URL,
  SPARROWX_OFFICIAL_SOCIALS,
  SPARROWX_WHATSAPP_URL,
} from "@/services/platform/lib/seo-profiles";
import { handleLiveEdgeWaf, upsertDomainWafPolicy } from "@/services/security/server/edge-waf.server";
import { IAAS_ONLY_REVIEW_MODE } from "@/services/security/lib/compliance-mode";

describe("SparrowX SEO, AI Search Readiness & Security Metadata", () => {
  it("builds complete head metadata with canonical, hreflang, preload, OG, Twitter, freshness, and JSON-LD", () => {
    const head = buildRouteHeadFromProfile(SEO_PROFILES.master);

    expect(head.meta.some((m) => "name" in m && m.name === "description" && Boolean(m.content))).toBe(true);
    expect(head.meta.some((m) => "name" in m && m.name === "robots" && String(m.content).includes("index"))).toBe(true);
    expect(head.meta.some((m) => "property" in m && m.property === "og:image")).toBe(true);
    expect(head.meta.some((m) => "property" in m && m.property === "article:modified_time")).toBe(true);
    expect(head.meta.some((m) => "name" in m && m.name === "twitter:card")).toBe(true);

    expect(head.links.some((l) => l.rel === "canonical" && l.href === "https://sparrowx.net/")).toBe(true);
    expect(head.links.some((l) => l.rel === "alternate" && "hrefLang" in l && l.hrefLang === "en")).toBe(true);
    expect(head.links.some((l) => l.rel === "alternate" && "hrefLang" in l && l.hrefLang === "x-default")).toBe(true);
    expect(head.links.some((l) => l.rel === "preload")).toBe(true);

    const ld = JSON.parse(head.scripts[0]!.children as string) as { "@graph": Array<Record<string, unknown>> };
    const types = ld["@graph"].map((node) => node["@type"]);
    expect(types).toContain("Organization");
    expect(types).toContain("WebSite");
    expect(types).toContain("FAQPage");

    const org = ld["@graph"].find((n) => n["@type"] === "Organization")!;
    if (IAAS_ONLY_REVIEW_MODE) {
      expect(org.sameAs).toEqual([SPARROWX_WHATSAPP_URL, SPARROWX_INSTAGRAM_URL]);
      expect(SPARROWX_OFFICIAL_SOCIALS).toHaveLength(2);
    } else {
      expect(org.sameAs).toEqual([SPARROWX_DISCORD_URL, SPARROWX_WHATSAPP_URL, SPARROWX_INSTAGRAM_URL]);
      expect(SPARROWX_OFFICIAL_SOCIALS).toHaveLength(3);
    }
    expect(MASTER_FAQ_ITEMS.length).toBeGreaterThanOrEqual(5);
  });

  it("welcomes Search and AI Search crawlers in robots.txt and bypasses WAF interstitial for them", async () => {
    const robots = buildHostRobotsTxt("sparrowx.net");
    expect(robots).toContain("User-agent: GPTBot");
    expect(robots).toContain("User-agent: Mediapartners-Google");
    expect(robots).toContain("User-agent: AdsBot-Google");
    expect(robots).toContain("Allow: /ads.txt");
    expect(robots).toContain("User-agent: ClaudeBot");
    expect(robots).toContain("User-agent: PerplexityBot");
    expect(robots).toContain("User-agent: OAI-SearchBot");
    expect(robots).toContain("Sitemap: https://sparrowx.net/sitemap.xml");

    upsertDomainWafPolicy({
      domain: "sparrowx.net",
      wafMode: "balanced",
      edgeCheckEnabled: true,
    });

    for (const ua of [
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
      "Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)",
      "Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
      "Mediapartners-Google",
      "AdsBot-Google (+http://www.google.com/adsbot.html)",
      "Mozilla/5.0 Chrome/120.0.0.0 Safari/537.36 Chrome-Lighthouse",
    ]) {
      const gate = await handleLiveEdgeWaf(
        new Request("https://sparrowx.net/", {
          method: "GET",
          headers: { host: "sparrowx.net", accept: "text/html", "user-agent": ua },
        }),
      );
      expect(gate.edgeStatus).toBe("ALLOW");
      expect(gate.response).toBeUndefined();
    }

    // Metadata files always bypass WAF
    for (const p of ["/ads.txt", "/robots.txt", "/sitemap.xml", "/llms.txt", "/.well-known/security.txt"]) {
      const gate = await handleLiveEdgeWaf(
        new Request(`https://sparrowx.net${p}`, {
          method: "GET",
          headers: { host: "sparrowx.net", accept: "text/plain", "user-agent": "Mozilla/5.0 Chrome/134" },
        }),
      );
      expect(gate.edgeStatus).toBe("BYPASS");
    }
  });

  it("includes valid public/llms.txt, public/.well-known/security.txt, and X-XSS-Protection header", () => {
    const llms = fs.readFileSync(path.resolve(process.cwd(), "public/llms.txt"), "utf-8");
    expect(llms).toContain("https://discord.gg/JutnArETVD");
    expect(llms).toContain("https://wa.me/919025056678");
    expect(llms).toContain("https://www.instagram.com/sparrowxsec/");
    expect(llms).toContain("Mumbai");
    expect(llms).not.toMatch(/gamesec/i);
    expect(llms).not.toMatch(/(?<![a-z0-9-])sec\.sparrowx\.net/);
    expect(llms).not.toMatch(/(?<![a-z0-9-])password\.sparrowx\.net/);
    expect(llms).not.toContain("SparrowX Shield");
    expect(llms).not.toContain("SparrowX Keys");
    expect(llms).not.toContain("ai.sparrowx.net");
    expect(llms).not.toContain("agents.sparrowx.net");
    expect(llms).not.toContain("dpdp.sparrowx.net");

    const secTxt = fs.readFileSync(
      path.resolve(process.cwd(), "public/.well-known/security.txt"),
      "utf-8",
    );
    expect(secTxt).toContain("Contact: mailto:security@sparrowx.net");
    expect(secTxt).toContain("Canonical: https://sparrowx.net/.well-known/security.txt");

    const nodeServer = fs.readFileSync(path.resolve(process.cwd(), "ovh/node-server.mjs"), "utf-8");
    // OWASP/MDN modern best practice: disable legacy buggy XSS auditor ("0") and rely on CSP
    expect(nodeServer).toContain('"X-XSS-Protection": "0"');
  });

  it("ships accurate web manifests and clean vendor-free route head metadata", () => {
    for (const relPath of ["public/site.webmanifest", "public/manifest.json"]) {
      const raw = fs.readFileSync(path.resolve(process.cwd(), relPath), "utf-8");
      const manifest = JSON.parse(raw) as {
        name: string;
        short_name: string;
        theme_color: string;
        background_color: string;
        icons: Array<{ src: string; sizes: string }>;
      };
      expect(manifest.name).toBe("SparrowX Technologies");
      expect(manifest.short_name).toBe("SparrowX");
      expect(manifest.theme_color).toBe("#090B0E");
      expect(manifest.background_color).toBe("#05060A");
      const logoIcon = manifest.icons.find((i) => i.src === "/sparrowx-logo.png");
      expect(logoIcon?.sizes).toBe("256x256");
    }

    const infraDash = fs.readFileSync(
      path.resolve(process.cwd(), "src/routes/infra.dashboard.tsx"),
      "utf-8",
    );
    expect(infraDash.toLowerCase()).not.toContain("proxmox");
    expect(infraDash).toContain("noindex, nofollow");

    for (const pubRoute of [
      "src/routes/story.tsx",
      "src/routes/security.tsx",
      "src/routes/terms.tsx",
      "src/routes/refund.tsx",
      "src/routes/docs/index.tsx",
      "src/routes/free-hosting.tsx",
      "src/routes/infra.configure.tsx",
    ]) {
      const src = fs.readFileSync(path.resolve(process.cwd(), pubRoute), "utf-8");
      expect(src, `${pubRoute} missing canonical`).toContain('rel: "canonical"');
      expect(src, `${pubRoute} missing og:image`).toContain('property: "og:image"');
      expect(src, `${pubRoute} missing og:locale`).toContain('property: "og:locale"');
      expect(src, `${pubRoute} missing twitter:image`).toContain('name: "twitter:image"');
      expect(src, `${pubRoute} missing hrefLang en`).toContain('hrefLang: "en"');
      expect(src, `${pubRoute} missing application/ld+json`).toContain("application/ld+json");
    }
  });
});
