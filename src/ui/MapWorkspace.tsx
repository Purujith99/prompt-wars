import type {
  CustomRoutePlan,
  FloodZone,
  GeocodedPlace,
  LatLng,
  ReliefCamp,
  RerouteHighlight,
  Supplier,
  SupplyRequest,
  Vehicle,
  WeatherReport,
} from '../data/types.ts';
import { ITEM_LABELS } from '../data/hyderabad.ts';
import type { WeatherScenarioMode } from '../services/weatherService.ts';
import { HyderabadMap } from './HyderabadMap.tsx';
import { LocationRoutePanel } from './LocationRoutePanel.tsx';
import { Pause, Play, RotateCcw, AlertTriangle, CloudRain, RefreshCw, Trash2 } from 'lucide-react';

interface MapWorkspaceProps {
  suppliers: Supplier[];
  camps: ReliefCamp[];
  vehicles: Vehicle[];
  requests: SupplyRequest[];
  floodZones: FloodZone[];
  latestReroute: RerouteHighlight | null;
  weather: WeatherReport | null;
  weatherMode: WeatherScenarioMode;
  isRefreshingWeather: boolean;
  floodPlacementMode: boolean;
  selectedVehicleId: string | null;
  isPlaying: boolean;
  speedMultiplier: 1 | 2 | 4;
  isReplanning: boolean;
  userLocation: GeocodedPlace | null;
  isLocatingUser: boolean;
  locationError: string | null;
  searchedLocation: GeocodedPlace | null;
  sourcePlace: GeocodedPlace | null;
  destinationPlace: GeocodedPlace | null;
  customRoutePlan: CustomRoutePlan | null;
  isCalculatingCustomRoute: boolean;
  customRouteError: string | null;
  avoidFloodsOnCustomRoute: boolean;
  focusTarget: { center: LatLng; zoom?: number; key: number } | null;
  onToggleFloodPlacementMode: () => void;
  onFloodActiveRoute: () => void;
  onClearAllFloods: () => void;
  onMapClickPlaceOrRemoveFlood: (coord: LatLng) => void;
  onRemoveFloodZone: (floodId: string) => void;
  onSelectVehicle: (vehicleId: string) => void;
  onTogglePlay: () => void;
  onChangeSpeed: (speed: 1 | 2 | 4) => void;
  onResetSimulation: () => void;
  onLocateUser: () => void;
  onFocusPlace: (place: GeocodedPlace) => void;
  onSelectSource: (place: GeocodedPlace | null) => void;
  onSelectDestination: (place: GeocodedPlace | null) => void;
  onToggleAvoidFloods: () => void;
  onCalculateCustomRoute: () => void;
  onClearCustomRoute: () => void;
  onPlaceFloodAtLocation: (place: GeocodedPlace) => void;
  onRefreshWeather: () => void;
  onChangeWeatherMode: (mode: WeatherScenarioMode) => void;
}

function formatEta(etaSeconds: number | null): string {
  if (etaSeconds === null) return 'Standby';
  const mins = Math.max(1, Math.round(etaSeconds / 60));
  return `${mins} min`;
}

function formatClock(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '--:--:--';
  }
}

function formatVehicleStatus(status: Vehicle['status']): string {
  switch (status) {
    case 'idle':
      return 'Idle at depot';
    case 'en_route_to_supplier':
      return 'En route to supplier';
    case 'en_route_to_camp':
      return 'Delivering to camp';
  }
}

export function MapWorkspace({
  suppliers,
  camps,
  vehicles,
  requests,
  floodZones,
  latestReroute,
  weather,
  weatherMode,
  isRefreshingWeather,
  floodPlacementMode,
  selectedVehicleId,
  isPlaying,
  speedMultiplier,
  isReplanning,
  userLocation,
  isLocatingUser,
  locationError,
  searchedLocation,
  sourcePlace,
  destinationPlace,
  customRoutePlan,
  isCalculatingCustomRoute,
  customRouteError,
  avoidFloodsOnCustomRoute,
  focusTarget,
  onToggleFloodPlacementMode,
  onFloodActiveRoute,
  onClearAllFloods,
  onMapClickPlaceOrRemoveFlood,
  onRemoveFloodZone,
  onSelectVehicle,
  onTogglePlay,
  onChangeSpeed,
  onResetSimulation,
  onLocateUser,
  onFocusPlace,
  onSelectSource,
  onSelectDestination,
  onToggleAvoidFloods,
  onCalculateCustomRoute,
  onClearCustomRoute,
  onPlaceFloodAtLocation,
  onRefreshWeather,
  onChangeWeatherMode,
}: MapWorkspaceProps) {
  const activeVehiclesCount = vehicles.filter((v) => v.status !== 'idle').length;
  const pendingCount = requests.filter((r) => r.status === 'pending').length;
  const deliveredCount = requests.filter((r) => r.status === 'delivered').length;
  const hasActiveVehicle = activeVehiclesCount > 0;

  return (
    <section
      id="panel-map"
      role="tabpanel"
      aria-labelledby="tab-desktop-map"
      className="space-y-6"
    >
      {/* Top KPI Cards — 56-64px weight 800, 32px corners, high-contrast active/inactive states */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div
          className={`rounded-[32px] p-6 transition-colors duration-150 ${
            activeVehiclesCount > 0
              ? 'bg-[#D6D6D6] text-[#121212]'
              : 'bg-[#1F1F1F] text-[#E6E6E6]'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold">
            <span>Active Vehicles</span>
            <span className={activeVehiclesCount > 0 ? 'text-[#333333]' : 'text-[#9E9E9E]'}>
              Simulated GPS
            </span>
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span className="kpi-number text-[56px] xl:text-[64px]">{activeVehiclesCount}</span>
            <span
              className={`text-lg font-bold tabular-nums ${
                activeVehiclesCount > 0 ? 'text-[#333333]' : 'text-[#9E9E9E]'
              }`}
            >
              / {vehicles.length}
            </span>
          </div>
          <p
            className={`mt-3 text-xs ${
              activeVehiclesCount > 0 ? 'text-[#2B2B2B]' : 'text-[#9E9E9E]'
            }`}
          >
            {deliveredCount} delivered · {pendingCount} pending
          </p>
        </div>

        <div className="rounded-[32px] p-6 bg-[#1F1F1F] text-[#E6E6E6]">
          <div className="flex items-center justify-between text-xs font-semibold">
            <span>Active Flood Zones</span>
            <span className={floodZones.length > 0 ? 'text-[#FF5A4F]' : 'text-[#9E9E9E]'}>
              {floodZones.length > 0 ? 'Hazard active' : 'Corridors clear'}
            </span>
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span
              className={`kpi-number text-[56px] xl:text-[64px] ${
                floodZones.length > 0 ? 'text-[#FF5A4F]' : 'text-[#E6E6E6]'
              }`}
            >
              {floodZones.length}
            </span>
            <span className="text-sm font-semibold text-[#9E9E9E]">zones</span>
          </div>
          <p className="mt-3 text-xs text-[#9E9E9E]">
            {floodZones.length > 0
              ? 'Click any red circle on map to clear'
              : 'Place on map or block an active route'}
          </p>
        </div>

        <div className="rounded-[32px] p-6 bg-[#1F1F1F] text-[#E6E6E6]">
          <div className="flex items-center justify-between text-xs font-semibold gap-2">
            <span className="flex items-center gap-1.5">
              <CloudRain className="w-4 h-4 text-[#9E9E9E]" aria-hidden={true} />
              Hyderabad Weather
            </span>
            <div className="flex items-center gap-2">
              <span
                className={`font-bold ${
                  weather?.riskLevel === 'Severe' || weather?.riskLevel === 'High'
                    ? 'text-[#FF5A4F]'
                    : 'text-[#9E9E9E]'
                }`}
              >
                {weather ? `${weather.riskLevel} risk` : 'Loading'}
              </span>
              <button
                type="button"
                onClick={onRefreshWeather}
                disabled={isRefreshingWeather}
                aria-label="Refresh Hyderabad weather forecast"
                title="Refresh weather forecast"
                className="p-1 rounded-full text-[#9E9E9E] hover:text-[#E6E6E6] hover:bg-[#2A2A2A] disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isRefreshingWeather ? 'animate-spin' : ''}`}
                  aria-hidden={true}
                />
              </button>
            </div>
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1">
              <span className="kpi-number text-[44px] xl:text-[52px]">
                {weather ? weather.temperatureC.toFixed(1) : '--'}
              </span>
              <span className="text-sm font-semibold text-[#9E9E9E]">°C</span>
            </div>
            <span className="text-xs font-bold text-[#E6E6E6] text-right">
              {weather ? weather.condition : 'Fetching...'}
            </span>
          </div>
          {weather ? (
            <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[#9E9E9E]">Humidity</span>
                <span className="font-bold tabular-nums text-[#E6E6E6]">
                  {weather.humidityPercent}%
                </span>
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[#9E9E9E]">Wind</span>
                <span className="font-bold tabular-nums text-[#E6E6E6]">
                  {weather.windKph} km/h
                </span>
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[#9E9E9E]">Rain</span>
                <span className="font-bold tabular-nums text-[#E6E6E6]">
                  {weather.rainMmPerHour.toFixed(1)} mm/h
                </span>
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="text-[#9E9E9E]">Next 6h</span>
                <span className="font-bold tabular-nums text-[#E6E6E6]">
                  {weather.maxPrecipProbability}%
                </span>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-xs text-[#9E9E9E]">Fetching live Open-Meteo telemetry</p>
          )}
          <div className="mt-3 flex items-center gap-1.5" role="group" aria-label="Weather forecast mode">
            {(
              [
                { id: 'live', label: 'Live' },
                { id: 'moderate_rain', label: 'Mod Rain' },
                { id: 'monsoon', label: 'Monsoon' },
              ] as const
            ).map((opt) => {
              const active = weatherMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeWeatherMode(opt.id)}
                  aria-pressed={active}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors duration-150 cursor-pointer ${
                    active
                      ? 'bg-[#D6D6D6] text-[#121212]'
                      : 'bg-[#121212] text-[#9E9E9E] border border-[#2E2E2E] hover:text-[#E6E6E6]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div
          className={`rounded-[32px] p-6 transition-colors duration-150 ${
            latestReroute ? 'bg-[#D6D6D6] text-[#121212]' : 'bg-[#1F1F1F] text-[#E6E6E6]'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold">
            <span>Latest Reroute ETA</span>
            <span className={latestReroute ? 'text-[#333333]' : 'text-[#9E9E9E]'}>
              {latestReroute ? latestReroute.vehicleName : 'No detours yet'}
            </span>
          </div>
          <div className="mt-4 flex items-baseline gap-2">
            <span className="kpi-number text-[56px] xl:text-[64px]">
              {latestReroute ? Math.max(1, Math.round(latestReroute.newDurationSeconds / 60)) : '0'}
            </span>
            <span
              className={`text-sm font-bold ${
                latestReroute ? 'text-[#2B2B2B]' : 'text-[#9E9E9E]'
              }`}
            >
              min
            </span>
          </div>
          <p
            className={`mt-3 text-xs truncate ${
              latestReroute ? 'text-[#2B2B2B]' : 'text-[#9E9E9E]'
            }`}
          >
            {latestReroute
              ? `Was ${Math.max(1, Math.round(latestReroute.oldDurationSeconds / 60))} min · Dashed vs solid shown`
              : 'Trigger a flood to compare old vs new path'}
          </p>
        </div>
      </div>

      {/* Simulation & Flood Controls Bar */}
      <div className="rounded-[32px] bg-[#1F1F1F] p-4 sm:p-5 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            aria-pressed={floodPlacementMode}
            onClick={onToggleFloodPlacementMode}
            className={`px-5 py-2.5 rounded-full text-xs sm:text-sm font-bold transition-colors duration-150 cursor-pointer whitespace-nowrap ${
              floodPlacementMode
                ? 'bg-[#FF5A4F] text-[#121212]'
                : 'bg-[#121212] text-[#E6E6E6] border border-[#333333] hover:bg-[#2A2A2A]'
            }`}
          >
            {floodPlacementMode ? 'Simulate flood: Click map (ON)' : 'Simulate flood on map'}
          </button>

          <button
            type="button"
            disabled={!hasActiveVehicle || isReplanning}
            onClick={onFloodActiveRoute}
            className="px-5 py-2.5 rounded-full text-xs sm:text-sm font-bold bg-[#FF5A4F] text-[#121212] hover:bg-[#ff7269] disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-150 cursor-pointer whitespace-nowrap flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden={true} />
            Flood active route
          </button>

          {floodZones.length > 0 && (
            <button
              type="button"
              onClick={onClearAllFloods}
              className="px-4 py-2.5 rounded-full text-xs sm:text-sm font-semibold bg-[#121212] text-[#E6E6E6] border border-[#333333] hover:bg-[#2A2A2A] transition-colors duration-150 cursor-pointer whitespace-nowrap flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden={true} />
              Clear floods ({floodZones.length})
            </button>
          )}
        </div>

        {/* Playback Pill Controls */}
        <div className="flex flex-wrap items-center gap-2" aria-label="Simulation playback controls">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause simulation' : 'Play simulation'}
            className={`px-4 py-2.5 rounded-full text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-colors duration-150 cursor-pointer whitespace-nowrap ${
              isPlaying
                ? 'bg-[#D6D6D6] text-[#121212]'
                : 'bg-[#121212] text-[#E6E6E6] border border-[#333333]'
            }`}
          >
            {isPlaying ? (
              <>
                <Pause className="w-4 h-4" aria-hidden={true} />
                Pause
              </>
            ) : (
              <>
                <Play className="w-4 h-4" aria-hidden={true} />
                Play
              </>
            )}
          </button>

          <div
            role="group"
            aria-label="Simulation speed"
            className="inline-flex items-center bg-[#121212] rounded-full p-1 border border-[#2B2B2B]"
          >
            {([1, 2, 4] as const).map((spd) => (
              <button
                key={spd}
                type="button"
                aria-pressed={speedMultiplier === spd}
                onClick={() => onChangeSpeed(spd)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold tabular-nums transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                  speedMultiplier === spd
                    ? 'bg-[#D6D6D6] text-[#121212]'
                    : 'text-[#9E9E9E] hover:text-[#E6E6E6]'
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onResetSimulation}
            className="px-4 py-2.5 rounded-full text-xs sm:text-sm font-semibold bg-[#121212] text-[#E6E6E6] border border-[#333333] hover:bg-[#2A2A2A] transition-colors duration-150 cursor-pointer whitespace-nowrap flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden={true} />
            Reset
          </button>
        </div>
      </div>

      {/* Main Map + Reroute Highlight */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 rounded-[32px] bg-[#1F1F1F] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 pb-3">
            <div>
              <h2 className="text-base font-bold text-[#E6E6E6]">
                Hyderabad Corridor Operations
              </h2>
              <p className="text-xs text-[#9E9E9E]">
                {floodPlacementMode
                  ? 'Flood placement mode active — click anywhere on the map to place a 1.3 km flood zone, or click an existing red zone to remove it.'
                  : 'OpenStreetMap basemap with OSRM road routes; black-highlighted white lines show active safe paths and dashed lines show previous invalidated routes.'}
              </p>
            </div>
            {isReplanning && (
              <span className="text-xs font-bold text-[#FF5A4F]">Recalculating safe routes...</span>
            )}
          </div>

          <HyderabadMap
            suppliers={suppliers}
            camps={camps}
            vehicles={vehicles}
            floodZones={floodZones}
            latestReroute={latestReroute}
            floodPlacementMode={floodPlacementMode}
            selectedVehicleId={selectedVehicleId}
            userLocation={userLocation}
            searchedLocation={searchedLocation}
            customRoutePlan={customRoutePlan}
            focusTarget={focusTarget}
            onSelectVehicle={onSelectVehicle}
            onMapClickPlaceOrRemoveFlood={onMapClickPlaceOrRemoveFlood}
            onRemoveFloodZone={onRemoveFloodZone}
            onSelectPlaceAsSource={(place) => onSelectSource(place)}
            onSelectPlaceAsDestination={(place) => onSelectDestination(place)}
          />
        </div>

        {/* Right Column: Reroute Highlight Card + Active Flood List */}
        <div className="xl:col-span-4 space-y-4">
          <div
            className={`rounded-[32px] p-6 ${
              latestReroute
                ? 'bg-[#D6D6D6] text-[#121212]'
                : 'bg-[#1F1F1F] text-[#E6E6E6]'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-bold">
              <span>Reroute Decision Highlight</span>
              {latestReroute && (
                <span className="tabular-nums text-[#2B2B2B]">
                  {formatClock(latestReroute.createdAt)}
                </span>
              )}
            </div>

            {latestReroute ? (
              <div className="mt-4 space-y-4">
                <div>
                  <p className="text-lg font-extrabold tracking-tight">
                    {latestReroute.vehicleName} rerouted safely
                  </p>
                  {latestReroute.switchedSupplierFrom && latestReroute.switchedSupplierTo && (
                    <p className="mt-1 text-xs font-bold text-[#2B2B2B]">
                      Supplier switch: {latestReroute.switchedSupplierFrom} →{' '}
                      {latestReroute.switchedSupplierTo}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#B8B8B8]">
                  <div>
                    <div className="text-[11px] font-semibold text-[#333333]">Old route (dashed)</div>
                    <div className="mt-1 text-2xl font-extrabold tabular-nums">
                      {Math.max(1, Math.round(latestReroute.oldDurationSeconds / 60))} min
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-[#333333]">New route (solid)</div>
                    <div className="mt-1 text-2xl font-extrabold tabular-nums">
                      {Math.max(1, Math.round(latestReroute.newDurationSeconds / 60))} min
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#B8B8B8] space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-[#333333]">
                    Deterministic Reason
                  </div>
                  <p className="text-xs leading-relaxed text-[#121212]">{latestReroute.reason}</p>
                </div>

                {latestReroute.aiExplanation && (
                  <div className="pt-3 border-t border-[#B8B8B8] space-y-1.5">
                    <div className="text-[11px] font-bold text-[#333333]">
                      Dispatch Summary ({latestReroute.explanationSource === 'gemini' ? 'Gemini' : 'System fallback'})
                    </div>
                    <p className="text-xs leading-relaxed text-[#1F1F1F]">
                      {latestReroute.aiExplanation}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                <p className="text-sm font-semibold text-[#E6E6E6]">
                  Ready to demonstrate live rerouting
                </p>
                <p className="text-xs leading-relaxed text-[#9E9E9E]">
                  Press <strong className="text-[#E6E6E6]">Flood active route</strong> above or drop a stock level before pickup in the Stock tab. The invalidated route will appear dashed while the safe OSRM detour renders black-highlighted white.
                </p>
              </div>
            )}
          </div>

          {/* Active Flood Zones List (Keyboard Accessible Removal) */}
          <div className="rounded-[32px] bg-[#1F1F1F] p-6">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#E6E6E6]">Active Flood Zones</h3>
              <span className="text-xs font-bold tabular-nums text-[#9E9E9E]">
                {floodZones.length} active
              </span>
            </div>

            {floodZones.length === 0 ? (
              <p className="mt-3 text-xs text-[#9E9E9E]">
                No simulated flood zones placed. All arterial corridors are currently open.
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-[#2C2C2C]">
                {floodZones.map((zone) => (
                  <li key={zone.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#FF5A4F] truncate">{zone.label}</p>
                      <p className="text-[11px] text-[#9E9E9E] tabular-nums">
                        Radius {(zone.radiusMeters / 1000).toFixed(1)} km ·{' '}
                        {zone.center.lat.toFixed(3)}, {zone.center.lng.toFixed(3)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveFloodZone(zone.id)}
                      aria-label={`Remove flood zone ${zone.label}`}
                      className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-[#121212] text-[#E6E6E6] border border-[#333333] hover:bg-[#2B2B2B] cursor-pointer whitespace-nowrap"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* Nominatim Search, Current Location & OSRM Source-Destination Route Explorer */}
      <LocationRoutePanel
        suppliers={suppliers}
        camps={camps}
        userLocation={userLocation}
        isLocatingUser={isLocatingUser}
        locationError={locationError}
        sourcePlace={sourcePlace}
        destinationPlace={destinationPlace}
        customRoutePlan={customRoutePlan}
        isCalculatingCustomRoute={isCalculatingCustomRoute}
        customRouteError={customRouteError}
        avoidFloodsOnCustomRoute={avoidFloodsOnCustomRoute}
        onLocateUser={onLocateUser}
        onFocusPlace={onFocusPlace}
        onSelectSource={onSelectSource}
        onSelectDestination={onSelectDestination}
        onToggleAvoidFloods={onToggleAvoidFloods}
        onCalculateCustomRoute={onCalculateCustomRoute}
        onClearCustomRoute={onClearCustomRoute}
        onPlaceFloodAtLocation={onPlaceFloodAtLocation}
      />

      {/* Fleet Telemetry Strip — Vehicle Tracking (Simulated GPS) */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <h2 className="text-base font-bold text-[#E6E6E6]">Fleet Tracking</h2>
          <p className="text-xs text-[#9E9E9E]">
            All coordinates labeled Simulated GPS · Isolated in LocationService for driver-phone swap
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {vehicles.map((veh) => {
            const isActiveCard = selectedVehicleId === veh.id;
            const assignedReq = requests.find((r) => r.id === veh.assignedRequestId);
            const assignedSup = suppliers.find((s) => s.id === veh.assignedSupplierId);
            const assignedCamp = camps.find((c) => c.id === veh.assignedCampId);

            return (
              <button
                key={veh.id}
                type="button"
                aria-pressed={isActiveCard}
                onClick={() => onSelectVehicle(veh.id)}
                className={`text-left rounded-[32px] p-6 transition-colors duration-150 cursor-pointer ${
                  isActiveCard
                    ? 'bg-[#D6D6D6] text-[#121212]'
                    : 'bg-[#1F1F1F] text-[#E6E6E6] hover:bg-[#262626]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-base font-extrabold">{veh.name}</span>
                  <span
                    className={`text-[11px] font-bold ${
                      isActiveCard ? 'text-[#2B2B2B]' : 'text-[#9E9E9E]'
                    }`}
                  >
                    {veh.telemetry.sourceLabel}
                  </span>
                </div>

                <div className="mt-3 flex items-baseline justify-between gap-2">
                  <span className="text-sm font-bold">{formatVehicleStatus(veh.status)}</span>
                  <span className="text-2xl font-extrabold tabular-nums">
                    {formatEta(veh.telemetry.etaSeconds)}
                  </span>
                </div>

                <div
                  className={`mt-4 pt-3 border-t text-xs space-y-1.5 ${
                    isActiveCard
                      ? 'border-[#B8B8B8] text-[#222222]'
                      : 'border-[#2E2E2E] text-[#9E9E9E]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span>Current area</span>
                    <span
                      className={`font-bold ${
                        isActiveCard ? 'text-[#121212]' : 'text-[#E6E6E6]'
                      }`}
                    >
                      {veh.telemetry.currentArea}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Last updated</span>
                    <span className="tabular-nums font-medium">
                      {formatClock(veh.telemetry.lastUpdated)}
                    </span>
                  </div>
                  {assignedReq && (
                    <div className="pt-1 text-[11px] truncate">
                      {assignedReq.quantity} {ITEM_LABELS[assignedReq.item]} ·{' '}
                      {assignedSup?.name ?? '—'} → {assignedCamp?.name ?? '—'}
                    </div>
                  )}
                  {veh.rerouteReason && (
                    <div
                      className={`pt-1 text-[11px] font-bold truncate ${
                        isActiveCard ? 'text-[#9A1B14]' : 'text-[#FF5A4F]'
                      }`}
                    >
                      Rerouted · Old path dashed
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
