export type SeoProfileKey =
  | "master"
  | "shield"
  | "game"
  | "infra"
  | "db"
  | "drop"
  | "keys"
  | "gateway"
  | "netsec"
  | "deploy"
  | "ai"
  | "agents"
  | "dpdp";

export interface SeoProfile {
  key: SeoProfileKey;
  siteName: string;
  canonicalUrl: string;
  title: string;
  description: string;
  keywords: string;
  ogTitle: string;
  ogDescription: string;
  ogImage: string;
  ogImageAlt: string;
  twitterTitle: string;
  twitterDescription: string;
  iconHref: string;
  themeColor?: string;
  robots: string;
  jsonLd: Record<string, unknown>;
}

const LASTMOD = "2026-12-07";

export const SPARROWX_INSTAGRAM_URL = "https://www.instagram.com/sparrowxsec/";
export const SPARROWX_DISCORD_URL = "https://discord.gg/NhQT4gfhAP";
export const SPARROWX_WHATSAPP_URL = "https://wa.me/919025056678";

export const SPARROWX_OFFICIAL_SOCIALS = [
  SPARROWX_DISCORD_URL,
  SPARROWX_WHATSAPP_URL,
  SPARROWX_INSTAGRAM_URL,
] as const;

export const MASTER_FAQ_ITEMS = [
  {
    question: "What cloud and security services are included in SparrowX?",
    answer:
      "SparrowX unites 12 sovereign platforms under one account: Cloud Infra (Intel Xeon Gold & AMD Ryzen 9 9950X KVM VPS, Dedicated VDS, and RDP), Cloud DB (managed PostgreSQL 16 with live Realtime SSE and pgvector), Deploy PaaS, SparrowX Shield Edge WAF & SOC, NetSec Guard, Game Hosting (321+ eggs with Master Auto-Fix), AI & Agent Hosting, API Gateway, DPDP Compliance, Drop File Vault, and Keys.",
  },
  {
    question: "Where are SparrowX servers hosted and what currency is pricing in?",
    answer:
      "Primary Asia-Pacific compute and database nodes operate in Singapore and Sydney, Australia, backed by global edge routing. All plans are transparently priced in INR (₹) with unified APAC pricing and zero surprise bandwidth overage fees.",
  },
  {
    question: "Does SparrowX include automated error diagnostics and DDoS protection?",
    answer:
      "Yes. SparrowX Game Hosting includes a Master Auto-Fix engine covering all 321+ eggs (auto-fixing EULA, missing JARs, Java versions, port binds, dependencies, and crash recovery), SparrowX Cloud Infra includes deep VPS/VDS/RDP diagnostics and one-click auto-repair, and SparrowX Shield + NetSec provide always-on L7 WAF and L3/L4 DDoS mitigation.",
  },
  {
    question: "How can I contact SparrowX engineering support?",
    answer:
      "Reach our engineering team directly on Discord (discord.gg/NhQT4gfhAP), WhatsApp (+91 90250 56678), Instagram (@sparrowxsec), or via the direct Contact Engineering form on sparrowx.net.",
  },
  {
    question: "How does SparrowX protect user privacy and data security?",
    answer:
      "Every Cloud DB tenant receives an isolated PostgreSQL database and least-privilege role, SparrowX Drop encrypts files locally in your browser with AES-256-GCM before upload, SparrowX Keys runs 100% offline in your browser, and security disclosures are handled via security@sparrowx.net and /.well-known/security.txt.",
  },
] as const;

export const SEO_PROFILES: Record<SeoProfileKey, SeoProfile> = {
  /**
   * MASTER BRAND HUB — ONLY ranks for SparrowX brand & ecosystem queries.
   * Deliberately avoids competing with generic "security", "hosting", "database",
   * "file sharing", or "password generator" queries owned by dedicated subdomains.
   */
  master: {
    key: "master",
    siteName: "SparrowX",
    canonicalUrl: "https://sparrowx.net/",
    title: "SparrowX — Cloud Infrastructure, DDoS Security & Databases",
    description:
      "SparrowX Technologies: Sovereign cloud VPS & VDS, managed PostgreSQL databases, autonomous WAF/DDoS protection, game hosting, and encrypted tools.",
    keywords:
      "sparrowx, sparrowx.net, sparrowx technologies, sparrowx cloud, sparrowx client area, sparrowx login, sparrowx ecosystem",
    ogTitle: "SparrowX — Complete Developer Toolkit for Security, Cloud & AI Agentics",
    ogDescription:
      "All-in-one sovereign developer toolkit for security, cloud databases, REST APIs, bare-metal deployment, encrypted utilities, and AI automation.",
    ogImage: "https://sparrowx.net/logos/sparrowx-main.png",
    ogImageAlt: "SparrowX Technologies Official Platform Logo",
    twitterTitle: "SparrowX — Official Cloud & Security Ecosystem",
    twitterDescription:
      "Official hub for SparrowX Technologies products and the unified SparrowX Client Area.",
    iconHref: "/logos/sparrowx-main.png",
    themeColor: "#090B0E",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "Organization",
          "@id": "https://sparrowx.net/#organization",
          name: "SparrowX Technologies",
          alternateName: "SparrowX",
          url: "https://sparrowx.net/",
          logo: {
            "@type": "ImageObject",
            url: "https://sparrowx.net/logos/sparrowx-main.jpg",
            width: 512,
            height: 512,
            caption: "SparrowX Technologies Official Emblem",
          },
          image: "https://sparrowx.net/logos/sparrowx-main.jpg",
          description:
            "SparrowX Technologies builds 12 independent, high-performance sovereign cloud and security products across dedicated subdomains: SparrowX Shield (sec.sparrowx.net), SparrowX NetSec Guard (netsec.sparrowx.net), SparrowX Cloud Infra (infra.sparrowx.net), SparrowX Cloud DB (db.sparrowx.net), SparrowX Deploy (deploy.sparrowx.net), SparrowX Game Hosting (sparrowx.net/game), SparrowX AI (ai.sparrowx.net), SparrowX Agents (agents.sparrowx.net), SparrowX API Gateway (api.sparrowx.net), SparrowX DPDP Compliance (dpdp.sparrowx.net), SparrowX Drop (file.sparrowx.net), and SparrowX Keys (password.sparrowx.net).",
          email: "support@sparrowx.net",
          telephone: "+91-90250-56678",
          foundingDate: "2025",
          areaServed: ["IN", "SG", "AU", "DE", "Global"],
          sameAs: [...SPARROWX_OFFICIAL_SOCIALS],
          contactPoint: [
            {
              "@type": "ContactPoint",
              email: "support@sparrowx.net",
              telephone: "+91-90250-56678",
              url: SPARROWX_WHATSAPP_URL,
              contactType: "customer service",
              availableLanguage: ["English"],
            },
            {
              "@type": "ContactPoint",
              email: "security@sparrowx.net",
              url: "https://sparrowx.net/.well-known/security.txt",
              contactType: "security",
              availableLanguage: ["English"],
            },
          ],
          hasOfferCatalog: {
            "@type": "OfferCatalog",
            name: "SparrowX Product Ecosystem",
            itemListElement: [
              {
                "@type": "Offer",
                itemOffered: {
                  "@type": "SoftwareApplication",
                  name: "SparrowX Shield",
                  url: "https://sec.sparrowx.net/",
                  applicationCategory: "SecurityApplication",
                },
              },
              {
                "@type": "Offer",
                itemOffered: {
                  "@type": "Service",
                  name: "SparrowX Game Hosting",
                  url: "https://sparrowx.net/game",
                  serviceType: "Game Server Hosting",
                },
              },
              {
                "@type": "Offer",
                itemOffered: {
                  "@type": "Service",
                  name: "SparrowX Cloud Infra",
                  url: "https://infra.sparrowx.net/",
                  serviceType: "Bare Metal & KVM VPS Hosting",
                },
              },
              {
                "@type": "Offer",
                itemOffered: {
                  "@type": "SoftwareApplication",
                  name: "SparrowX Cloud DB",
                  url: "https://db.sparrowx.net/",
                  applicationCategory: "DeveloperApplication",
                },
              },
              {
                "@type": "Offer",
                itemOffered: {
                  "@type": "WebApplication",
                  name: "SparrowX Drop",
                  url: "https://file.sparrowx.net/",
                  applicationCategory: "UtilitiesApplication",
                },
              },
              {
                "@type": "Offer",
                itemOffered: {
                  "@type": "WebApplication",
                  name: "SparrowX Keys",
                  url: "https://password.sparrowx.net/",
                  applicationCategory: "SecurityApplication",
                },
              },
              {
                "@type": "Offer",
                itemOffered: {
                  "@type": "SoftwareApplication",
                  name: "SparrowX NetSec Guard",
                  url: "https://netsec.sparrowx.net/",
                  applicationCategory: "SecurityApplication",
                },
              },
              {
                "@type": "Offer",
                itemOffered: {
                  "@type": "SoftwareApplication",
                  name: "SparrowX Deploy",
                  url: "https://deploy.sparrowx.net/",
                  applicationCategory: "DeveloperApplication",
                },
              },
              {
                "@type": "Offer",
                itemOffered: {
                  "@type": "SoftwareApplication",
                  name: "SparrowX AI",
                  url: "https://ai.sparrowx.net/",
                  applicationCategory: "DeveloperApplication",
                },
              },
              {
                "@type": "Offer",
                itemOffered: {
                  "@type": "SoftwareApplication",
                  name: "SparrowX Autonomous Agents",
                  url: "https://agents.sparrowx.net/",
                  applicationCategory: "DeveloperApplication",
                },
              },
              {
                "@type": "Offer",
                itemOffered: {
                  "@type": "SoftwareApplication",
                  name: "SparrowX API Gateway",
                  url: "https://api.sparrowx.net/",
                  applicationCategory: "DeveloperApplication",
                },
              },
              {
                "@type": "Offer",
                itemOffered: {
                  "@type": "SoftwareApplication",
                  name: "SparrowX DPDP Compliance",
                  url: "https://dpdp.sparrowx.net/",
                  applicationCategory: "BusinessApplication",
                },
              },
            ],
          },
        },
        {
          "@type": "WebSite",
          "@id": "https://sparrowx.net/#website",
          url: "https://sparrowx.net/",
          name: "SparrowX",
          description: "Official SparrowX Technologies hub and unified client portal.",
          inLanguage: "en",
          publisher: { "@id": "https://sparrowx.net/#organization" },
          potentialAction: {
            "@type": "SearchAction",
            target: {
              "@type": "EntryPoint",
              urlTemplate: "https://sparrowx.net/docs?q={search_term_string}",
            },
            "query-input": "required name=search_term_string",
          },
        },
        {
          "@type": "FAQPage",
          "@id": "https://sparrowx.net/#faq",
          mainEntity: MASTER_FAQ_ITEMS.map((item) => ({
            "@type": "Question",
            name: item.question,
            acceptedAnswer: {
              "@type": "Answer",
              text: item.answer,
            },
          })),
        },
      ],
    },
  },

  /**
   * SECURITY OWNER — Exclusively owns cybersecurity, website security scanner,
   * WAF, DDoS protection, AI guardrails, and malware scanning.
   */
  shield: {
    key: "shield",
    siteName: "SparrowX Shield",
    canonicalUrl: "https://sec.sparrowx.net/",
    title: "SparrowX Shield — Website Security Scanner, Edge WAF & DDoS Protection",
    description:
      "Protect websites, APIs, and AI agents with SparrowX Shield (sec.sparrowx.net). Run a free 8-tool deep website security scan, deploy sub-millisecond Layer-7 WAF & DDoS protection, and block SQLi, XSS, and prompt injection.",
    keywords:
      "website security, website security scanner, free security scan, web application firewall, edge waf, ddos protection, cybersecurity platform, vulnerability scanner, malware scanner, ai security guardrails, prompt injection defense, ssl tls audit, sparrowx shield, sec.sparrowx.net",
    ogTitle: "SparrowX Shield — Website Security Scanner, Edge WAF & DDoS Defense",
    ogDescription:
      "Run a free 8-tool deep website security audit and deploy automated Layer-7 WAF, DDoS mitigation, and AI prompt-injection protection at sec.sparrowx.net.",
    ogImage: "https://sec.sparrowx.net/logos/sparrowx-shield.png",
    ogImageAlt: "SparrowX Shield — Website Security Scanner, Edge WAF & DDoS Protection",
    twitterTitle: "SparrowX Shield — Website Security, Edge WAF & DDoS Protection",
    twitterDescription:
      "Free deep website security scanner, Layer-7 WAF, DDoS mitigation, and real-time threat interception at sec.sparrowx.net.",
    iconHref: "/logos/sparrowx-shield.png",
    themeColor: "#F9103A",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "SoftwareApplication",
          "@id": "https://sec.sparrowx.net/#software",
          name: "SparrowX Shield — Website Security & Edge WAF",
          applicationCategory: "SecurityApplication",
          operatingSystem: "Web, Linux, NGINX, Express, Cloudflare",
          url: "https://sec.sparrowx.net/",
          image: "https://sparrowx.net/logos/sparrowx-shield.jpg",
          description:
            "Autonomous website security scanner, Layer-7 Web Application Firewall (WAF), real-time DDoS mitigation, origin IP cloaking, and AI prompt injection defense.",
          provider: {
            "@type": "Organization",
            name: "SparrowX Technologies",
            url: "https://sparrowx.net/",
          },
          featureList: [
            "8-Tool Deep Website Security & Vulnerability Scanner",
            "Layer-7 Edge WAF (SQLi, XSS, SSRF, RCE Protection)",
            "Sub-Second DDoS Mitigation & Bot Defense",
            "TLS/SSL, DNSSEC, SPF/DMARC & Security Headers Audit",
            "AI Prompt Injection & LLM Tool Firewall",
          ],
          offers: {
            "@type": "Offer",
            price: "0",
            priceCurrency: "USD",
            availability: "https://schema.org/InStock",
          },
        },
        {
          "@type": "FAQPage",
          mainEntity: [
            {
              "@type": "Question",
              name: "How does the free SparrowX Shield website security scanner work?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "SparrowX Shield runs a non-intrusive 8-tool deep security scan checking TLS/HTTPS ciphers, DNS & email authentication (SPF/DMARC/CAA), HTTP security headers, exposed endpoints, CORS posture, and threat intelligence in under 15 seconds.",
              },
            },
            {
              "@type": "Question",
              name: "Does SparrowX Shield protect websites from DDoS, SQLi, and AI prompt injection?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "Yes. SparrowX Shield combines Layer-7 WAF filtering for SQL injection, XSS, and credential stuffing with automated DDoS mitigation and an inline AI guardrail firewall for LLM applications.",
              },
            },
            {
              "@type": "Question",
              name: "How quickly can I deploy SparrowX Shield on my server?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "You can attach SparrowX Shield in under 60 seconds using our zero-dependency drop-in script, NGINX reverse proxy connector, or Node.js/Python middleware.",
              },
            },
          ],
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
            { "@type": "ListItem", position: 2, name: "SparrowX Shield", item: "https://sec.sparrowx.net/" },
          ],
        },
      ],
    },
  },

  /**
   * GAME HOSTING OWNER — Exclusively owns "hosting", "game hosting", FiveM,
   * Minecraft, SA-MP, and Discord bot hosting searches.
   */
  game: {
    key: "game",
    siteName: "SparrowX Game Hosting",
    canonicalUrl: "https://sparrowx.net/game",
    title: "SparrowX Game Hosting — Best Low-Ping FiveM, Minecraft, SA-MP & Bot Hosting",
    description:
      "Fast NVMe Gen4 game server hosting in India & Asia with 12ms ping, always-on DDoS protection, instant Pterodactyl panel setup, and affordable INR plans starting at ₹49/mo for FiveM, Minecraft, SA-MP, and 24/7 Discord bots.",
    keywords:
      "game hosting, server hosting, hosting india, fivem server hosting, fivem hosting india, minecraft server hosting india, samp server hosting, discord bot hosting 24/7, low ping game hosting, pterodactyl panel hosting, nvme game server hosting, ddos protected game hosting, sparrowx game hosting",
    ogTitle: "SparrowX Game Hosting — Low-Ping FiveM, Minecraft, SA-MP & Discord Bot Servers",
    ogDescription:
      "Launch lag-free FiveM, Minecraft, SA-MP, and Discord bot servers in seconds on Ryzen NVMe Gen4 hardware with 12–15ms Asia-IN ping and instant Pterodactyl panel access.",
    ogImage: "https://sparrowx.net/logos/sparrowx-main.png",
    ogImageAlt: "SparrowX Game Hosting — FiveM, Minecraft, SA-MP & Discord Bot Servers",
    twitterTitle: "SparrowX Game Hosting — FiveM, Minecraft, SA-MP & Bot Hosting",
    twitterDescription:
      "12ms Asia-IN NVMe Gen4 game server hosting with DDoS protection and instant Pterodactyl panel from ₹49/mo.",
    iconHref: "/logos/sparrowx-main.png",
    themeColor: "#FF6B00",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "Service",
          "@id": "https://sparrowx.net/game#service",
          name: "SparrowX Game Hosting",
          serviceType: "Game Server Hosting",
          url: "https://sparrowx.net/game",
          image: "https://sparrowx.net/logos/sparrowx-main.png",
          description:
            "Low-ping NVMe Gen4 game server hosting for FiveM (GTA V RP), Minecraft, SA-MP, and 24/7 Discord bots with instant Pterodactyl panel provisioning and L4/L7 DDoS protection.",
          provider: {
            "@type": "Organization",
            name: "SparrowX Technologies",
            url: "https://sparrowx.net/",
          },
          areaServed: ["India", "Singapore", "Asia", "Global"],
          offers: {
            "@type": "AggregateOffer",
            lowPrice: "49",
            priceCurrency: "INR",
            availability: "https://schema.org/InStock",
          },
        },
        {
          "@type": "FAQPage",
          mainEntity: [
            {
              "@type": "Question",
              name: "Which game servers can I host on SparrowX Game Hosting?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "SparrowX Game Hosting supports instant 1-click deployment for FiveM (GTA V Roleplay with txAdmin), Minecraft (Paper, Purpur, Forge, Fabric, Bedrock), SA-MP / open.mp, and 24/7 Node.js & Python Discord bots.",
              },
            },
            {
              "@type": "Question",
              name: "What ping and hardware do SparrowX Game Hosting nodes deliver?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "All game nodes run on high-clock AMD Ryzen & Xeon processors with NVMe Gen4 SSDs in Asia-IN data centers, delivering 12–15ms latency across India and sub-second DDoS mitigation.",
              },
            },
            {
              "@type": "Question",
              name: "Does every game server include Pterodactyl Panel access?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "Yes. Every server is automatically provisioned on our Pterodactyl Game Panel at game.panel.sparrowx.net with 1-click SSO login, live console, SFTP/file manager, backups, and MySQL database allocations.",
              },
            },
          ],
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
            { "@type": "ListItem", position: 2, name: "SparrowX Game Hosting", item: "https://sparrowx.net/game" },
          ],
        },
      ],
    },
  },

  /**
   * CLOUD INFRASTRUCTURE OWNER — Exclusively owns VPS, Dedicated Servers,
   * Bare Metal, and KVM cloud compute searches.
   */
  infra: {
    key: "infra",
    siteName: "SparrowX Cloud Infra",
    canonicalUrl: "https://infra.sparrowx.net/",
    title: "SparrowX Cloud Infra — Honest Singapore & Sydney VPS & VDS (Xeon Gold & Ryzen 9 9950X)",
    description:
      "Deploy workload-matched Intel Xeon Gold (budget-friendly game server hosting & enterprise ECC workloads) and AMD Ryzen 9 9950X (up to 5.7 GHz) VPS & Dedicated VDS across Singapore and Sydney, Australia at unified APAC pricing with zero surprise overage fees.",
    keywords:
      "singapore vps, sydney vps, apac vps, budget game server vps, intel xeon gold game hosting, ryzen 9 9950x vps, intel xeon gold vps, dedicated vds singapore, dedicated vds sydney, kvm vps australia, soft cap bandwidth vps, ddos protected vps, sparrowx infra, infra.sparrowx.net",
    ogTitle: "SparrowX Cloud Infra — Honest Singapore & Sydney VPS & VDS",
    ogDescription:
      "Intel Xeon Gold (Budget-Friendly Game Hosting & Enterprise Core) and AMD Ryzen 9 9950X (up to 5.7 GHz) VPS & VDS with identical pricing in Singapore and Sydney, Australia.",
    ogImage: "https://infra.sparrowx.net/logos/sparrowx-silver.png",
    ogImageAlt: "SparrowX Cloud Infra — Singapore and Sydney VPS & VDS",
    twitterTitle: "SparrowX Cloud Infra — Singapore & Sydney VPS & VDS",
    twitterDescription:
      "Intel Xeon Gold & AMD Ryzen 9 9950X VPS & Dedicated VDS with unified Singapore/Sydney pricing, honest resource guarantees, and zero surprise overage bills.",
    iconHref: "/logos/sparrowx-silver.png",
    themeColor: "#0EA5E9",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "Service",
          "@id": "https://infra.sparrowx.net/#service",
          name: "SparrowX Cloud Infra — Singapore & Sydney VPS & VDS",
          serviceType: "Cloud VPS & Virtual Dedicated Server (VDS) Hosting",
          url: "https://infra.sparrowx.net/",
          image: "https://infra.sparrowx.net/3d/cloud-infra-server.jpg",
          description:
            "Workload-matched Intel Xeon Gold and AMD Ryzen 9 9950X KVM VPS and 1:1 pinned-core VDS across our Singapore and Sydney, Australia APAC infrastructure nodes.",
          provider: {
            "@type": "Organization",
            name: "SparrowX Technologies",
            url: "https://sparrowx.net/",
          },
          offers: {
            "@type": "AggregateOffer",
            lowPrice: "8",
            highPrice: "199",
            priceCurrency: "USD",
            availability: "https://schema.org/InStock",
          },
        },
        {
          "@type": "FAQPage",
          mainEntity: [
            {
              "@type": "Question",
              name: "What is the difference between SparrowX VPS and VDS plans?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "SparrowX VPS plans provide burst-friendly fair-share vCPUs on KVM hardware virtualization, while VDS plans allocate 1:1 pinned physical cores with zero CPU steal, unshared RAM, a priority 1 Gbps port, and 1 Dedicated IPv4 included.",
              },
            },
            {
              "@type": "Question",
              name: "Are there surprise bandwidth overage fees?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "No. Every plan states its exact monthly transfer quota upfront (1 TB to 12 TB). If your quota is reached, port speed softly throttles to 10 Mbps until the next billing cycle with zero surprise overage bills.",
              },
            },
            {
              "@type": "Question",
              name: "Should I choose Intel Xeon Gold or AMD Ryzen 9 9950X?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "Choose Intel Xeon Gold for budget-friendly game server hosting, high-memory ECC stability, databases, and Docker stacks; choose AMD Ryzen 9 9950X (up to 5.7 GHz) for single-thread heavy workloads like high-tick Minecraft, FiveM, Rust, trading bots, and CI/CD runners.",
              },
            },
          ],
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
            { "@type": "ListItem", position: 2, name: "SparrowX Cloud Infra", item: "https://infra.sparrowx.net/" },
          ],
        },
      ],
    },
  },

  /**
   * DATABASE OWNER — Exclusively owns PostgreSQL hosting, cloud database,
   * pgvector AI vector database, and serverless Postgres searches.
   */
  db: {
    key: "db",
    siteName: "SparrowX Cloud DB",
    canonicalUrl: "https://db.sparrowx.net/",
    title: "SparrowX Cloud DB — Managed PostgreSQL 16 & pgvector AI Database Hosting",
    description:
      "Deploy managed PostgreSQL 16+ cloud databases with native pgvector AI vector search, visual SQL studio, instant REST API, PgBouncer connection pooling, and zero egress fees at db.sparrowx.net.",
    keywords:
      "managed postgresql, cloud database, postgresql hosting, pgvector database, ai vector database, serverless postgres, postgres rest api, pgbouncer pooling, zero egress database, sparrowx db, db.sparrowx.net",
    ogTitle: "SparrowX Cloud DB — Managed PostgreSQL 16 & pgvector AI Studio",
    ogDescription:
      "High-performance managed PostgreSQL with visual table editor, pgvector AI search, instant PostgREST API, and zero bandwidth egress fees.",
    ogImage: "https://db.sparrowx.net/logos/sparrowx-db.png",
    ogImageAlt: "SparrowX Cloud DB — Managed PostgreSQL 16 and pgvector",
    twitterTitle: "SparrowX Cloud DB — Managed PostgreSQL & pgvector",
    twitterDescription:
      "Fast managed PostgreSQL 16+ with pgvector AI search, instant REST API, and zero egress fees at db.sparrowx.net.",
    iconHref: "/logos/sparrowx-db.png",
    themeColor: "#A3E635",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "SoftwareApplication",
          "@id": "https://db.sparrowx.net/#software",
          name: "SparrowX Cloud DB",
          applicationCategory: "DeveloperApplication",
          operatingSystem: "Web",
          url: "https://db.sparrowx.net/",
          image: "https://sparrowx.net/logos/sparrowx-db.jpg",
          description:
            "Managed PostgreSQL 16+ database studio with native pgvector AI embeddings, PgBouncer pooling, instant REST API, and automated backups.",
          provider: {
            "@type": "Organization",
            name: "SparrowX Technologies",
            url: "https://sparrowx.net/",
          },
          offers: {
            "@type": "Offer",
            price: "0",
            priceCurrency: "USD",
            availability: "https://schema.org/InStock",
          },
        },
        {
          "@type": "FAQPage",
          mainEntity: [
            {
              "@type": "Question",
              name: "What database engine powers SparrowX Cloud DB?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "SparrowX Cloud DB runs dedicated PostgreSQL 16+ on NVMe Gen4 storage with PgBouncer connection pooling and native pgvector for LLM embeddings.",
              },
            },
            {
              "@type": "Question",
              name: "Are there any hidden bandwidth or egress fees?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "No. SparrowX Cloud DB uses transparent flat pricing with zero egress bandwidth traps.",
              },
            },
          ],
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
            { "@type": "ListItem", position: 2, name: "SparrowX Cloud DB", item: "https://db.sparrowx.net/" },
          ],
        },
      ],
    },
  },

  /**
   * FILE TRANSFER OWNER — Exclusively owns encrypted file transfer, free file sharing,
   * send large files without login, and zero-knowledge cloud vault searches.
   */
  drop: {
    key: "drop",
    siteName: "SparrowX Drop",
    canonicalUrl: "https://file.sparrowx.net/",
    title: "SparrowX Drop — Free Encrypted File Transfer (No Login) & 10 GB Vault",
    description:
      "Send files up to 2.5 GB free with zero sign-up and client-side AES-GCM-256 encryption, or store files in a 10 GB free zero-knowledge encrypted cloud vault at file.sparrowx.net.",
    keywords:
      "encrypted file transfer, free file sharing no login, send large files free, zero knowledge file sharing, aes-256 file transfer, ephemeral file share, encrypted cloud vault, secure file drop, sparrowx drop, file.sparrowx.net",
    ogTitle: "SparrowX Drop — Zero-Knowledge Encrypted File Transfer & Free 10 GB Vault",
    ogDescription:
      "Browser-side AES-256 encrypted file sharing with zero login required, auto-expiring links, and a 10 GB free encrypted vault at file.sparrowx.net.",
    ogImage: "https://file.sparrowx.net/logos/sparrowx-drop.png",
    ogImageAlt: "SparrowX Drop — Zero-Knowledge Encrypted File Transfer",
    twitterTitle: "SparrowX Drop — Free Encrypted File Transfer & 10 GB Vault",
    twitterDescription:
      "Zero-login AES-256 encrypted file sharing up to 2.5 GB and a 10 GB free private vault at file.sparrowx.net.",
    iconHref: "/logos/sparrowx-drop.png",
    themeColor: "#A855F7",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebApplication",
          "@id": "https://file.sparrowx.net/#webapp",
          name: "SparrowX Drop",
          applicationCategory: "UtilitiesApplication",
          operatingSystem: "All",
          url: "https://file.sparrowx.net/",
          image: "https://sparrowx.net/logos/sparrowx-drop.jpg",
          description:
            "Zero-knowledge browser-encrypted file transfer up to 2.5 GB without registration, plus a 10 GB free encrypted cloud vault.",
          provider: {
            "@type": "Organization",
            name: "SparrowX Technologies",
            url: "https://sparrowx.net/",
          },
          offers: {
            "@type": "Offer",
            price: "0",
            priceCurrency: "USD",
            availability: "https://schema.org/InStock",
          },
        },
        {
          "@type": "FAQPage",
          mainEntity: [
            {
              "@type": "Question",
              name: "How does SparrowX Drop zero-knowledge encryption work?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "All files are encrypted directly inside your browser using W3C Web Crypto AES-GCM-256 before upload. SparrowX servers never see your decryption key.",
              },
            },
            {
              "@type": "Question",
              name: "Do I need an account to send large files?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "No account is required. Drag and drop files up to 2.5 GB in Ephemeral Mode with custom download limits and automatic expiration.",
              },
            },
          ],
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
            { "@type": "ListItem", position: 2, name: "SparrowX Drop", item: "https://file.sparrowx.net/" },
          ],
        },
      ],
    },
  },

  /**
   * PASSWORD / CRYPTO OWNER — Exclusively owns offline password generator,
   * Diceware passphrases, and cryptographic key / API secret generator searches.
   */
  keys: {
    key: "keys",
    siteName: "SparrowX Keys",
    canonicalUrl: "https://password.sparrowx.net/",
    title: "SparrowX Keys — 100% Offline Cryptographic Password & Secret Generator",
    description:
      "Generate hardware-grade random passwords, Diceware passphrases, JWT secrets, and cryptographic API keys 100% offline in your browser using Web Crypto API with zero network calls at password.sparrowx.net.",
    keywords:
      "offline password generator, strong password generator, secure password generator, diceware passphrase generator, cryptographic key generator, api key generator, jwt secret generator, client-side password generator, sparrowx keys, password.sparrowx.net",
    ogTitle: "SparrowX Keys — 100% Offline Password, Diceware & Cryptographic Key Generator",
    ogDescription:
      "Zero-telemetry client-side password, Diceware passphrase, and cryptographic secret generator powered by Web Crypto CSPRNG at password.sparrowx.net.",
    ogImage: "https://password.sparrowx.net/logos/sparrowx-keys.png",
    ogImageAlt: "SparrowX Keys — 100% Offline Cryptographic Password Generator",
    twitterTitle: "SparrowX Keys — 100% Offline Password & Key Generator",
    twitterDescription:
      "Generate hardware-grade passwords, Diceware passphrases, and API secrets 100% offline in your browser.",
    iconHref: "/logos/sparrowx-keys.png",
    themeColor: "#F59E0B",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebApplication",
          "@id": "https://password.sparrowx.net/#webapp",
          name: "SparrowX Keys",
          applicationCategory: "SecurityApplication",
          operatingSystem: "All",
          url: "https://password.sparrowx.net/",
          image: "https://sparrowx.net/logos/sparrowx-keys.jpg",
          description:
            "100% offline browser-side cryptographic password, Diceware passphrase, and API secret generator using Web Crypto CSPRNG.",
          provider: {
            "@type": "Organization",
            name: "SparrowX Technologies",
            url: "https://sparrowx.net/",
          },
          offers: {
            "@type": "Offer",
            price: "0",
            priceCurrency: "USD",
            availability: "https://schema.org/InStock",
          },
        },
        {
          "@type": "FAQPage",
          mainEntity: [
            {
              "@type": "Question",
              name: "Why is an offline password generator safer?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "SparrowX Keys runs 100% in local browser memory with zero network calls, so generated passwords and secrets never touch any remote server or log.",
              },
            },
            {
              "@type": "Question",
              name: "Can I use SparrowX Keys completely offline?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "Yes. Once loaded, you can disconnect from the internet and SparrowX Keys continues generating CSPRNG passwords, Diceware passphrases, and cryptographic keys.",
              },
            },
          ],
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
            { "@type": "ListItem", position: 2, name: "SparrowX Keys", item: "https://password.sparrowx.net/" },
          ],
        },
      ],
    },
  },

  /**
   * API GATEWAY OWNER — Instant hosted PostgreSQL REST API & developer SDKs.
   */
  gateway: {
    key: "gateway",
    siteName: "SparrowX API Gateway",
    canonicalUrl: "https://api.sparrowx.net/",
    title: "SparrowX API Gateway — Instant Hosted PostgreSQL REST API & SDKs",
    description:
      "Query sovereign PostgreSQL databases over HTTPS with sub-millisecond PostgREST latency, scoped spx_db API keys, Row-Level Security, and TypeScript, Python & cURL SDKs at api.sparrowx.net.",
    keywords:
      "postgresql rest api, postgrest hosting, hosted api gateway, database rest api, row level security api, instant crud api postgres, sparrowx api gateway, api.sparrowx.net, developer api keys, typescript sql sdk",
    ogTitle: "SparrowX API Gateway — Instant Hosted PostgreSQL REST API & SDKs",
    ogDescription:
      "Sub-millisecond REST API over your sovereign PostgreSQL tables with scoped keys, automatic OpenAPI docs, and instant SDK snippets.",
    ogImage: "https://api.sparrowx.net/logos/sparrowx-network.png",
    ogImageAlt: "SparrowX API Gateway — Hosted PostgreSQL REST API & SDKs",
    twitterTitle: "SparrowX API Gateway — Instant PostgreSQL REST API",
    twitterDescription:
      "Query sovereign PostgreSQL tables over HTTPS with scoped API keys and instant TypeScript, Python & cURL SDKs.",
    iconHref: "/logos/sparrowx-network.png",
    themeColor: "#38BDF8",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "SoftwareApplication",
          "@id": "https://api.sparrowx.net/#software",
          name: "SparrowX API Gateway",
          applicationCategory: "DeveloperApplication",
          operatingSystem: "Web, Linux, REST, HTTPS",
          url: "https://api.sparrowx.net/",
          image: "https://api.sparrowx.net/logos/sparrowx-network.png",
          description:
            "Instant RESTful PostgreSQL API gateway with scoped spx_db keys, row-level security, OpenAPI specs, and ready-to-run cURL, TypeScript, and Python SDKs.",
          provider: {
            "@type": "Organization",
            name: "SparrowX Technologies",
            url: "https://sparrowx.net/",
          },
          featureList: [
            "Automatic RESTful CRUD Endpoints over PostgreSQL 16 Schemas",
            "Scoped spx_db API Keys with Fine-Grained Role Permissions",
            "Row-Level Security (RLS) Policy Enforcement",
            "Auto-Generated TypeScript, Python, and cURL Client Snippets",
          ],
          offers: {
            "@type": "Offer",
            price: "0",
            priceCurrency: "INR",
            availability: "https://schema.org/InStock",
          },
        },
        {
          "@type": "FAQPage",
          mainEntity: [
            {
              "@type": "Question",
              name: "How does SparrowX API Gateway expose my PostgreSQL tables?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "SparrowX API Gateway introspects your PostgreSQL 16 schema and exposes low-latency PostgREST HTTPS endpoints secured by scoped spx_db API keys and PostgreSQL Row-Level Security.",
              },
            },
            {
              "@type": "Question",
              name: "Which languages and SDKs work with SparrowX API Gateway?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "Any HTTP client works out of the box, and the portal generates ready-to-paste TypeScript/JavaScript fetch, Python requests, and cURL examples for every table.",
              },
            },
          ],
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
            { "@type": "ListItem", position: 2, name: "SparrowX API Gateway", item: "https://api.sparrowx.net/" },
          ],
        },
      ],
    },
  },

  /**
   * NETSEC GUARD OWNER — Autonomous Linux & Game Server DDoS defense, WireGuard tunnels & eBPF/XDP radar.
   */
  netsec: {
    key: "netsec",
    siteName: "SparrowX NetSec Guard",
    canonicalUrl: "https://netsec.sparrowx.net/",
    title: "SparrowX NetSec — Asia-Pacific L3/L4/L7 DDoS Protection, XDP & WireGuard",
    description:
      "Stop DDoS attacks before they reach your server with SparrowX NetSec (netsec.sparrowx.net): 4 Asia-Pacific PoPs (Singapore, Mumbai, Tokyo, Sydney), kernel eBPF/XDP filtering, smart firewall, and WireGuard origin cloaking.",
    keywords:
      "linux ddos protection, game server ddos protection, asia ddos mitigation, singapore ddos protection, india ddos protection, xdp firewall, ebpf ddos mitigation, wireguard tunnel protection, syn flood mitigation, udp flood protection, sparrowx netsec, netsec.sparrowx.net",
    ogTitle: "SparrowX NetSec — Stop DDoS Attacks Before They Reach Your Server",
    ogDescription:
      "Asia-Pacific L3/L4/L7 DDoS mitigation across Singapore, Mumbai, Tokyo, and Sydney with kernel eBPF/XDP scrubbing, WireGuard tunnels, and live threat radar.",
    ogImage: "https://netsec.sparrowx.net/logos/sparrowx-netsec-3d.png",
    ogImageAlt: "SparrowX NetSec — Autonomous Linux & Game Server DDoS Protection",
    twitterTitle: "SparrowX NetSec — APAC L3/L4/L7 DDoS Protection & XDP Shield",
    twitterDescription:
      "Filter SYN, UDP, and HTTP floods across 4 Asia-Pacific PoPs with eBPF/XDP scrubbing and WireGuard origin cloaking.",
    iconHref: "/logos/sparrowx-netsec-3d.png",
    themeColor: "#FF223A",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "SoftwareApplication",
          "@id": "https://netsec.sparrowx.net/#software",
          name: "SparrowX NetSec Guard",
          applicationCategory: "SecurityApplication",
          operatingSystem: "Linux, Ubuntu, Debian",
          url: "https://netsec.sparrowx.net/",
          image: "https://netsec.sparrowx.net/logos/sparrowx-netsec-3d.png",
          description:
            "Asia-Pacific L3/L4/L7 DDoS protection platform with 4 regional PoPs (Singapore, Mumbai, Tokyo, Sydney), eBPF/XDP scrubbing, smart firewall orchestration, WireGuard origin cloaking, and live threat radar.",
          provider: {
            "@type": "Organization",
            name: "SparrowX Technologies",
            url: "https://sparrowx.net/",
          },
          featureList: [
            "Real-Time SYN, UDP, ICMP, and HTTP Flood Mitigation (<1s)",
            "4 Asia-Pacific Scrubbing PoPs (Singapore, Mumbai, Tokyo, Sydney)",
            "Encrypted WireGuard Origin IP Cloaking",
            "Managed Smart Firewall, Rate Limits & Live Attack Telemetry Dashboard",
          ],
          offers: {
            "@type": "AggregateOffer",
            lowPrice: "3",
            priceCurrency: "USD",
            availability: "https://schema.org/InStock",
          },
        },
        {
          "@type": "FAQPage",
          mainEntity: [
            {
              "@type": "Question",
              name: "How does SparrowX NetSec protect game and Linux servers from DDoS attacks?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "SparrowX NetSec routes inbound traffic through our 4 Asia-Pacific edge PoPs (Singapore, Mumbai, Tokyo, Sydney), strips SYN/UDP/ICMP/HTTP floods at kernel eBPF/XDP speed, and forwards only clean traffic over an encrypted WireGuard tunnel so attackers never see your real IP.",
              },
            },
            {
              "@type": "Question",
              name: "How fast can I connect my server to SparrowX NetSec?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "Onboarding takes under 2 minutes from the NetSec dashboard with automated firewall rules, WireGuard setup, and live attack monitoring.",
              },
            },
          ],
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
            { "@type": "ListItem", position: 2, name: "SparrowX NetSec", item: "https://netsec.sparrowx.net/" },
          ],
        },
      ],
    },
  },

  deploy: {
    key: "deploy",
    siteName: "SparrowX Deploy",
    canonicalUrl: "https://deploy.sparrowx.net/",
    title: "SparrowX Deploy — Zero-Config Git-to-Edge PaaS & Container Hosting",
    description:
      "Deploy Next.js, Vite, React, Node.js, Python, and Docker apps from GitHub with instant *.deploy.sparrowx.net HTTPS URLs, automatic TLS, live build logs, and INR billing at deploy.sparrowx.net.",
    keywords:
      "cloud paas, deploy web app india, git push hosting, nextjs hosting india, nodejs hosting india, python web hosting, docker container paas, vercel alternative india, railway alternative india, sparrowx deploy, deploy.sparrowx.net",
    ogTitle: "SparrowX Deploy — Zero-Config Git-to-Edge Cloud PaaS",
    ogDescription:
      "Connect GitHub and deploy React, Next.js, Node.js, Python, and Docker apps with automatic SSL, live build streaming, and zero egress fees.",
    ogImage: "https://deploy.sparrowx.net/logos/sparrowx-network.png",
    ogImageAlt: "SparrowX Deploy — Git-to-Edge Cloud PaaS",
    twitterTitle: "SparrowX Deploy — Zero-Config Git-to-Edge PaaS",
    twitterDescription:
      "Deploy Next.js, React, Node.js, Python, and Docker workloads with instant HTTPS subdomains and zero egress fees.",
    iconHref: "/logos/sparrowx-network.png",
    themeColor: "#000000",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "SoftwareApplication",
          "@id": "https://deploy.sparrowx.net/#software",
          name: "SparrowX Deploy",
          applicationCategory: "DeveloperApplication",
          operatingSystem: "Web, Linux, Docker",
          url: "https://deploy.sparrowx.net/",
          image: "https://deploy.sparrowx.net/logos/sparrowx-network.png",
          description:
            "Zero-config Git-to-Edge PaaS for Next.js, Vite, React, Node.js, Python, and Docker applications with automatic SSL, custom domains, and live build logs.",
          provider: { "@type": "Organization", name: "SparrowX Technologies", url: "https://sparrowx.net/" },
          featureList: [
            "1-Click GitHub Repository Import & Automatic Push Deployments",
            "Auto-Detected Next.js, Vite, React, Node.js, Python & Dockerfile Builds",
            "Instant *.deploy.sparrowx.net & Custom Domain Auto-HTTPS",
            "Real-Time SSE Build Logs, Environment Vault & Zero Egress Fees",
          ],
          offers: {
            "@type": "AggregateOffer",
            lowPrice: "0",
            priceCurrency: "INR",
            availability: "https://schema.org/InStock",
          },
        },
        {
          "@type": "FAQPage",
          mainEntity: [
            {
              "@type": "Question",
              name: "Which frameworks and runtimes does SparrowX Deploy support?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "SparrowX Deploy auto-detects and builds Next.js, Vite, React, Node.js, Python (FastAPI/Django/Flask), Go, static sites, and custom Dockerfiles directly from GitHub.",
              },
            },
            {
              "@type": "Question",
              name: "Does SparrowX Deploy include automatic SSL and custom domains?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "Yes. Every project receives an instant HTTPS URL on *.deploy.sparrowx.net plus on-demand TLS certificates when you attach custom domains.",
              },
            },
          ],
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
            { "@type": "ListItem", position: 2, name: "SparrowX Deploy", item: "https://deploy.sparrowx.net/" },
          ],
        },
      ],
    },
  },

  ai: {
    key: "ai",
    siteName: "SparrowX AI",
    canonicalUrl: "https://ai.sparrowx.net/",
    title: "SparrowX AI — Sovereign AI Hosting, Carbon Core & MCP Server Platform",
    description:
      "Deploy 24/7 AI agents, Langflow workflows, private RAG stacks with pgvector, and MCP servers in 60 seconds powered by SparrowX AI Carbon with inline prompt guardrails and INR billing at ai.sparrowx.net.",
    keywords:
      "ai agent hosting india, mcp server hosting, private rag hosting, langflow hosting, sovereign ai gateway, ai prompt guardrails, sparrowx ai, sparrowx ai carbon, ai.sparrowx.net",
    ogTitle: "SparrowX AI — Sovereign AI Hosting, RAG & MCP Server Platform",
    ogDescription:
      "Deploy 24/7 AI workloads, private pgvector RAG stacks, and MCP servers with SparrowX AI Carbon and inline prompt-injection protection.",
    ogImage: "https://ai.sparrowx.net/logos/sparrowx-main.png",
    ogImageAlt: "SparrowX AI — Sovereign AI & MCP Hosting Platform",
    twitterTitle: "SparrowX AI — Sovereign AI Hosting & MCP Servers",
    twitterDescription:
      "Host 24/7 AI agents, Langflow pipelines, private RAG stacks, and MCP servers with INR billing and prompt guardrails.",
    iconHref: "/logos/sparrowx-main.png",
    themeColor: "#8B5CF6",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "SoftwareApplication",
          "@id": "https://ai.sparrowx.net/#software",
          name: "SparrowX AI",
          applicationCategory: "DeveloperApplication",
          operatingSystem: "Web, Linux, Docker, REST",
          url: "https://ai.sparrowx.net/",
          image: "https://ai.sparrowx.net/logos/sparrowx-main.png",
          description:
            "Sovereign AI hosting platform for 24/7 AI agents, Langflow visual pipelines, private PostgreSQL + pgvector RAG stacks, and Streamable HTTP/SSE MCP servers.",
          provider: { "@type": "Organization", name: "SparrowX Technologies", url: "https://sparrowx.net/" },
          featureList: [
            "Dedicated 24/7 Containers for Langflow, CrewAI, LangGraph & MCP Servers",
            "1-Click Auto-Linked PostgreSQL 16 + pgvector RAG Memory",
            "Inline Prompt-Injection & PII Output Guardrails",
            "Transparent INR & USD Pricing with Zero Serverless Timeouts",
          ],
          offers: {
            "@type": "AggregateOffer",
            lowPrice: "799",
            priceCurrency: "INR",
            availability: "https://schema.org/InStock",
          },
        },
        {
          "@type": "FAQPage",
          mainEntity: [
            {
              "@type": "Question",
              name: "What AI workloads can I host on SparrowX AI?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "You can deploy 24/7 Langflow workflows, Streamable HTTP/SSE MCP servers, custom Python/Node AI bots (WhatsApp, Discord, Telegram), and private pgvector RAG stacks with persistent SSD storage.",
              },
            },
            {
              "@type": "Question",
              name: "Does SparrowX AI support persistent vector databases for RAG?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "Yes. SparrowX AI links directly to isolated PostgreSQL 16 + pgvector databases on db.sparrowx.net with zero egress fees.",
              },
            },
          ],
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
            { "@type": "ListItem", position: 2, name: "SparrowX AI", item: "https://ai.sparrowx.net/" },
          ],
        },
      ],
    },
  },

  agents: {
    key: "agents",
    siteName: "SparrowX Autonomous Agents",
    canonicalUrl: "https://agents.sparrowx.net/",
    title: "SparrowX Agents — Autonomous AI Agent Runtime, Tools & Live Traces",
    description:
      "Deploy autonomous AI agents powered by SparrowX AI Carbon with persistent pgvector memory, authorized security & database tools, Sentinel guardrails, cron/webhook triggers, and live execution traces at agents.sparrowx.net.",
    keywords:
      "autonomous ai agents, ai agent runtime, multi-agent orchestration, guardrailed ai agents, pgvector agent memory, webhook ai agents, sparrowx agents, agents.sparrowx.net",
    ogTitle: "SparrowX Agents — Autonomous AI Agent Runtime & Orchestration",
    ogDescription:
      "Run guardrailed autonomous AI agents with pgvector memory, webhook/cron triggers, authorized tools, and live execution traces.",
    ogImage: "https://agents.sparrowx.net/logos/sparrowx-main.png",
    ogImageAlt: "SparrowX Autonomous Agents — Managed Agent Runtime",
    twitterTitle: "SparrowX Agents — Autonomous AI Agent Runtime",
    twitterDescription:
      "Managed runtime for autonomous AI agents with pgvector memory, tools, guardrails, and live traces.",
    iconHref: "/logos/sparrowx-main.png",
    themeColor: "#10B981",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "SoftwareApplication",
          "@id": "https://agents.sparrowx.net/#software",
          name: "SparrowX Autonomous Agents",
          applicationCategory: "DeveloperApplication",
          operatingSystem: "Web, Linux",
          url: "https://agents.sparrowx.net/",
          image: "https://agents.sparrowx.net/logos/sparrowx-main.png",
          description:
            "Managed autonomous AI agent runtime with persistent pgvector memory, authorized security/database tools, Sentinel guardrails, cron/webhook triggers, and real-time execution traces.",
          provider: { "@type": "Organization", name: "SparrowX Technologies", url: "https://sparrowx.net/" },
          featureList: [
            "Autonomous Multi-Agent Fleet Orchestration (Webhook, Cron & Event Stream)",
            "Persistent PostgreSQL + pgvector Long-Term Memory",
            "Sandboxed Tool Execution with Sentinel Prompt & PII Guardrails",
            "Real-Time Step-by-Step Execution Traces & Audit History",
          ],
          offers: {
            "@type": "Offer",
            price: "799",
            priceCurrency: "INR",
            availability: "https://schema.org/InStock",
          },
        },
        {
          "@type": "FAQPage",
          mainEntity: [
            {
              "@type": "Question",
              name: "How are SparrowX Autonomous Agents triggered and monitored?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "Agents run on schedule (Cron), inbound webhooks, live event streams, or manual console triggers, with full step-by-step execution traces and latency metrics.",
              },
            },
            {
              "@type": "Question",
              name: "Can agents safely inspect databases and security telemetry?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "Yes. Every agent runs with explicit tool permissions and Sentinel guardrails so read-only database inspection, compliance reviews, and SOC triage stay strictly within policy boundaries.",
              },
            },
          ],
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
            { "@type": "ListItem", position: 2, name: "SparrowX Agents", item: "https://agents.sparrowx.net/" },
          ],
        },
      ],
    },
  },

  dpdp: {
    key: "dpdp",
    siteName: "SparrowX DPDP Compliance",
    canonicalUrl: "https://dpdp.sparrowx.net/",
    title: "SparrowX DPDP — India DPDP Act 2023 Compliance, Consent & DSAR Suite",
    description:
      "Automate India Digital Personal Data Protection (DPDP) Act 2023 compliance: embeddable Section 6 consent widget, DSAR Data Principal rights desk, 72-hour breach console, and sovereign data inventory at dpdp.sparrowx.net.",
    keywords:
      "dpdp act 2023 compliance, india data protection software, dpdp consent manager, dsar portal india, section 6 consent notice, cert-in breach reporting, data fiduciary compliance, sparrowx dpdp, dpdp.sparrowx.net",
    ogTitle: "SparrowX DPDP — India DPDP Act 2023 Compliance Suite",
    ogDescription:
      "Embeddable Section 6 consent widget, DSAR Data Principal rights portal, 72-hour breach console, and sovereign data inventory.",
    ogImage: "https://dpdp.sparrowx.net/logos/sparrowx-shield.png",
    ogImageAlt: "SparrowX DPDP — India DPDP Act 2023 Compliance Suite",
    twitterTitle: "SparrowX DPDP — India DPDP Act 2023 Compliance Suite",
    twitterDescription:
      "Automate India DPDP Act 2023 Section 6 consent notices, DSAR rights workflows, and breach reporting.",
    iconHref: "/logos/sparrowx-shield.png",
    themeColor: "#10B981",
    robots: "index, follow, max-image-preview:large, max-snippet:-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "SoftwareApplication",
          "@id": "https://dpdp.sparrowx.net/#software",
          name: "SparrowX DPDP Compliance",
          applicationCategory: "BusinessApplication",
          operatingSystem: "Web",
          url: "https://dpdp.sparrowx.net/",
          image: "https://dpdp.sparrowx.net/logos/sparrowx-shield.png",
          description:
            "End-to-end India DPDP Act 2023 compliance platform with embeddable Section 6 consent notices, DSAR rights automation, 72-hour breach intimation tracking, and immutable audit logs.",
          provider: { "@type": "Organization", name: "SparrowX Technologies", url: "https://sparrowx.net/" },
          featureList: [
            "Drop-In Section 6 DPDP Consent Banner & Preference Widget",
            "Data Principal DSAR Access, Correction & Erasure Portal",
            "72-Hour Data Breach Intimation & Evidence Ledger",
            "Sovereign Personal Data Inventory & Retention Policy Auditor",
          ],
          offers: {
            "@type": "Offer",
            price: "1499",
            priceCurrency: "INR",
            availability: "https://schema.org/InStock",
          },
        },
        {
          "@type": "FAQPage",
          mainEntity: [
            {
              "@type": "Question",
              name: "How does SparrowX DPDP help with India DPDP Act 2023 compliance?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "SparrowX DPDP provides an embeddable Section 6 consent notice widget, verifiable consent receipts, a Data Principal DSAR request desk, and a 72-hour breach reporting workflow.",
              },
            },
            {
              "@type": "Question",
              name: "Can I embed the SparrowX DPDP consent widget on any website?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "Yes. Drop a single script tag into any React, Next.js, WordPress, or static site to collect itemized, revocable DPDP consent records.",
              },
            },
          ],
        },
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "SparrowX", item: "https://sparrowx.net/" },
            { "@type": "ListItem", position: 2, name: "SparrowX DPDP Compliance", item: "https://dpdp.sparrowx.net/" },
          ],
        },
      ],
    },
  },
};

export function normalizeSeoHostname(rawHost: string | null | undefined): string {
  if (!rawHost) return "";
  return rawHost.split(",")[0]?.trim().toLowerCase().replace(/:\d+$/, "") ?? "";
}

export function resolveSeoProfileKeyForHost(rawHost: string | null | undefined): SeoProfileKey {
  const host = normalizeSeoHostname(rawHost);
  if (!host) return "master";
  if (host.startsWith("sec.") || host.startsWith("shield.")) return "shield";
  if (host.startsWith("db.") || host.startsWith("studio.")) return "db";
  if (host.startsWith("file.") || host.startsWith("drop.") || host.startsWith("share.")) return "drop";
  if (host.startsWith("password.") || host.startsWith("passwd.") || host.startsWith("keys.")) return "keys";
  if (host.startsWith("infra.") || host.startsWith("metal.") || host.startsWith("vps.")) return "infra";
  if (host.startsWith("deploy.")) return "deploy";
  if (host.startsWith("ai.")) return "ai";
  if (host.startsWith("agents.")) return "agents";
  if (host.startsWith("dpdp.")) return "dpdp";
  if (host.startsWith("api.") || host.startsWith("rest.")) return "gateway";
  if (host.startsWith("netsec.")) return "netsec";
  if (host.startsWith("game.")) return "game";
  return "master";
}

export function resolveSeoProfileForHost(rawHost: string | null | undefined): SeoProfile {
  return SEO_PROFILES[resolveSeoProfileKeyForHost(rawHost)];
}

export function buildNoIndexHead(
  title: string,
  description: string,
  iconHref = "/sparrowx-logo.png",
) {
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { name: "robots", content: "noindex, nofollow, noarchive" },
    ],
    links: [
      { rel: "icon", href: iconHref, type: "image/png" },
      { rel: "shortcut icon", href: iconHref },
    ],
  };
}

export function buildRouteHeadFromProfile(profile: SeoProfile) {
  const ogImageType = profile.ogImage.endsWith(".png")
    ? "image/png"
    : profile.ogImage.endsWith(".webp")
      ? "image/webp"
      : "image/jpeg";
  return {
    meta: [
      { title: profile.title },
      { name: "description", content: profile.description },
      { name: "keywords", content: profile.keywords },
      { name: "robots", content: profile.robots },
      ...(profile.themeColor ? [{ name: "theme-color", content: profile.themeColor }] : []),
      { property: "og:site_name", content: profile.siteName },
      { property: "og:title", content: profile.ogTitle },
      { property: "og:description", content: profile.ogDescription },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "en_US" },
      { property: "og:url", content: profile.canonicalUrl },
      { property: "og:image", content: profile.ogImage },
      { property: "og:image:secure_url", content: profile.ogImage },
      { property: "og:image:type", content: ogImageType },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: profile.ogImageAlt },
      { property: "article:modified_time", content: `${LASTMOD}T00:00:00Z` },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: profile.twitterTitle },
      { name: "twitter:description", content: profile.twitterDescription },
      { name: "twitter:image", content: profile.ogImage },
      { name: "twitter:image:alt", content: profile.ogImageAlt },
    ],
    links: [
      { rel: "canonical", href: profile.canonicalUrl },
      { rel: "alternate", hrefLang: "en", href: profile.canonicalUrl },
      { rel: "alternate", hrefLang: "x-default", href: profile.canonicalUrl },
      { rel: "preload", as: "image", href: profile.iconHref },
      { rel: "icon", href: profile.iconHref, type: profile.iconHref.endsWith(".svg") ? "image/svg+xml" : "image/png" },
      { rel: "shortcut icon", href: profile.iconHref },
      { rel: "apple-touch-icon", href: profile.iconHref },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify(profile.jsonLd),
      },
    ],
  };
}

/**
 * HTTP 301 canonical host redirect for server-side requests across `sparrowx.net`
 * and all product subdomains.
 *
 * Enforces strict host isolation:
 * 1. Legacy path mirrors on `sparrowx.net` / `www.sparrowx.net` (`/db`, `/shield`, `/drop`,
 *    `/keys`, `/infra`, `/deploy`, `/ai`, `/agents`, `/dpdp`, `/gateway`) 301 to their canonical subdomain.
 * 2. Cross-subdomain path leaks (e.g. `db.sparrowx.net/infra`, `sec.sparrowx.net/story`,
 *    `api.sparrowx.net/db`) 301 directly to the owning canonical host in a single hop.
 * 3. Localhost / non-production hosts always return `null` so local routing stays intact.
 */
export function resolveCanonicalSubdomainRedirect(
  rawHost: string | null | undefined,
  pathname: string,
  search: string,
): string | null {
  const host = normalizeSeoHostname(rawHost);
  if (!host || (host !== "sparrowx.net" && !host.endsWith(".sparrowx.net"))) {
    return null;
  }

  // Never intercept APIs, PostgREST, server functions, static assets, or external apps
  if (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/rest/") ||
    pathname.startsWith("/_serverFn") ||
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/logos/") ||
    pathname.startsWith("/3d/") ||
    pathname.startsWith("/xdp/") ||
    /\.[a-z0-9]{1,8}$/i.test(pathname)
  ) {
    return null;
  }

  // Skip wildcard tenant hosts (`*.ai.sparrowx.net`, `*.deploy.sparrowx.net`) & special hosts
  const prefix = host === "sparrowx.net" ? "" : host.slice(0, -".sparrowx.net".length);
  if (
    prefix === "admin" ||
    prefix === "console" ||
    prefix === "php" ||
    prefix === "panel" ||
    prefix === "game" ||
    prefix === "game.dash" ||
    prefix === "game.panel" ||
    prefix === "netsec" ||
    prefix === "gamesec" ||
    prefix.startsWith("ingest.") ||
    prefix.endsWith(".ai") ||
    prefix.endsWith(".deploy")
  ) {
    return null;
  }

  const normalizedPath = pathname.replace(/\/+$/, "") || "/";
  const suffix = search || "";

  // Map every dedicated path to its canonical owner host + path
  const PATH_OWNERS: ReadonlyArray<{
    match: (p: string) => boolean;
    ownerHost: string;
    destPath: (p: string) => string;
  }> = [
    { match: (p) => p === "/db", ownerHost: "db.sparrowx.net", destPath: () => "/" },
    { match: (p) => p === "/shield", ownerHost: "sec.sparrowx.net", destPath: () => "/" },
    { match: (p) => p === "/drop", ownerHost: "file.sparrowx.net", destPath: () => "/" },
    { match: (p) => p === "/f" || p.startsWith("/f/"), ownerHost: "file.sparrowx.net", destPath: (p) => p },
    { match: (p) => p === "/keys", ownerHost: "password.sparrowx.net", destPath: () => "/" },
    { match: (p) => p === "/gateway", ownerHost: "api.sparrowx.net", destPath: () => "/" },
    { match: (p) => p === "/infra", ownerHost: "infra.sparrowx.net", destPath: () => "/" },
    {
      match: (p) => p === "/infra/dashboard" || p === "/infra/configure",
      ownerHost: "infra.sparrowx.net",
      destPath: (p) => p,
    },
    { match: (p) => p === "/deploy", ownerHost: "deploy.sparrowx.net", destPath: () => "/" },
    { match: (p) => p === "/ai", ownerHost: "ai.sparrowx.net", destPath: () => "/" },
    { match: (p) => p === "/agents", ownerHost: "agents.sparrowx.net", destPath: () => "/" },
    { match: (p) => p === "/dpdp", ownerHost: "dpdp.sparrowx.net", destPath: () => "/" },
    {
      match: (p) =>
        p === "/game" ||
        p.startsWith("/game/") ||
        p === "/story" ||
        p === "/terms" ||
        p === "/refund" ||
        p === "/security",
      ownerHost: "sparrowx.net",
      destPath: (p) => p,
    },
  ];

  for (const rule of PATH_OWNERS) {
    if (rule.match(normalizedPath)) {
      if (host !== rule.ownerHost) {
        return `https://${rule.ownerHost}${rule.destPath(normalizedPath)}${suffix}`;
      }
      return null;
    }
  }

  // Canonicalize www.sparrowx.net -> https://sparrowx.net
  if (host === "www.sparrowx.net") {
    return `https://sparrowx.net${pathname}${suffix}`;
  }

  return null;
}

/**
 * Generates a host-specific robots.txt so each subdomain owns its own sitemap
 * and sparrowx.net never indexes duplicate subdomain path mirrors or private dashboards.
 */
export function buildHostRobotsTxt(rawHost: string | null | undefined): string {
  const key = resolveSeoProfileKeyForHost(rawHost);

  const aiAndSearchCrawlers = [
    "User-agent: Googlebot",
    "Allow: /",
    "",
    "User-agent: Bingbot",
    "Allow: /",
    "",
    "User-agent: GPTBot",
    "Allow: /",
    "",
    "User-agent: OAI-SearchBot",
    "Allow: /",
    "",
    "User-agent: ChatGPT-User",
    "Allow: /",
    "",
    "User-agent: ClaudeBot",
    "Allow: /",
    "",
    "User-agent: PerplexityBot",
    "Allow: /",
    "",
    "User-agent: Google-Extended",
    "Allow: /",
    "",
    "User-agent: Applebot",
    "Allow: /",
    "",
  ];

  if (key === "master") {
    return [
      ...aiAndSearchCrawlers,
      "User-agent: *",
      "Allow: /",
      "Allow: /game",
      "Allow: /story",
      "Allow: /docs",
      "Allow: /security",
      "Allow: /terms",
      "Allow: /refund",
      "Allow: /llms.txt",
      "Allow: /.well-known/security.txt",
      "Disallow: /db",
      "Disallow: /shield",
      "Disallow: /drop",
      "Disallow: /keys",
      "Disallow: /infra",
      "Disallow: /deploy",
      "Disallow: /ai",
      "Disallow: /agents",
      "Disallow: /dpdp",
      "Disallow: /gateway",
      "Disallow: /game/dashboard",
      "Disallow: /game/panel-launch",
      "Disallow: /infra/dashboard",
      "Disallow: /login",
      "Disallow: /shield-check",
      "Disallow: /deployments",
      "Disallow: /domains",
      "Disallow: /usage",
      "Disallow: /projects/",
      "Disallow: /deploy/new",
      "Disallow: /f/",
      "Disallow: /api/",
      "Disallow: /rest/",
      "",
      "Sitemap: https://sparrowx.net/sitemap.xml",
      "",
    ].join("\n");
  }

  const profile = SEO_PROFILES[key];
  const origin = profile.canonicalUrl.replace(/\/+$/, "");

  return [
    ...aiAndSearchCrawlers,
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "Disallow: /rest/",
    "Disallow: /login",
    "Disallow: /shield-check",
    "Disallow: /dashboard",
    "Disallow: /game/dashboard",
    "Disallow: /infra/dashboard",
    "Disallow: /deployments",
    "Disallow: /domains",
    "Disallow: /usage",
    "Disallow: /projects/",
    "Disallow: /deploy/new",
    "Disallow: /f/",
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
}

/**
 * Generates a strictly single-host sitemap.xml (100% compliant with Google Sitemap Protocol)
 * so every subdomain has a clean, isolated index with zero cross-host or duplicate URL pollution.
 */
export function buildHostSitemapXml(rawHost: string | null | undefined): string {
  const key = resolveSeoProfileKeyForHost(rawHost);

  if (key === "master") {
    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
  <url>
    <loc>https://sparrowx.net/</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
    <image:image>
      <image:loc>https://sparrowx.net/logos/sparrowx-main.png</image:loc>
      <image:title>SparrowX Technologies Official Platform</image:title>
    </image:image>
  </url>
  <url>
    <loc>https://sparrowx.net/game</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.95</priority>
    <image:image>
      <image:loc>https://sparrowx.net/logos/sparrowx-main.png</image:loc>
      <image:title>SparrowX Game Hosting — FiveM, Minecraft, SA-MP and Discord Bot Servers</image:title>
    </image:image>
  </url>
  <url>
    <loc>https://sparrowx.net/story</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>
  <url>
    <loc>https://sparrowx.net/security</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>
  <url>
    <loc>https://sparrowx.net/terms</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>
  <url>
    <loc>https://sparrowx.net/refund</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>
  <url>
    <loc>https://sparrowx.net/docs</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>https://sparrowx.net/docs/db</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.75</priority>
  </url>
  <url>
    <loc>https://sparrowx.net/docs/infra</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.75</priority>
  </url>
  <url>
    <loc>https://sparrowx.net/docs/shield</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.75</priority>
  </url>
  <url>
    <loc>https://sparrowx.net/docs/game</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.75</priority>
  </url>
  <url>
    <loc>https://sparrowx.net/docs/drop</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>
  <url>
    <loc>https://sparrowx.net/docs/keys</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>
  <url>
    <loc>https://sparrowx.net/docs/api</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.75</priority>
  </url>
  <url>
    <loc>https://sparrowx.net/docs/errors</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>
</urlset>
`;
  }

  const profile = SEO_PROFILES[key];
  const extraUrls =
    key === "infra"
      ? `  <url>
    <loc>https://infra.sparrowx.net/infra/configure</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>\n`
      : key === "netsec"
        ? `  <url>
    <loc>https://netsec.sparrowx.net/docs</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>\n`
        : "";
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
  <url>
    <loc>${profile.canonicalUrl}</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
    <image:image>
      <image:loc>${profile.ogImage}</image:loc>
      <image:title>${profile.ogImageAlt}</image:title>
    </image:image>
  </url>
${extraUrls}</urlset>
`;
}
