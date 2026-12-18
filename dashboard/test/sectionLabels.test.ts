import { describe, expect, it } from 'vitest';
import {
  COURIER_STATE_LABEL,
  eventLabel,
  eventText,
  FINE_STATUS_LABEL,
  orderPillText,
  reasonLabel,
  reasonShort,
  SHOP_CATEGORY_LABEL,
  stateLabel,
  stateTone,
  STAGE_LABEL,
  WEEKDAY_LABEL,
} from '../src/features/sections/labels';

describe('reason labels', () => {
  it('has a long phrase for every reason the numbers page can get', () => {
    for (const r of ['customer_cancelled', 'over_budget', 'office_cancelled', 'unavailable', 'refused', 'failed']) {
      expect(reasonLabel(r)).not.toBe(r);
      expect(reasonShort(r)).not.toBe(r);
    }
  });

  it('shows an unknown reason as it came and nothing for an empty one', () => {
    expect(reasonLabel('something_new')).toBe('something_new');
    expect(reasonShort('الزبون مردش')).toBe('الزبون مردش');
    expect(reasonShort(null)).toBeNull();
    expect(reasonShort('  ')).toBeNull();
  });
});

describe('order state words', () => {
  it('names the state and, for a bad end, why', () => {
    expect(orderPillText('delivered', null)).toBe('اتسلّم');
    expect(orderPillText('cancelled', 'customer_cancelled')).toBe('اتلغى · الزبون');
    expect(orderPillText('cancelled', null)).toBe('اتلغى');
    expect(orderPillText('on_the_way', 'x')).toBe('في الطريق');
  });

  it('sorts states into done, bad and active', () => {
    expect(stateTone('delivered')).toBe('done');
    for (const s of ['cancelled', 'unavailable', 'refused', 'failed']) expect(stateTone(s)).toBe('bad');
    expect(stateTone('offered')).toBe('active');
    expect(stateLabel('brand_new_state')).toBe('brand_new_state');
  });

  it('has words for the courier states, stages, weekdays, events and shop kinds', () => {
    expect(Object.keys(COURIER_STATE_LABEL).sort()).toEqual(['busy', 'free', 'off']);
    expect(Object.keys(STAGE_LABEL)).toHaveLength(5);
    expect(WEEKDAY_LABEL).toHaveLength(7);
    expect(eventLabel('mark_delivered')).toBe('اتسلّم');
    // Every action the server can write (app.order_transitions) has words.
    for (const action of ['accept_offer', 'answer_clarification', 'approve', 'approve_price', 'arrive_at_customer',
      'arrive_at_source', 'ask_clarification', 'cancel', 'create_order', 'decline_offer', 'enter_price', 'expire_offer',
      'mark_delivered', 'mark_failed', 'mark_purchased', 'mark_refused', 'mark_unavailable', 'offer', 'reassign',
      'start_delivery', 'start_review', 'auto_approve', 'give_up', 'reject_price']) {
      expect(eventLabel(action)).not.toBe(action);
    }
    expect(eventLabel('unknown_action')).toBe('unknown_action');
    expect(SHOP_CATEGORY_LABEL['other']).toBeDefined();
  });
});

describe('automatic dispatch and fines', () => {
  it('names the system and price-answer steps', () => {
    expect(eventLabel('auto_approve')).toBe('اتقبل تلقائي');
    expect(eventLabel('give_up')).toBe('مفيش مندوب');
    expect(eventLabel('reject_price')).toBe('العميل رفض السعر');
  });

  it('says when the courier recorded the answer from a call', () => {
    expect(eventText('reject_price', { by: 'phone' })).toBe('العميل رفض السعر (بالتليفون)');
    expect(eventText('approve_price', { by: 'phone' })).toBe('الزبون وافق على السعر (بالتليفون)');
    expect(eventText('approve_price', { by: 'whatsapp' })).toBe('الزبون وافق على السعر (واتساب)');
    expect(eventText('approve_price', { by: 'pigeon' })).toBe('الزبون وافق على السعر');
    expect(eventText('approve_price', null)).toBe('الزبون وافق على السعر');
    expect(eventText('approve_price')).toBe('الزبون وافق على السعر');
    // Only the price answers carry it.
    expect(eventText('cancel', { by: 'phone' })).toBe('اتلغى');
  });

  it('has words for the new end reasons and every fine status', () => {
    expect(reasonShort('no_courier')).toBe('مفيش مندوب');
    expect(orderPillText('cancelled', 'price_refused')).toBe('اتلغى · رفض السعر');
    expect(Object.keys(FINE_STATUS_LABEL).sort()).toEqual(['due', 'forgiven', 'paid']);
  });
});
