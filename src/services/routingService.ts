import type { LatLng, RouteCandidate } from '../data/types.ts';
import { computePolylineLengthMeters } from './geometry.ts';

export interface RouteQuery {
  origin: LatLng;
  destination: LatLng;
  viaWaypoint?: LatLng;
}

export interface RouteProvider {
  fetchCandidates(query: RouteQuery): Promise<RouteCandidate[]>;
}

function sampleArcPath(start: LatLng, end: LatLng, offsetFactor: number, segments = 16): LatLng[] {
  const dLat = end.lat - start.lat;
  const dLng = end.lng - start.lng;
  const len = Math.hypot(dLat, dLng) || 0.0001;
  const perpLat = -dLng / len;
  const perpLng = dLat / len;
  const bow = Math.min(0.055, Math.max(0.008, len * Math.abs(offsetFactor))) * Math.sign(offsetFactor);

  const pts: LatLng[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const wave = Math.sin(Math.PI * t);
    const micro = Math.sin(Math.PI * 3 * t) * 0.0012 * (offsetFactor === 0 ? 1 : Math.sign(offsetFactor));
    pts.push({
      lat: Number((start.lat + dLat * t + perpLat * (bow * wave + micro)).toFixed(6)),
      lng: Number((start.lng + dLng * t + perpLng * (bow * wave + micro)).toFixed(6)),
    });
  }
  return pts;
}

function buildViaPath(start: LatLng, via: LatLng, end: LatLng): LatLng[] {
  const leg1 = sampleArcPath(start, via, 0.04, 10);
  const leg2 = sampleArcPath(via, end, -0.04, 10);
  return [...leg1, ...leg2.slice(1)];
}

/**
 * Deterministic Hyderabad corridor route provider used in automated tests
 * and as a resilient local fallback if the backend proxy is unreachable.
 */
export class LocalCorridorRouteProvider implements RouteProvider {
  public async fetchCandidates(query: RouteQuery): Promise<RouteCandidate[]> {
    const urbanSpeedMps = 7.8;

    if (query.viaWaypoint) {
      const path = buildViaPath(query.origin, query.viaWaypoint, query.destination);
      const distanceMeters = Math.round(computePolylineLengthMeters(path) * 1.12);
      return [
        {
          id: 'corridor-detour',
          label: 'Detour corridor via safe waypoint',
          path,
          distanceMeters,
          durationSeconds: Math.max(60, Math.round(distanceMeters / urbanSpeedMps)),
          source: 'corridor-fallback',
          detourWaypoint: query.viaWaypoint,
        },
      ];
    }

    const variants = [
      { id: 'corridor-primary', label: 'Primary arterial corridor', bow: 0.02, speedMult: 1.0 },
      { id: 'corridor-east', label: 'Outer east bypass corridor', bow: 0.28, speedMult: 0.94 },
      { id: 'corridor-west', label: 'Outer west bypass corridor', bow: -0.28, speedMult: 0.92 },
    ];

    return variants.map((v) => {
      const path = sampleArcPath(query.origin, query.destination, v.bow, 18);
      const distanceMeters = Math.round(computePolylineLengthMeters(path) * 1.15);
      return {
        id: v.id,
        label: v.label,
        path,
        distanceMeters,
        durationSeconds: Math.max(60, Math.round(distanceMeters / (urbanSpeedMps * v.speedMult))),
        source: 'corridor-fallback',
      };
    });
  }
}

/**
 * Production browser route provider calling the Express `/api/routes` proxy
 * (which queries the configured OSRM routing service with server-side caching and rate limiting).
 */
export class ApiRouteProvider implements RouteProvider {
  private readonly fallback = new LocalCorridorRouteProvider();
  private readonly clientCache = new Map<string, { routes: RouteCandidate[]; expiresAt: number }>();

  private cacheKey(q: RouteQuery): string {
    const o = `${q.origin.lat.toFixed(4)},${q.origin.lng.toFixed(4)}`;
    const d = `${q.destination.lat.toFixed(4)},${q.destination.lng.toFixed(4)}`;
    const v = q.viaWaypoint
      ? `${q.viaWaypoint.lat.toFixed(4)},${q.viaWaypoint.lng.toFixed(4)}`
      : 'direct';
    return `${o}|${d}|${v}`;
  }

  public async fetchCandidates(query: RouteQuery): Promise<RouteCandidate[]> {
    const key = this.cacheKey(query);
    const hit = this.clientCache.get(key);
    if (hit && Date.now() < hit.expiresAt) {
      return hit.routes;
    }

    try {
      const res = await fetch('/api/routes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(query),
      });

      if (!res.ok) {
        throw new Error(`Routes proxy returned ${res.status}`);
      }

      const data = (await res.json()) as { routes?: RouteCandidate[] };
      const routes = (data.routes ?? []).map((route) => ({
        ...route,
        detourWaypoint: query.viaWaypoint,
      }));

      if (routes.length > 0) {
        this.clientCache.set(key, { routes, expiresAt: Date.now() + 5 * 60 * 1000 });
        return routes;
      }
    } catch {
      // Fall back deterministically so safety evaluation never stalls
    }

    const fallbackRoutes = await this.fallback.fetchCandidates(query);
    this.clientCache.set(key, { routes: fallbackRoutes, expiresAt: Date.now() + 2 * 60 * 1000 });
    return fallbackRoutes;
  }
}

export const defaultRouteProvider = new ApiRouteProvider();
