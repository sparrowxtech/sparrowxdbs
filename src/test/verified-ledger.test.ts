import { describe, expect, it } from "vitest";
import { summarizeVerifiedLedger } from "@/services/game/components/Transactions";
import type { Transaction } from "@/services/game/lib/portal-types";

describe("SparrowCoins Verified Ledger Summary", () => {
  it("excludes rolled-back failed deploy purchase+refund pairs from Credited and Net Spent totals", () => {
    const items: Transaction[] = [
      {
        id: "tx-credit",
        amount: 500,
        type: "topup",
        description: "Admin credit",
        createdAt: "2026-12-01T10:00:00.000Z",
      },
      {
        id: "tx-fail-1",
        amount: -399,
        type: "purchase",
        description: "Deployed Dev / Test (FiveM)",
        createdAt: "2026-12-02T12:00:00.000Z",
      },
      {
        id: "tx-refund-1",
        amount: 399,
        type: "refund",
        description: "Refund: Dev / Test deploy failed",
        createdAt: "2026-12-02T12:00:03.000Z",
      },
      {
        id: "tx-fail-2",
        amount: -399,
        type: "purchase",
        description: "Deployed Dev / Test (FiveM)",
        createdAt: "2026-12-02T12:01:00.000Z",
      },
      {
        id: "tx-refund-2",
        amount: 399,
        type: "refund",
        description: "Refund: Dev / Test deploy failed",
        createdAt: "2026-12-02T12:01:02.000Z",
      },
      {
        id: "tx-real-deploy",
        amount: -279,
        type: "purchase",
        description: "Deployed Popular RP (SA-MP)",
        createdAt: "2026-12-03T00:25:00.000Z",
      },
    ];

    const summary = summarizeVerifiedLedger(items);
    expect(summary.earned).toBe(500);
    expect(summary.spent).toBe(279);
    expect(summary.refunded).toBe(798);
    expect(summary.refundCount).toBe(2);
    expect(summary.verifiedItems.map((t) => t.id)).toEqual(["tx-credit", "tx-real-deploy"]);
  });
});
