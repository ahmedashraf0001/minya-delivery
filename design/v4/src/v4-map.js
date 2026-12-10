// Calm Map Adapter for design/v4.
// Reuses createMapController, createAtlasStore, getSpriteSpec, smoothPolylineBounded & resolveTheme
// directly from design/v3/kit without modifying anything in design/v3.
// - Lower contrast, fewer labels; overview shows main roads, canal & route only.
// - 3D rider rendered strictly at 64 px in follow mode and 40 px in overview.
import { resolveTheme, mixHex, hexAlpha } from '../../v3/kit/src/palettes.js';
import { createAtlasStore, createMapController, getSpriteSpec } from '../../v3/kit/src/map-controller.js';
import { smoothPolylineBounded } from '../../v3/kit/src/map-style.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const RIDER_OVERVIEW_PX = 40;
const RIDER_FOLLOW_PX = 64;

function metersPerDeg(lat) {
  return { mLat: 111132, mLon: 111320 * Math.cos(lat * DEG2RAD) };
}

function distMeters(a, b) {
  const { mLat, mLon } = metersPerDeg((a[1] + b[1]) * 0.5);
  return Math.hypot((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat);
}

function bearingDeg(a, b) {
  const { mLat, mLon } = metersPerDeg((a[1] + b[1]) * 0.5);
  return ((Math.atan2((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat) * RAD2DEG) % 360 + 360) % 360;
}

function offsetLonLat(pt, brgDeg, distM) {
  const { mLat, mLon } = metersPerDeg(pt[1]);
  const r = brgDeg * DEG2RAD;
  return [pt[0] + (Math.sin(r) * distM) / mLon, pt[1] + (Math.cos(r) * distM) / mLat];
}

function shortestAngleDiff(a, b) {
  return ((b - a + 540) % 360) - 180;
}

function lerpAngle(a, b, t) {
  return ((a + shortestAngleDiff(a, b) * t) % 360 + 360) % 360;
}

function buildGraph(roadsFc) {
  const nodes = [];
  const adj = [];
  const keyMap = new Map();
  const keyOf = (lon, lat) => `${Math.round(lon * 3e5)},${Math.round(lat * 3e5)}`;
  const getId = (lon, lat) => {
    const k = keyOf(lon, lat);
    let id = keyMap.get(k);
    if (id === undefined) {
      id = nodes.length;
      keyMap.set(k, id);
      nodes.push([lon, lat]);
      adj.push([]);
    }
    return id;
  };
  for (const f of roadsFc.features) {
    const c = f.geometry.coordinates;
    for (let i = 0; i < c.length - 1; i++) {
      const a = getId(c[i][0], c[i][1]);
      const b = getId(c[i + 1][0], c[i + 1][1]);
      if (a === b) continue;
      const d = distMeters(nodes[a], nodes[b]);
      if (d < 0.2) continue;
      adj[a].push({ to: b, d });
      adj[b].push({ to: a, d });
    }
  }
  const vis = new Uint8Array(nodes.length);
  let main = [];
  for (let i = 0; i < nodes.length; i++) {
    if (vis[i]) continue;
    const comp = [];
    const st = [i];
    vis[i] = 1;
    while (st.length) {
      const u = st.pop();
      comp.push(u);
      for (const e of adj[u]) {
        if (!vis[e.to]) {
          vis[e.to] = 1;
          st.push(e.to);
        }
      }
    }
    if (comp.length > main.length) main = comp;
  }
  function snap(lon, lat) {
    let best = main[0];
    let bestD = Infinity;
    for (const id of main) {
      const d = distMeters(nodes[id], [lon, lat]);
      if (d < bestD) {
        bestD = d;
        best = id;
      }
    }
    return best;
  }
  function shortestPath(startId, endId) {
    const N = nodes.length;
    const dist = new Float64Array(N).fill(Infinity);
    const prev = new Int32Array(N).fill(-1);
    const heap = [[startId, 0]];
    dist[startId] = 0;
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        while (true) {
          let s = i;
          const l = (i << 1) + 1;
          const r = l + 1;
          if (l < heap.length && heap[l][1] < heap[s][1]) s = l;
          if (r < heap.length && heap[r][1] < heap[s][1]) s = r;
          if (s === i) break;
          [heap[s], heap[i]] = [heap[i], heap[s]];
          i = s;
        }
      }
      return top;
    };
    const push = (id, d) => {
      heap.push([id, d]);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p][1] <= heap[i][1]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    while (heap.length) {
      const [u, du] = pop();
      if (du > dist[u]) continue;
      if (u === endId) break;
      for (const e of adj[u]) {
        const nd = du + e.d;
        if (nd < dist[e.to]) {
          dist[e.to] = nd;
          prev[e.to] = u;
          push(e.to, nd);
        }
      }
    }
    const ids = [];
    let cur = endId;
    while (cur !== -1) {
      ids.push(cur);
      if (cur === startId) break;
      cur = prev[cur];
    }
    ids.reverse();
    const raw = ids.map((id) => nodes[id]);
    const pts = smoothPolylineBounded(raw, 1.2, 4);
    const cum = [0];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      total += distMeters(pts[i - 1], pts[i]);
      cum.push(total);
    }
    return { pts, cum, total };
  }
  return { nodes, snap, shortestPath };
}

function samplePolyline(route, dMeters) {
  const { pts, cum, total } = route;
  if (!pts.length) return { pt: [31.347, 30.514], heading: 0 };
  if (pts.length === 1) return { pt: pts[0], heading: 0 };
  const d = Math.max(0, Math.min(total, dMeters));
  let lo = 0;
  let hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid - 1;
  }
  const segLen = Math.max(0.001, cum[lo + 1] - cum[lo]);
  const f = (d - cum[lo]) / segLen;
  const a = pts[lo];
  const b = pts[lo + 1];
  return {
    pt: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f],
    heading: bearingDeg(a, b),
  };
}

function sampleSmoothHeading(route, dMeters) {
  const p0 = samplePolyline(route, Math.max(0, dMeters - 10)).pt;
  const p1 = samplePolyline(route, Math.min(route.total, dMeters + 10)).pt;
  if (distMeters(p0, p1) < 0.5) return samplePolyline(route, dMeters).heading;
  return bearingDeg(p0, p1);
}

function slicePolyline(route, fromD, toD) {
  const start = Math.max(0, Math.min(route.total, fromD));
  const end = Math.max(start, Math.min(route.total, toD));
  if (end - start < 0.5) return [];
  const out = [samplePolyline(route, start).pt];
  for (let i = 1; i < route.pts.length - 1; i++) {
    if (route.cum[i] > start && route.cum[i] < end) out.push(route.pts[i]);
  }
  out.push(samplePolyline(route, end).pt);
  return out;
}

export function createCalmMap({ maplibregl, osmData, atlasIndex, mode = 'day' }) {
  const PALETTE_ID = 'nile';
  const host = document.createElement('div');
  host.className = 'shared-map-host';
  const glDiv = document.createElement('div');
  glDiv.className = 'shared-map-gl';
  const kitOverlay = document.createElement('canvas');
  kitOverlay.className = 'shared-map-overlay';
  const v4Overlay = document.createElement('canvas');
  v4Overlay.className = 'shared-map-v4-overlay';
  const attr = document.createElement('div');
  attr.className = 'osm-attr';
  attr.textContent = '© OpenStreetMap contributors';
  host.append(glDiv, kitOverlay, v4Overlay, attr);

  const parking = document.createElement('div');
  parking.className = 'map-parking';
  parking.appendChild(host);
  document.body.appendChild(parking);

  const atlasStore = createAtlasStore(atlasIndex);

  // Build calm, lower-contrast map style:
  // Overview shows main roads, canal and route only; fewer labels throughout.
  function calmStyleTransform(style) {
    const isNight = style.name && style.name.endsWith('-night');
    const th = resolveTheme(PALETTE_ID, isNight ? 'night' : 'day');
    const p = th.tokens;
    const n = th.neutrals;

    // Lower-contrast calm map colours derived from PALETTE tokens
    const calmDayOutside = mixHex(p.ground, p.tint, 0.38);
    const calmDayTown = mixHex(p.surface, p.ground, 0.62);
    const calmDayPark = mixHex(p.ground, p.tint, 0.64);
    const calmDayLane = p.surface;
    const calmDayLaneCasing = mixHex(p.ground, p.deep, 0.14);
    const calmDayStreetCasing = mixHex(p.ground, p.deep, 0.17);
    const calmDayMainFill = mixHex(p.surface, p.brand, 0.08);
    const calmDayMainCasing = mixHex(p.ground, p.deep, 0.18);
    const calmDayCanal = mixHex(n.canalDayBase, p.tint, 0.30);
    const calmDayCanalEdge = mixHex(n.canalDayEdge, p.ground, 0.40);

    const calmNightBg = mixHex(p.deep, n.black, 0.56);
    const calmNightTown = mixHex(p.deep, n.black, 0.42);
    const calmNightMainFill = mixHex(p.deep, p.ground, 0.14);
    const calmNightMainCasing = mixHex(p.deep, n.black, 0.66);
    const calmNightLaneFill = mixHex(p.deep, p.ground, 0.07);
    const calmNightCanal = mixHex(n.canalNightBase, p.deep, 0.30);
    const calmNightCanalEdge = mixHex(n.canalNightEdge, p.deep, 0.48);

    const DYNAMIC_SOURCES = new Set(['route-done', 'route-ahead', 'route-pulse']);
    const mergedFeatures = [];
    const staticSourceIds = new Set();

    for (const [srcId, src] of Object.entries(style.sources || {})) {
      if (!src || src.type !== 'geojson') continue;
      if (DYNAMIC_SOURCES.has(srcId)) {
        src.maxzoom = 13;
        src.buffer = 32;
        src.tolerance = 0.12;
        continue;
      }
      staticSourceIds.add(srcId);
      const feats = src.data?.features || [];
      for (const f of feats) {
        if (srcId === 'bridges') {
          const cls = f.properties?.cls;
          if (cls !== 'primary' && cls !== 'secondary') continue;
        }
        mergedFeatures.push({
          type: 'Feature',
          geometry: f.geometry,
          properties: { ...(f.properties || {}), _src: srcId },
        });
      }
      delete style.sources[srcId];
    }

    style.sources['static-osm'] = {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: mergedFeatures },
      maxzoom: 14,
      buffer: 32,
      tolerance: 0.375,
    };

    const DROP_LAYERS = new Set([
      'buildings-outline',
      'buildings-extrusion',
      'parks-outline',
      'town-footprint-edge',
      'bridges-lane-casing',
      'bridges-lane-fill',
      'canal-shimmer',
      'poi-landmarks',
      'route-pulse',
    ]);

    const calmLayers = [];
    for (const layer of style.layers || []) {
      if (DROP_LAYERS.has(layer.id)) continue;

      if (layer.source && staticSourceIds.has(layer.source)) {
        const origSrc = layer.source;
        layer.source = 'static-osm';
        const tagExpr = ['==', ['get', '_src'], origSrc];
        if (!layer.filter) layer.filter = tagExpr;
        else if (Array.isArray(layer.filter) && layer.filter[0] === 'all') layer.filter = ['all', tagExpr, ...layer.filter.slice(1)];
        else layer.filter = ['all', tagExpr, layer.filter];
      }

      if (layer.id === 'bg-outside') {
        layer.paint['background-color'] = isNight ? calmNightBg : calmDayOutside;
      } else if (layer.id === 'town-footprint-fill') {
        layer.paint['fill-color'] = isNight ? calmNightTown : calmDayTown;
      } else if (layer.id === 'parks-fill') {
        layer.paint['fill-color'] = isNight ? mixHex(calmNightBg, n.parkNightBase, 0.35) : calmDayPark;
        layer.paint['fill-opacity'] = isNight ? 0.55 : 0.65;
      } else if (layer.id === 'buildings-fill') {
        // Only gently present in close follow zoom
        layer.minzoom = 15.6;
        layer.paint['fill-opacity'] = ['interpolate', ['linear'], ['zoom'], 15.6, 0.0, 16.6, isNight ? 0.28 : 0.24];
      } else if (layer.id === 'waterway-areas-fill' || layer.id === 'canal-core') {
        const prop = layer.type === 'fill' ? 'fill-color' : 'line-color';
        layer.paint[prop] = isNight ? calmNightCanal : calmDayCanal;
      } else if (layer.id === 'canal-edge') {
        layer.paint['line-color'] = isNight ? calmNightCanalEdge : calmDayCanalEdge;
      } else if (layer.id === 'rail-ties' || layer.id === 'rail-line') {
        // Hide railway at overview; whisper-quiet in follow zoom
        layer.minzoom = 15.4;
        layer.paint['line-opacity'] = ['interpolate', ['linear'], ['zoom'], 15.4, 0.0, 16.2, 0.30];
      } else if (layer.id === 'road-lane-casing' || layer.id === 'road-lane-fill') {
        // Overview: NO residential/service clutter. Smooth fade-in only at follow zoom!
        layer.minzoom = 15.3;
        layer.paint['line-color'] =
          layer.id === 'road-lane-casing'
            ? (isNight ? calmNightMainCasing : calmDayLaneCasing)
            : (isNight ? calmNightLaneFill : calmDayLane);
        layer.paint['line-opacity'] = ['interpolate', ['linear'], ['zoom'], 15.3, 0.0, 16.2, isNight ? 0.72 : 0.85];
      } else if (layer.id === 'road-street-casing' || layer.id === 'road-street-fill') {
        // Keep secondary roads quietly visible at overview; hide tertiary until closer zoom
        layer.minzoom = 15.0;
        layer.paint['line-color'] =
          layer.id === 'road-street-casing'
            ? (isNight ? calmNightMainCasing : calmDayStreetCasing)
            : (isNight ? calmNightMainFill : p.surface);
        layer.paint['line-opacity'] = ['interpolate', ['linear'], ['zoom'], 15.0, 0.0, 15.9, 0.92];
      } else if (layer.id === 'road-main-casing' || layer.id === 'road-main-fill' || layer.id === 'bridges-main-casing' || layer.id === 'bridges-main-fill') {
        // Main roads (primary + secondary) stay calm & legible at overview!
        const baseFilter = ['==', ['get', '_src'], layer.id.startsWith('bridges') ? 'bridges' : 'roads'];
        layer.filter = ['all', baseFilter, ['in', ['get', 'cls'], ['literal', ['primary', 'secondary']]]];
        const isCasing = layer.id.endsWith('casing');
        layer.paint['line-color'] = isCasing
          ? (isNight ? calmNightMainCasing : calmDayMainCasing)
          : (isNight ? calmNightMainFill : calmDayMainFill);
      } else if (layer.id === 'bridges-street-casing' || layer.id === 'bridges-street-fill') {
        layer.minzoom = 15.0;
      } else if (layer.id === 'route-done') {
        layer.paint['line-color'] = hexAlpha(isNight ? p.ground : p.deep, 0.20);
        layer.paint['line-width'] = ['interpolate', ['linear'], ['zoom'], 13, 3.0, 17, 4.8];
      } else if (layer.id === 'route-ahead-casing') {
        layer.paint['line-color'] = isNight ? mixHex(p.deep, n.black, 0.65) : p.deep;
        layer.paint['line-width'] = ['interpolate', ['linear'], ['zoom'], 13, 7.6, 17, 10.6];
      } else if (layer.id === 'route-ahead') {
        layer.paint['line-color'] = p.brand; // #FFC21A
        layer.paint['line-width'] = ['interpolate', ['linear'], ['zoom'], 13, 5.0, 17, 6.8];
      } else if (layer.id === 'road-labels-major') {
        // Fewer labels, lower contrast, hidden at overview
        layer.minzoom = 15.4;
        layer.layout['symbol-spacing'] = 560;
        layer.layout['text-padding'] = 20;
        layer.paint['text-color'] = hexAlpha(isNight ? p.ground : p.deep, 0.60);
        layer.paint['text-halo-color'] = isNight ? calmNightTown : calmDayTown;
        layer.paint['text-opacity'] = ['interpolate', ['linear'], ['zoom'], 15.4, 0.0, 16.2, 0.85];
      } else if (layer.id === 'road-labels-local') {
        layer.minzoom = 16.6;
        layer.layout['symbol-spacing'] = 640;
        layer.layout['text-padding'] = 24;
        layer.paint['text-color'] = hexAlpha(isNight ? p.ground : p.deep, 0.50);
        layer.paint['text-halo-color'] = isNight ? calmNightTown : calmDayTown;
        layer.paint['text-opacity'] = ['interpolate', ['linear'], ['zoom'], 16.6, 0.0, 17.1, 0.78];
      } else if (layer.id === 'place-town' || layer.id === 'places-town') {
        layer.paint['text-color'] = hexAlpha(isNight ? p.ground : p.deep, 0.45);
        layer.paint['text-halo-color'] = isNight ? calmNightTown : calmDayTown;
        layer.paint['text-opacity'] = ['interpolate', ['linear'], ['zoom'], 12, 0.75, 15.4, 0.65, 16.1, 0.0];
      } else if (layer.type === 'symbol' && layer.paint) {
        // Quiet any remaining place labels
        layer.paint['text-color'] = hexAlpha(isNight ? p.ground : p.deep, 0.48);
        layer.paint['text-halo-color'] = isNight ? calmNightTown : calmDayTown;
      }

      calmLayers.push(layer);
    }

    style.layers = calmLayers;
    return style;
  }

  const ctrl = createMapController({
    container: glDiv,
    overlayCanvas: kitOverlay,
    maplibregl,
    osmData,
    atlasStore,
    paletteId: PALETTE_ID,
    mode,
    styleTransform: calmStyleTransform,
  });
  ctrl.setPlaying(false);

  const graph = buildGraph(ctrl.preparedOsm.layers.roads);

  // Real snapped points in Minya al-Qamh for orders & 3 candidate couriers
  const defaultShopPt = ctrl.route.pts[0];
  const defaultCustPt = ctrl.route.pts[ctrl.route.pts.length - 1];

  const ORDER_DEFS = [
    {
      id: 'ord-1',
      name: 'سلمى',
      place: 'محل قطع غيار الترعة',
      wait: '14 د',
      budget: '120 ج.م',
      shopNode: graph.snap(defaultShopPt[0], defaultShopPt[1]),
      custNode: graph.snap(defaultCustPt[0], defaultCustPt[1]),
      useMainRoute: true,
    },
    {
      id: 'ord-2',
      name: 'هشام',
      place: 'سوبر ماركت النور',
      wait: '11 د',
      budget: '185 ج.م',
      shopNode: graph.snap(31.3446, 30.5114),
      custNode: graph.snap(31.3522, 30.5176),
    },
    {
      id: 'ord-3',
      name: 'ندى',
      place: 'مكتبة المحطة',
      wait: '8 د',
      budget: '60 ج.م',
      shopNode: graph.snap(31.3484, 30.5142),
      custNode: graph.snap(31.3428, 30.5160),
    },
    {
      id: 'ord-4',
      name: 'تامر',
      place: 'محل أدوات الكهرباء',
      wait: '5 د',
      budget: '210 ج.م',
      shopNode: graph.snap(31.3496, 30.5106),
      custNode: graph.snap(31.3452, 30.5186),
    },
    {
      id: 'ord-5',
      name: 'مريم',
      place: 'فرن البلد',
      wait: '3 د',
      budget: '45 ج.م',
      shopNode: graph.snap(31.3458, 30.5130),
      custNode: graph.snap(31.3514, 30.5150),
    },
  ];

  const orders = ORDER_DEFS.map((o) => {
    const route = o.useMainRoute ? ctrl.route : graph.shortestPath(o.shopNode, o.custNode);
    return {
      ...o,
      shopPt: route.pts[0],
      custPt: route.pts[route.pts.length - 1],
      route,
    };
  });

  const COURIER_BASES = [
    { id: 'kareem', name: 'كريم', node: graph.snap(31.3464, 30.5092), cash: '450 ج.م' },
    { id: 'mostafa', name: 'مصطفى', node: graph.snap(31.3438, 30.5096), cash: '320 ج.م' },
    { id: 'ahmed', name: 'أحمد', node: graph.snap(31.3495, 30.5112), cash: '260 ج.م' },
  ];

  function getCouriersForOrder(orderId) {
    const ord = orders.find((o) => o.id === orderId) || orders[0];
    const shopNode = graph.snap(ord.shopPt[0], ord.shopPt[1]);
    return COURIER_BASES.map((c) => {
      const r = graph.shortestPath(c.node, shopNode);
      const distM = Math.max(95, Math.round(r.total));
      const heading = r.pts.length >= 2 ? bearingDeg(r.pts[0], r.pts[1]) : 35;
      return {
        ...c,
        pt: graph.nodes[c.node],
        routeToShop: r,
        distM,
        heading,
      };
    }).sort((a, b) => a.distM - b.distM);
  }

  const mapState = {
    modeKey: 'tracking', // 'tracking' | 'offer' | 'dashboard'
    mode,
    trackView: 'follow', // 'follow' | 'overview'
    trackDist: ctrl.route.total * 0.44,
    trackHeading: sampleSmoothHeading(ctrl.route, ctrl.route.total * 0.44),
    trackCamBearing: (sampleSmoothHeading(ctrl.route, ctrl.route.total * 0.44) + 28) % 360,
    trackPlaying: false,
    safePad: { top: 48, bottom: 240, left: 24, right: 24 },
    dashOrderId: 'ord-1',
    dashCourierId: 'kareem',
    lastMountEl: null,
  };

  function setGeoSource(name, coords) {
    if (!ctrl.state.styleReady) return;
    const src = ctrl.map.getSource(name);
    if (!src) return;
    src.setData({
      type: 'FeatureCollection',
      features: coords && coords.length >= 2
        ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} }]
        : [],
    });
  }

  function computeFitView(points, rect, pad = { top: 40, bottom: 40, left: 40, right: 40 }, maxZoom = 14.3) {
    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const [lon, lat] of points) {
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    const center = [(minLon + maxLon) * 0.5, (minLat + maxLat) * 0.5];
    const mercY = (lat) => (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;
    const spanX = Math.max(1e-7, (maxLon - minLon) / 360);
    const spanY = Math.max(1e-7, Math.abs(mercY(minLat) - mercY(maxLat)));
    const availW = Math.max(100, rect.width - pad.left - pad.right);
    const availH = Math.max(100, rect.height - pad.top - pad.bottom);
    const zx = Math.log2(availW / (512 * spanX));
    const zy = Math.log2(availH / (512 * spanY));
    const zoom = Math.max(12.2, Math.min(zx, zy, maxZoom));
    return { center, zoom };
  }

  // ---------- Calm 2D Overlay (64 px follow / 40 px overview 3D rider + crisp minimal markers) ----------

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawMapLabel(ctx, cx, cy, text, th, active = false) {
    ctx.save();
    ctx.font = `${active ? 600 : 400} 12px Alexandria, sans-serif`;
    const tw = ctx.measureText(text).width;
    const pw = tw + 16;
    const ph = 24;
    const px = cx - pw / 2;
    const py = cy - ph / 2;

    drawRoundedRect(ctx, px, py, pw, ph, 8);
    if (active) {
      ctx.fillStyle = th.isNight ? th.tokens.ground : th.tokens.deep;
      ctx.fill();
      ctx.fillStyle = th.isNight ? th.tokens.deep : th.tokens.surface;
    } else {
      ctx.fillStyle = th.isNight ? mixHex(th.tokens.deep, th.neutrals.black, 0.25) : th.tokens.surface;
      ctx.fill();
      ctx.strokeStyle = hexAlpha(th.isNight ? th.tokens.ground : th.tokens.deep, 0.16);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = th.isNight ? th.tokens.ground : th.tokens.deep;
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, py + ph / 2 + 0.5);
    ctx.restore();
    return { x: px, y: py, w: pw, h: ph };
  }

  function rectOverlap(a, b, pad = 4) {
    const ox = Math.min(a.x + a.w + pad, b.x + b.w + pad) - Math.max(a.x - pad, b.x - pad);
    const oy = Math.min(a.y + a.h + pad, b.y + b.h + pad) - Math.max(a.y - pad, b.y - pad);
    return ox > 0 && oy > 0 ? ox * oy : 0;
  }

  function placeLabel(ctx, sx, sy, text, halfObj, obstacles, bounds) {
    ctx.save();
    ctx.font = '600 12px Alexandria, sans-serif';
    const pw = ctx.measureText(text).width + 16;
    const ph = 24;
    ctx.restore();

    const gap = 8;
    const dx = halfObj + pw / 2 + gap;
    const dy = halfObj + ph / 2 + gap;
    const cands = [
      [sx + dx, sy],
      [sx - dx, sy],
      [sx, sy - dy],
      [sx, sy + dy],
      [sx + dx, sy - dy * 0.6],
      [sx - dx, sy - dy * 0.6],
    ];
    let best = cands[0];
    let bestScore = Infinity;
    const m = 10;
    for (const [cx, cy] of cands) {
      const r = { x: cx - pw / 2, y: cy - ph / 2, w: pw, h: ph };
      let score = 0;
      if (r.x < m) score += (m - r.x) * 200;
      if (r.y < m) score += (m - r.y) * 200;
      if (r.x + r.w > bounds.width - m) score += (r.x + r.w - (bounds.width - m)) * 200;
      if (r.y + r.h > bounds.height - m) score += (r.y + r.h - (bounds.height - m)) * 200;
      for (const obs of obstacles) score += rectOverlap(r, obs, 4);
      if (score < bestScore) {
        bestScore = score;
        best = [cx, cy];
        if (score === 0) break;
      }
    }
    return best;
  }

  function drawPurchaseDiamond(ctx, sx, sy, th) {
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = th.isNight ? th.tokens.ground : th.tokens.deep;
    ctx.strokeStyle = th.isNight ? mixHex(th.tokens.deep, th.neutrals.black, 0.5) : th.tokens.surface;
    ctx.lineWidth = 2.4;
    ctx.fillRect(-6.5, -6.5, 13, 13);
    ctx.strokeRect(-6.5, -6.5, 13, 13);
    ctx.restore();
  }

  function drawCustomerCircle(ctx, sx, sy, th) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(sx, sy, 7.5, 0, Math.PI * 2);
    ctx.fillStyle = th.tokens.brand;
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = th.isNight ? th.tokens.surface : th.tokens.deep;
    ctx.stroke();
    ctx.restore();
  }

  function drawPlannedSecondLeg(ctx, pts, th) {
    if (!pts || pts.length < 2) return;
    ctx.save();
    ctx.beginPath();
    pts.forEach((pt, idx) => {
      const sp = ctrl.map.project(pt);
      if (idx === 0) ctx.moveTo(sp.x, sp.y);
      else ctx.lineTo(sp.x, sp.y);
    });
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash([7, 7]);
    ctx.strokeStyle = hexAlpha(th.isNight ? th.tokens.ground : th.tokens.deep, 0.38);
    ctx.lineWidth = 2.8;
    ctx.stroke();
    ctx.restore();
  }

  function drawRiderSprite(ctx, sx, sy, headingDeg, pitchDeg, sizePx, th, geoPt = null) {
    const bearing = ctrl.map.getBearing();
    const spec = getSpriteSpec(pitchDeg);
    const relHeading = ((headingDeg - bearing) % 360 + 360) % 360;
    const headingIdx = Math.round(relHeading / 5) % 72;

    if (th.isNight && geoPt && pitchDeg > 15) {
      const originGeo = offsetLonLat(geoPt, headingDeg, 2.0);
      const farCenterGeo = offsetLonLat(geoPt, headingDeg, 46);
      const farLeftGeo = offsetLonLat(farCenterGeo, headingDeg - 90, 12);
      const farRightGeo = offsetLonLat(farCenterGeo, headingDeg + 90, 12);
      const nearLeftGeo = offsetLonLat(originGeo, headingDeg - 90, 1.4);
      const nearRightGeo = offsetLonLat(originGeo, headingDeg + 90, 1.4);
      const pO = ctrl.map.project(originGeo);
      const pFC = ctrl.map.project(farCenterGeo);
      const pFL = ctrl.map.project(farLeftGeo);
      const pFR = ctrl.map.project(farRightGeo);
      const pNL = ctrl.map.project(nearLeftGeo);
      const pNR = ctrl.map.project(nearRightGeo);
      const grad = ctx.createLinearGradient(pO.x, pO.y, pFC.x, pFC.y);
      grad.addColorStop(0.0, hexAlpha(th.map.headlightCone, 0.42));
      grad.addColorStop(1.0, hexAlpha(th.map.headlightCone, 0.0));
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.beginPath();
      ctx.moveTo(pNL.x, pNL.y);
      ctx.lineTo(pFL.x, pFL.y);
      ctx.quadraticCurveTo(pFC.x, pFC.y, pFR.x, pFR.y);
      ctx.lineTo(pNR.x, pNR.y);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    }

    const sh = atlasStore.getFrame({
      paletteId: PALETTE_ID,
      mode: mapState.mode,
      pitchDeg: spec.spritePitch,
      leanIdx: 1,
      headingIdx,
      shadowOnly: true,
      signalLost: false,
    });
    const sp = atlasStore.getFrame({
      paletteId: PALETTE_ID,
      mode: mapState.mode,
      pitchDeg: spec.spritePitch,
      leanIdx: 1,
      headingIdx,
      shadowOnly: false,
      signalLost: false,
    });

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.globalAlpha = th.isNight ? 0.85 : 0.78;
    ctx.drawImage(sh, sx - sizePx * 0.5, sy - sizePx * spec.anchorY, sizePx, sizePx);
    ctx.globalAlpha = 1;
    ctx.drawImage(sp, sx - sizePx * 0.5, sy - sizePx * spec.anchorY, sizePx, sizePx);
    ctx.restore();
  }

  function renderOverlay() {
    const rect = glDiv.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(rect.width * dpr);
    const ch = Math.round(rect.height * dpr);
    if (v4Overlay.width !== cw || v4Overlay.height !== ch) {
      v4Overlay.width = cw;
      v4Overlay.height = ch;
    }
    const ctx = v4Overlay.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const th = resolveTheme(PALETTE_ID, mapState.mode);
    const pitch = ctrl.map.getPitch();
    const pitchFrac = Math.max(0, Math.min(1, pitch / 56));

    if (mapState.modeKey === 'tracking') {
      const sample = samplePolyline(ctrl.route, mapState.trackDist);
      const pStart = ctrl.map.project(defaultShopPt);
      const pEnd = ctrl.map.project(defaultCustPt);
      const pRider = ctrl.map.project(sample.pt);
      const riderPx = RIDER_OVERVIEW_PX + (RIDER_FOLLOW_PX - RIDER_OVERVIEW_PX) * pitchFrac;
      const safeBottom = rect.height - mapState.safePad.bottom + 8;

      // Purchase diamond
      if (pStart.x > -40 && pStart.x < rect.width + 40 && pStart.y > -40 && pStart.y < safeBottom) {
        drawPurchaseDiamond(ctx, pStart.x, pStart.y, th);
        if (pitch < 15 && pStart.y < safeBottom - 28) {
          drawMapLabel(ctx, pStart.x, pStart.y + 22, 'محل الشراء', th, false);
        }
      }

      // Customer circle
      if (pEnd.x > -40 && pEnd.x < rect.width + 40 && pEnd.y > -40 && pEnd.y < safeBottom) {
        drawCustomerCircle(ctx, pEnd.x, pEnd.y, th);
        if (pEnd.y > 40 && pEnd.y < safeBottom - 18) {
          drawMapLabel(ctx, pEnd.x, pEnd.y - 22, 'البيت', th, true);
        }
      }

      // 3D rider strictly 64px in follow, 40px in overview
      drawRiderSprite(ctx, pRider.x, pRider.y, mapState.trackHeading, pitch, riderPx, th, sample.pt);
      return;
    }

    if (mapState.modeKey === 'offer') {
      const ord = orders[0];
      const couriers = getCouriersForOrder(ord.id);
      const kareem = couriers[0];

      drawPlannedSecondLeg(ctx, ord.route.pts, th);

      const pCourier = ctrl.map.project(kareem.pt);
      const pShop = ctrl.map.project(ord.shopPt);
      const pCust = ctrl.map.project(ord.custPt);

      drawPurchaseDiamond(ctx, pShop.x, pShop.y, th);
      drawCustomerCircle(ctx, pCust.x, pCust.y, th);
      drawRiderSprite(ctx, pCourier.x, pCourier.y, kareem.heading, 0, RIDER_OVERVIEW_PX, th);

      const obstacles = [
        { x: pShop.x - 14, y: pShop.y - 14, w: 28, h: 28 },
        { x: pCust.x - 14, y: pCust.y - 14, w: 28, h: 28 },
        { x: pCourier.x - 22, y: pCourier.y - 22, w: 44, h: 44 },
      ];
      const [sx, sy] = placeLabel(ctx, pShop.x, pShop.y, 'محل الشراء', 14, obstacles, rect);
      obstacles.push(drawMapLabel(ctx, sx, sy, 'محل الشراء', th, false));
      const [cx, cy] = placeLabel(ctx, pCust.x, pCust.y, 'الزبون', 14, obstacles, rect);
      drawMapLabel(ctx, cx, cy, 'الزبون', th, true);
      return;
    }

    if (mapState.modeKey === 'dashboard') {
      const ord = orders.find((o) => o.id === mapState.dashOrderId) || orders[0];
      const couriers = getCouriersForOrder(ord.id);

      drawPlannedSecondLeg(ctx, ord.route.pts, th);

      const pShop = ctrl.map.project(ord.shopPt);
      const pCust = ctrl.map.project(ord.custPt);
      drawPurchaseDiamond(ctx, pShop.x, pShop.y, th);
      drawCustomerCircle(ctx, pCust.x, pCust.y, th);

      const projected = couriers.map((c) => ({
        c,
        p: ctrl.map.project(c.pt),
        active: c.id === mapState.dashCourierId,
      }));

      for (const { c, p } of projected) {
        drawRiderSprite(ctx, p.x, p.y, c.heading, 0, RIDER_OVERVIEW_PX, th);
      }

      const obstacles = [
        { x: pShop.x - 16, y: pShop.y - 16, w: 32, h: 32 },
        { x: pCust.x - 16, y: pCust.y - 16, w: 32, h: 32 },
        ...projected.map(({ p }) => ({ x: p.x - 22, y: p.y - 22, w: 44, h: 44 })),
      ];

      const [sx, sy] = placeLabel(ctx, pShop.x, pShop.y, ord.place, 14, obstacles, rect);
      obstacles.push(drawMapLabel(ctx, sx, sy, ord.place, th, false));

      const [cx, cy] = placeLabel(ctx, pCust.x, pCust.y, ord.name, 14, obstacles, rect);
      obstacles.push(drawMapLabel(ctx, cx, cy, ord.name, th, true));

      for (const { c, p, active } of projected) {
        const [lx, ly] = placeLabel(ctx, p.x, p.y, c.name, 22, obstacles, rect);
        obstacles.push(drawMapLabel(ctx, lx, ly, c.name, th, active));
      }
    }
  }

  ctrl.map.on('render', renderOverlay);

  function updateTrackingRoute() {
    if (!ctrl.state.styleReady || mapState.modeKey !== 'tracking') return;
    const done = slicePolyline(ctrl.route, 0, mapState.trackDist);
    const ahead = slicePolyline(ctrl.route, mapState.trackDist, ctrl.route.total);
    setGeoSource('route-done', done);
    setGeoSource('route-ahead', ahead);
    setGeoSource('route-pulse', []);
  }

  function applyTrackingCamera(easeMs = 0) {
    const rect = glDiv.getBoundingClientRect();
    const w = rect.width || 390;
    const h = rect.height || 844;
    const pad = mapState.safePad;
    const sample = samplePolyline(ctrl.route, mapState.trackDist);
    mapState.trackHeading = sampleSmoothHeading(ctrl.route, mapState.trackDist);

    let cam;
    if (mapState.trackView === 'overview') {
      const view = computeFitView(
        ctrl.route.pts,
        { width: w, height: h },
        { top: pad.top + 36, bottom: pad.bottom + 36, left: 40, right: 40 },
        14.3
      );
      cam = { center: view.center, zoom: view.zoom, pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } };
    } else {
      const targetBear = (mapState.trackHeading + 28) % 360;
      mapState.trackCamBearing = easeMs > 0 ? lerpAngle(mapState.trackCamBearing, targetBear, 0.25) : targetBear;
      const availH = Math.max(160, h - pad.top - pad.bottom);
      const aheadScale = Math.max(0.25, Math.min(1, (availH - 80) / 460));
      const aheadPt = samplePolyline(ctrl.route, Math.min(ctrl.route.total, mapState.trackDist + 62 * aheadScale)).pt;
      const center = [sample.pt[0] * 0.45 + aheadPt[0] * 0.55, sample.pt[1] * 0.45 + aheadPt[1] * 0.55];
      cam = { center, zoom: 16.65, pitch: 56, bearing: mapState.trackCamBearing, padding: pad };
    }

    if (easeMs > 0) {
      ctrl.map.easeTo({ ...cam, duration: easeMs, easing: (t) => 1 - Math.pow(1 - t, 3) });
    } else {
      ctrl.map.jumpTo(cam);
    }
    updateTrackingRoute();
    renderOverlay();
  }

  function updateOfferRoutes() {
    if (!ctrl.state.styleReady || mapState.modeKey !== 'offer') return;
    const couriers = getCouriersForOrder(orders[0].id);
    setGeoSource('route-done', []);
    setGeoSource('route-ahead', couriers[0].routeToShop.pts);
    setGeoSource('route-pulse', []);
    renderOverlay();
  }

  function updateDashboardRoutes() {
    if (!ctrl.state.styleReady || mapState.modeKey !== 'dashboard') return;
    const couriers = getCouriersForOrder(mapState.dashOrderId);
    const active = couriers.find((c) => c.id === mapState.dashCourierId) || couriers[0];
    setGeoSource('route-done', []);
    setGeoSource('route-ahead', active ? active.routeToShop.pts : []);
    setGeoSource('route-pulse', []);
    renderOverlay();
  }

  ctrl.map.on('style.load', () => {
    if (mapState.modeKey === 'tracking') updateTrackingRoute();
    else if (mapState.modeKey === 'offer') updateOfferRoutes();
    else if (mapState.modeKey === 'dashboard') updateDashboardRoutes();
    renderOverlay();
  });

  // Gentle live rider motion along the road when tracking is active
  let lastTick = performance.now();
  function tick(now) {
    const dt = Math.min(0.1, Math.max(0.001, (now - lastTick) / 1000));
    lastTick = now;
    if (mapState.modeKey === 'tracking' && mapState.trackPlaying) {
      mapState.trackDist += dt * 11; // ~40 km/h city scooter pace
      if (mapState.trackDist > ctrl.route.total * 0.88) {
        mapState.trackDist = ctrl.route.total * 0.25;
      }
      const sample = samplePolyline(ctrl.route, mapState.trackDist);
      const nextH = sampleSmoothHeading(ctrl.route, mapState.trackDist);
      mapState.trackHeading = lerpAngle(mapState.trackHeading, nextH, Math.min(1, dt * 5));
      if (mapState.trackView === 'follow') {
        const targetBear = (mapState.trackHeading + 28) % 360;
        mapState.trackCamBearing = lerpAngle(mapState.trackCamBearing, targetBear, Math.min(1, dt * 1.4));
        const rect = glDiv.getBoundingClientRect();
        const availH = Math.max(160, (rect.height || 844) - mapState.safePad.top - mapState.safePad.bottom);
        const aheadScale = Math.max(0.25, Math.min(1, (availH - 80) / 460));
        const aheadPt = samplePolyline(ctrl.route, Math.min(ctrl.route.total, mapState.trackDist + 62 * aheadScale)).pt;
        const center = [sample.pt[0] * 0.45 + aheadPt[0] * 0.55, sample.pt[1] * 0.45 + aheadPt[1] * 0.55];
        ctrl.map.jumpTo({ center, zoom: 16.65, pitch: 56, bearing: mapState.trackCamBearing, padding: mapState.safePad });
      }
      updateTrackingRoute();
      renderOverlay();
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  function mountInto(targetEl, modeKey, opts = {}) {
    mapState.modeKey = modeKey;
    if (opts.safePad) mapState.safePad = opts.safePad;
    if (targetEl && mapState.lastMountEl !== targetEl) {
      targetEl.appendChild(host);
      mapState.lastMountEl = targetEl;
    }
    ctrl.map.resize();

    if (modeKey === 'tracking') {
      mapState.trackPlaying = opts.play !== false;
      applyTrackingCamera(0);
    } else if (modeKey === 'offer') {
      mapState.trackPlaying = false;
      const ord = orders[0];
      const couriers = getCouriersForOrder(ord.id);
      const allPts = [...couriers[0].routeToShop.pts, ...ord.route.pts];
      const rect = glDiv.getBoundingClientRect();
      const view = computeFitView(allPts, rect.width > 0 ? rect : { width: 390, height: 300 }, { top: 42, bottom: 42, left: 44, right: 44 }, 14.1);
      ctrl.map.jumpTo({ center: view.center, zoom: view.zoom, pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
      updateOfferRoutes();
    } else if (modeKey === 'dashboard') {
      mapState.trackPlaying = false;
      fitDashboardView(0);
      updateDashboardRoutes();
    }
  }

  function fitDashboardView(easeMs = 260) {
    const ord = orders.find((o) => o.id === mapState.dashOrderId) || orders[0];
    const couriers = getCouriersForOrder(ord.id);
    const allPts = [...ord.route.pts, ...couriers.map((c) => c.pt)];
    const rect = glDiv.getBoundingClientRect();
    const view = computeFitView(allPts, rect.width > 0 ? rect : { width: 1056, height: 900 }, { top: 88, bottom: 72, left: 88, right: 88 }, 14.35);
    const cam = { center: view.center, zoom: view.zoom, pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } };
    if (easeMs > 0) ctrl.map.easeTo({ ...cam, duration: easeMs, easing: (t) => 1 - Math.pow(1 - t, 3) });
    else ctrl.map.jumpTo(cam);
  }

  function park() {
    mapState.trackPlaying = false;
    parking.appendChild(host);
    mapState.lastMountEl = parking;
  }

  function setMode(newMode) {
    mapState.mode = newMode;
    ctrl.setTheme(PALETTE_ID, newMode);
  }

  function setTrackingView(view, easeMs = 260) {
    mapState.trackView = view === 'overview' ? 'overview' : 'follow';
    if (mapState.modeKey === 'tracking') applyTrackingCamera(easeMs);
  }

  function setTrackingSafePad(safePad, easeMs = 240) {
    mapState.safePad = safePad;
    if (mapState.modeKey === 'tracking') applyTrackingCamera(easeMs);
  }

  function setTrackingPlaying(v) {
    mapState.trackPlaying = !!v;
  }

  function seekTrackingFraction(frac) {
    mapState.trackDist = Math.max(0.05, Math.min(0.95, frac)) * ctrl.route.total;
    if (mapState.modeKey === 'tracking') applyTrackingCamera(0);
  }

  function setDashboardSelection(orderId, courierId, easeMs = 240) {
    const orderChanged = orderId && orderId !== mapState.dashOrderId;
    if (orderId) mapState.dashOrderId = orderId;
    if (courierId) mapState.dashCourierId = courierId;
    if (mapState.modeKey === 'dashboard') {
      if (orderChanged) fitDashboardView(easeMs);
      updateDashboardRoutes();
    }
  }

  function waitReady() {
    return new Promise((resolve) => {
      const deadline = Date.now() + 4500;
      const check = () => {
        if ((ctrl.state.styleReady && ctrl.map.areTilesLoaded()) || Date.now() > deadline) return resolve();
        setTimeout(check, 60);
      };
      check();
    });
  }

  function getMetrics() {
    const pitch = ctrl.map.getPitch();
    const pitchFrac = Math.max(0, Math.min(1, pitch / 56));
    const riderPx = mapState.modeKey === 'tracking'
      ? Math.round(RIDER_OVERVIEW_PX + (RIDER_FOLLOW_PX - RIDER_OVERVIEW_PX) * pitchFrac)
      : RIDER_OVERVIEW_PX;
    return {
      modeKey: mapState.modeKey,
      trackView: mapState.trackView,
      pitch: Number(pitch.toFixed(1)),
      zoom: Number(ctrl.map.getZoom().toFixed(2)),
      riderPx,
    };
  }

  return {
    orders,
    getCouriersForOrder,
    mountInto,
    park,
    setMode,
    setTrackingView,
    setTrackingSafePad,
    setTrackingPlaying,
    seekTrackingFraction,
    setDashboardSelection,
    waitReady,
    getMetrics,
    resize() {
      ctrl.map.resize();
      renderOverlay();
    },
  };
}
