import type { DashboardTab } from '../data/types.ts';
import { MapPin, ClipboardList, Package, Activity } from 'lucide-react';
import type { ComponentType } from 'react';

interface NavigationRailProps {
  activeTab: DashboardTab;
  onSelectTab: (tab: DashboardTab) => void;
  counts: {
    activeVehicles: number;
    openRequests: number;
    floodZones: number;
    logs: number;
  };
}

interface TabConfig {
  id: DashboardTab;
  label: string;
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}

const TABS: TabConfig[] = [
  { id: 'map', label: 'Map', icon: MapPin },
  { id: 'requests', label: 'Requests', icon: ClipboardList },
  { id: 'stock', label: 'Stock', icon: Package },
  { id: 'agents', label: 'Agents', icon: Activity },
];

export function NavigationRail({ activeTab, onSelectTab, counts }: NavigationRailProps) {
  const getMetric = (id: DashboardTab): string => {
    switch (id) {
      case 'map':
        return `${counts.activeVehicles}`;
      case 'requests':
        return `${counts.openRequests}`;
      case 'stock':
        return '3';
      case 'agents':
        return `${counts.logs}`;
    }
  };

  return (
    <>
      {/* Desktop Left Side Rail */}
      <aside
        aria-label="Primary dashboard navigation"
        className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 lg:min-h-screen lg:border-r lg:border-[#2B2B2B] lg:bg-[#121212] lg:px-5 lg:py-7 lg:justify-between"
      >
        <div className="space-y-8">
          <div className="px-2">
            <h1 className="text-2xl font-extrabold tracking-tight text-[#E6E6E6] whitespace-nowrap">
              Relief Swarm
            </h1>
            <p className="mt-1 text-xs text-[#9E9E9E]">
              Hyderabad Flood Logistics
            </p>
          </div>

          <nav role="tablist" aria-label="Dashboard sections" className="flex flex-col gap-2.5">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`panel-${tab.id}`}
                  id={`tab-desktop-${tab.id}`}
                  onClick={() => onSelectTab(tab.id)}
                  className={`flex items-center justify-between w-full px-5 py-4 rounded-[24px] text-left transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-[#D6D6D6] text-[#121212] font-bold'
                      : 'bg-[#1F1F1F] text-[#E6E6E6] hover:bg-[#292929] font-medium'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="w-5 h-5 shrink-0" aria-hidden={true} />
                    <span className="text-sm">{tab.label}</span>
                  </span>
                  <span
                    className={`text-xs font-bold tabular-nums ${
                      isActive ? 'text-[#121212]' : 'text-[#9E9E9E]'
                    }`}
                  >
                    {getMetric(tab.id)}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="px-2 pt-6 border-t border-[#262626] space-y-2 text-xs text-[#9E9E9E]">
          <div className="flex items-center justify-between">
            <span>Active floods</span>
            <span
              className={`font-bold tabular-nums ${
                counts.floodZones > 0 ? 'text-[#FF5A4F]' : 'text-[#E6E6E6]'
              }`}
            >
              {counts.floodZones}
            </span>
          </div>
          <p className="leading-relaxed">
            Simulated GPS fleet and depots · Deterministic safety routing
          </p>
        </div>
      </aside>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        role="tablist"
        aria-label="Mobile dashboard sections"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#121212] border-t border-[#2B2B2B] px-3 py-2"
      >
        <div className="grid grid-cols-4 gap-2 max-w-xl mx-auto">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`panel-${tab.id}`}
                id={`tab-mobile-${tab.id}`}
                onClick={() => onSelectTab(tab.id)}
                className={`flex flex-col items-center justify-center min-h-[48px] py-1.5 px-2 rounded-full transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-[#D6D6D6] text-[#121212] font-bold'
                    : 'bg-[#1F1F1F] text-[#E6E6E6] font-medium'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden={true} />
                <span className="text-[11px] mt-0.5">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
