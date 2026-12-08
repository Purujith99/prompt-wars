import type { GeocodedPlace, LatLng } from '../data/types.ts';
import { HYDERABAD_LOCALITIES } from '../data/hyderabad.ts';
import { resolveHyderabadArea } from './geometry.ts';

export interface SearchLocationsResult {
  results: GeocodedPlace[];
  error?: string;
  usedFallback?: boolean;
}

export async function searchHyderabadLocations(query: string): Promise<SearchLocationsResult> {
  const trimmed = query.trim();
  if (trimmed.length < 2) {
    return { results: [], error: 'Enter at least 2 characters to search.' };
  }

  try {
    const res = await fetch(`/api/geocode/search?q=${encodeURIComponent(trimmed)}`);
    const data = (await res.json()) as { results?: GeocodedPlace[]; error?: string };

    if (!res.ok) {
      const localMatches = matchLocalFallback(trimmed);
      return {
        results: localMatches,
        error:
          data.error ||
          (res.status === 429
            ? 'Nominatim rate limit reached. Showing local Hyderabad landmarks.'
            : 'Location search temporarily unavailable. Showing local Hyderabad landmarks.'),
        usedFallback: localMatches.length > 0,
      };
    }

    const remote = data.results ?? [];
    if (remote.length > 0) {
      return { results: remote };
    }

    const localMatches = matchLocalFallback(trimmed);
    return {
      results: localMatches,
      usedFallback: localMatches.length > 0,
    };
  } catch {
    const localMatches = matchLocalFallback(trimmed);
    return {
      results: localMatches,
      error: 'Network error reaching Nominatim. Showing local Hyderabad landmarks.',
      usedFallback: localMatches.length > 0,
    };
  }
}

export async function reverseGeocodeCoordinate(coord: LatLng): Promise<GeocodedPlace> {
  try {
    const res = await fetch(
      `/api/geocode/reverse?lat=${encodeURIComponent(coord.lat.toFixed(6))}&lng=${encodeURIComponent(coord.lng.toFixed(6))}`,
    );
    if (res.ok) {
      const data = (await res.json()) as { place?: GeocodedPlace };
      if (data.place) {
        return data.place;
      }
    }
  } catch {
    // Graceful local area fallback
  }

  const area = resolveHyderabadArea(coord);
  return {
    id: `local-rev-${coord.lat.toFixed(4)}-${coord.lng.toFixed(4)}`,
    shortName: area,
    displayName: `${area}, Hyderabad`,
    lat: coord.lat,
    lng: coord.lng,
    category: 'locality',
    source: 'preset',
  };
}

function matchLocalFallback(query: string): GeocodedPlace[] {
  const lower = query.toLowerCase();
  return HYDERABAD_LOCALITIES.filter((loc) => loc.name.toLowerCase().includes(lower)).map(
    (loc) => ({
      id: `local-${loc.name.toLowerCase().replace(/\s+/g, '-')}`,
      shortName: loc.name,
      displayName: `${loc.name}, Hyderabad, Telangana`,
      lat: loc.position.lat,
      lng: loc.position.lng,
      category: 'locality',
      source: 'preset',
    }),
  );
}
