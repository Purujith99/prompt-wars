import { Fragment, useEffect, useMemo, useState } from 'react';
import L from 'leaflet';
import {
  Circle,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import type {
  CustomRoutePlan,
  FloodZone,
  GeocodedPlace,
  LatLng,
  ReliefCamp,
  RerouteHighlight,
  Supplier,
  Vehicle,
} from '../data/types.ts';
import { HYDERABAD_CENTER } from '../data/hyderabad.ts';

interface HyderabadMapProps {
  suppliers: Supplier[];
  camps: ReliefCamp[];
  vehicles: Vehicle[];
  floodZones: FloodZone[];
  latestReroute: RerouteHighlight | null;
  floodPlacementMode: boolean;
  selectedVehicleId: string | null;
  userLocation: GeocodedPlace | null;
  searchedLocation: GeocodedPlace | null;
  customRoutePlan: CustomRoutePlan | null;
  focusTarget: { center: LatLng; zoom?: number; key: number } | null;
  onSelectVehicle: (vehicleId: string) => void;
  onMapClickPlaceOrRemoveFlood: (coord: LatLng) => void;
  onRemoveFloodZone: (floodId: string) => void;
  onSelectPlaceAsSource: (place: GeocodedPlace) => void;
  onSelectPlaceAsDestination: (place: GeocodedPlace) => void;
}

const DEFAULT_DARK_TILE_URL =
  'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
const DEFAULT_DARK_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';

const FALLBACK_OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const FALLBACK_OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const CONFIGURED_TILE_URL =
  (import.meta.env.VITE_OSM_TILE_URL as string | undefined)?.trim() || DEFAULT_DARK_TILE_URL;
const CONFIGURED_TILE_ATTRIBUTION =
  (import.meta.env.VITE_OSM_TILE_ATTRIBUTION as string | undefined)?.trim() ||
  DEFAULT_DARK_ATTRIBUTION;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toLeafletPositions(path: LatLng[]): [number, number][] {
  return path.map((pt) => [pt.lat, pt.lng]);
}

function createSupplierIcon(name: string, zoneLabel: string): L.DivIcon {
  const safeTitle = escapeHtml(`${name} · ${zoneLabel}`);
  return L.divIcon({
    className: 'relief-custom-marker',
    html: `<div style="display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:12px;background:#1F1F1F;border:2px solid #E6E6E6;color:#E6E6E6;font-size:11px;font-weight:700;white-space:nowrap;transform:translate(-50%,-50%);">${safeTitle}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function createCampIcon(name: string): L.DivIcon {
  const safeTitle = escapeHtml(name);
  return L.divIcon({
    className: 'relief-custom-marker',
    html: `<div style="display:inline-flex;align-items:center;padding:4px 10px;border-radius:12px;background:#D6D6D6;border:2px solid #121212;color:#121212;font-size:11px;font-weight:800;white-space:nowrap;transform:translate(-50%,-50%);">${safeTitle}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function createVehicleIcon(name: string, isMoving: boolean, isSelected: boolean): L.DivIcon {
  const safeName = escapeHtml(name);
  const bg = isMoving ? '#FFFFFF' : '#1F1F1F';
  const color = isMoving ? '#121212' : '#E6E6E6';
  const border = isSelected ? '#FF5A4F' : '#121212';
  return L.divIcon({
    className: 'relief-custom-marker',
    html: `<div style="display:inline-flex;align-items:center;padding:4px 10px;border-radius:9999px;background:${bg};border:2.5px solid ${border};color:${color};font-size:11px;font-weight:800;white-space:nowrap;transform:translate(-50%,-50%);">${safeName}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function createPinIcon(label: string, inverted: boolean): L.DivIcon {
  const safe = escapeHtml(label);
  const bg = inverted ? '#D6D6D6' : '#121212';
  const color = inverted ? '#121212' : '#E6E6E6';
  return L.divIcon({
    className: 'relief-custom-marker',
    html: `<div style="display:inline-flex;align-items:center;padding:4px 10px;border-radius:9999px;background:${bg};border:2px solid #FFFFFF;color:${color};font-size:11px;font-weight:800;white-space:nowrap;transform:translate(-50%,-50%);">${safe}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function MapInteractionLayer({
  floodPlacementMode,
  onMapClickPlaceOrRemoveFlood,
}: {
  floodPlacementMode: boolean;
  onMapClickPlaceOrRemoveFlood: (coord: LatLng) => void;
}) {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    if (floodPlacementMode) {
      container.classList.add('flood-placement-cursor');
    } else {
      container.classList.remove('flood-placement-cursor');
    }
    return () => container.classList.remove('flood-placement-cursor');
  }, [map, floodPlacementMode]);

  useMapEvents({
    click(e) {
      if (!floodPlacementMode) return;
      onMapClickPlaceOrRemoveFlood({
        lat: Number(e.latlng.lat.toFixed(6)),
        lng: Number(e.latlng.lng.toFixed(6)),
      });
    },
  });

  return null;
}

function MapViewportController({
  focusTarget,
  customRoutePlan,
}: {
  focusTarget: { center: LatLng; zoom?: number; key: number } | null;
  customRoutePlan: CustomRoutePlan | null;
}) {
  const map = useMap();

  useEffect(() => {
    if (!focusTarget) return;
    map.flyTo([focusTarget.center.lat, focusTarget.center.lng], focusTarget.zoom ?? 13, {
      duration: 0.6,
    });
  }, [map, focusTarget]);

  useEffect(() => {
    if (!customRoutePlan || customRoutePlan.route.path.length < 2) return;
    const bounds = L.latLngBounds(toLeafletPositions(customRoutePlan.route.path));
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 14 });
  }, [map, customRoutePlan]);

  return null;
}

export function HyderabadMap({
  suppliers,
  camps,
  vehicles,
  floodZones,
  latestReroute,
  floodPlacementMode,
  selectedVehicleId,
  userLocation,
  searchedLocation,
  customRoutePlan,
  focusTarget,
  onSelectVehicle,
  onMapClickPlaceOrRemoveFlood,
  onRemoveFloodZone,
  onSelectPlaceAsSource,
  onSelectPlaceAsDestination,
}: HyderabadMapProps) {
  const [useStandardOsmFallback, setUseStandardOsmFallback] = useState(false);
  const [tileErrorCount, setTileErrorCount] = useState(0);

  const activeTileUrl = useStandardOsmFallback ? FALLBACK_OSM_TILE_URL : CONFIGURED_TILE_URL;
  const activeAttribution = useStandardOsmFallback
    ? FALLBACK_OSM_ATTRIBUTION
    : CONFIGURED_TILE_ATTRIBUTION;

  const supplierIcons = useMemo(() => {
    const icons: Record<string, L.DivIcon> = {};
    for (const sup of suppliers) {
      icons[sup.id] = createSupplierIcon(sup.name, sup.zoneLabel);
    }
    return icons;
  }, [suppliers]);

  const campIcons = useMemo(() => {
    const icons: Record<string, L.DivIcon> = {};
    for (const camp of camps) {
      icons[camp.id] = createCampIcon(camp.name);
    }
    return icons;
  }, [camps]);

  const userLocIcon = useMemo(() => createPinIcon('My Location', false), []);
  const searchedPinIcon = useMemo(
    () => createPinIcon(searchedLocation?.shortName || 'Searched', true),
    [searchedLocation?.shortName],
  );
  const sourcePinIcon = useMemo(() => createPinIcon('Source A', true), []);
  const destPinIcon = useMemo(() => createPinIcon('Dest B', true), []);

  const showSeparateLatestOldPath =
    latestReroute &&
    latestReroute.oldPath.length >= 2 &&
    !vehicles.some((v) => v.id === latestReroute.vehicleId && v.previousRoute);

  return (
    <div
      className={`relative w-full h-[420px] sm:h-[480px] lg:h-[540px] rounded-[24px] overflow-hidden border border-[#2B2B2B] bg-[#161616] ${
        useStandardOsmFallback ? 'osm-dark-filter' : ''
      }`}
    >
      <MapContainer
        center={[HYDERABAD_CENTER.lat, HYDERABAD_CENTER.lng]}
        zoom={12}
        minZoom={10}
        maxZoom={18}
        scrollWheelZoom={true}
        attributionControl={true}
        style={{ width: '100%', height: '100%' }}
      >
        <TileLayer
          url={activeTileUrl}
          attribution={activeAttribution}
          eventHandlers={{
            tileerror: () => {
              setTileErrorCount((count) => {
                const next = count + 1;
                if (next >= 4 && !useStandardOsmFallback) {
                  setUseStandardOsmFallback(true);
                }
                return next;
              });
            },
          }}
        />

        <MapInteractionLayer
          floodPlacementMode={floodPlacementMode}
          onMapClickPlaceOrRemoveFlood={onMapClickPlaceOrRemoveFlood}
        />

        <MapViewportController focusTarget={focusTarget} customRoutePlan={customRoutePlan} />

        {/* Flood Zones (#FF5A4F) */}
        {floodZones.map((zone) => (
          <Circle
            key={zone.id}
            center={[zone.center.lat, zone.center.lng]}
            radius={zone.radiusMeters}
            pathOptions={{
              color: '#FF5A4F',
              weight: 2.5,
              fillColor: '#FF5A4F',
              fillOpacity: 0.26,
            }}
            eventHandlers={{
              click: (e) => {
                L.DomEvent.stopPropagation(e);
                onRemoveFloodZone(zone.id);
              },
            }}
          >
            <Tooltip direction="top" sticky>
              {zone.label} — click to remove
            </Tooltip>
          </Circle>
        ))}

        {/* Invalidated Old Routes (Dashed with black highlight) */}
        {vehicles.map((vehicle) =>
          vehicle.previousRoute && vehicle.previousRoute.path.length >= 2 ? (
            <Fragment key={`prev-${vehicle.id}`}>
              <Polyline
                positions={toLeafletPositions(vehicle.previousRoute.path)}
                pathOptions={{
                  color: '#000000',
                  weight: 6,
                  opacity: 0.85,
                  dashArray: '10 8',
                }}
              />
              <Polyline
                positions={toLeafletPositions(vehicle.previousRoute.path)}
                pathOptions={{
                  color: '#B5B5B5',
                  weight: 3,
                  opacity: 0.95,
                  dashArray: '10 8',
                }}
              />
            </Fragment>
          ) : null,
        )}

        {showSeparateLatestOldPath && latestReroute && (
          <>
            <Polyline
              positions={toLeafletPositions(latestReroute.oldPath)}
              pathOptions={{
                color: '#000000',
                weight: 5.5,
                opacity: 0.85,
                dashArray: '10 8',
              }}
            />
            <Polyline
              positions={toLeafletPositions(latestReroute.oldPath)}
              pathOptions={{
                color: '#9E9E9E',
                weight: 2.8,
                opacity: 0.95,
                dashArray: '10 8',
              }}
            />
          </>
        )}

        {/* Planned Second Leg (Supplier -> Camp) */}
        {vehicles.map((vehicle) =>
          vehicle.status === 'en_route_to_supplier' &&
          vehicle.nextLegRoute &&
          vehicle.nextLegRoute.path.length >= 2 ? (
            <Fragment key={`next-${vehicle.id}`}>
              <Polyline
                positions={toLeafletPositions(vehicle.nextLegRoute.path)}
                pathOptions={{
                  color: '#000000',
                  weight: 4.5,
                  opacity: 0.75,
                  dashArray: '4 7',
                }}
              />
              <Polyline
                positions={toLeafletPositions(vehicle.nextLegRoute.path)}
                pathOptions={{
                  color: '#A3A3A3',
                  weight: 2,
                  opacity: 0.9,
                  dashArray: '4 7',
                }}
              />
            </Fragment>
          ) : null,
        )}

        {/* Active Safe Vehicle Routes (White with black highlight casing) */}
        {vehicles.map((vehicle) =>
          vehicle.activeRoute && vehicle.activeRoute.path.length >= 2 ? (
            <Fragment key={`active-${vehicle.id}`}>
              <Polyline
                positions={toLeafletPositions(vehicle.activeRoute.path)}
                pathOptions={{
                  color: '#000000',
                  weight: selectedVehicleId === vehicle.id ? 9 : 7.5,
                  opacity: 0.95,
                }}
              />
              <Polyline
                positions={toLeafletPositions(vehicle.activeRoute.path)}
                pathOptions={{
                  color: '#FFFFFF',
                  weight: selectedVehicleId === vehicle.id ? 4.5 : 3.2,
                  opacity: 1,
                }}
              />
            </Fragment>
          ) : null,
        )}

        {/* Custom Source -> Destination Road Route */}
        {customRoutePlan && customRoutePlan.route.path.length >= 2 && (
          <>
            <Polyline
              positions={toLeafletPositions(customRoutePlan.route.path)}
              pathOptions={{
                color: '#000000',
                weight: 8,
                opacity: 0.9,
              }}
            />
            <Polyline
              positions={toLeafletPositions(customRoutePlan.route.path)}
              pathOptions={{
                color: '#D6D6D6',
                weight: 3.8,
                opacity: 1,
              }}
            >
              <Tooltip sticky>
                {customRoutePlan.sourcePlace.shortName} → {customRoutePlan.destinationPlace.shortName} ·{' '}
                {(customRoutePlan.route.distanceMeters / 1000).toFixed(1)} km ·{' '}
                {Math.max(1, Math.round(customRoutePlan.route.durationSeconds / 60))} min
              </Tooltip>
            </Polyline>
            <Marker
              position={[customRoutePlan.sourcePlace.lat, customRoutePlan.sourcePlace.lng]}
              icon={sourcePinIcon}
            >
              <Popup>
                <div className="text-xs space-y-1">
                  <p className="font-bold">Route Source</p>
                  <p>{customRoutePlan.sourcePlace.displayName}</p>
                </div>
              </Popup>
            </Marker>
            <Marker
              position={[
                customRoutePlan.destinationPlace.lat,
                customRoutePlan.destinationPlace.lng,
              ]}
              icon={destPinIcon}
            >
              <Popup>
                <div className="text-xs space-y-1">
                  <p className="font-bold">Route Destination</p>
                  <p>{customRoutePlan.destinationPlace.displayName}</p>
                </div>
              </Popup>
            </Marker>
          </>
        )}

        {/* Suppliers */}
        {suppliers.map((sup) => (
          <Marker
            key={sup.id}
            position={[sup.position.lat, sup.position.lng]}
            icon={supplierIcons[sup.id]}
          >
            <Popup>
              <div className="text-xs space-y-2 min-w-[180px]">
                <div>
                  <p className="font-bold text-[#E6E6E6]">
                    {sup.name} ({sup.zoneLabel})
                  </p>
                  <p className="text-[#9E9E9E]">{sup.areaName}</p>
                </div>
                <div className="flex gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onSelectPlaceAsSource({
                        id: sup.id,
                        shortName: `${sup.name} (${sup.zoneLabel})`,
                        displayName: `${sup.name} — ${sup.areaName}`,
                        lat: sup.position.lat,
                        lng: sup.position.lng,
                        category: 'supplier',
                        source: 'preset',
                      })
                    }
                    className="px-2.5 py-1 rounded-full bg-[#D6D6D6] text-[#121212] font-bold cursor-pointer"
                  >
                    Set Source
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSelectPlaceAsDestination({
                        id: sup.id,
                        shortName: `${sup.name} (${sup.zoneLabel})`,
                        displayName: `${sup.name} — ${sup.areaName}`,
                        lat: sup.position.lat,
                        lng: sup.position.lng,
                        category: 'supplier',
                        source: 'preset',
                      })
                    }
                    className="px-2.5 py-1 rounded-full bg-[#121212] border border-[#444444] text-[#E6E6E6] font-bold cursor-pointer"
                  >
                    Set Dest
                  </button>
                </div>
              </div>
            </Popup>
          </Marker>
        ))}

        {/* Relief Camps */}
        {camps.map((camp) => (
          <Marker
            key={camp.id}
            position={[camp.position.lat, camp.position.lng]}
            icon={campIcons[camp.id]}
          >
            <Popup>
              <div className="text-xs space-y-2 min-w-[180px]">
                <div>
                  <p className="font-bold text-[#E6E6E6]">{camp.name}</p>
                  <p className="text-[#9E9E9E]">
                    {camp.areaName} · {camp.occupants} residents
                  </p>
                </div>
                <div className="flex gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onSelectPlaceAsSource({
                        id: camp.id,
                        shortName: camp.name,
                        displayName: `${camp.name} — ${camp.areaName}`,
                        lat: camp.position.lat,
                        lng: camp.position.lng,
                        category: 'camp',
                        source: 'preset',
                      })
                    }
                    className="px-2.5 py-1 rounded-full bg-[#D6D6D6] text-[#121212] font-bold cursor-pointer"
                  >
                    Set Source
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSelectPlaceAsDestination({
                        id: camp.id,
                        shortName: camp.name,
                        displayName: `${camp.name} — ${camp.areaName}`,
                        lat: camp.position.lat,
                        lng: camp.position.lng,
                        category: 'camp',
                        source: 'preset',
                      })
                    }
                    className="px-2.5 py-1 rounded-full bg-[#121212] border border-[#444444] text-[#E6E6E6] font-bold cursor-pointer"
                  >
                    Set Dest
                  </button>
                </div>
              </div>
            </Popup>
          </Marker>
        ))}

        {/* Vehicles (Simulated GPS) */}
        {vehicles.map((veh) => (
          <Marker
            key={veh.id}
            position={[veh.telemetry.position.lat, veh.telemetry.position.lng]}
            zIndexOffset={selectedVehicleId === veh.id ? 900 : 500}
            icon={createVehicleIcon(
              veh.name,
              veh.status !== 'idle',
              selectedVehicleId === veh.id,
            )}
            eventHandlers={{
              click: () => onSelectVehicle(veh.id),
            }}
          >
            <Tooltip direction="top" offset={[0, -14]}>
              {veh.name} · {veh.telemetry.currentArea} ({veh.telemetry.sourceLabel})
            </Tooltip>
          </Marker>
        ))}

        {/* User Browser GPS Current Location */}
        {userLocation && (
          <Marker position={[userLocation.lat, userLocation.lng]} icon={userLocIcon}>
            <Popup>
              <div className="text-xs space-y-1">
                <p className="font-bold">Current Location (Browser GPS)</p>
                <p className="text-[#9E9E9E]">{userLocation.displayName}</p>
              </div>
            </Popup>
          </Marker>
        )}

        {/* Nominatim Searched Location Marker */}
        {searchedLocation &&
          searchedLocation.id !== customRoutePlan?.sourcePlace.id &&
          searchedLocation.id !== customRoutePlan?.destinationPlace.id && (
            <Marker position={[searchedLocation.lat, searchedLocation.lng]} icon={searchedPinIcon}>
              <Popup>
                <div className="text-xs space-y-1">
                  <p className="font-bold">{searchedLocation.shortName}</p>
                  <p className="text-[#9E9E9E]">{searchedLocation.displayName}</p>
                </div>
              </Popup>
            </Marker>
          )}
      </MapContainer>

      {/* Compact Legend Bar (flat solid surface, zero glassmorphism) */}
      <div
        aria-label="Map legend"
        className="pointer-events-auto absolute bottom-8 left-3 z-[400] flex flex-wrap items-center gap-x-4 gap-y-1.5 bg-[#121212] border border-[#2B2B2B] rounded-full px-4 py-2 text-[11px] text-[#E6E6E6]"
      >
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span
            className="inline-block w-4 h-[5px] bg-[#FFFFFF] border border-[#000000] rounded-sm"
            aria-hidden="true"
          />
          Safe route
        </span>
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span
            className="inline-block w-4 border-t-2 border-dashed border-[#B0B0B0]"
            aria-hidden="true"
          />
          Old rerouted path
        </span>
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="inline-block w-3 h-3 rounded-full bg-[#FF5A4F]" aria-hidden="true" />
          Flood zone
        </span>
        <span className="text-[#9E9E9E] whitespace-nowrap">
          OSM · OSRM{tileErrorCount >= 4 ? ' (OSM fallback)' : ''}
        </span>
      </div>
    </div>
  );
}
