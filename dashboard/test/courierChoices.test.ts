import { describe, expect, it } from 'vitest';
import { courierChoices } from '../src/features/couriers/choices';
import { normalizeEgyptianMobile } from '../src/features/auth/authService';
import type { SampledCourier } from '../src/features/map/mapStore';

const SHOP = [31.346, 30.512] as const;
const FLEET = [
  { id: 'far', name: 'far', onShift: true, hasOrder: false },
  { id: 'near', name: 'near', onShift: true, hasOrder: false },
  { id: 'unseen', name: 'unseen', onShift: true, hasOrder: false },
  { id: 'working', name: 'working', onShift: true, hasOrder: true },
  { id: 'home', name: 'home', onShift: false, hasOrder: false },
];
const seen = (id: string, lng: number, status: 'free' | 'busy' = 'free') =>
  ({ id, lng, lat: SHOP[1], status, online: true }) as unknown as SampledCourier;
const LIVE = [seen('far', 31.36), seen('near', 31.347), seen('working', 31.346, 'busy'), seen('home', 31.346)];

describe('couriers an order can go to', () => {
  it('puts the nearest free courier first and leaves out those off shift', () => {
    const list = courierChoices(FLEET, LIVE, SHOP, true);
    expect(list.map((c) => c.id).slice(0, 2)).toEqual(['near', 'far']);
    expect(list.filter((c) => c.eligible).map((c) => c.id)).toEqual(['near', 'far']);
    expect(list.some((c) => c.id === 'home')).toBe(false);
  });

  it('still offers everyone free on shift when the map is down', () => {
    const list = courierChoices(FLEET, [], SHOP, false);
    expect(list.filter((c) => c.eligible).map((c) => c.id).sort()).toEqual(['far', 'near', 'unseen']);
    expect(list.find((c) => c.id === 'unseen')?.distanceM).toBeNull();
  });
});

describe('Egyptian mobile numbers', () => {
  it.each(['01012345678', '+20 101 234 5678', '00201012345678', '٠١٠١٢٣٤٥٦٧٨', '201012345678'])('reads %s', (raw) => {
    expect(normalizeEgyptianMobile(raw)).toBe('+201012345678');
  });
  it.each(['', '0101234567', '0221234567', '+14155550100'])('refuses %s', (raw) => {
    expect(normalizeEgyptianMobile(raw)).toBeNull();
  });
});
