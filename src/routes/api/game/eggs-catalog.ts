import fs from "node:fs";
import path from "node:path";
import { createFileRoute } from "@tanstack/react-router";
import type { LivePteroEggSummary } from "@/services/game/server/ptero.server";

export interface EggSectionSummary {
  id: "games" | "applications" | "generic";
  title: string;
  nestName: string;
  nestId: number | null;
  repoUrl: string;
  commit: string;
  count: number;
}

export interface EggCatalogItem {
  id: string;
  section: "games" | "applications" | "generic";
  nestName: string;
  nestId: number | null;
  eggId: number | null;
  installed: boolean;
  name: string;
  category: string;
  description: string;
  author: string;
  dockerImage: string;
  repoPath: string;
}

export interface EggCatalogPayload {
  version: string;
  generatedAt: string;
  totalEggs: number;
  installedEggs?: number;
  sections: EggSectionSummary[];
  eggs: EggCatalogItem[];
}

function normalizeEggMatchKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/^egg[-_\s]+/i, "")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function inferSectionFromNestName(nestName: string): "games" | "applications" | "generic" {
  const lower = nestName.toLowerCase();
  if (/generic|runtime|language|rust generic|nodejs|python/i.test(lower)) return "generic";
  if (/app|bot|voice|database|discord|lavalink/i.test(lower)) return "applications";
  return "games";
}

/**
 * Overlays live installed Pterodactyl Panel nests & eggs onto the static 321-egg catalog
 * so `installed: true`, `nestId`, and `eggId` are always accurate inside Docker containers
 * even when host `/opt/sparrowxdbs/data` is separate from the container volume.
 */
export function enrichEggCatalogWithLivePanel(
  catalog: EggCatalogPayload,
  liveEggs: LivePteroEggSummary[],
): EggCatalogPayload {
  if (!liveEggs || liveEggs.length === 0) {
    return {
      ...catalog,
      installedEggs: catalog.eggs.filter((e) => e.installed).length,
    };
  }

  const byKey = new Map<string, LivePteroEggSummary>();
  const nestIdByName = new Map<string, number>();

  for (const live of liveEggs) {
    const key = normalizeEggMatchKey(live.eggName);
    if (key && !byKey.has(key)) {
      byKey.set(key, live);
    }
    const nKey = normalizeEggMatchKey(live.nestName);
    if (nKey && !nestIdByName.has(nKey)) {
      nestIdByName.set(nKey, live.nest);
    }
  }

  const matchedEggIds = new Set<number>();

  const enrichedEggs: EggCatalogItem[] = catalog.eggs.map((item) => {
    if (item.installed && item.nestId && item.eggId) {
      matchedEggIds.add(item.eggId);
      return item;
    }

    const nameKey = normalizeEggMatchKey(item.name);
    const repoBase = path.basename(item.repoPath || "", ".json");
    const repoKey = normalizeEggMatchKey(repoBase);

    const direct =
      (nameKey && byKey.get(nameKey)) ||
      (repoKey && byKey.get(repoKey)) ||
      liveEggs.find((l) => {
        const lk = normalizeEggMatchKey(l.eggName);
        if (!lk || lk.length < 4 || !nameKey || nameKey.length < 4) return false;
        return lk === nameKey || (lk.length >= 6 && nameKey.includes(lk));
      });

    if (!direct) return item;

    matchedEggIds.add(direct.egg);
    return {
      ...item,
      installed: true,
      nestId: direct.nest,
      eggId: direct.egg,
      nestName: direct.nestName || item.nestName,
      dockerImage: direct.dockerImage || item.dockerImage,
    };
  });

  // Append any custom Panel eggs that are not part of the static upstream catalog
  for (const live of liveEggs) {
    if (matchedEggIds.has(live.egg)) continue;
    const sec = inferSectionFromNestName(live.nestName);
    enrichedEggs.push({
      id: `${sec}:live-panel-${live.nest}-${live.egg}`,
      section: sec,
      nestName: live.nestName || "SparrowX Panel",
      nestId: live.nest,
      eggId: live.egg,
      installed: true,
      name: live.eggName || `Egg #${live.egg}`,
      category: live.nestName || "Custom",
      description: live.description || `Live installed runtime on SparrowX Game Panel (${live.nestName}).`,
      author: "sparrowx-panel",
      dockerImage: live.dockerImage || "",
      repoPath: `panel/nest-${live.nest}/egg-${live.egg}.json`,
    });
  }

  const enrichedSections: EggSectionSummary[] = catalog.sections.map((sec) => {
    const resolvedNestId =
      sec.nestId ?? nestIdByName.get(normalizeEggMatchKey(sec.nestName)) ?? null;
    const secCount = enrichedEggs.filter((e) => e.section === sec.id).length;
    return {
      ...sec,
      nestId: resolvedNestId,
      count: secCount,
    };
  });

  return {
    ...catalog,
    totalEggs: enrichedEggs.length,
    installedEggs: enrichedEggs.filter((e) => e.installed).length,
    sections: enrichedSections,
    eggs: enrichedEggs,
  };
}

function loadEggCatalogFromDisk(): EggCatalogPayload | null {
  const dataDir = process.env.SPARROWX_DATA_DIR || path.resolve(process.cwd(), "data");
  const candidates = [
    path.resolve(dataDir, "ptero-eggs-catalog.json"),
    path.resolve(process.cwd(), "data/ptero-eggs-catalog.json"),
    path.resolve(process.cwd(), ".output/public/data/ptero-eggs-catalog.json"),
    path.resolve(process.cwd(), "public/data/ptero-eggs-catalog.json"),
  ];

  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = fs.readFileSync(filePath, "utf-8");
      const parsed = JSON.parse(raw) as EggCatalogPayload;
      if (parsed && Array.isArray(parsed.sections) && Array.isArray(parsed.eggs)) {
        return parsed;
      }
    } catch {
      // Try next fallback catalog path
    }
  }
  return null;
}

export const Route = createFileRoute("/api/game/eggs-catalog")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { checkDbRateLimit, extractClientIp } = await import("@/services/database/server/db-auth.server");
        const ip = extractClientIp(request);
        const rate = checkDbRateLimit(`game-eggs-catalog:${ip}`, 60, 60_000);
        if (!rate.allowed) {
          return Response.json(
            {
              ok: false,
              code: "RATE_LIMITED",
              error: `Rate limit exceeded. Retry in ${rate.retryAfterSec}s.`,
              sections: [],
              eggs: [],
              totalEggs: 0,
              installedEggs: 0,
            },
            {
              status: 429,
              headers: {
                "Retry-After": String(rate.retryAfterSec),
                "Cache-Control": "no-store",
              },
            },
          );
        }

        const baseCatalog = loadEggCatalogFromDisk();
        if (!baseCatalog) {
          return Response.json(
            {
              ok: false,
              error: "Game egg catalog is currently syncing. Please check back shortly.",
              sections: [],
              eggs: [],
              totalEggs: 0,
              installedEggs: 0,
            },
            { status: 200, headers: { "Cache-Control": "no-cache" } },
          );
        }

        let liveEggs: LivePteroEggSummary[] = [];
        if (process.env.PTERO_APPLICATION_API_KEY?.trim()) {
          try {
            const { listLiveEggsCached } = await import("@/services/game/server/ptero.server");
            liveEggs = await listLiveEggsCached();
          } catch {
            // Gracefully serve static catalog if Panel API is unreachable
          }
        }

        const catalog = enrichEggCatalogWithLivePanel(baseCatalog, liveEggs);

        const url = new URL(request.url);
        const section = (url.searchParams.get("section") || "").trim().toLowerCase();
        const query = (url.searchParams.get("q") || "").trim().toLowerCase().slice(0, 100);

        let filtered = catalog.eggs;
        if (section === "games" || section === "applications" || section === "generic") {
          filtered = filtered.filter((e) => e.section === section);
        }
        if (query) {
          filtered = filtered.filter(
            (e) =>
              e.name.toLowerCase().includes(query) ||
              e.category.toLowerCase().includes(query) ||
              e.description.toLowerCase().includes(query),
          );
        }

        return Response.json(
          {
            ok: true,
            version: catalog.version,
            generatedAt: catalog.generatedAt,
            totalEggs: catalog.totalEggs,
            installedEggs: catalog.installedEggs ?? 0,
            sections: catalog.sections,
            eggs: filtered,
          },
          {
            status: 200,
            headers: { "Cache-Control": "no-cache, max-age=30" },
          },
        );
      },
    },
  },
});
