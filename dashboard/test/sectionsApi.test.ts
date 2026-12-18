import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../src/shared/api/apiClient';
import {
  courierStatsSchema,
  createSectionsApi,
  numbersSchema,
  ordersPageSchema,
  shopsSchema,
  timelineSchema,
} from '../src/features/sections/sectionsApi';

const ID = '3f8a7c1e-5b2d-4e9a-8c6f-1a2b3c4d5e6f';
const AT = '2026-12-18T10:00:00+00:00';

const order = {
  id: ID,
  code: '3F8A7C1E',
  request_text: 'فلتر زيت',
  customer_name: 'سلمى',
  courier_name: null,
  state: 'delivered',
  created_at: AT,
  ended_at: AT,
  minutes: 34,
  amount_piastres: 13500,
  end_reason: null,
};

const shop = {
  id: ID,
  name: 'فرن الأمل',
  category: 'bakery',
  lat: 30.5,
  lng: 31.3,
  source: 'purchase',
  confirmed: false,
  active: true,
  purchases: 3,
  also_sells: ['grocery'],
  added_by_name: null,
  created_at: AT,
  last_purchase_at: null,
};

const totals = { orders: 10, delivered: 9, delivered_ratio: 0.9, avg_minutes: 31, fees_piastres: 5000 };

describe('section answers are checked before use', () => {
  it('accepts a good orders page and rejects a malformed one', () => {
    const page = {
      counts: { all: 1, delivered: 1, cancelled: 0, refused: 0, active: 0 },
      orders: [order],
      next_before: null,
    };
    expect(ordersPageSchema.safeParse(page).success).toBe(true);
    expect(ordersPageSchema.safeParse({ ...page, orders: [{ ...order, minutes: 'x' }] }).success).toBe(false);
    expect(ordersPageSchema.safeParse({ ...page, counts: { all: -1 } }).success).toBe(false);
    expect(ordersPageSchema.safeParse({ ...page, next_before: 'yesterday' }).success).toBe(false);
    expect(ordersPageSchema.safeParse({ orders: [] }).success).toBe(false);
  });

  it('rejects a timeline photo that is not an http link', () => {
    const base = {
      order: {
        id: ID, code: 'X', state: 'delivered', request_text: 'a', purchase_place_text: null, customer_name: null,
        customer_phone: null, courier_name: null, address: null, budget_piastres: null, delivery_fee_piastres: null,
        quoted_price_piastres: null, approved_price_piastres: null, amount_due_piastres: null,
        collected_piastres: null, payment_method: null, created_at: AT,
      },
      events: [],
      shop: null,
      photos: [{ kind: 'receipt', url: 'https://files.example/a.jpg' }],
    };
    expect(timelineSchema.safeParse(base).success).toBe(true);
    expect(timelineSchema.safeParse({ ...base, photos: [{ kind: 'receipt', url: 'javascript:alert(1)' }] }).success).toBe(false);
    expect(timelineSchema.safeParse({ ...base, photos: [{ kind: 'selfie', url: 'https://a.b/c' }] }).success).toBe(false);
  });

  it('reads the fine, the customer and an event payload when the timeline carries them', () => {
    const base = {
      order: {
        id: ID, code: 'X', state: 'cancelled', request_text: 'a', purchase_place_text: null, customer_name: null,
        customer_phone: null, courier_name: null, address: null, budget_piastres: null, delivery_fee_piastres: 2500,
        quoted_price_piastres: null, approved_price_piastres: null, amount_due_piastres: null,
        collected_piastres: null, payment_method: null, created_at: AT, customer_id: ID, customer_blocked: false,
      },
      events: [{ at: AT, action: 'reject_price', from_state: 'price_pending', to_state: 'cancelled', actor_role: 'courier',
        actor_name: null, reason: 'price_refused', payload: { by: 'phone' } }],
      fine: { id: ID, amount_piastres: 2500, status: 'due' },
      shop: null,
      photos: [],
    };
    const parsed = timelineSchema.parse(base);
    expect(parsed.fine?.status).toBe('due');
    expect(parsed.events[0]?.payload?.['by']).toBe('phone');
    expect(parsed.order.customer_id).toBe(ID);
    expect(timelineSchema.safeParse({ ...base, fine: { ...base.fine, status: 'waived' } }).success).toBe(false);
    expect(timelineSchema.safeParse({ ...base, fine: { ...base.fine, amount_piastres: 0 } }).success).toBe(false);
    // An older server sends none of it.
    expect(timelineSchema.parse({ ...base, fine: undefined }).fine).toBeUndefined();
  });

  it('checks courier stats', () => {
    const row = {
      courier_id: ID, name: 'كريم', state: 'busy', delivered: 1, avg_delivery_minutes: null, offers: 2,
      offers_accepted: 1, fees_piastres: 0, collected_piastres: 0,
    };
    const stats = {
      summary: { couriers: 1, on_shift: 1, free: 0, avg_accept_seconds: null, accept_ratio: null, collected_piastres: 0 },
      couriers: [row],
    };
    expect(courierStatsSchema.safeParse(stats).success).toBe(true);
    expect(courierStatsSchema.safeParse({ ...stats, couriers: [{ ...row, state: 'sleeping' }] }).success).toBe(false);
    expect(courierStatsSchema.safeParse({ ...stats, summary: { ...stats.summary, accept_ratio: 1.4 } }).success).toBe(false);
  });

  it('checks shops', () => {
    const answer = { counts: { all: 1, unconfirmed: 1, new: 0 }, shops: [shop] };
    expect(shopsSchema.safeParse(answer).success).toBe(true);
    expect(shopsSchema.safeParse({ ...answer, shops: [{ ...shop, lat: 120 }] }).success).toBe(false);
    expect(shopsSchema.safeParse({ ...answer, shops: [{ ...shop, source: 'guess' }] }).success).toBe(false);
  });

  it('checks numbers', () => {
    const numbers = {
      totals,
      previous: totals,
      per_day: [{ day: '2026-12-18', orders: 4 }],
      stages: [{ stage: 'review', minutes: null }],
      dearer_ratio: 0.4,
      by_hour: [{ weekday: 6, hour: 19, orders: 12 }],
      not_completed: [{ reason: 'refused', orders: 2 }],
    };
    expect(numbersSchema.safeParse(numbers).success).toBe(true);
    expect(numbersSchema.safeParse({ ...numbers, by_hour: [{ weekday: 7, hour: 1, orders: 1 }] }).success).toBe(false);
    expect(numbersSchema.safeParse({ ...numbers, per_day: [{ day: '18/12', orders: 4 }] }).success).toBe(false);
    expect(numbersSchema.safeParse({ ...numbers, dearer_ratio: 2 }).success).toBe(false);
  });
});

describe('the client', () => {
  function clientWith(body: unknown, status = 200) {
    const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status }));
    const api = createSectionsApi(createApiClient({ baseUrl: 'https://api.test', getAccessToken: async () => 't', fetch }));
    return { api, fetch };
  }

  it('asks for the orders with the built query and the admin token', async () => {
    const { api, fetch } = clientWith({
      counts: { all: 0, delivered: 0, cancelled: 0, refused: 0, active: 0 },
      orders: [],
      next_before: null,
    });
    await api.getOrders({ period: 'week', state: 'refused', q: 'x' });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/v1/admin/orders?period=week&state=refused&q=x&limit=50');
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer t');
  });

  it('throws bad_response for a malformed answer', async () => {
    const { api } = clientWith({ shops: 'no' });
    await expect(api.getShops('all', '')).rejects.toMatchObject({ kind: 'bad_response' });
  });

  it('edits a shop with PATCH and merges with POST', async () => {
    const { api, fetch } = clientWith(shop);
    await api.patchShop(ID, { confirmed: true });
    await api.mergeShop(ID, '4f8a7c1e-5b2d-4e9a-8c6f-1a2b3c4d5e6f');
    const calls = fetch.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]?.[1].method).toBe('PATCH');
    expect(calls[0]?.[1].body).toBe('{"confirmed":true}');
    expect(calls[1]?.[0]).toBe(`https://api.test/v1/admin/shops/${ID}/merge`);
    expect(calls[1]?.[1].method).toBe('POST');
  });
});

describe('fines and blocking', () => {
  const fine = { id: ID, amount_piastres: 2500, status: 'paid' };

  function clientWith(body: unknown) {
    const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
    const api = createSectionsApi(createApiClient({ baseUrl: 'https://api.test', getAccessToken: async () => 't', fetch }));
    return { api, calls: () => fetch.mock.calls as unknown as [string, RequestInit][] };
  }

  it('settles a fine with POST and the new status', async () => {
    const { api, calls } = clientWith(fine);
    expect((await api.settleFine(ID, 'paid')).status).toBe('paid');
    expect(calls()[0]?.[0]).toBe(`https://api.test/v1/admin/fines/${ID}`);
    expect(calls()[0]?.[1].method).toBe('POST');
    expect(calls()[0]?.[1].body).toBe('{"status":"paid"}');
  });

  it('lists fines by status', async () => {
    const { api, calls } = clientWith({
      fines: [{ ...fine, status: 'due', order_id: ID, customer_name: 'سلمى', customer_phone: null, courier_name: null, created_at: AT }],
    });
    const answer = await api.getFines('due');
    expect(answer.fines[0]?.order_id).toBe(ID);
    expect(calls()[0]?.[0]).toBe('https://api.test/v1/admin/fines?status=due');
  });

  it('blocks and unblocks a customer', async () => {
    const { api, calls } = clientWith({ blocked: true });
    expect(await api.setCustomerBlocked(ID, true)).toBe(true);
    expect(calls()[0]?.[0]).toBe(`https://api.test/v1/admin/customers/${ID}/block`);
    expect(calls()[0]?.[1].body).toBe('{"blocked":true}');
  });
});
