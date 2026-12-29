import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveEggResourceProfile } from "@/services/game/lib/egg-smart-plans";
import type { EggDetailsView } from "@/services/game/lib/portal-types";
import type { EggCatalogItem } from "@/routes/api/game/eggs-catalog";

const mockGetEggConfigDetails = vi.fn();
const mockDeployPlan = vi.fn();

vi.mock("@/services/game/lib/portal.functions", () => ({
  getEggConfigDetails: (...args: unknown[]) => mockGetEggConfigDetails(...args),
  deployPlan: (...args: unknown[]) => mockDeployPlan(...args),
  getDashboard: vi.fn(),
  getServers: vi.fn(),
  getSubscriptions: vi.fn(),
  getTransactions: vi.fn(),
}));

import { ServerDeployWizard } from "@/services/game/components/ServerDeployWizard";

const FIVEM_EGG: EggCatalogItem = {
  id: "games:fivem-1",
  section: "games",
  nestName: "SparrowX Game Servers",
  nestId: 10,
  eggId: 88,
  installed: true,
  name: "FiveM",
  category: "Gta / FiveM",
  description: "FiveM GTA V multiplayer server",
  author: "sparrowx",
  dockerImage: "ghcr.io/ptero-eggs/games:fivem",
  repoPath: "gta/fivem/egg-five-m.json",
};

const FIVEM_EGG_DETAILS: EggDetailsView = {
  nestId: 10,
  eggId: 88,
  name: "FiveM",
  description: "FiveM GTA V",
  dockerImage: "ghcr.io/ptero-eggs/games:fivem",
  dockerImages: {
    "FiveM Latest": "ghcr.io/ptero-eggs/games:fivem",
  },
  startup: "./run.sh",
  variables: [
    {
      name: "fivem license",
      description: "Get your license key from https://keymaster.fivem.net or portal.cfx.re/servers/registration-keys before starting.",
      envVariable: "FIVEM_LICENSE",
      defaultValue: "",
      serverValue: "",
      userViewable: true,
      userEditable: true,
      rules: "required|string",
    },
    {
      name: "steam webapi key",
      description: "Optional Steam Web API key available at https://steamcommunity.com/dev/apikey for player authentication and extended Discord/Steam integrations across your community.",
      envVariable: "STEAM_WEBAPIKEY",
      defaultValue: "",
      serverValue: "",
      userViewable: true,
      userEditable: true,
      rules: "nullable|string",
    },
    {
      name: "max players",
      description: "Maximum player slots for this FiveM server.",
      envVariable: "MAX_PLAYERS",
      defaultValue: "64",
      serverValue: "64",
      userViewable: true,
      userEditable: true,
      rules: "required|numeric|between:1,64",
    },
    {
      name: "fivem version",
      description: "Specify a build from runtime.fivem.net/artifacts/fivem/build_proot_linux/master/ or leave as latest for automatic recommended builds.",
      envVariable: "FIVEM_VERSION",
      defaultValue: "latest",
      serverValue: "latest",
      userViewable: true,
      userEditable: true,
      rules: "nullable|string",
    },
    {
      name: "enable txadmin",
      description: "Enable built-in txAdmin web console.",
      envVariable: "TXADMIN_ENABLE",
      defaultValue: "1",
      serverValue: "1",
      userViewable: true,
      userEditable: true,
      rules: "required|boolean",
    },
  ],
};

const SAMP_EGG: EggCatalogItem = {
  id: "games:samp-1",
  section: "games",
  nestName: "SparrowX Game Servers",
  nestId: 10,
  eggId: 77,
  installed: true,
  name: "SA-MP",
  category: "Gta / Samp",
  description: "San Andreas Multiplayer dedicated server",
  author: "pterodactyl",
  dockerImage: "ghcr.io/ptero-eggs/games:samp",
  repoPath: "gta/samp/egg-s-a-m-p.json",
};

const SAMP_EGG_DETAILS: EggDetailsView = {
  nestId: 10,
  eggId: 77,
  name: "SA-MP",
  description: "San Andreas Multiplayer",
  dockerImage: "ghcr.io/ptero-eggs/games:samp",
  dockerImages: {
    "SA-MP 0.3.7": "ghcr.io/ptero-eggs/games:samp",
  },
  startup: "./samp03svr",
  variables: [
    {
      name: "RCON Password",
      description: "Password used for remote admin RCON login.",
      envVariable: "RCON_PASSWORD",
      defaultValue: "changeme",
      serverValue: "changeme",
      userViewable: true,
      userEditable: true,
      rules: "required|string|max:32",
    },
    {
      name: "Server Hostname",
      description: "Public name shown in SA-MP server browser.",
      envVariable: "HOSTNAME",
      defaultValue: "SA-MP 0.3 Server",
      serverValue: "SA-MP 0.3 Server",
      userViewable: true,
      userEditable: true,
      rules: "required|string|max:64",
    },
    {
      name: "Max Players",
      description: "Maximum player slots.",
      envVariable: "MAX_PLAYERS",
      defaultValue: "50",
      serverValue: "50",
      userViewable: true,
      userEditable: true,
      rules: "required|numeric|between:1,1000",
    },
    {
      name: "Gamemode 0",
      description: "Primary gamemode .amx script.",
      envVariable: "GAMEMODE0",
      defaultValue: "grandlarc 1",
      serverValue: "grandlarc 1",
      userViewable: true,
      userEditable: true,
      rules: "nullable|string",
    },
  ],
};

describe("ServerDeployWizard (Guided 3-Step Smart Creator)", () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute("open");
    });
    mockGetEggConfigDetails.mockResolvedValue(SAMP_EGG_DETAILS);
    mockDeployPlan.mockResolvedValue({ coins: 721, serverName: "Los Santos Mafia RP" });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("clears unsafe SA-MP defaults (changeme), blocks creation until RCON is configured, supports password generation, and deploys with custom env", async () => {
    const profile = resolveEggResourceProfile(SAMP_EGG);
    const plan = profile.plans[2]!; // Los Santos RP (4GB, 350 slots, 279 coins)
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <ServerDeployWizard
          open={true}
          onClose={vi.fn()}
          coins={1000}
          service="samp"
          profile={profile}
          initialPlan={plan}
          selectedEgg={SAMP_EGG}
          onNeedCoins={vi.fn()}
        />
      </QueryClientProvider>,
    );

    // Wait for egg details to load
    await waitFor(() => {
      expect(screen.getByText(/4 egg variables loaded live/i)).toBeDefined();
    });

    // Step 1 blocks blank server name
    fireEvent.click(screen.getByRole("button", { name: /Next: Required Setup/i }));
    expect(screen.getByRole("alert").textContent).toContain("Enter a custom server name");

    // Enter real server name & advance to Step 2
    fireEvent.change(screen.getByLabelText(/Custom Server Name/i), {
      target: { value: "Los Santos Mafia RP" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Next: Required Setup/i }));

    // Step 2: unsafe default "changeme" was cleared! Hostname synced to custom server name!
    const rconInput = screen.getByLabelText(/^RCON Password$/i, { selector: "input" }) as HTMLInputElement;
    expect(rconInput.value).toBe("");
    expect(screen.getByText("Default Cleared")).toBeDefined();

    const hostnameInput = screen.getByLabelText(/^Server Hostname$/i, { selector: "input" }) as HTMLInputElement;
    expect(hostnameInput.value).toBe("Los Santos Mafia RP");

    const maxPlayersInput = screen.getByLabelText(/^Max Players$/i, { selector: "input" }) as HTMLInputElement;
    expect(maxPlayersInput.value).toBe("350");

    // Trying to skip Step 2 without setting RCON Password is blocked!
    fireEvent.click(screen.getByRole("button", { name: /Next: Review & Launch/i }));
    expect(screen.getByRole("alert").textContent).toContain("RCON Password is required");

    // Click Generate button to create a strong RCON password
    fireEvent.click(screen.getByRole("button", { name: /^Generate$/i }));
    expect(rconInput.value.length).toBeGreaterThanOrEqual(16);
    const generatedRcon = rconInput.value;

    // Advance cleanly to Step 3 Review
    fireEvent.click(screen.getByRole("button", { name: /Next: Review & Launch/i }));
    expect(screen.getByText(/Step 3 · Review Configuration/i)).toBeDefined();
    expect(screen.getByText("••••••••••")).toBeDefined();

    // Launch configured server -> passes generated RCON & custom hostname into deployPlan!
    fireEvent.click(screen.getByRole("button", { name: /Create & Launch Server/i }));

    await waitFor(() => {
      expect(mockDeployPlan).toHaveBeenCalledWith({
        data: {
          planId: "smart-samp-3",
          serverName: "Los Santos Mafia RP",
          eggOverride: {
            nestId: 10,
            eggId: 77,
            dockerImage: "ghcr.io/ptero-eggs/games:samp",
            environment: {
              RCON_PASSWORD: generatedRcon,
              HOSTNAME: "Los Santos Mafia RP",
              MAX_PLAYERS: "350",
              GAMEMODE0: "grandlarc 1",
            },
          },
        },
      });
    });
  });

  it("fixes all FiveM Step 2 UX bugs: hides env tags, Title Cases labels, clamps Max Players to plan slots, strips bare URLs, uses boolean toggles, disables Next until valid, and never shows Razorpay", async () => {
    mockGetEggConfigDetails.mockResolvedValueOnce(FIVEM_EGG_DETAILS);
    const profile = resolveEggResourceProfile(FIVEM_EGG);
    const plan = { ...profile.plans[0]!, slots: 48 };
    const onClose = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <ServerDeployWizard
          open={true}
          onClose={onClose}
          coins={50}
          service="fivem"
          profile={profile}
          initialPlan={plan}
          selectedEgg={FIVEM_EGG}
          onNeedCoins={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/5 egg variables loaded live/i)).toBeDefined();
    });

    // Step 1 -> Step 2
    fireEvent.change(screen.getByLabelText(/Custom Server Name/i), {
      target: { value: "SparrowX RP City" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Next: Required Setup/i }));

    // 1. No raw env var tags visible in public UI
    for (const envTag of ["FIVEM_LICENSE", "STEAM_WEBAPIKEY", "MAX_PLAYERS", "FIVEM_VERSION", "TXADMIN_ENABLE"]) {
      expect(screen.queryByText(envTag)).toBeNull();
    }

    // 2. Title Case labels via known map
    const licenseInput = screen.getByLabelText(/^FiveM License Key$/i, { selector: "input" }) as HTMLInputElement;
    expect(licenseInput).toBeDefined();
    expect(screen.getByLabelText(/^Steam Web API Key$/i, { selector: "input" })).toBeDefined();
    const maxPlayersInput = screen.getByLabelText(/^Max Players$/i, { selector: "input" }) as HTMLInputElement;
    expect(screen.getByLabelText(/^FiveM Version$/i, { selector: "input" })).toBeDefined();

    // 3. Max Players clamped from 64 down to plan limit 48 — starts valid (no error alert)
    expect(maxPlayersInput.value).toBe("48");
    expect(screen.queryByRole("alert")).toBeNull();

    // 4. Boolean var rendered as accessible switch toggle (not text input)
    const txSwitch = screen.getByRole("switch", { name: /^Enable txAdmin$/i });
    expect(txSwitch.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(txSwitch);
    expect(txSwitch.getAttribute("aria-checked")).toBe("false");

    // 5. Bare URLs stripped from descriptions, replaced with clean action links
    expect(screen.queryByText(/runtime\.fivem\.net/i)).toBeNull();
    expect(screen.queryByText(/steamcommunity\.com/i)).toBeNull();
    expect(screen.getAllByRole("link", { name: /Get key/i }).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole("link", { name: /View builds/i })).toBeDefined();

    // 6. Long description has More/Less toggle
    const moreBtn = screen.getAllByRole("button", { name: /^More$/i })[0]!;
    fireEvent.click(moreBtn);
    expect(screen.getByRole("button", { name: /^Less$/i })).toBeDefined();

    // 7. Next button is marked disabled while 1 Required Missing, and clicking it shows validation error without advancing
    const nextBtn = screen.getByRole("button", { name: /Next: Review & Launch/i });
    expect(nextBtn.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(nextBtn);
    expect(screen.getByRole("alert").textContent).toContain("FiveM License Key is required");
    expect(screen.queryByText(/Step 3 · Review Configuration/i)).toBeNull();

    // Fill FiveM License Key -> Next becomes active and advances to Step 3
    fireEvent.change(licenseInput, { target: { value: "cfxk_super_secret_license_123" } });
    expect(nextBtn.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(nextBtn);

    // Step 3 Review: secrets masked, region shown, NO visible "Razorpay" when coins are short
    expect(screen.getByText(/Step 3 · Review Configuration/i)).toBeDefined();
    expect(screen.getByText(/Region: Mumbai, India \(in-mum\)/i)).toBeDefined();
    expect(screen.queryByText("cfxk_super_secret_license_123")).toBeNull();
    expect(screen.getByText("••••••••••")).toBeDefined();
    expect(screen.queryByText(/Razorpay/i)).toBeNull();
    expect(screen.getByRole("button", { name: /Add .* SparrowCoins/i })).toBeDefined();
  });
});
