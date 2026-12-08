import type {
  FloodZone,
  ItemId,
  LatLng,
  ReliefCamp,
  RouteCandidate,
  Supplier,
} from '../data/types.ts';
import { ITEM_LABELS } from '../data/hyderabad.ts';
import type { RouteProvider } from '../services/routingService.ts';
import { findFastestSafeRoute } from './routeAgent.ts';

export interface SupplierSelection {
  supplier: Supplier;
  toSupplierRoute: RouteCandidate;
  toCampRoute: RouteCandidate;
  totalDurationSeconds: number;
  usedDetour: boolean;
  routeSummary: string;
}

export interface SupplyEvaluationResult {
  selection: SupplierSelection | null;
  eligibleCount: number;
  rejectedDetails: string[];
  summary: string;
}

export function getAvailableStock(supplier: Supplier, item: ItemId): number {
  return Math.max(0, supplier.stock[item] - supplier.reserved[item]);
}

/**
 * Supply Agent:
 * Finds all suppliers carrying enough unreserved stock for the requested item and quantity,
 * asks the Route Agent for safe paths (vehicle -> supplier -> camp), and selects the
 * quickest safe supplier.
 */
export async function selectQuickestSafeSupplier(params: {
  item: ItemId;
  quantity: number;
  vehiclePosition: LatLng;
  camp: ReliefCamp;
  suppliers: Supplier[];
  floodZones: FloodZone[];
  routeProvider: RouteProvider;
  excludeSupplierId?: string;
}): Promise<SupplyEvaluationResult> {
  const {
    item,
    quantity,
    vehiclePosition,
    camp,
    suppliers,
    floodZones,
    routeProvider,
    excludeSupplierId,
  } = params;

  const rejectedDetails: string[] = [];
  const eligibleSuppliers: Supplier[] = [];

  for (const supplier of suppliers) {
    if (excludeSupplierId && supplier.id === excludeSupplierId) {
      continue;
    }

    const available = getAvailableStock(supplier, item);
    if (!supplier.supportedItems.includes(item) && available === 0) {
      rejectedDetails.push(`${supplier.name} does not stock ${ITEM_LABELS[item]}`);
      continue;
    }

    if (available < quantity) {
      rejectedDetails.push(
        `${supplier.name} has ${available} available ${ITEM_LABELS[item]} (needs ${quantity})`,
      );
      continue;
    }

    eligibleSuppliers.push(supplier);
  }

  if (eligibleSuppliers.length === 0) {
    return {
      selection: null,
      eligibleCount: 0,
      rejectedDetails,
      summary: `No supplier has ${quantity} available ${ITEM_LABELS[item]}.`,
    };
  }

  const safeOptions: SupplierSelection[] = [];

  for (const supplier of eligibleSuppliers) {
    const leg1 = await findFastestSafeRoute(
      vehiclePosition,
      supplier.position,
      floodZones,
      routeProvider,
    );
    if (!leg1.route) {
      rejectedDetails.push(`${supplier.name} pickup route blocked: ${leg1.reason}`);
      continue;
    }

    const leg2 = await findFastestSafeRoute(
      supplier.position,
      camp.position,
      floodZones,
      routeProvider,
    );
    if (!leg2.route) {
      rejectedDetails.push(`${supplier.name} delivery route to ${camp.name} blocked: ${leg2.reason}`);
      continue;
    }

    safeOptions.push({
      supplier,
      toSupplierRoute: leg1.route,
      toCampRoute: leg2.route,
      totalDurationSeconds: leg1.route.durationSeconds + leg2.route.durationSeconds,
      usedDetour: leg1.usedDetourWaypoint || leg2.usedDetourWaypoint,
      routeSummary: `${leg1.reason} ${leg2.reason}`.trim(),
    });
  }

  if (safeOptions.length === 0) {
    return {
      selection: null,
      eligibleCount: eligibleSuppliers.length,
      rejectedDetails,
      summary: `${eligibleSuppliers.length} supplier(s) had stock, but all routes were blocked by active flood zones.`,
    };
  }

  safeOptions.sort((a, b) => a.totalDurationSeconds - b.totalDurationSeconds);
  const best = safeOptions[0];
  const mins = Math.max(1, Math.round(best.totalDurationSeconds / 60));

  return {
    selection: best,
    eligibleCount: eligibleSuppliers.length,
    rejectedDetails,
    summary: `Selected ${best.supplier.name} (${best.supplier.zoneLabel}) with ${getAvailableStock(best.supplier, item)} available ${ITEM_LABELS[item]}; quickest safe two-leg ETA is ${mins} min.`,
  };
}
