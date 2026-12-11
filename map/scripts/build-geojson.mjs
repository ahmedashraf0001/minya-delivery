// Builds plain map/data/town.geojson from map/data/osm-raw.json.
// Pre-processes bounded road/bridge smoothing (<= 1.35 m deviation), collapses parallel railway tracks
// into ONE single thin corridor centerline, and normalizes Arabic place/station labels.
// Output is a single standard GeoJSON FeatureCollection requiring zero runtime JS in web or Android.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAP_DIR = path.resolve(__dirname, '..');
const IN_RAW = path.join(MAP_DIR, 'data/osm-raw.json');
const OUT_GEOJSON = path.join(MAP_DIR, 'data/town.geojson');

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function metersPerDeg(lat) {
  return {
    mLat: 111132,
    mLon: 111320 * Math.cos(lat * DEG2RAD),
  };
}

function geoDistM(a, b) {
  const { mLat, mLon } = metersPerDeg((a[1] + b[1]) * 0.5);
  return Math.hypot((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat);
}

function geoBearingDeg(a, b) {
  const { mLat, mLon } = metersPerDeg((a[1] + b[1]) * 0.5);
  return ((Math.atan2((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat) * RAD2DEG) % 360 + 360) % 360;
}

function shortestDiffDeg(a, b) {
  return ((b - a + 540) % 360) - 180;
}

function pointToSegDistM(p, a, b) {
  const { mLat, mLon } = metersPerDeg(p[1]);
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

function roundCoord(c) {
  return [Math.round(c[0] * 1e6) / 1e6, Math.round(c[1] * 1e6) / 1e6];
}

function nodeKey(pt) {
  return `${Math.round(pt[0] * 1e5)},${Math.round(pt[1] * 1e5)}`;
}

// Smooths polyline vertices with bounded quadratic Bezier fillets (max deviation <= maxDevM).
function smoothPolylineBounded(rawCoords, maxDevM = 1.35, samples = 5, nodeSnapMap = null) {
  if (!rawCoords || rawCoords.length < 3) {
    return rawCoords ? rawCoords.map(roundCoord) : [];
  }

  const pts = [[rawCoords[0][0], rawCoords[0][1]]];
  for (let i = 1; i < rawCoords.length - 1; i++) {
    const prev = pts[pts.length - 1];
    const cur = rawCoords[i];
    const next = rawCoords[i + 1];
    const dPrev = geoDistM(prev, cur);
    const dNext = geoDistM(cur, next);
    if (dPrev < 0.25) continue;
    if ((dPrev < 4.5 || dNext < 4.5) && pointToSegDistM(cur, prev, next) <= 0.9) {
      if (nodeSnapMap) {
        const k = nodeKey(cur);
        const f = dPrev / Math.max(0.01, dPrev + dNext);
        if (!nodeSnapMap.has(k)) {
          nodeSnapMap.set(k, [prev[0] + (next[0] - prev[0]) * f, prev[1] + (next[1] - prev[1]) * f]);
        }
      }
      continue;
    }
    pts.push([cur[0], cur[1]]);
  }
  const lastRaw = rawCoords[rawCoords.length - 1];
  if (geoDistM(pts[pts.length - 1], lastRaw) > 0.1) pts.push([lastRaw[0], lastRaw[1]]);
  if (pts.length < 3) return pts.map(roundCoord);

  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const pPrev = pts[i - 1];
    const pCur = pts[i];
    const pNext = pts[i + 1];
    const l0 = geoDistM(pPrev, pCur);
    const l1 = geoDistM(pCur, pNext);
    const b0 = geoBearingDeg(pPrev, pCur);
    const b1 = geoBearingDeg(pCur, pNext);
    const turnDeg = Math.abs(shortestDiffDeg(b0, b1));

    if (turnDeg < 1.5 || l0 < 1.5 || l1 < 1.5) {
      out.push(pCur);
      continue;
    }

    const halfRad = turnDeg * 0.5 * DEG2RAD;
    const sinHalf = Math.max(0.015, Math.sin(halfRad));
    const d = Math.min(0.42 * l0, 0.42 * l1, (2 * maxDevM) / sinHalf, 22);
    if (d < 0.8) {
      out.push(pCur);
      continue;
    }

    const f0 = d / l0;
    const f1 = d / l1;
    const q0 = [pCur[0] + (pPrev[0] - pCur[0]) * f0, pCur[1] + (pPrev[1] - pCur[1]) * f0];
    const q1 = [pCur[0] + (pNext[0] - pCur[0]) * f1, pCur[1] + (pNext[1] - pCur[1]) * f1];

    if (nodeSnapMap) {
      const k = nodeKey(pCur);
      if (!nodeSnapMap.has(k)) {
        nodeSnapMap.set(k, [
          0.25 * q0[0] + 0.5 * pCur[0] + 0.25 * q1[0],
          0.25 * q0[1] + 0.5 * pCur[1] + 0.25 * q1[1],
        ]);
      }
    }

    for (let s = 0; s < samples; s++) {
      const t = s / (samples - 1);
      const u = 1 - t;
      const lon = u * u * q0[0] + 2 * u * t * pCur[0] + t * t * q1[0];
      const lat = u * u * q0[1] + 2 * u * t * pCur[1] + t * t * q1[1];
      const prevOut = out[out.length - 1];
      if (geoDistM(prevOut, [lon, lat]) > 0.35) {
        out.push([lon, lat]);
      }
    }
  }
  out.push(pts[pts.length - 1]);
  return out.map(roundCoord);
}

// Collapses parallel double-track mainline rails & hides yard/siding scribbles into ONE clean corridor centerline.
function buildSingleRailwayCorridor(railwaysFc) {
  const feats = railwaysFc?.features || [];
  const lineLen = (coords) => {
    let s = 0;
    for (let i = 1; i < coords.length; i++) s += geoDistM(coords[i - 1], coords[i]);
    return s;
  };

  const mainlines = feats
    .map((f) => ({ f, coords: f.geometry.coordinates, len: lineLen(f.geometry.coordinates) }))
    .filter((x) => x.len > 2000 && x.coords.length >= 2);

  if (mainlines.length === 0) return [];

  for (const m of mainlines) {
    const first = m.coords[0];
    const last = m.coords[m.coords.length - 1];
    if (first[0] > last[0]) m.coords = [...m.coords].reverse();
  }

  const swTracks = mainlines.filter((m) => m.coords[m.coords.length - 1][0] < 31.335);
  const neTracks = mainlines.filter((m) => m.coords[0][0] >= 31.32 && m.coords[m.coords.length - 1][0] > 31.35);

  const avgTwoParallel = (primary, secondary) => {
    if (!secondary) return primary;
    return primary.map((p) => {
      let bestPt = p;
      let bestD = Infinity;
      const { mLat, mLon } = metersPerDeg(p[1]);
      for (let i = 0; i < secondary.length - 1; i++) {
        const a = secondary[i];
        const b = secondary[i + 1];
        const ax = (a[0] - p[0]) * mLon;
        const ay = (a[1] - p[1]) * mLat;
        const bx = (b[0] - p[0]) * mLon;
        const by = (b[1] - p[1]) * mLat;
        const dx = bx - ax;
        const dy = by - ay;
        const l2 = dx * dx + dy * dy;
        const t = l2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
        const d = Math.hypot(ax + t * dx, ay + t * dy);
        if (d < bestD) {
          bestD = d;
          bestPt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        }
      }
      return bestD < 25 ? [(p[0] + bestPt[0]) * 0.5, (p[1] + bestPt[1]) * 0.5] : p;
    });
  };

  swTracks.sort((a, b) => b.coords.length - a.coords.length);
  neTracks.sort((a, b) => b.len - a.len);

  const swCenter = swTracks.length ? avgTwoParallel(swTracks[0].coords, swTracks[1]?.coords) : [];
  const neCenter = neTracks.length ? avgTwoParallel(neTracks[0].coords, neTracks[1]?.coords) : [];

  const merged = [...swCenter, ...neCenter];
  const smoothed = smoothPolylineBounded(merged, 1.2, 5);
  if (smoothed.length < 2) return [];
  return [
    {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: smoothed },
      properties: { layer: 'rail' },
    },
  ];
}

function cleanArabicRoadName(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (!/[\u0600-\u06FF]/.test(s)) return '';
  return s.split(',')[0].trim();
}

function main() {
  const raw = JSON.parse(fs.readFileSync(IN_RAW, 'utf8'));
  const layers = raw.layers || {};
  const features = [];

  for (const f of layers.townFootprint?.features || []) {
    features.push({
      type: 'Feature',
      geometry: f.geometry,
      properties: { layer: 'town_footprint' },
    });
  }

  for (const f of layers.farmland?.features || []) {
    features.push({
      type: 'Feature',
      geometry: f.geometry,
      properties: { layer: 'farmland', kind: f.properties?.kind || 'farmland' },
    });
  }

  for (const f of layers.parks?.features || []) {
    features.push({
      type: 'Feature',
      geometry: f.geometry,
      properties: { layer: 'park', kind: f.properties?.kind || 'park' },
    });
  }

  for (const f of layers.buildings?.features || []) {
    features.push({
      type: 'Feature',
      geometry: f.geometry,
      properties: { layer: 'building' },
    });
  }

  for (const f of layers.waterwayAreas?.features || []) {
    features.push({
      type: 'Feature',
      geometry: f.geometry,
      properties: { layer: 'waterway_area' },
    });
  }

  for (const f of layers.waterwayLines?.features || []) {
    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: smoothPolylineBounded(f.geometry.coordinates, 1.3, 4),
      },
      properties: {
        layer: 'waterway_line',
        kind: f.properties?.kind || 'canal',
        name: cleanArabicRoadName(f.properties?.name),
      },
    });
  }

  features.push(...buildSingleRailwayCorridor(layers.railways));

  // Smooth major roads first so side-street endpoints stay attached to curved anchors.
  const nodeSnapMap = new Map();
  const majorSet = new Set(['primary', 'secondary', 'tertiary']);

  const rawRoads = layers.roads?.features || [];
  const smoothedRoads = rawRoads.map((f) => {
    const cls = f.properties?.cls || 'residential';
    if (!majorSet.has(cls)) return f;
    return {
      ...f,
      geometry: {
        type: 'LineString',
        coordinates: smoothPolylineBounded(f.geometry.coordinates, 1.35, 5, nodeSnapMap),
      },
    };
  });

  for (const f of smoothedRoads) {
    const cls = f.properties?.cls || 'residential';
    const coords = majorSet.has(cls)
      ? f.geometry.coordinates
      : smoothPolylineBounded(
          f.geometry.coordinates.map((pt) => {
            const snapped = nodeSnapMap.get(nodeKey(pt));
            return snapped ? [snapped[0], snapped[1]] : [pt[0], pt[1]];
          }),
          1.15,
          4
        );
    features.push({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: coords },
      properties: {
        layer: 'road',
        cls,
        name: cleanArabicRoadName(f.properties?.name),
        oneway: Number(f.properties?.oneway || 0),
      },
    });
  }

  for (const f of layers.bridges?.features || []) {
    const cls = f.properties?.cls || 'residential';
    features.push({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: smoothPolylineBounded(f.geometry.coordinates, 1.35, 5),
      },
      properties: {
        layer: 'bridge',
        cls,
        name: cleanArabicRoadName(f.properties?.name),
        oneway: Number(f.properties?.oneway || 0),
      },
    });
  }

  for (const f of layers.places?.features || []) {
    const kind = f.properties?.kind || 'town';
    if (kind === 'suburb') continue;
    const rawName = String(f.properties?.name || '').trim();
    const label = kind === 'station' && (rawName === 'منيا القمح' || !rawName) ? 'محطة منيا القمح' : rawName;
    if (!label) continue;
    features.push({
      type: 'Feature',
      geometry: f.geometry,
      properties: {
        layer: 'place',
        kind,
        name: label,
      },
    });
  }

  const fc = {
    type: 'FeatureCollection',
    features,
  };

  fs.mkdirSync(path.dirname(OUT_GEOJSON), { recursive: true });
  fs.writeFileSync(OUT_GEOJSON, JSON.stringify(fc), 'utf8');
  const sizeKb = (fs.statSync(OUT_GEOJSON).size / 1024).toFixed(1);
  console.log(`Built ${OUT_GEOJSON}: ${features.length} features (${sizeKb} KB)`);
}

main();
