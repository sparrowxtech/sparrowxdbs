import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { SparrowxWalletPill } from "@/components/SparrowxWalletPill";
import {
  computeTopUpCoinsWithBonus,
  creditUnifiedWalletCoins,
  getUnifiedWalletForEmail,
  resetDiskWalletForTests,
  spendUnifiedWalletCoins,
} from "@/lib/server/sparrowx-wallet.server";
import {
  clearPayLedgerForTests,
  createSparrowxPayOrder,
  payOrderWithSparrowxCoins,
} from "@/lib/server/sparrowx-pay.server";
import {
  RowieEmoji,
  RowieSticker,
  SPARROWX_MASCOT_SRC,
  SparrowxMascotAvatar,
  resolveServiceExplanation,
} from "@/components/SparrowxMascot";
import { SparrowxInfraConfigurator } from "@/components/SparrowxInfraConfigurator";

describe("SparrowX Unified Coins Wallet, Infra Coins Pay & Brand Mascot", () => {
  const prevDataDir = process.env.SPARROWX_DATA_DIR;
  let tempDir = "";

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "sparrowx-wallet-test-"));
    process.env.SPARROWX_DATA_DIR = tempDir;
    resetDiskWalletForTests();
    clearPayLedgerForTests();
  });

  afterEach(() => {
    resetDiskWalletForTests();
    clearPayLedgerForTests();
    if (prevDataDir === undefined) {
      delete process.env.SPARROWX_DATA_DIR;
    } else {
      process.env.SPARROWX_DATA_DIR = prevDataDir;
    }
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("computes 1 Coin = ₹1 INR valuation and bonus tiers accurately", () => {
    expect(computeTopUpCoinsWithBonus(499)).toEqual({
      baseCoins: 499,
      bonusCoins: 0,
      totalCoins: 499,
    });
    expect(computeTopUpCoinsWithBonus(1500)).toEqual({
      baseCoins: 1500,
      bonusCoins: 100,
      totalCoins: 1600,
    });
    expect(computeTopUpCoinsWithBonus(3000)).toEqual({
      baseCoins: 3000,
      bonusCoins: 300,
      totalCoins: 3300,
    });
    expect(computeTopUpCoinsWithBonus(10000)).toEqual({
      baseCoins: 10000,
      bonusCoins: 1500,
      totalCoins: 11500,
    });
  });

  it("credits coins idempotently and enforces atomic 1:1 INR spend guards", async () => {
    const email = "pilot@sparrowx.net";
    const first = await creditUnifiedWalletCoins({
      email,
      coins: 1600,
      description: "Wallet top-up 1500 + 100 bonus",
      reference: "TOPUP-REF-001",
    });
    expect(first.applied).toBe(true);
    expect(first.balance).toBe(1600);

    // Duplicate reference must not double-credit
    const dup = await creditUnifiedWalletCoins({
      email,
      coins: 1600,
      description: "Wallet top-up retry",
      reference: "TOPUP-REF-001",
    });
    expect(dup.applied).toBe(false);
    expect(dup.balance).toBe(1600);

    // Overspend fails cleanly with exact shortfall
    const over = await spendUnifiedWalletCoins({
      email,
      coins: 2000,
      description: "Infra VDS Attempt",
    });
    expect(over.ok).toBe(false);
    if (!over.ok) {
      expect(over.shortfall).toBe(400);
      expect(over.balance).toBe(1600);
    }

    // Valid spend deducts exact Coin amount
    const okSpend = await spendUnifiedWalletCoins({
      email,
      coins: 600,
      description: "Infra Starter Node",
    });
    expect(okSpend.ok).toBe(true);
    if (okSpend.ok) {
      expect(okSpend.balance).toBe(1000);
    }

    const summary = await getUnifiedWalletForEmail(email);
    expect(summary.coins).toBe(1000);
    expect(summary.inrValue).toBe(1000);
    expect(summary.transactions.length).toBeGreaterThanOrEqual(2);
  });

  it("supports paying Infra orders directly with SparrowX Coins (1 Coin = ₹1)", async () => {
    const email = "infra-buyer@sparrowx.net";
    const order = createSparrowxPayOrder({
      service: "infra",
      planId: "xeon-vps-2",
      planName: "SparrowX Core NVMe VPS",
      amountInr: 799,
      method: "sparrowx_coins",
      customerEmail: email,
      metadata: {
        hostname: "app-01.sparrowx.net",
        region: "in-bom",
        cpuCores: 2,
        ramTotalGb: 4,
        diskTotalGb: 60,
      },
    });

    expect(order.currency).toBe("COINS");
    expect(order.exactAmount).toBe("799");

    // Without balance, returns HTTP 402 + shortfall
    const emptyAttempt = await payOrderWithSparrowxCoins({
      orderId: order.orderId,
      callerEmail: email,
    });
    expect(emptyAttempt.ok).toBe(false);
    if (!emptyAttempt.ok) {
      expect(emptyAttempt.status).toBe(402);
      expect(emptyAttempt.shortfall).toBe(799);
    }

    // Credit wallet, then settle order with Coins
    await creditUnifiedWalletCoins({
      email,
      coins: 1000,
      description: "Seed Coins",
      reference: "INFRA-TOPUP-1",
    });

    const paid = await payOrderWithSparrowxCoins({
      orderId: order.orderId,
      callerEmail: email,
    });
    expect(paid.ok).toBe(true);
    if (paid.ok) {
      expect(paid.order.status).toBe("PAID");
      expect(paid.order.method).toBe("sparrowx_coins");
      expect(paid.balance).toBe(201);
    }

    // Wallet top-up orders cannot be paid using Coins
    const topupOrder = createSparrowxPayOrder({
      service: "wallet",
      planId: "wallet-1500",
      planName: "SparrowX Coins Top-Up",
      amountInr: 1500,
      method: "upi",
      customerEmail: email,
    });
    const selfPay = await payOrderWithSparrowxCoins({
      orderId: topupOrder.orderId,
      callerEmail: email,
    });
    expect(selfPay.ok).toBe(false);
    if (!selfPay.ok) {
      expect(selfPay.status).toBe(400);
    }
  });

  it("renders Rowie strictly as zero-box big emojis and zero-layout-space absolute stickers", () => {
    const { container } = render(
      <div className="relative">
        <SparrowxMascotAvatar size="lg" showOnlineDot />
        <RowieEmoji pose="hero" size="lg" />
        <RowieSticker pose="victory" size="lg" />
      </div>,
    );

    const avatarImg = container.querySelector(`img[src="${SPARROWX_MASCOT_SRC}"]`);
    expect(avatarImg).not.toBeNull();
    expect(SPARROWX_MASCOT_SRC).toBe("/mascot/rowie-hero.webp");

    const emojiEl = container.querySelector('[data-rowie-emoji="hero"]');
    expect(emojiEl).not.toBeNull();
    expect(emojiEl?.className).toContain("bg-transparent");
    expect(emojiEl?.className).toContain("-my-4");

    const stickerEl = container.querySelector('[data-rowie-sticker="victory"]');
    expect(stickerEl).not.toBeNull();
    expect(stickerEl?.className).toContain("absolute");
    expect(stickerEl?.className).toContain("bg-transparent");

    // Never renders boxed mascot guide sections occupying page flow
    expect(container.querySelector('[data-testid="sparrowx-mascot-guide"]')).toBeNull();
    expect(resolveServiceExplanation("infra").coinsNote).toMatch(/1 SparrowX Coin = ₹1/i);
  });

  it("shows SparrowX Coins (1 Coin = ₹1) support in Infra Configurator without leaking vendor names", () => {
    const { container } = render(<SparrowxInfraConfigurator />);
    const text = container.textContent || "";
    expect(text).toMatch(/Coins/i);
    expect(text).toMatch(/1 Coin = ₹1/i);
    expect(text).not.toMatch(/Proxmox|OVH|Hetzner|Equinix|Pterodactyl/i);
  });

  it("renders SparrowxWalletPill with opaque jet-black popover, single-line UID bar, and selectable 2x2 coin packs", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        authenticated: true,
        uid: "11180",
        email: "founder@sparrowx.net",
        coins: 39,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { getByRole, getByTestId, queryByTestId, getByText } = render(
      <SparrowxWalletPill />,
    );

    await waitFor(() => {
      expect(getByRole("button", { name: /39 Coins/i })).toBeTruthy();
    });

    fireEvent.click(getByRole("button", { name: /39 Coins/i }));

    const popover = getByTestId("sparrowx-wallet-popover");
    expect(popover.className).toContain("bg-[#050505]");
    expect(popover.className).not.toContain("bg-[#080B14]/");
    expect(popover.textContent).toContain("SPARROWX COINS WALLET");
    expect(popover.textContent).toContain("1:1 INR");
    expect(popover.textContent).toContain("UID #11180");
    expect(popover.textContent).toContain("Base pack");
    expect(popover.textContent).toContain("POPULAR");
    expect(popover.textContent).toContain("Instant credit · Never expires");
    expect(popover.textContent).not.toMatch(/Razorpay|Stripe|Cashfree|PhonePe/i);

    const uidEl = getByText("UID #11180");
    expect(uidEl.className).toContain("whitespace-nowrap");

    // Copy UID feedback
    fireEvent.click(getByRole("button", { name: /Copy UID/i }));
    expect(writeText).toHaveBeenCalledWith("11180");
    expect(popover.textContent).toContain("Copied");

    // Selecting 3,000 Coins updates CTA amount
    const pack3000 = getByRole("button", { name: /3,000 Coins/i });
    fireEvent.click(pack3000);
    expect(pack3000.getAttribute("aria-pressed")).toBe("true");
    expect(getByRole("button", { name: /Top Up & Pay · ₹3,000/i })).toBeTruthy();

    // Billing link points to /billing
    const billingLink = getByRole("link", { name: /Billing/i });
    expect(billingLink.getAttribute("href")).toBe("/billing");

    // Escape closes popover
    fireEvent.keyDown(document, { key: "Escape" });
    expect(queryByTestId("sparrowx-wallet-popover")).toBeNull();
  });

  it("defaults new/uncredited wallets strictly to 0 Coins and never refills spent coins to 2,000 on reload or duplicate credit", async () => {
    const freshEmail = "fresh-zero@sparrowx.net";
    const freshWallet = await getUnifiedWalletForEmail(freshEmail);
    expect(freshWallet.coins).toBe(0);
    expect(freshWallet.inrValue).toBe(0);
    expect(freshWallet.transactions).toEqual([]);

    // Credit 2,000 coins once, then spend all 2,000 coins
    const creditRes = await creditUnifiedWalletCoins({
      email: freshEmail,
      coins: 2000,
      description: "Verified top-up",
      reference: "REFILL-REGRESSION-2000",
    });
    expect(creditRes.applied).toBe(true);
    expect(creditRes.balance).toBe(2000);

    const spendRes = await spendUnifiedWalletCoins({
      email: freshEmail,
      coins: 2000,
      description: "Full server purchase",
    });
    expect(spendRes.ok).toBe(true);
    if (spendRes.ok) {
      expect(spendRes.balance).toBe(0);
    }

    // Re-reading after spend (simulating restart/reload) must stay 0 — never revert/refill to 2,000
    const afterSpend = await getUnifiedWalletForEmail(freshEmail);
    expect(afterSpend.coins).toBe(0);

    // Re-applying the same reference must be idempotently ignored
    const replay = await creditUnifiedWalletCoins({
      email: freshEmail,
      coins: 2000,
      description: "Replay attempt after restart",
      reference: "REFILL-REGRESSION-2000",
    });
    expect(replay.applied).toBe(false);
    expect(replay.balance).toBe(0);
  });
});
