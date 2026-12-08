import type { WeatherForecastHour } from '../data/types.ts';

export type WeatherScenarioMode = 'live' | 'moderate_rain' | 'monsoon';

export interface RawWeatherObservation {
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
}

export function createSimulatedWeatherObservation(
  mode: Exclude<WeatherScenarioMode, 'live'>,
): RawWeatherObservation {
  const now = new Date().toISOString();
  if (mode === 'monsoon') {
    return {
      city: 'Hyderabad',
      temperatureC: 24.5,
      humidityPercent: 94,
      rainMmPerHour: 18.4,
      forecastRainMmPerHour: 22.0,
      windKph: 32.0,
      weatherCode: 95,
      condition: 'Thunderstorm (simulated)',
      maxPrecipProbability: 92,
      observedAt: now,
      fetchedAt: now,
      source: 'simulated',
    };
  }
  return {
    city: 'Hyderabad',
    temperatureC: 26.2,
    humidityPercent: 86,
    rainMmPerHour: 8.6,
    forecastRainMmPerHour: 11.2,
    windKph: 21.5,
    weatherCode: 63,
    condition: 'Moderate rain (simulated)',
    maxPrecipProbability: 78,
    observedAt: now,
    fetchedAt: now,
    source: 'simulated',
  };
}

export async function fetchHyderabadWeather(force = false): Promise<RawWeatherObservation> {
  try {
    const res = await fetch(force ? '/api/weather?force=1' : '/api/weather');
    if (!res.ok) {
      throw new Error(`Weather API returned ${res.status}`);
    }
    return (await res.json()) as RawWeatherObservation;
  } catch {
    const now = new Date().toISOString();
    return {
      city: 'Hyderabad',
      temperatureC: 27.5,
      humidityPercent: 82,
      rainMmPerHour: 3.4,
      forecastRainMmPerHour: 4.5,
      windKph: 16.5,
      weatherCode: 61,
      condition: 'Slight rain (offline fallback)',
      maxPrecipProbability: 60,
      nextHours: [],
      observedAt: now,
      fetchedAt: now,
      source: 'fallback',
    };
  }
}
