import { useState } from 'react';
import type {
  ItemId,
  PriorityAdvisory,
  ReliefCamp,
  Supplier,
  SupplyRequest,
  UrgencyLevel,
  Vehicle,
} from '../data/types.ts';
import { ITEM_LABELS, SUPPLY_ITEMS } from '../data/hyderabad.ts';
import { RefreshCw } from 'lucide-react';

interface RequestsViewProps {
  camps: ReliefCamp[];
  suppliers: Supplier[];
  vehicles: Vehicle[];
  requests: SupplyRequest[];
  priorityAdvisory: PriorityAdvisory | null;
  isLoadingAdvice: boolean;
  onCreateRequest: (params: {
    campId: string;
    item: ItemId;
    quantity: number;
    urgency: UrgencyLevel;
    preferredVehicleId?: string | null;
  }) => void;
  onRefreshAdvice: () => void;
}

function formatStatusLabel(status: SupplyRequest['status']): string {
  switch (status) {
    case 'pending':
      return 'Pending';
    case 'assigned':
      return 'Assigned';
    case 'en_route_to_supplier':
      return 'En route to supplier';
    case 'picked_up':
      return 'Picked up · En route to camp';
    case 'delivered':
      return 'Delivered';
  }
}

export function RequestsView({
  camps,
  suppliers,
  vehicles,
  requests,
  priorityAdvisory,
  isLoadingAdvice,
  onCreateRequest,
  onRefreshAdvice,
}: RequestsViewProps) {
  const [campId, setCampId] = useState<string>(camps[0]?.id ?? 'camp-1');
  const [item, setItem] = useState<ItemId>('water');
  const [quantityInput, setQuantityInput] = useState<string>('300');
  const [urgency, setUrgency] = useState<UrgencyLevel>('critical');
  const [preferredVehicleId, setPreferredVehicleId] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'pending' | 'delivered'>('all');

  const pendingCount = requests.filter((r) => r.status === 'pending').length;
  const activeCount = requests.filter(
    (r) => r.status === 'assigned' || r.status === 'en_route_to_supplier' || r.status === 'picked_up',
  ).length;
  const deliveredCount = requests.filter((r) => r.status === 'delivered').length;
  const openUrgentCount = requests.filter(
    (r) => r.status !== 'delivered' && (r.urgency === 'critical' || r.urgency === 'high'),
  ).length;

  const filteredRequests = requests.filter((req) => {
    if (statusFilter === 'pending') return req.status === 'pending';
    if (statusFilter === 'delivered') return req.status === 'delivered';
    if (statusFilter === 'active') {
      return req.status === 'en_route_to_supplier' || req.status === 'picked_up' || req.status === 'assigned';
    }
    return true;
  });

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = Number(quantityInput);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10000) {
      setFormError('Quantity must be a whole number between 1 and 10,000.');
      return;
    }
    setFormError(null);
    onCreateRequest({
      campId,
      item,
      quantity: parsed,
      urgency,
      preferredVehicleId: preferredVehicleId || null,
    });
  };

  return (
    <section
      id="panel-requests"
      role="tabpanel"
      aria-labelledby="tab-desktop-requests"
      className="space-y-6"
    >
      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-[32px] p-6 bg-[#D6D6D6] text-[#121212]">
          <div className="text-xs font-bold">In-Flight Dispatches</div>
          <div className="mt-4 kpi-number text-[56px] xl:text-[64px]">{activeCount}</div>
          <p className="mt-3 text-xs text-[#2B2B2B]">Reserved or picked up by active vans</p>
        </div>

        <div className="rounded-[32px] p-6 bg-[#1F1F1F] text-[#E6E6E6]">
          <div className="flex items-center justify-between text-xs font-bold">
            <span>Pending Queue</span>
            {pendingCount > 0 && <span className="text-[#FF5A4F]">Auto-retrying</span>}
          </div>
          <div
            className={`mt-4 kpi-number text-[56px] xl:text-[64px] ${
              pendingCount > 0 ? 'text-[#FF5A4F]' : 'text-[#E6E6E6]'
            }`}
          >
            {pendingCount}
          </div>
          <p className="mt-3 text-xs text-[#9E9E9E]">
            Re-evaluated automatically when stock or floods change
          </p>
        </div>

        <div className="rounded-[32px] p-6 bg-[#1F1F1F] text-[#E6E6E6]">
          <div className="text-xs font-bold">Delivered</div>
          <div className="mt-4 kpi-number text-[56px] xl:text-[64px]">{deliveredCount}</div>
          <p className="mt-3 text-xs text-[#9E9E9E]">Completed camp supply runs</p>
        </div>
      </div>

      {/* Form + Gemini Priority Advisory */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <form
          onSubmit={handleSubmit}
          aria-label="Create camp supply request"
          className="xl:col-span-7 rounded-[32px] bg-[#1F1F1F] p-6 space-y-5"
        >
          <div>
            <h2 className="text-lg font-extrabold text-[#E6E6E6]">New Relief Camp Request</h2>
            <p className="mt-1 text-xs text-[#9E9E9E]">
              Coordinator automatically picks the quickest safe supplier, reserves stock, and assigns a vehicle by urgency.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="req-camp" className="block text-xs font-bold text-[#E6E6E6] mb-2">
                Relief Camp
              </label>
              <select
                id="req-camp"
                value={campId}
                onChange={(e) => setCampId(e.target.value)}
                className="w-full rounded-[16px] bg-[#121212] border border-[#333333] px-4 py-3 text-sm text-[#E6E6E6]"
              >
                {camps.map((camp) => (
                  <option key={camp.id} value={camp.id}>
                    {camp.name} · {camp.areaName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="req-item" className="block text-xs font-bold text-[#E6E6E6] mb-2">
                Supply Item
              </label>
              <select
                id="req-item"
                value={item}
                onChange={(e) => setItem(e.target.value as ItemId)}
                className="w-full rounded-[16px] bg-[#121212] border border-[#333333] px-4 py-3 text-sm text-[#E6E6E6]"
              >
                {SUPPLY_ITEMS.map((meta) => (
                  <option key={meta.id} value={meta.id}>
                    {meta.label} ({meta.unit})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="req-vehicle" className="block text-xs font-bold text-[#E6E6E6] mb-2">
              Relief Van
            </label>
            <select
              id="req-vehicle"
              value={preferredVehicleId}
              onChange={(e) => setPreferredVehicleId(e.target.value)}
              className="w-full rounded-[16px] bg-[#121212] border border-[#333333] px-4 py-3 text-sm text-[#E6E6E6]"
            >
              <option value="">Auto-assign fastest available van</option>
              {vehicles.map((veh) => (
                <option key={veh.id} value={veh.id}>
                  {veh.name} · {veh.telemetry.currentArea} ({veh.status === 'idle' ? 'Idle' : 'Busy'})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div>
              <label htmlFor="req-qty" className="block text-xs font-bold text-[#E6E6E6] mb-2">
                Quantity (1 – 10,000)
              </label>
              <input
                id="req-qty"
                type="number"
                min={1}
                max={10000}
                step={1}
                value={quantityInput}
                onChange={(e) => setQuantityInput(e.target.value)}
                className="w-full rounded-[16px] bg-[#121212] border border-[#333333] px-4 py-3 text-sm text-[#E6E6E6] tabular-nums"
              />
            </div>

            <div>
              <span className="block text-xs font-bold text-[#E6E6E6] mb-2">Urgency Level</span>
              <div role="radiogroup" aria-label="Urgency level" className="grid grid-cols-3 gap-2">
                {(['critical', 'high', 'normal'] as const).map((level) => {
                  const selected = urgency === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setUrgency(level)}
                      className={`py-3 px-3 rounded-full text-xs font-bold capitalize transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                        selected
                          ? level === 'critical'
                            ? 'bg-[#FF5A4F] text-[#121212]'
                            : 'bg-[#D6D6D6] text-[#121212]'
                          : 'bg-[#121212] text-[#E6E6E6] border border-[#333333] hover:bg-[#2A2A2A]'
                      }`}
                    >
                      {level}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {formError && (
            <p role="alert" className="text-xs font-bold text-[#FF5A4F]">
              {formError}
            </p>
          )}

          <div className="pt-1 flex items-center justify-between gap-4">
            <p className="text-xs text-[#9E9E9E]">
              Stock is reserved immediately on assignment and deducted at pickup.
            </p>
            <button
              type="submit"
              className="px-6 py-3 rounded-full bg-[#D6D6D6] text-[#121212] text-sm font-extrabold hover:bg-[#E6E6E6] transition-colors duration-150 cursor-pointer whitespace-nowrap"
            >
              Dispatch Request
            </button>
          </div>
        </form>

        {/* Competing Urgent Requests Advisor Card */}
        <div className="xl:col-span-5 rounded-[32px] bg-[#1F1F1F] p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-extrabold text-[#E6E6E6]">
                Competing Priority Advisor
              </h2>
              <p className="text-xs text-[#9E9E9E]">
                Advisory only — safety, stock, and dispatch remain deterministic
              </p>
            </div>
            <button
              type="button"
              disabled={openUrgentCount < 2 || isLoadingAdvice}
              onClick={onRefreshAdvice}
              aria-label="Refresh competing requests advice"
              className="px-3.5 py-2 rounded-full bg-[#121212] border border-[#333333] text-xs font-bold text-[#E6E6E6] hover:bg-[#2A2A2A] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoadingAdvice ? 'animate-spin' : ''}`}
                aria-hidden={true}
              />
              Advise
            </button>
          </div>

          {priorityAdvisory ? (
            <div className="pt-3 border-t border-[#2E2E2E] space-y-2">
              <p className="text-sm leading-relaxed text-[#E6E6E6]">{priorityAdvisory.advice}</p>
              <p className="text-[11px] text-[#9E9E9E]">
                Source: {priorityAdvisory.source === 'gemini' ? 'Gemini' : 'Deterministic fallback'} ·{' '}
                Updated {new Date(priorityAdvisory.updatedAt).toLocaleTimeString()}
              </p>
            </div>
          ) : (
            <p className="pt-3 border-t border-[#2E2E2E] text-xs leading-relaxed text-[#9E9E9E]">
              When two or more High or Critical requests compete for vehicles or inventory, Gemini provides short prioritization guidance here with automatic fallback if unavailable.
            </p>
          )}
        </div>
      </div>

      {/* Request List */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-extrabold text-[#E6E6E6]">Dispatch Queue</h2>
          <div role="group" aria-label="Filter requests by status" className="flex flex-wrap gap-2">
            {(['all', 'active', 'pending', 'delivered'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={statusFilter === tab}
                onClick={() => setStatusFilter(tab)}
                className={`px-4 py-2 rounded-full text-xs font-bold capitalize transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                  statusFilter === tab
                    ? 'bg-[#D6D6D6] text-[#121212]'
                    : 'bg-[#1F1F1F] text-[#E6E6E6] hover:bg-[#2A2A2A]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        {filteredRequests.length === 0 ? (
          <div className="rounded-[32px] bg-[#1F1F1F] p-8 text-center text-sm text-[#9E9E9E]">
            No requests match the selected filter.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredRequests.map((req) => {
              const camp = camps.find((c) => c.id === req.campId);
              const supplier = suppliers.find((s) => s.id === req.assignedSupplierId);
              const vehicle = vehicles.find((v) => v.id === req.assignedVehicleId);
              const isInFlight =
                req.status === 'en_route_to_supplier' || req.status === 'picked_up';

              return (
                <article
                  key={req.id}
                  className={`rounded-[32px] p-6 transition-colors duration-150 ${
                    isInFlight
                      ? 'bg-[#D6D6D6] text-[#121212]'
                      : 'bg-[#1F1F1F] text-[#E6E6E6]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-lg font-extrabold">
                        {req.quantity.toLocaleString()} {ITEM_LABELS[req.item]}
                      </h3>
                      <p
                        className={`text-xs mt-0.5 ${
                          isInFlight ? 'text-[#2B2B2B]' : 'text-[#9E9E9E]'
                        }`}
                      >
                        {camp?.name ?? req.campId} · {camp?.areaName ?? ''}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-extrabold uppercase tracking-wide ${
                        req.urgency === 'critical'
                          ? isInFlight
                            ? 'text-[#9A1B14]'
                            : 'text-[#FF5A4F]'
                          : isInFlight
                            ? 'text-[#121212]'
                            : 'text-[#E6E6E6]'
                      }`}
                    >
                      {req.urgency}
                    </span>
                  </div>

                  <div
                    className={`mt-4 pt-3 border-t text-xs space-y-1.5 ${
                      isInFlight
                        ? 'border-[#B8B8B8] text-[#1F1F1F]'
                        : 'border-[#2E2E2E] text-[#9E9E9E]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span>Status</span>
                      <span
                        className={`font-bold ${
                          req.status === 'pending'
                            ? 'text-[#FF5A4F]'
                            : isInFlight
                              ? 'text-[#121212]'
                              : 'text-[#E6E6E6]'
                        }`}
                      >
                        {formatStatusLabel(req.status)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>Inventory state</span>
                      <span className="font-bold">
                        {req.stockDeducted
                          ? 'Deducted on pickup'
                          : req.stockReserved
                            ? 'Reserved on assignment'
                            : 'Unreserved'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span>Assignment</span>
                      <span className="font-bold">
                        {vehicle ? vehicle.name : 'Unassigned'} · {supplier ? supplier.name : 'No supplier'}
                      </span>
                    </div>
                    <p className="pt-2 leading-relaxed">{req.statusNote}</p>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
