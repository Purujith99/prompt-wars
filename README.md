# Relief Swarm — Hyderabad Flood Relief Logistics Simulator

Relief Swarm is a full-stack TypeScript (React + Express) single-dashboard simulator for flood relief logistics in Hyderabad. It runs completely free with **zero map API keys, credit cards, or billing required**, powered by **React Leaflet**, **OpenStreetMap**, **OSRM** for road-based routing, **Nominatim** for location search, and **Open-Meteo** for live weather, paired with deterministic logistics agents and optional Gemini operational explanations.

> **Simulation Notice**: All relief vehicles, GPS coordinates (**Simulated GPS**), suppliers, inventory levels, relief camps, and injected flood zones in this application are simulated for demonstration and planning purposes. Routing uses road-network free-flow travel times from OSRM without simulating live traffic data. This software is not intended for live emergency dispatch.

---

## Features

- **Zero-Key Open-Source Mapping & Routing**:
  - **React Leaflet + OpenStreetMap**: Interactive dark map with custom markers for suppliers, relief camps, vehicles, current browser GPS location, and searched places, plus full OpenStreetMap attribution.
  - **OSRM Road Routing**: Computes real road-based alternatives, perpendicular flood detours, distance (km), and estimated travel time (min) via a configurable OSRM server.
  - **Nominatim Location Search & Reverse Geocoding**: Search Hyderabad landmarks/areas, pick source & destination points, center the map, or inject flood zones at searched locations—throttled to <=1 req/s with caching to respect Nominatim public usage limits.
  - **Current Location**: Browser Geolocation API integration with clear permission and error handling.
- **Single Operational Dashboard**: Four responsive tabs (**Map**, **Requests**, **Stock**, **Agents**) with a side rail on desktop and a bottom bar on mobile.
- **Live Rerouting Highlight**: Invalidated routes render dashed while newly computed safe detours render black-highlighted white, paired with a prominent decision card explaining why the reroute occurred.
- **Simulate Flood Controls**: Click directly on the map to place or remove a red flood zone, or press **Flood active route** to inject a flood zone ahead of an in-transit vehicle.
- **Inventory Lifecycle**: Supplier stock is editable in whole numbers (`0–10,000`), reserved on assignment, and deducted on pickup.
- **Automated Deterministic Agents**:
  - **Weather Agent**: Evaluates live Hyderabad rainfall, precipitation probability, and wind from Open-Meteo and flags flood risk.
  - **Supply Agent**: Filters suppliers with sufficient unreserved stock and picks the quickest safe option.
  - **Route Agent**: Requests OSRM alternative road routes, rejects any path intersecting a flood zone, tries perpendicular detour waypoints when all direct routes cross a flood, and never permits an unsafe route.
  - **Coordinator Agent**: Dispatches vehicles by urgency (`Critical > High > Normal`) and executes all four deterministic replanning rules automatically.
- **Optional Gemini Advisory**: All safety, stock, and routing decisions are plain deterministic TypeScript. When `GEMINI_API_KEY` is configured on the server, Gemini writes short explanations and advises on competing urgent requests, falling back cleanly to deterministic summaries when omitted or unavailable.

---

## Architecture

```text
/
├── server.ts                  # Express server: Vite middleware, rate limiting, TTL caching,
│                              # /api/weather (Open-Meteo), /api/routes (OSRM),
│                              # /api/geocode/search & /reverse (Nominatim, 1 req/s throttle),
│                              # /api/explain & /api/advise (optional Gemini SDK)
├── src/
│   ├── data/
│   │   ├── types.ts           # Shared TypeScript domain contracts
│   │   └── hyderabad.ts       # Mock Hyderabad suppliers (A North, B East, C SW),
│   │                          # 5 items, 3 camps, 3 vehicles, localities & arterials
│   ├── services/
│   │   ├── geometry.ts        # Spherical segment-to-circle flood intersection & detours
│   │   ├── locationService.ts # Isolated LocationService + SimulatedLocationService
│   │   ├── routingService.ts  # /api/routes OSRM client + deterministic corridor fallback
│   │   ├── geocodingService.ts# /api/geocode Nominatim search & reverse geocoding client
│   │   ├── weatherService.ts  # /api/weather client
│   │   └── geminiAdvisorService.ts # /api/explain & /api/advise client with fallback
│   ├── agents/
│   │   ├── weatherAgent.ts    # Open-Meteo flood risk classifier
│   │   ├── routeAgent.ts      # Flood-free alternative & detour selector
│   │   ├── supplyAgent.ts     # Unreserved stock filter & fastest safe supplier selector
│   │   └── coordinatorAgent.ts # Priority dispatcher & 4 deterministic replanning rules
│   └── ui/
│       ├── NavigationRail.tsx # Desktop side rail / mobile bottom navigation
│       ├── HyderabadMap.tsx   # React Leaflet dark OSM map, custom markers, OSRM routes
│       ├── LocationRoutePanel.tsx # Nominatim search, current GPS, source/dest road route
│       ├── MapWorkspace.tsx   # KPIs, flood/playback controls, reroute card, fleet strip
│       ├── RequestsView.tsx   # Request submission, priority advice, queue
│       ├── StockView.tsx      # 0–10,000 supplier stock editor
│       └── AgentsView.tsx     # Filterable agent decision audit log
└── tests/
    └── reliefSwarm.test.ts    # Automated tests for supplier selection, flood math & all 4 rules
```

### Replanning Rules (Deterministic)

1. **New flood on active route**: Reroutes from the vehicle's current GPS position (preserving the old path as dashed and the new safe route as solid). If pre-pickup and the supplier corridor is cut off, switches to an alternate safe supplier.
2. **Stock drops before pickup**: Releases the reservation, switches to the quickest safe alternate supplier with enough available stock, and reroutes from the vehicle's current position.
3. **Stock drops after pickup**: Makes no change to the in-transit delivery because cargo was already deducted at pickup.
4. **Nothing can fulfill the request**: Marks the request **Pending**, releases any reservation, frees the vehicle to idle, and automatically retries whenever stock increases, a flood clears, or another vehicle finishes a delivery.

---

## Real-World GPS Deployment (`LocationService`)

Vehicle tracking is isolated behind the `LocationService` interface in `src/services/locationService.ts`. Today, `SimulatedLocationService` interpolates vehicle coordinates along active OSRM road polylines and labels all positions **`Simulated GPS`**.

To deploy Relief Swarm with real relief trucks in production:

1. Create a `DriverPhoneLocationService` implementing `LocationService` (with `sourceLabel: 'Driver Phone GPS'`).
2. Have each driver's mobile app stream authenticated GPS pings (`vehicleId`, `lat`, `lng`, `timestamp`) to a backend WebSocket or `POST /api/telemetry` endpoint with explicit, revocable driver consent.
3. Read each vehicle's latest phone fix inside `DriverPhoneLocationService.advanceVehicle(...)` and trigger arrival transitions when the driver enters a geofence around the supplier or relief camp.
4. Inject `DriverPhoneLocationService` in `src/App.tsx`—zero changes are needed in the Supply, Route, Coordinator agents, or React Leaflet overlays.

---

## Setup & Running Locally

### 1. Install dependencies

```bash
npm install
```

### 2. Optional configuration (no API keys required)

The app works immediately out of the box with no `.env` file. To point at self-hosted or custom open-source instances (recommended for high-volume production use), copy `.env.example` to `.env`:

| Variable | Default | Purpose |
| --- | --- | --- |
| `OSRM_BASE_URL` | `https://router.project-osrm.org` | Configurable OSRM routing server base URL (server-side). |
| `NOMINATIM_BASE_URL` | `https://nominatim.openstreetmap.org` | Configurable Nominatim geocoding server base URL (server-side). |
| `VITE_OSM_TILE_URL` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Configurable OpenStreetMap tile URL template (browser). |
| `VITE_OSM_TILE_ATTRIBUTION` | `© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors` | Tile attribution string displayed on the map. |
| `GEMINI_API_KEY` | *(optional)* | Server-side secret for Gemini short dispatch explanations & priority advice; deterministic fallback runs automatically when unset. |

### 3. Public API Usage Policy Compliance

- **Nominatim**: Server enforces a custom `User-Agent`, queues outbound requests to stay at <=1 request/second, caches search/reverse responses for 15 minutes, and rate-limits `/api/geocode/*`.
- **OSRM**: Server caches route calculations for 10 minutes, rate-limits `/api/routes`, never auto-retries `429`/`4xx` responses, and falls back gracefully to local corridor routing if unavailable.
- **OpenStreetMap Tiles**: Attribution is always visible on the map, and tile errors automatically fall back to standard OSM tiles with a dark filter.

### 4. Run development server, tests, and production build

```bash
npm run dev      # http://localhost:3000
npm test         # Runs tests/reliefSwarm.test.ts
npm run build    # Production bundle
NODE_ENV=production npm start
```
