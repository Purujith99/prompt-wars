export interface RawWeatherObservation {
  city: string;
  temperatureC: number;
  humidityPercent: number;
  rainMmPerHour: number;
  windKph: number;
  weatherCode: number;
  condition: string;
  maxPrecipProbability: number;
  observedAt: string;
  fetchedAt: string;
  source: 'open-meteo' | 'fallback';
}

export async function fetchHyderabadWeather(): Promise<RawWeatherObservation> {
  try {
    const res = await fetch('/api/weather');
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
      windKph: 16.5,
      weatherCode: 61,
      condition: 'Slight rain (offline fallback)',
      maxPrecipProbability: 60,
      observedAt: now,
      fetchedAt: now,
      source: 'fallback',
    };
  }
}
