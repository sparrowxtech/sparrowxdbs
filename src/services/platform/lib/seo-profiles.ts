import { IAAS_ONLY_REVIEW_MODE } from "@/services/security/lib/compliance-mode";
import { ENGINEERING_GUIDES, isValidGuideSlug } from "@/services/platform/lib/guides-catalog";

export type SeoProfileKey =
  | "master"
  | "game"
  | "infra"
  | "db"
  | "drop"
  | "gateway"
  | "netsec"
  | "deploy";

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

const LASTMOD = "2026-12-25";

export const SPARROWX_INSTAGRAM_URL = "https://www.instagram.com/sparrowxsec/";
export const SPARROWX_DISCORD_URL = "https://discord.gg/JutnArETVD";
export const SPARROWX_WHATSAPP_URL = "https://wa.me/919025056678";

export const SPARROWX_OFFICIAL_SOCIALS = (
  IAAS_ONLY_REVIEW_MODE
    ? [SPARROWX_WHATSAPP_URL, SPARROWX_INSTAGRAM_URL]
    : [SPARROWX_DISCORD_URL, SPARROWX_WHATSAPP_URL, SPARROWX_INSTAGRAM_URL]
) as readonly string[];

export const MASTER_FAQ_ITEMS = (
  IAAS_ONLY_REVIEW_MODE
    ? [
        {
          question: "What cloud and security products are included in SparrowX?",
          answer:
            "SparrowX unites developer cloud and security platforms under one account: Cloud DB (managed PostgreSQL 16 with live Realtime SSE and pgvector), Deploy PaaS, NetSec Guard (L3/L4/L7 DDoS protection & WireGuard tunnels), API Gateway, and Drop File Vault.",
        },
        {
          question: "Where are SparrowX platform nodes hosted and what currency is pricing in?",
          answer:
            "Primary database and edge nodes operate in Mumbai, India (IN · BOM), backed by low-latency domestic routing. All plans are transparently priced in INR (₹) with zero surprise bandwidth overage fees.",
        },
        {
          question: "Does SparrowX include automated diagnostics and DDoS protection?",
          answer:
            "Yes. NetSec Guard provides always-on L3/L4/L7 DDoS mitigation, kernel eBPF/XDP scrubbing, and WireGuard origin cloaking across your deployed servers and APIs.",
        },
        {
          question: "How can I contact SparrowX engineering support?",
          answer:
            "Reach our engineering team directly via email (support@sparrowx.net), WhatsApp (+91 90250 56678), Instagram (@sparrowxsec), or via the direct Contact Engineering form on sparrowx.net.",
        },
        {
          question: "How does SparrowX protect user privacy and data security?",
          answer:
            "Every Cloud DB tenant receives an isolated PostgreSQL database and least-privilege role, SparrowX Drop encrypts files locally in your browser with AES-256-GCM before upload, and security disclosures are handled via security@sparrowx.net and /.well-known/security.txt.",
        },
      ]
    : [
        {
          question: "What cloud and security services are included in SparrowX?",
          answer:
            "SparrowX unites developer cloud and security platforms under one account: Cloud Infra (Enterprise ECC KVM VPS and Dedicated VDS in Mumbai, India), Cloud DB (managed PostgreSQL 16 with live Realtime SSE and pgvector), Deploy PaaS, NetSec Guard, Game Hosting (321+ eggs with unified billing & 1-click Game Panel SSO), API Gateway, and Drop File Vault.",
        },
        {
          question: "Where are SparrowX servers hosted and what currency is pricing in?",
          answer:
            "Primary compute and database nodes operate in Mumbai, India (IN · BOM), backed by direct domestic routing. All plans are transparently priced in INR (₹) with zero surprise bandwidth overage fees.",
        },
        {
          question: "Does SparrowX include automated error diagnostics and DDoS protection?",
          answer:
            "Yes. SparrowX Game Hosting includes a Master Auto-Fix engine covering all 321+ eggs (auto-fixing EULA, missing JARs, Java versions, port binds, dependencies, and crash recovery) plus unified Paymenter client billing and tickets. SparrowX Cloud Infra includes deep VPS/VDS diagnostics and one-click auto-repair, and NetSec Guard provides always-on L3/L4/L7 DDoS mitigation with WireGuard origin cloaking.",
        },
        {
          question: "How can I contact SparrowX engineering support?",
          answer:
            "Reach our engineering team directly on Discord (discord.gg/JutnArETVD), WhatsApp (+91 90250 56678), Instagram (@sparrowxsec), or via the direct Contact Engineering form on sparrowx.net.",
        },
        {
          question: "How does SparrowX protect user privacy and data security?",
          answer:
            "Every Cloud DB tenant receives an isolated PostgreSQL database and least-privilege role, SparrowX Drop encrypts files locally in your browser with AES-256-GCM before upload, and security disclosures are handled via security@sparrowx.net and /.well-known/security.txt.",
        },
      ]
) as readonly { readonly question: string; readonly answer: string }[];

export const SEO_PROFILES: Record<SeoProfileKey, SeoProfile> = {
  /**
   * MASTER BRAND HUB — ONLY ranks for SparrowX brand & ecosystem queries.
   * Deliberately avoids competing with generic "security", "hosting", "database",
   * or "file sharing" queries owned by dedicated subdomains.
   */
  master: {
    key: "master",
    siteName: "SparrowX",
    canonicalUrl: "https://sparrowx.net/",
    title: IAAS_ONLY_REVIEW_MODE
      ? "SparrowX — Managed Databases, Deploy PaaS & NetSec DDoS Defense"
      : "SparrowX — India Cloud VPS, Managed Databases & Game Hosting",
    description: IAAS_ONLY_REVIEW_MODE
      ? "SparrowX Technologies: Managed PostgreSQL 16 databases, Deploy PaaS, NetSec Guard DDoS defense & WireGuard tunnels, API Gateway, and encrypted file drop."
      : "SparrowX Technologies: Mumbai, India KVM VPS, managed PostgreSQL 16, NetSec DDoS defense, game hosting, Deploy PaaS, and encrypted file drop.",
    keywords:
      "sparrowx, sparrowx.net, sparrowx technologies, sparrowx cloud, sparrowx iaas, sparrowx client area, sparrowx login, sparrowx ecosystem",
    ogTitle: IAAS_ONLY_REVIEW_MODE
      ? "SparrowX — Managed Databases, Deploy PaaS & NetSec Guard"
      : "SparrowX — Cloud Infra, Managed Databases, Game Hosting & NetSec",
    ogDescription: IAAS_ONLY_REVIEW_MODE
      ? "Developer cloud platform for managed PostgreSQL databases, Deploy PaaS, REST APIs, NetSec Guard DDoS protection, and encrypted file transfer."
      : "One account for Mumbai, India VPS/VDS, managed PostgreSQL 16, Deploy PaaS, Game Hosting, NetSec Guard, REST APIs, and encrypted file drop.",
    ogImage: "https://sparrowx.net/logos/sparrowx-main.jpg",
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
            width: 1024,
            height: 1024,
            caption: "SparrowX Technologies Official Emblem",
          },
          image: "https://sparrowx.net/logos/sparrowx-main.jpg",
          description: IAAS_ONLY_REVIEW_MODE
            ? "SparrowX Technologies provides developer cloud and security products across dedicated subdomains: SparrowX Cloud DB (db.sparrowx.net), SparrowX Deploy (deploy.sparrowx.net), SparrowX NetSec Guard (netsec.sparrowx.net), SparrowX API Gateway (api.sparrowx.net), SparrowX Drop (file.sparrowx.net)."
            : "SparrowX Technologies provides cloud and security products across dedicated subdomains: SparrowX NetSec Guard (netsec.sparrowx.net), SparrowX Cloud Infra (infra.sparrowx.net), SparrowX Cloud DB (db.sparrowx.net), SparrowX Deploy (deploy.sparrowx.net), SparrowX Game Hosting (sparrowx.net/game), SparrowX API Gateway (api.sparrowx.net), SparrowX Drop (file.sparrowx.net).",
          email: "support@sparrowx.net",
          telephone: "+91-90250-56678",
          foundingDate: "2025",
          areaServed: ["IN", "Global"],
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
              ...(!IAAS_ONLY_REVIEW_MODE
                ? [
                    {
                      "@type": "Offer",
                      itemOffered: {
                        "@type": "Service",
                        name: "SparrowX Game Hosting",
                        url: "https://sparrowx.net/game",
                        serviceType: "Game Server Hosting",
                      },
                    },
                  ]
                : []),
              ...(!IAAS_ONLY_REVIEW_MODE
                ? [
                    {
                      "@type": "Offer",
                      itemOffered: {
                        "@type": "Service",
                        name: "SparrowX Cloud Infra",
                        url: "https://infra.sparrowx.net/",
                        serviceType: "Bare Metal & KVM VPS Hosting",
                      },
                    },
                  ]
                : []),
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
                  name: "SparrowX API Gateway",
                  url: "https://api.sparrowx.net/",
                  applicationCategory: "DeveloperApplication",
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
          dateModified: LASTMOD,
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
          inLanguage: "en",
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
   * GAME HOSTING OWNER — Exclusively owns "hosting", "game hosting", FiveM,
   * Minecraft, SA-MP, and Discord bot hosting searches.
   */
  game: {
    key: "game",
    siteName: "SparrowX Game Hosting",
    canonicalUrl: "https://sparrowx.net/game",
    title: "SparrowX Game Hosting — FiveM, Minecraft & Bot Servers India (₹49/mo)",
    description:
      "Host low-ping FiveM, Minecraft, SA-MP & 24/7 Discord bots in India from ₹49/mo with NVMe Gen4, DDoS defense, 1-click Game Panel SSO & free Batch #1 slots.",
    keywords:
      "game hosting, server hosting, hosting india, fivem server hosting, fivem hosting india, minecraft server hosting india, samp server hosting, discord bot hosting 24/7, low ping game hosting, game panel hosting, free game server india, nvme game server hosting, ddos protected game hosting, sparrowx game hosting",
    ogTitle: "SparrowX Game Hosting — Low-Ping FiveM, Minecraft, SA-MP & Bot Servers (₹49/mo)",
    ogDescription:
      "NVMe Gen4 game server hosting in India & Asia with 12–15ms ping, DDoS protection, 1-click Game Panel SSO, unified billing & tickets, and free Batch #1 slots.",
    ogImage: "https://sparrowx.net/logos/sparrowx-main.jpg",
    ogImageAlt: "SparrowX Game Hosting — FiveM, Minecraft, SA-MP & Discord Bot Servers",
    twitterTitle: "SparrowX Game Hosting — FiveM, Minecraft, SA-MP & Bot Hosting (₹49/mo)",
    twitterDescription:
      "12ms India & Asia NVMe Gen4 game servers with DDoS protection, 1-click Game Panel SSO, unified billing, and free Batch #1 slots.",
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
          image: "https://sparrowx.net/logos/sparrowx-main.jpg",
          description:
            "Low-ping NVMe Gen4 game server hosting for FiveM (GTA V RP), Minecraft, SA-MP, and 24/7 Discord bots with 1-click Game Panel SSO, unified billing & support tickets, L4/L7 DDoS protection, and free Batch #1 server slots.",
          provider: {
            "@type": "Organization",
            name: "SparrowX Technologies",
            url: "https://sparrowx.net/",
          },
          areaServed: ["India", "Global"],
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
                text: "All game nodes run on high-clock enterprise SparrowX Compute processors with NVMe Gen4 SSDs in India data centers, delivering 12–15ms latency across India and sub-second DDoS mitigation.",
              },
            },
            {
              "@type": "Question",
              name: "Does every game server include Game Panel access and billing management?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "Yes. Every server is automatically provisioned on our SparrowX Game Panel at game.panel.sparrowx.net with 1-click SSO login, live console, SFTP/file manager, backups, and MySQL allocations — paired with unified invoices, renewals, and support tickets inside the Game Client Area.",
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
    title: "SparrowX Cloud Infra — Mumbai, India VPS & Dedicated VDS",
    description:
      "Deploy Enterprise ECC KVM VPS & Dedicated VDS in Mumbai, India (IN · BOM) with dedicated IPv4 allocation and zero surprise overage fees.",
    keywords:
      "india vps, mumbai vps, budget game server vps, enterprise ecc game hosting, sparrowx compute vps, dedicated vds mumbai, dedicated vds india, kvm vps india, soft cap bandwidth vps, ddos protected vps, sparrowx infra, infra.sparrowx.net",
    ogTitle: "SparrowX Cloud Infra — Mumbai, India VPS & Dedicated VDS",
    ogDescription:
      "Enterprise ECC VPS & Dedicated VDS in Mumbai, India (IN · BOM) with transparent INR pricing and zero surprise overage fees.",
    ogImage: "https://infra.sparrowx.net/3d/cloud-infra-server.jpg",
    ogImageAlt: "SparrowX Cloud Infra — Mumbai, India VPS & Dedicated VDS",
    twitterTitle: "SparrowX Cloud Infra — Mumbai, India VPS & Dedicated VDS",
    twitterDescription:
      "Enterprise ECC VPS & Dedicated VDS in Mumbai, India (IN · BOM) with transparent INR pricing and zero surprise overage bills.",
    iconHref: "/logos/sparrowx-silver.png",
    themeColor: "#0EA5E9",
    robots: IAAS_ONLY_REVIEW_MODE
      ? "noindex, nofollow"
      : "index, follow, max-image-preview:large, max-snippet:-1",
    jsonLd: {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "Service",
          "@id": "https://infra.sparrowx.net/#service",
          name: "SparrowX Cloud Infra — Mumbai, India VPS & Dedicated VDS",
          serviceType: "Cloud VPS & Virtual Dedicated Server (VDS) Hosting",
          url: "https://infra.sparrowx.net/",
          image: "https://infra.sparrowx.net/3d/cloud-infra-server.jpg",
          description:
            "Enterprise ECC KVM VPS and 1:1 pinned-core VDS in our Mumbai, India (IN · BOM) infrastructure node with automatic dedicated IPv4 allocation.",
          areaServed: ["India"],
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
              name: "How does automatic IPv4 allocation work for Mumbai, India VPS deployments?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "Our Mumbai, India (IN · BOM) node maintains a dedicated IPv4 pool. When you deploy in Mumbai, India, an available dedicated IPv4 is assigned automatically—and if the pool is temporarily exhausted, your server queues by priority and receives its dedicated IPv4 automatically as soon as capacity is added.",
              },
            },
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
              name: "What workloads run best on SparrowX Enterprise ECC Compute servers?",
              acceptedAnswer: {
                "@type": "Answer",
                text: "SparrowX Enterprise ECC Compute servers deliver dependable multi-core stability and maximum memory per dollar for game server hosting, production databases, Docker/Kubernetes stacks, web apps, and 24/7 enterprise backends.",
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
    ogImage: "https://db.sparrowx.net/logos/sparrowx-db.jpg",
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
    ogImage: "https://file.sparrowx.net/logos/sparrowx-drop.jpg",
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
    ogImage: "https://api.sparrowx.net/logos/sparrowx-network.jpg",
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
    title: "SparrowX NetSec — India L3/L4/L7 DDoS Protection, XDP & WireGuard",
    description:
      "Stop DDoS attacks before they reach your server with SparrowX NetSec (netsec.sparrowx.net): Mumbai, India scrubbing PoP, kernel eBPF/XDP filtering, smart firewall, and WireGuard origin cloaking.",
    keywords:
      "linux ddos protection, game server ddos protection, india ddos mitigation, mumbai ddos protection, india ddos protection, xdp firewall, ebpf ddos mitigation, wireguard tunnel protection, syn flood mitigation, udp flood protection, sparrowx netsec, netsec.sparrowx.net",
    ogTitle: "SparrowX NetSec — Stop DDoS Attacks Before They Reach Your Server",
    ogDescription:
      "India L3/L4/L7 DDoS mitigation in Mumbai with kernel eBPF/XDP scrubbing, WireGuard tunnels, and live threat radar.",
    ogImage: "https://netsec.sparrowx.net/logos/sparrowx-netsec-3d.png",
    ogImageAlt: "SparrowX NetSec — Autonomous Linux & Game Server DDoS Protection",
    twitterTitle: "SparrowX NetSec — India L3/L4/L7 DDoS Protection & XDP Shield",
    twitterDescription:
      "Filter SYN, UDP, and HTTP floods at our Mumbai, India scrubbing PoP with eBPF/XDP scrubbing and WireGuard origin cloaking.",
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
            "India L3/L4/L7 DDoS protection platform powered by our Mumbai, India scrubbing PoP, eBPF/XDP filtering, smart firewall orchestration, WireGuard origin cloaking, and live threat radar.",
          provider: {
            "@type": "Organization",
            name: "SparrowX Technologies",
            url: "https://sparrowx.net/",
          },
          featureList: [
            "Real-Time SYN, UDP, ICMP, and HTTP Flood Mitigation (<1s)",
            "Mumbai, India Low-Latency Scrubbing PoP (IN · BOM)",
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
                text: "SparrowX NetSec routes inbound traffic through our Mumbai, India edge PoP, strips SYN/UDP/ICMP/HTTP floods at kernel eBPF/XDP speed, and forwards only clean traffic over an encrypted WireGuard tunnel so attackers never see your real IP.",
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
    ogImage: "https://deploy.sparrowx.net/logos/sparrowx-network.jpg",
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
};

export function normalizeSeoHostname(rawHost: string | null | undefined): string {
  if (!rawHost) return "";
  return rawHost.split(",")[0]?.trim().toLowerCase().replace(/:\d+$/, "") ?? "";
}

export function resolveSeoProfileKeyForHost(rawHost: string | null | undefined): SeoProfileKey {
  const host = normalizeSeoHostname(rawHost);
  if (!host) return "master";
  if (host.startsWith("db.") || host.startsWith("studio.")) return "db";
  if (host.startsWith("file.") || host.startsWith("drop.") || host.startsWith("share.")) return "drop";
  if (host.startsWith("infra.") || host.startsWith("metal.") || host.startsWith("vps.")) return "infra";
  if (host.startsWith("deploy.")) return "deploy";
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

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function resolveOgImageDimensions(ogImageUrl: string): { width: string; height: string } {
  const lower = ogImageUrl.toLowerCase();
  if (lower.includes("/3d/cloud-infra-server.jpg")) {
    return { width: "800", height: "800" };
  }
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return { width: "1024", height: "1024" };
  }
  return { width: "256", height: "256" };
}

export function buildRouteHeadFromProfile(profile: SeoProfile) {
  const ogImageType = profile.ogImage.endsWith(".png")
    ? "image/png"
    : profile.ogImage.endsWith(".webp")
      ? "image/webp"
      : "image/jpeg";
  const ogImageDims = resolveOgImageDimensions(profile.ogImage);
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
      { property: "og:image:width", content: ogImageDims.width },
      { property: "og:image:height", content: ogImageDims.height },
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

const RETIRED_SEO_HOSTS = new Set([
  "sec.sparrowx.net",
  "shield.sparrowx.net",
  "password.sparrowx.net",
  "passwd.sparrowx.net",
  "pass.sparrowx.net",
  "keys.sparrowx.net",
  "ai.sparrowx.net",
  "agents.sparrowx.net",
  "dpdp.sparrowx.net",
  "dpd.sparrowx.net",
]);

/**
 * Returns true for permanently retired SparrowX subdomains and paths that should
 * serve HTTP `410 Gone` with `X-Robots-Tag: noindex, nofollow`.
 * Never matches `ingest.*` hosts or `/api/` / `/.well-known/` paths.
 */
export function isRetiredSeoRequest(
  rawHost: string | null | undefined,
  pathname: string,
): boolean {
  const host = normalizeSeoHostname(rawHost);
  if (pathname.startsWith("/api/") || pathname.startsWith("/.well-known/")) {
    return false;
  }
  if (host.startsWith("ingest.")) {
    return false;
  }
  if (RETIRED_SEO_HOSTS.has(host)) {
    return true;
  }
  const normalizedPath = pathname.replace(/\/+$/, "").toLowerCase() || "/";
  return (
    normalizedPath === "/shield" ||
    normalizedPath.startsWith("/shield/") ||
    normalizedPath === "/shield-check" ||
    normalizedPath.startsWith("/shield-check/") ||
    normalizedPath === "/keys" ||
    normalizedPath.startsWith("/keys/") ||
    normalizedPath === "/docs/shield" ||
    normalizedPath.startsWith("/docs/shield/") ||
    normalizedPath === "/docs/keys" ||
    normalizedPath.startsWith("/docs/keys/") ||
    normalizedPath === "/ai" ||
    normalizedPath.startsWith("/ai/") ||
    normalizedPath === "/agents" ||
    normalizedPath.startsWith("/agents/") ||
    normalizedPath === "/dpdp" ||
    normalizedPath.startsWith("/dpdp/")
  );
}

/**
 * Returns true for private, authenticated, API, or utility paths that must emit
 * `X-Robots-Tag: noindex, nofollow` (and never advertise an indexable canonical).
 */
export function isNoIndexPath(
  rawHost: string | null | undefined,
  pathname: string,
): boolean {
  const host = normalizeSeoHostname(rawHost);
  if (
    host.startsWith("admin.") ||
    host.startsWith("console.") ||
    host.startsWith("ingest.")
  ) {
    return true;
  }
  const normalizedPath = pathname.replace(/\/+$/, "").toLowerCase() || "/";
  return (
    normalizedPath.startsWith("/api") ||
    normalizedPath.startsWith("/rest/") ||
    normalizedPath.startsWith("/_serverfn") ||
    normalizedPath === "/login" ||
    normalizedPath === "/billing" ||
    normalizedPath.startsWith("/billing/") ||
    normalizedPath === "/game/dashboard" ||
    normalizedPath === "/game/panel-launch" ||
    normalizedPath === "/infra/dashboard" ||
    normalizedPath === "/deploy/new" ||
    normalizedPath === "/deployments" ||
    normalizedPath === "/domains" ||
    normalizedPath === "/usage" ||
    normalizedPath.startsWith("/projects/") ||
    normalizedPath === "/f" ||
    normalizedPath.startsWith("/f/") ||
    normalizedPath === "/errors"
  );
}

/**
 * Returns the exact query-stripped canonical URL for public indexable HTML routes
 * so SSR responses can emit an HTTP `Link: <...>; rel="canonical"` header.
 * Returns `null` for private/noindex/API/unknown paths.
 */
export function resolveCanonicalUrlForRequest(
  rawHost: string | null | undefined,
  pathname: string,
): string | null {
  const host = normalizeSeoHostname(rawHost);
  if (isRetiredSeoRequest(host, pathname) || isNoIndexPath(host, pathname)) {
    return null;
  }
  const key = resolveSeoProfileKeyForHost(host);
  const normalizedPath = pathname.replace(/\/+$/, "").toLowerCase() || "/";

  if (key === "master") {
    if (normalizedPath === "/") return "https://sparrowx.net/";
    if (normalizedPath === "/game" && !IAAS_ONLY_REVIEW_MODE) return "https://sparrowx.net/game";
    if (normalizedPath === "/free-hosting" && !IAAS_ONLY_REVIEW_MODE) {
      return "https://sparrowx.net/free-hosting";
    }
    if (
      normalizedPath === "/story" ||
      normalizedPath === "/security" ||
      normalizedPath === "/privacy" ||
      normalizedPath === "/contact" ||
      normalizedPath === "/terms" ||
      normalizedPath === "/refund" ||
      normalizedPath === "/docs" ||
      normalizedPath === "/guides"
    ) {
      return `https://sparrowx.net${normalizedPath}`;
    }
    if (normalizedPath.startsWith("/guides/")) {
      const slug = normalizedPath.slice("/guides/".length);
      if (isValidGuideSlug(slug)) {
        return `https://sparrowx.net/guides/${slug}`;
      }
      return null;
    }
    return null;
  }

  if (key === "infra") {
    if (IAAS_ONLY_REVIEW_MODE) return null;
    if (normalizedPath === "/") return "https://infra.sparrowx.net/";
    if (normalizedPath === "/infra/configure") return "https://infra.sparrowx.net/infra/configure";
    return null;
  }

  if (key === "netsec") {
    if (normalizedPath === "/") return "https://netsec.sparrowx.net/";
    if (normalizedPath === "/docs") return "https://netsec.sparrowx.net/docs";
    return null;
  }

  if (normalizedPath === "/") {
    return SEO_PROFILES[key].canonicalUrl;
  }
  return null;
}

/**
 * HTTP 301 canonical host redirect for server-side requests across `sparrowx.net`
 * and all product subdomains.
 *
 * Enforces strict host isolation:
 * 1. Legacy path mirrors on `sparrowx.net` / `www.sparrowx.net` (`/db`, `/drop`,
 *    `/infra`, `/deploy`, `/gateway`) 301 to their canonical subdomain.
 * 2. Self-duplicate paths on their canonical subdomain (e.g. `db.sparrowx.net/db`)
 *    collapse to `/` in a single 301 hop.
 * 3. Cross-subdomain path leaks (e.g. `db.sparrowx.net/infra`, `api.sparrowx.net/db`)
 *    301 directly to the owning canonical host in a single hop.
 * 4. Trailing slashes on non-root public paths on `sparrowx.net` and `infra.sparrowx.net`
 *    strip cleanly to avoid duplicate URLs.
 * 5. Localhost / non-production hosts always return `null` so local routing stays intact.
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

  // Skip wildcard tenant hosts (`*.deploy.sparrowx.net`) & special hosts
  const prefix = host === "sparrowx.net" ? "" : host.slice(0, -".sparrowx.net".length);
  if (
    prefix === "admin" ||
    prefix === "console" ||
    prefix === "php" ||
    prefix === "panel" ||
    prefix === "game.panel" ||
    prefix === "netsec" ||
    prefix === "gamesec" ||
    prefix.startsWith("ingest.") ||
    prefix.endsWith(".deploy")
  ) {
    return null;
  }

  const normalizedPath = pathname.replace(/\/+$/, "") || "/";
  const suffix = search || "";

  // Canonicalize game.* alias subdomains directly to sparrowx.net/game* in one hop
  if (prefix === "game.dash" || prefix === "game-dash") {
    return `https://sparrowx.net/game/dashboard${suffix}`;
  }
  if (prefix === "game" || prefix.startsWith("game-")) {
    const gameSub =
      normalizedPath === "/" || normalizedPath === "/game"
        ? ""
        : normalizedPath.startsWith("/game/")
          ? normalizedPath.slice(5)
          : normalizedPath;
    return `https://sparrowx.net/game${gameSub}${suffix}`;
  }

  // Collapse self-duplicate legacy paths on their own canonical subdomain to `/`
  const SELF_DUPLICATE_PATHS: ReadonlyArray<{ ownerHost: string; path: string }> = [
    { ownerHost: "db.sparrowx.net", path: "/db" },
    { ownerHost: "infra.sparrowx.net", path: "/infra" },
    { ownerHost: "file.sparrowx.net", path: "/drop" },
    { ownerHost: "file.sparrowx.net", path: "/f" },
    { ownerHost: "deploy.sparrowx.net", path: "/deploy" },
    { ownerHost: "api.sparrowx.net", path: "/gateway" },
  ];
  for (const selfRule of SELF_DUPLICATE_PATHS) {
    if (host === selfRule.ownerHost && normalizedPath === selfRule.path) {
      return `https://${selfRule.ownerHost}/${suffix}`;
    }
  }

  // Map every dedicated path to its canonical owner host + path
  const PATH_OWNERS: ReadonlyArray<{
    match: (p: string) => boolean;
    ownerHost: string;
    destPath: (p: string) => string;
  }> = [
    { match: (p) => p === "/db", ownerHost: "db.sparrowx.net", destPath: () => "/" },
    { match: (p) => p === "/drop", ownerHost: "file.sparrowx.net", destPath: () => "/" },
    { match: (p) => p === "/f" || p.startsWith("/f/"), ownerHost: "file.sparrowx.net", destPath: (p) => p },
    { match: (p) => p === "/gateway", ownerHost: "api.sparrowx.net", destPath: () => "/" },
    { match: (p) => p === "/infra", ownerHost: "infra.sparrowx.net", destPath: () => "/" },
    {
      match: (p) => p === "/infra/dashboard" || p === "/infra/configure",
      ownerHost: "infra.sparrowx.net",
      destPath: (p) => p,
    },
    { match: (p) => p === "/deploy", ownerHost: "deploy.sparrowx.net", destPath: () => "/" },
    {
      match: (p) =>
        p === "/game" ||
        p.startsWith("/game/") ||
        p === "/free-hosting" ||
        p === "/story" ||
        p === "/terms" ||
        p === "/refund" ||
        p === "/security" ||
        p === "/privacy" ||
        p === "/contact" ||
        p === "/guides" ||
        p.startsWith("/guides/"),
      ownerHost: "sparrowx.net",
      destPath: (p) => p,
    },
  ];

  for (const rule of PATH_OWNERS) {
    if (rule.match(normalizedPath)) {
      if (host !== rule.ownerHost) {
        return `https://${rule.ownerHost}${rule.destPath(normalizedPath)}${suffix}`;
      }
      // Strip trailing slash on canonical non-root public path
      if (pathname.length > 1 && pathname.endsWith("/")) {
        return `https://${host}${normalizedPath}${suffix}`;
      }
      return null;
    }
  }

  // Strip trailing slash on /docs/ and /guides/ on sparrowx.net
  if (
    host === "sparrowx.net" &&
    pathname.length > 1 &&
    pathname.endsWith("/") &&
    (normalizedPath === "/docs" || normalizedPath === "/guides")
  ) {
    return `https://sparrowx.net${normalizedPath}${suffix}`;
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
    "User-agent: Mediapartners-Google",
    "Allow: /",
    "",
    "User-agent: AdsBot-Google",
    "Allow: /",
    "",
    "User-agent: Google-Display-Ads-Bot",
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
      "Allow: /ads.txt",
      ...(!IAAS_ONLY_REVIEW_MODE ? ["Allow: /game"] : []),
      "Allow: /story",
      "Allow: /docs",
      "Allow: /guides",
      "Allow: /privacy",
      "Allow: /contact",
      "Allow: /security",
      "Allow: /terms",
      "Allow: /refund",
      "Allow: /llms.txt",
      "Allow: /.well-known/security.txt",
      "Disallow: /db",
      "Disallow: /drop",
      "Disallow: /infra",
      "Disallow: /deploy",
      "Disallow: /gateway",
      "Disallow: /game/dashboard",
      "Disallow: /game/panel-launch",
      "Disallow: /infra/dashboard",
      "Disallow: /login",
      "Disallow: /billing",
      "Disallow: /errors",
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
    "Disallow: /billing",
    "Disallow: /errors",
    "Disallow: /dashboard",
    "Disallow: /game/dashboard",
    "Disallow: /game/panel-launch",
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
  </url>${
    !IAAS_ONLY_REVIEW_MODE
      ? `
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
    <loc>https://sparrowx.net/free-hosting</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.85</priority>
  </url>`
      : ""
  }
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
    <loc>https://sparrowx.net/privacy</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>
  <url>
    <loc>https://sparrowx.net/contact</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>
  <url>
    <loc>https://sparrowx.net/guides</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.9</priority>
  </url>
${ENGINEERING_GUIDES.map(
  (g) => `  <url>
    <loc>${escapeXml(`https://sparrowx.net/guides/${g.slug}`)}</loc>
    <lastmod>${escapeXml(g.updatedAt)}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.8</priority>
  </url>`,
).join("\n")}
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
    <loc>${escapeXml(profile.canonicalUrl)}</loc>
    <lastmod>${LASTMOD}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
    <image:image>
      <image:loc>${escapeXml(profile.ogImage)}</image:loc>
      <image:title>${escapeXml(profile.ogImageAlt)}</image:title>
    </image:image>
  </url>
${extraUrls}</urlset>
`;
}
