import type { CourierAvailability } from '../map/protocol';

export interface RankableCourier {
  readonly id: string;
  readonly status: CourierAvailability;
  readonly online: boolean;
  /** Null while no position has arrived. */
  readonly position: readonly [number, number] | null;
  readonly cashFloatPiastres?: number;
}

interface RankedCourier<T extends RankableCourier> {
  readonly courier: T;
  readonly distanceM: number | null;
  readonly tier: 0 | 1 | 2 | 3;
  readonly eligible: boolean;
}

const DEG_TO_RAD = Math.PI / 180;
const EARTH_RADIUS_M = 6_371_000;

/**
 * Great-circle distance in metres between two [lng, lat] points.
 */
export function distanceMeters(a: readonly [number, number], b: readonly [number, number]): number {
  if (a[0] === b[0] && a[1] === b[1]) return 0;
  const dLat = (b[1] - a[1]) * DEG_TO_RAD;
  const dLng = (b[0] - a[0]) * DEG_TO_RAD;
  const lat1 = a[1] * DEG_TO_RAD;
  const lat2 = b[1] * DEG_TO_RAD;
  const sinLat = Math.sin(dLat * 0.5);
  const sinLng = Math.sin(dLng * 0.5);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Ranks couriers for assignment to a target [lng, lat]:
 *   Tier 0: online & free & float sufficient (or float not constrained)
 *   Tier 1: online & free & float below required amount
 *   Tier 2: online & busy
 *   Tier 3: offline
 * Within each tier, sorted by nearest distance (unknown last), then courier id.
 */
export function rankCouriers<T extends RankableCourier>(
  couriers: readonly T[],
  targetLngLat: readonly [number, number],
  requiredFloatPiastres?: number
): RankedCourier<T>[] {
  const ranked: RankedCourier<T>[] = couriers.map((courier) => {
    const distanceM = courier.position ? Math.round(distanceMeters(courier.position, targetLngLat)) : null;
    const hasEnoughFloat =
      requiredFloatPiastres === undefined ||
      courier.cashFloatPiastres === undefined ||
      courier.cashFloatPiastres >= requiredFloatPiastres;

    let tier: 0 | 1 | 2 | 3;
    let eligible: boolean;

    if (!courier.online) {
      tier = 3;
      eligible = false;
    } else if (courier.status === 'busy') {
      tier = 2;
      eligible = false;
    } else if (!hasEnoughFloat) {
      tier = 1;
      eligible = false;
    } else {
      tier = 0;
      eligible = true;
    }

    return { courier, distanceM, tier, eligible };
  });

  ranked.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    const da = a.distanceM ?? Infinity;
    const db = b.distanceM ?? Infinity;
    if (da !== db) return da - db;
    return a.courier.id.localeCompare(b.courier.id);
  });

  return ranked;
}
