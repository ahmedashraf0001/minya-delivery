// What the admin dashboard asks of the server, with every answer checked before it is used.
import { z } from 'zod';
import type { ApiClient } from '../../shared/api/apiClient';
import type { OrderCommand } from '../orders/commands';
import { ORDER_STATUSES, type OrderItem, type OrderPhotos } from '../orders/types';

const meSchema = z.object({ role: z.string(), name: z.string().nullable() });

const openFlagSchema = z.object({ id: z.guid(), kind: z.string(), note: z.string().nullable() });

const queueRowSchema = z.object({
  id: z.guid(),
  state: z.enum(ORDER_STATUSES),
  version: z.number().int(),
  customer_name: z.string().nullable(),
  customer_phone: z.string().nullable(),
  courier_id: z.guid().nullable(),
  courier_name: z.string().nullable(),
  courier_phone: z.string().nullable(),
  address_street: z.string(),
  address_landmark: z.string().nullable(),
  address_lat: z.number(),
  address_lng: z.number(),
  request_text: z.string(),
  purchase_place_text: z.string().nullable(),
  purchase_lat: z.number().nullable(),
  purchase_lng: z.number().nullable(),
  budget_piastres: z.number().int(),
  delivery_fee_piastres: z.number().int(),
  payment_method: z.enum(['cash', 'vodafone_cash', 'instapay']),
  needs_clarification: z.boolean(),
  question: z.string().nullable(),
  answer: z.string().nullable(),
  allowed_actions: z.array(z.string()),
  created_at: z.iso.datetime({ offset: true }),
  offer_expires_at: z.iso.datetime({ offset: true }).nullable(),
  // Older servers leave it out.
  open_flags: z.array(openFlagSchema).optional(),
});

const courierRowSchema = z.object({
  courier_id: z.guid(),
  name: z.string().nullable(),
  on_shift: z.boolean(),
  current_order_id: z.guid().nullable(),
});

const orderPhotosSchema = z.object({
  photos: z.array(z.object({ url: z.url({ protocol: /^https?$/ }), kind: z.string() })),
  photos_unavailable: z.boolean().optional(),
});

const ticketSchema = z.object({ ticket: z.string().min(1), city_id: z.string().min(1) });
const resolvedFlagSchema = z.object({ id: z.guid() });
const commandResultSchema = z.object({ id: z.guid(), version: z.number().int() });

export type Ticket = z.infer<typeof ticketSchema>;

/** An order as the server sent it; waiting minutes are counted on screen from `createdAtMs`. */
export type QueueOrder = Omit<OrderItem, 'waitingMinutes'> & {
  readonly version: number;
  readonly createdAtMs: number;
};

export interface FleetCourier {
  readonly id: string;
  readonly name: string;
  readonly onShift: boolean;
  readonly hasOrder: boolean;
}

function toQueueOrder(row: z.infer<typeof queueRowSchema>): QueueOrder {
  return {
    id: row.id,
    status: row.state,
    version: row.version,
    createdAtMs: Date.parse(row.created_at),
    customerName: row.customer_name?.trim() || 'زبون من غير اسم',
    placeName: row.purchase_place_text?.trim() || 'أي محل',
    requestSummary: row.request_text,
    deliveryAddress: [row.address_street, row.address_landmark].filter(Boolean).join('، '),
    paymentMethod: row.payment_method,
    budgetPiastres: row.budget_piastres,
    deliveryFeePiastres: row.delivery_fee_piastres,
    customerLngLat: [row.address_lng, row.address_lat],
    needsClarification: row.needs_clarification,
    allowedActions: row.allowed_actions,
    ...(row.customer_phone ? { customerPhone: row.customer_phone } : {}),
    ...(row.question ? { question: row.question } : {}),
    ...(row.answer ? { answer: row.answer } : {}),
    ...(row.courier_id ? { courierId: row.courier_id } : {}),
    ...(row.courier_name ? { courierName: row.courier_name } : {}),
    ...(row.courier_phone ? { courierPhone: row.courier_phone } : {}),
    ...(row.offer_expires_at ? { offerExpiresAtMs: Date.parse(row.offer_expires_at) } : {}),
    ...(row.open_flags && row.open_flags.length > 0
      ? { openFlags: row.open_flags.map((f) => ({ id: f.id, kind: f.kind, ...(f.note ? { note: f.note } : {}) })) }
      : {}),
    ...(row.purchase_lng !== null && row.purchase_lat !== null
      ? { pickupLngLat: [row.purchase_lng, row.purchase_lat] as const }
      : {}),
  };
}

function commandPayload(command: OrderCommand): Record<string, unknown> {
  switch (command.action) {
    case 'start_review':
      return {};
    case 'approve':
      return { budget_piastres: command.budgetPiastres, delivery_fee_piastres: command.deliveryFeePiastres };
    case 'ask_clarification':
      return { question: command.question };
    case 'offer':
      return { courier_id: command.courierId };
    default:
      return { reason: command.reason };
  }
}

export interface ServerApi {
  getMe(): Promise<{ role: string; name: string | null }>;
  getQueue(signal: AbortSignal): Promise<QueueOrder[]>;
  getCouriers(signal: AbortSignal): Promise<FleetCourier[]>;
  getOrderPhotos(orderId: string, signal: AbortSignal): Promise<OrderPhotos>;
  getTicket(deviceId: string): Promise<Ticket>;
  sendCommand(command: OrderCommand, expectedVersion: number, idempotencyKey: string): Promise<void>;
  /** The office has dealt with a flag. */
  resolveFlag(flagId: string): Promise<void>;
}

export function createServerApi(client: ApiClient): ServerApi {
  return {
    getMe: () => client.get('/v1/me', meSchema),
    getQueue: async (signal) =>
      (await client.get('/v1/admin/queue', z.array(queueRowSchema), signal)).map(toQueueOrder),
    getCouriers: async (signal) =>
      (await client.get('/v1/admin/couriers', z.array(courierRowSchema), signal)).map((row) => ({
        id: row.courier_id,
        name: row.name?.trim() || 'مندوب من غير اسم',
        onShift: row.on_shift,
        hasOrder: row.current_order_id !== null,
      })),
    getOrderPhotos: async (orderId, signal) => {
      const res = await client.get(`/v1/orders/${orderId}`, orderPhotosSchema, signal);
      return {
        urls: res.photos.filter((p) => p.kind === 'request').map((p) => p.url),
        unavailable: res.photos_unavailable ?? false,
      };
    },
    getTicket: (deviceId) => client.post('/v1/realtime/ticket', ticketSchema, { body: { dev: deviceId } }),
    resolveFlag: async (flagId) => {
      await client.post(`/v1/admin/flags/${encodeURIComponent(flagId)}/resolve`, resolvedFlagSchema, { body: {} });
    },
    sendCommand: async (command, expectedVersion, idempotencyKey) => {
      await client.post(`/v1/orders/${command.orderId}/commands`, commandResultSchema, {
        idempotencyKey,
        body: { action: command.action, expected_version: expectedVersion, payload: commandPayload(command) },
      });
    },
  };
}
