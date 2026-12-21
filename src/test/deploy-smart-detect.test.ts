import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  detectSmartAppPlan,
  diagnoseAndPlanBuildAutoFix,
  synthesizeSmartDockerfile,
} from "../../worker/deploy-smart-detect";

const tempDirs: string[] = [];

function makeTempRepo(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spx-smart-detect-"));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
  }
  return dir;
}

describe("deploy-smart-detect Dockerfile synthesis & auto-fix", () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("normalizes stale npm run build to bun run build on node:22-slim for bun.lock + TanStack Start repos", () => {
    const dir = makeTempRepo({
      "package.json": JSON.stringify({
        name: "game-land",
        scripts: { build: "vite build" },
        dependencies: { "@tanstack/react-start": "^1.0.0" },
      }),
      "bun.lock": "",
    });

    const plan = detectSmartAppPlan(dir, {
      buildCommand: "npm run build",
      startCommand: "npm run start",
    });
    expect(plan.packageManager).toBe("bun");
    expect(plan.buildCommand).toBe("bun run build");
    expect(plan.startCommandArr).toEqual(["node", ".output/server/index.mjs"]);

    const dockerfile = synthesizeSmartDockerfile(plan);
    expect(dockerfile).toContain("FROM node:22-slim");
    expect(dockerfile).not.toContain("FROM oven/bun:1-alpine");
    expect(dockerfile).toContain(
      "COPY --from=oven/bun:1-slim /usr/local/bin/bun /usr/local/bin/bun",
    );
    expect(dockerfile).toContain("RUN ln -sf /usr/local/bin/bun /usr/local/bin/bunx");
    expect(dockerfile).toContain(
      "RUN bun install --frozen-lockfile || bun install || npm install --prefer-offline --no-audit --no-fund --legacy-peer-deps",
    );
    expect(dockerfile).toContain("RUN bun run build");
    expect(dockerfile).toContain('CMD ["node",".output/server/index.mjs"]');
  });

  it("triggers forceNpmFallback on /bin/sh: npm: not found (exit code 127) and rewrites bun/yarn/pnpm build commands", () => {
    const dir = makeTempRepo({
      "package.json": JSON.stringify({
        name: "bun-app",
        scripts: { build: "vite build" },
        dependencies: { vite: "^6.0.0" },
      }),
      "bun.lock": "",
    });

    const plan = detectSmartAppPlan(dir);
    expect(plan.packageManager).toBe("bun");
    expect(plan.buildCommand).toBe("bun run build");

    const fix = diagnoseAndPlanBuildAutoFix(
      [
        "#10 [6/6] RUN npm run build",
        "#10 0.168 /bin/sh: npm: not found",
        '#10 ERROR: process "/bin/sh -c npm run build" did not complete successfully: exit code: 127',
      ],
      plan,
      { usedUserDockerfile: false },
    );

    expect(fix).not.toBeNull();
    expect(fix?.fixes.forceNpmFallback).toBe(true);

    const fallbackDockerfile = synthesizeSmartDockerfile(plan, fix?.fixes);
    expect(fallbackDockerfile).toContain("FROM node:22-slim");
    expect(fallbackDockerfile).not.toContain("COPY --from=oven/bun:1-slim");
    expect(fallbackDockerfile).not.toContain("bun install");
    expect(fallbackDockerfile).toContain("RUN npm run build");
    expect(fallbackDockerfile).toContain("RUN npm install -g serve --no-audit --no-fund");
  });

  it("ignores stale npm build/start defaults on Python, Go, and Plain Static repos", () => {
    const pyDir = makeTempRepo({
      "requirements.txt": "fastapi\nuvicorn\n",
      "main.py": "from fastapi import FastAPI\napp = FastAPI()\n",
    });
    const pyPlan = detectSmartAppPlan(pyDir, {
      buildCommand: "npm run build",
      startCommand: "npm run start",
      port: 8000,
    });
    expect(pyPlan.isPython).toBe(true);
    expect(pyPlan.buildCommand).toBe("");
    expect(pyPlan.startCommandArr).toEqual([
      "uvicorn",
      "main:app",
      "--host",
      "0.0.0.0",
      "--port",
      "8000",
    ]);

    const goDir = makeTempRepo({
      "go.mod": "module example.com/app\ngo 1.23\n",
      "main.go": "package main\nfunc main() {}\n",
    });
    const goPlan = detectSmartAppPlan(goDir, {
      buildCommand: "npm run build",
      startCommand: "npm run start",
      port: 8080,
    });
    expect(goPlan.isGo).toBe(true);
    expect(goPlan.buildCommand).toBe("CGO_ENABLED=0 go build -o /app/server .");
    expect(goPlan.startCommandArr).toEqual(["/app/server"]);

    const staticDir = makeTempRepo({
      "index.html": "<!doctype html><h1>Hello</h1>",
    });
    const staticPlan = detectSmartAppPlan(staticDir, {
      buildCommand: "npm run build",
      startCommand: "npm run start",
    });
    expect(staticPlan.isPlainStatic).toBe(true);
    expect(staticPlan.port).toBe(80);
    expect(staticPlan.buildCommand).toBe("");
  });

  it("ignores stale npm build/start defaults on scriptless Node/Vite repos and auto-skips missing build script", () => {
    const nodeDir = makeTempRepo({
      "package.json": JSON.stringify({
        name: "api-server",
        dependencies: { express: "^4.19.0" },
      }),
      "server.js": "console.log('hi')",
    });
    const nodePlan = detectSmartAppPlan(nodeDir, {
      buildCommand: "npm run build",
      startCommand: "npm run start",
    });
    expect(nodePlan.buildCommand).toBe("");
    expect(nodePlan.startCommandArr).toEqual(["node", "server.js"]);

    const viteDir = makeTempRepo({
      "package.json": JSON.stringify({
        name: "vite-app",
        scripts: { build: "vite build" },
        dependencies: { vite: "^6.0.0" },
      }),
    });
    const vitePlan = detectSmartAppPlan(viteDir);
    const fix = diagnoseAndPlanBuildAutoFix(['npm error Missing script: "build"'], vitePlan, {
      usedUserDockerfile: false,
    });
    expect(fix?.fixes.skipBuildCommand).toBe(true);
    const df = synthesizeSmartDockerfile(vitePlan, fix?.fixes);
    expect(df).not.toContain("RUN npm run build");
  });

  it("keeps pnpm, yarn, and npm repos on valid node:22-slim Dockerfiles", () => {
    const pnpmDir = makeTempRepo({
      "package.json": JSON.stringify({
        name: "pnpm-app",
        scripts: { build: "next build", start: "next start" },
        dependencies: { next: "^15.0.0" },
      }),
      "pnpm-lock.yaml": "",
    });
    const pnpmDf = synthesizeSmartDockerfile(detectSmartAppPlan(pnpmDir));
    expect(pnpmDf).toContain("FROM node:22-slim");
    expect(pnpmDf).toContain("RUN corepack enable");
    expect(pnpmDf).toContain("RUN pnpm install --no-frozen-lockfile");

    const yarnDir = makeTempRepo({
      "package.json": JSON.stringify({
        name: "yarn-app",
        scripts: { build: "next build", start: "next start" },
        dependencies: { next: "^15.0.0" },
      }),
      "yarn.lock": "",
    });
    const yarnDf = synthesizeSmartDockerfile(detectSmartAppPlan(yarnDir));
    expect(yarnDf).toContain("FROM node:22-slim");
    expect(yarnDf).toContain("RUN corepack enable");
    expect(yarnDf).toContain("RUN yarn install --non-interactive || yarn install");

    const npmDir = makeTempRepo({
      "package.json": JSON.stringify({
        name: "npm-app",
        scripts: { build: "next build", start: "next start" },
        dependencies: { next: "^15.0.0" },
      }),
      "package-lock.json": "{}",
    });
    const npmDf = synthesizeSmartDockerfile(detectSmartAppPlan(npmDir));
    expect(npmDf).toContain("FROM node:22-slim");
    expect(npmDf).toContain("npm ci --prefer-offline --no-audit --no-fund --legacy-peer-deps");
  });
});
