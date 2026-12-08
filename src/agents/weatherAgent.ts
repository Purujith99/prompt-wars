import type { AgentLogEntry, FloodRiskLevel, FloodZone, WeatherReport } from '../data/types.ts';
import type { RawWeatherObservation } from '../services/weatherService.ts';

export interface WeatherEvaluation {
  report: WeatherReport;
  log: AgentLogEntry;
}

export function evaluateWeatherConditions(
  raw: RawWeatherObservation,
  activeFloodZones: FloodZone[],
  nowIso = new Date().toISOString(),
): WeatherEvaluation {
  const rain = raw.rainMmPerHour;
  const forecastRain = raw.forecastRainMmPerHour ?? rain;
  const prob = raw.maxPrecipProbability;
  const floodCount = activeFloodZones.length;

  let riskLevel: FloodRiskLevel = 'Low';
  let riskSummary = 'Roads clear for standard relief dispatch across Hyderabad.';
  let severity: AgentLogEntry['severity'] = 'info';

  if (rain >= 15 || floodCount >= 2 || raw.weatherCode >= 95) {
    riskLevel = 'Severe';
    riskSummary =
      floodCount > 0
        ? `Severe flood risk: ${floodCount} active flood zone(s) blocking corridors with ${rain.toFixed(1)} mm/h rain.`
        : `Severe monsoon rainfall (${rain.toFixed(1)} mm/h, ${raw.condition}) — high likelihood of waterlogging.`;
    severity = 'alert';
  } else if (rain >= 7 || forecastRain >= 10 || floodCount === 1 || prob >= 75) {
    riskLevel = 'High';
    riskSummary =
      floodCount > 0
        ? `High flood risk: ${floodCount} active flood zone on Hyderabad corridors; detours enforced.`
        : `High rain risk (${rain.toFixed(1)} mm/h now, up to ${forecastRain.toFixed(1)} mm/h & ${prob}% next-6h precip) — monitor low-lying arterials.`;
    severity = 'warning';
  } else if (rain >= 1.5 || forecastRain >= 2 || prob >= 45) {
    riskLevel = 'Elevated';
    riskSummary = `Elevated rain watch (${raw.condition}, ${prob}% next-6h precip probability).`;
    severity = 'warning';
  }

  const report: WeatherReport = {
    ...raw,
    riskLevel,
    riskSummary,
  };

  const log: AgentLogEntry = {
    id: `log-weather-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    agent: 'Weather',
    action: `Flood risk assessed: ${riskLevel} (${raw.condition}, ${rain.toFixed(1)} mm/h)`,
    reason: riskSummary,
    timestamp: nowIso,
    severity,
  };

  return { report, log };
}
