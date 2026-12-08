import { useState } from 'react';
import type { AgentLogEntry, AgentName, WeatherReport } from '../data/types.ts';
import { RefreshCw } from 'lucide-react';

interface AgentsViewProps {
  logs: AgentLogEntry[];
  weather: WeatherReport | null;
  isRefreshingWeather: boolean;
  onRefreshWeather: () => void;
}

const FILTERS: Array<'All' | AgentName> = ['All', 'Coordinator', 'Route', 'Supply', 'Weather'];

export function AgentsView({
  logs,
  weather,
  isRefreshingWeather,
  onRefreshWeather,
}: AgentsViewProps) {
  const [filter, setFilter] = useState<'All' | AgentName>('All');

  const alertCount = logs.filter((l) => l.severity === 'alert').length;
  const filteredLogs = filter === 'All' ? logs : logs.filter((l) => l.agent === filter);

  return (
    <section
      id="panel-agents"
      role="tabpanel"
      aria-labelledby="tab-desktop-agents"
      className="space-y-6"
    >
      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-[32px] p-6 bg-[#D6D6D6] text-[#121212]">
          <div className="text-xs font-bold">Logged Agent Actions</div>
          <div className="mt-4 kpi-number text-[56px] xl:text-[64px]">{logs.length}</div>
          <p className="mt-3 text-xs text-[#2B2B2B]">
            Weather · Supply · Route · Coordinator
          </p>
        </div>

        <div className="rounded-[32px] p-6 bg-[#1F1F1F] text-[#E6E6E6]">
          <div className="flex items-center justify-between text-xs font-bold">
            <span>Reroutes & Alerts</span>
            {alertCount > 0 && <span className="text-[#FF5A4F]">Action taken</span>}
          </div>
          <div
            className={`mt-4 kpi-number text-[56px] xl:text-[64px] ${
              alertCount > 0 ? 'text-[#FF5A4F]' : 'text-[#E6E6E6]'
            }`}
          >
            {alertCount}
          </div>
          <p className="mt-3 text-xs text-[#9E9E9E]">
            Deterministic safety and inventory replans
          </p>
        </div>

        <div className="rounded-[32px] p-6 bg-[#1F1F1F] text-[#E6E6E6]">
          <div className="flex items-center justify-between text-xs font-bold">
            <span>Weather Risk</span>
            <button
              type="button"
              onClick={onRefreshWeather}
              disabled={isRefreshingWeather}
              className="text-xs font-bold text-[#E6E6E6] underline underline-offset-4 hover:text-[#D6D6D6] cursor-pointer flex items-center gap-1"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshingWeather ? 'animate-spin' : ''}`}
                aria-hidden={true}
              />
              Refresh
            </button>
          </div>
          <div
            className={`mt-4 kpi-number text-[44px] xl:text-[52px] ${
              weather?.riskLevel === 'Severe' || weather?.riskLevel === 'High'
                ? 'text-[#FF5A4F]'
                : 'text-[#E6E6E6]'
            }`}
          >
            {weather?.riskLevel ?? '--'}
          </div>
          <p className="mt-3 text-xs text-[#9E9E9E]">
            {weather
              ? `${weather.temperatureC.toFixed(1)}°C · ${weather.condition} · ${weather.humidityPercent}% humidity · ${weather.windKph} km/h wind · ${weather.rainMmPerHour.toFixed(1)} mm/h · ${weather.maxPrecipProbability}% 6h rain`
              : 'Loading live Open-Meteo conditions'}
          </p>
        </div>
      </div>

      {/* Agent Roles Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[
          {
            name: 'Weather Agent',
            detail:
              weather?.riskSummary ??
              'Monitors live Open-Meteo rainfall and flags Hyderabad flood corridor risk.',
          },
          {
            name: 'Supply Agent',
            detail:
              'Filters depots with sufficient unreserved stock and picks the fastest safe supplier.',
          },
          {
            name: 'Route Agent',
            detail:
              'Evaluates alternative routes, rejects any flood intersection, and computes waypoint detours. Never uses unsafe routes.',
          },
          {
            name: 'Coordinator Agent',
            detail:
              'Prioritizes by urgency, reserves on assignment, deducts on pickup, and replans on floods or stock drops.',
          },
        ].map((card) => (
          <div key={card.name} className="rounded-[32px] bg-[#1F1F1F] p-5 space-y-2">
            <h2 className="text-sm font-extrabold text-[#E6E6E6]">{card.name}</h2>
            <p className="text-xs leading-relaxed text-[#9E9E9E]">{card.detail}</p>
          </div>
        ))}
      </div>

      {/* Filterable Log Feed */}
      <div className="rounded-[32px] bg-[#1F1F1F] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-[#E6E6E6]">Automated Decision Log</h2>
            <p className="text-xs text-[#9E9E9E]">
              Every agent action records what happened and why
            </p>
          </div>

          <div role="group" aria-label="Filter logs by agent" className="flex flex-wrap gap-2">
            {FILTERS.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={filter === name}
                onClick={() => setFilter(name)}
                className={`px-4 py-2 rounded-full text-xs font-bold transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                  filter === name
                    ? 'bg-[#D6D6D6] text-[#121212]'
                    : 'bg-[#121212] text-[#E6E6E6] border border-[#333333] hover:bg-[#2A2A2A]'
                }`}
              >
                {name}
              </button>
            ))}
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <p className="py-6 text-center text-sm text-[#9E9E9E]">
            No activity logged for this agent yet.
          </p>
        ) : (
          <ol className="divide-y divide-[#2B2B2B]">
            {filteredLogs.map((entry) => (
              <li key={entry.id} className="py-4 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`font-extrabold ${
                        entry.severity === 'alert' ? 'text-[#FF5A4F]' : 'text-[#E6E6E6]'
                      }`}
                    >
                      {entry.agent}
                    </span>
                    <span aria-hidden="true" className="text-[#5A5A5A]">
                      ·
                    </span>
                    <span className="font-bold text-[#E6E6E6]">{entry.action}</span>
                  </div>
                  <p className="text-xs leading-relaxed text-[#9E9E9E]">{entry.reason}</p>
                </div>
                <time
                  dateTime={entry.timestamp}
                  className="text-[11px] font-medium text-[#9E9E9E] tabular-nums shrink-0"
                >
                  {new Date(entry.timestamp).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </time>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
