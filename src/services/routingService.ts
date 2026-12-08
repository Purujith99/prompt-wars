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

const PUBLIC_OSRM_BASE = 'https://router.project-osrm.org';

/**
 * Production browser route provider calling the Express `/api/routes` proxy
 * (and falling back to direct browser OSRM if the proxy is unavailable or throttled).
 */
export class ApiRouteProvider implements RouteProvider {
  private readonly fallback = new LocalCorridorRouteProvider();
  private readonly clientCache = new Map<string, { routes: RouteCandidate[]; expiresAt: number }>();
  private readonly inFlight = new Map<string, Promise<RouteCandidate[]>>();
  private directQueueTail: Promise<void> = Promise.resolve();
  private lastDirectAt = 0;

  private cacheKey(q: RouteQuery): string {
    const o = `${q.origin.lat.toFixed(4)},${q.origin.lng.toFixed(4)}`;
    const d = `${q.destination.lat.toFixed(4)},${q.destination.lng.toFixed(4)}`;
    const v = q.viaWaypoint
      ? `${q.viaWaypoint.lat.toFixed(4)},${q.viaWaypoint.lng.toFixed(4)}`
      : 'direct';
    return `${o}|${d}|${v}`;
  }

  private scheduleDirectOsrm<T>(task: () => Promise<T>): Promise<T> {
    const run = this.directQueueTail.then(async () => {
      const waitMs = Math.max(0, 120 - (Date.now() - this.lastDirectAt));
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      this.lastDirectAt = Date.now();
      return task();
    });
    this.directQueueTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async fetchDirectOsrm(query: RouteQuery): Promise<RouteCandidate[] | null> {
    const coords = query.viaWaypoint
      ? [query.origin, query.viaWaypoint, query.destination]
      : [query.origin, query.destination];
    const coordsPath = coords.map((pt) => `${pt.lng.toFixed(6)},${pt.lat.toFixed(6)}`).join(';');
    const url =
      `${PUBLIC_OSRM_BASE}/route/v1/driving/${coordsPath}` +
      `?alternatives=${query.viaWaypoint ? 'false' : '3'}&overview=full&geometries=geojson&steps=false`;

    return this.scheduleDirectOsrm(async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) return null;

        const data = (await res.json()) as {
          code?: string;
          routes?: Array<{
            distance?: number;
            duration?: number;
            legs?: Array<{ summary?: string }>;
            geometry?: { coordinates?: Array<[number, number]> };
          }>;
        };

        if (data.code !== 'Ok' || !Array.isArray(data.routes)) return null;

        const parsed: RouteCandidate[] = [];
        data.routes.forEach((route, idx) => {
          const rawCoords = route.geometry?.coordinates;
          if (!Array.isArray(rawCoords) || rawCoords.length < 2) return;
          const path = rawCoords
            .filter(
              (pair): pair is [number, number] =>
                Array.isArray(pair) &&
                pair.length >= 2 &&
                Number.isFinite(pair[0]) &&
                Number.isFinite(pair[1]),
            )
            .map(([lng, lat]) => ({ lat, lng }));
          if (path.length < 2) return;

          const summary = (route.legs ?? [])
            .map((leg) => leg.summary?.trim())
            .filter((s): s is string => Boolean(s))
            .join(' / ');

          parsed.push({
            id: `osrm-direct-${idx}`,
            label:
              summary ||
              (query.viaWaypoint
                ? 'OSRM road detour'
                : idx === 0
                  ? 'OSRM primary road route'
                  : `OSRM alternative road route ${idx + 1}`),
            path,
            distanceMeters: Math.max(
              100,
              Math.round(route.distance ?? computePolylineLengthMeters(path)),
            ),
            durationSeconds: Math.max(60, Math.round(route.duration ?? 600)),
            source: 'osrm',
            detourWaypoint: query.viaWaypoint,
          });
        });

        return parsed.length > 0 ? parsed : null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    });
  }

  public async fetchCandidates(query: RouteQuery): Promise<RouteCandidate[]> {
    const key = this.cacheKey(query);
    const hit = this.clientCache.get(key);
    if (hit && Date.now() < hit.expiresAt) {
      return hit.routes;
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      return existing;
    }

    const work = (async (): Promise<RouteCandidate[]> => {
      try {
        const res = await fetch('/api/routes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(query),
        });

        if (res.ok) {
          const data = (await res.json()) as { routes?: RouteCandidate[] };
          const routes = (data.routes ?? []).map((route) => ({
            ...route,
            detourWaypoint: query.viaWaypoint,
          }));

          if (routes.some((r) => r.source === 'osrm')) {
            this.clientCache.set(key, { routes, expiresAt: Date.now() + 5 * 60 * 1000 });
            return routes;
          }
        }
      } catch {
        // Static deployment or proxy unreachable — try direct OSRM below
      }

      const directOsrm = await this.fetchDirectOsrm(query);
      if (directOsrm && directOsrm.length > 0) {
        this.clientCache.set(key, { routes: directOsrm, expiresAt: Date.now() + 5 * 60 * 1000 });
        return directOsrm;
      }

      const fallbackRoutes = await this.fallback.fetchCandidates(query);
      this.clientCache.set(key, { routes: fallbackRoutes, expiresAt: Date.now() + 10 * 1000 });
      return fallbackRoutes;
    })().finally(() => {
      this.inFlight.delete(key);
    });

    this.inFlight.set(key, work);
    return work;
  }
}

export const defaultRouteProvider = new ApiRouteProvider();
