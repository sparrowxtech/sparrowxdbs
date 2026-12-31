// SparrowX Vite + TanStack Start configuration
import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, loadEnv, type Plugin } from "vite";
import tsConfigPaths from "vite-tsconfig-paths";

interface ServiceSwitchEntryConfig {
  status?: string;
  buildExcludePrefixes?: string[];
}

interface ServiceSwitchConfigFile {
  version?: number;
  services?: Record<string, ServiceSwitchEntryConfig>;
}

const DISABLED_VIRTUAL_PREFIX = "\0sparrowx-disabled:";

function loadServiceSwitchConfig(rootDir: string): ServiceSwitchConfigFile {
  try {
    const raw = fs.readFileSync(path.resolve(rootDir, "services.config.json"), "utf8");
    return JSON.parse(raw) as ServiceSwitchConfigFile;
  } catch {
    return { services: {} };
  }
}

function toPosixRelPath(rootDir: string, absPath: string): string {
  return path.relative(rootDir, absPath).replace(/\\/g, "/");
}

function resolveCandidateFilePath(baseAbsPath: string): string | null {
  const candidates = [
    baseAbsPath,
    `${baseAbsPath}.tsx`,
    `${baseAbsPath}.ts`,
    `${baseAbsPath}.mts`,
    `${baseAbsPath}.mjs`,
    `${baseAbsPath}.js`,
    path.join(baseAbsPath, "index.tsx"),
    path.join(baseAbsPath, "index.ts"),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // continue checking
    }
  }
  return null;
}

function extractExportNames(sourceCode: string): { hasDefault: boolean; named: string[] } {
  const stripped = sourceCode
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\r\n]*/g, "");

  const hasDefault = /\bexport\s+default\b/.test(stripped);
  const names = new Set<string>();

  const declRegex = /\bexport\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  let match: RegExpExecArray | null;
  while ((match = declRegex.exec(stripped)) !== null) {
    if (match[1] && match[1] !== "default") names.add(match[1]);
  }

  const braceRegex = /\bexport\s*\{([^}]+)\}/g;
  while ((match = braceRegex.exec(stripped)) !== null) {
    const body = match[1] ?? "";
    for (const part of body.split(",")) {
      const cleaned = part.trim();
      if (!cleaned || cleaned.startsWith("type ")) continue;
      const asParts = cleaned.split(/\s+as\s+/);
      const exported = (asParts[1] ?? asParts[0] ?? "").trim();
      if (exported && exported !== "default" && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(exported)) {
        names.add(exported);
      }
    }
  }

  return { hasDefault, named: Array.from(names) };
}

function sparrowxServiceSwitchPlugin(): Plugin {
  const rootDir = process.cwd();
  const cfg = loadServiceSwitchConfig(rootDir);
  const services = cfg.services ?? {};

  const enabledKeys: string[] = [];
  const excludedLabels: string[] = [];
  const excludedPrefixes: string[] = [];

  for (const [key, entry] of Object.entries(services)) {
    const status = (entry.status ?? "enabled").trim().toLowerCase();
    if (status === "disabled" || status === "retired") {
      excludedLabels.push(`${key} (${status})`);
      for (const prefix of entry.buildExcludePrefixes ?? []) {
        const clean = prefix.replace(/\\/g, "/").replace(/^\/+/, "");
        if (clean) excludedPrefixes.push(clean);
      }
    } else {
      enabledKeys.push(key);
    }
  }

  const isExcludedRelPath = (relPath: string): boolean => {
    const norm = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
    return excludedPrefixes.some((prefix) =>
      prefix.endsWith("/") ? norm.startsWith(prefix) : norm === prefix || norm.startsWith(`${prefix}/`),
    );
  };

  return {
    name: "sparrowx-service-switch",
    enforce: "pre",
    buildStart() {
      const excludedSummary = excludedLabels.length > 0 ? excludedLabels.join(", ") : "none";
      console.log(
        `[sparrowx-switch] Enabled: ${enabledKeys.join(", ") || "none"} | Excluded from build: ${excludedSummary}`,
      );
    },
    resolveId(source, importer) {
      if (excludedPrefixes.length === 0) return null;
      if (source.startsWith("\0")) return null;

      let candidateBase: string | null = null;
      if (source.startsWith("@/")) {
        candidateBase = path.resolve(rootDir, "src", source.slice(2));
      } else if (
        (source.startsWith("./") || source.startsWith("../")) &&
        importer &&
        !importer.startsWith("\0")
      ) {
        candidateBase = path.resolve(path.dirname(importer), source);
      } else {
        return null;
      }

      const resolvedAbs = resolveCandidateFilePath(candidateBase);
      if (!resolvedAbs) return null;

      const relPath = toPosixRelPath(rootDir, resolvedAbs);
      if (isExcludedRelPath(relPath)) {
        return `${DISABLED_VIRTUAL_PREFIX}${relPath}`;
      }
      return null;
    },
    load(id) {
      if (!id.startsWith(DISABLED_VIRTUAL_PREFIX)) return null;
      const relPath = id.slice(DISABLED_VIRTUAL_PREFIX.length);
      const absPath = path.resolve(rootDir, relPath);
      let sourceCode = "";
      try {
        sourceCode = fs.readFileSync(absPath, "utf8");
      } catch {
        return "export default () => null;\n";
      }

      const { hasDefault, named } = extractExportNames(sourceCode);
      const lines = [
        `// Excluded from build via services.config.json (${relPath})`,
        "const __disabledStub = () => null;",
      ];
      for (const name of named) {
        lines.push(`export const ${name} = __disabledStub;`);
      }
      if (hasDefault) {
        lines.push("export default __disabledStub;");
      }
      return `${lines.join("\n")}\n`;
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const isDevBuild = command === "build" && mode === "development";
  const loadedEnv = loadEnv(mode, process.cwd(), "VITE_");
  const envDefine: Record<string, string> = {};
  for (const [key, value] of Object.entries(loadedEnv)) {
    envDefine[`import.meta.env.${key}`] = JSON.stringify(value);
  }

  return {
    define: envDefine,
    environments: {
      client: {
        ...(isDevBuild
          ? { define: { "process.env.NODE_ENV": JSON.stringify("development") } }
          : {}),
        build: {
          rolldownOptions: {
            output: {
              codeSplitting: {
                minSize: 30_000,
                groups: [
                  {
                    name: "vendor-react",
                    test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                    priority: 30,
                  },
                  {
                    name: "vendor-router",
                    test: /node_modules[\\/]@tanstack[\\/]/,
                    priority: 25,
                  },
                  {
                    name: "vendor-icons",
                    test: /node_modules[\\/](lucide-react|react-icons)[\\/]/,
                    priority: 20,
                  },
                  {
                    name: "vendor-radix",
                    test: /node_modules[\\/]@radix-ui[\\/]/,
                    priority: 18,
                  },
                  {
                    name: "ui-shared",
                    test: /[\\/]src[\\/](components[\\/]ui|services[\\/](platform|support|gateway|billing|auth)[\\/]lib)[\\/]/,
                    priority: 12,
                  },
                ],
              },
            },
          },
        },
      },
    },
    ...(isDevBuild ? { esbuild: { keepNames: true } } : {}),
    css: { transformer: "lightningcss" },
    resolve: {
      alias: { "@": path.resolve(process.cwd(), "src") },
      dedupe: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/query-core",
      ],
    },
    optimizeDeps: {
      include: [
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
      ],
      ignoreOutdatedRequests: true,
    },
    server: {
      host: "::",
      port: 8080,
      watch: {
        ignored: ["**/.workspace/**", "**/.agents/**", "**/.claude/**", "**/.tanstack/tmp/**"],
        awaitWriteFinish: {
          stabilityThreshold: 1000,
          pollInterval: 100,
        },
      },
    },
    build: {
      sourcemap: false,
      cssCodeSplit: true,
      modulePreload: { polyfill: false },
    },
    plugins: [
      ...(command === "build" ? [sparrowxServiceSwitchPlugin()] : []),
      tailwindcss(),
      tsConfigPaths({ projects: ["./tsconfig.json"] }),
      tanstackStart({
        importProtection: {
          behavior: "error",
          client: {
            files: ["**/server/**"],
            specifiers: ["server-only"],
          },
        },
        // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
        server: { entry: "server" },
      }),
      ...(command === "build"
        ? [
            nitro({
              defaultPreset: {
                entry: path.resolve(process.cwd(), "ovh/fetch-entry.mjs"),
                serveStatic: false,
                output: {
                  dir: ".output",
                  serverDir: "{{ output.dir }}/server",
                  publicDir: "{{ output.dir }}/public/{{ baseURL }}",
                },
              },
            }),
          ]
        : []),
      viteReact(),
    ],
  };
});
