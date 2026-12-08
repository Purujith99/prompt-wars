/// <reference types="google.maps" />
import { useEffect, useRef, useState } from 'react';
import { APIProvider, AdvancedMarker, Map as GoogleMap, useMap } from '@vis.gl/react-google-maps';
import type { FloodZone, LatLng, ReliefCamp, RerouteHighlight, Supplier, Vehicle } from '../data/types.ts';
import {
  HUSSAIN_SAGAR_POLYGON,
  HYDERABAD_ARTERIAL_ROADS,
  HYDERABAD_BOUNDS,
  HYDERABAD_CENTER,
  HYDERABAD_LOCALITIES,
  MUSI_RIVER_PATH,
} from '../data/hyderabad.ts';

interface HyderabadMapProps {
  suppliers: Supplier[];
  camps: ReliefCamp[];
  vehicles: Vehicle[];
  floodZones: FloodZone[];
  latestReroute: RerouteHighlight | null;
  floodPlacementMode: boolean;
  selectedVehicleId: string | null;
  onSelectVehicle: (vehicleId: string) => void;
  onMapClickPlaceOrRemoveFlood: (coord: LatLng) => void;
  onRemoveFloodZone: (floodId: string) => void;
}

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || '';
const MAPS_MAP_ID = (import.meta.env.VITE_GOOGLE_MAPS_MAP_ID as string | undefined)?.trim() || 'DEMO_MAP_ID';

function GoogleMapOverlays({
  vehicles,
  floodZones,
  latestReroute,
  onRemoveFloodZone,
}: {
  vehicles: Vehicle[];
  floodZones: FloodZone[];
  latestReroute: RerouteHighlight | null;
  onRemoveFloodZone: (floodId: string) => void;
}) {
  const map = useMap();
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const circlesRef = useRef<google.maps.Circle[]>([]);
  const removeCallbackRef = useRef(onRemoveFloodZone);
  removeCallbackRef.current = onRemoveFloodZone;

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps) return;

    // Clear previous overlays safely
    for (const line of polylinesRef.current) {
      line.setMap(null);
    }
    polylinesRef.current = [];

    for (const circle of circlesRef.current) {
      circle.setMap(null);
    }
    circlesRef.current = [];

    const dashSymbol: google.maps.Symbol = {
      path: 'M 0,-1 0,1',
      strokeOpacity: 0.9,
      strokeColor: '#BDBDBD',
      strokeWeight: 3,
      scale: 3,
    };

    // Draw invalidated old routes dashed
    for (const vehicle of vehicles) {
      if (vehicle.previousRoute && vehicle.previousRoute.path.length >= 2) {
        const oldLine = new google.maps.Polyline({
          path: vehicle.previousRoute.path,
          strokeOpacity: 0,
          icons: [{ icon: dashSymbol, offset: '0', repeat: '16px' }],
          zIndex: 10,
          map,
        });
        polylinesRef.current.push(oldLine);
      }

      if (vehicle.activeRoute && vehicle.activeRoute.path.length >= 2) {
        const activeLine = new google.maps.Polyline({
          path: vehicle.activeRoute.path,
          strokeColor: '#FFFFFF',
          strokeOpacity: 1,
          strokeWeight: 4,
          zIndex: 20,
          map,
        });
        polylinesRef.current.push(activeLine);
      }

      if (vehicle.status === 'en_route_to_supplier' && vehicle.nextLegRoute && vehicle.nextLegRoute.path.length >= 2) {
        const plannedLine = new google.maps.Polyline({
          path: vehicle.nextLegRoute.path,
          strokeColor: '#9E9E9E',
          strokeOpacity: 0.75,
          strokeWeight: 2,
          zIndex: 12,
          map,
        });
        polylinesRef.current.push(plannedLine);
      }
    }

    // Also render latest reroute oldPath if the vehicle has since completed or switched
    if (latestReroute && latestReroute.oldPath.length >= 2) {
      const stillShown = vehicles.some(
        (v) => v.id === latestReroute.vehicleId && v.previousRoute && v.previousRoute.path.length >= 2,
      );
      if (!stillShown) {
        const oldLine = new google.maps.Polyline({
          path: latestReroute.oldPath,
          strokeOpacity: 0,
          icons: [{ icon: dashSymbol, offset: '0', repeat: '16px' }],
          zIndex: 9,
          map,
        });
        polylinesRef.current.push(oldLine);
      }
    }

    // Draw flood zones in #FF5A4F
    for (const zone of floodZones) {
      const circle = new google.maps.Circle({
        center: zone.center,
        radius: zone.radiusMeters,
        fillColor: '#FF5A4F',
        fillOpacity: 0.28,
        strokeColor: '#FF5A4F',
        strokeOpacity: 1,
        strokeWeight: 2,
        clickable: true,
        zIndex: 15,
        map,
      });

      circle.addListener('click', () => {
        removeCallbackRef.current(zone.id);
      });

      circlesRef.current.push(circle);
    }

    return () => {
      for (const line of polylinesRef.current) {
        line.setMap(null);
      }
      polylinesRef.current = [];
      for (const circle of circlesRef.current) {
        circle.setMap(null);
      }
      circlesRef.current = [];
    };
  }, [map, vehicles, floodZones, latestReroute]);

  return null;
}

const SVG_W = 1000;
const SVG_H = 620;

function projectToSvg(coord: LatLng): { x: number; y: number } {
  const xNorm =
    (coord.lng - HYDERABAD_BOUNDS.west) / (HYDERABAD_BOUNDS.east - HYDERABAD_BOUNDS.west);
  const yNorm =
    (HYDERABAD_BOUNDS.north - coord.lat) / (HYDERABAD_BOUNDS.north - HYDERABAD_BOUNDS.south);
  return {
    x: xNorm * SVG_W,
    y: yNorm * SVG_H,
  };
}

function unprojectFromSvg(x: number, y: number): LatLng {
  const lng =
    HYDERABAD_BOUNDS.west + (x / SVG_W) * (HYDERABAD_BOUNDS.east - HYDERABAD_BOUNDS.west);
  const lat =
    HYDERABAD_BOUNDS.north - (y / SVG_H) * (HYDERABAD_BOUNDS.north - HYDERABAD_BOUNDS.south);
  return {
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
  };
}

function metersToSvgRadius(meters: number): number {
  const latSpanMeters = (HYDERABAD_BOUNDS.north - HYDERABAD_BOUNDS.south) * 111320;
  return (meters / latSpanMeters) * SVG_H;
}

function toPolylinePoints(path: LatLng[]): string {
  return path
    .map((pt) => {
      const p = projectToSvg(pt);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    })
    .join(' ');
}

function FallbackVectorMap({
  suppliers,
  camps,
  vehicles,
  floodZones,
  latestReroute,
  floodPlacementMode,
  selectedVehicleId,
  onSelectVehicle,
  onMapClickPlaceOrRemoveFlood,
  onRemoveFloodZone,
}: HyderabadMapProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  const handleSvgClick = (event: React.MouseEvent<SVGSVGElement>) => {
    if (!floodPlacementMode || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * SVG_W;
    const y = ((event.clientY - rect.top) / rect.height) * SVG_H;
    onMapClickPlaceOrRemoveFlood(unprojectFromSvg(x, y));
  };

  return (
    <div className="relative w-full h-full bg-[#161616] select-none overflow-hidden rounded-[24px]">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        role="img"
        aria-label="Hyderabad dark tactical flood relief map showing suppliers, relief camps, vehicles, white routes, dashed rerouted paths, and red flood zones"
        onClick={handleSvgClick}
        className={`w-full h-full block ${floodPlacementMode ? 'cursor-crosshair' : 'cursor-default'}`}
        preserveAspectRatio="xMidYMid slice"
      >
        {/* Dark urban coordinate grid */}
        <rect x="0" y="0" width={SVG_W} height={SVG_H} fill="#161616" />
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
          <line
            key={`v-${i}`}
            x1={i * 100}
            y1={0}
            x2={i * 100}
            y2={SVG_H}
            stroke="#222222"
            strokeWidth="1"
          />
        ))}
        {[1, 2, 3, 4, 5].map((i) => (
          <line
            key={`h-${i}`}
            x1={0}
            y1={i * 104}
            x2={SVG_W}
            y2={i * 104}
            stroke="#222222"
            strokeWidth="1"
          />
        ))}

        {/* Hussain Sagar Lake */}
        <polygon
          points={toPolylinePoints(HUSSAIN_SAGAR_POLYGON)}
          fill="#202428"
          stroke="#2E343B"
          strokeWidth="1.5"
        />

        {/* Musi River */}
        <polyline
          points={toPolylinePoints(MUSI_RIVER_PATH)}
          fill="none"
          stroke="#262C33"
          strokeWidth="9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Hyderabad Arterial Road Network */}
        {HYDERABAD_ARTERIAL_ROADS.map((road, idx) => (
          <polyline
            key={`road-${idx}`}
            points={toPolylinePoints(road)}
            fill="none"
            stroke="#2C2C2C"
            strokeWidth={idx === 2 ? '3.5' : '2.5'}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}

        {/* Locality Labels */}
        {HYDERABAD_LOCALITIES.map((loc) => {
          const p = projectToSvg(loc.position);
          return (
            <text
              key={loc.name}
              x={p.x}
              y={p.y + 4}
              fill="#5A5A5A"
              fontSize="11"
              fontWeight="600"
              textAnchor="middle"
              pointerEvents="none"
            >
              {loc.name}
            </text>
          );
        })}

        {/* Flood Zones (#FF5A4F) */}
        {floodZones.map((zone) => {
          const c = projectToSvg(zone.center);
          const r = Math.max(18, metersToSvgRadius(zone.radiusMeters));
          return (
            <g
              key={zone.id}
              onClick={(e) => {
                e.stopPropagation();
                onRemoveFloodZone(zone.id);
              }}
              className="cursor-pointer"
            >
              <circle
                cx={c.x}
                cy={c.y}
                r={r}
                fill="#FF5A4F"
                fillOpacity="0.24"
                stroke="#FF5A4F"
                strokeWidth="2.5"
              />
              <circle cx={c.x} cy={c.y} r="4" fill="#FF5A4F" />
              <text
                x={c.x}
                y={c.y - r - 7}
                fill="#FF5A4F"
                fontSize="11"
                fontWeight="700"
                textAnchor="middle"
              >
                {zone.label} (click to clear)
              </text>
            </g>
          );
        })}

        {/* Invalidated Old Routes (Dashed) */}
        {vehicles.map((vehicle) =>
          vehicle.previousRoute && vehicle.previousRoute.path.length >= 2 ? (
            <polyline
              key={`prev-${vehicle.id}`}
              points={toPolylinePoints(vehicle.previousRoute.path)}
              fill="none"
              stroke="#B0B0B0"
              strokeWidth="3.5"
              strokeDasharray="10 8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null,
        )}

        {/* Latest reroute old path if vehicle already switched leg */}
        {latestReroute &&
          latestReroute.oldPath.length >= 2 &&
          !vehicles.some((v) => v.id === latestReroute.vehicleId && v.previousRoute) && (
            <polyline
              points={toPolylinePoints(latestReroute.oldPath)}
              fill="none"
              stroke="#9E9E9E"
              strokeWidth="3"
              strokeDasharray="10 8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

        {/* Planned Second Leg (Supplier -> Camp) */}
        {vehicles.map((vehicle) =>
          vehicle.status === 'en_route_to_supplier' &&
          vehicle.nextLegRoute &&
          vehicle.nextLegRoute.path.length >= 2 ? (
            <polyline
              key={`next-${vehicle.id}`}
              points={toPolylinePoints(vehicle.nextLegRoute.path)}
              fill="none"
              stroke="#7A7A7A"
              strokeWidth="2"
              strokeDasharray="4 6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null,
        )}

        {/* Active Safe Routes (Solid White) */}
        {vehicles.map((vehicle) =>
          vehicle.activeRoute && vehicle.activeRoute.path.length >= 2 ? (
            <polyline
              key={`active-${vehicle.id}`}
              points={toPolylinePoints(vehicle.activeRoute.path)}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth={selectedVehicleId === vehicle.id ? '5' : '3.8'}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null,
        )}

        {/* Suppliers */}
        {suppliers.map((sup) => {
          const p = projectToSvg(sup.position);
          return (
            <g key={sup.id}>
              <rect
                x={p.x - 12}
                y={p.y - 12}
                width="24"
                height="24"
                rx="7"
                fill="#1F1F1F"
                stroke="#E6E6E6"
                strokeWidth="2"
              />
              <text
                x={p.x}
                y={p.y + 4}
                fill="#E6E6E6"
                fontSize="11"
                fontWeight="800"
                textAnchor="middle"
              >
                {sup.name.slice(-1)}
              </text>
              <text
                x={p.x}
                y={p.y - 18}
                fill="#E6E6E6"
                fontSize="11"
                fontWeight="700"
                textAnchor="middle"
              >
                {sup.name} · {sup.zoneLabel}
              </text>
            </g>
          );
        })}

        {/* Relief Camps */}
        {camps.map((camp) => {
          const p = projectToSvg(camp.position);
          return (
            <g key={camp.id}>
              <polygon
                points={`${p.x},${p.y - 14} ${p.x + 14},${p.y + 11} ${p.x - 14},${p.y + 11}`}
                fill="#D6D6D6"
                stroke="#121212"
                strokeWidth="2"
              />
              <text
                x={p.x}
                y={p.y + 26}
                fill="#D6D6D6"
                fontSize="11"
                fontWeight="700"
                textAnchor="middle"
              >
                {camp.name}
              </text>
            </g>
          );
        })}

        {/* Vehicles (Simulated GPS) */}
        {vehicles.map((veh) => {
          const p = projectToSvg(veh.telemetry.position);
          const isSelected = selectedVehicleId === veh.id;
          const isMoving = veh.status !== 'idle';
          return (
            <g
              key={veh.id}
              onClick={(e) => {
                e.stopPropagation();
                onSelectVehicle(veh.id);
              }}
              className="cursor-pointer"
            >
              <circle
                cx={p.x}
                cy={p.y}
                r={isSelected ? '14' : '11'}
                fill={isMoving ? '#FFFFFF' : '#1F1F1F'}
                stroke={isSelected ? '#FF5A4F' : '#121212'}
                strokeWidth={isSelected ? '3' : '2.5'}
              />
              <text
                x={p.x}
                y={p.y + 4}
                fill={isMoving ? '#121212' : '#E6E6E6'}
                fontSize="10"
                fontWeight="800"
                textAnchor="middle"
              >
                {veh.name.slice(-2)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function HyderabadMap(props: HyderabadMapProps) {
  const [mapsLoadFailed, setMapsLoadFailed] = useState(false);

  const useLiveGoogleMaps = Boolean(MAPS_API_KEY) && !mapsLoadFailed;

  return (
    <div className="relative w-full h-[420px] sm:h-[480px] lg:h-[540px] rounded-[24px] overflow-hidden border border-[#2B2B2B] bg-[#161616]">
      {useLiveGoogleMaps ? (
        <APIProvider
          apiKey={MAPS_API_KEY}
          language="en"
          region="IN"
          onError={() => setMapsLoadFailed(true)}
        >
          <GoogleMap
            style={{ width: '100%', height: '100%' }}
            defaultCenter={HYDERABAD_CENTER}
            defaultZoom={12}
            mapId={MAPS_MAP_ID}
            colorScheme="DARK"
            gestureHandling="greedy"
            disableDefaultUI={false}
            streetViewControl={false}
            mapTypeControl={false}
            fullscreenControl={false}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            onClick={(ev) => {
              if (!props.floodPlacementMode) return;
              const latLng = ev.detail.latLng;
              if (latLng) {
                props.onMapClickPlaceOrRemoveFlood({ lat: latLng.lat, lng: latLng.lng });
              }
            }}
          >
            <GoogleMapOverlays
              vehicles={props.vehicles}
              floodZones={props.floodZones}
              latestReroute={props.latestReroute}
              onRemoveFloodZone={props.onRemoveFloodZone}
            />

            {props.suppliers.map((sup) => (
              <AdvancedMarker key={sup.id} position={sup.position} title={`${sup.name} (${sup.zoneLabel})`}>
                <div className="px-2.5 py-1 rounded-[12px] bg-[#1F1F1F] border border-[#E6E6E6] text-[#E6E6E6] text-[11px] font-bold whitespace-nowrap">
                  {sup.name} · {sup.zoneLabel}
                </div>
              </AdvancedMarker>
            ))}

            {props.camps.map((camp) => (
              <AdvancedMarker key={camp.id} position={camp.position} title={camp.name}>
                <div className="px-2.5 py-1 rounded-[12px] bg-[#D6D6D6] border border-[#121212] text-[#121212] text-[11px] font-extrabold whitespace-nowrap">
                  {camp.name}
                </div>
              </AdvancedMarker>
            ))}

            {props.vehicles.map((veh) => {
              const isSelected = props.selectedVehicleId === veh.id;
              const isMoving = veh.status !== 'idle';
              return (
                <AdvancedMarker
                  key={veh.id}
                  position={veh.telemetry.position}
                  title={`${veh.name} — Simulated GPS`}
                  onClick={() => props.onSelectVehicle(veh.id)}
                >
                  <button
                    type="button"
                    aria-label={`Select ${veh.name} at ${veh.telemetry.currentArea}`}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold border-2 cursor-pointer whitespace-nowrap ${
                      isMoving
                        ? 'bg-[#FFFFFF] text-[#121212]'
                        : 'bg-[#1F1F1F] text-[#E6E6E6]'
                    } ${isSelected ? 'border-[#FF5A4F]' : 'border-[#121212]'}`}
                  >
                    {veh.name}
                  </button>
                </AdvancedMarker>
              );
            })}
          </GoogleMap>
        </APIProvider>
      ) : (
        <FallbackVectorMap {...props} />
      )}

      {/* Compact Legend Bar (flat solid surface, zero glassmorphism) */}
      <div
        aria-label="Map legend"
        className="absolute bottom-3 left-3 right-3 sm:right-auto flex flex-wrap items-center gap-x-4 gap-y-1.5 bg-[#121212] border border-[#2B2B2B] rounded-full px-4 py-2 text-[11px] text-[#E6E6E6]"
      >
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="inline-block w-4 h-[3px] bg-[#FFFFFF]" aria-hidden="true" />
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
          <span
            className="inline-block w-3 h-3 rounded-full bg-[#FF5A4F]"
            aria-hidden="true"
          />
          Flood zone
        </span>
        <span className="text-[#9E9E9E] whitespace-nowrap">
          {useLiveGoogleMaps ? 'Google Maps Dark' : 'Hyderabad Vector Map'}
        </span>
      </div>
    </div>
  );
}
