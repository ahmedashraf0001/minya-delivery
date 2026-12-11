// What the map shows for the chosen order: its trip by street, its two places and the points to fit.
import type { OrderItem } from '../orders/types';
import type { MapPin } from './LiveMap';
import type { StreetRouter } from './streetRouter';
import type { LngLat } from './tripGeometry';

export interface OrderTrip {
  readonly route: readonly LngLat[];
  readonly connectors: readonly (readonly [LngLat, LngLat])[];
  readonly pins: readonly MapPin[];
  readonly fitPoints: readonly LngLat[];
}

export function planOrderTrip(
  order: OrderItem,
  router: StreetRouter | null,
  candidates: readonly LngLat[]
): OrderTrip | null {
  const { pickupLngLat: shop, customerLngLat: customer } = order;
  const pins: MapPin[] = [];
  if (shop) pins.push({ lngLat: shop, label: order.placeName, kind: 'shop' });
  if (customer) pins.push({ lngLat: customer, label: order.customerName, kind: 'customer' });
  if (pins.length === 0) return null;
  const found = shop && customer ? (router?.route(shop, customer) ?? null) : null;
  const route = found?.streetPath ?? [];
  const connectors = [found?.startConnector, found?.endConnector].filter((c) => c != null);
  return { route, connectors, pins, fitPoints: [...pins.map((p) => p.lngLat), ...route, ...candidates] };
}
