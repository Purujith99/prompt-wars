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
const PUBLIC_API_USER_AGENT = 'ReliefSwarm-Hyderabad-Logistics/1.0 (+https://openstreetmap.org/copyright)';

const DEFAULT_OSRM_BASE_URL = 'https://router.project-osrm.org';
const DEFAULT_NOMINATIM_BASE_URL = 'https://nominatim.openstreetmap.org';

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
  source: 'osrm' | 'corridor-fallback';
}

interface GeocodedPlacePayload {
  id: string;
  shortName: string;
  displayName: string;
  lat: number;
  lng: number;
  category: string;
  source: 'nominatim';
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const weatherCache: { entry: CacheEntry<unknown> | null } = { entry: null };
const routeCache = new Map<string, CacheEntry<RouteCandidatePayload[]>>();
const geocodeSearchCache = new Map<string, CacheEntry<GeocodedPlacePayload[]>>();
const geocodeReverseCache = new Map<string, CacheEntry<GeocodedPlacePayload>>();

const MAX_ROUTE_CACHE = 400;
const MAX_GEOCODE_CACHE = 300;
const WEATHER_TTL_MS = 5 * 60 * 1000;
const ROUTE_TTL_MS = 10 * 60 * 1000;
const GEOCODE_TTL_MS = 15 * 60 * 1000;

// Enforce Nominatim public API usage policy (<= 1 request per second)
let nominatimQueueTail: Promise<void> = Promise.resolve();
let lastNominatimRequestAt = 0;

// Serialize/pace outbound OSRM calls (~120ms gap) and deduplicate concurrent identical queries
let osrmQueueTail: Promise<void> = Promise.resolve();
let lastOsrmRequestAt = 0;
const inFlightRouteRequests = new Map<string, Promise<RouteCandidatePayload[] | null>>();

function scheduleOsrmSlot<T>(task: () => Promise<T>): Promise<T> {
  const run = osrmQueueTail.then(async () => {
    const now = Date.now();
    const waitMs = Math.max(0, 120 - (now - lastOsrmRequestAt));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastOsrmRequestAt = Date.now();
    return task();
  });
  osrmQueueTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function scheduleNominatimSlot<T>(task: () => Promise<T>): Promise<T> {
  const run = nominatimQueueTail.then(async () => {
    const now = Date.now();
    const waitMs = Math.max(0, 1100 - (now - lastNominatimRequestAt));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastNominatimRequestAt = Date.now();
    return task();
  });
  nominatimQueueTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function isBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '::ffff:127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower === '0:0:0:0' ||
    lower === '169.254.169.254' ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\./.test(lower) || /^192\.168\./.test(lower) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)) {
    return true;
  }
  return false;
}

function resolveConfiguredEndpoint(envValue: string | undefined, fallbackUrl: string): string {
  if (!envValue || !envValue.trim()) return fallbackUrl;
  try {
    const parsed = new URL(envValue.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return fallbackUrl;
    }
    if (isBlockedHost(parsed.hostname)) {
      return fallbackUrl;
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return fallbackUrl;
  }
}

const OSRM_BASE_URL = resolveConfiguredEndpoint(process.env.OSRM_BASE_URL, DEFAULT_OSRM_BASE_URL);
const NOMINATIM_BASE_URL = resolveConfiguredEndpoint(
  process.env.NOMINATIM_BASE_URL,
  DEFAULT_NOMINATIM_BASE_URL,
);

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
  const perpLat = -dLng / len;
  const perpLng = dLat / len;
  const bow = Math.min(0.055, Math.max(0.008, len * Math.abs(offsetFactor))) * Math.sign(offsetFactor);

  const pts: LatLng[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const wave = Math.sin(Math.PI * t);
    const micro =
      Math.sin(Math.PI * 3 * t) * 0.0012 * (offsetFactor === 0 ? 1 : Math.sign(offsetFactor));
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
  const urbanSpeedMps = 7.8; // Static road-speed estimate (no simulated live traffic)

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

function setBoundedCache<T>(
  cache: Map<string, CacheEntry<T>>,
  maxSize: number,
  key: string,
  value: T,
  ttlMs: number,
): void {
  if (cache.size >= maxSize) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(self)');
    next();
  });
  app.use(express.json({ limit: '64kb' }));

  const generalApiLimiter = createRateLimiter(120, 60_000);
  const geocodeLimiter = createRateLimiter(25, 60_000);
  const aiApiLimiter = createRateLimiter(30, 60_000);

  app.use('/api', generalApiLimiter);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      city: 'Hyderabad',
      routingProvider: 'osrm',
      geocoder: 'nominatim',
      osrmBaseUrl: OSRM_BASE_URL,
      nominatimBaseUrl: NOMINATIM_BASE_URL,
      geminiConfigured: isConfiguredSecret(process.env.GEMINI_API_KEY),
    });
  });

  app.get('/api/weather', async (req: Request, res: Response) => {
    const now = Date.now();
    const forceRefresh = req.query.force === '1' || req.query.force === 'true';
    if (!forceRefresh && weatherCache.entry && now < weatherCache.entry.expiresAt) {
      res.json({ ...(weatherCache.entry.value as Record<string, unknown>), cached: true });
      return;
    }

    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${HYDERABAD_CENTER.lat}&longitude=${HYDERABAD_CENTER.lng}` +
      `&current=temperature_2m,relative_humidity_2m,precipitation,rain,weather_code,wind_speed_10m` +
      `&hourly=precipitation_probability,rain&forecast_days=2&timezone=Asia%2FKolkata`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const upstream = await fetch(url, {
        headers: { 'User-Agent': PUBLIC_API_USER_AGENT },
        signal: controller.signal,
      });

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
          time?: string[];
          precipitation_probability?: number[];
          rain?: number[];
        };
      };

      const cur = data.current ?? {};
      const hourlyTimes = data.hourly?.time ?? [];
      const hourlyProbs = data.hourly?.precipitation_probability ?? [];
      const hourlyRains = data.hourly?.rain ?? [];

      const currentHourPrefix = typeof cur.time === 'string' ? cur.time.slice(0, 13) : '';
      let startIdx = 0;
      if (currentHourPrefix && hourlyTimes.length > 0) {
        const matchedIdx = hourlyTimes.findIndex((t) => t.slice(0, 13) >= currentHourPrefix);
        startIdx = matchedIdx >= 0 ? matchedIdx : 0;
      }

      const endIdx = Math.min(hourlyTimes.length || hourlyProbs.length, startIdx + 6);
      const nextHoursProbs = hourlyProbs
        .slice(startIdx, endIdx)
        .filter((n) => typeof n === 'number' && Number.isFinite(n));
      const nextHoursRains = hourlyRains
        .slice(startIdx, endIdx)
        .filter((n) => typeof n === 'number' && Number.isFinite(n));

      const maxPrecipProbability = nextHoursProbs.length > 0 ? Math.max(...nextHoursProbs) : 0;
      const forecastRainMmPerHour =
        nextHoursRains.length > 0 ? Number(Math.max(...nextHoursRains).toFixed(1)) : 0;

      const nextHours = Array.from({ length: Math.max(0, endIdx - startIdx) }, (_, offset) => {
        const idx = startIdx + offset;
        return {
          time: hourlyTimes[idx] ?? '',
          precipProbability: Math.round(hourlyProbs[idx] ?? 0),
          rainMm: Number((hourlyRains[idx] ?? 0).toFixed(1)),
        };
      });

      const payload = {
        city: 'Hyderabad',
        temperatureC: Number((cur.temperature_2m ?? 28).toFixed(1)),
        humidityPercent: Math.round(cur.relative_humidity_2m ?? 72),
        rainMmPerHour: Number((cur.rain ?? cur.precipitation ?? 0).toFixed(1)),
        forecastRainMmPerHour,
        windKph: Number((cur.wind_speed_10m ?? 12).toFixed(1)),
        weatherCode: cur.weather_code ?? 3,
        condition: describeWmoCode(cur.weather_code ?? 3),
        maxPrecipProbability: Math.round(maxPrecipProbability),
        nextHours,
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
        forecastRainMmPerHour: 5.5,
        windKph: 18.0,
        weatherCode: 61,
        condition: 'Slight rain (offline fallback)',
        maxPrecipProbability: 65,
        nextHours: [],
        observedAt: new Date().toISOString(),
        fetchedAt: new Date().toISOString(),
        source: 'fallback',
        cached: false,
      };
      res.json(fallback);
    } finally {
      clearTimeout(timer);
    }
  });

  // Road-based routing via configurable OSRM endpoint (free, open-source, no API keys, no simulated traffic)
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

    const coordsList = validVia
      ? [origin, validVia, destination]
      : [origin, destination];
    const coordsPath = coordsList
      .map((pt) => `${pt.lng.toFixed(6)},${pt.lat.toFixed(6)}`)
      .join(';');
    const osrmUrl =
      `${OSRM_BASE_URL}/route/v1/driving/${coordsPath}` +
      `?alternatives=${validVia ? 'false' : '3'}&overview=full&geometries=geojson&steps=false`;

    let pending = inFlightRouteRequests.get(cacheKey);
    if (!pending) {
      pending = scheduleOsrmSlot(async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
          const upstream = await fetch(osrmUrl, {
            headers: {
              'User-Agent': PUBLIC_API_USER_AGENT,
              Accept: 'application/json',
            },
            signal: controller.signal,
          });

          // Respect public OSRM usage limits: never auto-retry 429 or 4xx errors
          if (!upstream.ok) {
            return null;
          }

          const data = (await upstream.json()) as {
            code?: string;
            routes?: Array<{
              distance?: number;
              duration?: number;
              legs?: Array<{ summary?: string }>;
              geometry?: {
                type?: string;
                coordinates?: Array<[number, number]>;
              };
            }>;
          };

          if (data.code === 'Ok' && Array.isArray(data.routes)) {
            const parsed: RouteCandidatePayload[] = data.routes
              .map((route, idx): RouteCandidatePayload | null => {
                const rawCoords = route.geometry?.coordinates;
                if (!Array.isArray(rawCoords) || rawCoords.length < 2) return null;

                const pathPts: LatLng[] = rawCoords
                  .filter(
                    (pair): pair is [number, number] =>
                      Array.isArray(pair) &&
                      pair.length >= 2 &&
                      Number.isFinite(pair[0]) &&
                      Number.isFinite(pair[1]),
                  )
                  .map(([lng, lat]) => ({ lat, lng }));

                if (pathPts.length < 2) return null;

                const summary = (route.legs ?? [])
                  .map((leg) => leg.summary?.trim())
                  .filter((s): s is string => Boolean(s))
                  .join(' / ');

                return {
                  id: `osrm-route-${idx}`,
                  label:
                    summary ||
                    (validVia
                      ? 'OSRM road detour'
                      : idx === 0
                        ? 'OSRM primary road route'
                        : `OSRM alternative road route ${idx + 1}`),
                  path: pathPts,
                  distanceMeters: Math.max(
                    100,
                    Math.round(route.distance ?? pathLengthMeters(pathPts)),
                  ),
                  durationSeconds: Math.max(60, Math.round(route.duration ?? 600)),
                  source: 'osrm',
                };
              })
              .filter((item): item is RouteCandidatePayload => item !== null);

            if (parsed.length > 0) {
              return parsed;
            }
          }
          return null;
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      }).finally(() => {
        inFlightRouteRequests.delete(cacheKey);
      });

      inFlightRouteRequests.set(cacheKey, pending);
    }

    const osrmRoutes = await pending;
    if (osrmRoutes && osrmRoutes.length > 0) {
      setBoundedCache(routeCache, MAX_ROUTE_CACHE, cacheKey, osrmRoutes, ROUTE_TTL_MS);
      res.json({ routes: osrmRoutes, cached: false });
      return;
    }

    const fallbackRoutes = buildCorridorFallbackRoutes(origin, destination, validVia);
    res.json({
      routes: fallbackRoutes,
      cached: false,
      fallbackNotice: 'OSRM unreachable; using corridor fallback.',
    });
  });

  // Location search via configurable Nominatim endpoint (1 req/s throttled + cached)
  app.get('/api/geocode/search', geocodeLimiter, async (req: Request, res: Response) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (rawQuery.length < 2 || rawQuery.length > 120) {
      res.status(400).json({ error: 'Search query must be between 2 and 120 characters.' });
      return;
    }

    const cacheKey = rawQuery.toLowerCase();
    const cached = geocodeSearchCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      res.json({ results: cached.value, cached: true });
      return;
    }

    const searchParams = new URLSearchParams({
      q: `${rawQuery}, Hyderabad, Telangana, India`,
      format: 'jsonv2',
      addressdetails: '1',
      limit: '5',
      viewbox: '78.28,17.58,78.68,17.22',
      bounded: '0',
    });

    const url = `${NOMINATIM_BASE_URL}/search?${searchParams.toString()}`;

    try {
      const results = await scheduleNominatimSlot(async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        try {
          const upstream = await fetch(url, {
            headers: {
              'User-Agent': PUBLIC_API_USER_AGENT,
              Accept: 'application/json',
              'Accept-Language': 'en',
            },
            signal: controller.signal,
          });

          if (upstream.status === 429) {
            throw new Error('RATE_LIMITED');
          }
          if (!upstream.ok) {
            throw new Error(`Nominatim HTTP ${upstream.status}`);
          }

          const rawList = (await upstream.json()) as Array<{
            place_id?: number | string;
            display_name?: string;
            name?: string;
            lat?: string;
            lon?: string;
            type?: string;
            category?: string;
          }>;

          return rawList
            .map((item, idx): GeocodedPlacePayload | null => {
              const lat = Number(item.lat);
              const lng = Number(item.lon);
              if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
              const displayName = (item.display_name ?? rawQuery).trim();
              const shortName =
                (item.name && item.name.trim()) ||
                displayName.split(',')[0]?.trim() ||
                rawQuery;

              return {
                id: `nom-${item.place_id ?? idx}`,
                shortName,
                displayName,
                lat,
                lng,
                category: item.type || item.category || 'place',
                source: 'nominatim',
              };
            })
            .filter((entry): entry is GeocodedPlacePayload => entry !== null);
        } finally {
          clearTimeout(timer);
        }
      });

      setBoundedCache(geocodeSearchCache, MAX_GEOCODE_CACHE, cacheKey, results, GEOCODE_TTL_MS);
      res.json({ results, cached: false });
    } catch (err) {
      const isRateLimit = err instanceof Error && err.message === 'RATE_LIMITED';
      res.status(isRateLimit ? 429 : 502).json({
        error: isRateLimit
          ? 'OpenStreetMap Nominatim rate limit reached. Please wait a few seconds.'
          : 'Unable to reach Nominatim location search right now.',
        results: [],
      });
    }
  });

  // Reverse geocoding via configurable Nominatim endpoint (1 req/s throttled + cached)
  app.get('/api/geocode/reverse', geocodeLimiter, async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!isValidLatLng({ lat, lng })) {
      res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
      return;
    }

    const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cached = geocodeReverseCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      res.json({ place: cached.value, cached: true });
      return;
    }

    const searchParams = new URLSearchParams({
      lat: lat.toFixed(6),
      lon: lng.toFixed(6),
      format: 'jsonv2',
      zoom: '16',
    });
    const url = `${NOMINATIM_BASE_URL}/reverse?${searchParams.toString()}`;

    try {
      const place = await scheduleNominatimSlot(async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 7000);
        try {
          const upstream = await fetch(url, {
            headers: {
              'User-Agent': PUBLIC_API_USER_AGENT,
              Accept: 'application/json',
              'Accept-Language': 'en',
            },
            signal: controller.signal,
          });

          if (!upstream.ok) {
            throw new Error(`Nominatim reverse HTTP ${upstream.status}`);
          }

          const data = (await upstream.json()) as {
            place_id?: number | string;
            display_name?: string;
            name?: string;
            address?: {
              suburb?: string;
              neighbourhood?: string;
              road?: string;
              city_district?: string;
              city?: string;
            };
          };

          const shortName =
            data.address?.suburb ||
            data.address?.neighbourhood ||
            data.address?.road ||
            data.name ||
            data.display_name?.split(',')[0] ||
            'Selected Location';

          return {
            id: `nom-rev-${data.place_id ?? cacheKey}`,
            shortName: shortName.trim(),
            displayName: (data.display_name ?? shortName).trim(),
            lat,
            lng,
            category: 'reverse',
            source: 'nominatim' as const,
          };
        } finally {
          clearTimeout(timer);
        }
      });

      setBoundedCache(geocodeReverseCache, MAX_GEOCODE_CACHE, cacheKey, place, GEOCODE_TTL_MS);
      res.json({ place, cached: false });
    } catch {
      res.status(502).json({
        error: 'Unable to reverse geocode coordinates right now.',
        place: null,
      });
    }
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
