export type ItemId = 'water' | 'food' | 'medicine' | 'blankets' | 'hygiene_kits';

export type UrgencyLevel = 'critical' | 'high' | 'normal';

export type RequestStatus =
  | 'pending'
  | 'assigned'
  | 'en_route_to_supplier'
  | 'picked_up'
  | 'delivered';

export type VehicleStatus = 'idle' | 'en_route_to_supplier' | 'en_route_to_camp';

export type AgentName = 'Weather' | 'Supply' | 'Route' | 'Coordinator';

export type FloodRiskLevel = 'Low' | 'Elevated' | 'High' | 'Severe';

export type DashboardTab = 'map' | 'requests' | 'stock' | 'agents';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface SupplyItemMeta {
  id: ItemId;
  label: string;
  unit: string;
}

export interface Supplier {
  id: string;
  name: string;
  zoneLabel: string;
  areaName: string;
  position: LatLng;
  supportedItems: ItemId[];
  stock: Record<ItemId, number>;
  reserved: Record<ItemId, number>;
}

export interface ReliefCamp {
  id: string;
  name: string;
  areaName: string;
  position: LatLng;
  occupants: number;
}

export interface RouteCandidate {
  id: string;
  label: string;
  path: LatLng[];
  distanceMeters: number;
  durationSeconds: number;
  source: 'osrm' | 'corridor-fallback';
  detourWaypoint?: LatLng;
}

export interface GeocodedPlace {
  id: string;
  shortName: string;
  displayName: string;
  lat: number;
  lng: number;
  category: string;
  source: 'nominatim' | 'preset' | 'browser-gps';
}

export interface CustomRoutePlan {
  sourcePlace: GeocodedPlace;
  destinationPlace: GeocodedPlace;
  route: RouteCandidate;
  avoidedFloodZones: boolean;
  warningNote?: string;
}

export interface RouteLegPlan {
  from: LatLng;
  to: LatLng;
  route: RouteCandidate;
}

export interface RerouteHighlight {
  id: string;
  vehicleId: string;
  vehicleName: string;
  requestId: string;
  oldPath: LatLng[];
  newPath: LatLng[];
  oldDurationSeconds: number;
  newDurationSeconds: number;
  reason: string;
  aiExplanation?: string;
  explanationSource?: 'gemini' | 'fallback';
  switchedSupplierFrom?: string;
  switchedSupplierTo?: string;
  createdAt: string;
}

export interface VehicleTelemetry {
  position: LatLng;
  sourceLabel: 'Simulated GPS' | 'Driver Phone GPS';
  currentArea: string;
  etaSeconds: number | null;
  lastUpdated: string;
  progress: number; // 0..1 on current leg
}

export interface Vehicle {
  id: string;
  name: string;
  depotArea: string;
  depotPosition: LatLng;
  status: VehicleStatus;
  assignedRequestId: string | null;
  assignedSupplierId: string | null;
  assignedCampId: string | null;
  activeRoute: RouteCandidate | null;
  nextLegRoute: RouteCandidate | null;
  previousRoute: RouteCandidate | null;
  rerouteReason: string | null;
  telemetry: VehicleTelemetry;
}

export interface SupplyRequest {
  id: string;
  campId: string;
  item: ItemId;
  quantity: number;
  urgency: UrgencyLevel;
  status: RequestStatus;
  assignedVehicleId: string | null;
  assignedSupplierId: string | null;
  preferredVehicleId?: string | null;
  stockReserved: boolean;
  stockDeducted: boolean;
  createdAt: string;
  updatedAt: string;
  statusNote: string;
}

export interface FloodZone {
  id: string;
  label: string;
  center: LatLng;
  radiusMeters: number;
  createdAt: string;
  source: 'map-click' | 'active-route-injection';
}

export interface WeatherForecastHour {
  time: string;
  precipProbability: number;
  rainMm: number;
}

export interface WeatherReport {
  city: string;
  temperatureC: number;
  humidityPercent: number;
  rainMmPerHour: number;
  forecastRainMmPerHour?: number;
  windKph: number;
  weatherCode: number;
  condition: string;
  maxPrecipProbability: number;
  nextHours?: WeatherForecastHour[];
  observedAt: string;
  fetchedAt: string;
  source: 'open-meteo' | 'fallback' | 'simulated';
  riskLevel: FloodRiskLevel;
  riskSummary: string;
}

export interface AgentLogEntry {
  id: string;
  agent: AgentName;
  action: string;
  reason: string;
  timestamp: string;
  severity: 'info' | 'warning' | 'alert';
  relatedRequestId?: string;
  relatedVehicleId?: string;
}

export interface PriorityAdvisory {
  advice: string;
  source: 'gemini' | 'fallback';
  updatedAt: string;
  requestIds: string[];
}

export interface SimulationState {
  suppliers: Supplier[];
  camps: ReliefCamp[];
  vehicles: Vehicle[];
  requests: SupplyRequest[];
  floodZones: FloodZone[];
  logs: AgentLogEntry[];
  latestReroute: RerouteHighlight | null;
  weather: WeatherReport | null;
  priorityAdvisory: PriorityAdvisory | null;
  lastAnnouncement: string;
}
