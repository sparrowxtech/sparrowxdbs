import { describe, expect, it } from "vitest";
import {
  SPARROWX_PRIMARY_REGIONS,
  calculateHaversineDistanceKm,
  estimateFiberLatency,
} from "@/services/infra/lib/latency-probe";
import { INFRA_REGIONS, INFRA_PLANS } from "@/services/infra/lib/infra-plans";

describe("SparrowX India-Only Infrastructure Node & Pre-Sale Latency Probe Engine", () => {
  it("defines Mumbai, India (in-mum / BOM) infrastructure node with zero upstream leaks", () => {
    expect(INFRA_REGIONS).toHaveLength(1);

    const mum = INFRA_REGIONS.find((r) => r.id === "in-mum")!;
    expect(mum).toBeDefined();
    expect(mum.country).toBe("India");
    expect(mum.code).toBe("BOM");
    expect(mum.hub).toBe("India");
    expect(mum.lookingGlassHost).toBe("lg-in.sparrowx.net");

    expect(INFRA_REGIONS.find((r) => r.id === "sg-sin")).toBeUndefined();
    expect(INFRA_REGIONS.find((r) => r.id === "au-syd")).toBeUndefined();
    expect(Object.keys(SPARROWX_PRIMARY_REGIONS)).toEqual(["in-mum"]);

    // Ensure no upstream colocation / carrier / Tier-4 leaks in public region metadata
    const serialized = JSON.stringify({ INFRA_REGIONS, SPARROWX_PRIMARY_REGIONS });
    for (const leaked of ["Equinix", "LINX", "Telehouse", "NIXI", "Singtel", "Tier IV", "Global Switch", "Singapore", "Sydney"]) {
      expect(serialized).not.toContain(leaked);
    }
  });

  it("verifies all 11 VPS and VDS plans are deployable exclusively in Mumbai, India (in-mum)", () => {
    expect(INFRA_PLANS).toHaveLength(11);
    for (const plan of INFRA_PLANS) {
      expect(plan.regions).toEqual(["in-mum"]);
    }
  });

  it("calculates accurate Great-Circle distances using the Haversine formula", () => {
    // Chennai (13.0827, 80.2707) to Mumbai (19.0760, 72.8777) ~1,030 km
    const distChennaiToMumbai = calculateHaversineDistanceKm(
      13.0827,
      80.2707,
      19.076,
      72.8777,
    );
    expect(distChennaiToMumbai).toBeGreaterThan(1000);
    expect(distChennaiToMumbai).toBeLessThan(1060);

    // Mumbai (19.0760, 72.8777) to Frankfurt (50.1109, 8.6821) ~6,560 km
    const distMumbaiToFrankfurt = calculateHaversineDistanceKm(
      19.076,
      72.8777,
      50.1109,
      8.6821,
    );
    expect(distMumbaiToFrankfurt).toBeGreaterThan(6450);
    expect(distMumbaiToFrankfurt).toBeLessThan(6650);
  });

  it("computes realistic physics-based fiber propagation latency ranges for Mumbai, India", () => {
    // Local Mumbai visitor to Mumbai node (< 60 km metro)
    const mumbaiCoords = { lat: 19.076, lon: 72.8777 };
    const estMumbaiLocal = estimateFiberLatency(mumbaiCoords, "in-mum");
    expect(estMumbaiLocal.typicalMs).toBeLessThanOrEqual(5);
    expect(estMumbaiLocal.quality).toBe("ultra-low");
    expect(estMumbaiLocal.cableTransit).toContain("Metro Direct India Node Path");

    // Chennai visitor to Mumbai node (~1,030 km terrestrial India backbone)
    const chennaiCoords = { lat: 13.0827, lon: 80.2707 };
    const estChennaiToMumbai = estimateFiberLatency(chennaiCoords, "in-mum");
    expect(estChennaiToMumbai.typicalMs).toBeGreaterThanOrEqual(10);
    expect(estChennaiToMumbai.typicalMs).toBeLessThanOrEqual(30);
    expect(estChennaiToMumbai.quality).toBe("optimal");
    expect(estChennaiToMumbai.cableTransit).toContain("Regional India Optical Backbone");

    // Frankfurt visitor to Mumbai node (~6,560 km intercontinental subsea)
    const frankfurtCoords = { lat: 50.1109, lon: 8.6821 };
    const estEuToMumbai = estimateFiberLatency(frankfurtCoords, "in-mum");
    expect(estEuToMumbai.typicalMs).toBeGreaterThan(70);
    expect(estEuToMumbai.typicalMs).toBeLessThan(120);
    expect(estEuToMumbai.quality).toBe("transcontinental");
  });
});
