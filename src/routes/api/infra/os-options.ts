import { createFileRoute } from "@tanstack/react-router";

const GENERIC_TEMPLATE_PATTERN = /^(?:linux|template-\d+|base(?:-[a-z0-9-]+)?|cloud-?init(?:-[a-z0-9-]+)?)$/i;

export const Route = createFileRoute("/api/infra/os-options")({
  server: {
    handlers: {
      GET: async () => {
        const { INFRA_OS_IMAGES } = await import("@/services/infra/lib/infra-plans");
        try {
          const {
            getProxmoxConfigStatus,
            listProxmoxTemplates,
            resolveRealProxmoxNode,
          } = await import("@/services/infra/server/proxmox.server");
          const config = getProxmoxConfigStatus();
          const realNode = resolveRealProxmoxNode(config.node, "spa");
          let probeFailed = false;
          const templates = config.configured
            ? await listProxmoxTemplates(realNode).catch(() => {
                probeFailed = true;
                return [];
              })
            : [];
          const templateKeys = new Set(templates.map((template) => template.osKey));
          const configuredIds = new Set(INFRA_OS_IMAGES.map((os) => os.id));
          const hasMatchedCatalogTemplate = INFRA_OS_IMAGES.some(
            (os) => os.family !== "Windows" && templateKeys.has(os.id),
          );
          const useStandardCatalogFallback =
            !config.configured ||
            probeFailed ||
            templates.length === 0 ||
            !hasMatchedCatalogTemplate;

          const detectedOs = [...templateKeys]
            .filter(
              (id) =>
                !configuredIds.has(id) &&
                !GENERIC_TEMPLATE_PATTERN.test(id),
            )
            .map((id) => {
              const lower = id.toLowerCase();
              const isWindows = lower.startsWith("windows-") || lower.startsWith("win-");
              const iconKey = lower.includes("docker")
                ? "docker"
                : lower.includes("ubuntu")
                  ? "ubuntu"
                  : lower.includes("debian")
                    ? "debian"
                    : lower.includes("almalinux") || lower.includes("alma")
                      ? "almalinux"
                      : lower.includes("rocky")
                        ? "rockylinux"
                        : lower.includes("oracle")
                          ? "oraclelinux"
                          : lower.includes("opensuse") || lower.includes("suse")
                            ? "opensuse"
                            : lower.includes("gentoo")
                              ? "gentoo"
                              : lower.includes("fedora")
                                ? "fedora"
                                : lower.includes("centos")
                                  ? "centos"
                                  : lower.includes("arch")
                                    ? "archlinux"
                                    : lower.includes("alpine")
                                      ? "alpinelinux"
                                      : lower.includes("kali")
                                        ? "kalilinux"
                                        : lower.includes("freebsd")
                                          ? "freebsd"
                                          : isWindows
                                            ? "windows"
                                            : "proxmox";
              const family = isWindows ? "Windows" : lower.includes("docker") ? "Apps" : "Linux";
              const label = id
                .split("-")
                .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : ""))
                .join(" ");
              return {
                id,
                label,
                version: "Cloud Image",
                family,
                iconKey,
                brandColor: isWindows ? "#00A4EF" : "#38BDF8",
                tagline: "Ready for instant SparrowX Cloud deployment",
                monthlyAddonUsd: 0,
                monthlyAddonInr: 0,
              };
            });
          const allOs = [...INFRA_OS_IMAGES, ...detectedOs];
          const osOptions = allOs.map((os) => ({
            id: os.id,
            available:
              os.family !== "Windows" &&
              (templateKeys.has(os.id) ||
                (useStandardCatalogFallback && configuredIds.has(os.id))),
          }));
          return Response.json(
            {
              ok: true,
              configured: config.configured,
              fallback: useStandardCatalogFallback,
              osOptions,
              detectedOs,
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          const osOptions = INFRA_OS_IMAGES.map((os) => ({
            id: os.id,
            available: os.family !== "Windows",
          }));
          return Response.json(
            {
              ok: true,
              configured: false,
              fallback: true,
              osOptions,
              detectedOs: [],
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
