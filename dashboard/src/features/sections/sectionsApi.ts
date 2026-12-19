// What the five sections ask of the server (docs/ADMIN_SECTIONS_API.md), every answer checked before use.
import { z } from 'zod';
import type { ApiClient } from '../../shared/api/apiClient';
import type { NumbersPeriod, Period } from './labels';
import { couriersPath, numbersPath, ordersPath, shopsPath, type OrdersQuery, type ShopFilter } from './query';

const iso = z.iso.datetime({ offset: true });
const count = z.number().int().nonnegative();

const orderRowSchema = z.object({
  id: z.guid(),
  code: z.string(),
  request_text: z.string(),
  customer_name: z.string().nullable(),
  courier_name: z.string().nullable(),
  state: z.string(),
  created_at: iso,
  ended_at: iso.nullable(),
  minutes: z.number().nonnegative(),
  amount_piastres: z.number().int().nullable(),
  end_reason: z.string().nullable(),
});

export const ordersPageSchema = z.object({
  counts: z.object({ all: count, delivered: count, cancelled: count, refused: count, active: count }),
  orders: z.array(orderRowSchema),
  next_before: iso.nullable(),
});

const money = z.number().int().nullable();

export const fineStatusSchema = z.enum(['due', 'paid', 'forgiven']);

/** A cancel fine (docs/AUTO_DISPATCH.md): the order's delivery fee, owed by the customer. */
export const fineSchema = z.object({
  id: z.guid(),
  amount_piastres: z.number().int().positive(),
  status: fineStatusSchema,
});

export const adminFinesSchema = z.object({
  fines: z.array(
    fineSchema.extend({
      order_id: z.guid(),
      customer_id: z.guid().optional(),
      customer_blocked: z.boolean().optional(),
      customer_name: z.string().nullable(),
      customer_phone: z.string().nullable(),
      courier_name: z.string().nullable(),
      created_at: iso,
    })
  ),
});

const resolvedFlagSchema = z.object({ id: z.guid() });

export const blockedSchema = z.object({ blocked: z.boolean() });

/** A problem the courier or the customer reported; `resolved_at` is null until the office deals with it. */
export const flagSchema = z.object({
  id: z.guid(),
  kind: z.string(),
  note: z.string().nullable(),
  by_name: z.string().nullable().optional(),
  created_at: iso,
  resolved_at: iso.nullable(),
  resolved_by_name: z.string().nullable().optional(),
  photo_url: z.url({ protocol: /^https?$/ }).optional(),
});

export const timelineSchema = z.object({
  order: z.object({
    id: z.guid(),
    code: z.string(),
    state: z.string(),
    request_text: z.string(),
    purchase_place_text: z.string().nullable(),
    customer_name: z.string().nullable(),
    customer_phone: z.string().nullable(),
    // Needed to block the customer; older servers leave them out.
    customer_id: z.guid().optional(),
    customer_blocked: z.boolean().optional(),
    courier_name: z.string().nullable(),
    address: z.string().nullable(),
    budget_piastres: money,
    delivery_fee_piastres: money,
    quoted_price_piastres: money,
    approved_price_piastres: money,
    amount_due_piastres: money,
    collected_piastres: money,
    payment_method: z.string().nullable(),
    created_at: iso,
  }),
  events: z.array(
    z.object({
      at: iso,
      action: z.string(),
      from_state: z.string().nullable(),
      to_state: z.string().nullable(),
      actor_role: z.string().nullable(),
      actor_name: z.string().nullable(),
      reason: z.string().nullable(),
      // What the actor sent, e.g. {"by":"phone"} when the courier recorded the customer's answer.
      payload: z.record(z.string(), z.unknown()).nullable().optional(),
    })
  ),
  // Absent on older servers: the panel then looks the fine up in the fines list.
  fine: fineSchema.nullable().optional(),
  // Absent on older servers.
  flags: z.array(flagSchema).optional(),
  shop: z.object({ id: z.guid(), name: z.string() }).nullable(),
  photos: z.array(z.object({ kind: z.enum(['request', 'price', 'receipt']), url: z.url({ protocol: /^https?$/ }) })),
});

export const courierStatsSchema = z.object({
  summary: z.object({
    couriers: count,
    on_shift: count,
    free: count,
    avg_accept_seconds: z.number().nonnegative().nullable(),
    accept_ratio: z.number().min(0).max(1).nullable(),
    collected_piastres: z.number().int(),
  }),
  couriers: z.array(
    z.object({
      courier_id: z.guid(),
      name: z.string().nullable(),
      state: z.enum(['busy', 'free', 'off']),
      delivered: count,
      avg_delivery_minutes: z.number().nonnegative().nullable(),
      offers: count,
      offers_accepted: count,
      fees_piastres: z.number().int(),
      collected_piastres: z.number().int(),
    })
  ),
});

export const shopSchema = z.object({
  id: z.guid(),
  name: z.string(),
  category: z.string().nullable(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  source: z.enum(['person', 'purchase', 'open_data']),
  confirmed: z.boolean(),
  active: z.boolean(),
  purchases: count,
  also_sells: z.array(z.string()),
  added_by_name: z.string().nullable(),
  created_at: iso,
  last_purchase_at: iso.nullable(),
});

export const shopsSchema = z.object({
  counts: z.object({ all: count, unconfirmed: count, new: count }),
  shops: z.array(shopSchema),
});

const totalsSchema = z.object({
  orders: count,
  delivered: count,
  delivered_ratio: z.number().min(0).max(1).nullable(),
  avg_minutes: z.number().nonnegative().nullable(),
  fees_piastres: z.number().int(),
});

export const numbersSchema = z.object({
  totals: totalsSchema,
  previous: totalsSchema,
  per_day: z.array(z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), orders: count })),
  stages: z.array(z.object({ stage: z.string(), minutes: z.number().nonnegative().nullable() })),
  dearer_ratio: z.number().min(0).max(1).nullable(),
  by_hour: z.array(z.object({ weekday: z.number().int().min(0).max(6), hour: z.number().int().min(0).max(23), orders: count })),
  not_completed: z.array(z.object({ reason: z.string(), orders: count })),
});

export type OrdersPage = z.infer<typeof ordersPageSchema>;
export type OrderRow = OrdersPage['orders'][number];
export type OrderTimeline = z.infer<typeof timelineSchema>;
export type CourierStats = z.infer<typeof courierStatsSchema>;
export type CourierRow = CourierStats['couriers'][number];
export type Shop = z.infer<typeof shopSchema>;
export type ShopsAnswer = z.infer<typeof shopsSchema>;
export type Numbers = z.infer<typeof numbersSchema>;
export type Fine = z.infer<typeof fineSchema>;
export type Flag = z.infer<typeof flagSchema>;
export type FineStatus = z.infer<typeof fineStatusSchema>;
export type AdminFines = z.infer<typeof adminFinesSchema>;

export interface ShopPatch {
  readonly name?: string;
  readonly category?: string;
  readonly lat?: number;
  readonly lng?: number;
  readonly confirmed?: boolean;
  readonly active?: boolean;
}

export interface SectionsApi {
  getOrders(query: OrdersQuery, signal?: AbortSignal): Promise<OrdersPage>;
  getTimeline(orderId: string, signal?: AbortSignal): Promise<OrderTimeline>;
  getCourierStats(period: Period, signal?: AbortSignal): Promise<CourierStats>;
  getShops(filter: ShopFilter, q: string, signal?: AbortSignal): Promise<ShopsAnswer>;
  getNumbers(period: NumbersPeriod, signal?: AbortSignal): Promise<Numbers>;
  patchShop(id: string, patch: ShopPatch): Promise<Shop>;
  mergeShop(id: string, into: string): Promise<Shop>;
  getFines(status: FineStatus | null, signal?: AbortSignal): Promise<AdminFines>;
  settleFine(id: string, status: 'paid' | 'forgiven'): Promise<Fine>;
  setCustomerBlocked(customerId: string, blocked: boolean): Promise<boolean>;
  resolveFlag(flagId: string): Promise<void>;
}

export function createSectionsApi(client: ApiClient): SectionsApi {
  return {
    getOrders: (query, signal) => client.get(ordersPath(query), ordersPageSchema, signal),
    getTimeline: (orderId, signal) =>
      client.get(`/v1/admin/orders/${encodeURIComponent(orderId)}/timeline`, timelineSchema, signal),
    getCourierStats: (period, signal) => client.get(couriersPath(period), courierStatsSchema, signal),
    getShops: (filter, q, signal) => client.get(shopsPath(filter, q), shopsSchema, signal),
    getNumbers: (period, signal) => client.get(numbersPath(period), numbersSchema, signal),
    patchShop: (id, patch) =>
      client.patch(`/v1/admin/shops/${encodeURIComponent(id)}`, shopSchema, { body: patch }),
    mergeShop: (id, into) =>
      client.post(`/v1/admin/shops/${encodeURIComponent(id)}/merge`, shopSchema, { body: { into } }),
    getFines: (status, signal) =>
      client.get(status ? `/v1/admin/fines?status=${status}` : '/v1/admin/fines', adminFinesSchema, signal),
    settleFine: (id, status) =>
      client.post(`/v1/admin/fines/${encodeURIComponent(id)}`, fineSchema, { body: { status } }),
    setCustomerBlocked: async (customerId, blocked) =>
      (
        await client.post(`/v1/admin/customers/${encodeURIComponent(customerId)}/block`, blockedSchema, {
          body: { blocked },
        })
      ).blocked,
    resolveFlag: async (flagId) => {
      await client.post(`/v1/admin/flags/${encodeURIComponent(flagId)}/resolve`, resolvedFlagSchema, { body: {} });
    },
  };
}
