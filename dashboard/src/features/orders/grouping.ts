import type { OrderItem, OrderStatus } from './types';

type OrderGroupKind = 'needs_courier' | 'needs_review' | 'in_transit' | 'terminal';

interface GroupedOrders {
  readonly needsCourier: readonly OrderItem[];
  readonly needsReview: readonly OrderItem[];
  readonly inTransit: readonly OrderItem[];
  readonly waitingAdminCount: number;
}

const NEEDS_COURIER_STATUSES = new Set<OrderStatus>(['approved']);
const NEEDS_REVIEW_STATUSES = new Set<OrderStatus>(['submitted', 'in_review']);
const IN_TRANSIT_STATUSES = new Set<OrderStatus>([
  'offered',
  'accepted',
  'at_source',
  'price_pending',
  'purchased',
  'on_the_way',
  'arrived',
]);

export function getOrderGroup(status: OrderStatus): OrderGroupKind {
  if (NEEDS_COURIER_STATUSES.has(status)) return 'needs_courier';
  if (NEEDS_REVIEW_STATUSES.has(status)) return 'needs_review';
  if (IN_TRANSIT_STATUSES.has(status)) return 'in_transit';
  return 'terminal';
}

function compareOldestFirst(a: OrderItem, b: OrderItem): number {
  if (b.waitingMinutes !== a.waitingMinutes) {
    return b.waitingMinutes - a.waitingMinutes;
  }
  return a.id.localeCompare(b.id);
}

/**
 * Splits active orders into admin-attention groups and in-transit orders,
 * sorted oldest first within every group.
 */
export function groupOrders(orders: readonly OrderItem[]): GroupedOrders {
  const needsCourier: OrderItem[] = [];
  const needsReview: OrderItem[] = [];
  const inTransit: OrderItem[] = [];

  for (const order of orders) {
    const group = getOrderGroup(order.status);
    if (group === 'needs_courier') {
      needsCourier.push(order);
    } else if (group === 'needs_review') {
      needsReview.push(order);
    } else if (group === 'in_transit') {
      inTransit.push(order);
    }
  }

  needsCourier.sort(compareOldestFirst);
  needsReview.sort(compareOldestFirst);
  inTransit.sort(compareOldestFirst);

  return {
    needsCourier,
    needsReview,
    inTransit,
    waitingAdminCount: needsCourier.length + needsReview.length,
  };
}
