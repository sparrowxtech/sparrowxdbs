import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EGG_RESOURCE_PROFILES } from "@/services/game/lib/egg-smart-plans";

const mockDeployPlan = vi.fn();
const mockGetEggConfigDetails = vi.fn();

vi.mock("@/services/game/lib/portal.functions", () => ({
  deployPlan: (...args: unknown[]) => mockDeployPlan(...args),
  getEggConfigDetails: (...args: unknown[]) => mockGetEggConfigDetails(...args),
  getDashboard: vi.fn(),
  getServers: vi.fn(),
  getSubscriptions: vi.fn(),
  getTransactions: vi.fn(),
}));

import { ServerDeployWizard } from "@/services/game/components/ServerDeployWizard";
import {
  PteroError,
  formatPteroError,
  getEggDetails,
  listLiveEggsCached,
  resetPteroDiscoveryCacheForTests,
  resolveDefaultEggForServiceLive,
  resolveDeployLocationIds,
  writeServerFile,
} from "@/services/game/server/ptero.server";

describe("Pterodactyl live egg/location auto-discovery & ServerDeployWizard inline errors", () => {
  const savedEnv: Record<string, string | undefined> = {};
  const KEYS = [
    "PTERO_URL",
    "PTERO_INTERNAL_URL",
    "PTERO_APPLICATION_API_KEY",
    "PTERO_CLIENT_API_KEY",
    "PTERO_EGG_FIVEM",
    "PTERO_EGG_SAMP",
    "PTERO_EGG_MINECRAFT",
    "PTERO_EGG_DISCORD",
    "PTERO_LOCATION_ID",
  ] as const;

  beforeEach(() => {
    for (const k of KEYS) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
    resetPteroDiscoveryCacheForTests();
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    resetPteroDiscoveryCacheForTests();
    for (const k of KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  it("auto-discovers FiveM, SA-MP, Minecraft, and Discord eggs and locations from live Pterodactyl API when PTERO_EGG_* env vars are unset", async () => {
    process.env.PTERO_URL = "https://game.panel.sparrowx.net";
    process.env.PTERO_APPLICATION_API_KEY = "ptla_test_key_123456";

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/application/nests")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                attributes: {
                  id: 1,
                  name: "Minecraft",
                  relationships: {
                    eggs: {
                      data: [{ attributes: { id: 3, nest: 1, name: "Paper" } }],
                    },
                  },
                },
              },
              {
                attributes: {
                  id: 5,
                  name: "SparrowX Curated",
                  relationships: {
                    eggs: {
                      data: [
                        { attributes: { id: 21, nest: 5, name: "FiveM (txAdmin)" } },
                        { attributes: { id: 22, nest: 5, name: "open.mp / SA-MP" } },
                        { attributes: { id: 23, nest: 5, name: "Node.js Generic Bot" } },
                      ],
                    },
                  },
                },
              },
            ],
            meta: { pagination: { current_page: 1, total_pages: 1 } },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/application/locations")) {
        return new Response(
          JSON.stringify({ data: [{ attributes: { id: 2 } }, { attributes: { id: 4 } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    });

    expect(await resolveDefaultEggForServiceLive("fivem")).toEqual({ nest: 5, egg: 21 });
    expect(await resolveDefaultEggForServiceLive("samp")).toEqual({ nest: 5, egg: 22 });
    expect(await resolveDefaultEggForServiceLive("minecraft")).toEqual({ nest: 1, egg: 3 });
    expect(await resolveDefaultEggForServiceLive("discord")).toEqual({ nest: 5, egg: 23 });
    expect(await resolveDeployLocationIds()).toEqual([2, 4]);
  });

  it("formats Pterodactyl 422 JSON errors into clear human-readable text", () => {
    const err = new PteroError(
      422,
      JSON.stringify({
        errors: [
          {
            code: "ValidationException",
            detail: "The environment.FIVEM_LICENSE field is required.",
          },
        ],
      }),
    );
    expect(formatPteroError(err)).toContain("SparrowX Game Panel [422]: The environment.FIVEM_LICENSE field is required.");
  });

  it("keeps panel HTTP 500 HTML bodies out of user-facing errors", () => {
    const err = new PteroError(500, "<html>database password leaked in upstream stack trace</html>");
    expect(err.message).not.toContain("database password");
    expect(formatPteroError(err)).toBe(
      "SparrowX Game Panel is temporarily unavailable. Please retry shortly.",
    );
    expect(formatPteroError(err)).not.toMatch(/Pterodactyl|HTTP 500|database password/i);
  });

  it("does not retry a possibly completed file write through the public panel after an internal 502", async () => {
    process.env.PTERO_URL = "https://game.panel.sparrowx.net";
    process.env.PTERO_INTERNAL_URL = "http://sparrowx-nginx";
    process.env.PTERO_CLIENT_API_KEY = "ptlc_test_key_123456";
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("upstream unavailable", { status: 502 }),
    );

    await expect(writeServerFile("server1", "/server.cfg", "sv_hostname test"))
      .rejects.toBeInstanceOf(PteroError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("sparrowx-nginx");
  });

  it("shows a visible inline role=alert error banner inside the top-layer ServerDeployWizard dialog when deployPlan fails", async () => {
    mockGetEggConfigDetails.mockResolvedValue({
      nestId: 5,
      eggId: 21,
      name: "FiveM",
      description: "GTA V RP",
      dockerImage: "ghcr.io/parkervcp/games:fivem",
      dockerImages: { FiveM: "ghcr.io/parkervcp/games:fivem" },
      startup: "./run.sh",
      variables: [],
    });
    mockDeployPlan.mockRejectedValue(
      new Error("UNAVAILABLE: Deployment failed and 399 coins were refunded (balance 500). No free allocations on Wings node."),
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const profile = EGG_RESOURCE_PROFILES.rp;
    render(
      <QueryClientProvider client={qc}>
        <ServerDeployWizard
          open={true}
          onClose={vi.fn()}
          coins={500}
          service="fivem"
          profile={profile}
          initialPlan={profile.plans[0]!}
          onNeedCoins={vi.fn()}
        />
      </QueryClientProvider>,
    );

    // Step 1: Enter server name and advance
    const nameInput = screen.getByLabelText(/Server Name/i);
    fireEvent.change(nameInput, { target: { value: "Mumbai RP" } });
    fireEvent.click(screen.getByRole("button", { name: /Next: Required Setup/i }));

    // Step 2: Advance to Review & Launch (wait for egg details query to finish)
    await waitFor(() => {
      const nextBtn = screen.getByRole("button", { name: /Next: Review & Launch/i });
      expect(nextBtn).toBeInTheDocument();
      expect(nextBtn).not.toHaveAttribute("aria-disabled", "true");
    });
    fireEvent.click(screen.getByRole("button", { name: /Next: Review & Launch/i }));

    // Step 3: Click Create & Launch Server and confirm inline alert renders inside dialog
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Create & Launch Server/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Create & Launch Server/i }));

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(/Unable to launch server/i);
      expect(alert).toHaveTextContent(/No free allocations on Wings node/i);
    });
  });

  it("falls back to Pelican Panel v1 /api/application/eggs when /api/application/nests returns 404", async () => {
    const freeTarget = {
      baseUrl: "https://free.game.sparrowx.net",
      appKey: "ptla_pelican_test_key",
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/application/nests")) {
        return new Response(JSON.stringify({ errors: [{ code: "NotFoundHttpException" }] }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/api/application/eggs/4?include=variables")) {
        return new Response(
          JSON.stringify({
            attributes: {
              id: 4,
              name: "Paper",
              docker_image: "ghcr.io/pterodactyl/yolks:java_25",
              startup: "java -jar {{SERVER_JARFILE}}",
              relationships: {
                variables: {
                  data: [
                    {
                      attributes: {
                        name: "Server Jar File",
                        description: "Jar file",
                        env_variable: "SERVER_JARFILE",
                        default_value: "server.jar",
                      },
                    },
                  ],
                },
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/api/application/eggs?")) {
        return new Response(
          JSON.stringify({
            data: [{ attributes: { id: 4, name: "Paper", docker_image: "ghcr.io/pterodactyl/yolks:java_25" } }],
            meta: { pagination: { current_page: 1, total_pages: 1 } },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    });

    const eggs = await listLiveEggsCached(freeTarget);
    expect(eggs).toEqual([
      {
        nest: 1,
        egg: 4,
        nestName: "Panel Eggs",
        eggName: "Paper",
        dockerImage: "ghcr.io/pterodactyl/yolks:java_25",
      },
    ]);

    const details = await getEggDetails(1, 4, freeTarget);
    expect(details.eggId).toBe(4);
    expect(details.nestId).toBe(1);
    expect(details.name).toBe("Paper");
    expect(details.variables[0]?.envVariable).toBe("SERVER_JARFILE");
  });
});
