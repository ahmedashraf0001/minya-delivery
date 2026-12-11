import { describe, expect, it } from 'vitest';
import { placePinTag, type ScreenBox } from '../src/features/map/tagPlacement';

const BOUNDS = { left: 8, top: 32, right: 1000, bottom: 620 };

const apart = (a: ScreenBox, b: ScreenBox) =>
  a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

describe('placePinTag', () => {
  it('places customer tag above and shop tag on preferred side when unobstructed', () => {
    const cust = placePinTag(400, 300, 84, 30, 'customer', [], BOUNDS);
    expect(cust.y + cust.h).toBeLessThan(300);

    const shop = placePinTag(400, 420, 140, 30, 'shop', [], BOUNDS);
    expect(shop.x).toBeGreaterThan(400);
  });

  it('moves customer tag to a free side when a courier occupies the preferred side above', () => {
    const courierAbove: ScreenBox = { x: 373, y: 240, w: 54, h: 54 };
    const chosen = placePinTag(400, 300, 84, 30, 'customer', [courierAbove], BOUNDS);
    expect(apart(chosen, courierAbove)).toBe(true);
  });

  it('moves shop tag to a free side when couriers occupy its preferred side and route occupies above', () => {
    const courierRight: ScreenBox = { x: 416, y: 393, w: 54, h: 54 };
    const tripAbove: ScreenBox = { x: 392, y: 360, w: 16, h: 40 };
    const obstacles = [courierRight, tripAbove];
    const chosen = placePinTag(400, 420, 140, 30, 'shop', obstacles, BOUNDS);
    for (const obs of obstacles) {
      expect(apart(chosen, obs)).toBe(true);
    }
  });
});
