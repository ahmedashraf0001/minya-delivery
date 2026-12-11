import type { SampledCourier } from '../map/mapStore';
import { rankCouriers } from './distance';
import type { CourierListItem } from './types';

interface OnShiftCourier {
  readonly id: string;
  readonly name: string;
  readonly onShift: boolean;
  readonly hasOrder: boolean;
}

/**
 * The couriers an order can go to, best first. Without the live map nobody's signal is known, so every
 * free courier on shift stays available and the last known position is used for the distance.
 */
export function courierChoices(
  fleet: readonly OnShiftCourier[],
  live: readonly SampledCourier[],
  target: readonly [number, number],
  mapLive: boolean
): CourierListItem[] {
  const liveById = new Map(live.map((c) => [c.id, c]));
  const onShift = fleet
    .filter((c) => c.onShift)
    .map((c) => {
      const seen = liveById.get(c.id);
      return {
        id: c.id,
        name: c.name,
        status: c.hasOrder || (mapLive && seen?.status === 'busy') ? ('busy' as const) : ('free' as const),
        online: mapLive ? (seen?.online ?? false) : true,
        position: seen ? ([seen.lng, seen.lat] as const) : null,
      };
    });
  return rankCouriers(onShift, target).map(({ courier, distanceM, eligible }) => ({
    id: courier.id,
    name: courier.name,
    status: courier.status,
    online: courier.online,
    distanceM,
    eligible,
  }));
}
