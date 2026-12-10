// Shared Map Adapter for design/v3/app.
// Reuses createMapController, createAtlasStore, smoothPolylineBounded & resolveTheme directly from design/v3/kit.
// Uses ONE MapLibre GL JS context moved seamlessly across map screens (req-where, tracking, courier-riding, dashboard).
import { resolveTheme, mixHex, hexAlpha } from '../../kit/src/palettes.js';
import { createAtlasStore, createMapController, getSpriteSpec } from '../../kit/src/map-controller.js';
import { smoothPolylineBounded } from '../../kit/src/map-style.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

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

function easeInOutCubic(t) {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

// Lightweight road graph over kit's preparedOsm.layers.roads for real M7 courier-to-shop routes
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
    let best = main[0], bestD = Infinity;
    for (const id of main) {
      const d = distMeters(nodes[id], [lon, lat]);
      if (d < bestD) { bestD = d; best = id; }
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
          let s = i, l = (i << 1) + 1, r = l + 1;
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
        if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u; push(e.to, nd); }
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
  let lo = 0, hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid - 1;
  }
  const segLen = Math.max(0.001, cum[lo + 1] - cum[lo]);
  const f = (d - cum[lo]) / segLen;
  const a = pts[lo], b = pts[lo + 1];
  return {
    pt: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f],
    heading: bearingDeg(a, b),
  };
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

export function createAppMap({ maplibregl, osmData, atlasIndex, paletteId = 'nile', mode = 'day' }) {
  const host = document.createElement('div');
  host.className = 'shared-map-host';
  const glDiv = document.createElement('div');
  glDiv.className = 'shared-map-gl';
  const kitOverlay = document.createElement('canvas');
  kitOverlay.className = 'shared-map-overlay';
  const customOverlay = document.createElement('canvas');
  customOverlay.className = 'shared-map-custom-overlay';
  const attr = document.createElement('div');
  attr.className = 'osm-attr';
  attr.textContent = '© OpenStreetMap contributors';
  host.append(glDiv, kitOverlay, customOverlay, attr);

  // Mount temporarily offscreen inside body so MapLibre initializes immediately
  const parking = document.createElement('div');
  parking.className = 'map-parking';
  parking.appendChild(host);
  document.body.appendChild(parking);

  const atlasStore = createAtlasStore(atlasIndex);
  const ctrl = createMapController({
    container: glDiv,
    overlayCanvas: kitOverlay,
    maplibregl,
    osmData,
    atlasStore,
    paletteId,
    mode,
    styleTransform(style) {
      // Merge the 10 static OSM GeoJSON sources into ONE unified source ('static-osm') with a `_src` tag
      // so MapLibre maintains 1 tile cache instead of 10 (10x fewer coveringTiles/receive/GC stalls during M3!),
      // while preserving 100% identical layers, filters, paints, layouts, and Arabic SDF labels.
      const DYNAMIC_SOURCES = new Set(['route-done', 'route-ahead', 'route-pulse']);
      const mergedFeatures = [];
      const staticSourceIds = new Set();

      for (const [srcId, src] of Object.entries(style.sources || {})) {
        if (!src || src.type !== 'geojson') continue;
        if (DYNAMIC_SOURCES.has(srcId)) {
          // Single-polyline route has ~60 pts: maxzoom 13 keeps diagonal curves razor-smooth with negligible cost
          src.maxzoom = 13;
          src.buffer = 32;
          src.tolerance = 0.12;
          continue;
        }
        staticSourceIds.add(srcId);
        const feats = src.data?.features || [];
        for (const f of feats) {
          // P1: Culverts on lanes (residential/service) are not drawn as bridges
          if (srcId === 'bridges') {
            const cls = f.properties?.cls;
            if (cls !== 'primary' && cls !== 'secondary' && cls !== 'tertiary') continue;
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

      const optimizedLayers = [];
      for (const layer of style.layers || []) {
        if (layer.source && staticSourceIds.has(layer.source)) {
          const origSrc = layer.source;
          layer.source = 'static-osm';
          const tagExpr = ['==', ['get', '_src'], origSrc];
          if (!layer.filter) {
            layer.filter = tagExpr;
          } else if (Array.isArray(layer.filter) && layer.filter[0] === 'all') {
            layer.filter = ['all', tagExpr, ...layer.filter.slice(1)];
          } else {
            layer.filter = ['all', tagExpr, layer.filter];
          }
          // Fold outline-only layers into native WebGL fill-outline-color (identical look, halves building/park draw calls)
          if (layer.id === 'buildings-outline' || layer.id === 'parks-outline' || layer.id === 'town-footprint-edge') {
            const parentId =
              layer.id === 'buildings-outline'
                ? 'buildings-fill'
                : layer.id === 'parks-outline'
                  ? 'parks-fill'
                  : 'town-footprint-fill';
            const parent = optimizedLayers.find((l) => l.id === parentId);
            if (parent && parent.paint && layer.paint && layer.paint['line-color']) {
              parent.paint['fill-outline-color'] = layer.paint['line-color'];
            }
            continue;
          }
          // P1: Culverts on lanes are not drawn; street & main bridges keep their own road-class colour, width & casing
          if (layer.id === 'bridges-lane-casing' || layer.id === 'bridges-lane-fill') {
            continue;
          }
          // Trim redundant dense collision placements along short lanes while keeping main road names as in the kit (P2)
          if (layer.id === 'road-labels-local' && layer.layout) {
            layer.layout['symbol-spacing'] = 500;
            layer.minzoom = 16.4;
            if (layer.paint) {
              layer.paint['text-opacity'] = ['interpolate', ['linear'], ['zoom'], 16.4, 0.0, 16.7, 0.92];
            }
          }
          if (layer.id === 'poi-landmarks') {
            layer.minzoom = 16.2;
            if (layer.paint) {
              layer.paint['icon-opacity'] = ['interpolate', ['linear'], ['zoom'], 16.2, 0.0, 16.6, 1.0];
              layer.paint['text-opacity'] = ['interpolate', ['linear'], ['zoom'], 16.3, 0.0, 16.7, 0.92];
            }
          }
        }
        optimizedLayers.push(layer);
      }
      style.layers = optimizedLayers;
      return style;
    },
  });
  ctrl.setPlaying(false);

  const graph = buildGraph(ctrl.preparedOsm.layers.roads);

  // Real snapped points in Minya al-Qamh for Dashboard orders & 3 best couriers
  const shopMainPt = ctrl.route.pts[0];
  const shopAltNode = graph.snap(31.3442, 30.5112);
  const shopAltPt = graph.nodes[shopAltNode];
  const custMainPt = ctrl.route.pts[ctrl.route.pts.length - 1];

  const dashboardCouriers = [
    { id: 'kareem', name: 'كريم', node: graph.snap(31.3464, 30.5092), cash: '450 ج.م', busy: false },
    { id: 'mostafa', name: 'مصطفى', node: graph.snap(31.3438, 30.5096), cash: '320 ج.م', busy: false },
    { id: 'ahmed', name: 'أحمد', node: graph.snap(31.3495, 30.5112), cash: '260 ج.م', busy: false },
    { id: 'youssef', name: 'يوسف', node: graph.snap(31.3418, 30.5162), cash: '180 ج.م', busy: true },
    { id: 'mahmoud', name: 'محمود', node: graph.snap(31.3536, 30.5184), cash: '290 ج.م', busy: true },
  ];
  const shopNode = graph.snap(shopMainPt[0], shopMainPt[1]);
  for (const c of dashboardCouriers) {
    c.pt = graph.nodes[c.node];
    c.routeToShop = graph.shortestPath(c.node, shopNode);
    c.distM = Math.max(95, Math.round(c.routeToShop.total));
    c.heading = c.routeToShop.pts.length >= 2 ? bearingDeg(c.routeToShop.pts[0], c.routeToShop.pts[1]) : 35;
  }
  // Keep free couriers sorted nearest-first so the 3 best couriers are genuinely ordered by real road distance!
  dashboardCouriers.sort((a, b) => Number(a.busy) - Number(b.busy) || a.distM - b.distM);

  const mapState = {
    modeKey: 'tracking', // 'tracking' | 'm2' | 'where' | 'courier' | 'dashboard'
    paletteId,
    mode,
    whereChoice: 0, // 0 = main shop, 1 = nearby
    dashHoverCourierId: 'kareem',
    dashAssignedCourierId: null,
    dashPulseU: -1, // 0..1 while M7 pulse travels along courier->shop route
    m2Progress: 1,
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

  function drawRoundedPill(ctx, x, y, w, h, r) {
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

  function drawCalloutAt(ctx, cx, cy, text, th, accent = false, muted = false) {
    ctx.save();
    ctx.font = '600 12px Alexandria, sans-serif';
    const tw = ctx.measureText(text).width;
    const pw = tw + 18;
    const ph = 26;
    const px = cx - pw / 2;
    const py = cy - ph / 2;
    ctx.shadowColor = th.isNight ? 'rgba(0,0,0,0.55)' : 'rgba(6,24,28,0.18)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    drawRoundedPill(ctx, px, py, pw, ph, 8);
    if (muted) {
      ctx.fillStyle = th.isNight
        ? mixHex(th.tokens.deep, th.tokens.ground, 0.34)
        : mixHex(th.tokens.deep, th.tokens.ground, 0.56);
    } else {
      ctx.fillStyle = accent ? th.ui.brand : th.ui.primaryBg;
    }
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = muted
      ? (th.isNight ? th.tokens.ground : th.tokens.surface)
      : (accent ? th.ui.onBrand : th.ui.primaryText);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, py + ph / 2 + 0.5);
    ctx.restore();
    return { x: px, y: py, w: pw, h: ph };
  }

  function drawCallout(ctx, sx, sy, text, th, offsetY = -24, accent = false, muted = false) {
    return drawCalloutAt(ctx, sx, sy + offsetY, text, th, accent, muted);
  }

  function rectOverlapArea(a, b, pad = 4) {
    const ox = Math.min(a.x + a.w + pad, b.x + b.w + pad) - Math.max(a.x - pad, b.x - pad);
    const oy = Math.min(a.y + a.h + pad, b.y + b.h + pad) - Math.max(a.y - pad, b.y - pad);
    return ox > 0 && oy > 0 ? ox * oy : 0;
  }

  function placeCalloutFreeSide(ctx, sx, sy, text, halfSprite, obstacles, bounds) {
    ctx.save();
    ctx.font = '600 12px Alexandria, sans-serif';
    const pw = ctx.measureText(text).width + 18;
    const ph = 26;
    ctx.restore();

    const gap = 8;
    const dxSide = halfSprite + pw / 2 + gap;
    const dyVert = halfSprite + ph / 2 + gap;
    const candidates = [
      [sx + dxSide, sy],
      [sx - dxSide, sy],
      [sx, sy + dyVert],
      [sx, sy - dyVert],
      [sx + dxSide - 4, sy + halfSprite * 0.72],
      [sx - dxSide + 4, sy + halfSprite * 0.72],
      [sx + dxSide - 4, sy - halfSprite * 0.72],
      [sx - dxSide + 4, sy - halfSprite * 0.72],
    ];

    let best = candidates[0];
    let bestScore = Infinity;
    const margin = 10;
    for (const [cx, cy] of candidates) {
      const rect = { x: cx - pw / 2, y: cy - ph / 2, w: pw, h: ph };
      let score = 0;
      if (rect.x < margin) score += (margin - rect.x) * 200;
      if (rect.y < margin) score += (margin - rect.y) * 200;
      if (rect.x + rect.w > bounds.width - margin) score += (rect.x + rect.w - (bounds.width - margin)) * 200;
      if (rect.y + rect.h > bounds.height - margin) score += (rect.y + rect.h - (bounds.height - margin)) * 200;
      for (const obs of obstacles) {
        score += rectOverlapArea(rect, obs, 4);
      }
      if (score < bestScore) {
        bestScore = score;
        best = [cx, cy];
        if (score === 0) break;
      }
    }
    return best;
  }

  const townPlaces = (osmData.layers.places?.features || []).filter((f) => f.properties?.kind === 'town');

  function drawPlannedSecondLeg(ctx, pts, th) {
    if (!pts || pts.length < 2) return;
    ctx.save();
    ctx.beginPath();
    pts.forEach((pt, idx) => {
      const sp = ctrl.map.project(pt);
      if (idx === 0) ctx.moveTo(sp.x, sp.y);
      else ctx.lineTo(sp.x, sp.y);
    });
    // Crisp quiet casing behind thin dashed support line so it reads cleanly as a planned second leg (never a travelled grey road)
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash([8, 8]);
    ctx.strokeStyle = hexAlpha(th.isNight ? th.tokens.deep : th.tokens.surface, 0.85);
    ctx.lineWidth = 5.4;
    ctx.stroke();

    ctx.strokeStyle = th.tokens.support;
    ctx.lineWidth = 3.2;
    ctx.stroke();
    ctx.restore();
  }

  function computeFitView(points, rect, pad = { top: 36, bottom: 36, left: 36, right: 36 }, maxZoom = 14.6) {
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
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

  function drawDiamond(ctx, sx, sy, th) {
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(Math.PI / 4);
    ctx.shadowColor = 'rgba(0,0,0,0.28)';
    ctx.shadowBlur = 6;
    ctx.fillStyle = th.map.purchaseFill;
    ctx.strokeStyle = th.map.purchaseStroke;
    ctx.lineWidth = 2.6;
    ctx.fillRect(-8, -8, 16, 16);
    ctx.strokeRect(-8, -8, 16, 16);
    ctx.restore();
  }

  function drawCustomerCircle(ctx, sx, sy, th) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.28)';
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.arc(sx, sy, 9.5, 0, Math.PI * 2);
    ctx.fillStyle = th.map.customerFill;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = th.map.customerStroke;
    ctx.stroke();
    ctx.restore();
  }

  function renderCustomOverlay() {
    const rect = glDiv.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(rect.width * dpr);
    const ch = Math.round(rect.height * dpr);
    if (customOverlay.width !== cw || customOverlay.height !== ch) {
      customOverlay.width = cw;
      customOverlay.height = ch;
    }
    const ctx = customOverlay.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    if (mapState.modeKey === 'tracking' || mapState.modeKey === 'courier') {
      kitOverlay.style.opacity = '1';
      return;
    }

    const th = resolveTheme(mapState.paletteId, mapState.mode);

    if (mapState.modeKey === 'm2') {
      // A2: Zero transparency & zero ghosted cross-fade!
      // 3D bike owns frames u < 0.90; exact single-frame swap onto crisp p0 sprite at u >= 0.90!
      kitOverlay.style.opacity = '0';
      const pStart = ctrl.map.project(shopMainPt);
      const pEnd = ctrl.map.project(custMainPt);
      drawDiamond(ctx, pStart.x, pStart.y, th);
      drawCallout(ctx, pStart.x, pStart.y, 'محل الشراء', th, 24);

      if (mapState.m2Progress >= 0.90) {
        const spec0 = getSpriteSpec(0);
        const heading0 = ctrl.route.pts.length >= 2 ? bearingDeg(ctrl.route.pts[0], ctrl.route.pts[1]) : 0;
        const hIdx = Math.round(((heading0 % 360) + 360) % 360 / 5) % 72;
        const sh = atlasStore.getFrame({ paletteId: mapState.paletteId, mode: mapState.mode, pitchDeg: 0, leanIdx: 1, headingIdx: hIdx, shadowOnly: true, signalLost: false });
        const sp = atlasStore.getFrame({ paletteId: mapState.paletteId, mode: mapState.mode, pitchDeg: 0, leanIdx: 1, headingIdx: hIdx, shadowOnly: false, signalLost: false });
        const sz = spec0.riderPx;
        ctx.save();
        ctx.globalAlpha = th.isNight ? 0.92 : 0.88;
        ctx.drawImage(sh, pStart.x - sz * 0.5, pStart.y - sz * spec0.anchorY, sz, sz);
        ctx.globalAlpha = 1.0;
        ctx.drawImage(sp, pStart.x - sz * 0.5, pStart.y - sz * spec0.anchorY, sz, sz);
        ctx.restore();
      }
      if (mapState.m2Progress > 0.48) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, (mapState.m2Progress - 0.48) / 0.18);
        drawCustomerCircle(ctx, pEnd.x, pEnd.y, th);
        drawCallout(ctx, pEnd.x, pEnd.y, 'البيت', th, -24);
        ctx.restore();
      }
      return;
    }

    // For 'where', 'offer', and 'dashboard' we draw our own clean pins/couriers and hide the kit's single-rider overlay
    kitOverlay.style.opacity = '0';

    if (mapState.modeKey === 'offer') {
      // B1 & B5: Live trip map on Courier Offer — Courier -> Purchase Place -> Customer ("الزبون")
      drawPlannedSecondLeg(ctx, ctrl.route.pts, th);
      const kareem = dashboardCouriers.find((c) => c.id === 'kareem') || dashboardCouriers[0];
      const pCourier = ctrl.map.project(kareem.pt);
      const pShop = ctrl.map.project(shopMainPt);
      const pCust = ctrl.map.project(custMainPt);

      drawDiamond(ctx, pShop.x, pShop.y, th);
      const shopCalloutRect = drawCalloutAt(ctx, pShop.x + 56, pShop.y, 'محل الشراء', th, false, false);

      drawCustomerCircle(ctx, pCust.x, pCust.y, th);
      const custCalloutRect = drawCallout(ctx, pCust.x, pCust.y, 'الزبون', th, -22);

      const spec0 = getSpriteSpec(0);
      const hIdx = Math.round(((kareem.heading % 360) + 360) % 360 / 5) % 72;
      const sh = atlasStore.getFrame({ paletteId: mapState.paletteId, mode: mapState.mode, pitchDeg: 0, leanIdx: 1, headingIdx: hIdx, shadowOnly: true, signalLost: false });
      const sp = atlasStore.getFrame({ paletteId: mapState.paletteId, mode: mapState.mode, pitchDeg: 0, leanIdx: 1, headingIdx: hIdx, shadowOnly: false, signalLost: false });
      const sz = 56;
      ctx.save();
      ctx.globalAlpha = th.isNight ? 0.90 : 0.85;
      ctx.drawImage(sh, pCourier.x - sz * 0.5, pCourier.y - sz * spec0.anchorY, sz, sz);
      ctx.globalAlpha = 1.0;
      ctx.drawImage(sp, pCourier.x - sz * 0.5, pCourier.y - sz * spec0.anchorY, sz, sz);
      ctx.restore();
      const offerObstacles = [
        shopCalloutRect,
        custCalloutRect,
        { x: pShop.x - 14, y: pShop.y - 14, w: 28, h: 28 },
        { x: pCust.x - 14, y: pCust.y - 14, w: 28, h: 28 },
        { x: pCourier.x - sz * 0.42, y: pCourier.y - sz * 0.45, w: sz * 0.84, h: sz * 0.84 },
        ...townPlaces.map((f) => {
          const tp = ctrl.map.project(f.geometry.coordinates);
          return { x: tp.x - 56, y: tp.y - 17, w: 112, h: 34 };
        }),
      ];
      const [ocx, ocy] = placeCalloutFreeSide(ctx, pCourier.x, pCourier.y, 'موقعك', sz * 0.42, offerObstacles, rect);
      drawCalloutAt(ctx, ocx, ocy, 'موقعك', th, true, false);
      return;
    }

    if (mapState.modeKey === 'where') {
      const pt = mapState.whereChoice === 0 ? shopMainPt : shopAltPt;
      const label = mapState.whereChoice === 0 ? 'محل قطع غيار الترعة' : 'أقرب محل قطع غيار';
      const p = ctrl.map.project(pt);
      // Soft selection halo on road
      ctx.beginPath();
      ctx.arc(p.x, p.y, 22, 0, Math.PI * 2);
      ctx.fillStyle = hexAlpha(th.tokens.support, 0.20);
      ctx.fill();
      drawDiamond(ctx, p.x, p.y, th);
      drawCallout(ctx, p.x, p.y, label, th, -26);
      return;
    }

    if (mapState.modeKey === 'dashboard') {
      // B6: Draw planned second leg (shop -> customer) thin and dashed in `support` underneath pins & couriers
      drawPlannedSecondLeg(ctx, ctrl.route.pts, th);

      const pShop = ctrl.map.project(shopMainPt);
      const pCust = ctrl.map.project(custMainPt);

      // Highlight hovered/assigned courier route pulse on canvas for crisp readability
      const activeId = mapState.dashAssignedCourierId || mapState.dashHoverCourierId;
      const activeCourier = dashboardCouriers.find((c) => c.id === activeId);

      // Draw traveling light pulse bead along courier->shop route during M7 assign
      if (activeCourier && mapState.dashPulseU >= 0 && mapState.dashPulseU <= 1) {
        const u = mapState.dashPulseU;
        const r = activeCourier.routeToShop;
        const headD = u * r.total;
        const tailD = Math.max(0, headD - Math.min(180, r.total * 0.36));
        const seg = slicePolyline(r, tailD, headD);
        if (seg.length >= 2) {
          ctx.save();
          ctx.beginPath();
          seg.forEach((pt, idx) => {
            const sp = ctrl.map.project(pt);
            if (idx === 0) ctx.moveTo(sp.x, sp.y);
            else ctx.lineTo(sp.x, sp.y);
          });
          ctx.strokeStyle = hexAlpha(th.tokens.brand, 0.98);
          ctx.lineWidth = 11;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.shadowColor = th.tokens.brand;
          ctx.shadowBlur = 18;
          ctx.stroke();

          ctx.strokeStyle = th.tokens.surface;
          ctx.lineWidth = 4.5;
          ctx.stroke();

          const tip = ctrl.map.project(seg[seg.length - 1]);
          ctx.beginPath();
          ctx.arc(tip.x, tip.y, 11, 0, Math.PI * 2);
          ctx.fillStyle = th.tokens.surface;
          ctx.fill();
          ctx.lineWidth = 4;
          ctx.strokeStyle = th.tokens.brand;
          ctx.stroke();
          ctx.restore();
        }
        // Arrival flare at shop pin as pulse reaches the end
        if (u > 0.78) {
          const flare = (u - 0.78) / 0.22;
          ctx.save();
          ctx.beginPath();
          ctx.arc(pShop.x, pShop.y, 12 + flare * 28, 0, Math.PI * 2);
          ctx.strokeStyle = hexAlpha(th.tokens.brand, (1 - flare) * 0.9);
          ctx.lineWidth = 3;
          ctx.stroke();
          ctx.restore();
        }
      }

      // Pins: Purchase Diamond + Customer Circle ("الزبون")
      drawDiamond(ctx, pShop.x, pShop.y, th);
      const shopRect = drawCallout(ctx, pShop.x, pShop.y, 'محل قطع غيار الترعة', th, 26);

      drawCustomerCircle(ctx, pCust.x, pCust.y, th);
      const custRect = drawCallout(ctx, pCust.x, pCust.y, 'الزبون · سلمى', th, -24);

      const spec0 = getSpriteSpec(0);
      const projectedCouriers = dashboardCouriers.map((c) => {
        const p = ctrl.map.project(c.pt);
        const isActive = c.id === activeId;
        const size = isActive ? 68 : 54;
        return { c, p, isActive, size };
      });

      // Draw all 3D couriers first so labels never get covered by sprites
      for (const { c, p, isActive, size } of projectedCouriers) {
        const headingIdx = Math.round(((c.heading % 360) + 360) % 360 / 5) % 72;

        if (isActive) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(p.x, p.y, 26, 0, Math.PI * 2);
          ctx.fillStyle = hexAlpha(th.tokens.brand, 0.22);
          ctx.fill();
          ctx.strokeStyle = th.tokens.brand;
          ctx.lineWidth = 2.4;
          ctx.stroke();
          ctx.restore();
        }

        const sh = atlasStore.getFrame({ paletteId: mapState.paletteId, mode: mapState.mode, pitchDeg: 0, leanIdx: 1, headingIdx, shadowOnly: true, signalLost: false });
        const sp = atlasStore.getFrame({ paletteId: mapState.paletteId, mode: mapState.mode, pitchDeg: 0, leanIdx: 1, headingIdx, shadowOnly: false, signalLost: c.busy });
        ctx.save();
        ctx.globalAlpha = th.isNight ? 0.85 : 0.78;
        ctx.drawImage(sh, p.x - size * 0.5, p.y - size * spec0.anchorY, size, size);
        ctx.globalAlpha = c.busy ? 0.78 : 1.0;
        ctx.drawImage(sp, p.x - size * 0.5, p.y - size * spec0.anchorY, size, size);
        ctx.restore();
      }

      // P4: Place courier name tags on a free side so they never cover each other, any rider, pins, or town name
      const obstacles = [
        shopRect,
        custRect,
        { x: pShop.x - 16, y: pShop.y - 16, w: 32, h: 32 },
        { x: pCust.x - 16, y: pCust.y - 16, w: 32, h: 32 },
        ...townPlaces.map((f) => {
          const tp = ctrl.map.project(f.geometry.coordinates);
          return { x: tp.x - 58, y: tp.y - 18, w: 116, h: 36 };
        }),
        ...projectedCouriers.map(({ p, size }) => ({
          x: p.x - size * 0.44,
          y: p.y - size * 0.48,
          w: size * 0.88,
          h: size * 0.88,
        })),
      ];

      for (const { c, p, isActive, size } of projectedCouriers) {
        const label = c.busy ? `${c.name} · مشغول` : c.name;
        const [cx, cy] = placeCalloutFreeSide(ctx, p.x, p.y, label, size * 0.44, obstacles, rect);
        const placedRect = drawCalloutAt(ctx, cx, cy, label, th, !c.busy && isActive, c.busy);
        obstacles.push(placedRect);
      }
    }
  }

  ctrl.map.on('render', () => {
    if (mapState.modeKey !== 'tracking' && mapState.modeKey !== 'courier') {
      renderCustomOverlay();
    }
  });

  function updateDashboardRoutes() {
    if (!ctrl.state.styleReady || mapState.modeKey !== 'dashboard') return;
    // B6: Never draw shop->customer as grey travelled route-done!
    // Planned second leg is drawn thin & dashed in `support` on customOverlay; hovered/assigned courier->shop is route-ahead.
    setGeoSource('route-done', []);
    const activeId = mapState.dashAssignedCourierId || mapState.dashHoverCourierId;
    const c = dashboardCouriers.find((x) => x.id === activeId);
    setGeoSource('route-ahead', c ? c.routeToShop.pts : []);
    setGeoSource('route-pulse', []);
    renderCustomOverlay();
  }

  function updateOfferRoutes() {
    if (!ctrl.state.styleReady || mapState.modeKey !== 'offer') return;
    const kareem = dashboardCouriers.find((c) => c.id === 'kareem') || dashboardCouriers[0];
    setGeoSource('route-done', []);
    setGeoSource('route-ahead', kareem ? kareem.routeToShop.pts : []);
    setGeoSource('route-pulse', []);
    renderCustomOverlay();
  }

  ctrl.map.on('style.load', () => {
    if (mapState.modeKey === 'dashboard') updateDashboardRoutes();
    else if (mapState.modeKey === 'offer') updateOfferRoutes();
    else if (mapState.modeKey === 'where') {
      setGeoSource('route-done', []);
      setGeoSource('route-ahead', []);
      setGeoSource('route-pulse', []);
      renderCustomOverlay();
    }
  });

  function mountInto(targetEl, modeKey, safePad = null) {
    const alreadyMounted = targetEl && mapState.lastMountEl === targetEl && mapState.modeKey === modeKey;
    mapState.modeKey = modeKey;
    if (safePad) ctrl.setSafePadding(safePad);
    if (alreadyMounted) {
      if (modeKey === 'offer') updateOfferRoutes();
      return;
    }
    if (targetEl && mapState.lastMountEl !== targetEl) {
      targetEl.appendChild(host);
      mapState.lastMountEl = targetEl;
    }
    ctrl.setPlaying(false);
    ctrl.resize();

    if (modeKey === 'where') {
      ctrl.setSafePadding({ top: 0, bottom: 0, left: 0, right: 0 });
      const pt = mapState.whereChoice === 0 ? shopMainPt : shopAltPt;
      ctrl.map.jumpTo({ center: pt, zoom: 15.65, pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
      setGeoSource('route-done', []);
      setGeoSource('route-ahead', []);
      setGeoSource('route-pulse', []);
      renderCustomOverlay();
    } else if (modeKey === 'offer') {
      ctrl.setCustomerLabel('الزبون');
      const kareem = dashboardCouriers.find((c) => c.id === 'kareem') || dashboardCouriers[0];
      const allPts = [...(kareem?.routeToShop?.pts || []), ...ctrl.route.pts];
      const rect = glDiv.getBoundingClientRect();
      const view = computeFitView(allPts, rect.width > 0 ? rect : { width: 358, height: 220 }, { top: 44, bottom: 58, left: 42, right: 42 }, 14.3);
      ctrl.map.jumpTo({ center: view.center, zoom: view.zoom, pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
      updateOfferRoutes();
    } else if (modeKey === 'tracking') {
      ctrl.setCustomerLabel('البيت');
      kitOverlay.style.opacity = '1';
      customOverlay.getContext('2d').clearRect(0, 0, customOverlay.width, customOverlay.height);
    } else if (modeKey === 'courier') {
      ctrl.setCustomerLabel('الزبون');
      kitOverlay.style.opacity = '1';
      customOverlay.getContext('2d').clearRect(0, 0, customOverlay.width, customOverlay.height);
      ctrl.seekTo(21.5, true);
    } else if (modeKey === 'dashboard') {
      ctrl.setCustomerLabel('الزبون');
      const best3 = dashboardCouriers.filter((c) => !c.busy).slice(0, 3);
      const allPts = [...ctrl.route.pts, ...best3.map((c) => c.pt)];
      const rect = glDiv.getBoundingClientRect();
      const view = computeFitView(allPts, rect.width > 0 ? rect : { width: 980, height: 850 }, { top: 72, bottom: 72, left: 96, right: 96 }, 14.55);
      ctrl.map.jumpTo({ center: view.center, zoom: view.zoom, pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
      updateDashboardRoutes();
    }
  }

  // M2 map pullback + progressive route self-drawing (A2 + A4 safe padding!)
  function setM2Progress(u, safePad = { top: 84, bottom: 240, left: 24, right: 24 }) {
    mapState.modeKey = 'm2';
    mapState.m2Progress = Math.max(0, Math.min(1, u));
    ctrl.setPlaying(false);
    ctrl.setCustomerLabel('البيت');
    ctrl.setSafePadding(safePad);

    const overviewCenter = ctrl.overviewCenter;
    const overviewZoom = ctrl.computeOverviewZoom(safePad);
    const pullP = u > 0.42 ? easeInOutCubic(Math.min(1, (u - 0.42) / 0.48)) : 0;
    const center = [
      shopMainPt[0] + (overviewCenter[0] - shopMainPt[0]) * pullP,
      shopMainPt[1] + (overviewCenter[1] - shopMainPt[1]) * pullP,
    ];
    const zoom = 16.0 + (overviewZoom - 16.0) * pullP;
    const pitch = 38 * (1 - pullP);
    ctrl.map.jumpTo({ center, zoom, pitch, bearing: 0, padding: safePad });

    // Route draws itself progressively from shop -> customer as camera pulls out (u in 0.42..1.0)
    const drawP = u > 0.42 ? easeInOutCubic((u - 0.42) / 0.58) : 0;
    const ahead = drawP > 0.01 ? slicePolyline(ctrl.route, 0, drawP * ctrl.route.total) : [];
    setGeoSource('route-done', []);
    setGeoSource('route-ahead', ahead);
    setGeoSource('route-pulse', []);
    renderCustomOverlay();

    const pShop = ctrl.map.project(shopMainPt);
    const r = glDiv.getBoundingClientRect();
    const headingDeg = ctrl.route.pts.length >= 2 ? bearingDeg(ctrl.route.pts[0], ctrl.route.pts[1]) : 0;
    return {
      px: pShop.x,
      py: pShop.y,
      headingDeg,
      w: r.width || 390,
      h: r.height || 844,
      safeTop: safePad.top,
      safeBottom: (r.height || 844) - safePad.bottom,
    };
  }

  function park() {
    ctrl.setPlaying(false);
    parking.appendChild(host);
    mapState.lastMountEl = parking;
  }

  function setTheme(newPal, newMode) {
    mapState.paletteId = newPal;
    mapState.mode = newMode;
    ctrl.setTheme(newPal, newMode);
  }

  function setWhereChoice(idx) {
    mapState.whereChoice = idx;
    if (mapState.modeKey === 'where') {
      const pt = idx === 0 ? shopMainPt : shopAltPt;
      ctrl.map.easeTo({ center: pt, zoom: 15.65, duration: 220 });
      renderCustomOverlay();
    }
  }

  function setDashboardHover(courierId) {
    mapState.dashHoverCourierId = courierId;
    if (mapState.modeKey === 'dashboard') updateDashboardRoutes();
  }

  function setDashboardAssigned(courierId, pulseU = -1) {
    mapState.dashAssignedCourierId = courierId;
    mapState.dashPulseU = pulseU;
    if (mapState.modeKey === 'dashboard') updateDashboardRoutes();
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

  return {
    ctrl,
    dashboardCouriers,
    mountInto,
    park,
    setTheme,
    setWhereChoice,
    setDashboardHover,
    setDashboardAssigned,
    setM2Progress,
    waitReady,
    resize() {
      ctrl.resize();
      renderCustomOverlay();
    },
  };
}
