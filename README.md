# Relief Swarm — Hyderabad Flood Relief Logistics Simulator

Relief Swarm is a full-stack TypeScript (React + Express) single-dashboard simulator for flood relief logistics in Hyderabad. It combines live Open-Meteo weather data, Google Maps and the Google Routes API, deterministic safety-first logistics agents, and Gemini-powered operational explanations and priority advice.

> **Simulation Notice**: All relief vehicles, GPS coordinates (**Simulated GPS**), suppliers, inventory levels, relief camps, and injected flood zones in this application are simulated for demonstration and planning purposes. This software is not intended for live emergency dispatch.

---

## Features

- **Single Operational Dashboard**: Four responsive tabs (**Map**, **Requests**, **Stock**, **Agents**) with a side rail on desktop and a bottom bar on mobile.
- **Live Rerouting Highlight**: Invalidated routes render dashed while newly computed safe detours render solid white, paired with a prominent decision card explaining why the reroute occurred.
- **Simulate Flood Controls**: Click directly on the map to place or remove a red flood zone, or press **Flood active route** to inject a flood zone ahead of an in-transit vehicle.
- **Inventory Lifecycle**: Supplier stock is editable in whole numbers (`0–10,000`), reserved on assignment, and deducted on pickup.
- **Automated Agents**:
  - **Weather Agent**: Evaluates live Hyderabad rainfall, precipitation probability, and wind from Open-Meteo and flags flood risk.
  - **Supply Agent**: Filters suppliers with sufficient unreserved stock and picks the quickest safe option.
  - **Route Agent**: Requests alternative routes, rejects any path intersecting a flood zone, tries perpendicular detour waypoints when all direct routes cross a flood, and never permits an unsafe route.
  - **Coordinator Agent**: Dispatches vehicles by urgency (`Critical > High > Normal`) and executes all four deterministic replanning rules automatically.
- **Scoped Gemini Usage**: All safety, stock, and routing decisions are plain deterministic TypeScript. Gemini (`gemini-4-hydrogen` via server-side `/api/explain` and `/api/advise`) is used strictly to write concise explanations and advise on competing urgent requests, with automatic deterministic fallback on failure.

---

## Architecture

```text
/
├── server.ts                  # Express server: Vite middleware, rate limiting, TTL caching,
│                              # /api/weather (Open-Meteo), /api/routes (Google Routes API),
│                              # /api/explain & /api/advise (Gemini SDK)
├── src/
│   ├── data/
│   │   ├── types.ts           # Shared TypeScript domain contracts
│   │   └── hyderabad.ts       # Mock Hyderabad suppliers (A North, B East, C SW),
│   │                          # 5 items, 2 camps, 3 vehicles, localities & arterials
│   ├── services/
│   │   ├── geometry.ts        # Spherical segment-to-circle flood intersection & detours
│   │   ├── locationService.ts # Isolated LocationService + SimulatedLocationService
│   │   ├── routingService.ts  # /api/routes client + deterministic corridor fallback
│   │   ├── weatherService.ts  # /api/weather client
│   │   └── geminiAdvisorService.ts # /api/explain & /api/advise client with fallback
│   ├── agents/
│   │   ├── weatherAgent.ts    # Open-Meteo flood risk classifier
│   │   ├── routeAgent.ts      # Flood-free alternative & detour selector
│   │   ├── supplyAgent.ts     # Unreserved stock filter & fastest safe supplier selector
│   │   └── coordinatorAgent.ts # Priority dispatcher & 4 deterministic replanning rules
│   └── ui/
│       ├── NavigationRail.tsx # Desktop side rail / mobile bottom navigation
│       ├── HyderabadMap.tsx   # @vis.gl/react-google-maps dark map + vector fallback
│       ├── MapWorkspace.tsx   # KPIs, flood/playback controls, reroute card, fleet strip
│       ├── RequestsView.tsx   # Request submission, Gemini priority advice, queue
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

Vehicle tracking is isolated behind the `LocationService` interface in `src/services/locationService.ts`. Today, `SimulatedLocationService` interpolates vehicle coordinates along active polylines and labels all positions **`Simulated GPS`**.

To deploy Relief Swarm with real relief trucks in production:

1. Create a `DriverPhoneLocationService` implementing `LocationService` (with `sourceLabel: 'Driver Phone GPS'`).
2. Have each driver's mobile app stream authenticated GPS pings (`vehicleId`, `lat`, `lng`, `speedMps`, `timestamp`) to a backend WebSocket or `POST /api/telemetry` endpoint with explicit, revocable driver consent.
3. Read each vehicle's latest phone fix inside `DriverPhoneLocationService.advanceVehicle(...)` and trigger arrival transitions when the driver enters a geofence around the supplier or relief camp.
4. Inject `DriverPhoneLocationService` in `src/App.tsx`—zero changes are needed in the Supply, Route, Coordinator agents, or map overlays.

---

## Setup & Running Locally

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env` and populate your keys:

| Variable | Scope | Purpose & Recommended Restriction |
| --- | --- | --- |
| `GEMINI_API_KEY` | Server only (`process.env`) | Server-side Gemini explanations & priority advice. Never expose to the browser. |
| `GOOGLE_ROUTES_API_KEY` | Server only (`process.env`) | Server-side proxy to `routes.googleapis.com/directions/v2:computeRoutes`. Restrict in Google Cloud to the **Routes API** and server IP. |
| `VITE_GOOGLE_MAPS_API_KEY` | Browser (`import.meta.env`) | Renders the interactive Google Map via `@vis.gl/react-google-maps`. **Use a separate key** restricted to **HTTP referrers** and **Maps JavaScript API** only. |
| `VITE_GOOGLE_MAPS_MAP_ID` | Browser (`import.meta.env`) | Optional Cloud-styled Map ID (defaults to `DEMO_MAP_ID`). |

> If `VITE_GOOGLE_MAPS_API_KEY` is omitted, Relief Swarm automatically renders an interactive dark Hyderabad vector corridor map so flood placement, vehicle tracking, and dashed-vs-solid rerouting remain fully testable.

### 3. Run the development server

```bash
npm run dev
```

Open `http://localhost:3000`.

### 4. Run automated tests

```bash
npm test
```

Runs `tests/reliefSwarm.test.ts` covering supplier selection, flood-zone polyline intersection, detour routing, and all four replanning rules.

### 5. Build for production

```bash
npm run build
NODE_ENV=production npm start
```
