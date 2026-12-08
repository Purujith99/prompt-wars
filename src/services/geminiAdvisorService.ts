import type { SupplyRequest } from '../data/types.ts';
import { ITEM_LABELS } from '../data/hyderabad.ts';

export interface ExplainPayload {
  eventType: string;
  vehicleName: string;
  item: string;
  quantity: number;
  campName: string;
  supplierName: string;
  reason: string;
  oldDurationSec?: number;
  newDurationSec?: number;
  floodCount: number;
}

export interface ExplainResult {
  explanation: string;
  source: 'gemini' | 'fallback';
}

export async function requestDispatchExplanation(payload: ExplainPayload): Promise<ExplainResult> {
  const oldMin = payload.oldDurationSec ? Math.max(1, Math.round(payload.oldDurationSec / 60)) : null;
  const newMin = payload.newDurationSec ? Math.max(1, Math.round(payload.newDurationSec / 60)) : null;
  const etaNote =
    oldMin !== null && newMin !== null
      ? ` ETA updated from ${oldMin} min to ${newMin} min.`
      : newMin !== null
        ? ` Updated ETA is ${newMin} min.`
        : '';

  const fallback = `${payload.vehicleName} (${payload.quantity} ${payload.item} for ${payload.campName}): ${payload.reason}${etaNote}`;

  try {
    const res = await fetch('/api/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      return { explanation: fallback, source: 'fallback' };
    }
    const data = (await res.json()) as { explanation?: string; source?: 'gemini' | 'fallback' };
    if (typeof data.explanation === 'string' && data.explanation.trim().length > 0) {
      return {
        explanation: data.explanation.trim(),
        source: data.source === 'gemini' ? 'gemini' : 'fallback',
      };
    }
  } catch {
    // Graceful fallback when Gemini or network fails
  }

  return { explanation: fallback, source: 'fallback' };
}

export interface PriorityAdviceResult {
  advice: string;
  source: 'gemini' | 'fallback';
}

export async function requestCompetingRequestsAdvice(
  requests: SupplyRequest[],
  campNames: Record<string, string>,
  availableVehicles: number,
  activeFloods: number,
): Promise<PriorityAdviceResult> {
  const urgencyRank = { critical: 3, high: 2, normal: 1 };
  const sorted = [...requests].sort(
    (a, b) => urgencyRank[b.urgency] - urgencyRank[a.urgency] || b.quantity - a.quantity,
  );
  const top = sorted[0];
  const topCamp = campNames[top.campId] ?? top.campId;
  const fallback = `Prioritize ${topCamp} (${top.quantity} ${ITEM_LABELS[top.item]}, ${top.urgency} urgency) first with ${availableVehicles} idle vehicle(s) across ${activeFloods} active flood zone(s); queue remaining urgent orders in strict priority order.`;

  try {
    const res = await fetch('/api/advise', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        competingRequests: requests.map((r) => ({
          campName: campNames[r.campId] ?? r.campId,
          item: ITEM_LABELS[r.item],
          quantity: r.quantity,
          urgency: r.urgency,
          status: r.status,
        })),
        availableVehicles,
        activeFloods,
      }),
    });

    if (!res.ok) {
      return { advice: fallback, source: 'fallback' };
    }

    const data = (await res.json()) as { advice?: string; source?: 'gemini' | 'fallback' };
    if (typeof data.advice === 'string' && data.advice.trim().length > 0) {
      return {
        advice: data.advice.trim(),
        source: data.source === 'gemini' ? 'gemini' : 'fallback',
      };
    }
  } catch {
    // Deterministic fallback
  }

  return { advice: fallback, source: 'fallback' };
}
