import type { FloodZone, LatLng, RouteCandidate } from '../data/types.ts';
import {
  findIntersectingFloodZones,
  generateDetourWaypoints,
  isPointInsideFloodZones,
} from '../services/geometry.ts';
import type { RouteProvider } from '../services/routingService.ts';

export interface SafeRouteDecision {
  route: RouteCandidate | null;
  checkedCandidates: number;
  rejectedCount: number;
  usedDetourWaypoint: boolean;
  reason: string;
}

/**
 * Route Agent:
 * 1. Requests alternative routes between origin and destination.
 * 2. Rejects any route crossing any active flood zone.
 * 3. Picks the fastest safe alternative.
 * 4. If all alternatives cross a flood zone, tries perpendicular detour waypoints
 *    around the blocking flood zone(s) and picks the fastest flood-free detour.
 * 5. Never returns an unsafe route — returns `route: null` when no safe path exists.
 */
export async function findFastestSafeRoute(
  origin: LatLng,
  destination: LatLng,
  floodZones: FloodZone[],
  routeProvider: RouteProvider,
): Promise<SafeRouteDecision> {
  if (isPointInsideFloodZones(destination, floodZones, 30)) {
    return {
      route: null,
      checkedCandidates: 0,
      rejectedCount: 1,
      usedDetourWaypoint: false,
      reason: 'Destination is inside an active flood zone; no safe route permitted.',
    };
  }

  const directCandidates = await routeProvider.fetchCandidates({ origin, destination });
  let checkedCandidates = directCandidates.length;

  if (floodZones.length === 0) {
    const fastest = [...directCandidates].sort((a, b) => a.durationSeconds - b.durationSeconds)[0] ?? null;
    return {
      route: fastest,
      checkedCandidates,
      rejectedCount: 0,
      usedDetourWaypoint: false,
      reason: fastest
        ? `Selected fastest direct route (${fastest.label}, ${Math.round(fastest.durationSeconds / 60)} min).`
        : 'No routes returned by routing service.',
    };
  }

  const safeDirect: RouteCandidate[] = [];
  const blockingZones = new Map<string, FloodZone>();

  for (const candidate of directCandidates) {
    const hits = findIntersectingFloodZones(candidate.path, floodZones);
    if (hits.length === 0) {
      safeDirect.push(candidate);
    } else {
      for (const hit of hits) {
        blockingZones.set(hit.id, hit);
      }
    }
  }

  const directRejected = directCandidates.length - safeDirect.length;

  if (safeDirect.length > 0) {
    const fastestSafe = [...safeDirect].sort((a, b) => a.durationSeconds - b.durationSeconds)[0];
    return {
      route: fastestSafe,
      checkedCandidates,
      rejectedCount: directRejected,
      usedDetourWaypoint: false,
      reason:
        directRejected > 0
          ? `Rejected ${directRejected} flooded route(s); selected fastest safe alternative (${fastestSafe.label}, ${Math.round(fastestSafe.durationSeconds / 60)} min).`
          : `Selected fastest flood-free route (${fastestSafe.label}, ${Math.round(fastestSafe.durationSeconds / 60)} min).`,
    };
  }

  // All direct alternatives crossed a flood zone -> try detour waypoints around blocking flood(s)
  const safeDetours: RouteCandidate[] = [];
  let detourRejected = 0;

  for (const blockingFlood of blockingZones.values()) {
    const waypoints = generateDetourWaypoints(origin, destination, blockingFlood);
    for (const waypoint of waypoints) {
      if (isPointInsideFloodZones(waypoint, floodZones, 120)) {
        continue;
      }
      const detourCandidates = await routeProvider.fetchCandidates({
        origin,
        destination,
        viaWaypoint: waypoint,
      });
      checkedCandidates += detourCandidates.length;

      for (const detour of detourCandidates) {
        const hits = findIntersectingFloodZones(detour.path, floodZones);
        if (hits.length === 0) {
          safeDetours.push({
            ...detour,
            label: `Detour avoiding ${blockingFlood.label}`,
            detourWaypoint: waypoint,
          });
        } else {
          detourRejected += 1;
        }
      }

      if (safeDetours.length >= 2) {
        break;
      }
    }
  }

  if (safeDetours.length > 0) {
    const fastestDetour = [...safeDetours].sort((a, b) => a.durationSeconds - b.durationSeconds)[0];
    return {
      route: fastestDetour,
      checkedCandidates,
      rejectedCount: directRejected + detourRejected,
      usedDetourWaypoint: true,
      reason: `All ${directCandidates.length} standard route(s) crossed flood zones; computed safe detour waypoint (${Math.round(fastestDetour.durationSeconds / 60)} min).`,
    };
  }

  return {
    route: null,
    checkedCandidates,
    rejectedCount: directRejected + detourRejected,
    usedDetourWaypoint: true,
    reason: `Rejected all ${directRejected + detourRejected} candidate and detour routes due to flood zone intersections. Unsafe routes are never used.`,
  };
}
