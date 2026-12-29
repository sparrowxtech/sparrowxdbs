import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  allocateUniqueFiveDigitUid,
  deriveFiveDigitUid,
  formatUserUid,
  normalizeFiveDigitUid,
} from "@/services/auth/lib/user-uid";
import {
  adminAdjustUserCoinsByUidOrEmail,
  adminListUsersWithCoins,
  creditUnifiedWalletCoins,
  resetDiskWalletForTests,
} from "@/services/billing/server/sparrowx-wallet.server";
import { AdminCoinsManager } from "@/services/billing/components/AdminCoinsManager";

describe("5-Digit User UID & Admin Coins Management", () => {
  const prevDataDir = process.env.SPARROWX_DATA_DIR;
  let tempDir = "";

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sparrowx-admin-coins-test-"));
    process.env.SPARROWX_DATA_DIR = tempDir;
    resetDiskWalletForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetDiskWalletForTests();
    if (prevDataDir === undefined) {
      delete process.env.SPARROWX_DATA_DIR;
    } else {
      process.env.SPARROWX_DATA_DIR = prevDataDir;
    }
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      tempDir = "";
    }
  });

  it("derives deterministic 5-digit numeric UIDs in 10000..99999 and avoids collisions", () => {
    const uidA = deriveFiveDigitUid("alice@sparrowx.net");
    const uidB = deriveFiveDigitUid("ALICE@SPARROWX.NET");
    expect(uidA).toBe(uidB);
    expect(uidA).toMatch(/^\d{5}$/);
    expect(Number(uidA)).toBeGreaterThanOrEqual(10000);
    expect(Number(uidA)).toBeLessThanOrEqual(99999);

    expect(normalizeFiveDigitUid(" #48291 ")).toBe("48291");
    expect(normalizeFiveDigitUid("UID #48291")).toBe("48291");
    expect(normalizeFiveDigitUid("1234")).toBeNull();
    expect(normalizeFiveDigitUid("123456")).toBeNull();
    expect(normalizeFiveDigitUid("abcde")).toBeNull();
    expect(formatUserUid("48291")).toBe("UID #48291");

    const taken = new Set<string>([uidA]);
    const nonColliding = allocateUniqueFiveDigitUid("alice@sparrowx.net", taken);
    expect(nonColliding).not.toBe(uidA);
    expect(nonColliding).toMatch(/^\d{5}$/);
  });

  it("lists users with 5-digit UIDs and adjusts coins by UID or email in disk wallet", async () => {
    const aliceEmail = "alice.coins@example.com";
    const aliceUid = deriveFiveDigitUid(aliceEmail);

    await creditUnifiedWalletCoins({
      email: aliceEmail,
      coins: 250,
      type: "promo",
      description: "Initial test seed",
      reference: "test-seed-alice-1",
    });

    const listed = await adminListUsersWithCoins(aliceUid);
    const aliceRow = listed.find((u) => u.email === aliceEmail);
    expect(aliceRow).toBeDefined();
    expect(aliceRow?.uid).toBe(aliceUid);
    expect(aliceRow?.coins).toBe(250);

    // Add 500 by 5-digit UID
    const added = await adminAdjustUserCoinsByUidOrEmail({
      uid: aliceUid,
      mode: "add",
      amount: 500,
      note: "Support topup",
      actorEmail: "admin@sparrowx.net",
    });
    expect(added.uid).toBe(aliceUid);
    expect(added.previousCoins).toBe(250);
    expect(added.newCoins).toBe(750);
    expect(added.delta).toBe(500);

    // Subtract 200 by UID
    const subbed = await adminAdjustUserCoinsByUidOrEmail({
      uid: aliceUid,
      mode: "subtract",
      amount: 200,
      actorEmail: "admin@sparrowx.net",
    });
    expect(subbed.previousCoins).toBe(750);
    expect(subbed.newCoins).toBe(550);
    expect(subbed.delta).toBe(-200);

    // Set exact balance to 1200 by email
    const exact = await adminAdjustUserCoinsByUidOrEmail({
      email: aliceEmail,
      mode: "set",
      amount: 1200,
      actorEmail: "admin@sparrowx.net",
    });
    expect(exact.previousCoins).toBe(550);
    expect(exact.newCoins).toBe(1200);
  });

  it("renders AdminCoinsManager, selects a user by row/UID, and submits a coin credit", async () => {
    const initialUsers = [
      {
        uid: "48291",
        email: "player1@sparrowx.net",
        fullName: "Player One",
        role: "client" as const,
        coins: 300,
        createdAt: "2026-12-01T00:00:00.000Z",
        source: "db" as const,
      },
      {
        uid: "91024",
        email: "founder@sparrowx.net",
        fullName: "Founder Admin",
        role: "admin" as const,
        coins: 5000,
        createdAt: "2026-12-01T00:00:00.000Z",
        source: "db" as const,
      },
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("/api/admin/coins") && (!init?.method || init.method === "GET")) {
        return new Response(
          JSON.stringify({
            ok: true,
            count: initialUsers.length,
            totalCoins: 5300,
            users: initialUsers,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url === "/api/admin/coins" && init?.method === "POST") {
        const body = JSON.parse(String(init.body || "{}")) as {
          uid?: string;
          amount?: number;
        };
        const updatedUsers = initialUsers.map((u) =>
          u.uid === body.uid ? { ...u, coins: u.coins + (body.amount ?? 0) } : u,
        );
        return new Response(
          JSON.stringify({
            ok: true,
            result: {
              uid: body.uid,
              email: "player1@sparrowx.net",
              previousCoins: 300,
              newCoins: 300 + (body.amount ?? 0),
              delta: body.amount ?? 0,
            },
            users: updatedUsers,
            totalCoins: 5300 + (body.amount ?? 0),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      return new Response(JSON.stringify({ ok: false }), { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);

    const toastSpy = vi.fn();
    render(<AdminCoinsManager showToast={toastSpy} />);

    await waitFor(() => {
      expect(screen.getByText("#48291")).toBeTruthy();
      expect(screen.getByText("#91024")).toBeTruthy();
    });

    // Click Player One row, choose +1,000 preset, and submit
    fireEvent.click(screen.getByText("Player One"));
    fireEvent.click(screen.getByRole("button", { name: "+1,000" }));
    fireEvent.click(screen.getByRole("button", { name: /Add 1,000 Coins/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/coins",
        expect.objectContaining({ method: "POST" }),
      );
      expect(screen.getAllByText(/1,300 Coins/i).length).toBeGreaterThan(0);
    });
  });
});
