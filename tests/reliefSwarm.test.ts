import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FloodZone, LatLng, RouteCandidate, SimulationState, SupplyRequest } from '../src/data/types.ts';
import {
  createInitialCamps,
  createInitialSuppliers,
  createInitialVehicles,
} from '../src/data/hyderabad.ts';
import {
  doesPathIntersectFloodZone,
  findIntersectingFloodZones,
  interpolateAlongPath,
} from '../src/services/geometry.ts';
import { SimulatedLocationService } from '../src/services/locationService.ts';
import { LocalCorridorRouteProvider } from '../src/services/routingService.ts';
import type { RouteProvider, RouteQuery } from '../src/services/routingService.ts';
import { findFastestSafeRoute } from '../src/agents/routeAgent.ts';
import { selectQuickestSafeSupplier } from '../src/agents/supplyAgent.ts';
import { evaluateWeatherConditions } from '../src/agents/weatherAgent.ts';
import { createSimulatedWeatherObservation } from '../src/services/weatherService.ts';
import {
  advanceSimulationStep,
  assignPendingRequests,
  replanForFloodZones,
  replanForStockChange,
} from '../src/agents/coordinatorAgent.ts';

const NOW = '2026-08-15T10:00:00.000Z';

function buildEmptyState(requests: SupplyRequest[]): SimulationState {
  return {
    suppliers: createInitialSuppliers(),
    camps: createInitialCamps(),
    vehicles: createInitialVehicles(NOW),
    requests,
    floodZones: [],
    logs: [],
    latestReroute: null,
    weather: null,
    priorityAdvisory: null,
    lastAnnouncement: '',
  };
}

function makeRequest(overrides: Partial<SupplyRequest>): SupplyRequest {
  return {
    id: 'req-test-1',
    campId: 'camp-1',
    item: 'water',
    quantity: 400,
    urgency: 'high',
    status: 'pending',
    assignedVehicleId: null,
    assignedSupplierId: null,
    stockReserved: false,
    stockDeducted: false,
    createdAt: NOW,
    updatedAt: NOW,
    statusNote: 'Pending test',
    ...overrides,
  };
}

describe('Flood intersection geometry & Route Agent', () => {
  it('detects when a polyline crosses a circular flood zone and allows clear paths', () => {
    const straightPath: LatLng[] = [
      { lat: 17.44, lng: 78.46 },
      { lat: 17.38, lng: 78.46 },
    ];
    const blockingFlood: FloodZone = {
      id: 'flood-mid',
      label: 'Mid-corridor Flood',
      center: { lat: 17.41, lng: 78.46 },
      radiusMeters: 900,
      createdAt: NOW,
      source: 'map-click',
    };
    const distantFlood: FloodZone = {
      id: 'flood-far',
      label: 'Distant Flood',
      center: { lat: 17.41, lng: 78.56 },
      radiusMeters: 900,
      createdAt: NOW,
      source: 'map-click',
    };

    assert.equal(doesPathIntersectFloodZone(straightPath, blockingFlood), true);
    assert.equal(doesPathIntersectFloodZone(straightPath, distantFlood), false);
  });

  it('rejects flooded alternatives and picks a safe detour waypoint when all direct routes cross a flood', async () => {
    const origin: LatLng = { lat: 17.45, lng: 78.47 };
    const destination: LatLng = { lat: 17.37, lng: 78.47 };
    const flood: FloodZone = {
      id: 'flood-1',
      label: 'Central Corridor Flood',
      center: { lat: 17.41, lng: 78.47 },
      radiusMeters: 1500,
      createdAt: NOW,
      source: 'active-route-injection',
    };

    // Custom provider where every direct route crosses the flood, while viaWaypoint routes go around it
    const provider: RouteProvider = {
      async fetchCandidates(query: RouteQuery): Promise<RouteCandidate[]> {
        if (!query.viaWaypoint) {
          return [
            {
              id: 'direct-fast',
              label: 'Direct NH-44',
              path: [query.origin, { lat: 17.41, lng: 78.47 }, query.destination],
              distanceMeters: 9000,
              durationSeconds: 700,
              source: 'corridor-fallback',
            },
            {
              id: 'direct-alt',
              label: 'Inner Road',
              path: [query.origin, { lat: 17.412, lng: 78.472 }, query.destination],
              distanceMeters: 9600,
              durationSeconds: 820,
              source: 'corridor-fallback',
            },
          ];
        }
        return [
          {
            id: 'detour-safe',
            label: 'Safe Detour',
            path: [query.origin, query.viaWaypoint, query.destination],
            distanceMeters: 12200,
            durationSeconds: 1050,
            source: 'corridor-fallback',
            detourWaypoint: query.viaWaypoint,
          },
        ];
      },
    };

    const decision = await findFastestSafeRoute(origin, destination, [flood], provider);
    assert.ok(decision.route, 'Route Agent should find a flood-free detour route');
    assert.equal(decision.usedDetourWaypoint, true);
    assert.equal(
      findIntersectingFloodZones(decision.route.path, [flood]).length,
      0,
      'Selected detour must never intersect the flood zone',
    );
  });

  it('never returns an unsafe route when destination itself is flooded', async () => {
    const provider = new LocalCorridorRouteProvider();
    const origin: LatLng = { lat: 17.44, lng: 78.49 };
    const destination: LatLng = { lat: 17.36, lng: 78.47 };
    const coveringFlood: FloodZone = {
      id: 'flood-dest',
      label: 'Destination Flood',
      center: destination,
      radiusMeters: 1000,
      createdAt: NOW,
      source: 'map-click',
    };

    const decision = await findFastestSafeRoute(origin, destination, [coveringFlood], provider);
    assert.equal(decision.route, null);
  });
});

describe('Supply Agent — supplier selection', () => {
  it('picks the quickest safe supplier with enough unreserved stock', async () => {
    const suppliers = createInitialSuppliers();
    const camps = createInitialCamps();
    const camp1 = camps[0]; // Begumpet Central (closer to Supplier A North than Supplier C SW)
    const provider = new LocalCorridorRouteProvider();

    // Water is stocked by Supplier A (North, 1800) and Supplier C (SW, 1400)
    const result = await selectQuickestSafeSupplier({
      item: 'water',
      quantity: 500,
      vehiclePosition: { lat: 17.4418, lng: 78.4982 }, // Secunderabad (near North)
      camp: camp1,
      suppliers,
      floodZones: [],
      routeProvider: provider,
    });

    assert.ok(result.selection);
    assert.equal(result.selection.supplier.id, 'supplier-a');

    // Now reserve almost all of Supplier A's water so only Supplier C has enough unreserved stock
    suppliers[0].reserved.water = 1600; // only 200 available at Supplier A
    const fallbackResult = await selectQuickestSafeSupplier({
      item: 'water',
      quantity: 500,
      vehiclePosition: { lat: 17.4418, lng: 78.4982 },
      camp: camp1,
      suppliers,
      floodZones: [],
      routeProvider: provider,
    });

    assert.ok(fallbackResult.selection);
    assert.equal(fallbackResult.selection.supplier.id, 'supplier-c');
  });
});

describe('Coordinator Agent — all 4 replanning rules', () => {
  const routeProvider = new LocalCorridorRouteProvider();
  const locationService = new SimulatedLocationService();

  it('Rule 1: New flood on an active route reroutes from the vehicle current position and saves dashed old route', async () => {
    const initial = buildEmptyState([makeRequest({ id: 'req-flood', campId: 'camp-2', item: 'water', quantity: 300 })]);
    const dispatched = await assignPendingRequests(initial, routeProvider, locationService, NOW);
    // Advance vehicle partway along its route
    const moving = await advanceSimulationStep(dispatched, 120, routeProvider, locationService, NOW);

    const activeVeh = moving.vehicles.find((v) => v.assignedRequestId === 'req-flood');
    assert.ok(activeVeh && activeVeh.activeRoute);
    const positionBeforeFlood = { ...activeVeh.telemetry.position };

    // Inject flood ahead on the active route
    const floodCenter = interpolateAlongPath(activeVeh.activeRoute.path, 0.65);
    const flood: FloodZone = {
      id: 'flood-rule-1',
      label: 'Mid-Route Flood',
      center: floodCenter,
      radiusMeters: 1200,
      createdAt: NOW,
      source: 'active-route-injection',
    };

    const { state: replanned, reroutes } = await replanForFloodZones(
      moving,
      [flood],
      routeProvider,
      locationService,
      NOW,
    );

    assert.equal(reroutes.length, 1);
    const updatedVeh = replanned.vehicles.find((v) => v.id === activeVeh.id)!;
    assert.ok(updatedVeh.previousRoute, 'Old route should be retained for dashed map display');
    assert.ok(updatedVeh.activeRoute, 'New safe route must be assigned');
    assert.equal(
      findIntersectingFloodZones(updatedVeh.activeRoute.path, [flood]).length,
      0,
      'New route must not cross the flood zone',
    );
    assert.deepEqual(
      updatedVeh.telemetry.position,
      positionBeforeFlood,
      'Reroute must originate from the vehicle current GPS position',
    );
  });

  it('Rule 2: Stock drops before pickup switches to an alternate safe supplier and reroutes', async () => {
    const initial = buildEmptyState([makeRequest({ id: 'req-drop-pre', campId: 'camp-1', item: 'water', quantity: 500 })]);
    const dispatched = await assignPendingRequests(initial, routeProvider, locationService, NOW);

    const reqBefore = dispatched.requests.find((r) => r.id === 'req-drop-pre')!;
    const originalSupplierId = reqBefore.assignedSupplierId!;
    assert.equal(reqBefore.status, 'en_route_to_supplier');
    assert.equal(reqBefore.stockReserved, true);
    assert.equal(reqBefore.stockDeducted, false);

    // Drop original supplier's water stock to 100 (below 500 needed) before pickup
    const { state: replanned, reroutes } = await replanForStockChange(
      dispatched,
      originalSupplierId,
      'water',
      100,
      routeProvider,
      locationService,
      NOW,
    );

    const reqAfter = replanned.requests.find((r) => r.id === 'req-drop-pre')!;
    assert.notEqual(reqAfter.assignedSupplierId, originalSupplierId, 'Should switch to alternate supplier');
    assert.equal(reqAfter.status, 'en_route_to_supplier');
    assert.equal(reroutes.length, 1);

    const oldSup = replanned.suppliers.find((s) => s.id === originalSupplierId)!;
    const newSup = replanned.suppliers.find((s) => s.id === reqAfter.assignedSupplierId)!;
    assert.equal(oldSup.reserved.water, 0, 'Reservation on old supplier must be released');
    assert.equal(newSup.reserved.water, 500, 'Reservation must transfer to new supplier');
  });

  it('Rule 3: Stock drops after pickup causes NO change to in-transit delivery', async () => {
    const initial = buildEmptyState([makeRequest({ id: 'req-drop-post', campId: 'camp-1', item: 'medicine', quantity: 100 })]);
    const dispatched = await assignPendingRequests(initial, routeProvider, locationService, NOW);
    const vehBefore = dispatched.vehicles.find((v) => v.assignedRequestId === 'req-drop-post')!;
    const supplierId = vehBefore.assignedSupplierId!;

    // Advance enough simulated seconds to arrive at Supplier B and trigger pickup deduction
    const pickedUpState = await advanceSimulationStep(
      dispatched,
      5000,
      routeProvider,
      locationService,
      NOW,
    );

    const reqAfterPickup = pickedUpState.requests.find((r) => r.id === 'req-drop-post')!;
    const vehAfterPickup = pickedUpState.vehicles.find((v) => v.id === vehBefore.id)!;
    assert.equal(reqAfterPickup.status, 'picked_up');
    assert.equal(reqAfterPickup.stockDeducted, true);
    assert.equal(vehAfterPickup.status, 'en_route_to_camp');

    // Now drop supplier's remaining medicine stock to 0
    const { state: afterDrop, reroutes } = await replanForStockChange(
      pickedUpState,
      supplierId,
      'medicine',
      0,
      routeProvider,
      locationService,
      NOW,
    );

    const reqFinal = afterDrop.requests.find((r) => r.id === 'req-drop-post')!;
    const vehFinal = afterDrop.vehicles.find((v) => v.id === vehBefore.id)!;
    assert.equal(reroutes.length, 0, 'Must not reroute after pickup');
    assert.equal(reqFinal.status, 'picked_up');
    assert.equal(vehFinal.status, 'en_route_to_camp');
    assert.equal(vehFinal.assignedSupplierId, supplierId);
  });

  it('Rule 4: When nothing can fulfill a request, marks Pending, frees vehicle, and retries when stock recovers', async () => {
    // Only Supplier B carries medicine (750 units initially)
    const initial = buildEmptyState([makeRequest({ id: 'req-unfulfillable', campId: 'camp-1', item: 'medicine', quantity: 200 })]);
    const dispatched = await assignPendingRequests(initial, routeProvider, locationService, NOW);

    const vehBefore = dispatched.vehicles.find((v) => v.assignedRequestId === 'req-unfulfillable')!;
    assert.equal(vehBefore.assignedSupplierId, 'supplier-b');

    // Drop Supplier B medicine stock to 0 before pickup — no other supplier carries medicine
    const { state: pendingState } = await replanForStockChange(
      dispatched,
      'supplier-b',
      'medicine',
      0,
      routeProvider,
      locationService,
      NOW,
    );

    const pendingReq = pendingState.requests.find((r) => r.id === 'req-unfulfillable')!;
    const freedVeh = pendingState.vehicles.find((v) => v.id === vehBefore.id)!;
    assert.equal(pendingReq.status, 'pending');
    assert.equal(pendingReq.assignedVehicleId, null);
    assert.equal(pendingReq.stockReserved, false);
    assert.equal(freedVeh.status, 'idle');
    assert.equal(freedVeh.assignedRequestId, null);

    // Now restock Supplier B medicine to 400 -> Coordinator must automatically retry and dispatch
    const { state: recoveredState } = await replanForStockChange(
      pendingState,
      'supplier-b',
      'medicine',
      400,
      routeProvider,
      locationService,
      NOW,
    );

    const retriedReq = recoveredState.requests.find((r) => r.id === 'req-unfulfillable')!;
    assert.equal(retriedReq.status, 'en_route_to_supplier');
    assert.equal(retriedReq.assignedSupplierId, 'supplier-b');
    assert.equal(retriedReq.stockReserved, true);
    assert.ok(retriedReq.assignedVehicleId, 'A vehicle must be reassigned upon recovery');
  });

  it('Dispatches Relief Camp 3 and honors preferredVehicleId for Relief Van 03', async () => {
    const camps = createInitialCamps();
    assert.ok(
      camps.some((c) => c.id === 'camp-3' && c.name === 'Relief Camp 3'),
      'Relief Camp 3 should be present in initial camps',
    );

    const initial = buildEmptyState([
      makeRequest({
        id: 'req-van3',
        campId: 'camp-3',
        item: 'food',
        quantity: 150,
        preferredVehicleId: 'veh-3',
      }),
    ]);

    const dispatched = await assignPendingRequests(initial, routeProvider, locationService, NOW);
    const req = dispatched.requests.find((r) => r.id === 'req-van3')!;
    const van3 = dispatched.vehicles.find((v) => v.id === 'veh-3')!;

    assert.equal(req.status, 'en_route_to_supplier');
    assert.equal(req.assignedVehicleId, 'veh-3');
    assert.equal(van3.status, 'en_route_to_supplier');
    assert.equal(van3.assignedCampId, 'camp-3');
  });

  it('Weather Agent assesses Low, High, and Severe risk across live and simulated rainfall', () => {
    const dryObs = {
      city: 'Hyderabad',
      temperatureC: 30,
      humidityPercent: 40,
      rainMmPerHour: 0,
      forecastRainMmPerHour: 0,
      windKph: 7,
      weatherCode: 3,
      condition: 'Overcast',
      maxPrecipProbability: 10,
      observedAt: NOW,
      fetchedAt: NOW,
      source: 'open-meteo' as const,
    };
    const lowEval = evaluateWeatherConditions(dryObs, [], NOW);
    assert.equal(lowEval.report.riskLevel, 'Low');

    const modRainEval = evaluateWeatherConditions(
      createSimulatedWeatherObservation('moderate_rain'),
      [],
      NOW,
    );
    assert.equal(modRainEval.report.riskLevel, 'High');

    const monsoonEval = evaluateWeatherConditions(
      createSimulatedWeatherObservation('monsoon'),
      [],
      NOW,
    );
    assert.equal(monsoonEval.report.riskLevel, 'Severe');
  });
});
