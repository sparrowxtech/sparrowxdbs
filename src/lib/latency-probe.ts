/**
 * SparrowX Live Latency Probe & India Looking Glass Engine
 * Measures real-time client round-trip latency and calculates
 * Great-Circle fiber optic transit times to our Mumbai, India (IN · BOM) infrastructure node.
 */

export interface LatencyTargetRegion {
  id: string;
  name: string;
  code: string;
  flag: string;
  country: string;
  city: string;
  hub: "India";
  coordinates: { lat: number; lon: number };
  description: string;
  tier: string;
  lookingGlassHost: string;
  transitRoutes: string[];
}

export const SPARROWX_PRIMARY_REGIONS: Record<string, LatencyTargetRegion> = {
  "in-mum": {
    id: "in-mum",
    name: "Mumbai, India",
    code: "BOM",
    flag: "🇮🇳",
    country: "India",
    city: "Mumbai, MH",
    hub: "India",
    coordinates: { lat: 19.076, lon: 72.8777 },
    description: "India Direct Low-Latency Infrastructure Node",
    tier: "Always-On L3/L4 DDoS · 1 Gbps Port",
    lookingGlassHost: "lg-in.sparrowx.net",
    transitRoutes: ["India Direct Backbone", "West Coast Subsea Path", "Direct Dual-Stack IPv4/IPv6"],
  },
};

export interface ClientGeoLocation {
  ip: string;
  city: string;
  region: string;
  country: string;
  countryCode: string;
  latitude: number;
  longitude: number;
  isp?: string;
}

/**
 * Calculates Great-Circle distance in kilometers between two lat/lon coordinates
 * using the Haversine formula.
 */
export function calculateHaversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371; // Earth's mean radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export interface LatencyEstimate {
  distanceKm: number;
  minMs: number;
  maxMs: number;
  typicalMs: number;
  cableTransit: string;
  quality: "ultra-low" | "optimal" | "transcontinental" | "global";
}

/**
 * Computes realistic round-trip fiber optic latency based on:
 * - Speed of light in single-mode fiber (~200 km / ms)
 * - Two-way transit (distance * 2 / 200 = distance / 100 ms)
 * - Physical cable detour multiplier (1.25x - 1.35x)
 * - Last-mile access overhead (3ms - 8ms)
 */
export function estimateFiberLatency(
  clientCoords: { lat: number; lon: number },
  targetRegionId: string,
): LatencyEstimate {
  const target = SPARROWX_PRIMARY_REGIONS[targetRegionId] || SPARROWX_PRIMARY_REGIONS["in-mum"]!;
  const distance = calculateHaversineDistanceKm(
    clientCoords.lat,
    clientCoords.lon,
    target.coordinates.lat,
    target.coordinates.lon,
  );

  // Metro / Local peering (e.g. Mumbai metro peering)
  if (distance < 60) {
    return {
      distanceKm: distance,
      minMs: 2,
      maxMs: 5,
      typicalMs: 3,
      cableTransit: "Metro Direct India Node Path",
      quality: "ultra-low",
    };
  }

  // Regional terrestrial / short-haul path (< 1,500 km across India)
  if (distance < 1500) {
    const rawRtt = (distance * 2) / 200;
    const routed = rawRtt * 1.32 + 4;
    return {
      distanceKm: distance,
      minMs: Math.max(8, Math.round(routed * 0.9)),
      maxMs: Math.round(routed * 1.2),
      typicalMs: Math.round(routed),
      cableTransit: "Regional India Optical Backbone",
      quality: "optimal",
    };
  }

  // Regional Subsea (e.g. South Asia / Middle East corridor to Mumbai)
  if (distance < 5000) {
    const rawRtt = (distance * 2) / 200;
    const routed = rawRtt * 1.28 + 6;
    return {
      distanceKm: distance,
      minMs: Math.max(18, Math.round(routed * 0.92)),
      maxMs: Math.round(routed * 1.15),
      typicalMs: Math.round(routed),
      cableTransit: "Regional Subsea Fiber Route to Mumbai",
      quality: "optimal",
    };
  }

  // Long-haul intercontinental path (e.g. Europe/US to Mumbai)
  const rawRtt = (distance * 2) / 200;
  const routed = rawRtt * 1.32 + 8;
  return {
    distanceKm: distance,
    minMs: Math.round(routed * 0.92),
    maxMs: Math.round(routed * 1.12),
    typicalMs: Math.round(routed),
    cableTransit: "Long-Haul Subsea Global Path",
    quality: distance > 8000 ? "global" : "transcontinental",
  };
}

/**
 * Executes a live client-side HTTP micro-ping against the regional probe endpoint
 * and records round-trip precision timings.
 */
export async function measureLiveHttpPing(
  endpointUrl: string,
  iterations = 2,
): Promise<{ rttMs: number; jitterMs: number; status: "success" | "fallback" }> {
  const timings: number[] = [];

  for (let i = 0; i < iterations; i++) {
    try {
      const start = performance.now();
      const sep = endpointUrl.includes("?") ? "&" : "?";
      const res = await fetch(`${endpointUrl}${sep}_t=${Date.now()}_${i}`, {
        method: "HEAD",
        cache: "no-store",
      });
      const end = performance.now();
      if (res.ok) {
        timings.push(Math.round(end - start));
      }
    } catch {
      // Continue to next probe iteration
    }
  }

  if (timings.length === 0) {
    return { rttMs: 0, jitterMs: 0, status: "fallback" };
  }

  const avg = Math.round(timings.reduce((a, b) => a + b, 0) / timings.length);
  const jitter = timings.length > 1 ? Math.abs(timings[0]! - timings[1]!) : 1;

  return { rttMs: Math.max(1, avg), jitterMs: jitter, status: "success" };
}
