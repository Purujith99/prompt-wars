import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HYDERABAD_CENTER = { lat: 17.385, lng: 78.4867 };

interface LatLng {
  lat: number;
  lng: number;
}

interface RouteCandidatePayload {
  id: string;
  label: string;
  path: LatLng[];
  distanceMeters: number;
  durationSeconds: number;
  source: 'google-routes' | 'corridor-fallback';
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const weatherCache: { entry: CacheEntry<unknown> | null } = { entry: null };
const routeCache = new Map<string, CacheEntry<RouteCandidatePayload[]>>();
const MAX_ROUTE_CACHE = 400;
const WEATHER_TTL_MS = 5 * 60 * 1000;
const ROUTE_TTL_MS = 10 * 60 * 1000;

function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const record = hits.get(ip);

    if (!record || now > record.resetAt) {
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      if (hits.size > 2000) {
        for (const [key, val] of hits.entries()) {
          if (now > val.resetAt) hits.delete(key);
        }
      }
      next();
      return;
    }

    record.count += 1;
    if (record.count > maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait before retrying.',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    next();
  };
}

function isValidLatLng(value: unknown): value is LatLng {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  const lat = candidate.lat;
  const lng = candidate.lng;
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function isConfiguredSecret(value: string | undefined): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  return trimmed.length > 8 && !trimmed.startsWith('MY_');
}

function decodeEncodedPolyline(encoded: string): LatLng[] {
  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    result = 0;
    shift = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }

  return points;
}

function haversineMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function pathLengthMeters(pts: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += haversineMeters(pts[i - 1], pts[i]);
  }
  return total;
}

function sampleArcPath(start: LatLng, end: LatLng, offsetFactor: number, segments = 16): LatLng[] {
  const dLat = end.lat - start.lat;
  const dLng = end.lng - start.lng;
  const len = Math.hypot(dLat, dLng) || 0.0001;
  // Perpendicular unit vector scaled by arc bow factor
  const perpLat = -dLng / len;
  const perpLng = dLat / len;
  const bow = Math.min(0.055, Math.max(0.008, len * Math.abs(offsetFactor))) * Math.sign(offsetFactor);

  const pts: LatLng[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const wave = Math.sin(Math.PI * t);
    // Add deterministic road-grid inflection for realistic urban routing feel
    const micro = Math.sin(Math.PI * 3 * t) * 0.0012 * (offsetFactor === 0 ? 1 : Math.sign(offsetFactor));
    pts.push({
      lat: Number((start.lat + dLat * t + perpLat * (bow * wave + micro)).toFixed(6)),
      lng: Number((start.lng + dLng * t + perpLng * (bow * wave + micro)).toFixed(6)),
    });
  }
  return pts;
}

function buildViaPath(start: LatLng, via: LatLng, end: LatLng): LatLng[] {
  const leg1 = sampleArcPath(start, via, 0.04, 10);
  const leg2 = sampleArcPath(via, end, -0.04, 10);
  return [...leg1, ...leg2.slice(1)];
}

function buildCorridorFallbackRoutes(
  origin: LatLng,
  destination: LatLng,
  viaWaypoint?: LatLng,
): RouteCandidatePayload[] {
  const urbanSpeedMps = 7.8; // ~28 km/h flood-cautious urban relief speed

  if (viaWaypoint) {
    const viaPath = buildViaPath(origin, viaWaypoint, destination);
    const dist = Math.round(pathLengthMeters(viaPath) * 1.12);
    return [
      {
        id: 'corridor-detour',
        label: 'Detour corridor via safe waypoint',
        path: viaPath,
        distanceMeters: dist,
        durationSeconds: Math.max(60, Math.round(dist / urbanSpeedMps)),
        source: 'corridor-fallback',
      },
    ];
  }

  const variants: Array<{ id: string; label: string; bow: number; speedMult: number }> = [
    { id: 'corridor-primary', label: 'Primary arterial corridor', bow: 0.02, speedMult: 1.0 },
    { id: 'corridor-east', label: 'Outer east bypass corridor', bow: 0.28, speedMult: 0.94 },
    { id: 'corridor-west', label: 'Outer west bypass corridor', bow: -0.28, speedMult: 0.92 },
  ];

  return variants.map((v) => {
    const pathPts = sampleArcPath(origin, destination, v.bow, 18);
    const dist = Math.round(pathLengthMeters(pathPts) * 1.15);
    return {
      id: v.id,
      label: v.label,
      path: pathPts,
      distanceMeters: dist,
      durationSeconds: Math.max(60, Math.round(dist / (urbanSpeedMps * v.speedMult))),
      source: 'corridor-fallback',
    };
  });
}

function describeWmoCode(code: number): string {
  const map: Record<number, string> = {
    0: 'Clear sky',
    1: 'Mainly clear',
    2: 'Partly cloudy',
    3: 'Overcast',
    45: 'Fog',
    48: 'Depositing rime fog',
    51: 'Light drizzle',
    53: 'Moderate drizzle',
    55: 'Dense drizzle',
    61: 'Slight rain',
    63: 'Moderate rain',
    65: 'Heavy rain',
    80: 'Slight rain showers',
    81: 'Moderate rain showers',
    82: 'Violent rain showers',
    95: 'Thunderstorm',
    96: 'Thunderstorm with hail',
    99: 'Severe thunderstorm with hail',
  };
  return map[code] ?? 'Monsoon cloud cover';
}

function parseDurationSeconds(durationStr: unknown): number {
  if (typeof durationStr !== 'string') return 600;
  const match = durationStr.match(/^(\d+(?:\.\d+)?)s$/);
  return match ? Math.max(60, Math.round(Number(match[1]))) : 600;
}

function getGeminiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY;
  if (!isConfiguredSecret(key)) return null;
  return new GoogleGenAI({
    apiKey: key.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateGeminiText(systemInstruction: string, prompt: string): Promise<string | null> {
  const ai = getGeminiClient();
  if (!ai) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);

  try {
    const result = await Promise.race([
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
      new Promise<null>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('Gemini timeout')));
      }),
    ]);

    const text = result?.text?.trim();
    return text && text.length > 0 ? text : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function buildRouteCacheKey(origin: LatLng, destination: LatLng, viaWaypoint?: LatLng): string {
  const o = `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}`;
  const d = `${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}`;
  const v = viaWaypoint ? `${viaWaypoint.lat.toFixed(4)},${viaWaypoint.lng.toFixed(4)}` : 'direct';
  return `${o}|${d}|${v}`;
}

function setRouteCache(key: string, value: RouteCandidatePayload[]): void {
  if (routeCache.size >= MAX_ROUTE_CACHE) {
    const oldestKey = routeCache.keys().next().value;
    if (oldestKey) routeCache.delete(oldestKey);
  }
  routeCache.set(key, { value, expiresAt: Date.now() + ROUTE_TTL_MS });
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  const generalApiLimiter = createRateLimiter(120, 60_000);
  const aiApiLimiter = createRateLimiter(30, 60_000);

  app.use('/api', generalApiLimiter);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      city: 'Hyderabad',
      routesApiConfigured: isConfiguredSecret(process.env.GOOGLE_ROUTES_API_KEY),
      geminiConfigured: isConfiguredSecret(process.env.GEMINI_API_KEY),
    });
  });

  app.get('/api/weather', async (_req: Request, res: Response) => {
    const now = Date.now();
    if (weatherCache.entry && now < weatherCache.entry.expiresAt) {
      res.json({ ...(weatherCache.entry.value as Record<string, unknown>), cached: true });
      return;
    }

    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${HYDERABAD_CENTER.lat}&longitude=${HYDERABAD_CENTER.lng}` +
      `&current=temperature_2m,relative_humidity_2m,precipitation,rain,weather_code,wind_speed_10m` +
      `&hourly=precipitation_probability,rain&forecast_days=1&timezone=Asia%2FKolkata`;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const upstream = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);

      if (!upstream.ok) {
        throw new Error(`Open-Meteo HTTP ${upstream.status}`);
      }

      const data = (await upstream.json()) as {
        current?: {
          temperature_2m?: number;
          relative_humidity_2m?: number;
          precipitation?: number;
          rain?: number;
          weather_code?: number;
          wind_speed_10m?: number;
          time?: string;
        };
        hourly?: {
          precipitation_probability?: number[];
          rain?: number[];
        };
      };

      const cur = data.current ?? {};
      const nextHoursProbs = (data.hourly?.precipitation_probability ?? []).slice(0, 6);
      const maxPrecipProbability =
        nextHoursProbs.length > 0 ? Math.max(...nextHoursProbs.filter((n) => Number.isFinite(n))) : 0;

      const payload = {
        city: 'Hyderabad',
        temperatureC: Number((cur.temperature_2m ?? 28).toFixed(1)),
        humidityPercent: Math.round(cur.relative_humidity_2m ?? 72),
        rainMmPerHour: Number((cur.rain ?? cur.precipitation ?? 0).toFixed(1)),
        windKph: Number((cur.wind_speed_10m ?? 12).toFixed(1)),
        weatherCode: cur.weather_code ?? 3,
        condition: describeWmoCode(cur.weather_code ?? 3),
        maxPrecipProbability: Math.round(maxPrecipProbability),
        observedAt: cur.time ?? new Date().toISOString(),
        fetchedAt: new Date().toISOString(),
        source: 'open-meteo',
      };

      weatherCache.entry = { value: payload, expiresAt: now + WEATHER_TTL_MS };
      res.json({ ...payload, cached: false });
    } catch {
      const fallback = {
        city: 'Hyderabad',
        temperatureC: 27.5,
        humidityPercent: 84,
        rainMmPerHour: 4.2,
        windKph: 18.0,
        weatherCode: 61,
        condition: 'Slight rain (offline fallback)',
        maxPrecipProbability: 65,
        observedAt: new Date().toISOString(),
        fetchedAt: new Date().toISOString(),
        source: 'fallback',
        cached: false,
      };
      res.json(fallback);
    }
  });

  app.post('/api/routes', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const origin = body?.origin;
    const destination = body?.destination;
    const viaWaypoint = body?.viaWaypoint;

    if (!isValidLatLng(origin) || !isValidLatLng(destination)) {
      res.status(400).json({ error: 'Valid origin and destination coordinates are required.' });
      return;
    }

    if (viaWaypoint !== undefined && viaWaypoint !== null && !isValidLatLng(viaWaypoint)) {
      res.status(400).json({ error: 'viaWaypoint must contain finite lat and lng values.' });
      return;
    }

    const validVia = viaWaypoint && isValidLatLng(viaWaypoint) ? viaWaypoint : undefined;
    const cacheKey = buildRouteCacheKey(origin, destination, validVia);
    const cached = routeCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      res.json({ routes: cached.value, cached: true });
      return;
    }

    const routesKey = process.env.GOOGLE_ROUTES_API_KEY;
    if (isConfiguredSecret(routesKey)) {
      try {
        const googleBody: Record<string, unknown> = {
          origin: {
            location: { latLng: { latitude: origin.lat, longitude: origin.lng } },
          },
          destination: {
            location: { latLng: { latitude: destination.lat, longitude: destination.lng } },
          },
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
          computeAlternativeRoutes: !validVia,
        };

        if (validVia) {
          googleBody.intermediates = [
            {
              location: { latLng: { latitude: validVia.lat, longitude: validVia.lng } },
              via: true,
            },
          ];
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        const upstream = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': routesKey.trim(),
            'X-Goog-FieldMask':
              'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.routeLabels,routes.description',
          },
          body: JSON.stringify(googleBody),
          signal: controller.signal,
        });
        clearTimeout(timer);

        // Halt immediately on 400, 403, 429 without automatic retry
        if (upstream.ok) {
          const data = (await upstream.json()) as {
            routes?: Array<{
              distanceMeters?: number;
              duration?: string;
              description?: string;
              routeLabels?: string[];
              polyline?: { encodedPolyline?: string };
            }>;
          };

          const parsed: RouteCandidatePayload[] = (data.routes ?? [])
            .map((route, idx): RouteCandidatePayload | null => {
              const encoded = route.polyline?.encodedPolyline;
              if (!encoded) return null;
              const decoded = decodeEncodedPolyline(encoded);
              if (decoded.length < 2) return null;
              return {
                id: `google-route-${idx}`,
                label:
                  route.description ||
                  (route.routeLabels?.includes('DEFAULT_ROUTE')
                    ? 'Primary Google route'
                    : `Alternative Google route ${idx + 1}`),
                path: decoded,
                distanceMeters: Math.max(100, Math.round(route.distanceMeters ?? pathLengthMeters(decoded))),
                durationSeconds: parseDurationSeconds(route.duration),
                source: 'google-routes',
              };
            })
            .filter((item): item is RouteCandidatePayload => item !== null);

          if (parsed.length > 0) {
            setRouteCache(cacheKey, parsed);
            res.json({ routes: parsed, cached: false });
            return;
          }
        }
      } catch {
        // Fall through cleanly to deterministic corridor fallback
      }
    }

    const fallbackRoutes = buildCorridorFallbackRoutes(origin, destination, validVia);
    setRouteCache(cacheKey, fallbackRoutes);
    res.json({ routes: fallbackRoutes, cached: false });
  });

  app.post('/api/explain', aiApiLimiter, async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const eventType = typeof body?.eventType === 'string' ? body.eventType.slice(0, 60) : 'replan';
    const vehicleName = typeof body?.vehicleName === 'string' ? body.vehicleName.slice(0, 60) : 'Vehicle';
    const item = typeof body?.item === 'string' ? body.item.slice(0, 40) : 'supplies';
    const quantity = typeof body?.quantity === 'number' && Number.isFinite(body.quantity) ? Math.round(body.quantity) : 0;
    const campName = typeof body?.campName === 'string' ? body.campName.slice(0, 80) : 'relief camp';
    const supplierName = typeof body?.supplierName === 'string' ? body.supplierName.slice(0, 80) : 'supplier';
    const reason = typeof body?.reason === 'string' ? body.reason.slice(0, 240) : 'Safety or inventory conditions changed.';
    const oldMinutes =
      typeof body?.oldDurationSec === 'number' && Number.isFinite(body.oldDurationSec)
        ? Math.max(1, Math.round(body.oldDurationSec / 60))
        : null;
    const newMinutes =
      typeof body?.newDurationSec === 'number' && Number.isFinite(body.newDurationSec)
        ? Math.max(1, Math.round(body.newDurationSec / 60))
        : null;

    const etaDelta =
      oldMinutes !== null && newMinutes !== null
        ? ` ETA adjusted from ${oldMinutes} min to ${newMinutes} min.`
        : newMinutes !== null
          ? ` Updated ETA is ${newMinutes} min.`
          : '';

    const fallbackText = `${vehicleName} (${quantity} ${item} for ${campName}): ${reason}${etaDelta}`;

    const systemInstruction =
      'You are a terse disaster logistics dispatch narrator for Hyderabad flood relief. Write strictly 1 to 2 plain-text sentences explaining why the deterministic routing or supply system took this action. No markdown, no bullet points, no emoji, and never invent locations or numbers not provided.';

    const prompt = `Event: ${eventType}\nVehicle: ${vehicleName}\nCargo: ${quantity} ${item}\nSupplier: ${supplierName}\nDestination: ${campName}\nDeterministic reason: ${reason}\nOld ETA minutes: ${oldMinutes ?? 'n/a'}\nNew ETA minutes: ${newMinutes ?? 'n/a'}`;

    const aiText = await generateGeminiText(systemInstruction, prompt);
    res.json({
      explanation: aiText ?? fallbackText,
      source: aiText ? 'gemini' : 'fallback',
    });
  });

  app.post('/api/advise', aiApiLimiter, async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const rawRequests = Array.isArray(body?.competingRequests) ? body.competingRequests.slice(0, 8) : [];
    const availableVehicles =
      typeof body?.availableVehicles === 'number' && Number.isFinite(body.availableVehicles)
        ? Math.max(0, Math.round(body.availableVehicles))
        : 0;
    const activeFloods =
      typeof body?.activeFloods === 'number' && Number.isFinite(body.activeFloods)
        ? Math.max(0, Math.round(body.activeFloods))
        : 0;

    if (rawRequests.length < 2) {
      res.status(400).json({ error: 'At least two competing requests are required for priority advice.' });
      return;
    }

    const sanitized = rawRequests.map((r) => {
      const rec = (r ?? {}) as Record<string, unknown>;
      return {
        campName: String(rec.campName ?? 'Camp').slice(0, 60),
        item: String(rec.item ?? 'supplies').slice(0, 40),
        quantity: typeof rec.quantity === 'number' && Number.isFinite(rec.quantity) ? Math.round(rec.quantity) : 0,
        urgency: String(rec.urgency ?? 'normal').slice(0, 20),
        status: String(rec.status ?? 'pending').slice(0, 30),
      };
    });

    const urgencyRank: Record<string, number> = { critical: 3, high: 2, normal: 1 };
    const sorted = [...sanitized].sort(
      (a, b) => (urgencyRank[b.urgency] ?? 0) - (urgencyRank[a.urgency] ?? 0) || b.quantity - a.quantity,
    );
    const top = sorted[0];
    const fallbackAdvice = `Prioritize ${top.campName} (${top.quantity} ${top.item}, ${top.urgency} urgency) first while ${availableVehicles} vehicle(s) are free across ${activeFloods} active flood zone(s); queue remaining dispatches in strict urgency order.`;

    const systemInstruction =
      'You are a flood relief dispatch advisor for Hyderabad. Given competing urgent supply requests, provide 2 concise plain-text sentences of practical prioritization advice balancing medical/water criticality and vehicle availability. No markdown, no emoji, no lists. Do not claim to override automated safety checks.';

    const prompt = `Competing requests: ${JSON.stringify(sanitized)}\nFree vehicles: ${availableVehicles}\nActive flood zones: ${activeFloods}`;

    const aiText = await generateGeminiText(systemInstruction, prompt);
    res.json({
      advice: aiText ?? fallbackAdvice,
      source: aiText ? 'gemini' : 'fallback',
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Relief Swarm server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Relief Swarm server:', err);
  process.exit(1);
});
