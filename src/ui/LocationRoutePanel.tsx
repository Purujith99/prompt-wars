import { useState } from 'react';
import type { CustomRoutePlan, GeocodedPlace, ReliefCamp, Supplier } from '../data/types.ts';
import { searchHyderabadLocations } from '../services/geocodingService.ts';
import { Crosshair, Navigation, Search, X } from 'lucide-react';

interface LocationRoutePanelProps {
  suppliers: Supplier[];
  camps: ReliefCamp[];
  userLocation: GeocodedPlace | null;
  isLocatingUser: boolean;
  locationError: string | null;
  sourcePlace: GeocodedPlace | null;
  destinationPlace: GeocodedPlace | null;
  customRoutePlan: CustomRoutePlan | null;
  isCalculatingCustomRoute: boolean;
  customRouteError: string | null;
  avoidFloodsOnCustomRoute: boolean;
  onLocateUser: () => void;
  onFocusPlace: (place: GeocodedPlace) => void;
  onSelectSource: (place: GeocodedPlace | null) => void;
  onSelectDestination: (place: GeocodedPlace | null) => void;
  onToggleAvoidFloods: () => void;
  onCalculateCustomRoute: () => void;
  onClearCustomRoute: () => void;
  onPlaceFloodAtLocation: (place: GeocodedPlace) => void;
}

export function LocationRoutePanel({
  suppliers,
  camps,
  userLocation,
  isLocatingUser,
  locationError,
  sourcePlace,
  destinationPlace,
  customRoutePlan,
  isCalculatingCustomRoute,
  customRouteError,
  avoidFloodsOnCustomRoute,
  onLocateUser,
  onFocusPlace,
  onSelectSource,
  onSelectDestination,
  onToggleAvoidFloods,
  onCalculateCustomRoute,
  onClearCustomRoute,
  onPlaceFloodAtLocation,
}: LocationRoutePanelProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeocodedPlace[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);

  const presetPlaces: GeocodedPlace[] = [
    ...(userLocation ? [userLocation] : []),
    ...suppliers.map((sup) => ({
      id: sup.id,
      shortName: `${sup.name} (${sup.zoneLabel})`,
      displayName: `${sup.name} — ${sup.areaName}`,
      lat: sup.position.lat,
      lng: sup.position.lng,
      category: 'supplier',
      source: 'preset' as const,
    })),
    ...camps.map((camp) => ({
      id: camp.id,
      shortName: camp.name,
      displayName: `${camp.name} — ${camp.areaName}`,
      lat: camp.position.lat,
      lng: camp.position.lng,
      category: 'camp',
      source: 'preset' as const,
    })),
  ];

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSearchMessage('Enter at least 2 characters to search Hyderabad locations.');
      return;
    }

    setIsSearching(true);
    setSearchMessage(null);
    try {
      const res = await searchHyderabadLocations(trimmed);
      setResults(res.results);
      if (res.error) {
        setSearchMessage(res.error);
      } else if (res.results.length === 0) {
        setSearchMessage(`No locations found for "${trimmed}".`);
      }
    } finally {
      setIsSearching(false);
    }
  };

  const handlePresetChange = (
    target: 'source' | 'destination',
    selectedId: string,
  ) => {
    if (!selectedId) {
      if (target === 'source') onSelectSource(null);
      else onSelectDestination(null);
      return;
    }
    const found =
      presetPlaces.find((p) => p.id === selectedId) ??
      results.find((p) => p.id === selectedId) ??
      null;
    if (found) {
      if (target === 'source') onSelectSource(found);
      else onSelectDestination(found);
    }
  };

  return (
    <div className="rounded-[32px] bg-[#1F1F1F] p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-[#E6E6E6]">
            Location Search & OSRM Road Route
          </h2>
          <p className="text-xs text-[#9E9E9E]">
            Search Hyderabad places via OpenStreetMap Nominatim, use your current GPS location, or compute road-based OSRM distance and travel time.
          </p>
        </div>

        <button
          type="button"
          onClick={onLocateUser}
          disabled={isLocatingUser}
          className="self-start sm:self-auto px-4 py-2.5 rounded-full bg-[#121212] border border-[#333333] text-xs font-bold text-[#E6E6E6] hover:bg-[#2A2A2A] disabled:opacity-50 cursor-pointer whitespace-nowrap flex items-center gap-2"
        >
          <Crosshair className="w-4 h-4 shrink-0" aria-hidden={true} />
          {isLocatingUser ? 'Locating...' : userLocation ? 'Update my location' : 'Use my location'}
        </button>
      </div>

      {locationError && (
        <p role="alert" className="text-xs font-bold text-[#FF5A4F]">
          {locationError}
        </p>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Nominatim Search */}
        <div className="xl:col-span-6 space-y-3">
          <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
            <label htmlFor="nominatim-search-input" className="sr-only">
              Search Hyderabad location via Nominatim
            </label>
            <div className="relative flex-1">
              <Search
                className="w-4 h-4 text-[#9E9E9E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden={true}
              />
              <input
                id="nominatim-search-input"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search area, hospital, or landmark (e.g. Banjara Hills, Uppal)..."
                className="w-full rounded-full bg-[#121212] border border-[#333333] pl-10 pr-4 py-2.5 text-xs sm:text-sm text-[#E6E6E6] placeholder:text-[#7A7A7A]"
              />
            </div>
            <button
              type="submit"
              disabled={isSearching}
              className="px-5 py-2.5 rounded-full bg-[#D6D6D6] text-[#121212] text-xs sm:text-sm font-bold hover:bg-[#E6E6E6] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {isSearching ? 'Searching...' : 'Search'}
            </button>
          </form>

          {searchMessage && (
            <p role="status" className="text-xs text-[#9E9E9E]">
              {searchMessage}
            </p>
          )}

          {results.length > 0 && (
            <ul
              aria-label="Location search results"
              className="divide-y divide-[#2B2B2B] rounded-[20px] bg-[#121212] border border-[#2B2B2B] px-4 py-1"
            >
              {results.map((place) => (
                <li
                  key={place.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                >
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onFocusPlace(place)}
                      className="text-left text-xs font-bold text-[#E6E6E6] hover:underline cursor-pointer truncate block max-w-full"
                    >
                      {place.shortName}
                    </button>
                    <p className="text-[11px] text-[#9E9E9E] truncate">{place.displayName}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSource(place);
                        onFocusPlace(place);
                      }}
                      className="px-3 py-1.5 rounded-full bg-[#1F1F1F] text-[#E6E6E6] hover:bg-[#D6D6D6] hover:text-[#121212] text-[11px] font-bold cursor-pointer whitespace-nowrap"
                    >
                      Source
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectDestination(place);
                        onFocusPlace(place);
                      }}
                      className="px-3 py-1.5 rounded-full bg-[#1F1F1F] text-[#E6E6E6] hover:bg-[#D6D6D6] hover:text-[#121212] text-[11px] font-bold cursor-pointer whitespace-nowrap"
                    >
                      Dest
                    </button>
                    <button
                      type="button"
                      onClick={() => onPlaceFloodAtLocation(place)}
                      className="px-3 py-1.5 rounded-full bg-[#1F1F1F] text-[#FF5A4F] hover:bg-[#FF5A4F] hover:text-[#121212] text-[11px] font-bold cursor-pointer whitespace-nowrap"
                    >
                      Flood
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Right: Source & Destination Selector + OSRM Route Output */}
        <div className="xl:col-span-6 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="custom-route-source" className="block text-xs font-bold text-[#E6E6E6] mb-1.5">
                Source (A)
              </label>
              <select
                id="custom-route-source"
                value={sourcePlace?.id ?? ''}
                onChange={(e) => handlePresetChange('source', e.target.value)}
                className="w-full rounded-[16px] bg-[#121212] border border-[#333333] px-3.5 py-2.5 text-xs text-[#E6E6E6]"
              >
                <option value="">Choose source or search...</option>
                {sourcePlace && !presetPlaces.some((p) => p.id === sourcePlace.id) && (
                  <option value={sourcePlace.id}>{sourcePlace.shortName} (Searched)</option>
                )}
                {presetPlaces.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.shortName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="custom-route-dest" className="block text-xs font-bold text-[#E6E6E6] mb-1.5">
                Destination (B)
              </label>
              <select
                id="custom-route-dest"
                value={destinationPlace?.id ?? ''}
                onChange={(e) => handlePresetChange('destination', e.target.value)}
                className="w-full rounded-[16px] bg-[#121212] border border-[#333333] px-3.5 py-2.5 text-xs text-[#E6E6E6]"
              >
                <option value="">Choose destination or search...</option>
                {destinationPlace && !presetPlaces.some((p) => p.id === destinationPlace.id) && (
                  <option value={destinationPlace.id}>{destinationPlace.shortName} (Searched)</option>
                )}
                {presetPlaces.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.shortName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={avoidFloodsOnCustomRoute}
              onClick={onToggleAvoidFloods}
              className={`px-4 py-2 rounded-full text-xs font-bold transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                avoidFloodsOnCustomRoute
                  ? 'bg-[#D6D6D6] text-[#121212]'
                  : 'bg-[#121212] text-[#9E9E9E] border border-[#333333]'
              }`}
            >
              Avoid active floods: {avoidFloodsOnCustomRoute ? 'ON' : 'OFF'}
            </button>

            <div className="flex items-center gap-2">
              {customRoutePlan && (
                <button
                  type="button"
                  onClick={onClearCustomRoute}
                  aria-label="Clear custom route"
                  className="px-3.5 py-2 rounded-full bg-[#121212] border border-[#333333] text-xs font-bold text-[#E6E6E6] hover:bg-[#2A2A2A] cursor-pointer flex items-center gap-1 whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" aria-hidden={true} />
                  Clear
                </button>
              )}

              <button
                type="button"
                disabled={!sourcePlace || !destinationPlace || isCalculatingCustomRoute}
                onClick={onCalculateCustomRoute}
                className="px-5 py-2 rounded-full bg-[#D6D6D6] text-[#121212] text-xs font-extrabold hover:bg-[#E6E6E6] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
              >
                <Navigation className="w-3.5 h-3.5" aria-hidden={true} />
                {isCalculatingCustomRoute ? 'Routing...' : 'Find road route'}
              </button>
            </div>
          </div>

          {customRouteError && (
            <p role="alert" className="text-xs font-bold text-[#FF5A4F]">
              {customRouteError}
            </p>
          )}

          {customRoutePlan && (
            <div className="rounded-[24px] bg-[#D6D6D6] text-[#121212] p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-xs font-extrabold truncate">
                  {customRoutePlan.sourcePlace.shortName} →{' '}
                  {customRoutePlan.destinationPlace.shortName}
                </p>
                <p className="text-[11px] text-[#2B2B2B] mt-0.5">
                  {customRoutePlan.route.label} ·{' '}
                  {customRoutePlan.route.source === 'osrm'
                    ? 'OSRM road network (no live traffic)'
                    : 'Corridor fallback'}
                </p>
                {customRoutePlan.warningNote && (
                  <p className="text-[11px] font-bold text-[#9A1B14] mt-1">
                    {customRoutePlan.warningNote}
                  </p>
                )}
              </div>

              <div className="flex items-baseline gap-5 shrink-0">
                <div>
                  <div className="text-[10px] font-bold text-[#333333]">Distance</div>
                  <div className="text-2xl font-extrabold tabular-nums">
                    {(customRoutePlan.route.distanceMeters / 1000).toFixed(1)} km
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold text-[#333333]">Est. Time</div>
                  <div className="text-2xl font-extrabold tabular-nums">
                    {Math.max(1, Math.round(customRoutePlan.route.durationSeconds / 60))} min
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
