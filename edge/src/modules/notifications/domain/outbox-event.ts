import { z } from "zod";

export interface OutboxEvtFrame {
  t: "evt";
  id: string;
  o: string;
  v: number;
  k: string;
}

export interface OutboxRow {
  id: string;
  city_id: string;
  order_id: string;
  event_id: string;
  topic: string;
  payload: unknown;
  attempts: number;
}

export interface OutboxDispatch {
  cityId: string;
  frame: OutboxEvtFrame;
  customerId?: string;
  courierIds: string[];
  actorRole?: string;
  /** The courier on the order after the change, if any. */
  courierId?: string;
  /** A fine this change made the customer owe (a paid cancel past the free ones of the day). */
  finePiastres?: number;
  /** How the courier recorded a price answer (phone, whatsapp, no_answer). */
  by?: string;
  /** The price and fee at the time of the change; the price notice reads both. */
  amounts?: { quotedPiastres: number; deliveryFeePiastres: number };
}

const CUSTOMER_HIDDEN_ACTIONS = new Set([
  "offer",
  "decline_offer",
  "expire_offer",
]);

const outboxPayloadSchema = z.object({
  event_id: z.string().min(1),
  order_id: z.string().min(1),
  city_id: z.string().min(1),
  action: z.string().min(1),
  version: z.number().int().positive(),
  actor_id: z.string().min(1).nullable().optional(),
  actor_role: z.string().optional(),
  customer_id: z.string().min(1).nullable().optional(),
  courier_id: z.string().min(1).nullable().optional(),
  previous_courier_id: z.string().min(1).nullable().optional(),
  fine_piastres: z.number().int().positive().nullable().optional(),
  by: z.string().min(1).nullable().optional(),
  quoted_price_piastres: z.number().int().nonnegative().nullable().optional(),
  delivery_fee_piastres: z.number().int().nonnegative().nullable().optional(),
});

export function parseOutboxDispatch(row: OutboxRow): OutboxDispatch | null {
  const parsed = outboxPayloadSchema.safeParse(row.payload);
  if (!parsed.success) {
    return null;
  }

  const p = parsed.data;
  const courierSet = new Set<string>();
  if (p.courier_id) {
    courierSet.add(p.courier_id);
  }
  if (p.previous_courier_id) {
    courierSet.add(p.previous_courier_id);
  }
  if (p.actor_role === "courier" && p.actor_id) {
    courierSet.add(p.actor_id);
  }

  const customerId =
    p.customer_id && !CUSTOMER_HIDDEN_ACTIONS.has(p.action)
      ? p.customer_id
      : undefined;

  return {
    cityId: p.city_id,
    frame: {
      t: "evt",
      id: p.event_id,
      o: p.order_id,
      v: p.version,
      k: p.action,
    },
    ...(customerId ? { customerId } : {}),
    courierIds: Array.from(courierSet),
    ...(p.actor_role ? { actorRole: p.actor_role } : {}),
    ...(p.courier_id ? { courierId: p.courier_id } : {}),
    ...(p.fine_piastres ? { finePiastres: p.fine_piastres } : {}),
    ...(p.by ? { by: p.by } : {}),
    ...(typeof p.quoted_price_piastres === "number" && typeof p.delivery_fee_piastres === "number"
      ? {
          amounts: {
            quotedPiastres: p.quoted_price_piastres,
            deliveryFeePiastres: p.delivery_fee_piastres,
          },
        }
      : {}),
  };
}
