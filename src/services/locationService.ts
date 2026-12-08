import type { LatLng, Vehicle, VehicleTelemetry } from '../data/types.ts';
import { interpolateAlongPath, resolveHyderabadArea } from './geometry.ts';

export interface LocationAdvanceResult {
  telemetry: VehicleTelemetry;
  arrived: boolean;
}

/**
 * LocationService abstraction isolates vehicle position acquisition from the rest of
 * the application. To deploy with real vehicles, implement this interface backed by
 * a driver mobile app GPS stream (e.g., WebSocket or HTTP webhook) and swap it in
 * place of `SimulatedLocationService` without changing agent or UI logic.
 */
export interface LocationService {
  readonly sourceLabel: 'Simulated GPS' | 'Driver Phone GPS';
  advanceVehicle(
    vehicle: Vehicle,
    elapsedSimSeconds: number,
    nowIso: string,
  ): LocationAdvanceResult;
  createReadingAt(
    position: LatLng,
    etaSeconds: number | null,
    progress: number,
    nowIso: string,
  ): VehicleTelemetry;
}

export class SimulatedLocationService implements LocationService {
  public readonly sourceLabel = 'Simulated GPS' as const;

  public createReadingAt(
    position: LatLng,
    etaSeconds: number | null,
    progress: number,
    nowIso: string,
  ): VehicleTelemetry {
    return {
      position,
      sourceLabel: this.sourceLabel,
      currentArea: resolveHyderabadArea(position),
      etaSeconds: etaSeconds === null ? null : Math.max(0, Math.round(etaSeconds)),
      lastUpdated: nowIso,
      progress: Math.max(0, Math.min(1, progress)),
    };
  }

  public advanceVehicle(
    vehicle: Vehicle,
    elapsedSimSeconds: number,
    nowIso: string,
  ): LocationAdvanceResult {
    if (vehicle.status === 'idle' || !vehicle.activeRoute) {
      return {
        telemetry: this.createReadingAt(vehicle.telemetry.position, null, 0, nowIso),
        arrived: false,
      };
    }

    const totalDuration = Math.max(30, vehicle.activeRoute.durationSeconds);
    const deltaProgress = elapsedSimSeconds / totalDuration;
    const nextProgress = Math.min(1, vehicle.telemetry.progress + deltaProgress);
    const nextPosition = interpolateAlongPath(vehicle.activeRoute.path, nextProgress);
    const remainingCurrentLeg = Math.max(0, Math.round((1 - nextProgress) * totalDuration));
    const nextLegDuration =
      vehicle.status === 'en_route_to_supplier' && vehicle.nextLegRoute
        ? vehicle.nextLegRoute.durationSeconds
        : 0;

    return {
      telemetry: this.createReadingAt(
        nextPosition,
        remainingCurrentLeg + nextLegDuration,
        nextProgress,
        nowIso,
      ),
      arrived: nextProgress >= 0.999,
    };
  }
}

export const defaultLocationService = new SimulatedLocationService();
