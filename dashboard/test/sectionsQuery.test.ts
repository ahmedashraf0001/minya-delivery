import { describe, expect, it } from 'vitest';
import {
  cleanSearch,
  couriersPath,
  numbersPath,
  ordersPath,
  queryString,
  SEARCH_MAX,
  shopsPath,
} from '../src/features/sections/query';

describe('query building', () => {
  it('leaves out what is empty and encodes the rest', () => {
    expect(queryString({ a: 'x y', b: '', c: undefined, d: 3 })).toBe('?a=x+y&d=3');
    expect(queryString({})).toBe('');
  });

  it('builds the orders path with period, state and paging', () => {
    expect(ordersPath({ period: 'week', state: 'delivered', q: '' })).toBe(
      '/v1/admin/orders?period=week&state=delivered&limit=50'
    );
    const before = '2026-12-18T10:00:00.000Z';
    const path = ordersPath({ period: 'today', state: 'all', q: ' سكر ', before, limit: 20 });
    const params = new URL(path, 'http://x').searchParams;
    expect(params.get('q')).toBe('سكر');
    expect(params.get('before')).toBe(before);
    expect(params.get('limit')).toBe('20');
  });

  it('keeps the search and the page size inside what the server accepts', () => {
    expect(cleanSearch('a'.repeat(200))).toHaveLength(SEARCH_MAX);
    expect(new URL(ordersPath({ period: 'today', state: 'all', q: '', limit: 500 }), 'http://x').searchParams.get('limit')).toBe('100');
    expect(new URL(ordersPath({ period: 'today', state: 'all', q: '', limit: 0 }), 'http://x').searchParams.get('limit')).toBe('1');
  });

  it('builds the other paths', () => {
    expect(couriersPath('month')).toBe('/v1/admin/couriers/stats?period=month');
    expect(shopsPath('unconfirmed', '')).toBe('/v1/admin/shops?filter=unconfirmed');
    expect(shopsPath('all', 'فرن')).toBe(`/v1/admin/shops?filter=all&q=${encodeURIComponent('فرن')}`);
    expect(numbersPath('quarter')).toBe('/v1/admin/numbers?period=quarter');
  });
});
