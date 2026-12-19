import { describe, expect, it } from 'vitest';
import { flagLabel } from '../src/features/orders/flags';
import { eventLabel } from '../src/features/sections/labels';
import { flagSchema, timelineSchema } from '../src/features/sections/sectionsApi';

const flag = {
  id: '70000000-0000-4000-8000-000000000001',
  kind: 'shop_closed',
  note: null,
  created_at: '2026-12-19T10:00:00Z',
  resolved_at: null,
};

describe('order flags', () => {
  it('names every kind the server can raise, and shows an unknown one as it came', () => {
    for (const kind of [
      'shop_closed', 'item_missing', 'bought_elsewhere', 'no_answer', 'no_receipt',
      'address_changed', 'customer_absent', 'far_from_shop', 'other', 'not_received',
    ]) {
      expect(flagLabel(kind)).not.toBe(kind);
    }
    expect(flagLabel('new_kind')).toBe('new_kind');
  });

  it('accepts a flag with or without a photo and rejects a malformed one', () => {
    expect(flagSchema.safeParse(flag).success).toBe(true);
    expect(flagSchema.safeParse({ ...flag, photo_url: 'https://x.test/a.jpg' }).success).toBe(true);
    expect(flagSchema.safeParse({ ...flag, id: 'x' }).success).toBe(false);
    expect(flagSchema.safeParse({ ...flag, photo_url: 'javascript:alert(1)' }).success).toBe(false);
  });

  it('keeps timelines from older servers (no flags) valid', () => {
    const base = {
      order: {
        id: flag.id, code: 'A', state: 'delivered', request_text: 'x', purchase_place_text: null,
        customer_name: null, customer_phone: null, courier_name: null, address: null,
        budget_piastres: null, delivery_fee_piastres: null, quoted_price_piastres: null,
        approved_price_piastres: null, amount_due_piastres: null, collected_piastres: null,
        payment_method: null, created_at: '2026-12-19T10:00:00Z',
      },
      events: [], shop: null, photos: [],
    };
    expect(timelineSchema.safeParse(base).success).toBe(true);
    expect(timelineSchema.safeParse({ ...base, flags: [flag] }).success).toBe(true);
  });

  it('words the new steps in the timeline', () => {
    expect(eventLabel('report_problem')).not.toBe('report_problem');
    expect(eventLabel('move_drop')).not.toBe('move_drop');
  });
});
