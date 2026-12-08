import type {
  AgentLogEntry,
  AgentName,
  FloodZone,
  ItemId,
  RerouteHighlight,
  SimulationState,
  Supplier,
  SupplyRequest,
  UrgencyLevel,
  Vehicle,
} from '../data/types.ts';
import { ITEM_LABELS } from '../data/hyderabad.ts';
import { findIntersectingFloodZones } from '../services/geometry.ts';
import type { LocationService } from '../services/locationService.ts';
import type { RouteProvider } from '../services/routingService.ts';
import { findFastestSafeRoute } from './routeAgent.ts';
import { selectQuickestSafeSupplier } from './supplyAgent.ts';

const URGENCY_WEIGHT: Record<UrgencyLevel, number> = {
  critical: 3,
  high: 2,
  normal: 1,
};

function makeLog(
  agent: AgentName,
  action: string,
  reason: string,
  nowIso: string,
  severity: AgentLogEntry['severity'] = 'info',
  extra?: { relatedRequestId?: string; relatedVehicleId?: string },
): AgentLogEntry {
  return {
    id: `log-${agent.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    agent,
    action,
    reason,
    timestamp: nowIso,
    severity,
    ...extra,
  };
}

function cloneState(state: SimulationState): SimulationState {
  return {
    ...state,
    suppliers: state.suppliers.map((s) => ({
      ...s,
      stock: { ...s.stock },
      reserved: { ...s.reserved },
    })),
    camps: state.camps.map((c) => ({ ...c })),
    vehicles: state.vehicles.map((v) => ({
      ...v,
      telemetry: { ...v.telemetry, position: { ...v.telemetry.position } },
    })),
    requests: state.requests.map((r) => ({ ...r })),
    floodZones: state.floodZones.map((f) => ({ ...f, center: { ...f.center } })),
    logs: [...state.logs],
  };
}

function appendLogs(state: SimulationState, entries: AgentLogEntry[]): void {
  state.logs = [...entries, ...state.logs].slice(0, 120);
}

function sortRequestsByPriority(requests: SupplyRequest[]): SupplyRequest[] {
  return [...requests].sort((a, b) => {
    const weightDiff = URGENCY_WEIGHT[b.urgency] - URGENCY_WEIGHT[a.urgency];
    if (weightDiff !== 0) return weightDiff;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

function releaseVehicle(vehicle: Vehicle, locationService: LocationService, nowIso: string): void {
  vehicle.status = 'idle';
  vehicle.assignedRequestId = null;
  vehicle.assignedSupplierId = null;
  vehicle.assignedCampId = null;
  vehicle.activeRoute = null;
  vehicle.nextLegRoute = null;
  vehicle.rerouteReason = null;
  vehicle.telemetry = locationService.createReadingAt(vehicle.telemetry.position, null, 0, nowIso);
}

function releaseStockReservation(suppliers: Supplier[], req: SupplyRequest): void {
  if (!req.stockReserved || !req.assignedSupplierId) return;
  const sup = suppliers.find((s) => s.id === req.assignedSupplierId);
  if (sup) {
    sup.reserved[req.item] = Math.max(0, sup.reserved[req.item] - req.quantity);
  }
  req.stockReserved = false;
}

/**
 * Coordinator Agent: assigns idle vehicles to pending requests in strict urgency order.
 */
export async function assignPendingRequests(
  inputState: SimulationState,
  routeProvider: RouteProvider,
  locationService: LocationService,
  nowIso = new Date().toISOString(),
): Promise<SimulationState> {
  const state = cloneState(inputState);
  const newLogs: AgentLogEntry[] = [];

  const pending = sortRequestsByPriority(state.requests.filter((r) => r.status === 'pending'));

  for (const pendingRef of pending) {
    const req = state.requests.find((r) => r.id === pendingRef.id);
    if (!req || req.status !== 'pending') continue;

    const camp = state.camps.find((c) => c.id === req.campId);
    if (!camp) continue;

    const idleVehicles = state.vehicles.filter((v) => v.status === 'idle');
    if (idleVehicles.length === 0) {
      req.statusNote = 'Pending — all relief vehicles are currently dispatched.';
      req.updatedAt = nowIso;
      continue;
    }

    let candidateVehicles = idleVehicles;
    if (req.preferredVehicleId) {
      const preferred = state.vehicles.find((v) => v.id === req.preferredVehicleId);
      if (preferred && preferred.status !== 'idle') {
        req.statusNote = `Pending — waiting for ${preferred.name} to finish current run.`;
        req.updatedAt = nowIso;
        continue;
      }
      if (preferred) {
        candidateVehicles = [preferred];
      }
    }

    // Evaluate candidate idle vehicles to pick the fastest safe (vehicle, supplier) pair
    let bestCombo: {
      vehicle: Vehicle;
      evalResult: Awaited<ReturnType<typeof selectQuickestSafeSupplier>>;
    } | null = null;
    let lastRejectedSummary = '';

    for (const veh of candidateVehicles) {
      const evalResult = await selectQuickestSafeSupplier({
        item: req.item,
        quantity: req.quantity,
        vehiclePosition: veh.telemetry.position,
        camp,
        suppliers: state.suppliers,
        floodZones: state.floodZones,
        routeProvider,
      });

      if (evalResult.selection) {
        if (
          !bestCombo?.evalResult.selection ||
          evalResult.selection.totalDurationSeconds <
            bestCombo.evalResult.selection.totalDurationSeconds
        ) {
          bestCombo = { vehicle: veh, evalResult };
        }
      } else {
        lastRejectedSummary = evalResult.summary;
      }
    }

    if (!bestCombo || !bestCombo.evalResult.selection) {
      req.status = 'pending';
      req.assignedVehicleId = null;
      req.assignedSupplierId = null;
      req.statusNote = `Pending — ${lastRejectedSummary || 'no safe fulfillment available.'}`;
      req.updatedAt = nowIso;
      newLogs.push(
        makeLog(
          'Coordinator',
          `Held ${camp.name} request (${req.quantity} ${ITEM_LABELS[req.item]}) as Pending`,
          lastRejectedSummary || 'No supplier with sufficient stock and flood-free route.',
          nowIso,
          'warning',
          { relatedRequestId: req.id },
        ),
      );
      continue;
    }

    const { vehicle, evalResult } = bestCombo;
    const selection = evalResult.selection;
    if (!selection) continue;
    const chosenSupplier = state.suppliers.find((s) => s.id === selection.supplier.id);
    if (!chosenSupplier) continue;

    // Reserve stock on assignment
    chosenSupplier.reserved[req.item] += req.quantity;
    req.status = 'en_route_to_supplier';
    req.assignedVehicleId = vehicle.id;
    req.assignedSupplierId = chosenSupplier.id;
    req.stockReserved = true;
    req.stockDeducted = false;
    req.updatedAt = nowIso;
    req.statusNote = `Assigned ${vehicle.name} via ${chosenSupplier.name} (${chosenSupplier.zoneLabel}). Stock reserved.`;

    vehicle.status = 'en_route_to_supplier';
    vehicle.assignedRequestId = req.id;
    vehicle.assignedSupplierId = chosenSupplier.id;
    vehicle.assignedCampId = camp.id;
    vehicle.activeRoute = selection.toSupplierRoute;
    vehicle.nextLegRoute = selection.toCampRoute;
    vehicle.previousRoute = null;
    vehicle.rerouteReason = null;
    vehicle.telemetry = locationService.createReadingAt(
      vehicle.telemetry.position,
      selection.totalDurationSeconds,
      0,
      nowIso,
    );

    state.lastAnnouncement = `Dispatched ${vehicle.name} to ${chosenSupplier.name} for ${camp.name} (${req.quantity} ${ITEM_LABELS[req.item]}).`;

    newLogs.push(
      makeLog('Supply', `Reserved ${req.quantity} ${ITEM_LABELS[req.item]} at ${chosenSupplier.name}`, evalResult.summary, nowIso, 'info', {
        relatedRequestId: req.id,
        relatedVehicleId: vehicle.id,
      }),
      makeLog(
        'Route',
        `Approved safe two-leg path for ${vehicle.name}`,
        selection.routeSummary,
        nowIso,
        selection.usedDetour ? 'warning' : 'info',
        { relatedRequestId: req.id, relatedVehicleId: vehicle.id },
      ),
      makeLog(
        'Coordinator',
        `Dispatched ${vehicle.name} (${req.urgency.toUpperCase()}) for ${camp.name}`,
        `Assigned by ${req.urgency} priority; total safe ETA ${Math.max(1, Math.round(selection.totalDurationSeconds / 60))} min.`,
        nowIso,
        'info',
        { relatedRequestId: req.id, relatedVehicleId: vehicle.id },
      ),
    );
  }

  if (newLogs.length > 0) {
    appendLogs(state, newLogs);
  }

  return state;
}

/**
 * Replanning Rule 1 & Rule 4:
 * Called whenever flood zones are added or removed.
 * - Replans affected active vehicles from their current GPS position.
 * - Preserves invalidated path as `previousRoute` (dashed) and new safe path as `activeRoute` (solid).
 * - Switches supplier if pre-pickup supplier corridor is blocked.
 * - If nothing can fulfill safely, marks Pending and frees the vehicle.
 * - Automatically retries Pending requests whenever conditions change.
 */
export async function replanForFloodZones(
  inputState: SimulationState,
  nextFloodZones: FloodZone[],
  routeProvider: RouteProvider,
  locationService: LocationService,
  nowIso = new Date().toISOString(),
): Promise<{ state: SimulationState; reroutes: RerouteHighlight[] }> {
  const state = cloneState(inputState);
  state.floodZones = nextFloodZones.map((f) => ({ ...f, center: { ...f.center } }));
  const newLogs: AgentLogEntry[] = [];
  const reroutes: RerouteHighlight[] = [];

  for (const vehicle of state.vehicles) {
    if (vehicle.status === 'idle' || !vehicle.assignedRequestId) continue;

    const req = state.requests.find((r) => r.id === vehicle.assignedRequestId);
    const camp = state.camps.find((c) => c.id === vehicle.assignedCampId);
    if (!req || !camp) continue;

    const activeHits = vehicle.activeRoute
      ? findIntersectingFloodZones(vehicle.activeRoute.path, state.floodZones)
      : [];
    const nextLegHits =
      vehicle.status === 'en_route_to_supplier' && vehicle.nextLegRoute
        ? findIntersectingFloodZones(vehicle.nextLegRoute.path, state.floodZones)
        : [];

    if (activeHits.length === 0 && nextLegHits.length === 0) {
      continue;
    }

    const hitLabels = Array.from(
      new Set([...activeHits, ...nextLegHits].map((z) => z.label)),
    ).join(', ');

    if (vehicle.status === 'en_route_to_camp') {
      const oldRoute = vehicle.activeRoute;
      const decision = await findFastestSafeRoute(
        vehicle.telemetry.position,
        camp.position,
        state.floodZones,
        routeProvider,
      );

      if (decision.route) {
        const reason = `Flood zone (${hitLabels}) intersected delivery leg to ${camp.name}. ${decision.reason}`;
        vehicle.previousRoute = oldRoute;
        vehicle.activeRoute = decision.route;
        vehicle.rerouteReason = reason;
        vehicle.telemetry = locationService.createReadingAt(
          vehicle.telemetry.position,
          decision.route.durationSeconds,
          0,
          nowIso,
        );
        req.statusNote = `Rerouted around ${hitLabels} from ${vehicle.telemetry.currentArea}.`;
        req.updatedAt = nowIso;

        const highlight: RerouteHighlight = {
          id: `reroute-${Date.now()}-${vehicle.id}`,
          vehicleId: vehicle.id,
          vehicleName: vehicle.name,
          requestId: req.id,
          oldPath: oldRoute ? oldRoute.path : [],
          newPath: decision.route.path,
          oldDurationSeconds: oldRoute ? oldRoute.durationSeconds : decision.route.durationSeconds,
          newDurationSeconds: decision.route.durationSeconds,
          reason,
          createdAt: nowIso,
        };
        reroutes.push(highlight);
        state.latestReroute = highlight;
        state.lastAnnouncement = `${vehicle.name} rerouted around ${hitLabels} from ${vehicle.telemetry.currentArea}.`;

        newLogs.push(
          makeLog('Route', `Rerouted ${vehicle.name} around ${hitLabels}`, reason, nowIso, 'alert', {
            relatedRequestId: req.id,
            relatedVehicleId: vehicle.id,
          }),
          makeLog(
            'Coordinator',
            `Updated active camp leg for ${vehicle.name}`,
            `Rerouted live from ${vehicle.telemetry.currentArea} without halting delivery.`,
            nowIso,
            'warning',
            { relatedRequestId: req.id, relatedVehicleId: vehicle.id },
          ),
        );
      } else {
        // Rule 4: Never use an unsafe route -> mark Pending, free vehicle
        const reason = `All routes to ${camp.name} blocked by ${hitLabels}. Vehicle halted safely; request returned to Pending.`;
        req.status = 'pending';
        req.assignedVehicleId = null;
        req.statusNote = `Pending — ${reason}`;
        req.updatedAt = nowIso;
        releaseVehicle(vehicle, locationService, nowIso);
        state.lastAnnouncement = `${vehicle.name} stopped safely; ${camp.name} request marked Pending due to ${hitLabels}.`;

        newLogs.push(
          makeLog('Route', `Blocked unsafe route for ${vehicle.name}`, decision.reason, nowIso, 'alert', {
            relatedRequestId: req.id,
            relatedVehicleId: vehicle.id,
          }),
          makeLog('Coordinator', `Freed ${vehicle.name}; marked request Pending`, reason, nowIso, 'alert', {
            relatedRequestId: req.id,
            relatedVehicleId: vehicle.id,
          }),
        );
      }
    } else if (vehicle.status === 'en_route_to_supplier') {
      const currentSupplier = state.suppliers.find((s) => s.id === vehicle.assignedSupplierId);
      const oldRoute = vehicle.activeRoute;

      // First try keeping current supplier with a safe reroute from vehicle's current position
      let keptSupplier = false;
      if (currentSupplier) {
        const leg1 = await findFastestSafeRoute(
          vehicle.telemetry.position,
          currentSupplier.position,
          state.floodZones,
          routeProvider,
        );
        const leg2 = leg1.route
          ? await findFastestSafeRoute(
              currentSupplier.position,
              camp.position,
              state.floodZones,
              routeProvider,
            )
          : null;

        if (leg1.route && leg2?.route) {
          keptSupplier = true;
          const reason = `Flood zone (${hitLabels}) blocked route to ${currentSupplier.name}. Rerouted from ${vehicle.telemetry.currentArea}. ${leg1.reason}`;
          vehicle.previousRoute = oldRoute;
          vehicle.activeRoute = leg1.route;
          vehicle.nextLegRoute = leg2.route;
          vehicle.rerouteReason = reason;
          vehicle.telemetry = locationService.createReadingAt(
            vehicle.telemetry.position,
            leg1.route.durationSeconds + leg2.route.durationSeconds,
            0,
            nowIso,
          );
          req.statusNote = `Rerouted around ${hitLabels} from ${vehicle.telemetry.currentArea}.`;
          req.updatedAt = nowIso;

          const highlight: RerouteHighlight = {
            id: `reroute-${Date.now()}-${vehicle.id}`,
            vehicleId: vehicle.id,
            vehicleName: vehicle.name,
            requestId: req.id,
            oldPath: oldRoute ? oldRoute.path : [],
            newPath: leg1.route.path,
            oldDurationSeconds: oldRoute ? oldRoute.durationSeconds : leg1.route.durationSeconds,
            newDurationSeconds: leg1.route.durationSeconds,
            reason,
            createdAt: nowIso,
          };
          reroutes.push(highlight);
          state.latestReroute = highlight;
          state.lastAnnouncement = `${vehicle.name} rerouted around ${hitLabels} toward ${currentSupplier.name}.`;

          newLogs.push(
            makeLog('Route', `Rerouted ${vehicle.name} around ${hitLabels}`, reason, nowIso, 'alert', {
              relatedRequestId: req.id,
              relatedVehicleId: vehicle.id,
            }),
            makeLog(
              'Coordinator',
              `Maintained ${currentSupplier.name} assignment via safe detour`,
              `New two-leg ETA is ${Math.max(1, Math.round((leg1.route.durationSeconds + leg2.route.durationSeconds) / 60))} min.`,
              nowIso,
              'warning',
              { relatedRequestId: req.id, relatedVehicleId: vehicle.id },
            ),
          );
        }
      }

      if (!keptSupplier) {
        // Current supplier is unreachable safely -> try switching to another safe supplier
        const oldSupplierName = currentSupplier?.name ?? 'previous supplier';
        releaseStockReservation(state.suppliers, req);

        const altEval = await selectQuickestSafeSupplier({
          item: req.item,
          quantity: req.quantity,
          vehiclePosition: vehicle.telemetry.position,
          camp,
          suppliers: state.suppliers,
          floodZones: state.floodZones,
          routeProvider,
          excludeSupplierId: currentSupplier?.id,
        });

        if (altEval.selection) {
          const newSupplier = state.suppliers.find((s) => s.id === altEval.selection!.supplier.id)!;
          newSupplier.reserved[req.item] += req.quantity;
          req.assignedSupplierId = newSupplier.id;
          req.stockReserved = true;

          const reason = `Flood zone (${hitLabels}) cut off ${oldSupplierName}. Switched to ${newSupplier.name} (${newSupplier.zoneLabel}) from ${vehicle.telemetry.currentArea}.`;
          vehicle.previousRoute = oldRoute;
          vehicle.assignedSupplierId = newSupplier.id;
          vehicle.activeRoute = altEval.selection.toSupplierRoute;
          vehicle.nextLegRoute = altEval.selection.toCampRoute;
          vehicle.rerouteReason = reason;
          vehicle.telemetry = locationService.createReadingAt(
            vehicle.telemetry.position,
            altEval.selection.totalDurationSeconds,
            0,
            nowIso,
          );
          req.statusNote = reason;
          req.updatedAt = nowIso;

          const highlight: RerouteHighlight = {
            id: `reroute-${Date.now()}-${vehicle.id}`,
            vehicleId: vehicle.id,
            vehicleName: vehicle.name,
            requestId: req.id,
            oldPath: oldRoute ? oldRoute.path : [],
            newPath: altEval.selection.toSupplierRoute.path,
            oldDurationSeconds: oldRoute
              ? oldRoute.durationSeconds
              : altEval.selection.toSupplierRoute.durationSeconds,
            newDurationSeconds: altEval.selection.toSupplierRoute.durationSeconds,
            reason,
            switchedSupplierFrom: oldSupplierName,
            switchedSupplierTo: newSupplier.name,
            createdAt: nowIso,
          };
          reroutes.push(highlight);
          state.latestReroute = highlight;
          state.lastAnnouncement = `${vehicle.name} switched from ${oldSupplierName} to ${newSupplier.name} to avoid ${hitLabels}.`;

          newLogs.push(
            makeLog('Supply', `Switched supplier to ${newSupplier.name}`, altEval.summary, nowIso, 'warning', {
              relatedRequestId: req.id,
              relatedVehicleId: vehicle.id,
            }),
            makeLog('Coordinator', `Rerouted ${vehicle.name} to ${newSupplier.name}`, reason, nowIso, 'alert', {
              relatedRequestId: req.id,
              relatedVehicleId: vehicle.id,
            }),
          );
        } else {
          // Rule 4: Nothing can fulfill it -> mark Pending, free vehicle
          const reason = `Flood zone (${hitLabels}) blocked ${oldSupplierName} and no alternate safe supplier can fulfill ${req.quantity} ${ITEM_LABELS[req.item]}.`;
          req.status = 'pending';
          req.assignedVehicleId = null;
          req.assignedSupplierId = null;
          req.statusNote = `Pending — ${reason}`;
          req.updatedAt = nowIso;
          releaseVehicle(vehicle, locationService, nowIso);
          state.lastAnnouncement = `No safe route available; ${camp.name} request marked Pending and ${vehicle.name} freed.`;

          newLogs.push(
            makeLog('Coordinator', `Marked request Pending & freed ${vehicle.name}`, reason, nowIso, 'alert', {
              relatedRequestId: req.id,
              relatedVehicleId: vehicle.id,
            }),
          );
        }
      }
    }
  }

  if (newLogs.length > 0) {
    appendLogs(state, newLogs);
  }

  // Always retry pending requests whenever flood zones change (e.g., flood removed)
  const finalState = await assignPendingRequests(state, routeProvider, locationService, nowIso);
  return { state: finalState, reroutes };
}

/**
 * Replanning Rule 2, Rule 3 & Rule 4:
 * Called whenever an operator edits supplier stock (0–10000).
 * - Stock drops before pickup: switch supplier and reroute (or Pending + free vehicle if none).
 * - Stock drops after pickup: NO CHANGE (already deducted on pickup).
 * - Stock increases: automatically retries Pending requests.
 */
export async function replanForStockChange(
  inputState: SimulationState,
  supplierId: string,
  item: ItemId,
  rawQuantity: number,
  routeProvider: RouteProvider,
  locationService: LocationService,
  nowIso = new Date().toISOString(),
): Promise<{ state: SimulationState; reroutes: RerouteHighlight[] }> {
  const clampedStock = Math.max(0, Math.min(10000, Math.round(rawQuantity)));
  const state = cloneState(inputState);
  const newLogs: AgentLogEntry[] = [];
  const reroutes: RerouteHighlight[] = [];

  const supplier = state.suppliers.find((s) => s.id === supplierId);
  if (!supplier) {
    return { state, reroutes };
  }

  const prevStock = supplier.stock[item];
  supplier.stock[item] = clampedStock;
  if (clampedStock > 0 && !supplier.supportedItems.includes(item)) {
    supplier.supportedItems = [...supplier.supportedItems, item];
  }

  // Rule 3 check: notify explicitly if post-pickup requests exist for this supplier & item
  const postPickupRequests = state.requests.filter(
    (r) =>
      r.assignedSupplierId === supplierId &&
      r.item === item &&
      r.stockDeducted &&
      r.status === 'picked_up',
  );

  if (clampedStock < prevStock && postPickupRequests.length > 0) {
    for (const postReq of postPickupRequests) {
      const veh = state.vehicles.find((v) => v.id === postReq.assignedVehicleId);
      newLogs.push(
        makeLog(
          'Coordinator',
          `No change for ${veh?.name ?? 'vehicle'} (cargo already picked up)`,
          `${supplier.name} ${ITEM_LABELS[item]} stock dropped to ${clampedStock}, but ${postReq.quantity} units were already deducted at pickup.`,
          nowIso,
          'info',
          { relatedRequestId: postReq.id, relatedVehicleId: veh?.id },
        ),
      );
    }
  }

  // Rule 2 check: pre-pickup reservations exceeding updated stock
  if (supplier.reserved[item] > supplier.stock[item]) {
    // Reassign lowest-urgency pre-pickup requests first until reserved <= stock
    const prePickup = state.requests
      .filter(
        (r) =>
          r.assignedSupplierId === supplierId &&
          r.item === item &&
          r.stockReserved &&
          !r.stockDeducted &&
          r.status === 'en_route_to_supplier',
      )
      .sort((a, b) => URGENCY_WEIGHT[a.urgency] - URGENCY_WEIGHT[b.urgency]);

    for (const req of prePickup) {
      if (supplier.reserved[item] <= supplier.stock[item]) {
        break;
      }

      const vehicle = state.vehicles.find((v) => v.id === req.assignedVehicleId);
      const camp = state.camps.find((c) => c.id === req.campId);
      if (!vehicle || !camp) continue;

      const oldRoute = vehicle.activeRoute;
      releaseStockReservation(state.suppliers, req);

      const altEval = await selectQuickestSafeSupplier({
        item: req.item,
        quantity: req.quantity,
        vehiclePosition: vehicle.telemetry.position,
        camp,
        suppliers: state.suppliers,
        floodZones: state.floodZones,
        routeProvider,
        excludeSupplierId: supplierId,
      });

      if (altEval.selection) {
        const nextSupplier = state.suppliers.find((s) => s.id === altEval.selection!.supplier.id)!;
        nextSupplier.reserved[req.item] += req.quantity;
        req.assignedSupplierId = nextSupplier.id;
        req.stockReserved = true;

        const reason = `${supplier.name} ${ITEM_LABELS[item]} stock dropped to ${clampedStock} before pickup (needed ${req.quantity}). Switched to ${nextSupplier.name} (${nextSupplier.zoneLabel}) and rerouted from ${vehicle.telemetry.currentArea}.`;
        vehicle.previousRoute = oldRoute;
        vehicle.assignedSupplierId = nextSupplier.id;
        vehicle.activeRoute = altEval.selection.toSupplierRoute;
        vehicle.nextLegRoute = altEval.selection.toCampRoute;
        vehicle.rerouteReason = reason;
        vehicle.telemetry = locationService.createReadingAt(
          vehicle.telemetry.position,
          altEval.selection.totalDurationSeconds,
          0,
          nowIso,
        );
        req.statusNote = reason;
        req.updatedAt = nowIso;

        const highlight: RerouteHighlight = {
          id: `reroute-${Date.now()}-${vehicle.id}`,
          vehicleId: vehicle.id,
          vehicleName: vehicle.name,
          requestId: req.id,
          oldPath: oldRoute ? oldRoute.path : [],
          newPath: altEval.selection.toSupplierRoute.path,
          oldDurationSeconds: oldRoute
            ? oldRoute.durationSeconds
            : altEval.selection.toSupplierRoute.durationSeconds,
          newDurationSeconds: altEval.selection.toSupplierRoute.durationSeconds,
          reason,
          switchedSupplierFrom: supplier.name,
          switchedSupplierTo: nextSupplier.name,
          createdAt: nowIso,
        };
        reroutes.push(highlight);
        state.latestReroute = highlight;
        state.lastAnnouncement = `${vehicle.name} switched from ${supplier.name} to ${nextSupplier.name} after pre-pickup stock drop.`;

        newLogs.push(
          makeLog('Supply', `Switched ${vehicle.name} from ${supplier.name} to ${nextSupplier.name}`, altEval.summary, nowIso, 'warning', {
            relatedRequestId: req.id,
            relatedVehicleId: vehicle.id,
          }),
          makeLog('Coordinator', `Rerouted ${vehicle.name} after pre-pickup stock drop`, reason, nowIso, 'alert', {
            relatedRequestId: req.id,
            relatedVehicleId: vehicle.id,
          }),
        );
      } else {
        // Rule 4: Nothing can fulfill it -> mark Pending & free vehicle
        const reason = `${supplier.name} ${ITEM_LABELS[item]} stock dropped to ${clampedStock} before pickup and no alternate safe supplier can cover ${req.quantity} units.`;
        req.status = 'pending';
        req.assignedVehicleId = null;
        req.assignedSupplierId = null;
        req.statusNote = `Pending — ${reason}`;
        req.updatedAt = nowIso;
        releaseVehicle(vehicle, locationService, nowIso);
        state.lastAnnouncement = `No alternate stock available; ${camp.name} request marked Pending and ${vehicle.name} freed.`;

        newLogs.push(
          makeLog('Coordinator', `Marked request Pending & freed ${vehicle.name}`, reason, nowIso, 'alert', {
            relatedRequestId: req.id,
            relatedVehicleId: vehicle.id,
          }),
        );
      }
    }
  }

  if (newLogs.length > 0) {
    appendLogs(state, newLogs);
  }

  // Always retry pending requests (covers stock replenishments)
  const finalState = await assignPendingRequests(state, routeProvider, locationService, nowIso);
  return { state: finalState, reroutes };
}

/**
 * Advances active vehicles along their routes via `LocationService`,
 * deducting stock on supplier pickup and completing deliveries at relief camps.
 */
export async function advanceSimulationStep(
  inputState: SimulationState,
  elapsedSimSeconds: number,
  routeProvider: RouteProvider,
  locationService: LocationService,
  nowIso = new Date().toISOString(),
): Promise<SimulationState> {
  const state = cloneState(inputState);
  const newLogs: AgentLogEntry[] = [];
  let freedAnyVehicle = false;

  for (const vehicle of state.vehicles) {
    if (vehicle.status === 'idle' || !vehicle.activeRoute || !vehicle.assignedRequestId) {
      continue;
    }

    const req = state.requests.find((r) => r.id === vehicle.assignedRequestId);
    const camp = state.camps.find((c) => c.id === vehicle.assignedCampId);
    if (!req || !camp) continue;

    const advance = locationService.advanceVehicle(vehicle, elapsedSimSeconds, nowIso);
    vehicle.telemetry = advance.telemetry;

    if (!advance.arrived) continue;

    if (vehicle.status === 'en_route_to_supplier') {
      const supplier = state.suppliers.find((s) => s.id === vehicle.assignedSupplierId);
      if (supplier) {
        // Deduct stock on pickup & release reservation
        supplier.stock[req.item] = Math.max(0, supplier.stock[req.item] - req.quantity);
        supplier.reserved[req.item] = Math.max(0, supplier.reserved[req.item] - req.quantity);
      }

      req.stockReserved = false;
      req.stockDeducted = true;
      req.status = 'picked_up';
      req.updatedAt = nowIso;

      // Verify leg 2 route safety before departing supplier
      let campLeg = vehicle.nextLegRoute;
      const legBlocked =
        !campLeg || findIntersectingFloodZones(campLeg.path, state.floodZones).length > 0;

      if (legBlocked) {
        const safeLeg = await findFastestSafeRoute(
          vehicle.telemetry.position,
          camp.position,
          state.floodZones,
          routeProvider,
        );
        campLeg = safeLeg.route;
      }

      if (campLeg) {
        vehicle.status = 'en_route_to_camp';
        vehicle.activeRoute = campLeg;
        vehicle.nextLegRoute = null;
        vehicle.previousRoute = null;
        vehicle.rerouteReason = null;
        vehicle.telemetry = locationService.createReadingAt(
          supplier ? supplier.position : vehicle.telemetry.position,
          campLeg.durationSeconds,
          0,
          nowIso,
        );
        req.statusNote = `Picked up ${req.quantity} ${ITEM_LABELS[req.item]} at ${supplier?.name ?? 'supplier'}. En route to ${camp.name}.`;
        state.lastAnnouncement = `${vehicle.name} picked up ${req.quantity} ${ITEM_LABELS[req.item]} at ${supplier?.name ?? 'supplier'} and departed for ${camp.name}.`;

        newLogs.push(
          makeLog(
            'Coordinator',
            `Deducted ${req.quantity} ${ITEM_LABELS[req.item]} on pickup at ${supplier?.name ?? 'supplier'}`,
            `${vehicle.name} loaded cargo and started safe delivery leg to ${camp.name}.`,
            nowIso,
            'info',
            { relatedRequestId: req.id, relatedVehicleId: vehicle.id },
          ),
        );
      } else {
        req.status = 'pending';
        req.assignedVehicleId = null;
        req.statusNote = `Pending — route from ${supplier?.name ?? 'supplier'} to ${camp.name} blocked by floods.`;
        releaseVehicle(vehicle, locationService, nowIso);
        freedAnyVehicle = true;
        newLogs.push(
          makeLog(
            'Route',
            `Held ${vehicle.name} at ${supplier?.name ?? 'supplier'}`,
            `No safe flood-free route to ${camp.name} after pickup.`,
            nowIso,
            'alert',
            { relatedRequestId: req.id, relatedVehicleId: vehicle.id },
          ),
        );
      }
    } else if (vehicle.status === 'en_route_to_camp') {
      req.status = 'delivered';
      req.updatedAt = nowIso;
      req.statusNote = `Delivered ${req.quantity} ${ITEM_LABELS[req.item]} to ${camp.name} by ${vehicle.name}.`;
      vehicle.telemetry = locationService.createReadingAt(camp.position, null, 1, nowIso);
      releaseVehicle(vehicle, locationService, nowIso);
      freedAnyVehicle = true;
      state.lastAnnouncement = `${vehicle.name} delivered ${req.quantity} ${ITEM_LABELS[req.item]} to ${camp.name}.`;

      newLogs.push(
        makeLog(
          'Coordinator',
          `Completed delivery to ${camp.name} (${req.quantity} ${ITEM_LABELS[req.item]})`,
          `${vehicle.name} arrived at ${camp.areaName} and returned to idle pool.`,
          nowIso,
          'info',
          { relatedRequestId: req.id, relatedVehicleId: vehicle.id },
        ),
      );
    }
  }

  if (newLogs.length > 0) {
    appendLogs(state, newLogs);
  }

  if (freedAnyVehicle) {
    return assignPendingRequests(state, routeProvider, locationService, nowIso);
  }

  return state;
}
