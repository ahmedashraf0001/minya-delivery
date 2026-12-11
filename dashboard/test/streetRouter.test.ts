import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  createStreetRouter,
  type StreetGraphData,
} from '../src/features/map/streetRouter';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GRAPH_PATH = path.resolve(__dirname, '../../map/data/street-graph.json');

function loadRealGraph(): StreetGraphData {
  return JSON.parse(fs.readFileSync(GRAPH_PATH, 'utf8')) as StreetGraphData;
}

function haversineApproxM(a: readonly [number, number], b: readonly [number, number]): number {
  const mLat = 111_132;
  const mLon = 111_320 * Math.cos(((a[1] + b[1]) * 0.5 * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat);
}

describe('streetRouter', () => {
  it('routes known Minya al-Qamh shop-to-customer and courier-to-shop pairs along real streets', () => {
    const router = createStreetRouter(loadRealGraph());

    const shop: [number, number] = [31.3469, 30.5076];
    const customer: [number, number] = [31.3497, 30.5152];
    const courier: [number, number] = [31.3464, 30.5101];

    const orderRoute = router.route(shop, customer);
    expect(orderRoute).not.toBeNull();
    expect(orderRoute!.streetPath.length).toBeGreaterThan(5);
    const straightOrder = haversineApproxM(shop, customer);
    expect(orderRoute!.distanceM).toBeGreaterThanOrEqual(straightOrder * 0.95);
    expect(orderRoute!.distanceM).toBeLessThan(straightOrder * 3);

    const approachRoute = router.route(courier, shop);
    expect(approachRoute).not.toBeNull();
    expect(approachRoute!.streetPath.length).toBeGreaterThan(2);
    expect(approachRoute!.distanceM).toBeGreaterThan(100);
  });

  it('produces thin dotted door connectors for off-street points instead of solid lines through houses', () => {
    const graph: StreetGraphData = {
      version: 1,
      classes: ['primary', 'secondary', 'tertiary', 'residential', 'service'],
      nodes: [
        [31.345, 30.51],
        [31.347, 30.51],
      ],
      edges: [[0, 1, 192, 3, 0]],
    };
    const router = createStreetRouter(graph);
    // Doors sit ~33 m north of the street centerline
    const shopDoor: [number, number] = [31.3452, 30.5103];
    const custDoor: [number, number] = [31.3468, 30.5103];

    const route = router.route(shopDoor, custDoor);
    expect(route).not.toBeNull();
    expect(route!.startConnector).not.toBeNull();
    expect(route!.endConnector).not.toBeNull();
    expect(route!.startConnector![0]).toEqual(shopDoor);
    expect(route!.startConnector![1][1]).toBeCloseTo(30.51, 5);
    expect(route!.endConnector![0][1]).toBeCloseTo(30.51, 5);
    expect(route!.endConnector![1]).toEqual(custDoor);
    // Street path itself stays strictly on the street (lat = 30.51)
    for (const pt of route!.streetPath) {
      expect(pt[1]).toBeCloseTo(30.51, 5);
    }
  });

  it('respects one-way edges: allows forward, detours in reverse, and returns null when blocked', () => {
    const graph: StreetGraphData = {
      version: 1,
      classes: ['primary', 'secondary', 'tertiary', 'residential', 'service'],
      nodes: [
        [31.345, 30.51], // 0: west
        [31.346, 30.51], // 1: east
        [31.3455, 30.511], // 2: north detour
      ],
      edges: [
        [0, 1, 96, 2, 1], // one-way 0 -> 1
        [1, 2, 120, 3, 0], // two-way detour
        [2, 0, 120, 3, 0], // two-way detour
      ],
    };
    const router = createStreetRouter(graph);

    // Forward 0 -> 1 uses direct one-way edge (96 m)
    const fwd = router.route([31.345, 30.51], [31.346, 30.51]);
    expect(fwd).not.toBeNull();
    expect(fwd!.distanceM).toBeCloseTo(96, 0);

    // Reverse 1 -> 0 must detour via node 2 (~240 m)
    const rev = router.route([31.346, 30.51], [31.345, 30.51]);
    expect(rev).not.toBeNull();
    expect(rev!.distanceM).toBeGreaterThan(200);
    expect(rev!.streetPath.some((pt) => Math.abs(pt[1] - 30.511) < 1e-4)).toBe(true);

    // A street nobody can come back from is not joined to the town -> null (no line)
    const oneWayOnly: StreetGraphData = {
      version: 1,
      classes: ['primary', 'secondary', 'tertiary', 'residential', 'service'],
      nodes: [
        [31.345, 30.51],
        [31.346, 30.51],
      ],
      edges: [[0, 1, 96, 2, 1]],
    };
    const blockedRouter = createStreetRouter(oneWayOnly);
    expect(blockedRouter.route([31.346, 30.51], [31.345, 30.51])).toBeNull();
  });

  it('returns null (no line) for disconnected components or out-of-range coordinates', () => {
    const disconnected: StreetGraphData = {
      version: 1,
      classes: ['primary', 'secondary', 'tertiary', 'residential', 'service'],
      nodes: [
        [31.345, 30.51],
        [31.346, 30.51],
        [31.348, 30.51],
        [31.349, 30.51],
      ],
      edges: [
        [0, 1, 96, 3, 0],
        [2, 3, 96, 3, 0],
      ],
    };
    const router = createStreetRouter(disconnected);
    expect(router.route([31.345, 30.51], [31.349, 30.51])).toBeNull();

    // Far away point (Cairo) on real graph -> null
    const realRouter = createStreetRouter(loadRealGraph());
    expect(realRouter.route([31.3469, 30.5076], [31.2357, 30.0444])).toBeNull();
  });

  it('finds a trip for a courier standing on a piece of street cut off from the town', () => {
    const graph = loadRealGraph();
    const router = createStreetRouter(graph);
    const trip = router.route([31.345291, 30.515022], [31.349, 30.5142]);
    expect(trip?.distanceM).toBeGreaterThan(300);
  });

  it('finds a trip between any two junctions inside the town', () => {
    const graph = loadRealGraph();
    const router = createStreetRouter(graph);
    const inTown = graph.nodes.filter(([x, y]) => x > 31.335 && x < 31.36 && y > 30.502 && y < 30.522);
    const sample = inTown.filter((_, i) => i % Math.ceil(inTown.length / 24) === 0);
    const missing = sample.flatMap((a) => sample.filter((b) => a !== b && !router.route(a, b)).map((b) => [a, b]));
    expect(missing).toEqual([]);
  });
});
