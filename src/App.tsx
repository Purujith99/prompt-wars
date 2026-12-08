import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CustomRoutePlan,
  DashboardTab,
  FloodZone,
  GeocodedPlace,
  ItemId,
  LatLng,
  RerouteHighlight,
  SimulationState,
  SupplyRequest,
  UrgencyLevel,
} from './data/types.ts';
import {
  ITEM_LABELS,
  createInitialCamps,
  createInitialSuppliers,
  createInitialVehicles,
  createSeedRequests,
} from './data/hyderabad.ts';
import {
  advanceSimulationStep,
  assignPendingRequests,
  replanForFloodZones,
  replanForStockChange,
} from './agents/coordinatorAgent.ts';
import { findFastestSafeRoute } from './agents/routeAgent.ts';
import { evaluateWeatherConditions } from './agents/weatherAgent.ts';
import {
  haversineMeters,
  interpolateAlongPath,
  resolveHyderabadArea,
} from './services/geometry.ts';
import { reverseGeocodeCoordinate } from './services/geocodingService.ts';
import { defaultLocationService } from './services/locationService.ts';
import { defaultRouteProvider } from './services/routingService.ts';
import {
  createSimulatedWeatherObservation,
  fetchHyderabadWeather,
  type WeatherScenarioMode,
} from './services/weatherService.ts';
import {
  requestCompetingRequestsAdvice,
  requestDispatchExplanation,
} from './services/geminiAdvisorService.ts';
import { NavigationRail } from './ui/NavigationRail.tsx';
import { MapWorkspace } from './ui/MapWorkspace.tsx';
import { RequestsView } from './ui/RequestsView.tsx';
import { StockView } from './ui/StockView.tsx';
import { AgentsView } from './ui/AgentsView.tsx';

function createBaseState(nowIso = new Date().toISOString()): SimulationState {
  return {
    suppliers: createInitialSuppliers(),
    camps: createInitialCamps(),
    vehicles: createInitialVehicles(nowIso),
    requests: createSeedRequests(nowIso),
    floodZones: [],
    logs: [],
    latestReroute: null,
    weather: null,
    priorityAdvisory: null,
    lastAnnouncement: 'Initializing Hyderabad relief dispatch...',
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<DashboardTab>('map');
  const [simState, setSimState] = useState<SimulationState>(() => createBaseState());
  const [floodPlacementMode, setFloodPlacementMode] = useState(false);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>('veh-1');
  const [isPlaying, setIsPlaying] = useState(true);
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 2 | 4>(2);
  const [isReplanning, setIsReplanning] = useState(false);
  const [isRefreshingWeather, setIsRefreshingWeather] = useState(false);
  const [weatherMode, setWeatherMode] = useState<WeatherScenarioMode>('live');
  const [isLoadingAdvice, setIsLoadingAdvice] = useState(false);

  // Location search, current browser GPS, and custom OSRM route explorer state
  const [userLocation, setUserLocation] = useState<GeocodedPlace | null>(null);
  const [isLocatingUser, setIsLocatingUser] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [searchedLocation, setSearchedLocation] = useState<GeocodedPlace | null>(null);
  const [sourcePlace, setSourcePlace] = useState<GeocodedPlace | null>(null);
  const [destinationPlace, setDestinationPlace] = useState<GeocodedPlace | null>(null);
  const [customRoutePlan, setCustomRoutePlan] = useState<CustomRoutePlan | null>(null);
  const [isCalculatingCustomRoute, setIsCalculatingCustomRoute] = useState(false);
  const [customRouteError, setCustomRouteError] = useState<string | null>(null);
  const [avoidFloodsOnCustomRoute, setAvoidFloodsOnCustomRoute] = useState(true);
  const [focusTarget, setFocusTarget] = useState<{
    center: LatLng;
    zoom?: number;
    key: number;
  } | null>(null);

  const stateRef = useRef<SimulationState>(simState);
  stateRef.current = simState;

  const busyRef = useRef<boolean>(false);

  const enrichRerouteWithGemini = useCallback(
    async (reroute: RerouteHighlight, snapshot: SimulationState) => {
      const req = snapshot.requests.find((r) => r.id === reroute.requestId);
      const camp = snapshot.camps.find((c) => c.id === req?.campId);
      const supplier = snapshot.suppliers.find((s) => s.id === req?.assignedSupplierId);

      const result = await requestDispatchExplanation({
        eventType: reroute.switchedSupplierTo ? 'supplier-switch-reroute' : 'flood-reroute',
        vehicleName: reroute.vehicleName,
        item: req ? ITEM_LABELS[req.item] : 'supplies',
        quantity: req?.quantity ?? 0,
        campName: camp?.name ?? 'Relief Camp',
        supplierName: supplier?.name ?? 'Supplier',
        reason: reroute.reason,
        oldDurationSec: reroute.oldDurationSeconds,
        newDurationSec: reroute.newDurationSeconds,
        floodCount: snapshot.floodZones.length,
      });

      setSimState((prev) => {
        if (!prev.latestReroute || prev.latestReroute.id !== reroute.id) return prev;
        return {
          ...prev,
          latestReroute: {
            ...prev.latestReroute,
            aiExplanation: result.explanation,
            explanationSource: result.source,
          },
        };
      });
    },
    [],
  );

  const refreshPriorityAdvice = useCallback(async (snapshot?: SimulationState) => {
    const current = snapshot ?? stateRef.current;
    const competing = current.requests.filter(
      (r) => r.status !== 'delivered' && (r.urgency === 'critical' || r.urgency === 'high'),
    );
    if (competing.length < 2) return;

    setIsLoadingAdvice(true);
    try {
      const campNames: Record<string, string> = {};
      for (const camp of current.camps) {
        campNames[camp.id] = camp.name;
      }
      const idleCount = current.vehicles.filter((v) => v.status === 'idle').length;
      const result = await requestCompetingRequestsAdvice(
        competing,
        campNames,
        idleCount,
        current.floodZones.length,
      );
      setSimState((prev) => ({
        ...prev,
        priorityAdvisory: {
          advice: result.advice,
          source: result.source,
          updatedAt: new Date().toISOString(),
          requestIds: competing.map((r) => r.id),
        },
      }));
    } finally {
      setIsLoadingAdvice(false);
    }
  }, []);

  const refreshWeather = useCallback(
    async (force = false, modeOverride?: WeatherScenarioMode) => {
      const targetMode = modeOverride ?? weatherMode;
      setIsRefreshingWeather(true);
      try {
        const raw =
          targetMode === 'live'
            ? await fetchHyderabadWeather(force)
            : createSimulatedWeatherObservation(targetMode);
        const nowIso = new Date().toISOString();
        setSimState((prev) => {
          const evaluated = evaluateWeatherConditions(raw, prev.floodZones, nowIso);
          return {
            ...prev,
            weather: evaluated.report,
            logs: [evaluated.log, ...prev.logs].slice(0, 120),
          };
        });
      } finally {
        setIsRefreshingWeather(false);
      }
    },
    [weatherMode],
  );

  const handleChangeWeatherMode = useCallback(
    (nextMode: WeatherScenarioMode) => {
      setWeatherMode(nextMode);
      void refreshWeather(true, nextMode);
    },
    [refreshWeather],
  );

  const initializeScenario = useCallback(async () => {
    busyRef.current = true;
    setIsReplanning(true);
    try {
      const nowIso = new Date().toISOString();
      const base = createBaseState(nowIso);
      const dispatched = await assignPendingRequests(
        base,
        defaultRouteProvider,
        defaultLocationService,
        nowIso,
      );
      const moving = await advanceSimulationStep(
        dispatched,
        90,
        defaultRouteProvider,
        defaultLocationService,
        nowIso,
      );
      setSimState((prev) => ({
        ...moving,
        weather: prev.weather
          ? evaluateWeatherConditions(prev.weather, moving.floodZones, nowIso).report
          : null,
      }));
      const firstActive = moving.vehicles.find((v) => v.status !== 'idle');
      if (firstActive) {
        setSelectedVehicleId(firstActive.id);
      }
      void refreshPriorityAdvice(moving);
    } finally {
      busyRef.current = false;
      setIsReplanning(false);
    }
  }, [refreshPriorityAdvice]);

  useEffect(() => {
    void initializeScenario();
    void refreshWeather();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (weatherMode !== 'live') return;
    const timer = window.setInterval(() => {
      void refreshWeather(false, 'live');
    }, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [weatherMode, refreshWeather]);

  // Auto-run simulation tick loop (controlled by Play/Pause and 1x/2x/4x speed)
  useEffect(() => {
    if (!isPlaying) return;

    const timer = window.setInterval(() => {
      if (busyRef.current) return;
      const current = stateRef.current;
      const hasMoving = current.vehicles.some((v) => v.status !== 'idle');
      if (!hasMoving) return;

      busyRef.current = true;
      const elapsedSimSeconds = 22 * speedMultiplier;
      void advanceSimulationStep(
        current,
        elapsedSimSeconds,
        defaultRouteProvider,
        defaultLocationService,
        new Date().toISOString(),
      )
        .then((nextState) => {
          setSimState((prev) => ({
            ...nextState,
            weather: prev.weather,
            priorityAdvisory: prev.priorityAdvisory,
            latestReroute: nextState.latestReroute ?? prev.latestReroute,
          }));
        })
        .finally(() => {
          busyRef.current = false;
        });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [isPlaying, speedMultiplier]);

  const applyFloodZoneUpdate = useCallback(
    async (nextZones: FloodZone[]) => {
      busyRef.current = true;
      setIsReplanning(true);
      try {
        const nowIso = new Date().toISOString();
        const { state: nextState, reroutes } = await replanForFloodZones(
          stateRef.current,
          nextZones,
          defaultRouteProvider,
          defaultLocationService,
          nowIso,
        );

        let updatedWeather = nextState.weather;
        let weatherLogs = nextState.logs;
        if (nextState.weather) {
          const reeval = evaluateWeatherConditions(nextState.weather, nextZones, nowIso);
          updatedWeather = reeval.report;
          weatherLogs = [reeval.log, ...nextState.logs].slice(0, 120);
        }

        const mergedState: SimulationState = {
          ...nextState,
          weather: updatedWeather,
          logs: weatherLogs,
        };
        setSimState(mergedState);

        if (reroutes.length > 0) {
          setSelectedVehicleId(reroutes[0].vehicleId);
          void enrichRerouteWithGemini(reroutes[0], mergedState);
        }
      } finally {
        busyRef.current = false;
        setIsReplanning(false);
      }
    },
    [enrichRerouteWithGemini],
  );

  const handleMapClickPlaceOrRemoveFlood = useCallback(
    (coord: LatLng) => {
      const currentZones = stateRef.current.floodZones;
      const clickedExisting = currentZones.find(
        (z) => haversineMeters(coord, z.center) <= z.radiusMeters,
      );

      if (clickedExisting) {
        void applyFloodZoneUpdate(currentZones.filter((z) => z.id !== clickedExisting.id));
        return;
      }

      const area = resolveHyderabadArea(coord);
      const newZone: FloodZone = {
        id: `flood-${Date.now()}`,
        label: `${area} Flood`,
        center: coord,
        radiusMeters: 1300,
        createdAt: new Date().toISOString(),
        source: 'map-click',
      };
      void applyFloodZoneUpdate([...currentZones, newZone]);
    },
    [applyFloodZoneUpdate],
  );

  const handleRemoveFloodZone = useCallback(
    (floodId: string) => {
      const nextZones = stateRef.current.floodZones.filter((z) => z.id !== floodId);
      void applyFloodZoneUpdate(nextZones);
    },
    [applyFloodZoneUpdate],
  );

  const handleFloodActiveRoute = useCallback(() => {
    const current = stateRef.current;
    const preferred = current.vehicles.find(
      (v) => v.id === selectedVehicleId && v.status !== 'idle' && v.activeRoute,
    );
    const target =
      preferred ?? current.vehicles.find((v) => v.status !== 'idle' && v.activeRoute);
    if (!target || !target.activeRoute) return;

    const aheadProgress = Math.min(0.82, Math.max(target.telemetry.progress + 0.35, 0.52));
    const floodCenter = interpolateAlongPath(target.activeRoute.path, aheadProgress);
    const area = resolveHyderabadArea(floodCenter);

    const newZone: FloodZone = {
      id: `flood-route-${Date.now()}`,
      label: `${area} Route Flood`,
      center: floodCenter,
      radiusMeters: 1250,
      createdAt: new Date().toISOString(),
      source: 'active-route-injection',
    };

    void applyFloodZoneUpdate([...current.floodZones, newZone]);
  }, [applyFloodZoneUpdate, selectedVehicleId]);

  const handleLocateUser = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationError('Geolocation is not supported in this browser.');
      return;
    }

    setIsLocatingUser(true);
    setLocationError(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coord: LatLng = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        };

        void reverseGeocodeCoordinate(coord)
          .then((resolved) => {
            const place: GeocodedPlace = {
              ...resolved,
              id: 'user-current-location',
              shortName: `My Location (${resolved.shortName})`,
              source: 'browser-gps',
            };
            setUserLocation(place);
            setFocusTarget({ center: coord, zoom: 13, key: Date.now() });
            setSimState((prev) => ({
              ...prev,
              lastAnnouncement: `Located current position near ${resolved.shortName}.`,
            }));
          })
          .finally(() => {
            setIsLocatingUser(false);
          });
      },
      (err) => {
        setIsLocatingUser(false);
        const msg =
          err.code === err.PERMISSION_DENIED
            ? 'Location permission was denied. Enable browser location access or search Hyderabad places manually.'
            : 'Unable to determine your current location right now.';
        setLocationError(msg);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    );
  }, []);

  const handleFocusPlace = useCallback((place: GeocodedPlace) => {
    setSearchedLocation(place);
    setFocusTarget({ center: { lat: place.lat, lng: place.lng }, zoom: 14, key: Date.now() });
  }, []);

  const handlePlaceFloodAtLocation = useCallback(
    (place: GeocodedPlace) => {
      const newZone: FloodZone = {
        id: `flood-search-${Date.now()}`,
        label: `${place.shortName} Flood`,
        center: { lat: place.lat, lng: place.lng },
        radiusMeters: 1300,
        createdAt: new Date().toISOString(),
        source: 'map-click',
      };
      setFocusTarget({ center: { lat: place.lat, lng: place.lng }, zoom: 13, key: Date.now() });
      void applyFloodZoneUpdate([...stateRef.current.floodZones, newZone]);
    },
    [applyFloodZoneUpdate],
  );

  const handleCalculateCustomRoute = useCallback(async () => {
    if (!sourcePlace || !destinationPlace) {
      setCustomRouteError('Select both a source and destination to calculate a road route.');
      return;
    }

    if (sourcePlace.id === destinationPlace.id) {
      setCustomRouteError('Source and destination must be different locations.');
      return;
    }

    setIsCalculatingCustomRoute(true);
    setCustomRouteError(null);
    try {
      const origin: LatLng = { lat: sourcePlace.lat, lng: sourcePlace.lng };
      const destination: LatLng = { lat: destinationPlace.lat, lng: destinationPlace.lng };
      const zonesToAvoid = avoidFloodsOnCustomRoute ? stateRef.current.floodZones : [];

      const decision = await findFastestSafeRoute(
        origin,
        destination,
        zonesToAvoid,
        defaultRouteProvider,
      );

      if (!decision.route) {
        setCustomRoutePlan(null);
        setCustomRouteError(decision.reason);
        return;
      }

      const plan: CustomRoutePlan = {
        sourcePlace,
        destinationPlace,
        route: decision.route,
        avoidedFloodZones: avoidFloodsOnCustomRoute && zonesToAvoid.length > 0,
        warningNote: decision.usedDetourWaypoint
          ? 'Detour computed around active flood zones.'
          : undefined,
      };
      setCustomRoutePlan(plan);
      setSimState((prev) => ({
        ...prev,
        lastAnnouncement: `Road route ready: ${sourcePlace.shortName} to ${destinationPlace.shortName} (${(decision.route!.distanceMeters / 1000).toFixed(1)} km, ${Math.max(1, Math.round(decision.route!.durationSeconds / 60))} min).`,
      }));
    } catch {
      setCustomRouteError('Unable to compute an OSRM route right now. Please retry.');
    } finally {
      setIsCalculatingCustomRoute(false);
    }
  }, [sourcePlace, destinationPlace, avoidFloodsOnCustomRoute]);

  const handleCreateRequest = useCallback(
    async (params: {
      campId: string;
      item: ItemId;
      quantity: number;
      urgency: UrgencyLevel;
      preferredVehicleId?: string | null;
    }) => {
      busyRef.current = true;
      setIsReplanning(true);
      try {
        const nowIso = new Date().toISOString();
        const newRequest: SupplyRequest = {
          id: `req-${Date.now()}`,
          campId: params.campId,
          item: params.item,
          quantity: params.quantity,
          urgency: params.urgency,
          status: 'pending',
          assignedVehicleId: null,
          assignedSupplierId: null,
          preferredVehicleId: params.preferredVehicleId ?? null,
          stockReserved: false,
          stockDeducted: false,
          createdAt: nowIso,
          updatedAt: nowIso,
          statusNote: 'Submitted — awaiting automated dispatch.',
        };

        const withNewReq: SimulationState = {
          ...stateRef.current,
          requests: [newRequest, ...stateRef.current.requests],
        };

        const dispatched = await assignPendingRequests(
          withNewReq,
          defaultRouteProvider,
          defaultLocationService,
          nowIso,
        );
        setSimState(dispatched);
        if (params.preferredVehicleId) {
          setSelectedVehicleId(params.preferredVehicleId);
        }
        void refreshPriorityAdvice(dispatched);
      } finally {
        busyRef.current = false;
        setIsReplanning(false);
      }
    },
    [refreshPriorityAdvice],
  );

  const handleUpdateStock = useCallback(
    async (supplierId: string, item: ItemId, nextValue: number) => {
      busyRef.current = true;
      setIsReplanning(true);
      try {
        const { state: nextState, reroutes } = await replanForStockChange(
          stateRef.current,
          supplierId,
          item,
          nextValue,
          defaultRouteProvider,
          defaultLocationService,
          new Date().toISOString(),
        );
        setSimState(nextState);
        if (reroutes.length > 0) {
          setSelectedVehicleId(reroutes[0].vehicleId);
          void enrichRerouteWithGemini(reroutes[0], nextState);
        }
      } finally {
        busyRef.current = false;
        setIsReplanning(false);
      }
    },
    [enrichRerouteWithGemini],
  );

  const handleResetSimulation = useCallback(() => {
    setFloodPlacementMode(false);
    setCustomRoutePlan(null);
    setCustomRouteError(null);
    void initializeScenario();
  }, [initializeScenario]);

  const activeVehicles = simState.vehicles.filter((v) => v.status !== 'idle').length;
  const openRequests = simState.requests.filter((r) => r.status !== 'delivered').length;

  return (
    <div className="min-h-screen bg-[#121212] text-[#E6E6E6] flex flex-col lg:flex-row">
      <NavigationRail
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        counts={{
          activeVehicles,
          openRequests,
          floodZones: simState.floodZones.length,
          logs: simState.logs.length,
        }}
      />

      <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 pt-5 pb-24 lg:py-7 max-w-[1440px] w-full mx-auto space-y-5">
        {/* Compact Header + Accessible Live Event Status Banner */}
        <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-1">
          <div className="flex items-baseline gap-3 lg:hidden">
            <h1 className="text-xl font-extrabold tracking-tight text-[#E6E6E6]">Relief Swarm</h1>
            <span className="text-xs text-[#9E9E9E]">Hyderabad</span>
          </div>

          <div
            role="status"
            aria-live="polite"
            className="flex-1 rounded-[24px] bg-[#1F1F1F] px-5 py-3 flex items-center justify-between gap-4 border border-[#2A2A2A]"
          >
            <p className="text-xs sm:text-sm text-[#E6E6E6] leading-snug">
              <span className="font-extrabold mr-2 text-[#9E9E9E]">Live status</span>
              {simState.lastAnnouncement}
            </p>
            <span className="text-[11px] font-bold text-[#9E9E9E] whitespace-nowrap shrink-0">
              {isPlaying ? `${speedMultiplier}x Auto` : 'Paused'}
            </span>
          </div>
        </header>

        {activeTab === 'map' && (
          <MapWorkspace
            suppliers={simState.suppliers}
            camps={simState.camps}
            vehicles={simState.vehicles}
            requests={simState.requests}
            floodZones={simState.floodZones}
            latestReroute={simState.latestReroute}
            weather={simState.weather}
            weatherMode={weatherMode}
            isRefreshingWeather={isRefreshingWeather}
            floodPlacementMode={floodPlacementMode}
            selectedVehicleId={selectedVehicleId}
            isPlaying={isPlaying}
            speedMultiplier={speedMultiplier}
            isReplanning={isReplanning}
            userLocation={userLocation}
            isLocatingUser={isLocatingUser}
            locationError={locationError}
            searchedLocation={searchedLocation}
            sourcePlace={sourcePlace}
            destinationPlace={destinationPlace}
            customRoutePlan={customRoutePlan}
            isCalculatingCustomRoute={isCalculatingCustomRoute}
            customRouteError={customRouteError}
            avoidFloodsOnCustomRoute={avoidFloodsOnCustomRoute}
            focusTarget={focusTarget}
            onToggleFloodPlacementMode={() => setFloodPlacementMode((v) => !v)}
            onFloodActiveRoute={handleFloodActiveRoute}
            onClearAllFloods={() => void applyFloodZoneUpdate([])}
            onMapClickPlaceOrRemoveFlood={handleMapClickPlaceOrRemoveFlood}
            onRemoveFloodZone={handleRemoveFloodZone}
            onSelectVehicle={setSelectedVehicleId}
            onTogglePlay={() => setIsPlaying((p) => !p)}
            onChangeSpeed={setSpeedMultiplier}
            onResetSimulation={handleResetSimulation}
            onLocateUser={handleLocateUser}
            onFocusPlace={handleFocusPlace}
            onSelectSource={setSourcePlace}
            onSelectDestination={setDestinationPlace}
            onToggleAvoidFloods={() => setAvoidFloodsOnCustomRoute((v) => !v)}
            onCalculateCustomRoute={() => void handleCalculateCustomRoute()}
            onClearCustomRoute={() => {
              setCustomRoutePlan(null);
              setCustomRouteError(null);
            }}
            onPlaceFloodAtLocation={handlePlaceFloodAtLocation}
            onRefreshWeather={() => void refreshWeather(true)}
            onChangeWeatherMode={handleChangeWeatherMode}
          />
        )}

        {activeTab === 'requests' && (
          <RequestsView
            camps={simState.camps}
            suppliers={simState.suppliers}
            vehicles={simState.vehicles}
            requests={simState.requests}
            priorityAdvisory={simState.priorityAdvisory}
            isLoadingAdvice={isLoadingAdvice}
            onCreateRequest={(req) => void handleCreateRequest(req)}
            onRefreshAdvice={() => void refreshPriorityAdvice()}
          />
        )}

        {activeTab === 'stock' && (
          <StockView
            suppliers={simState.suppliers}
            onUpdateStock={(supplierId, item, val) => void handleUpdateStock(supplierId, item, val)}
          />
        )}

        {activeTab === 'agents' && (
          <AgentsView
            logs={simState.logs}
            weather={simState.weather}
            isRefreshingWeather={isRefreshingWeather}
            onRefreshWeather={() => void refreshWeather(true)}
          />
        )}
      </main>
    </div>
  );
}
