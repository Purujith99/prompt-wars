import type {
  ItemId,
  LatLng,
  ReliefCamp,
  Supplier,
  SupplyItemMeta,
  SupplyRequest,
  Vehicle,
} from './types.ts';

export const HYDERABAD_CENTER: LatLng = { lat: 17.385, lng: 78.4867 };

export const HYDERABAD_BOUNDS = {
  north: 17.54,
  south: 17.27,
  east: 78.62,
  west: 78.34,
};

export const SUPPLY_ITEMS: SupplyItemMeta[] = [
  { id: 'water', label: 'Water', unit: 'liters' },
  { id: 'food', label: 'Food', unit: 'packs' },
  { id: 'medicine', label: 'Medicine', unit: 'kits' },
  { id: 'blankets', label: 'Blankets', unit: 'units' },
  { id: 'hygiene_kits', label: 'Hygiene Kits', unit: 'kits' },
];

export const ITEM_LABELS: Record<ItemId, string> = {
  water: 'Water',
  food: 'Food',
  medicine: 'Medicine',
  blankets: 'Blankets',
  hygiene_kits: 'Hygiene Kits',
};

export function createZeroInventory(): Record<ItemId, number> {
  return {
    water: 0,
    food: 0,
    medicine: 0,
    blankets: 0,
    hygiene_kits: 0,
  };
}

export function createInitialSuppliers(): Supplier[] {
  return [
    {
      id: 'supplier-a',
      name: 'Supplier A',
      zoneLabel: 'North',
      areaName: 'Bowenpally North Hub',
      position: { lat: 17.4725, lng: 78.4775 },
      supportedItems: ['water', 'food', 'hygiene_kits'],
      stock: {
        water: 1800,
        food: 950,
        medicine: 0,
        blankets: 0,
        hygiene_kits: 600,
      },
      reserved: createZeroInventory(),
    },
    {
      id: 'supplier-b',
      name: 'Supplier B',
      zoneLabel: 'East',
      areaName: 'Uppal East Depot',
      position: { lat: 17.4022, lng: 78.5602 },
      supportedItems: ['food', 'medicine'],
      stock: {
        water: 0,
        food: 1200,
        medicine: 750,
        blankets: 0,
        hygiene_kits: 0,
      },
      reserved: createZeroInventory(),
    },
    {
      id: 'supplier-c',
      name: 'Supplier C',
      zoneLabel: 'South-West',
      areaName: 'Mehdipatnam SW Store',
      position: { lat: 17.3495, lng: 78.4148 },
      supportedItems: ['water', 'blankets', 'hygiene_kits'],
      stock: {
        water: 1400,
        food: 0,
        medicine: 0,
        blankets: 850,
        hygiene_kits: 520,
      },
      reserved: createZeroInventory(),
    },
  ];
}

export function createInitialCamps(): ReliefCamp[] {
  return [
    {
      id: 'camp-1',
      name: 'Relief Camp 1',
      areaName: 'Begumpet Central',
      position: { lat: 17.4342, lng: 78.4628 },
      occupants: 640,
    },
    {
      id: 'camp-2',
      name: 'Relief Camp 2',
      areaName: 'Charminar South',
      position: { lat: 17.3585, lng: 78.4745 },
      occupants: 820,
    },
    {
      id: 'camp-3',
      name: 'Relief Camp 3',
      areaName: 'LB Nagar East',
      position: { lat: 17.3457, lng: 78.5522 },
      occupants: 580,
    },
  ];
}

export function createInitialVehicles(nowIso = new Date().toISOString()): Vehicle[] {
  return [
    {
      id: 'veh-1',
      name: 'Relief Van 01',
      depotArea: 'Secunderabad',
      depotPosition: { lat: 17.4418, lng: 78.4982 },
      status: 'idle',
      assignedRequestId: null,
      assignedSupplierId: null,
      assignedCampId: null,
      activeRoute: null,
      nextLegRoute: null,
      previousRoute: null,
      rerouteReason: null,
      telemetry: {
        position: { lat: 17.4418, lng: 78.4982 },
        sourceLabel: 'Simulated GPS',
        currentArea: 'Secunderabad',
        etaSeconds: null,
        lastUpdated: nowIso,
        progress: 0,
      },
    },
    {
      id: 'veh-2',
      name: 'Relief Van 02',
      depotArea: 'Panjagutta',
      depotPosition: { lat: 17.4259, lng: 78.4512 },
      status: 'idle',
      assignedRequestId: null,
      assignedSupplierId: null,
      assignedCampId: null,
      activeRoute: null,
      nextLegRoute: null,
      previousRoute: null,
      rerouteReason: null,
      telemetry: {
        position: { lat: 17.4259, lng: 78.4512 },
        sourceLabel: 'Simulated GPS',
        currentArea: 'Panjagutta',
        etaSeconds: null,
        lastUpdated: nowIso,
        progress: 0,
      },
    },
    {
      id: 'veh-3',
      name: 'Relief Van 03',
      depotArea: 'Koti',
      depotPosition: { lat: 17.3842, lng: 78.4815 },
      status: 'idle',
      assignedRequestId: null,
      assignedSupplierId: null,
      assignedCampId: null,
      activeRoute: null,
      nextLegRoute: null,
      previousRoute: null,
      rerouteReason: null,
      telemetry: {
        position: { lat: 17.3842, lng: 78.4815 },
        sourceLabel: 'Simulated GPS',
        currentArea: 'Koti',
        etaSeconds: null,
        lastUpdated: nowIso,
        progress: 0,
      },
    },
  ];
}

export function createSeedRequests(nowIso = new Date().toISOString()): SupplyRequest[] {
  return [
    {
      id: 'req-seed-1',
      campId: 'camp-2',
      item: 'water',
      quantity: 350,
      urgency: 'high',
      status: 'pending',
      assignedVehicleId: null,
      assignedSupplierId: null,
      stockReserved: false,
      stockDeducted: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      statusNote: 'Awaiting automated dispatch.',
    },
    {
      id: 'req-seed-2',
      campId: 'camp-1',
      item: 'medicine',
      quantity: 120,
      urgency: 'critical',
      status: 'pending',
      assignedVehicleId: null,
      assignedSupplierId: null,
      stockReserved: false,
      stockDeducted: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      statusNote: 'Awaiting automated dispatch.',
    },
    {
      id: 'req-seed-3',
      campId: 'camp-3',
      item: 'food',
      quantity: 250,
      urgency: 'high',
      status: 'pending',
      assignedVehicleId: null,
      assignedSupplierId: null,
      stockReserved: false,
      stockDeducted: false,
      createdAt: nowIso,
      updatedAt: nowIso,
      statusNote: 'Awaiting automated dispatch.',
    },
  ];
}

export interface LocalityPoint {
  name: string;
  position: LatLng;
}

export const HYDERABAD_LOCALITIES: LocalityPoint[] = [
  { name: 'Bowenpally', position: { lat: 17.4725, lng: 78.4775 } },
  { name: 'Alwal', position: { lat: 17.501, lng: 78.508 } },
  { name: 'Secunderabad', position: { lat: 17.4418, lng: 78.4982 } },
  { name: 'Begumpet', position: { lat: 17.4342, lng: 78.4628 } },
  { name: 'Panjagutta', position: { lat: 17.4259, lng: 78.4512 } },
  { name: 'Banjara Hills', position: { lat: 17.4126, lng: 78.4398 } },
  { name: 'Tarnaka', position: { lat: 17.4274, lng: 78.5326 } },
  { name: 'Uppal', position: { lat: 17.4022, lng: 78.5602 } },
  { name: 'Koti', position: { lat: 17.3842, lng: 78.4815 } },
  { name: 'Amberpet', position: { lat: 17.392, lng: 78.516 } },
  { name: 'Mehdipatnam', position: { lat: 17.3912, lng: 78.4401 } },
  { name: 'Rajendranagar', position: { lat: 17.3495, lng: 78.4148 } },
  { name: 'Charminar', position: { lat: 17.3585, lng: 78.4745 } },
  { name: 'LB Nagar', position: { lat: 17.3457, lng: 78.5522 } },
  { name: 'Gachibowli', position: { lat: 17.4401, lng: 78.3489 } },
  { name: 'Kukatpally', position: { lat: 17.4849, lng: 78.4138 } },
];

export const HYDERABAD_ARTERIAL_ROADS: LatLng[][] = [
  // NH-44 North-South Corridor (Kompally -> Bowenpally -> Secunderabad -> Koti -> Charminar)
  [
    { lat: 17.52, lng: 78.485 },
    { lat: 17.4725, lng: 78.4775 },
    { lat: 17.4418, lng: 78.4982 },
    { lat: 17.405, lng: 78.488 },
    { lat: 17.3842, lng: 78.4815 },
    { lat: 17.3585, lng: 78.4745 },
    { lat: 17.31, lng: 78.47 },
  ],
  // NH-163 East-West Corridor (Mehdipatnam -> Koti -> Amberpet -> Uppal)
  [
    { lat: 17.395, lng: 78.38 },
    { lat: 17.3912, lng: 78.4401 },
    { lat: 17.3842, lng: 78.4815 },
    { lat: 17.392, lng: 78.516 },
    { lat: 17.4022, lng: 78.5602 },
    { lat: 17.408, lng: 78.6 },
  ],
  // Inner Ring Road Arc
  [
    { lat: 17.475, lng: 78.44 },
    { lat: 17.455, lng: 78.51 },
    { lat: 17.4274, lng: 78.5326 },
    { lat: 17.39, lng: 78.555 },
    { lat: 17.3457, lng: 78.5522 },
    { lat: 17.335, lng: 78.475 },
    { lat: 17.3495, lng: 78.4148 },
    { lat: 17.405, lng: 78.415 },
    { lat: 17.445, lng: 78.425 },
    { lat: 17.475, lng: 78.44 },
  ],
  // Begumpet - Panjagutta - Banjara Hills Arterial
  [
    { lat: 17.4418, lng: 78.4982 },
    { lat: 17.4342, lng: 78.4628 },
    { lat: 17.4259, lng: 78.4512 },
    { lat: 17.4126, lng: 78.4398 },
    { lat: 17.3912, lng: 78.4401 },
    { lat: 17.3495, lng: 78.4148 },
  ],
];

export const MUSI_RIVER_PATH: LatLng[] = [
  { lat: 17.375, lng: 78.36 },
  { lat: 17.372, lng: 78.415 },
  { lat: 17.373, lng: 78.458 },
  { lat: 17.374, lng: 78.485 },
  { lat: 17.378, lng: 78.525 },
  { lat: 17.386, lng: 78.575 },
  { lat: 17.392, lng: 78.61 },
];

export const HUSSAIN_SAGAR_POLYGON: LatLng[] = [
  { lat: 17.434, lng: 78.468 },
  { lat: 17.432, lng: 78.482 },
  { lat: 17.419, lng: 78.484 },
  { lat: 17.412, lng: 78.475 },
  { lat: 17.418, lng: 78.465 },
  { lat: 17.428, lng: 78.464 },
];
