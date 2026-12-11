import { describe, expect, it } from 'vitest';
import { groupOrders } from '../src/features/orders/grouping';
import type { OrderItem, OrderStatus } from '../src/features/orders/types';

function makeOrder(id: string, status: OrderStatus, waitingMinutes: number): OrderItem {
  return {
    id,
    status,
    customerName: `عميل ${id}`,
    placeName: `محل ${id}`,
    waitingMinutes,
  };
}

describe('groupOrders', () => {
  it('groups orders into needsCourier, needsReview, and inTransit, omitting terminal states', () => {
    const orders: OrderItem[] = [
      makeOrder('a1', 'approved', 8),
      makeOrder('r1', 'submitted', 5),
      makeOrder('r2', 'in_review', 11),
      makeOrder('t1', 'offered', 4),
      makeOrder('t2', 'on_the_way', 18),
      makeOrder('t3', 'arrived', 22),
      makeOrder('done1', 'delivered', 30),
      makeOrder('done2', 'cancelled', 12),
      makeOrder('done3', 'unavailable', 9),
      makeOrder('done4', 'refused', 15),
      makeOrder('done5', 'failed', 20),
    ];

    const grouped = groupOrders(orders);
    expect(grouped.needsCourier.map((o) => o.id)).toEqual(['a1']);
    expect(grouped.needsReview.map((o) => o.id)).toEqual(['r2', 'r1']);
    expect(grouped.inTransit.map((o) => o.id)).toEqual(['t3', 't2', 't1']);
    expect(grouped.waitingAdminCount).toBe(3);
  });

  it('sorts each group oldest first (highest waitingMinutes first) with deterministic id tie-break', () => {
    const orders: OrderItem[] = [
      makeOrder('ord-b', 'approved', 8),
      makeOrder('ord-c', 'approved', 14),
      makeOrder('ord-a', 'approved', 8),
      makeOrder('rev-2', 'in_review', 3),
      makeOrder('rev-1', 'submitted', 11),
      makeOrder('rev-4', 'submitted', 1),
      makeOrder('rev-3', 'in_review', 5),
    ];

    const grouped = groupOrders(orders);
    expect(grouped.needsCourier.map((o) => o.id)).toEqual(['ord-c', 'ord-a', 'ord-b']);
    expect(grouped.needsReview.map((o) => o.id)).toEqual(['rev-1', 'rev-3', 'rev-2', 'rev-4']);
  });

  it('handles an empty list cleanly', () => {
    const grouped = groupOrders([]);
    expect(grouped.needsCourier).toEqual([]);
    expect(grouped.needsReview).toEqual([]);
    expect(grouped.inTransit).toEqual([]);
    expect(grouped.waitingAdminCount).toBe(0);
  });
});
