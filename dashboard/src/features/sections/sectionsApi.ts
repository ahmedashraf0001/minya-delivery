// What the six sections ask of the server (docs/ADMIN_SECTIONS_API.md), every answer checked before use.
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

// ---- the day count («الجرد») -------------------------------------------------------------------------

const piastres = z.number().int();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const shareModeSchema = z.enum(['percent', 'fixed', 'none']);

/** Percent: value is a percentage of the fee. Fixed: value is piastres per order. None: no share. */
export const shareRuleSchema = z.object({ mode: shareModeSchema, value: z.number().nonnegative() });

export const shareSettingsSchema = z.object({
  city_name: z.string().nullable(),
  city: shareRuleSchema.extend({ updated_at: iso.nullable() }),
  overrides: z.array(
    shareRuleSchema.extend({ courier_id: z.guid(), name: z.string().nullable(), updated_at: iso })
  ),
  couriers: z.array(z.object({ id: z.guid(), name: z.string().nullable() })),
});

const dayFineSchema = z.object({
  id: z.guid(),
  amount_piastres: piastres,
  status: fineStatusSchema,
  settled_role: z.enum(['courier', 'admin']).nullable(),
});

export const ORDER_KINDS = [
  'delivered',
  'open',
  'price_refused',
  'cancelled_at_shop',
  'cancelled_early',
  'no_courier',
  'ended',
] as const;

const dayOrderSchema = z.object({
  id: z.guid(),
  code: z.string(),
  created_at: iso,
  state: z.string(),
  kind: z.enum(ORDER_KINDS),
  customer_name: z.string().nullable(),
  price_piastres: piastres.nullable(),
  fee_piastres: piastres,
  office_share_piastres: piastres,
  price_by: z.enum(['phone', 'whatsapp']).nullable(),
  paid_cancel: z.boolean(),
  has_receipt: z.boolean(),
  fine: dayFineSchema.nullable(),
});

export const dayTotalsSchema = z.object({
  orders: count,
  delivered: count,
  cancelled: count,
  no_courier: count,
  open: count,
  bought_piastres: piastres,
  collected_piastres: piastres,
  fees_piastres: piastres,
  office_share_piastres: piastres,
  fines_paid_piastres: piastres,
  fines_due_piastres: piastres,
  fines_collected_piastres: piastres,
  owed_piastres: piastres,
});

export const dayCourierSchema = z.object({
  courier_id: z.guid(),
  name: z.string().nullable(),
  rule: shareRuleSchema.extend({ own: z.boolean() }),
  delivered: count,
  bought_piastres: piastres,
  collected_piastres: piastres,
  fees_piastres: piastres,
  office_share_piastres: piastres,
  fines_collected_piastres: piastres,
  owed_piastres: piastres,
  orders: z.array(dayOrderSchema),
});

export const REVIEW_GROUPS = [
  'price_by_phone',
  'price_refused',
  'cancelled_at_shop',
  'fine_due',
  'open',
  'no_receipt',
] as const;
export type ReviewGroupId = (typeof REVIEW_GROUPS)[number];

const reviewItemSchema = z.object({
  order_id: z.guid(),
  code: z.string(),
  created_at: iso,
  customer_name: z.string().nullable(),
  courier_name: z.string().nullable(),
  state: z.string(),
  amount_piastres: piastres.nullable(),
  by: z.enum(['phone', 'whatsapp']).nullable(),
  paid_cancel: z.boolean(),
  end_actor: z.string().nullable(),
  fine: dayFineSchema.nullable(),
  done: z.boolean(),
});

export const dayCountSchema = z.object({
  day,
  today: z.boolean(),
  totals: dayTotalsSchema,
  couriers: z.array(dayCourierSchema),
  review: z.array(z.object({ group: z.enum(REVIEW_GROUPS), items: z.array(reviewItemSchema) })),
  share: shareSettingsSchema,
  report: z.object({ closed_at: iso, closed_by_name: z.string().nullable() }).nullable(),
});

export const dayReportSchema = z.object({
  day,
  closed_at: iso,
  closed_by_name: z.string().nullable(),
  totals: dayTotalsSchema,
  couriers: z.array(dayCourierSchema),
});

const reviewTickSchema = z.object({ order_id: z.guid(), group: z.enum(REVIEW_GROUPS), done: z.boolean() });

/** The city default (no courierId) or one courier's override; mode city removes the override. */
export interface ShareChange {
  readonly mode: 'percent' | 'fixed' | 'none' | 'city';
  readonly value?: number;
  readonly courierId?: string;
}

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
export type DayCount = z.infer<typeof dayCountSchema>;
export type DayTotals = z.infer<typeof dayTotalsSchema>;
export type DayCourier = z.infer<typeof dayCourierSchema>;
export type DayOrder = DayCourier['orders'][number];
export type ReviewItem = z.infer<typeof reviewItemSchema>;
export type DayReport = z.infer<typeof dayReportSchema>;
export type ShareRule = z.infer<typeof shareRuleSchema>;
export type ShareMode = z.infer<typeof shareModeSchema>;
export type ShareSettings = z.infer<typeof shareSettingsSchema>;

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
  getDayCount(day: string | null, signal?: AbortSignal): Promise<DayCount>;
  closeDay(day: string): Promise<DayReport>;
  setShare(change: ShareChange): Promise<ShareSettings>;
  reviewTick(orderId: string, group: ReviewGroupId, done: boolean): Promise<boolean>;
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
    getDayCount: (day, signal) =>
      client.get(day ? `/v1/admin/day-count?day=${encodeURIComponent(day)}` : '/v1/admin/day-count', dayCountSchema, signal),
    closeDay: (day) => client.post('/v1/admin/day-count/close', dayReportSchema, { body: { day } }),
    setShare: (change) =>
      client.post('/v1/admin/share', shareSettingsSchema, {
        body: {
          mode: change.mode,
          ...(change.value !== undefined ? { value: change.value } : {}),
          ...(change.courierId !== undefined ? { courier_id: change.courierId } : {}),
        },
      }),
    reviewTick: async (orderId, group, done) =>
      (await client.post('/v1/admin/review-tick', reviewTickSchema, { body: { order_id: orderId, group, done } })).done,
  };
}
