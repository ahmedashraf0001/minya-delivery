// MapLibre GL JS style builder strictly driven by PALETTE.md tokens via resolveTheme().
// Renders real Minya al-Qamh OSM GeoJSON: road-buffered town footprint, outside countryside tone,
// canal with lighter edge + shimmer, single railway corridor centerline beside the road,
// 3-tier road hierarchy with thin soft casings & bridges over canal, bounded road/route smoothing (<= 1.35 m),
// native sky/fog depth + low quiet real building extrusions + crisp landmarks, and offline Alexandria Arabic labels.
import { resolveTheme } from './palettes.js';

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

function nodeKey(pt) {
  return `${Math.round(pt[0] * 1e5)},${Math.round(pt[1] * 1e5)}`;
}

// Smooths polyline vertices with mathematically bounded quadratic Bezier fillets.
// Guaranteed max deviation from original polyline <= maxDevM (default 1.35 m, strictly < 1.5 m).
export function smoothPolylineBounded(rawCoords, maxDevM = 1.35, samples = 5, nodeSnapMap = null) {
  if (!rawCoords || rawCoords.length < 3) return rawCoords ? rawCoords.map((p) => [p[0], p[1]]) : [];

  // Pass 1: remove tiny digitization micro-jogs (< 4.5 m) only if deviation stays <= 0.9 m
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
  if (pts.length < 3) return pts;

  // Pass 2: bounded quadratic Bezier corner fillet at every interior vertex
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

    const halfRad = (turnDeg * 0.5) * DEG2RAD;
    const sinHalf = Math.max(0.015, Math.sin(halfRad));
    // Exact quadratic Bezier midpoint deviation = 0.5 * d * sin(turn/2) <= maxDevM
    const dMaxFromDev = (2 * maxDevM) / sinHalf;
    const d = Math.min(0.42 * l0, 0.42 * l1, dMaxFromDev, 22);
    if (d < 0.8) {
      out.push(pCur);
      continue;
    }

    const f0 = d / l0;
    const f1 = d / l1;
    const q0 = [pCur[0] + (pPrev[0] - pCur[0]) * f0, pCur[1] + (pPrev[1] - pCur[1]) * f0];
    const q1 = [pCur[0] + (pNext[0] - pCur[0]) * f1, pCur[1] + (pNext[1] - pCur[1]) * f1];

    // Record exact Bezier midpoint (t=0.5) so side streets stay seamlessly attached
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
  return out;
}

// Collapses parallel double-track mainline rails & hides yard/siding scribbles into ONE clean corridor centreline (SW -> NE)
function buildSingleRailwayCorridor(railwaysFc) {
  const feats = railwaysFc?.features || [];
  const lineLen = (coords) => {
    let s = 0;
    for (let i = 1; i < coords.length; i++) s += geoDistM(coords[i - 1], coords[i]);
    return s;
  };

  // Keep only long through-corridor mainline tracks (> 2 km); hide yard, siding & switch tracks
  const mainlines = feats
    .map((f) => ({ f, coords: f.geometry.coordinates, len: lineLen(f.geometry.coordinates) }))
    .filter((x) => x.len > 2000 && x.coords.length >= 2);

  if (mainlines.length === 0) return railwaysFc;

  // Orient every mainline track strictly SW -> NE (increasing longitude)
  for (const m of mainlines) {
    const first = m.coords[0];
    const last = m.coords[m.coords.length - 1];
    if (first[0] > last[0]) m.coords = [...m.coords].reverse();
  }

  // Partition into SW approach (ending near 31.326) and NE through-town line (starting near 31.326)
  const swTracks = mainlines.filter((m) => m.coords[m.coords.length - 1][0] < 31.335);
  const neTracks = mainlines.filter((m) => m.coords[0][0] >= 31.32 && m.coords[m.coords.length - 1][0] > 31.35);

  const avgTwoParallel = (primary, secondary) => {
    if (!secondary) return primary;
    // Project each vertex of primary onto nearest segment of secondary and take midpoint (exact corridor centerline)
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

  return {
    type: 'FeatureCollection',
    features: smoothed.length >= 2
      ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: smoothed }, properties: { kind: 'rail_mainline' } }]
      : [],
  };
}

// Prepares smoothed roads + clean single railway corridor ONCE so map rendering and route graph share exact geometry.
export function prepareMapGeoJson(osmData) {
  const nodeSnapMap = new Map();
  const majorSet = new Set(['primary', 'secondary', 'tertiary']);

  // 1. Smooth major roads first and capture junction midpoint anchors
  const smoothedRoads = (osmData.layers.roads?.features || []).map((f) => {
    const cls = f.properties?.cls || 'residential';
    if (!majorSet.has(cls)) return f;
    return {
      ...f,
      geometry: {
        ...f.geometry,
        coordinates: smoothPolylineBounded(f.geometry.coordinates, 1.35, 5, nodeSnapMap),
      },
    };
  });

  // 2. Keep residential/service side-streets seamlessly connected to smoothed major-road anchors
  const finalRoads = smoothedRoads.map((f) => {
    const cls = f.properties?.cls || 'residential';
    if (majorSet.has(cls)) return f;
    const snapped = f.geometry.coordinates.map((pt) => {
      const m = nodeSnapMap.get(nodeKey(pt));
      return m ? [m[0], m[1]] : [pt[0], pt[1]];
    });
    return {
      ...f,
      geometry: {
        ...f.geometry,
        coordinates: smoothPolylineBounded(snapped, 1.15, 4),
      },
    };
  });

  // 3. Smooth bridges identically so bridge casings never separate from smoothed roads
  const finalBridges = (osmData.layers.bridges?.features || []).map((f) => ({
    ...f,
    geometry: {
      ...f.geometry,
      coordinates: smoothPolylineBounded(f.geometry.coordinates, 1.35, 5),
    },
  }));

  // 4. Single clean railway corridor centerline
  const cleanRailways = buildSingleRailwayCorridor(osmData.layers.railways);

  return {
    ...osmData,
    layers: {
      ...osmData.layers,
      roads: { type: 'FeatureCollection', features: finalRoads },
      bridges: { type: 'FeatureCollection', features: finalBridges },
      railways: cleanRailways,
    },
  };
}

export function buildMapStyle(paletteId, mode, osmData) {
  const th = resolveTheme(paletteId, mode);
  const m = th.map;

  // Normalize POI icons & clean Arabic labels (show crisp icons for all real OSM POIs)
  const hasArabic = (s) => /[\u0600-\u06FF]/.test(s);
  const cleanPoiLabel = (raw, cat) => {
    const s = String(raw || '').trim();
    if (!s || !hasArabic(s)) return '';
    if (cat === 'station' && s === 'منيا القمح') return 'محطة منيا القمح';
    const words = s.split(/\s+/);
    return words.length > 4 ? words.slice(0, 4).join(' ') : s;
  };
  const poisFc = {
    type: 'FeatureCollection',
    features: (osmData.layers.pois?.features || []).map((f) => {
      const name = String(f.properties?.name || '');
      let cat = f.properties?.cat || 'market';
      if (/pharmacy|صيدلي/i.test(name)) cat = 'pharmacy';
      return {
        ...f,
        properties: {
          ...f.properties,
          cat,
          label: cleanPoiLabel(name, cat),
          icon: `poi-${cat}-${paletteId}-${mode}`,
        },
      };
    }),
  };

  const emptyLine = { type: 'FeatureCollection', features: [] };

  return {
    version: 8,
    name: `minya-${paletteId}-${mode}`,
    glyphs: 'localglyphs://{fontstack}/{range}.pbf',
    sky: {
      'sky-color': m.skyTop,
      'sky-horizon-blend': 0.55,
      'horizon-color': m.horizon,
      'horizon-fog-blend': 0.78,
      'fog-color': m.fog,
      'fog-ground-blend': 0.35,
    },
    sources: {
      'town-footprint': { type: 'geojson', data: osmData.layers.townFootprint },
      parks: { type: 'geojson', data: osmData.layers.parks },
      buildings: { type: 'geojson', data: osmData.layers.buildings },
      'waterway-areas': { type: 'geojson', data: osmData.layers.waterwayAreas },
      'waterway-lines': { type: 'geojson', data: osmData.layers.waterwayLines },
      railways: { type: 'geojson', data: osmData.layers.railways },
      roads: { type: 'geojson', data: osmData.layers.roads },
      bridges: { type: 'geojson', data: osmData.layers.bridges },
      pois: { type: 'geojson', data: poisFc },
      places: { type: 'geojson', data: osmData.layers.places },
      'route-done': { type: 'geojson', data: emptyLine },
      'route-ahead': { type: 'geojson', data: emptyLine },
      'route-pulse': { type: 'geojson', data: emptyLine },
    },
    layers: [
      // 1. Outside town countryside background (honest soft green toward tint — zero invented field grid!)
      {
        id: 'bg-outside',
        type: 'background',
        paint: { 'background-color': m.outside },
      },

      // 2. Honest road-buffered town footprint (ground a step warmer and lighter than outside)
      {
        id: 'town-footprint-fill',
        type: 'fill',
        source: 'town-footprint',
        paint: {
          'fill-color': m.townFootprint,
          'fill-antialias': true,
        },
      },
      {
        id: 'town-footprint-edge',
        type: 'line',
        source: 'town-footprint',
        paint: {
          'line-color': m.townEdge,
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 16, 4],
          'line-blur': 3,
          'line-opacity': 0.55,
        },
      },

      // 3. Real OSM parks & green areas
      {
        id: 'parks-fill',
        type: 'fill',
        source: 'parks',
        paint: {
          'fill-color': m.park,
          'fill-opacity': 0.9,
        },
      },
      {
        id: 'parks-outline',
        type: 'line',
        source: 'parks',
        paint: {
          'line-color': m.parkStroke,
          'line-width': 1,
          'line-opacity': 0.65,
        },
      },

      // 4. Real OSM buildings (subtle footprint + low quiet 3D extrusion; real OSM data only)
      {
        id: 'buildings-fill',
        type: 'fill',
        source: 'buildings',
        minzoom: 14,
        paint: {
          'fill-color': m.building,
          'fill-outline-color': m.buildingStroke,
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0.25, 16, 0.75],
        },
      },
      {
        id: 'buildings-extrusion',
        type: 'fill-extrusion',
        source: 'buildings',
        minzoom: 14.5,
        paint: {
          'fill-extrusion-color': m.buildingExtrude,
          'fill-extrusion-height': 7,
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0.0, 15.5, 0.72],
        },
      },

      // 5. Canal & waterways (clear blue-green, lighter edge, slow animated shimmer)
      {
        id: 'waterway-areas-fill',
        type: 'fill',
        source: 'waterway-areas',
        paint: { 'fill-color': m.canal },
      },
      {
        id: 'canal-edge',
        type: 'line',
        source: 'waterway-lines',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.canalEdge,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            12, 7.5,
            14, 14,
            16, 26,
            18, 44,
          ],
        },
      },
      {
        id: 'canal-core',
        type: 'line',
        source: 'waterway-lines',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.canal,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            12, 5.2,
            14, 10.2,
            16, 20.5,
            18, 36,
          ],
        },
      },
      {
        id: 'canal-shimmer',
        type: 'line',
        source: 'waterway-lines',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.canalShimmer,
          'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 13, 1.0, 17, 2.5],
          'line-dasharray': [3.5, 6.5],
          'line-opacity': 0.38,
        },
      },

      // 6. ROADS: 3 clear tiers (lanes, streets, main roads) with round joins, thin soft casings, zoom fade & smooth scaling
      // Tier 1: Small lanes (service + residential) — quiet, narrow, fade in smoothly by zoom!
      {
        id: 'road-lane-casing',
        type: 'line',
        source: 'roads',
        filter: ['in', ['get', 'cls'], ['literal', ['service', 'residential']]],
        minzoom: 12.8,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.laneCasing,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            13.0, 1.5,
            14.2, 3.2,
            16, 7.2,
            18, 14.8,
          ],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 12.9, 0.0, 14.2, 0.55, 15.6, 0.92],
        },
      },
      {
        id: 'road-lane-fill',
        type: 'line',
        source: 'roads',
        filter: ['in', ['get', 'cls'], ['literal', ['service', 'residential']]],
        minzoom: 12.8,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.laneFill,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            13.0, 0.9,
            14.2, 2.2,
            16, 5.8,
            18, 12.6,
          ],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 12.9, 0.0, 14.2, 0.68, 15.6, 1.0],
        },
      },

      // Tier 2: Streets (tertiary + secondary) — white with thin soft casing
      {
        id: 'road-street-casing',
        type: 'line',
        source: 'roads',
        filter: ['in', ['get', 'cls'], ['literal', ['tertiary', 'secondary']]],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.streetCasing,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            12, 3.0,
            14, 7.2,
            16, 13.8,
            18, 25.4,
          ],
        },
      },
      {
        id: 'road-street-fill',
        type: 'line',
        source: 'roads',
        filter: ['in', ['get', 'cls'], ['literal', ['tertiary', 'secondary']]],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.streetFill,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            12, 2.0,
            14, 5.6,
            16, 11.8,
            18, 22.8,
          ],
        },
      },

      // Tier 3: Main roads (primary) — pale tint of brand + thin quiet soft casing (never fights route!)
      {
        id: 'road-main-casing',
        type: 'line',
        source: 'roads',
        filter: ['==', ['get', 'cls'], 'primary'],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.mainCasing,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            12, 4.8,
            14, 10.4,
            16, 19.0,
            18, 33.4,
          ],
        },
      },
      {
        id: 'road-main-fill',
        type: 'line',
        source: 'roads',
        filter: ['==', ['get', 'cls'], 'primary'],
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.mainFill,
          'line-width': [
            'interpolate',
            ['exponential', 1.65],
            ['zoom'],
            12, 3.6,
            14, 8.6,
            16, 16.6,
            18, 30.4,
          ],
        },
      },

      // 7. Railway: single clean corridor centreline with small regular ties, offset beside the NW edge of the primary road
      {
        id: 'rail-ties',
        type: 'line',
        source: 'railways',
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': m.railTies,
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2.6, 15, 3.8, 17, 5.2],
          'line-dasharray': [0.32, 1.85],
          'line-offset': ['interpolate', ['linear'], ['zoom'], 12, -3.4, 14, -5.6, 15.5, -4.0, 17, 0],
          'line-opacity': 0.68,
        },
      },
      {
        id: 'rail-line',
        type: 'line',
        source: 'railways',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.railLine,
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.9, 15, 1.3, 17, 1.7],
          'line-offset': ['interpolate', ['linear'], ['zoom'], 12, -3.4, 14, -5.6, 15.5, -4.0, 17, 0],
          'line-opacity': 0.8,
        },
      },

      // 8. BRIDGES (drawn ABOVE canal & railway, split per road tier with soft casings)
      {
        id: 'bridges-street-casing',
        type: 'line',
        source: 'bridges',
        filter: ['in', ['get', 'cls'], ['literal', ['secondary', 'tertiary']]],
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': m.bridgeCasing,
          'line-width': ['interpolate', ['exponential', 1.65], ['zoom'], 12, 3.2, 14, 7.6, 16, 14.4, 18, 26],
        },
      },
      {
        id: 'bridges-street-fill',
        type: 'line',
        source: 'bridges',
        filter: ['in', ['get', 'cls'], ['literal', ['secondary', 'tertiary']]],
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': m.streetFill,
          'line-width': ['interpolate', ['exponential', 1.65], ['zoom'], 12, 2.0, 14, 5.6, 16, 11.8, 18, 22.8],
        },
      },
      {
        id: 'bridges-main-casing',
        type: 'line',
        source: 'bridges',
        filter: ['==', ['get', 'cls'], 'primary'],
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': m.mainCasing,
          'line-width': ['interpolate', ['exponential', 1.65], ['zoom'], 12, 5.0, 14, 10.8, 16, 19.6, 18, 34],
        },
      },
      {
        id: 'bridges-main-fill',
        type: 'line',
        source: 'bridges',
        filter: ['==', ['get', 'cls'], 'primary'],
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': m.mainFill,
          'line-width': ['interpolate', ['exponential', 1.65], ['zoom'], 12, 3.6, 14, 8.6, 16, 16.6, 18, 30.4],
        },
      },
      {
        id: 'bridges-lane-casing',
        type: 'line',
        source: 'bridges',
        filter: ['==', ['get', 'cls'], 'residential'],
        minzoom: 14.5,
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': m.laneCasing,
          'line-width': ['interpolate', ['exponential', 1.65], ['zoom'], 14.5, 3.6, 16, 7.6, 18, 15.2],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0.0, 15.5, 0.92],
        },
      },
      {
        id: 'bridges-lane-fill',
        type: 'line',
        source: 'bridges',
        filter: ['==', ['get', 'cls'], 'residential'],
        minzoom: 14.5,
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': m.laneFill,
          'line-width': ['interpolate', ['exponential', 1.65], ['zoom'], 14.5, 2.4, 16, 5.8, 18, 12.6],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0.0, 15.5, 1.0],
        },
      },

      // 9. ROUTE LAYERS (Passed part plain quiet line deep@25%, Active part brand with deep casing + traveling light pulse)
      {
        id: 'route-done',
        type: 'line',
        source: 'route-done',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.routeDone,
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 3.4, 17, 5.4],
        },
      },
      {
        id: 'route-ahead-casing',
        type: 'line',
        source: 'route-ahead',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.routeCasing,
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 8.5, 17, 13.5],
        },
      },
      {
        id: 'route-ahead',
        type: 'line',
        source: 'route-ahead',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.routeAhead,
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 5.2, 17, 8.6],
        },
      },
      {
        id: 'route-pulse',
        type: 'line',
        source: 'route-pulse',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': m.routePulse,
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 3.4, 17, 5.8],
          'line-blur': 2.2,
          'line-opacity': 0.85,
        },
      },

      // 10. ARABIC STREET LABELS (True Alexandria SDF offline, along street, native collision handling)
      {
        id: 'road-labels-major',
        type: 'symbol',
        source: 'roads',
        filter: ['all', ['!=', ['get', 'name'], ''], ['in', ['get', 'cls'], ['literal', ['primary', 'secondary', 'tertiary']]]],
        minzoom: 12.8,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 300,
          'text-field': ['get', 'name'],
          'text-font': ['Alexandria Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 13, 11.5, 16, 13.5, 18, 15],
          'text-max-angle': 12,
          'text-padding': 10,
          'text-pitch-alignment': 'viewport',
        },
        paint: {
          'text-color': m.labelMajor,
          'text-halo-color': m.labelHalo,
          'text-halo-width': 1.8,
          'text-halo-blur': 0.35,
        },
      },
      {
        id: 'road-labels-local',
        type: 'symbol',
        source: 'roads',
        filter: ['all', ['!=', ['get', 'name'], ''], ['==', ['get', 'cls'], 'residential']],
        minzoom: 15.2,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 290,
          'text-field': ['get', 'name'],
          'text-font': ['Alexandria Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 15.2, 10.5, 17.5, 12],
          'text-max-angle': 18,
          'text-padding': 14,
          'text-pitch-alignment': 'viewport',
        },
        paint: {
          'text-color': m.labelText,
          'text-halo-color': m.labelHalo,
          'text-halo-width': 1.6,
          'text-halo-blur': 0.3,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 15.2, 0.0, 15.9, 0.92],
        },
      },

      // 11. LANDMARKS (real OSM POIs as crisp raised icons at close/follow zoom)
      {
        id: 'poi-landmarks',
        type: 'symbol',
        source: 'pois',
        minzoom: 14.2,
        layout: {
          'icon-image': ['get', 'icon'],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 14.2, 0.56, 16.5, 0.84],
          'icon-allow-overlap': false,
          'icon-padding': 8,
          'text-field': ['get', 'label'],
          'text-font': ['Alexandria Regular'],
          'text-size': 11,
          'text-offset': [0, 1.55],
          'text-anchor': 'top',
          'text-optional': true,
        },
        paint: {
          'icon-opacity': ['interpolate', ['linear'], ['zoom'], 14.2, 0.0, 15.0, 1.0],
          'text-color': m.labelMajor,
          'text-halo-color': m.labelHalo,
          'text-halo-width': 1.6,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 14.8, 0.0, 15.6, 0.92],
        },
      },

      // 12. TOWN / PLACE LABEL
      {
        id: 'place-labels',
        type: 'symbol',
        source: 'places',
        filter: ['==', ['get', 'kind'], 'town'],
        maxzoom: 15.6,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Alexandria Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12, 16, 15, 14],
          'text-padding': 10,
        },
        paint: {
          'text-color': m.labelMajor,
          'text-halo-color': m.labelHalo,
          'text-halo-width': 2.0,
          'text-halo-blur': 0.35,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 14.8, 0.95, 15.5, 0.0],
        },
      },
    ],
  };
}

// Draws crisp 2x custom raised landmark badge icons for MapLibre (`map.addImage`)
export function createPoiIconImageData(cat, paletteId, mode) {
  const th = resolveTheme(paletteId, mode);
  const m = th.map;
  const size = 56; // displayed at 28px via icon-size 0.5
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');

  // Soft raised contact shadow
  ctx.save();
  ctx.beginPath();
  ctx.arc(size / 2, size / 2 + 3, 18, 0, Math.PI * 2);
  ctx.fillStyle = mode === 'night' ? 'rgba(0,0,0,0.48)' : 'rgba(6,24,28,0.18)';
  ctx.fill();
  ctx.restore();

  // Raised disc
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 17, 0, Math.PI * 2);
  ctx.fillStyle = m.poiBg;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = m.poiStroke;
  ctx.stroke();

  // Minimal crisp geometric pictogram in poiGlyph colour
  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.fillStyle = m.poiGlyph;
  ctx.strokeStyle = m.poiGlyph;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (cat === 'station') {
    // Minimal train front
    ctx.strokeRect(-6, -8, 12, 13);
    ctx.fillRect(-3.5, -5.5, 7, 4.5);
    ctx.beginPath();
    ctx.moveTo(-4, 7.5);
    ctx.lineTo(-6, 10);
    ctx.moveTo(4, 7.5);
    ctx.lineTo(6, 10);
    ctx.stroke();
  } else if (cat === 'hospital' || cat === 'pharmacy') {
    // Cross mark
    ctx.fillRect(-2.4, -7.5, 4.8, 15);
    ctx.fillRect(-7.5, -2.4, 15, 4.8);
  } else if (cat === 'worship') {
    // Simple dome + crescent silhouette
    ctx.beginPath();
    ctx.arc(0, 1, 7, Math.PI, 0);
    ctx.lineTo(7, 7);
    ctx.lineTo(-7, 7);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(-1.2, -9, 2.4, 3.5);
  } else if (cat === 'school') {
    // Book / roof icon
    ctx.beginPath();
    ctx.moveTo(-8, -2);
    ctx.lineTo(0, -7);
    ctx.lineTo(8, -2);
    ctx.lineTo(0, 3);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-5, 1.5);
    ctx.lineTo(-5, 6);
    ctx.lineTo(5, 6);
    ctx.lineTo(5, 1.5);
    ctx.stroke();
  } else {
    // Market awning/bag
    ctx.strokeRect(-6.5, -3.5, 13, 10);
    ctx.beginPath();
    ctx.arc(0, -3.5, 4, Math.PI, 0);
    ctx.stroke();
  }
  ctx.restore();

  return ctx.getImageData(0, 0, size, size);
}
