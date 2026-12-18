import type { NumbersPeriod, Period } from './labels';

export type OrderStateFilter = 'all' | 'delivered' | 'cancelled' | 'refused' | 'active';
export const ORDER_STATE_FILTERS: readonly OrderStateFilter[] = ['all', 'delivered', 'cancelled', 'refused', 'active'];

export type ShopFilter = 'all' | 'unconfirmed' | 'new';

export const SEARCH_MAX = 80;
export const ORDERS_PAGE = 50;

type Param = string | number | undefined;

/** `?a=1&b=x`, leaving out what is empty; values are encoded, never trusted. */
export function queryString(params: Readonly<Record<string, Param>>): string {
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue;
    out.set(key, String(value));
  }
  const text = out.toString();
  return text ? `?${text}` : '';
}

export function cleanSearch(raw: string): string {
  return raw.trim().slice(0, SEARCH_MAX);
}

export interface OrdersQuery {
  readonly period: Period;
  readonly state: OrderStateFilter;
  readonly q: string;
  readonly before?: string | undefined;
  readonly limit?: number;
}

export function ordersPath(query: OrdersQuery): string {
  return `/v1/admin/orders${queryString({
    period: query.period,
    state: query.state,
    q: cleanSearch(query.q),
    before: query.before,
    limit: Math.min(100, Math.max(1, Math.round(query.limit ?? ORDERS_PAGE))),
  })}`;
}

export function couriersPath(period: Period): string {
  return `/v1/admin/couriers/stats${queryString({ period })}`;
}

export function shopsPath(filter: ShopFilter, q: string): string {
  return `/v1/admin/shops${queryString({ filter, q: cleanSearch(q) })}`;
}

export function numbersPath(period: NumbersPeriod): string {
  return `/v1/admin/numbers${queryString({ period })}`;
}
