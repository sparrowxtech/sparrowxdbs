import fs from "node:fs";
import path from "node:path";

export type PackageManager = "bun" | "pnpm" | "yarn" | "npm" | "pip" | "go" | "static";

export interface DetectedAppPlan {
  /** Resolved directory containing the app (supports monorepo subfolder auto-detection). */
  appDir: string;
  /** Relative subfolder label (e.g. "." or "frontend"). */
  subDirLabel: string;
  /** Canonical SparrowX framework slug (e.g. "nextjs", "vite", "tanstack", "node", "python", "go", "static"). */
  framework: string;
  /** Human-readable label shown in live logs. */
  label: string;
  packageManager: PackageManager;
  strategySummary: string;
  port: number;
  buildCommand: string;
  startCommandArr: string[];
  outputDir: string;
  hasDockerfile: boolean;
  isStaticOutput: boolean;
  isNext: boolean;
  isViteSpa: boolean;
  isPython: boolean;
  isGo: boolean;
  isPlainStatic: boolean;
  needsServeGlobal: boolean;
  hasBuildScript: boolean;
  hasStartScript: boolean;
}

export interface BuildAutoFixFlags {
  relaxLintTs?: boolean;
  extraMemory?: boolean;
  nativeBuildTools?: boolean;
  fallbackFromUserDockerfile?: boolean;
  forceNpmFallback?: boolean;
  skipBuildCommand?: boolean;
}

export interface AutoFixAction {
  reason: string;
  fixes: BuildAutoFixFlags;
}

const SAFE_CMD_RE = /^[a-zA-Z0-9._:/@\-=+ ]*$/;
const MONOREPO_CANDIDATES = ["frontend", "web", "app", "client", "site"];

function hasAppMarker(dir: string): boolean {
  const markers = [
    "package.json",
    "Dockerfile",
    "requirements.txt",
    "pyproject.toml",
    "go.mod",
    "index.html",
  ];
  return markers.some((m) => fs.existsSync(path.join(dir, m)));
}

function resolveSafeAppDir(rootDir: string): { appDir: string; subDirLabel: string } {
  const realRoot = fs.realpathSync(rootDir);
  if (hasAppMarker(realRoot)) {
    return { appDir: realRoot, subDirLabel: "." };
  }
  for (const sub of MONOREPO_CANDIDATES) {
    const candidate = path.join(realRoot, sub);
    if (!fs.existsSync(candidate)) continue;
    try {
      const realCand = fs.realpathSync(candidate);
      if (
        (realCand === realRoot || realCand.startsWith(realRoot + path.sep)) &&
        fs.statSync(realCand).isDirectory() &&
        hasAppMarker(realCand)
      ) {
        return { appDir: realCand, subDirLabel: sub };
      }
    } catch {
      // ignore invalid subfolder
    }
  }
  return { appDir: realRoot, subDirLabel: "." };
}

function readNextConfigText(appDir: string): string {
  for (const name of ["next.config.ts", "next.config.mjs", "next.config.js", "next.config.cjs"]) {
    const p = path.join(appDir, name);
    if (fs.existsSync(p)) {
      try {
        return fs.readFileSync(p, "utf8");
      } catch {
        // ignore unreadable file
      }
    }
  }
  return "";
}

function isNodeFamilyCmd(cmd: string): boolean {
  return /^(npm|npx|yarn|pnpm|bun|bunx|node)\b/i.test(cmd.trim());
}

function isGenericNodeBuildCmd(cmd: string): boolean {
  return /^(npm|yarn|pnpm|bun)\s+(run\s+)?build$/i.test(cmd.trim());
}

function isGenericNodeStartCmd(cmd: string): boolean {
  return /^(npm|yarn|pnpm|bun)\s+(run\s+)?start$/i.test(cmd.trim());
}

function detectNodePackageManager(appDir: string): "bun" | "pnpm" | "yarn" | "npm" {
  if (fs.existsSync(path.join(appDir, "bun.lock")) || fs.existsSync(path.join(appDir, "bun.lockb"))) {
    return "bun";
  }
  if (fs.existsSync(path.join(appDir, "pnpm-lock.yaml"))) {
    return "pnpm";
  }
  if (fs.existsSync(path.join(appDir, "yarn.lock"))) {
    return "yarn";
  }
  return "npm";
}

function detectNodeEntrypoint(appDir: string, pkg: { main?: string }): { file: string; isTs: boolean } | null {
  const candidates = [
    pkg.main || "",
    "server.js",
    "index.js",
    "app.js",
    "src/server.js",
    "src/index.js",
    "dist/server.js",
    "dist/index.js",
    "dist/main.js",
    "src/index.ts",
    "src/server.ts",
    "server.ts",
    "index.ts",
  ].filter(Boolean);

  for (const rel of candidates) {
    const normalized = rel.replace(/^\.\//, "");
    const full = path.join(appDir, normalized);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      return { file: normalized, isTs: normalized.endsWith(".ts") };
    }
  }
  return null;
}

export function detectSmartAppPlan(
  buildDir: string,
  overrides: {
    framework?: string | null;
    buildCommand?: string | null;
    startCommand?: string | null;
    port?: number | null;
  } = {},
): DetectedAppPlan {
  const { appDir, subDirLabel } = resolveSafeAppDir(buildDir);
  const rawBuild = (overrides.buildCommand || "").trim();
  const rawStart = (overrides.startCommand || "").trim().replace(/\bnpx\s+serve\b/g, "npx --yes serve");

  if ((rawBuild && !SAFE_CMD_RE.test(rawBuild)) || (rawStart && !SAFE_CMD_RE.test(rawStart))) {
    throw new Error("Build or start command failed security validation.");
  }

  const requestedPort =
    typeof overrides.port === "number" &&
    Number.isInteger(overrides.port) &&
    overrides.port >= 80 &&
    overrides.port <= 65535
      ? overrides.port
      : 3000;

  const hasDockerfile = fs.existsSync(path.join(appDir, "Dockerfile"));
  const hasPkgJson = fs.existsSync(path.join(appDir, "package.json"));
  const hasGoMod = fs.existsSync(path.join(appDir, "go.mod"));
  const hasReqs = fs.existsSync(path.join(appDir, "requirements.txt"));
  const hasPyProject = fs.existsSync(path.join(appDir, "pyproject.toml"));
  const hasIndexHtml = fs.existsSync(path.join(appDir, "index.html"));

  // 1. Plain static HTML/CSS/JS (instant Nginx container on port 80)
  if (!hasPkgJson && !hasGoMod && !hasReqs && !hasPyProject && (hasIndexHtml || overrides.framework === "static")) {
    return {
      appDir,
      subDirLabel,
      framework: "static",
      label: "Static HTML/CSS/JS",
      packageManager: "static",
      strategySummary: "nginx:1.27-alpine static edge server",
      port: 80,
      buildCommand: "",
      startCommandArr: [],
      outputDir: ".",
      hasDockerfile,
      isStaticOutput: true,
      isNext: false,
      isViteSpa: false,
      isPython: false,
      isGo: false,
      isPlainStatic: true,
      needsServeGlobal: false,
      hasBuildScript: false,
      hasStartScript: false,
    };
  }

  // 2. Go application (multi-stage alpine binary)
  if (hasGoMod && !hasPkgJson) {
    const goBuild = rawBuild && !isNodeFamilyCmd(rawBuild) ? rawBuild : "CGO_ENABLED=0 go build -o /app/server .";
    const goStart = rawStart && !isNodeFamilyCmd(rawStart) ? rawStart : "";
    return {
      appDir,
      subDirLabel,
      framework: "go",
      label: "Go Service",
      packageManager: "go",
      strategySummary: "multi-stage golang:1.23-alpine -> alpine:3.20",
      port: requestedPort,
      buildCommand: goBuild,
      startCommandArr: goStart ? ["sh", "-c", goStart] : ["/app/server"],
      outputDir: ".",
      hasDockerfile,
      isStaticOutput: false,
      isNext: false,
      isViteSpa: false,
      isPython: false,
      isGo: true,
      isPlainStatic: false,
      needsServeGlobal: false,
      hasBuildScript: true,
      hasStartScript: true,
    };
  }

  // 3. Python application (FastAPI, Flask, Django, Streamlit)
  if ((hasReqs || hasPyProject || overrides.framework === "python") && !hasPkgJson) {
    const pyBuild = rawBuild && !isNodeFamilyCmd(rawBuild) ? rawBuild : "";
    const pyStart = rawStart && !isNodeFamilyCmd(rawStart) ? rawStart : "";
    let reqText = "";
    if (hasReqs) {
      try {
        reqText = fs.readFileSync(path.join(appDir, "requirements.txt"), "utf8").toLowerCase();
      } catch {
        reqText = "";
      }
    }
    if (hasPyProject) {
      try {
        reqText += "\n" + fs.readFileSync(path.join(appDir, "pyproject.toml"), "utf8").toLowerCase();
      } catch {
        // ignore
      }
    }

    let label = "Python App";
    let startCommandArr: string[] = pyStart
      ? ["sh", "-c", pyStart]
      : ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", String(requestedPort)];
    let strategySummary = "python:3.12-slim + uvicorn";

    if (!pyStart) {
      if (reqText.includes("streamlit")) {
        label = "Python / Streamlit";
        strategySummary = "streamlit server";
        const entry = fs.existsSync(path.join(appDir, "app.py")) ? "app.py" : "main.py";
        startCommandArr = [
          "streamlit",
          "run",
          entry,
          `--server.address=0.0.0.0`,
          `--server.port=${requestedPort}`,
          "--server.headless=true",
        ];
      } else if (fs.existsSync(path.join(appDir, "manage.py")) || reqText.includes("django")) {
        label = "Python / Django";
        strategySummary = "gunicorn / django runserver";
        startCommandArr = [
          "sh",
          "-c",
          `if command -v gunicorn >/dev/null 2>&1; then python -m manage collectstatic --noinput >/dev/null 2>&1 || true; exec python manage.py runserver 0.0.0.0:${requestedPort}; else exec python manage.py runserver 0.0.0.0:${requestedPort}; fi`,
        ];
      } else if (reqText.includes("fastapi")) {
        label = "Python / FastAPI";
        strategySummary = "uvicorn ASGI server";
        const moduleTarget = fs.existsSync(path.join(appDir, "app.py")) ? "app:app" : "main:app";
        startCommandArr = [
          "uvicorn",
          moduleTarget,
          "--host",
          "0.0.0.0",
          "--port",
          String(requestedPort),
        ];
      } else if (reqText.includes("flask")) {
        label = "Python / Flask";
        strategySummary = "gunicorn WSGI server";
        const moduleTarget = fs.existsSync(path.join(appDir, "main.py")) ? "main:app" : "app:app";
        startCommandArr = [
          "sh",
          "-c",
          `if command -v gunicorn >/dev/null 2>&1; then exec gunicorn --bind 0.0.0.0:${requestedPort} ${moduleTarget}; else exec python -m flask run --host=0.0.0.0 --port=${requestedPort}; fi`,
        ];
      } else if (fs.existsSync(path.join(appDir, "app.py"))) {
        label = "Python / app.py";
        strategySummary = "python3 app.py";
        startCommandArr = ["python", "app.py"];
      } else if (fs.existsSync(path.join(appDir, "main.py"))) {
        label = "Python / main.py";
        strategySummary = "python3 main.py";
        startCommandArr = ["python", "main.py"];
      }
    }

    return {
      appDir,
      subDirLabel,
      framework: "python",
      label,
      packageManager: "pip",
      strategySummary,
      port: requestedPort,
      buildCommand: pyBuild,
      startCommandArr,
      outputDir: ".",
      hasDockerfile,
      isStaticOutput: false,
      isNext: false,
      isViteSpa: false,
      isPython: true,
      isGo: false,
      isPlainStatic: false,
      needsServeGlobal: false,
      hasBuildScript: false,
      hasStartScript: true,
    };
  }

  // 4. Node.js / Bun / Next.js / Vite / TanStack / Astro / CRA
  let pkg: {
    main?: string;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  } = {};
  if (hasPkgJson) {
    try {
      pkg = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8")) as typeof pkg;
    } catch {
      pkg = {};
    }
  }

  const packageManager = detectNodePackageManager(appDir);
  const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const hasStartScript = Boolean(pkg.scripts?.start);
  const hasBuildScript = Boolean(pkg.scripts?.build);
  const isNext = Boolean(allDeps.next);
  const isTanstack = Boolean(allDeps["@tanstack/react-start"] || allDeps.nitropack || allDeps.nuxt);
  const isAstro = Boolean(allDeps.astro);
  const isCra = Boolean(allDeps["react-scripts"]);
  const isViteSpa = Boolean(allDeps.vite) && !isNext && !isTanstack;

  let framework = overrides.framework || "node";
  let label = "Node.js App";
  let strategySummary = "node server runtime";
  let outputDir = ".";
  let isStaticOutput = false;
  let needsServeGlobal = false;
  const effectiveRawBuild =
    isGenericNodeBuildCmd(rawBuild) && !hasBuildScript ? "" : rawBuild;
  const effectiveRawStart =
    isGenericNodeStartCmd(rawStart) &&
    (!hasStartScript || isViteSpa || isAstro || isTanstack || isNext)
      ? ""
      : rawStart;
  let buildCommand = effectiveRawBuild;
  let startCommandArr: string[] = [];

  if (isNext) {
    framework = "nextjs";
    const nextCfg = readNextConfigText(appDir);
    const isStaticExport = /output\s*:\s*['"]export['"]/.test(nextCfg);
    const isStandalone = /output\s*:\s*['"]standalone['"]/.test(nextCfg);
    buildCommand = effectiveRawBuild || (hasBuildScript ? "npm run build" : "npx next build");

    if (effectiveRawStart) {
      label = "Next.js";
      strategySummary = "custom start command";
      startCommandArr = ["sh", "-c", effectiveRawStart];
      if (effectiveRawStart.includes("serve")) needsServeGlobal = true;
    } else if (isStaticExport) {
      label = "Next.js (Static Export)";
      strategySummary = "static out/ served via serve";
      outputDir = "out";
      isStaticOutput = true;
      needsServeGlobal = true;
      startCommandArr = ["sh", "-c", `serve -s out -l tcp://0.0.0.0:${requestedPort}`];
    } else if (isStandalone) {
      label = "Next.js (Standalone)";
      strategySummary = "standalone server.js";
      outputDir = ".next/standalone";
      startCommandArr = ["node", ".next/standalone/server.js"];
    } else {
      label = "Next.js (SSR)";
      strategySummary = `npx next start -H 0.0.0.0 -p ${requestedPort}`;
      outputDir = ".next";
      startCommandArr = ["sh", "-c", `npx next start -H 0.0.0.0 -p ${requestedPort}`];
    }
  } else if (isTanstack) {
    framework = allDeps["@tanstack/react-start"] ? "tanstack" : allDeps.nuxt ? "nuxt" : "nitro";
    label = allDeps["@tanstack/react-start"]
      ? "TanStack Start"
      : allDeps.nuxt
        ? "Nuxt"
        : "Nitro Server";
    outputDir = ".output";
    buildCommand = effectiveRawBuild || (hasBuildScript ? "npm run build" : "");
    strategySummary = "node .output/server/index.mjs";
    startCommandArr = effectiveRawStart
      ? ["sh", "-c", effectiveRawStart]
      : ["node", ".output/server/index.mjs"];
  } else if (isViteSpa || isAstro || isCra) {
    framework = isAstro ? "astro" : isCra ? "react" : "vite";
    label = isAstro ? "Astro Static" : isCra ? "Create React App" : "Vite SPA";
    buildCommand = effectiveRawBuild || (hasBuildScript ? "npm run build" : "");
    outputDir = isCra ? "build" : "dist";
    if (effectiveRawStart) {
      strategySummary = "custom start command";
      startCommandArr = ["sh", "-c", effectiveRawStart];
      if (effectiveRawStart.includes("serve")) needsServeGlobal = true;
    } else if (!hasStartScript || isViteSpa || isAstro) {
      isStaticOutput = true;
      needsServeGlobal = true;
      strategySummary = `static ${outputDir}/ served via global serve`;
      startCommandArr = [
        "sh",
        "-c",
        `if [ -d dist ]; then serve -s dist -l tcp://0.0.0.0:${requestedPort}; elif [ -d build ]; then serve -s build -l tcp://0.0.0.0:${requestedPort}; elif [ -d out ]; then serve -s out -l tcp://0.0.0.0:${requestedPort}; elif [ -d .output/public ]; then serve -s .output/public -l tcp://0.0.0.0:${requestedPort}; else serve -s . -l tcp://0.0.0.0:${requestedPort}; fi`,
      ];
    } else {
      strategySummary = "npm run start";
      startCommandArr = ["npm", "run", "start"];
    }
  } else {
    // Generic Node/Express/Fastify/Hono/NestJS API
    framework = allDeps.express
      ? "express"
      : allDeps.fastify
        ? "fastify"
        : allDeps["@nestjs/core"]
          ? "nestjs"
          : "node";
    label =
      framework === "express"
        ? "Express API"
        : framework === "fastify"
          ? "Fastify API"
          : framework === "nestjs"
            ? "NestJS API"
            : "Node.js Service";
    buildCommand = effectiveRawBuild || (hasBuildScript ? "npm run build" : "");
    if (effectiveRawStart) {
      strategySummary = "custom start command";
      startCommandArr = ["sh", "-c", effectiveRawStart];
      if (effectiveRawStart.includes("serve")) needsServeGlobal = true;
    } else if (hasStartScript) {
      strategySummary = "npm run start";
      startCommandArr = ["npm", "run", "start"];
    } else {
      const entry = detectNodeEntrypoint(appDir, pkg);
      if (entry) {
        strategySummary = entry.isTs ? `npx --yes tsx ${entry.file}` : `node ${entry.file}`;
        startCommandArr = entry.isTs
          ? ["sh", "-c", `npx --yes tsx ${entry.file}`]
          : ["node", entry.file];
      } else {
        strategySummary = "npm run start (fallback)";
        startCommandArr = ["npm", "run", "start"];
      }
    }
  }

  // Always normalize generic `<pm> run build` to the repo's detected package manager
  if (isGenericNodeBuildCmd(buildCommand) && hasBuildScript) {
    if (packageManager === "bun") buildCommand = "bun run build";
    else if (packageManager === "pnpm") buildCommand = "pnpm run build";
    else if (packageManager === "yarn") buildCommand = "yarn build";
    else buildCommand = "npm run build";
  }

  return {
    appDir,
    subDirLabel,
    framework,
    label,
    packageManager,
    strategySummary,
    port: requestedPort,
    buildCommand,
    startCommandArr,
    outputDir,
    hasDockerfile,
    isStaticOutput,
    isNext,
    isViteSpa,
    isPython: false,
    isGo: false,
    isPlainStatic: false,
    needsServeGlobal,
    hasBuildScript,
    hasStartScript,
  };
}

export function synthesizeSmartDockerfile(
  plan: DetectedAppPlan,
  fixes: BuildAutoFixFlags = {},
): string {
  const safePort = plan.port;

  if (plan.isPlainStatic) {
    return `FROM nginx:1.27-alpine\nCOPY . /usr/share/nginx/html\nEXPOSE ${safePort}\n`;
  }

  if (plan.isGo) {
    const goBuild = plan.buildCommand || "CGO_ENABLED=0 go build -o /app/server .";
    return [
      "FROM golang:1.23-alpine AS builder",
      "WORKDIR /src",
      "COPY go.mod go.sum* ./",
      "RUN go mod download",
      "COPY . .",
      `RUN ${goBuild}`,
      "FROM alpine:3.20",
      "RUN apk add --no-cache ca-certificates",
      "WORKDIR /app",
      "COPY --from=builder /app/server /app/server",
      `EXPOSE ${safePort}`,
      `CMD ${JSON.stringify(plan.startCommandArr)}`,
      "",
    ].join("\n");
  }

  if (plan.isPython) {
    return [
      "FROM python:3.12-slim",
      "WORKDIR /app",
      fixes.nativeBuildTools
        ? "RUN apt-get update && apt-get install -y --no-install-recommends build-essential gcc && rm -rf /var/lib/apt/lists/*"
        : "",
      "COPY . .",
      "RUN if [ -f requirements.txt ]; then pip install --no-cache-dir -r requirements.txt; fi",
      `EXPOSE ${safePort}`,
      `CMD ${JSON.stringify(plan.startCommandArr)}`,
      "",
    ]
      .filter((l, idx, arr) => l !== "" || idx === arr.length - 1)
      .join("\n");
  }

  // Node / Bun / pnpm / yarn — always use node:22-slim so node, npm, npx & glibc native modules are guaranteed present
  const effectivePm: PackageManager = fixes.forceNpmFallback ? "npm" : plan.packageManager;
  const lines: string[] = ["FROM node:22-slim", "WORKDIR /app"];

  const envVars: string[] = ["NEXT_TELEMETRY_DISABLED=1"];
  if (fixes.extraMemory) envVars.push('NODE_OPTIONS="--max-old-space-size=1536"');
  if (fixes.relaxLintTs) {
    envVars.push("CI=false");
    envVars.push("NEXT_IGNORE_ESLINT=1");
    envVars.push("DISABLE_ESLINT_PLUGIN=true");
  }
  if (envVars.length > 0) {
    lines.push(`ENV ${envVars.join(" ")}`);
  }

  if (fixes.nativeBuildTools) {
    lines.push(
      "RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*",
    );
  }

  if (effectivePm === "bun") {
    lines.push("COPY --from=oven/bun:1-slim /usr/local/bin/bun /usr/local/bin/bun");
    lines.push("RUN ln -sf /usr/local/bin/bun /usr/local/bin/bunx");
    lines.push("COPY package*.json bun.lock* ./");
    lines.push(
      "RUN bun install --frozen-lockfile || bun install || npm install --prefer-offline --no-audit --no-fund --legacy-peer-deps",
    );
  } else if (effectivePm === "pnpm") {
    lines.push("RUN corepack enable");
    lines.push("COPY package*.json pnpm-lock.yaml* ./");
    lines.push("RUN pnpm install --no-frozen-lockfile");
  } else if (effectivePm === "yarn") {
    lines.push("RUN corepack enable");
    lines.push("COPY package*.json yarn.lock* ./");
    lines.push("RUN yarn install --non-interactive || yarn install");
  } else {
    lines.push("COPY package*.json ./");
    lines.push(
      "RUN if [ -f package-lock.json ]; then npm ci --prefer-offline --no-audit --no-fund --legacy-peer-deps || npm install --prefer-offline --no-audit --no-fund --legacy-peer-deps; else npm install --prefer-offline --no-audit --no-fund --legacy-peer-deps; fi",
    );
  }

  if (plan.needsServeGlobal) {
    lines.push("RUN npm install -g serve --no-audit --no-fund");
  }

  lines.push("COPY . .");

  let buildCmd = plan.buildCommand;
  if (fixes.forceNpmFallback && buildCmd) {
    if (/^bun\s+run\s+/i.test(buildCmd)) {
      buildCmd = buildCmd.replace(/^bun\s+run\s+/i, "npm run ");
    } else if (/^pnpm\s+run\s+/i.test(buildCmd)) {
      buildCmd = buildCmd.replace(/^pnpm\s+run\s+/i, "npm run ");
    } else if (/^yarn\s+run\s+/i.test(buildCmd)) {
      buildCmd = buildCmd.replace(/^yarn\s+run\s+/i, "npm run ");
    } else if (/^yarn\s+/i.test(buildCmd)) {
      buildCmd = buildCmd.replace(/^yarn\s+/i, "npm run ");
    }
  }
  if (fixes.relaxLintTs && plan.isViteSpa) {
    buildCmd = "npx vite build";
  }
  if (buildCmd && !fixes.skipBuildCommand) {
    lines.push(`RUN ${buildCmd}`);
  }

  lines.push(`EXPOSE ${safePort}`);
  lines.push(`CMD ${JSON.stringify(plan.startCommandArr)}`);
  lines.push("");
  return lines.join("\n");
}

export function diagnoseAndPlanBuildAutoFix(
  buildErrorLines: string[],
  currentPlan: DetectedAppPlan,
  options: { usedUserDockerfile: boolean; alreadyApplied?: BuildAutoFixFlags },
): AutoFixAction | null {
  const text = buildErrorLines.join("\n");
  const prev = options.alreadyApplied ?? {};
  const fixes: BuildAutoFixFlags = { ...prev };
  const reasons: string[] = [];

  if (
    !prev.extraMemory &&
    /(JavaScript heap out of memory|Reached heap limit|FATAL ERROR:.*allocation failed)/i.test(text)
  ) {
    fixes.extraMemory = true;
    reasons.push("increased Node heap limit to 1536MB");
  }

  if (
    !prev.nativeBuildTools &&
    /(gyp ERR!|node-gyp|python3?: not found|make: not found|g\+\+: not found|not find Python)/i.test(
      text,
    )
  ) {
    fixes.nativeBuildTools = true;
    reasons.push("installed native build toolchain (python3, make, g++)");
  }

  if (
    !prev.relaxLintTs &&
    /(Type error:|error TS\d+:|ESLint|Failed to compile|tsc && vite build)/i.test(text)
  ) {
    fixes.relaxLintTs = true;
    reasons.push(
      currentPlan.isViteSpa
        ? "bypassed strict tsc gate via direct vite build"
        : "disabled strict CI/ESLint build blockers",
    );
  }

  if (
    !prev.skipBuildCommand &&
    /Missing script:\s*["']?build["']?|Script not found\s*["']?build["']?/i.test(text)
  ) {
    fixes.skipBuildCommand = true;
    reasons.push("skipped missing build script");
  }

  if (
    !prev.forceNpmFallback &&
    /(npm|npx|node|bun|pnpm|yarn): not found|exit code: 127|bun install.*failed|error: lockfile|ERESOLVE|peer dep|Could not resolve dependency/i.test(
      text,
    )
  ) {
    fixes.forceNpmFallback = true;
    reasons.push("switched to node:22-slim with npm install --legacy-peer-deps fallback");
  }

  if (options.usedUserDockerfile && !prev.fallbackFromUserDockerfile) {
    fixes.fallbackFromUserDockerfile = true;
    reasons.push("switched from failing Dockerfile to SparrowX Smart Zero-Config builder");
  }

  if (reasons.length === 0) return null;
  return { reason: reasons.join(" + "), fixes };
}
