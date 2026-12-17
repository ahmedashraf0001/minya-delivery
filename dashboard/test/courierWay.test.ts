import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { distM, directionDeg, facingOnWay, placeOnWay, turnDeg, wayBetween } from '../src/features/map/courierWay';
import { createMapStore } from '../src/features/map/mapStore';
import type { CourierStateTuple } from '../src/features/map/protocol';
import { poseForMapHeading } from '../src/features/map/riderSprites';
import { createStreetRouter, type StreetGraphData } from '../src/features/map/streetRouter';
import type { LngLat } from '../src/features/map/tripGeometry';

const graph = JSON.parse(
  readFileSync(new URL('../../map/data/street-graph.json', import.meta.url), 'utf8')
) as StreetGraphData;
const router = createStreetRouter(graph);

/** Pairs of junctions 60 to 250 m apart, spread over the town. */
function rides(): [LngLat, LngLat][] {
  const out: [LngLat, LngLat][] = [];
  for (let i = 0; i < graph.nodes.length && out.length < 60; i += 97) {
    const from = graph.nodes[i]!;
    const to = graph.nodes.find((n, j) => j > i && distM(from, n) > 60 && distM(from, n) < 250);
    if (to && wayBetween(router, from, 0, to).line.points.length > 2) out.push([from, to]);
  }
  return out;
}

function sample(ts: number, at: LngLat, bearing = 0, speed = 60): CourierStateTuple {
  return ['c1', 'busy', ts, Math.round(at[1] * 1e6), Math.round(at[0] * 1e6), bearing, speed, 8, 1];
}

describe('a courier on the streets of the town', () => {
  it('stays on the street between two positions and faces the way it moves', () => {
    const pairs = rides();
    expect(pairs.length).toBeGreaterThan(20);
    for (const [from, to] of pairs) {
      const way = wayBetween(router, from, 0, to);
      for (let d = 15; d < way.line.lengthM - 5; d += 5) {
        const here = placeOnWay(way, d);
        expect(router.nearest(here)!.offM).toBeLessThan(8);
        const moving = directionDeg(placeOnWay(way, d - 1), placeOnWay(way, d + 1));
        expect(Math.abs(turnDeg(moving, facingOnWay(way, d)))).toBeLessThan(50);
      }
    }
  });

  it('never rides sideways in the store, even when the phone reports north all the time', () => {
    for (const [from, to] of rides().slice(0, 20)) {
      const store = createMapStore();
      store.setStreets(router);
      store.applyFrame({ t: 'snap', now: 0, c: [sample(1, from)] }, 0);
      store.applyFrame({ t: 'delta', now: 20_000, c: [sample(20_001, to)], gone: [] }, 0);
      let sideways = 0;
      let seen = 0;
      for (let ms = 3_000; ms < 19_000; ms += 250) {
        const a = store.sampleAll(ms)[0]!;
        const b = store.sampleAll(ms + 50)[0]!;
        seen++;
        if (Math.abs(turnDeg(directionDeg([a.lng, a.lat], [b.lng, b.lat]), a.bearing)) > 45) sideways++;
      }
      expect(sideways / seen).toBeLessThan(0.05);
    }
  });

  it('stands along the street and does not shake with small GPS errors', () => {
    const [from, to] = rides()[0]!;
    const store = createMapStore();
    store.setStreets(router);
    store.applyFrame({ t: 'snap', now: 0, c: [sample(1, from)] }, 0);
    store.applyFrame({ t: 'delta', now: 5_000, c: [sample(5_001, to)], gone: [] }, 0);
    const parked = store.sampleAll(6_000)[0]!;
    const near: LngLat = [to[0] + 0.00008, to[1] - 0.00005];
    store.applyFrame({ t: 'delta', now: 11_000, c: [sample(11_001, near, 200, 0)], gone: [] }, 6_000);
    const later = store.sampleAll(9_000)[0]!;
    expect([later.lng, later.lat, later.bearing]).toEqual([parked.lng, parked.lat, parked.bearing]);
  });

  it('draws the real position when no street is near', () => {
    const from: LngLat = [31.2, 30.4];
    const to: LngLat = [31.201, 30.4];
    const way = wayBetween(router, from, 0, to);
    expect(way.line.points).toEqual([from, to]);
    expect(facingOnWay(way, 50)).toBeCloseTo(90, 3);
  });
});

describe('poseForMapHeading', () => {
  it('makes the picture point along the street on the flat map', () => {
    for (let street = 0; street < 360; street += 15) {
      const pose = (poseForMapHeading(street, 50) * Math.PI) / 180;
      const squeeze = Math.sin((50 * Math.PI) / 180);
      const seen = (Math.atan2(Math.sin(pose), Math.cos(pose) * squeeze) * 180) / Math.PI;
      expect(Math.abs(turnDeg(seen, street))).toBeLessThan(1e-6);
    }
  });
});
