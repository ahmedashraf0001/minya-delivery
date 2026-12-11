// Pure trip planning on the street graph: where a courier goes next and by which streets.
import type { OrderItem, OrderStatus } from '../orders/types';
import { smoothRouteCorners } from './routeSmooth';
import type { StreetRouter } from './streetRouter';
import { createTripLine, type LngLat, type TripLine } from './tripGeometry';

export interface TripStop {
  readonly lngLat: LngLat;
  readonly label: string;
}

export interface CourierTrip {
  readonly line: TripLine;
  /** Thin dotted last metres between a street and a door; never part of the solid line. */
  readonly connectors: readonly (readonly [LngLat, LngLat])[];
  readonly stop: TripStop;
}

/** Statuses in which the courier still has to reach the shop (docs/ORDER_STATES.md). */
const BEFORE_PICKUP: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'offered',
  'accepted',
  'at_source',
  'price_pending',
]);

/** Average city speed of a delivery rider, 20 km/h, used only for the estimated minutes. */
const METRES_PER_MINUTE = 333;

/** The next place an order's courier must reach: the shop first, then the customer. */
export function nextStopOf(order: OrderItem): TripStop | null {
  if (BEFORE_PICKUP.has(order.status)) {
    return order.pickupLngLat ? { lngLat: order.pickupLngLat, label: order.placeName } : null;
  }
  return order.customerLngLat ? { lngLat: order.customerLngLat, label: order.customerName } : null;
}

export function planCourierTrip(
  router: StreetRouter,
  courierPos: LngLat,
  stop: TripStop
): CourierTrip | null {
  const route = router.route(courierPos, stop.lngLat);
  if (!route) return null;
  const connectors: Array<readonly [LngLat, LngLat]> = [];
  if (route.startConnector) connectors.push(route.startConnector);
  if (route.endConnector) connectors.push(route.endConnector);
  return {
    line: createTripLine(smoothRouteCorners(route.streetPath)),
    connectors,
    stop,
  };
}

export function etaMinutes(remainingM: number): number {
  return Math.max(1, Math.round(remainingM / METRES_PER_MINUTE));
}
