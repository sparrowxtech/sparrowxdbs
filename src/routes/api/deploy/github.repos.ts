import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/deploy/github/repos")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { requireDeployActor } = await import("@/lib/server/deploy-auth.server");
        const auth = await requireDeployActor(request);
        if (!auth.authorized) {
          return Response.json({ ok: false, error: "Authentication required." }, { status: 401 });
        }

        const { getGithubConnectionForActor, refreshGithubOAuthTokenForUser } = await import(
          "@/lib/server/deploy-store.server"
        );
        const gh = await getGithubConnectionForActor(auth.actor);
        const url = new URL(request.url);
        const detectRepo = url.searchParams.get("detect");

        // Optional framework auto-detection for a public or private GitHub repo (`owner/repo`)
        const repoParts = detectRepo ? detectRepo.split("/") : [];
        const safeOwner = repoParts.length === 2 ? (repoParts[0] ?? "") : "";
        const safeRepo = repoParts.length === 2 ? (repoParts[1] ?? "") : "";
        const isSafeRepoSlug =
          Boolean(safeOwner && safeRepo) &&
          safeOwner !== "." &&
          safeOwner !== ".." &&
          safeRepo !== "." &&
          safeRepo !== ".." &&
          /^[a-zA-Z0-9_.-]+$/.test(safeOwner) &&
          /^[a-zA-Z0-9_.-]+$/.test(safeRepo);
        if (isSafeRepoSlug) {
          const safeRepoPath = `${encodeURIComponent(safeOwner)}/${encodeURIComponent(safeRepo)}`;
          const ghHeaders: Record<string, string> = {
            Accept: "application/vnd.github+json",
            "User-Agent": "SparrowX-Deploy/2.0",
          };
          if (gh.accessToken) ghHeaders.Authorization = `Bearer ${gh.accessToken}`;

          let triedRefresh = false;
          let triedAnon = false;
          const fetchGithub = async (endpoint: string): Promise<Response> => {
            let res = await fetch(endpoint, {
              headers: { ...ghHeaders },
              signal: AbortSignal.timeout(6000),
            });
            if (res.status === 401 && ghHeaders.Authorization) {
              if (!triedRefresh && gh.userId) {
                triedRefresh = true;
                const refreshed = await refreshGithubOAuthTokenForUser(gh.userId);
                if (refreshed?.accessToken) {
                  ghHeaders.Authorization = `Bearer ${refreshed.accessToken}`;
                  res = await fetch(endpoint, {
                    headers: { ...ghHeaders },
                    signal: AbortSignal.timeout(6000),
                  });
                }
              }
              if (res.status === 401 && !triedAnon) {
                triedAnon = true;
                delete ghHeaders.Authorization;
                res = await fetch(endpoint, {
                  headers: { ...ghHeaders },
                  signal: AbortSignal.timeout(6000),
                });
              }
            }
            return res;
          };

          type GhContentItem = { name?: string; type?: string };

          try {
            const [metaRes, rootContentsRes] = await Promise.all([
              fetchGithub(`https://api.github.com/repos/${safeRepoPath}`),
              fetchGithub(`https://api.github.com/repos/${safeRepoPath}/contents`),
            ]);

            if (
              (metaRes.status === 404 || metaRes.status === 401 || metaRes.status === 403) &&
              (rootContentsRes.status === 404 ||
                rootContentsRes.status === 401 ||
                rootContentsRes.status === 403)
            ) {
              return Response.json(
                {
                  ok: true,
                  detected: null,
                  requiresAuth: true,
                  error:
                    "Could not inspect repository. If it is private, connect or reconnect GitHub with repo access.",
                },
                { headers: { "Cache-Control": "no-store" } },
              );
            }

            const repoMeta = metaRes.ok
              ? ((await metaRes.json()) as { default_branch?: string })
              : {};
            const defaultBranch = repoMeta.default_branch?.trim() || "main";

            const rootItems = rootContentsRes.ok
              ? ((await rootContentsRes.json()) as GhContentItem[])
              : [];
            let activeItems = Array.isArray(rootItems) ? rootItems : [];
            let rootDir = "./";
            let contentsPrefix = "";

            const appMarkers = new Set([
              "package.json",
              "dockerfile",
              "requirements.txt",
              "pyproject.toml",
              "go.mod",
              "index.html",
            ]);
            const hasRootMarker = activeItems.some((i) =>
              appMarkers.has(String(i.name || "").toLowerCase()),
            );

            if (!hasRootMarker) {
              const monorepoCandidates = ["frontend", "web", "app", "client", "site"];
              const dirMap = new Map(
                activeItems
                  .filter((i) => i.type === "dir" && i.name)
                  .map((i) => [String(i.name).toLowerCase(), String(i.name)]),
              );
              for (const cand of monorepoCandidates) {
                const realDirName = dirMap.get(cand);
                if (!realDirName) continue;
                const subRes = await fetchGithub(
                  `https://api.github.com/repos/${safeRepoPath}/contents/${encodeURIComponent(realDirName)}`,
                ).catch(() => null);
                if (!subRes || !subRes.ok) continue;
                const subItems = (await subRes.json().catch(() => [])) as GhContentItem[];
                if (
                  Array.isArray(subItems) &&
                  subItems.some((i) => appMarkers.has(String(i.name || "").toLowerCase()))
                ) {
                  activeItems = subItems;
                  rootDir = `./${realDirName}`;
                  contentsPrefix = `${encodeURIComponent(realDirName)}/`;
                  break;
                }
              }
            }

            const names = new Set(activeItems.map((i) => String(i.name || "").toLowerCase()));
            const hasDockerfile = names.has("dockerfile");

            let framework = "static";
            let label = "Static HTML";
            let packageManager: "bun" | "pnpm" | "yarn" | "npm" | "pip" | "go" | "static" = "static";
            const buildMethod: "railpack" | "dockerfile" = "railpack";
            let recommendedBuildCommand = "";
            let recommendedStartCommand = "";
            let outputDir = ".";
            let port = 3000;

            if (names.has("package.json")) {
              if (names.has("bun.lock") || names.has("bun.lockb")) packageManager = "bun";
              else if (names.has("pnpm-lock.yaml")) packageManager = "pnpm";
              else if (names.has("yarn.lock")) packageManager = "yarn";
              else packageManager = "npm";

              const pkgRes = await fetchGithub(
                `https://api.github.com/repos/${safeRepoPath}/contents/${contentsPrefix}package.json`,
              ).catch(() => null);

              let pkg: {
                scripts?: Record<string, string>;
                dependencies?: Record<string, string>;
                devDependencies?: Record<string, string>;
              } = {};
              if (pkgRes && pkgRes.ok) {
                const pkgJson = (await pkgRes.json()) as { content?: string };
                if (pkgJson.content) {
                  try {
                    pkg = JSON.parse(Buffer.from(pkgJson.content, "base64").toString("utf8"));
                  } catch {
                    pkg = {};
                  }
                }
              }

              const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
              const hasBuildScript = Boolean(pkg.scripts?.build);
              const hasStartScript = Boolean(pkg.scripts?.start);
              const pmBuild =
                packageManager === "bun"
                  ? "bun run build"
                  : packageManager === "pnpm"
                    ? "pnpm run build"
                    : packageManager === "yarn"
                      ? "yarn build"
                      : "npm run build";

              if (allDeps["@tanstack/react-start"] || allDeps.nuxt || allDeps.nitropack) {
                framework = "tanstack";
                label = allDeps["@tanstack/react-start"]
                  ? "TanStack Start"
                  : allDeps.nuxt
                    ? "Nuxt"
                    : "Nitro Server";
                recommendedBuildCommand = hasBuildScript ? pmBuild : "";
                recommendedStartCommand = "node .output/server/index.mjs";
                outputDir = ".output";
                port = 3000;
              } else if (allDeps.next) {
                framework = "nextjs";
                label = "Next.js";
                recommendedBuildCommand = hasBuildScript ? pmBuild : "npx next build";
                recommendedStartCommand = hasStartScript
                  ? "npm run start"
                  : "npx next start -H 0.0.0.0 -p 3000";
                outputDir = ".next";
                port = 3000;
              } else if (allDeps.vite || allDeps.astro || allDeps["react-scripts"]) {
                framework = "vite";
                label = allDeps.astro
                  ? "Astro Static"
                  : allDeps["react-scripts"]
                    ? "Create React App"
                    : "Vite / React";
                recommendedBuildCommand = hasBuildScript ? pmBuild : "";
                recommendedStartCommand = "npx --yes serve -s dist";
                outputDir = allDeps["react-scripts"] ? "build" : "dist";
                port = 3000;
              } else {
                framework = "node";
                label = allDeps.express
                  ? "Express API"
                  : allDeps.fastify
                    ? "Fastify API"
                    : allDeps["@nestjs/core"]
                      ? "NestJS API"
                      : "Node.js App";
                recommendedBuildCommand = hasBuildScript ? pmBuild : "";
                recommendedStartCommand = hasStartScript ? "npm run start" : "";
                outputDir = ".";
                port = 3000;
              }
            } else if (names.has("go.mod")) {
              framework = "node";
              label = "Go Service";
              packageManager = "go";
              recommendedBuildCommand = "CGO_ENABLED=0 go build -o /app/server .";
              recommendedStartCommand = "/app/server";
              outputDir = ".";
              port = 8080;
            } else if (names.has("requirements.txt") || names.has("pyproject.toml")) {
              framework = "python";
              label = "Python App";
              packageManager = "pip";
              recommendedBuildCommand = "";
              recommendedStartCommand = "uvicorn main:app --host 0.0.0.0 --port 8000";
              outputDir = ".";
              port = 8000;
            } else if (names.has("index.html")) {
              framework = "static";
              label = "Static HTML/CSS/JS";
              packageManager = "static";
              recommendedBuildCommand = "";
              recommendedStartCommand = "";
              outputDir = ".";
              port = 80;
            } else if (hasDockerfile) {
              framework = "docker";
              label = "Dockerfile";
              packageManager = "static";
              recommendedBuildCommand = "";
              recommendedStartCommand = "";
              outputDir = ".";
              port = 3000;
            }

            return Response.json(
              {
                ok: true,
                requiresAuth: false,
                detected: {
                  framework,
                  label,
                  packageManager,
                  buildMethod: !names.has("package.json") && !names.has("go.mod") && !names.has("requirements.txt") && !names.has("pyproject.toml") && hasDockerfile ? "dockerfile" : buildMethod,
                  buildCommand: recommendedBuildCommand,
                  startCommand: recommendedStartCommand,
                  recommendedBuildCommand,
                  recommendedStartCommand,
                  outputDir,
                  port,
                  defaultBranch,
                  rootDir,
                  hasDockerfile,
                },
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          } catch {
            return Response.json(
              {
                ok: true,
                detected: null,
                requiresAuth: false,
                error: "Repository auto-inspection timed out — SparrowX will auto-detect directly during build.",
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }
        }

        if (!gh.connected || !gh.accessToken) {
          return Response.json(
            { ok: true, connected: false, username: null, repos: [] },
            { headers: { "Cache-Control": "no-store" } },
          );
        }

        try {
          let res = await fetch(
            "https://api.github.com/user/repos?sort=updated&per_page=40&affiliation=owner,collaborator",
            {
              headers: {
                Authorization: `Bearer ${gh.accessToken}`,
                Accept: "application/vnd.github+json",
                "User-Agent": "SparrowX-Deploy/2.0",
              },
              signal: AbortSignal.timeout(8000),
            },
          );
          if (res.status === 401 && gh.userId) {
            const refreshed = await refreshGithubOAuthTokenForUser(gh.userId);
            if (refreshed?.accessToken) {
              res = await fetch(
                "https://api.github.com/user/repos?sort=updated&per_page=40&affiliation=owner,collaborator",
                {
                  headers: {
                    Authorization: `Bearer ${refreshed.accessToken}`,
                    Accept: "application/vnd.github+json",
                    "User-Agent": "SparrowX-Deploy/2.0",
                  },
                  signal: AbortSignal.timeout(8000),
                },
              );
            }
          }
          if (!res.ok) {
            return Response.json(
              {
                ok: true,
                connected: true,
                username: gh.username,
                repos: [],
                error: "GitHub token expired — reconnect GitHub.",
              },
              { headers: { "Cache-Control": "no-store" } },
            );
          }
          const raw = (await res.json()) as Array<{
            id: number;
            name: string;
            full_name: string;
            html_url: string;
            clone_url: string;
            default_branch: string;
            private: boolean;
            language: string | null;
            updated_at: string;
          }>;
          return Response.json(
            {
              ok: true,
              connected: true,
              username: gh.username,
              repos: raw.map((r) => ({
                id: r.id,
                name: r.name,
                fullName: r.full_name,
                htmlUrl: r.html_url,
                cloneUrl: r.clone_url,
                defaultBranch: r.default_branch || "main",
                isPrivate: r.private,
                language: r.language,
                updatedAt: r.updated_at,
              })),
            },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch {
          return Response.json(
            { ok: true, connected: true, username: gh.username, repos: [] },
            { headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
