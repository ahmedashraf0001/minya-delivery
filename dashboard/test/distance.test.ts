import { describe, expect, it } from 'vitest';
import { distanceMeters, rankCouriers, type RankableCourier } from '../src/features/couriers/distance';

const SHOP: readonly [number, number] = [31.346, 30.512];

describe('distanceMeters', () => {
  it('returns 0 for identical coordinates', () => {
    expect(distanceMeters(SHOP, SHOP)).toBe(0);
  });

  it('computes accurate metre distances around Minya al-Qamh', () => {
    // 0.001 deg latitude is ~111.1 metres
    const dLat = distanceMeters([31.346, 30.512], [31.346, 30.513]);
    expect(dLat).toBeGreaterThan(108);
    expect(dLat).toBeLessThan(114);

    // 0.001 deg longitude at 30.51 deg N is ~95.8 metres
    const dLng = distanceMeters([31.346, 30.512], [31.347, 30.512]);
    expect(dLng).toBeGreaterThan(93);
    expect(dLng).toBeLessThan(99);
  });
});

describe('rankCouriers', () => {
  it('orders eligible free couriers nearest-first, then low-float, then busy, then offline', () => {
    const couriers: RankableCourier[] = [
      { id: 'offline-near', status: 'free', online: false, position: [31.3461, 30.512], cashFloatPiastres: 50_000 },
      { id: 'busy-near', status: 'busy', online: true, position: [31.3462, 30.512], cashFloatPiastres: 50_000 },
      { id: 'low-float', status: 'free', online: true, position: [31.3463, 30.512], cashFloatPiastres: 5_000 },
      { id: 'free-far', status: 'free', online: true, position: [31.351, 30.512], cashFloatPiastres: 30_000 },
      { id: 'free-near', status: 'free', online: true, position: [31.347, 30.512], cashFloatPiastres: 20_000 },
      { id: 'free-mid', status: 'free', online: true, position: [31.3485, 30.512], cashFloatPiastres: 15_000 },
    ];

    // Order requires 120 EGP = 12_000 piastres
    const ranked = rankCouriers(couriers, SHOP, 12_000);
    expect(ranked.map((r) => r.courier.id)).toEqual([
      'free-near',
      'free-mid',
      'free-far',
      'low-float',
      'busy-near',
      'offline-near',
    ]);
    expect(ranked[0]?.eligible).toBe(true);
    expect(ranked[3]?.eligible).toBe(false);
    expect(ranked[4]?.eligible).toBe(false);
    expect(ranked[5]?.eligible).toBe(false);
  });

  it('treats free couriers without float info as eligible when no float requirement or float omitted', () => {
    const couriers: RankableCourier[] = [
      { id: 'b', status: 'free', online: true, position: [31.348, 30.512] },
      { id: 'a', status: 'free', online: true, position: [31.347, 30.512] },
    ];

    const ranked = rankCouriers(couriers, SHOP, undefined);
    expect(ranked.map((r) => r.courier.id)).toEqual(['a', 'b']);
    expect(ranked.every((r) => r.eligible)).toBe(true);
  });

  it('breaks distance ties deterministically by courier id', () => {
    const couriers: RankableCourier[] = [
      { id: 'c-zeta', status: 'free', online: true, position: [31.347, 30.512] },
      { id: 'c-alpha', status: 'free', online: true, position: [31.347, 30.512] },
    ];

    const ranked = rankCouriers(couriers, SHOP);
    expect(ranked.map((r) => r.courier.id)).toEqual(['c-alpha', 'c-zeta']);
  });
});
