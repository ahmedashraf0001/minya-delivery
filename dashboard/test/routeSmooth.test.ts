import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { smoothRouteCorners } from '../src/features/map/routeSmooth';
import { createStreetRouter, type StreetGraphData } from '../src/features/map/streetRouter';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEG2RAD = Math.PI / 180;

function pointToSegDistM(
  p: readonly [number, number],
  a: readonly [number, number],
  b: readonly [number, number]
): number {
  const mLat = 111_132;
  const mLon = 111_320 * Math.cos(p[1] * DEG2RAD);
  const ax = (a[0] - p[0]) * mLon;
  const ay = (a[1] - p[1]) * mLat;
  const bx = (b[0] - p[0]) * mLon;
  const by = (b[1] - p[1]) * mLat;
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

function maxDeviationFromPolylineM(
  smoothed: readonly (readonly [number, number])[],
  original: readonly (readonly [number, number])[]
): number {
  let worst = 0;
  for (const pt of smoothed) {
    let best = Infinity;
    for (let i = 1; i < original.length; i++) {
      const d = pointToSegDistM(pt, original[i - 1]!, original[i]!);
      if (d < best) best = d;
    }
    if (best > worst) worst = best;
  }
  return worst;
}

describe('smoothRouteCorners', () => {
  it('keeps endpoints identical and leaves straight segments untouched', () => {
    const straight: [number, number][] = [
      [31.344, 30.51],
      [31.346, 30.51],
      [31.348, 30.51],
    ];
    const out = smoothRouteCorners(straight);
    expect(out[0]).toEqual(straight[0]);
    expect(out[out.length - 1]).toEqual(straight[straight.length - 1]);
    expect(out).toHaveLength(straight.length);
    expect(maxDeviationFromPolylineM(out, straight)).toBeLessThan(1e-6);
  });

  it('rounds a 90-degree street corner without leaving the street by more than 8 m', () => {
    const corner: [number, number][] = [
      [31.346, 30.51],
      [31.346, 30.511],
      [31.347, 30.511],
    ];
    const out = smoothRouteCorners(corner);
    expect(out[0]).toEqual(corner[0]);
    expect(out[out.length - 1]).toEqual(corner[2]);
    // Corner was rounded into multiple smooth vertices
    expect(out.length).toBeGreaterThan(corner.length);
    const maxDev = maxDeviationFromPolylineM(out, corner);
    expect(maxDev).toBeGreaterThan(0.5);
    expect(maxDev).toBeLessThanOrEqual(8);
  });

  it('bounds deviation strictly under 8 m even on an acute hairpin turn', () => {
    const hairpin: [number, number][] = [
      [31.346, 30.51],
      [31.346, 30.511],
      [31.34605, 30.51],
    ];
    const out = smoothRouteCorners(hairpin);
    expect(maxDeviationFromPolylineM(out, hairpin)).toBeLessThanOrEqual(8);
  });

  it('keeps real Minya al-Qamh street trips within 8 m of the road centerline', () => {
    const graphPath = path.resolve(__dirname, '../../map/data/street-graph.json');
    const graph = JSON.parse(fs.readFileSync(graphPath, 'utf8')) as StreetGraphData;
    const trip = createStreetRouter(graph).route([31.3469, 30.5076], [31.3497, 30.5152])!.streetPath;
    expect(trip.length).toBeGreaterThan(5);

    const out = smoothRouteCorners(trip);
    expect(out[0]).toEqual(trip[0]);
    expect(out[out.length - 1]).toEqual(trip[trip.length - 1]);
    expect(maxDeviationFromPolylineM(out, trip)).toBeLessThanOrEqual(8);
  });
});
