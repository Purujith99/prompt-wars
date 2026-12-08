import type { FloodZone, LatLng } from '../data/types.ts';
import { HYDERABAD_LOCALITIES } from '../data/hyderabad.ts';

const EARTH_RADIUS_M = 6371000;
const DEG_TO_RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = 111320;

export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Projects a point to a local tangent plane (in meters) centered at `ref`
 * and computes exact shortest distance from `point` to segment `[a, b]`.
 */
export function pointToSegmentDistanceMeters(point: LatLng, a: LatLng, b: LatLng): number {
  const cosLat = Math.cos(point.lat * DEG_TO_RAD);
  const metersPerDegLng = METERS_PER_DEG_LAT * cosLat;

  const ax = (a.lng - point.lng) * metersPerDegLng;
  const ay = (a.lat - point.lat) * METERS_PER_DEG_LAT;
  const bx = (b.lng - point.lng) * metersPerDegLng;
  const by = (b.lat - point.lat) * METERS_PER_DEG_LAT;

  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;

  if (lenSq < 1e-6) {
    return Math.hypot(ax, ay);
  }

  const t = Math.max(0, Math.min(1, -(ax * abx + ay * aby) / lenSq));
  const closestX = ax + t * abx;
  const closestY = ay + t * aby;
  return Math.hypot(closestX, closestY);
}

/**
 * Returns true if any segment of `path` intersects or enters `flood.radiusMeters + safetyBufferMeters`.
 */
export function doesPathIntersectFloodZone(
  path: LatLng[],
  flood: FloodZone,
  safetyBufferMeters = 80,
): boolean {
  if (path.length === 0) return false;
  const threshold = flood.radiusMeters + safetyBufferMeters;
  if (path.length === 1) {
    return haversineMeters(path[0], flood.center) <= threshold;
  }

  for (let i = 1; i < path.length; i++) {
    const dist = pointToSegmentDistanceMeters(flood.center, path[i - 1], path[i]);
    if (dist <= threshold) {
      return true;
    }
  }
  return false;
}

export function findIntersectingFloodZones(
  path: LatLng[],
  floodZones: FloodZone[],
  safetyBufferMeters = 80,
): FloodZone[] {
  return floodZones.filter((zone) => doesPathIntersectFloodZone(path, zone, safetyBufferMeters));
}

export function isPointInsideFloodZones(
  point: LatLng,
  floodZones: FloodZone[],
  safetyBufferMeters = 50,
): boolean {
  return floodZones.some(
    (zone) => haversineMeters(point, zone.center) <= zone.radiusMeters + safetyBufferMeters,
  );
}

export function computePolylineLengthMeters(path: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    total += haversineMeters(path[i - 1], path[i]);
  }
  return total;
}

/**
 * Interpolates a coordinate along `path` at normalized progress `t` in [0, 1].
 */
export function interpolateAlongPath(path: LatLng[], progress: number): LatLng {
  if (path.length === 0) return { lat: 17.385, lng: 78.4867 };
  if (path.length === 1 || progress <= 0) return path[0];
  if (progress >= 1) return path[path.length - 1];

  const totalLength = computePolylineLengthMeters(path);
  if (totalLength < 1) return path[path.length - 1];

  const targetDist = totalLength * progress;
  let traversed = 0;

  for (let i = 1; i < path.length; i++) {
    const segLen = haversineMeters(path[i - 1], path[i]);
    if (traversed + segLen >= targetDist && segLen > 0) {
      const localT = (targetDist - traversed) / segLen;
      return {
        lat: path[i - 1].lat + (path[i].lat - path[i - 1].lat) * localT,
        lng: path[i - 1].lng + (path[i].lng - path[i - 1].lng) * localT,
      };
    }
    traversed += segLen;
  }

  return path[path.length - 1];
}

/**
 * Generates candidate perpendicular detour waypoints on both sides of a blocking flood zone
 * so the Route Agent can route cleanly around hazards without crossing them.
 */
export function generateDetourWaypoints(
  origin: LatLng,
  destination: LatLng,
  blockingFlood: FloodZone,
): LatLng[] {
  const cosLat = Math.cos(blockingFlood.center.lat * DEG_TO_RAD);
  const metersPerDegLng = METERS_PER_DEG_LAT * cosLat;

  const dx = (destination.lng - origin.lng) * metersPerDegLng;
  const dy = (destination.lat - origin.lat) * METERS_PER_DEG_LAT;
  const len = Math.hypot(dx, dy) || 1;

  // Unit perpendicular vector in meters
  const perpX = -dy / len;
  const perpY = dx / len;

  const multipliers = [1.55, 2.35, 3.2];
  const candidates: LatLng[] = [];

  for (const mult of multipliers) {
    const offsetMeters = Math.max(blockingFlood.radiusMeters * mult, blockingFlood.radiusMeters + 650);
    for (const sign of [1, -1]) {
      const wpLat = blockingFlood.center.lat + (sign * perpY * offsetMeters) / METERS_PER_DEG_LAT;
      const wpLng = blockingFlood.center.lng + (sign * perpX * offsetMeters) / metersPerDegLng;
      candidates.push({
        lat: Number(wpLat.toFixed(6)),
        lng: Number(wpLng.toFixed(6)),
      });
    }
  }

  return candidates;
}

export function resolveHyderabadArea(position: LatLng): string {
  let nearest = HYDERABAD_LOCALITIES[0];
  let minDist = Infinity;

  for (const loc of HYDERABAD_LOCALITIES) {
    const d = haversineMeters(position, loc.position);
    if (d < minDist) {
      minDist = d;
      nearest = loc;
    }
  }

  return nearest.name;
}
