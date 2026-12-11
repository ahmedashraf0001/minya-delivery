// Builds deterministic compact street graph (map/data/street-graph.json) from map/data/town.geojson.
// Readable by both the web dashboard (TypeScript) and Android apps (Kotlin).
// Format:
//   {
//     "version": 1,
//     "classes": ["primary", "secondary", "tertiary", "residential", "service"],
//     "nodes": [[lng, lat], ...],
//     "edges": [[fromIdx, toIdx, lengthM, classIdx, oneway], ...]
//   }
// where oneway is 0 (two-way) or 1 (directed fromIdx -> toIdx only).
//
// The source streets were simplified, which removed many shared junction points: a side street ends
// a little before the street it joins, or two streets cross without a common point. joinStreets()
// puts those junctions back, otherwise a fifth of the town could not be reached.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAP_DIR = path.resolve(__dirname, '..');
const IN_TOWN = path.join(MAP_DIR, 'data/town.geojson');
const OUT_GRAPH = path.join(MAP_DIR, 'data/street-graph.json');

const CLASSES = ['primary', 'secondary', 'tertiary', 'residential', 'service'];
const CLASS_INDEX = new Map(CLASSES.map((c, i) => [c, i]));
const DEG2RAD = Math.PI / 180;

function geoDistM(a, b) {
  const mLat = 111132;
  const mLon = 111320 * Math.cos(((a[1] + b[1]) * 0.5) * DEG2RAD);
  return Math.hypot((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat);
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/** Simplification moved points by up to 0.00008 degrees, about 9 m. */
const JOIN_MAX_M = 9;
const CELL_DEG = 0.0005;

function cellsOf(a, b, padDeg = 0) {
  const out = [];
  const x1 = Math.floor((Math.max(a[0], b[0]) + padDeg) / CELL_DEG);
  const y1 = Math.floor((Math.max(a[1], b[1]) + padDeg) / CELL_DEG);
  for (let x = Math.floor((Math.min(a[0], b[0]) - padDeg) / CELL_DEG); x <= x1; x++) {
    for (let y = Math.floor((Math.min(a[1], b[1]) - padDeg) / CELL_DEG); y <= y1; y++) out.push(`${x},${y}`);
  }
  return out;
}

/** Share of segment a-b at which it crosses c-d, or null. */
function crossingAt(a, b, c, d) {
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  const sx = d[0] - c[0];
  const sy = d[1] - c[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-18) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den;
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

function closestOn(p, a, b) {
  const kx = 111320 * Math.cos(p[1] * DEG2RAD);
  const ky = 111132;
  const dx = (b[0] - a[0]) * kx;
  const dy = (b[1] - a[1]) * ky;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * kx * dx + (p[1] - a[1]) * ky * dy) / l2)) : 0;
  const point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return { t, point, distM: geoDistM(p, point) };
}

/** Puts back lost junctions: { a, b, cls, oneway, bridge } in, the same streets cut at them out. */
function joinStreets(segments, nodes, getOrCreateNode) {
  const grid = new Map();
  segments.forEach((s, i) => {
    for (const k of cellsOf(nodes[s.a], nodes[s.b])) grid.set(k, [...(grid.get(k) ?? []), i]);
  });
  const near = (a, b, padDeg) =>
    [...new Set(cellsOf(a, b, padDeg).flatMap((k) => grid.get(k) ?? []))].sort((x, y) => x - y);
  const cuts = segments.map(() => []);
  const links = [];

  // Streets that cross. A bridge passes over what is under it.
  segments.forEach((s, i) => {
    if (s.bridge) return;
    for (const j of near(nodes[s.a], nodes[s.b], 0)) {
      const o = segments[j];
      if (j <= i || o.bridge || [o.a, o.b].some((n) => n === s.a || n === s.b)) continue;
      const t = crossingAt(nodes[s.a], nodes[s.b], nodes[o.a], nodes[o.b]);
      if (t === null) continue;
      const A = nodes[s.a];
      const B = nodes[s.b];
      const id = getOrCreateNode(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t);
      cuts[i].push({ t, id });
      cuts[j].push({ t: closestOn(nodes[id], nodes[o.a], nodes[o.b]).t, id });
    }
  });

  // Streets that end just before another one.
  const degree = new Map();
  for (const s of segments) for (const n of [s.a, s.b]) degree.set(n, (degree.get(n) ?? 0) + 1);
  segments.forEach((s, i) => {
    for (const end of [s.a, s.b]) {
      if (degree.get(end) !== 1 || cuts[i].some((c) => c.id === end)) continue;
      let best = null;
      for (const j of near(nodes[end], nodes[end], 0.0001)) {
        const o = segments[j];
        if (j === i || [o.a, o.b].some((n) => n === s.a || n === s.b)) continue;
        const hit = closestOn(nodes[end], nodes[o.a], nodes[o.b]);
        if (hit.distM <= JOIN_MAX_M && (!best || hit.distM < best.distM)) best = { ...hit, j };
      }
      if (!best) continue;
      const id = getOrCreateNode(best.point[0], best.point[1]);
      cuts[best.j].push({ t: best.t, id });
      if (id !== end) links.push({ a: end, b: id, cls: s.cls, oneway: 0 });
    }
  });

  const out = [];
  segments.forEach((s, i) => {
    const stops = [s.a, ...cuts[i].sort((x, y) => x.t - y.t || x.id - y.id).map((c) => c.id), s.b];
    for (let k = 1; k < stops.length; k++) {
      if (stops[k] !== stops[k - 1]) out.push({ ...s, a: stops[k - 1], b: stops[k] });
    }
  });
  return [...out, ...links];
}

function nodeKey(lng, lat) {
  return `${Math.round(lng * 1e5)},${Math.round(lat * 1e5)}`;
}

function main() {
  const town = JSON.parse(fs.readFileSync(IN_TOWN, 'utf8'));
  const nodes = [];
  const keyToId = new Map();
  const edgeMap = new Map();

  function getOrCreateNode(lng, lat) {
    const k = nodeKey(lng, lat);
    const existing = keyToId.get(k);
    if (existing !== undefined) return existing;
    const id = nodes.length;
    keyToId.set(k, id);
    nodes.push([round6(lng), round6(lat)]);
    return id;
  }

  const segments = [];
  for (const f of town.features || []) {
    const layer = f.properties?.layer;
    if ((layer !== 'road' && layer !== 'bridge') || f.geometry?.type !== 'LineString') continue;
    const coords = f.geometry.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;

    const cls = CLASS_INDEX.get(f.properties?.cls) ?? CLASS_INDEX.get('residential');
    const rawOneway = Number(f.properties?.oneway || 0);

    for (let i = 0; i < coords.length - 1; i++) {
      const p0 = coords[i];
      const p1 = coords[i + 1];
      let a = getOrCreateNode(p0[0], p0[1]);
      let b = getOrCreateNode(p1[0], p1[1]);
      if (a === b) continue;
      if (rawOneway === -1) [a, b] = [b, a];
      segments.push({ a, b, cls, oneway: rawOneway === 0 ? 0 : 1, bridge: layer === 'bridge' });
    }
  }

  for (const { a, b, cls, oneway } of joinStreets(segments, nodes, getOrCreateNode)) {
    const d = round1(geoDistM(nodes[a], nodes[b]));
    const ek = oneway === 1 ? `${a}>${b}` : a < b ? `${a}-${b}` : `${b}-${a}`;
    const prev = edgeMap.get(ek);
    // Prefer lower classIdx (higher road hierarchy) and shorter length on duplicate segments
    if (!prev || cls < prev[3] || (cls === prev[3] && d < prev[2])) edgeMap.set(ek, [a, b, d, cls, oneway]);
  }

  // Deterministic edge ordering
  const edges = Array.from(edgeMap.values()).sort(
    (x, y) => x[0] - y[0] || x[1] - y[1] || x[3] - y[3] || x[4] - y[4]
  );

  // Measure connected component stats (undirected) for diagnostics
  const adj = Array.from({ length: nodes.length }, () => []);
  for (const [u, v] of edges) {
    adj[u].push(v);
    adj[v].push(u);
  }
  const seen = new Uint8Array(nodes.length);
  let largestComp = 0;
  let compCount = 0;
  for (let i = 0; i < nodes.length; i++) {
    if (seen[i] || adj[i].length === 0) continue;
    compCount++;
    let sz = 0;
    const stack = [i];
    seen[i] = 1;
    while (stack.length > 0) {
      const u = stack.pop();
      sz++;
      for (const v of adj[u]) {
        if (!seen[v]) {
          seen[v] = 1;
          stack.push(v);
        }
      }
    }
    if (sz > largestComp) largestComp = sz;
  }

  const out = {
    version: 1,
    classes: CLASSES,
    nodes,
    edges,
  };

  fs.mkdirSync(path.dirname(OUT_GRAPH), { recursive: true });
  fs.writeFileSync(OUT_GRAPH, JSON.stringify(out) + '\n', 'utf8');
  const sizeKb = (fs.statSync(OUT_GRAPH).size / 1024).toFixed(1);
  const onewayCount = edges.filter((e) => e[4] === 1).length;
  console.log(
    `Built ${OUT_GRAPH}: ${nodes.length} nodes, ${edges.length} edges (${onewayCount} one-way), largest component ${largestComp} across ${compCount} components (${sizeKb} KB)`
  );
}

main();
