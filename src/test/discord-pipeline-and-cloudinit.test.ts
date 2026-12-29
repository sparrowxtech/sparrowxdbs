import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildDiscordTelemetryPayload,
  buildEventFingerprint,
  enforceDiscordEmbedBudget,
  explainDiscordTelemetryEvent,
  isBenignTelemetryNoise,
  resetDiscordPipelineStateForTests,
  sanitizeTelemetryFields,
} from "@/services/platform/server/discord-webhook.server";
import {
  clearInfraServerStoreForTests,
  inferOsKeyFromTemplateName,
  matchTemplateVmidForOs,
  type ProxmoxTemplateSummary,
} from "@/services/infra/server/proxmox.server";
import { enrichEggCatalogWithLivePanel, type EggCatalogPayload } from "@/routes/api/game/eggs-catalog";

describe("SparrowX Discord Diagnostic Pipeline, Proxmox Cloud-Init Templates & Pterodactyl Catalog Sync", () => {
  beforeEach(() => {
    resetDiscordPipelineStateForTests();
    clearInfraServerStoreForTests();
  });

  afterEach(() => {
    resetDiscordPipelineStateForTests();
    clearInfraServerStoreForTests();
  });

  it("drops benign browser extension, ResizeObserver, and aborted-fetch noise", () => {
    expect(
      isBenignTelemetryNoise({
        category: "error",
        title: "ResizeObserver loop completed with undelivered notifications.",
      }),
    ).toBe(true);

    expect(
      isBenignTelemetryNoise({
        category: "error",
        title: "Uncaught ReferenceError",
        stackTrace: "at inject (chrome-extension://abcdef123456/content.js:12:4)",
      }),
    ).toBe(true);

    expect(
      isBenignTelemetryNoise({
        category: "error",
        title: "AbortError: The operation was aborted",
      }),
    ).toBe(true);

    expect(
      isBenignTelemetryNoise({
        category: "error",
        title: "PostgreSQL Sovereign Cluster unreachable",
      }),
    ).toBe(false);
  });

  it("normalizes volatile reference IDs and visitor IPs so repeated errors share one fingerprint", () => {
    const fp1 = buildEventFingerprint({
      category: "error",
      service: "SparrowX Diagnostics Ingest",
      title: "Diagnostic Report · DATABASE_TIMEOUT (SPX-ERR-20261213-7A3F)",
      ip: "203.0.113.10",
      url: "https://db.sparrowx.net/studio?tab=sql",
    });
    const fp2 = buildEventFingerprint({
      category: "error",
      service: "SparrowX Diagnostics Ingest",
      title: "Diagnostic Report · DATABASE_TIMEOUT (SPX-ERR-20261213-99BC)",
      ip: "198.51.100.88",
      url: "https://db.sparrowx.net/studio?tab=logs",
    });

    expect(fp1).toBe(fp2);
  });

  it("enriches errors with Where, Why Shown, Meaning, and How To Fix across Proxmox, Pterodactyl, DB, and SSR", () => {
    const pveAuth = explainDiscordTelemetryEvent({
      category: "deploy",
      severity: "high",
      service: "SparrowX Auto-Deploy (Proxmox)",
      title: "VPS Provisioning Failed — node1.sparrowx.net",
      description: "Proxmox API HTTP 401: authentication failure / invalid PVEAPIToken",
    });
    expect(pveAuth).not.toBeNull();
    expect(pveAuth?.errorCode).toBe("SPX_PROXMOX_AUTH");
    expect(pveAuth?.location).toContain("proxmox.server.ts");
    expect(pveAuth?.whyShown).toMatch(/PVEAPIToken/i);
    expect(pveAuth?.meaning).toMatch(/Cloud-Init/i);
    expect(pveAuth?.howToFix).toMatch(/PROXMOX_TOKEN_SECRET/);

    const pteroErr = explainDiscordTelemetryEvent({
      category: "error",
      severity: "high",
      service: "SparrowX Game Hosting",
      title: "Game Deploy Failed (Refunded 399 Coins) · FiveM Starter",
      description: "Pterodactyl Panel [422]: No free allocations on Wings node",
    });
    expect(pteroErr?.errorCode).toBe("SPX_PTERO_DEPLOY");
    expect(pteroErr?.location).toContain("ptero.server.ts");
    expect(pteroErr?.meaning).toMatch(/refunded/i);
    expect(pteroErr?.howToFix).toMatch(/sparrowx-eggs sync/);

    // Scrubs inline bearer/PVE/Ptero tokens inside arbitrary field strings
    const scrubbed = sanitizeTelemetryFields({
      Detail: "Failed header PVEAPIToken=dashboard@pve!webapp=afdfa626-b248 and ptla_AbCdEf1234567890",
    });
    expect(scrubbed[0]?.value).not.toContain("afdfa626");
    expect(scrubbed[0]?.value).not.toContain("ptla_AbCdEf1234567890");
    expect(scrubbed[0]?.value).toContain("[REDACTED_SECRET]");
  });

  it("builds adaptive, branded Discord embeds and strictly enforces the 6,000-char embed budget", () => {
    const payload = buildDiscordTelemetryPayload(
      {
        category: "error",
        severity: "high",
        service: "SparrowX Auto-Deploy (Proxmox)",
        title: "VPS Provisioning Failed — node1.sparrowx.net",
        description: "Proxmox API HTTP 401: invalid PVEAPIToken",
        ip: "203.0.113.5",
        url: "https://infra.sparrowx.net/api/infra/servers/provision",
        fields: {
          Node: "spa",
          Plan: "vps-starter",
          Order: "SPX-TEST-01",
        },
      },
      {
        eventId: "SPX-LOG-TEST1",
        suppressedPrior: 3,
        hostTag: "vps-sg-01",
        timestampIso: "2026-12-26T10:00:00.000Z",
      },
    );

    expect(payload.username).toBe("SparrowX Operations & SOC");
    expect(payload.avatar_url).toBe("https://sparrowx.net/sparrowx-logo.png");
    expect(payload.allowed_mentions.parse).toEqual([]);
    const embed = payload.embeds[0]!;
    expect(embed.author?.icon_url).toBe("https://sparrowx.net/sparrowx-logo.png");
    expect(embed.description).toContain("🟠 HIGH");
    expect(embed.description).toContain("SPX_PROXMOX_AUTH");
    expect(embed.description).toContain("+3");
    expect(embed.description).toContain("<t:");

    // All structured fields are full-width (no jagged inline collapse)
    const fieldNames = (embed.fields ?? []).map((f) => f.name);
    expect(fieldNames).toContain("Details");
    expect(fieldNames).toContain("📍 Diagnosis");
    expect(fieldNames).toContain("🛠️ Recommended Fix");
    for (const f of embed.fields ?? []) {
      expect(f.inline).toBe(false);
    }

    // Bare URL wrapped in angle brackets so Discord doesn't render giant link cards
    const detailsField = embed.fields!.find((f) => f.name === "Details")!;
    expect(detailsField.value).toContain("<https://infra.sparrowx.net/api/infra/servers/provision>");

    // Oversized worst-case embed stays strictly <= 5400 chars (well under Discord's 6000 hard limit)
    const oversized = enforceDiscordEmbedBudget({
      author: { name: "A".repeat(400) },
      title: "T".repeat(400),
      description: `\`\`\`txt\n${"E".repeat(4500)}\n\`\`\``,
      fields: Array.from({ length: 28 }, (_, i) => ({
        name: `Field ${i}`,
        value: "X".repeat(1200),
        inline: false,
      })),
      footer: { text: "F".repeat(2500) },
    });
    expect(oversized.author!.name.length).toBeLessThanOrEqual(256);
    expect(oversized.title!.length).toBeLessThanOrEqual(256);
    expect(oversized.fields!.length).toBeLessThanOrEqual(25);
    expect(oversized.footer!.text.length).toBeLessThanOrEqual(2048);
    const totalLen =
      (oversized.author?.name.length ?? 0) +
      (oversized.title?.length ?? 0) +
      (oversized.description?.length ?? 0) +
      (oversized.footer?.text.length ?? 0) +
      (oversized.fields ?? []).reduce((sum, f) => sum + f.name.length + f.value.length, 0);
    expect(totalLen).toBeLessThanOrEqual(5400);
    const fenceCount = (oversized.description?.match(/```/g) || []).length;
    expect(fenceCount % 2).toBe(0);
  });

  it("accurately maps all Proxmox Cloud-Init templates (VMIDs 9001-9025) without distro version collisions", () => {
    const importedNames: Array<[number, string, string]> = [
      [9001, "ubuntu-24.04-lts", "ubuntu-24-04"],
      [9002, "ubuntu-22.04-lts", "ubuntu-22-04"],
      [9003, "debian-12-bookworm", "debian-12"],
      [9004, "almalinux-9", "almalinux-9"],
      [9005, "rockylinux-9", "rocky-9"],
      [9017, "oracle-linux-9", "oracle-9"],
      [9018, "oracle-linux-8", "oracle-8"],
      [9019, "almalinux-8", "almalinux-8"],
      [9020, "rockylinux-8", "rocky-8"],
      [9021, "debian-11-bullseye", "debian-11"],
      [9022, "ubuntu-20.04-lts", "ubuntu-20-04"],
      [9023, "opensuse-tumbleweed", "opensuse-tumbleweed"],
      [9024, "gentoo-linux", "gentoo"],
      [9025, "kali-linux-cloud", "kali-latest"],
    ];

    const templates: ProxmoxTemplateSummary[] = importedNames.map(([vmid, name]) => ({
      vmid,
      name,
      osKey: inferOsKeyFromTemplateName(name),
    }));

    for (const [vmid, name, expectedKey] of importedNames) {
      expect(inferOsKeyFromTemplateName(name)).toBe(expectedKey);
      expect(matchTemplateVmidForOs(templates, expectedKey, name)).toBe(vmid);
    }

    // Verify Debian 11 vs Debian 12, Alma 8 vs Alma 9, Rocky 8 vs Rocky 9, Ubuntu 20.04 vs 24.04 never collide
    expect(matchTemplateVmidForOs(templates, "debian-11", "Debian 11 Bullseye")).toBe(9021);
    expect(matchTemplateVmidForOs(templates, "debian-12", "Debian 12 Bookworm")).toBe(9003);
    expect(matchTemplateVmidForOs(templates, "ubuntu-20-04", "Ubuntu 20.04 LTS")).toBe(9022);
    expect(matchTemplateVmidForOs(templates, "ubuntu-24-04", "Ubuntu 24.04 LTS")).toBe(9001);
    expect(matchTemplateVmidForOs(templates, "almalinux-8", "AlmaLinux 8")).toBe(9019);
    expect(matchTemplateVmidForOs(templates, "almalinux-9", "AlmaLinux 9")).toBe(9004);
    expect(matchTemplateVmidForOs(templates, "rocky-8", "Rocky Linux 8")).toBe(9020);
    expect(matchTemplateVmidForOs(templates, "rocky-9", "Rocky Linux 9")).toBe(9005);
    expect(matchTemplateVmidForOs(templates, "kali-latest", "Kali Linux 2026")).toBe(9025);
  });

  it("dynamically overlays live Pterodactyl Panel nests & eggs onto the static 321-egg catalog", () => {
    const baseCatalog: EggCatalogPayload = {
      version: "2.0.0",
      generatedAt: "2026-11-27T04:25:42Z",
      totalEggs: 2,
      sections: [
        {
          id: "games",
          title: "Game Servers",
          nestName: "SparrowX Game Servers",
          nestId: null,
          repoUrl: "https://github.com/pterodactyl/game-eggs",
          commit: "be654a2",
          count: 1,
        },
        {
          id: "generic",
          title: "Generic Runtimes",
          nestName: "SparrowX Generic Runtimes",
          nestId: null,
          repoUrl: "https://github.com/pterodactyl/generic-eggs",
          commit: "6e8d254",
          count: 1,
        },
      ],
      eggs: [
        {
          id: "games:paper-1",
          section: "games",
          nestName: "SparrowX Game Servers",
          nestId: null,
          eggId: null,
          installed: false,
          name: "Paper",
          category: "Minecraft",
          description: "PaperMC server",
          author: "pterodactyl",
          dockerImage: "",
          repoPath: "minecraft/java/paper/egg-paper.json",
        },
        {
          id: "generic:node-js-generic-9",
          section: "generic",
          nestName: "SparrowX Generic Runtimes",
          nestId: null,
          eggId: null,
          installed: false,
          name: "Node Js Generic",
          category: "Nodejs",
          description: "Generic Node.js",
          author: "pterodactyl",
          dockerImage: "",
          repoPath: "nodejs/egg-node-js-generic.json",
        },
      ],
    };

    const enriched = enrichEggCatalogWithLivePanel(baseCatalog, [
      {
        nest: 4,
        egg: 15,
        nestName: "SparrowX Game Servers",
        eggName: "Paper",
        dockerImage: "ghcr.io/pterodactyl/yolks:java_21",
      },
      {
        nest: 6,
        egg: 42,
        nestName: "SparrowX Generic Runtimes",
        eggName: "Node.js Generic",
        dockerImage: "ghcr.io/pterodactyl/yolks:nodejs_20",
      },
    ]);

    expect(enriched.installedEggs).toBe(2);
    expect(enriched.sections[0]?.nestId).toBe(4);
    expect(enriched.sections[1]?.nestId).toBe(6);
    expect(enriched.eggs[0]).toMatchObject({
      installed: true,
      nestId: 4,
      eggId: 15,
      dockerImage: "ghcr.io/pterodactyl/yolks:java_21",
    });
    expect(enriched.eggs[1]).toMatchObject({
      installed: true,
      nestId: 6,
      eggId: 42,
      dockerImage: "ghcr.io/pterodactyl/yolks:nodejs_20",
    });
  });
});
