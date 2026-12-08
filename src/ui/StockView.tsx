import { useState } from 'react';
import type { ItemId, Supplier } from '../data/types.ts';
import { SUPPLY_ITEMS } from '../data/hyderabad.ts';
import { getAvailableStock } from '../agents/supplyAgent.ts';

interface StockViewProps {
  suppliers: Supplier[];
  onUpdateStock: (supplierId: string, item: ItemId, nextValue: number) => void;
}

export function StockView({ suppliers, onUpdateStock }: StockViewProps) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  const totalOnHand = suppliers.reduce(
    (sum, s) => sum + Object.values(s.stock).reduce((a, b) => a + b, 0),
    0,
  );
  const totalReserved = suppliers.reduce(
    (sum, s) => sum + Object.values(s.reserved).reduce((a, b) => a + b, 0),
    0,
  );
  const totalAvailable = Math.max(0, totalOnHand - totalReserved);

  const keyFor = (supplierId: string, item: ItemId) => `${supplierId}:${item}`;

  const commitValue = (supplierId: string, item: ItemId, rawValue: string) => {
    const key = keyFor(supplierId, item);
    const trimmed = rawValue.trim();
    if (!/^\d+$/.test(trimmed)) {
      setErrors((prev) => ({ ...prev, [key]: 'Enter a whole number (0–10000).' }));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 10000) {
      setErrors((prev) => ({ ...prev, [key]: 'Value must be between 0 and 10000.' }));
      return;
    }
    setErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    onUpdateStock(supplierId, item, parsed);
  };

  const quickAdjust = (supplier: Supplier, item: ItemId, deltaOrZero: number | 'zero') => {
    const current = supplier.stock[item];
    const nextVal =
      deltaOrZero === 'zero' ? 0 : Math.max(0, Math.min(10000, current + deltaOrZero));
    const key = keyFor(supplier.id, item);
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    onUpdateStock(supplier.id, item, nextVal);
  };

  return (
    <section
      id="panel-stock"
      role="tabpanel"
      aria-labelledby="tab-desktop-stock"
      className="space-y-6"
    >
      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-[32px] p-6 bg-[#D6D6D6] text-[#121212]">
          <div className="text-xs font-bold">Total Available Stock</div>
          <div className="mt-4 kpi-number text-[56px] xl:text-[64px]">
            {totalAvailable.toLocaleString()}
          </div>
          <p className="mt-3 text-xs text-[#2B2B2B]">Unreserved units ready for dispatch</p>
        </div>

        <div className="rounded-[32px] p-6 bg-[#1F1F1F] text-[#E6E6E6]">
          <div className="text-xs font-bold">Reserved on Active Runs</div>
          <div className="mt-4 kpi-number text-[56px] xl:text-[64px]">
            {totalReserved.toLocaleString()}
          </div>
          <p className="mt-3 text-xs text-[#9E9E9E]">Deducted automatically upon vehicle pickup</p>
        </div>

        <div className="rounded-[32px] p-6 bg-[#1F1F1F] text-[#E6E6E6]">
          <div className="text-xs font-bold">Active Suppliers</div>
          <div className="mt-4 kpi-number text-[56px] xl:text-[64px]">{suppliers.length}</div>
          <p className="mt-3 text-xs text-[#9E9E9E]">North · East · South-West depots</p>
        </div>
      </div>

      {/* Explanatory Rule Bar */}
      <div className="rounded-[32px] bg-[#1F1F1F] px-6 py-4 text-xs text-[#9E9E9E] leading-relaxed">
        <strong className="text-[#E6E6E6]">Live Replanning Trigger:</strong> Dropping stock below a
        reserved quantity <em>before pickup</em> forces the Coordinator to switch suppliers and
        reroute the van immediately (or mark the request Pending). Dropping stock <em>after pickup</em>{' '}
        makes no change because cargo was already deducted.
      </div>

      {/* Supplier Cards */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {suppliers.map((supplier) => {
          const supplierReservedTotal = Object.values(supplier.reserved).reduce((a, b) => a + b, 0);

          return (
            <article
              key={supplier.id}
              className="rounded-[32px] bg-[#1F1F1F] p-6 flex flex-col justify-between space-y-5"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-xl font-extrabold text-[#E6E6E6]">{supplier.name}</h2>
                    <p className="text-xs text-[#9E9E9E] mt-0.5">
                      {supplier.zoneLabel} · {supplier.areaName}
                    </p>
                  </div>
                  <span className="text-xs font-bold tabular-nums text-[#E6E6E6]">
                    {supplierReservedTotal} reserved
                  </span>
                </div>

                <div className="mt-5 divide-y divide-[#2C2C2C]">
                  {SUPPLY_ITEMS.map((meta) => {
                    const key = keyFor(supplier.id, meta.id);
                    const onHand = supplier.stock[meta.id];
                    const reserved = supplier.reserved[meta.id];
                    const available = getAvailableStock(supplier, meta.id);
                    const isCarried = supplier.supportedItems.includes(meta.id) || onHand > 0;
                    const inputVal = drafts[key] ?? String(onHand);
                    const fieldErr = errors[key];

                    return (
                      <div key={meta.id} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <div>
                            <span
                              className={`text-sm font-bold ${
                                isCarried ? 'text-[#E6E6E6]' : 'text-[#737373]'
                              }`}
                            >
                              {meta.label}
                            </span>
                            <span className="ml-2 text-[11px] text-[#9E9E9E] tabular-nums">
                              Avail {available.toLocaleString()} · Res {reserved.toLocaleString()}
                            </span>
                          </div>
                          <span className="text-[11px] text-[#9E9E9E]">{meta.unit}</span>
                        </div>

                        <div className="flex items-center gap-2">
                          <label htmlFor={`stock-${key}`} className="sr-only">
                            {supplier.name} {meta.label} stock (0 to 10000)
                          </label>
                          <input
                            id={`stock-${key}`}
                            type="number"
                            min={0}
                            max={10000}
                            step={1}
                            value={inputVal}
                            onChange={(e) =>
                              setDrafts((prev) => ({ ...prev, [key]: e.target.value }))
                            }
                            onBlur={() => {
                              if (drafts[key] !== undefined && drafts[key] !== String(onHand)) {
                                commitValue(supplier.id, meta.id, drafts[key]);
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitValue(supplier.id, meta.id, inputVal);
                              }
                            }}
                            className="w-24 rounded-[14px] bg-[#121212] border border-[#333333] px-3 py-2 text-sm font-bold text-[#E6E6E6] tabular-nums"
                          />

                          <button
                            type="button"
                            onClick={() => commitValue(supplier.id, meta.id, inputVal)}
                            className="px-3 py-2 rounded-full bg-[#D6D6D6] text-[#121212] text-xs font-bold hover:bg-[#E6E6E6] cursor-pointer whitespace-nowrap"
                          >
                            Set
                          </button>

                          <button
                            type="button"
                            aria-label={`Decrease ${supplier.name} ${meta.label} by 200`}
                            onClick={() => quickAdjust(supplier, meta.id, -200)}
                            className="px-2.5 py-2 rounded-full bg-[#121212] border border-[#333333] text-xs font-bold text-[#E6E6E6] hover:bg-[#2A2A2A] cursor-pointer tabular-nums"
                          >
                            -200
                          </button>

                          <button
                            type="button"
                            aria-label={`Zero out ${supplier.name} ${meta.label} stock`}
                            onClick={() => quickAdjust(supplier, meta.id, 'zero')}
                            className="px-2.5 py-2 rounded-full bg-[#121212] border border-[#333333] text-xs font-bold text-[#FF5A4F] hover:bg-[#2A2A2A] cursor-pointer"
                          >
                            Zero
                          </button>
                        </div>

                        {fieldErr && (
                          <p role="alert" className="text-[11px] font-bold text-[#FF5A4F]">
                            {fieldErr}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
