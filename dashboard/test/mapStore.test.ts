import { describe, expect, it } from 'vitest';
import { createMapStore } from '../src/features/map/mapStore';
import type { AdminDeltaFrame, AdminSnapFrame, CourierStateTuple } from '../src/features/map/protocol';

function tuple(
  id: string,
  st: 'free' | 'busy',
  ts: number,
  latDeg: number,
  lngDeg: number,
  bearing: number,
  online: 0 | 1 = 1,
  speed = 60,
  accuracy = 8
): CourierStateTuple {
  return [id, st, ts, Math.round(latDeg * 1e6), Math.round(lngDeg * 1e6), bearing, speed, accuracy, online];
}

describe('MapStore', () => {
  it('applies snap frame, decodes 1e6 coordinates, and never moves without a new sample', () => {
    const store = createMapStore();
    const snap: AdminSnapFrame = {
      t: 'snap',
      now: 100_000,
      c: [tuple('c1', 'free', 99_000, 30.512, 31.346, 90, 1)],
    };

    store.applyFrame(snap, 1_000);

    const s0 = store.sampleAll(1_000);
    expect(s0).toHaveLength(1);
    expect(s0[0]?.id).toBe('c1');
    expect(s0[0]?.lat).toBeCloseTo(30.512, 6);
    expect(s0[0]?.lng).toBeCloseTo(31.346, 6);
    expect(s0[0]?.bearing).toBe(90);
    expect(s0[0]?.online).toBe(true);
    expect(s0[0]?.visualState).toBe('free');

    // Much later with no new sample -> stays at exact position
    const sLater = store.sampleAll(61_000);
    expect(sLater[0]?.lat).toBeCloseTo(30.512, 6);
    expect(sLater[0]?.lng).toBeCloseTo(31.346, 6);
    expect(sLater[0]?.bearing).toBe(90);
  });

  it('interpolates over the real gap between samples and stops at target', () => {
    const store = createMapStore();
    store.applyFrame(
      {
        t: 'snap',
        now: 10_000,
        c: [tuple('c1', 'free', 10_000, 30.510, 31.340, 0, 1)],
      },
      1_000
    );

    // 15 second real sample gap (free courier interval)
    const delta: AdminDeltaFrame = {
      t: 'delta',
      now: 25_000,
      c: [tuple('c1', 'free', 25_000, 30.513, 31.346, 60, 1)],
      gone: [],
    };
    store.applyFrame(delta, 16_000);

    // After 5 seconds (1/3 of 15s gap)
    const third = store.sampleAll(21_000)[0]!;
    expect(third.lat).toBeCloseTo(30.511, 6);
    expect(third.lng).toBeCloseTo(31.342, 6);
    // Faces the way it rides, whatever the phone's compass says
    expect(third.bearing).toBeCloseTo(59.9, 1);

    // After 15 seconds (100% of gap)
    const end = store.sampleAll(31_000)[0]!;
    expect(end.lat).toBeCloseTo(30.513, 6);
    expect(end.lng).toBeCloseTo(31.346, 6);
    expect(end.bearing).toBeCloseTo(59.9, 1);

    // Well after gap -> never extrapolates past target
    const after = store.sampleAll(90_000)[0]!;
    expect(after.lat).toBeCloseTo(30.513, 6);
    expect(after.lng).toBeCloseTo(31.346, 6);
  });

  it('turns by the shortest angular path across 0/360 boundary', () => {
    const store = createMapStore();
    store.applyFrame(
      {
        t: 'snap',
        now: 10_000,
        c: [
          tuple('cw', 'busy', 10_000, 30.510, 31.340, 350, 1),
          tuple('ccw', 'busy', 10_000, 30.510, 31.345, 10, 1),
        ],
      },
      1_000
    );

    store.applyFrame(
      {
        t: 'delta',
        now: 14_000,
        c: [
          tuple('cw', 'busy', 14_000, 30.511, 31.340, 10, 1),
          tuple('ccw', 'busy', 14_000, 30.511, 31.345, 350, 1),
        ],
        gone: [],
      },
      5_000
    );

    // Midpoint (2s into 4s gap): both cross 0 deg, NOT 180 deg
    const mid = store.sampleAll(7_000);
    const cw = mid.find((c) => c.id === 'cw')!;
    const ccw = mid.find((c) => c.id === 'ccw')!;
    expect(cw.bearing === 0 || Math.abs(cw.bearing - 360) < 1e-6).toBe(true);
    expect(ccw.bearing === 0 || Math.abs(ccw.bearing - 360) < 1e-6).toBe(true);
  });

  it('enforces frame ordering: drops out-of-order deltas and stale courier timestamps', () => {
    const store = createMapStore();
    store.applyFrame(
      {
        t: 'snap',
        now: 20_000,
        c: [tuple('c1', 'free', 20_000, 30.512, 31.345, 45, 1)],
      },
      1_000
    );

    // Older frame.now -> ignored completely
    store.applyFrame(
      {
        t: 'delta',
        now: 19_000,
        c: [tuple('c1', 'busy', 21_000, 30.520, 31.360, 180, 1)],
        gone: ['c1'],
      },
      2_000
    );
    const afterOldFrame = store.sampleAll(2_000);
    expect(afterOldFrame).toHaveLength(1);
    expect(afterOldFrame[0]?.lat).toBeCloseTo(30.512, 6);
    expect(afterOldFrame[0]?.status).toBe('free');

    // Newer frame.now, but stale courier ts -> courier position not reverted
    store.applyFrame(
      {
        t: 'delta',
        now: 25_000,
        c: [tuple('c1', 'free', 18_000, 30.500, 31.330, 270, 1)],
        gone: [],
      },
      3_000
    );
    const afterStaleSample = store.sampleAll(3_000);
    expect(afterStaleSample[0]?.lat).toBeCloseTo(30.512, 6);
  });

  it('removes couriers listed in gone', () => {
    const store = createMapStore();
    store.applyFrame(
      {
        t: 'snap',
        now: 10_000,
        c: [
          tuple('c1', 'free', 10_000, 30.510, 31.340, 0, 1),
          tuple('c2', 'busy', 10_000, 30.512, 31.344, 90, 1),
        ],
      },
      1_000
    );

    store.applyFrame(
      {
        t: 'delta',
        now: 12_000,
        c: [],
        gone: ['c2'],
      },
      3_000
    );

    const list = store.sampleAll(3_000);
    expect(list.map((c) => c.id)).toEqual(['c1']);
  });

  it('marks offline couriers as lost, freezes movement, and preserves lastSeenTs', () => {
    const store = createMapStore();
    store.applyFrame(
      {
        t: 'snap',
        now: 10_000,
        c: [tuple('c1', 'free', 10_000, 30.510, 31.340, 0, 1)],
      },
      1_000
    );

    // Start moving over 10s
    store.applyFrame(
      {
        t: 'delta',
        now: 20_000,
        c: [tuple('c1', 'free', 20_000, 30.520, 31.340, 0, 1)],
        gone: [],
      },
      11_000
    );

    // Halfway through (at t = 16_000, lat = 30.515), courier goes offline with same ts
    store.applyFrame(
      {
        t: 'delta',
        now: 110_000,
        c: [tuple('c1', 'free', 20_000, 30.520, 31.340, 0, 0)],
        gone: [],
      },
      16_000
    );

    const atOffline = store.sampleAll(16_000)[0]!;
    expect(atOffline.online).toBe(false);
    expect(atOffline.visualState).toBe('lost');
    expect(atOffline.lastSeenTs).toBe(20_000);

    // Must remain frozen at offline position even much later
    const muchLater = store.sampleAll(40_000)[0]!;
    expect(muchLater.lat).toBeCloseTo(atOffline.lat, 6);
    expect(muchLater.lng).toBeCloseTo(atOffline.lng, 6);
  });

  it('replaces state cleanly on restart snapshot and accepts subsequent deltas', () => {
    const store = createMapStore();
    store.applyFrame(
      {
        t: 'snap',
        now: 50_000,
        c: [
          tuple('c1', 'free', 50_000, 30.510, 31.340, 0, 1),
          tuple('c2', 'busy', 50_000, 30.512, 31.345, 90, 1),
        ],
      },
      1_000
    );

    // Start an interpolation on c1
    store.applyFrame(
      {
        t: 'delta',
        now: 55_000,
        c: [tuple('c1', 'free', 55_000, 30.520, 31.350, 90, 1)],
        gone: [],
      },
      6_000
    );

    // Hub reconnect/restart snapshot: c2 is gone, c3 is new, c1 jumps cleanly to authoritative snap
    store.applyFrame(
      {
        t: 'snap',
        now: 52_000,
        c: [
          tuple('c1', 'busy', 52_000, 30.515, 31.348, 180, 1),
          tuple('c3', 'free', 52_000, 30.508, 31.339, 270, 1),
        ],
      },
      8_000
    );

    const afterSnap = store.sampleAll(8_000);
    expect(afterSnap.map((c) => c.id).sort()).toEqual(['c1', 'c3']);
    const c1 = afterSnap.find((c) => c.id === 'c1')!;
    expect(c1.lat).toBeCloseTo(30.515, 6);
    expect(c1.visualState).toBe('busy');

    // Delta with now=54_000 (> restarted snap's 52_000) must be accepted
    store.applyFrame(
      {
        t: 'delta',
        now: 54_000,
        c: [tuple('c3', 'free', 54_000, 30.509, 31.339, 0, 1)],
        gone: [],
      },
      10_000
    );
    const c3After = store.sampleAll(12_000).find((c) => c.id === 'c3')!;
    expect(c3After.lat).toBeCloseTo(30.509, 6);
  });

  it('removes courier listed in both gone and c per REALTIME_PROTOCOL gone removal meaning', () => {
    const store = createMapStore();
    store.applyFrame(
      {
        t: 'snap',
        now: 10_000,
        c: [
          tuple('c1', 'free', 10_000, 30.510, 31.340, 0, 1),
          tuple('c2', 'free', 10_000, 30.512, 31.344, 90, 1),
        ],
      },
      1_000
    );

    store.applyFrame(
      {
        t: 'delta',
        now: 20_000,
        c: [tuple('c1', 'free', 12_000, 30.515, 31.345, 45, 0)],
        gone: ['c1'],
      },
      2_000
    );

    expect(store.sampleAll(2_000).find((c) => c.id === 'c1')).toBeUndefined();
    expect(store.sampleAll(2_000).map((c) => c.id)).toEqual(['c2']);
  });

  it('keeps pose completely frozen offline across subsequent offline frames and ticks', () => {
    const store = createMapStore();
    store.applyFrame(
      {
        t: 'snap',
        now: 10_000,
        c: [tuple('c1', 'free', 10_000, 30.510, 31.340, 40, 1)],
      },
      1_000
    );
    store.applyFrame(
      {
        t: 'delta',
        now: 20_000,
        c: [tuple('c1', 'free', 20_000, 30.520, 31.350, 120, 1)],
        gone: [],
      },
      11_000
    );

    // Go offline halfway through interpolation at renderNow=16_000
    store.applyFrame(
      {
        t: 'delta',
        now: 110_000,
        c: [tuple('c1', 'free', 20_000, 30.520, 31.350, 120, 0)],
        gone: [],
      },
      16_000
    );
    const frozen = store.sampleAll(16_000).find((c) => c.id === 'c1')!;
    expect(frozen.online).toBe(false);
    expect(store.hasActiveMotion(16_000)).toBe(false);

    // Another offline frame arrives with shifted coordinates/bearing -> pose must stay frozen
    store.applyFrame(
      {
        t: 'delta',
        now: 120_000,
        c: [tuple('c1', 'busy', 25_000, 30.599, 31.399, 270, 0)],
        gone: [],
      },
      26_000
    );
    const later = store.sampleAll(60_000).find((c) => c.id === 'c1')!;
    expect(later.lat).toBeCloseTo(frozen.lat, 6);
    expect(later.lng).toBeCloseTo(frozen.lng, 6);
    expect(later.bearing).toBeCloseTo(frozen.bearing, 4);
    expect(later.online).toBe(false);
  });

  it('keeps pose frozen after a repeated timestamp', () => {
    const store = createMapStore();
    store.applyFrame(
      {
        t: 'snap',
        now: 10_000,
        c: [tuple('c1', 'free', 10_000, 30.510, 31.340, 30, 1)],
      },
      1_000
    );
    store.applyFrame(
      {
        t: 'delta',
        now: 20_000,
        c: [tuple('c1', 'free', 20_000, 30.514, 31.344, 90, 1)],
        gone: [],
      },
      11_000
    );

    // Arrive mid-interpolation at renderNow=16_000 with the SAME timestamp (ts=20_000)
    store.applyFrame(
      {
        t: 'delta',
        now: 22_000,
        c: [tuple('c1', 'busy', 20_000, 30.599, 31.399, 250, 1)],
        gone: [],
      },
      16_000
    );
    const atRepeat = store.sampleAll(16_000).find((c) => c.id === 'c1')!;
    expect(atRepeat.status).toBe('busy');
    expect(store.hasActiveMotion(16_000)).toBe(false);

    // Much later, pose remains frozen at the exact pose when the repeated timestamp arrived
    const later = store.sampleAll(40_000).find((c) => c.id === 'c1')!;
    expect(later.lat).toBeCloseTo(atRepeat.lat, 6);
    expect(later.lng).toBeCloseTo(atRepeat.lng, 6);
    expect(later.bearing).toBeCloseTo(atRepeat.bearing, 4);
  });

  it('builds a fading trail up to 300 m strictly from stored positions', () => {
    const store = createMapStore();
    // Move north in 60 m steps (0.00054 deg lat ~= 60 m) for 7 steps (420 m total)
    store.applyFrame(
      { t: 'snap', now: 0, c: [tuple('c1', 'busy', 0, 30.510, 31.346, 0, 1)] },
      0
    );
    for (let step = 1; step <= 7; step++) {
      const ts = step * 4_000;
      const lat = 30.510 + step * 0.00054;
      store.applyFrame(
        { t: 'delta', now: ts, c: [tuple('c1', 'busy', ts, lat, 31.346, 0, 1)], gone: [] },
        ts
      );
    }

    const trail = store.getTrail('c1', 32_000);
    expect(trail.length).toBeGreaterThanOrEqual(2);
    // Measure total trail length in metres: capped at ~300 m
    let lenM = 0;
    for (let i = 1; i < trail.length; i++) {
      const a = trail[i - 1]!;
      const b = trail[i]!;
      lenM += Math.hypot((b[0] - a[0]) * 95_900, (b[1] - a[1]) * 111_200);
    }
    expect(lenM).toBeGreaterThan(285);
    expect(lenM).toBeLessThanOrEqual(305);
    // Last point matches current interpolated position
    const last = trail[trail.length - 1]!;
    expect(last[1]).toBeCloseTo(30.510 + 7 * 0.00054, 5);
  });

  it('leans smoothly into bends up to 16 deg and relaxes to 0 on straightaways', () => {
    const store = createMapStore();
    store.applyFrame(
      { t: 'snap', now: 0, c: [tuple('c1', 'busy', 0, 30.510, 31.346, 0, 1)] },
      0
    );
    // Sharp right turn (0 -> 45 deg over 1.5 s => +30 deg/s => lean right up to +16)
    store.applyFrame(
      { t: 'delta', now: 1_500, c: [tuple('c1', 'busy', 1_500, 30.5102, 31.3462, 45, 1)], gone: [] },
      1_500
    );
    const midTurn = store.sampleAll(2_250)[0]!;
    expect(midTurn.leanDeg).toBeGreaterThan(6);
    expect(midTurn.leanDeg).toBeLessThanOrEqual(16);

    // Sharp left turn (45 -> 350 deg = -55 deg over 1.5 s => lean left down to -16)
    store.applyFrame(
      { t: 'delta', now: 3_000, c: [tuple('c1', 'busy', 3_000, 30.5104, 31.3461, 350, 1)], gone: [] },
      3_000
    );
    const midLeft = store.sampleAll(3_750)[0]!;
    expect(midLeft.leanDeg).toBeLessThan(-6);
    expect(midLeft.leanDeg).toBeGreaterThanOrEqual(-16);

    // Continue straight (350 -> 350 deg) -> lean relaxes back to 0
    store.applyFrame(
      { t: 'delta', now: 5_000, c: [tuple('c1', 'busy', 5_000, 30.5108, 31.3460, 350, 1)], gone: [] },
      5_000
    );
    const straight = store.sampleAll(7_000)[0]!;
    expect(Math.abs(straight.leanDeg)).toBeLessThan(0.5);
  });

  it('freezes position, bearing, lean, and trail completely when signal is lost', () => {
    const store = createMapStore();
    store.applyFrame(
      { t: 'snap', now: 0, c: [tuple('c1', 'busy', 0, 30.510, 31.346, 0, 1)] },
      0
    );
    store.applyFrame(
      { t: 'delta', now: 2_000, c: [tuple('c1', 'busy', 2_000, 30.5105, 31.3463, 40, 1)], gone: [] },
      2_000
    );
    // Mid-turn signal loss at renderNow=3_000
    store.applyFrame(
      { t: 'delta', now: 92_000, c: [tuple('c1', 'busy', 2_000, 30.5105, 31.3463, 40, 0)], gone: [] },
      3_000
    );
    const atLoss = store.sampleAll(3_000)[0]!;
    const trailAtLoss = store.getTrail('c1', 3_000);
    expect(atLoss.visualState).toBe('lost');
    expect(store.hasActiveMotion(3_000)).toBe(false);

    // Much later: nothing changed (position, bearing, lean, trail all frozen)
    const later = store.sampleAll(30_000)[0]!;
    const trailLater = store.getTrail('c1', 30_000);
    expect(later.lat).toBeCloseTo(atLoss.lat, 6);
    expect(later.lng).toBeCloseTo(atLoss.lng, 6);
    expect(later.bearing).toBeCloseTo(atLoss.bearing, 5);
    expect(later.leanDeg).toBeCloseTo(atLoss.leanDeg, 5);
    expect(trailLater).toEqual(trailAtLoss);
  });
});
