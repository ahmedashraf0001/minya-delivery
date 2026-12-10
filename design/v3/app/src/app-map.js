// Shared Map Adapter for design/v3/app.
// Reuses createMapController, createAtlasStore, smoothPolylineBounded & resolveTheme directly from design/v3/kit.
// Uses ONE MapLibre GL JS context moved seamlessly across map screens (req-where, tracking, courier-riding, dashboard).
import { resolveTheme, hexAlpha } from '../../kit/src/palettes.js';
import { createAtlasStore, createMapController } from '../../kit/src/map-controller.js';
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

  function drawCallout(ctx, sx, sy, text, th, offsetY = -24, accent = false) {
    ctx.save();
    ctx.font = '600 12px Alexandria, sans-serif';
    const tw = ctx.measureText(text).width;
    const pw = tw + 18;
    const ph = 26;
    const px = sx - pw / 2;
    const py = sy + offsetY - ph / 2;
    ctx.shadowColor = th.isNight ? 'rgba(0,0,0,0.55)' : 'rgba(6,24,28,0.18)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 2;
    drawRoundedPill(ctx, px, py, pw, ph, 8);
    ctx.fillStyle = accent ? th.ui.brand : th.ui.primaryBg;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = accent ? th.ui.onBrand : th.ui.primaryText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, sx, py + ph / 2 + 0.5);
    ctx.restore();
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
      // M2 continuous shot: purchase diamond + customer circle + seamless p0 rider settling at shop pin (u >= 0.76)
      kitOverlay.style.opacity = '0';
      const pStart = ctrl.map.project(shopMainPt);
      const pEnd = ctrl.map.project(custMainPt);
      drawDiamond(ctx, pStart.x, pStart.y, th);
      drawCallout(ctx, pStart.x, pStart.y, 'محل الشراء', th, 26);

      if (mapState.m2Progress >= 0.74) {
        const alpha = Math.min(1, (mapState.m2Progress - 0.74) / 0.16);
        const heading0 = ctrl.route.pts.length >= 2 ? bearingDeg(ctrl.route.pts[0], ctrl.route.pts[1]) : 0;
        const hIdx = Math.round(((heading0 % 360) + 360) % 360 / 5) % 72;
        const sh = atlasStore.getFrame({ paletteId: mapState.paletteId, mode: mapState.mode, pitchDeg: 0, leanIdx: 1, headingIdx: hIdx, shadowOnly: true, signalLost: false });
        const sp = atlasStore.getFrame({ paletteId: mapState.paletteId, mode: mapState.mode, pitchDeg: 0, leanIdx: 1, headingIdx: hIdx, shadowOnly: false, signalLost: false });
        const sz = 58;
        ctx.save();
        ctx.globalAlpha = alpha * 0.85;
        ctx.drawImage(sh, pStart.x - sz * 0.5, pStart.y - sz * 0.5, sz, sz);
        ctx.globalAlpha = alpha;
        ctx.drawImage(sp, pStart.x - sz * 0.5, pStart.y - sz * 0.5, sz, sz);
        ctx.restore();
      }
      if (mapState.m2Progress > 0.45) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, (mapState.m2Progress - 0.45) / 0.22);
        drawCustomerCircle(ctx, pEnd.x, pEnd.y, th);
        drawCallout(ctx, pEnd.x, pEnd.y, 'الزبون', th, -24);
        ctx.restore();
      }
      return;
    }

    // For 'where' and 'dashboard' we draw our own clean pins/couriers and hide the kit's single-rider overlay
    kitOverlay.style.opacity = '0';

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
      drawCallout(ctx, pShop.x, pShop.y, 'محل قطع غيار الترعة', th, 26);

      drawCustomerCircle(ctx, pCust.x, pCust.y, th);
      drawCallout(ctx, pCust.x, pCust.y, 'الزبون · سلمى', th, -24);

      // Draw all 3D couriers on Minya roads using kit's DPR-2 p0 atlas!
      for (const c of dashboardCouriers) {
        const p = ctrl.map.project(c.pt);
        const isActive = c.id === activeId;
        const size = isActive ? 68 : 54;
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
        ctx.drawImage(sh, p.x - size * 0.5, p.y - size * 0.5, size, size);
        ctx.globalAlpha = c.busy ? 0.65 : 1.0;
        ctx.drawImage(sp, p.x - size * 0.5, p.y - size * 0.5, size, size);
        ctx.restore();

        if (!c.busy) {
          drawCallout(ctx, p.x, p.y, c.name, th, -30, isActive);
        }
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
    // Order route (shop -> customer) shown subtly on route-done; hovered/assigned courier -> shop shown on route-ahead!
    setGeoSource('route-done', ctrl.route.pts);
    const activeId = mapState.dashAssignedCourierId || mapState.dashHoverCourierId;
    const c = dashboardCouriers.find((x) => x.id === activeId);
    setGeoSource('route-ahead', c ? c.routeToShop.pts : []);
    setGeoSource('route-pulse', []);
    renderCustomOverlay();
  }

  ctrl.map.on('style.load', () => {
    if (mapState.modeKey === 'dashboard') updateDashboardRoutes();
    else if (mapState.modeKey === 'where') {
      setGeoSource('route-done', []);
      setGeoSource('route-ahead', []);
      setGeoSource('route-pulse', []);
      renderCustomOverlay();
    }
  });

  function mountInto(targetEl, modeKey) {
    const alreadyMounted = targetEl && mapState.lastMountEl === targetEl && mapState.modeKey === modeKey;
    mapState.modeKey = modeKey;
    if (alreadyMounted) return;
    if (targetEl && mapState.lastMountEl !== targetEl) {
      targetEl.appendChild(host);
      mapState.lastMountEl = targetEl;
    }
    ctrl.setPlaying(false);
    ctrl.map.resize();

    if (modeKey === 'where') {
      const pt = mapState.whereChoice === 0 ? shopMainPt : shopAltPt;
      ctrl.map.jumpTo({ center: pt, zoom: 15.65, pitch: 0, bearing: 0 });
      setGeoSource('route-done', []);
      setGeoSource('route-ahead', []);
      setGeoSource('route-pulse', []);
      renderCustomOverlay();
    } else if (modeKey === 'tracking') {
      kitOverlay.style.opacity = '1';
      customOverlay.getContext('2d').clearRect(0, 0, customOverlay.width, customOverlay.height);
    } else if (modeKey === 'courier') {
      kitOverlay.style.opacity = '1';
      customOverlay.getContext('2d').clearRect(0, 0, customOverlay.width, customOverlay.height);
      ctrl.seekTo(21.5, true);
    } else if (modeKey === 'dashboard') {
      const center = [
        (shopMainPt[0] + custMainPt[0]) * 0.5,
        (shopMainPt[1] + custMainPt[1]) * 0.5,
      ];
      ctrl.map.jumpTo({ center, zoom: 14.55, pitch: 0, bearing: 0 });
      updateDashboardRoutes();
    }
  }

  // M2 map pullback + progressive route self-drawing
  function setM2Progress(u) {
    mapState.modeKey = 'm2';
    mapState.m2Progress = Math.max(0, Math.min(1, u));
    ctrl.setPlaying(false);

    const overviewCenter = [
      (shopMainPt[0] + custMainPt[0]) * 0.5,
      (shopMainPt[1] + custMainPt[1]) * 0.5,
    ];
    const pullP = u > 0.42 ? easeInOutCubic((u - 0.42) / 0.58) : 0;
    const center = [
      shopMainPt[0] + (overviewCenter[0] - shopMainPt[0]) * pullP,
      shopMainPt[1] + (overviewCenter[1] - shopMainPt[1]) * pullP,
    ];
    const zoom = 16.0 + (13.95 - 16.0) * pullP;
    const pitch = 38 * (1 - pullP);
    ctrl.map.jumpTo({ center, zoom, pitch, bearing: 0 });

    // Route draws itself progressively from shop -> customer as camera pulls out (u in 0.42..1.0)
    const drawP = u > 0.42 ? easeInOutCubic((u - 0.42) / 0.58) : 0;
    const ahead = drawP > 0.01 ? slicePolyline(ctrl.route, 0, drawP * ctrl.route.total) : [];
    setGeoSource('route-done', []);
    setGeoSource('route-ahead', ahead);
    setGeoSource('route-pulse', []);
    renderCustomOverlay();

    const pShop = ctrl.map.project(shopMainPt);
    const r = glDiv.getBoundingClientRect();
    return {
      x: r.width > 0 ? pShop.x / r.width : 0.5,
      y: r.height > 0 ? pShop.y / r.height : 0.65,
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
