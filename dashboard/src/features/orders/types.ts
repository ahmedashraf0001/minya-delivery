export type ColumnLoadState = 'ready' | 'loading' | 'empty' | 'error' | 'offline';

export const ORDER_STATUSES = [
  'submitted',
  'in_review',
  'approved',
  'offered',
  'accepted',
  'at_source',
  'price_pending',
  'purchased',
  'on_the_way',
  'arrived',
  'delivered',
  'cancelled',
  'unavailable',
  'refused',
  'failed',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type PaymentMethod = 'cash' | 'vodafone_cash' | 'instapay';

export interface OrderItem {
  readonly id: string;
  readonly status: OrderStatus;
  readonly customerName: string;
  readonly placeName: string;
  readonly waitingMinutes: number;
  readonly requestSummary?: string;
  readonly deliveryAddress?: string;
  readonly paymentMethod?: PaymentMethod;
  readonly budgetPiastres?: number;
  readonly deliveryFeePiastres?: number;
  /** Courier carrying the order; present once the order left the courier choice. */
  readonly courierId?: string;
  readonly pickupLngLat?: readonly [number, number];
  readonly customerLngLat?: readonly [number, number];
  /** What the server allows this admin now. The dashboard shows these and decides nothing itself. */
  readonly allowedActions?: readonly string[];
  readonly customerPhone?: string;
  readonly courierName?: string;
  readonly courierPhone?: string;
  readonly needsClarification?: boolean;
  readonly question?: string;
  readonly answer?: string;
  /** When the pending offer runs out, in server time. */
  readonly offerExpiresAtMs?: number;
  /** Open flags, oldest first. */
  readonly openFlags?: readonly OrderFlag[];
}

/** Something the courier or the customer reported on an order that the office has not dealt with yet. */
export interface OrderFlag {
  readonly id: string;
  /** What kind of problem; unknown kinds from the server are shown as they came. */
  readonly kind: string;
  readonly note?: string;
}

/** Pictures the customer attached to the request. */
export interface OrderPhotos {
  readonly urls: readonly string[];
  readonly unavailable: boolean;
}
