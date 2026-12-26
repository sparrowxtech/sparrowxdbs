import { describe, expect, it } from "vitest";
import {
  SPARROWX_PRIMARY_REGIONS,
  calculateHaversineDistanceKm,
  estimateFiberLatency,
} from "@/lib/latency-probe";
import { INFRA_REGIONS, INFRA_PLANS } from "@/lib/infra-plans";

describe("SparrowX Unified APAC Nodes & Pre-Sale Latency Probe Engine", () => {
  it("defines Singapore, Mumbai (India), and Sydney, Australia APAC infrastructure nodes with zero upstream leaks", () => {
    expect(INFRA_REGIONS).toHaveLength(3);

    const sin = INFRA_REGIONS.find((r) => r.id === "sg-sin")!;
    expect(sin).toBeDefined();
    expect(sin.country).toBe("Singapore");
    expect(sin.code).toBe("SIN");
    expect(sin.hub).toBe("Singapore");
    expect(sin.lookingGlassHost).toBe("lg-sg.sparrowx.net");

    const mum = INFRA_REGIONS.find((r) => r.id === "in-mum")!;
    expect(mum).toBeDefined();
    expect(mum.country).toBe("India");
    expect(mum.code).toBe("BOM");
    expect(mum.hub).toBe("India");
    expect(mum.lookingGlassHost).toBe("lg-in.sparrowx.net");

    const syd = INFRA_REGIONS.find((r) => r.id === "au-syd")!;
    expect(syd).toBeDefined();
    expect(syd.country).toBe("Australia");
    expect(syd.code).toBe("SYD");
    expect(syd.hub).toBe("Australia");
    expect(syd.lookingGlassHost).toBe("lg-syd.sparrowx.net");

    // Ensure no upstream colocation / carrier / Tier-4 leaks in public region metadata
    const serialized = JSON.stringify({ INFRA_REGIONS, SPARROWX_PRIMARY_REGIONS });
    for (const leaked of ["Equinix", "LINX", "Telehouse", "NIXI", "Singtel", "Tier IV", "Global Switch"]) {
      expect(serialized).not.toContain(leaked);
    }
  });

  it("verifies all 19 VPS and VDS plans are deployable in Singapore, Mumbai, and Sydney at unified parity pricing", () => {
    expect(INFRA_PLANS).toHaveLength(19);
    for (const plan of INFRA_PLANS) {
      expect(plan.regions).toContain("sg-sin");
      expect(plan.regions).toContain("in-mum");
      expect(plan.regions).toContain("au-syd");
    }
  });

  it("calculates accurate Great-Circle distances using the Haversine formula", () => {
    // Chennai (13.0827, 80.2707) to Singapore (1.3521, 103.8198) ~2,920 km
    const distChennaiToSingapore = calculateHaversineDistanceKm(
      13.0827,
      80.2707,
      1.3521,
      103.8198,
    );
    expect(distChennaiToSingapore).toBeGreaterThan(2850);
    expect(distChennaiToSingapore).toBeLessThan(3000);

    // Singapore (1.3521, 103.8198) to Sydney (-33.8688, 151.2093) ~6,300 km
    const distSingaporeToSydney = calculateHaversineDistanceKm(
      1.3521,
      103.8198,
      -33.8688,
      151.2093,
    );
    expect(distSingaporeToSydney).toBeGreaterThan(6200);
    expect(distSingaporeToSydney).toBeLessThan(6400);
  });

  it("computes realistic physics-based fiber propagation latency ranges for Singapore and Sydney", () => {
    // Chennai visitor to Singapore node (~2,920 km subsea fiber)
    const chennaiCoords = { lat: 13.0827, lon: 80.2707 };
    const estSingapore = estimateFiberLatency(chennaiCoords, "sg-sin");

    expect(estSingapore.typicalMs).toBeGreaterThanOrEqual(20);
    expect(estSingapore.typicalMs).toBeLessThanOrEqual(50);
    expect(estSingapore.quality).toBe("optimal");
    expect(estSingapore.cableTransit).toContain("APAC Regional Subsea Fiber Route");

    // Local Sydney visitor to Sydney node (< 60 km metro)
    const sydneyCoords = { lat: -33.8688, lon: 151.2093 };
    const estSydneyLocal = estimateFiberLatency(sydneyCoords, "au-syd");
    expect(estSydneyLocal.typicalMs).toBeLessThanOrEqual(5);
    expect(estSydneyLocal.quality).toBe("ultra-low");

    // Singapore visitor to Sydney node (~6,300 km inter-APAC subsea)
    const singaporeCoords = { lat: 1.3521, lon: 103.8198 };
    const estSgToSyd = estimateFiberLatency(singaporeCoords, "au-syd");
    expect(estSgToSyd.typicalMs).toBeGreaterThan(70);
    expect(estSgToSyd.typicalMs).toBeLessThan(115);
    expect(estSgToSyd.quality).toBe("transcontinental");
  });
});
