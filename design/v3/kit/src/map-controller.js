// MapLibre GL JS Map Controller:
// - Builds real Dijkstra route on Minya al-Qamh OSM road network (with >= 2 real turns)
// - 60-second choreographed loop: overview -> flight in -> follow (2+ real turns) -> signal lost -> back -> arrival
// - Position interpolation over real 5s GPS samples along the road with corner easing
// - Smooth non-nervous look-ahead follow camera (pitch to 58°, smooth bearing)
// - Renders the 3D rider WebP atlas frame for (heading - bearing), pitch (0/50 crossfade), curvature lean,
//   separate shadow layer, constant screen size (44px overview -> 72px follow), night headlight cone on road,
//   purchase diamond, customer circle, signal-lost dashed ring, and traveling route light pulse.
import { resolveTheme, hexAlpha } from './palettes.js';
import { buildMapStyle, createPoiIconImageData } from './map-style.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const LOOP_DURATION_S = 60;

// ---------- Geo & Road Graph Routing ----------

function metersPerDeg(lat) {
  return {
    mLat: 111132,
    mLon: 111320 * Math.cos(lat * DEG2RAD),
  };
}

function distMeters(a, b) {
  const { mLat, mLon } = metersPerDeg((a[1] + b[1]) * 0.5);
  return Math.hypot((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat);
}

function bearingDeg(a, b) {
  const { mLat, mLon } = metersPerDeg((a[1] + b[1]) * 0.5);
  const dx = (b[0] - a[0]) * mLon;
  const dy = (b[1] - a[1]) * mLat;
  // Bearing 0 = North (+dy), 90 = East (+dx), CW
  return ((Math.atan2(dx, dy) * RAD2DEG) % 360 + 360) % 360;
}

function offsetLonLat(pt, bearingDegrees, distM) {
  const { mLat, mLon } = metersPerDeg(pt[1]);
  const rad = bearingDegrees * DEG2RAD;
  return [pt[0] + (Math.sin(rad) * distM) / mLon, pt[1] + (Math.cos(rad) * distM) / mLat];
}

function shortestAngleDiff(fromDeg, toDeg) {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}

function lerpAngleDeg(a, b, t) {
  return ((a + shortestAngleDiff(a, b) * t) % 360 + 360) % 360;
}

function easeInOutCubic(t) {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function buildRoadGraph(roadsFc) {
  const nodes = [];
  const adj = [];
  const keyMap = new Map();
  const keyOf = (lon, lat) => `${Math.round(lon * 1e5)},${Math.round(lat * 1e5)}`;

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

  const weightMul = { primary: 0.85, secondary: 0.90, tertiary: 0.94, residential: 1.0, service: 1.3 };

  for (const f of roadsFc.features) {
    const coords = f.geometry.coordinates;
    const mul = weightMul[f.properties?.cls] || 1.0;
    for (let i = 0; i < coords.length - 1; i++) {
      const a = getId(coords[i][0], coords[i][1]);
      const b = getId(coords[i + 1][0], coords[i + 1][1]);
      if (a === b) continue;
      const d = distMeters(nodes[a], nodes[b]);
      if (d < 0.2) continue;
      adj[a].push({ to: b, d, w: d * mul });
      adj[b].push({ to: a, d, w: d * mul });
    }
  }

  // Find largest connected component
  const vis = new Uint8Array(nodes.length);
  let mainComp = [];
  for (let i = 0; i < nodes.length; i++) {
    if (vis[i]) continue;
    const comp = [];
    const stack = [i];
    vis[i] = 1;
    while (stack.length) {
      const u = stack.pop();
      comp.push(u);
      for (const e of adj[u]) {
        if (!vis[e.to]) {
          vis[e.to] = 1;
          stack.push(e.to);
        }
      }
    }
    if (comp.length > mainComp.length) mainComp = comp;
  }

  function snap(lon, lat) {
    let best = mainComp[0];
    let bestD = Infinity;
    for (const id of mainComp) {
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
    const heap = [];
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

    dist[startId] = 0;
    push(startId, 0);
    while (heap.length) {
      const [u, du] = pop();
      if (du > dist[u]) continue;
      if (u === endId) break;
      for (const e of adj[u]) {
        const nd = du + e.w;
        if (nd < dist[e.to]) {
          dist[e.to] = nd;
          prev[e.to] = u;
          push(e.to, nd);
        }
      }
    }

    const pathIds = [];
    let cur = endId;
    while (cur !== -1) {
      pathIds.push(cur);
      if (cur === startId) break;
      cur = prev[cur];
    }
    pathIds.reverse();
    const pts = pathIds.map((id) => nodes[id]);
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

function sampleRoute(route, dMeters) {
  const { pts, cum, total } = route;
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
  const lon = a[0] + (b[0] - a[0]) * f;
  const lat = a[1] + (b[1] - a[1]) * f;
  return { pt: [lon, lat], heading: bearingDeg(a, b), segIdx: lo, d };
}

function sliceRoute(route, fromDist, toDist) {
  const start = Math.max(0, Math.min(route.total, fromDist));
  const end = Math.max(start, Math.min(route.total, toDist));
  if (end - start < 0.5) return [];
  const out = [sampleRoute(route, start).pt];
  for (let i = 1; i < route.pts.length - 1; i++) {
    if (route.cum[i] > start && route.cum[i] < end) out.push(route.pts[i]);
  }
  out.push(sampleRoute(route, end).pt);
  return out;
}

// Compute smooth local road curvature (signed degrees per 28m) for realistic bike lean & corner easing
function computeCurvatureDeg(route, dMeters) {
  const sBack = sampleRoute(route, Math.max(0, dMeters - 16));
  const sAhead = sampleRoute(route, Math.min(route.total, dMeters + 16));
  return shortestAngleDiff(sBack.heading, sAhead.heading);
}

// Build realistic 5-second spaced GPS position samples along the road (with corner speed easing!)
function buildFiveSecondSamples(route, travelDurationS = 44) {
  // First compute a time-to-distance map where rider slows slightly into sharp corners
  const steps = 440;
  const dt = travelDurationS / steps;
  const rawSpeeds = [];
  let sumWeights = 0;
  for (let i = 0; i <= steps; i++) {
    const approxD = (i / steps) * route.total;
    const curv = Math.abs(computeCurvatureDeg(route, approxD));
    // Slow down gently to 0.58x through sharp 70-90° street corners
    const cornerFactor = 1 - Math.min(0.42, (curv / 85) * 0.42);
    rawSpeeds.push(cornerFactor);
    sumWeights += cornerFactor;
  }

  const distAtStep = [0];
  let acc = 0;
  for (let i = 1; i <= steps; i++) {
    acc += (rawSpeeds[i] / sumWeights) * route.total;
    distAtStep.push(Math.min(route.total, acc));
  }
  distAtStep[steps] = route.total;

  // Extract 5-second GPS sample points (every 5.0 s of active travel!)
  const samples = [];
  for (let t = 0; t <= travelDurationS; t += 5) {
    const idx = Math.min(steps, Math.round(t / dt));
    samples.push({ t, d: distAtStep[idx] });
  }
  if (samples[samples.length - 1].t < travelDurationS) {
    samples.push({ t: travelDurationS, d: route.total });
  }
  return samples;
}

// Interpolate between 5-second road samples with gentle easing around corners
function interpolateSampledDistance(samples, activeTimeS, route) {
  if (activeTimeS <= 0) return 0;
  const last = samples[samples.length - 1];
  if (activeTimeS >= last.t) return last.d;

  let i = 0;
  while (i < samples.length - 2 && samples[i + 1].t < activeTimeS) i++;
  const s0 = samples[i];
  const s1 = samples[i + 1];
  const f = (activeTimeS - s0.t) / Math.max(0.001, s1.t - s0.t);

  // Subtle corner easing inside the 5s window when curvature is high
  const midD = (s0.d + s1.d) * 0.5;
  const curv = Math.abs(computeCurvatureDeg(route, midD));
  const easeAmt = Math.min(0.35, curv / 140);
  const smoothF = f * (1 - easeAmt) + easeInOutCubic(f) * easeAmt;
  return s0.d + (s1.d - s0.d) * smoothF;
}

// ---------- Atlas Image Loader ----------

export function createAtlasStore(atlasIndex, atlasDataUrls) {
  const images = new Map();
  let readyPromise = null;

  function loadOne(key, src) {
    if (images.has(key)) return Promise.resolve(images.get(key));
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        images.set(key, img);
        resolve(img);
      };
      img.onerror = (e) => reject(new Error(`Failed to load atlas ${key}: ${e?.message || ''}`));
      img.src = src;
    });
  }

  function preloadAll() {
    if (readyPromise) return readyPromise;
    const jobs = [];
    for (const [k, url] of Object.entries(atlasDataUrls)) {
      jobs.push(loadOne(k, url));
    }
    readyPromise = Promise.all(jobs);
    return readyPromise;
  }

  function getSheet(key) {
    return images.get(key) || null;
  }

  return { index: atlasIndex, preloadAll, getSheet };
}

// ---------- Main Map Controller ----------

export function createMapController({
  container,
  overlayCanvas,
  maplibregl,
  osmData,
  atlasStore,
  paletteId = 'nile',
  mode = 'day',
  onPhaseChange = null,
}) {
  // Build real multi-turn route in central Minya al-Qamh:
  // Purchase near southern central intersection -> north along شارع الرشيدى / شارع سعد زغلول -> real turn onto شارع وجيه أباظة / شارع المنشية -> customer
  const graph = buildRoadGraph(osmData.layers.roads);
  const startNode = graph.snap(31.3469, 30.5076); // شارع الرشيدى (south)
  const midNode = graph.snap(31.3452, 30.5128);   // شارع سعد زغلول (turn 1)
  const midNode2 = graph.snap(31.3506, 30.5166);  // شارع سعد زغلول -> شارع المنشية / وجيه أباظة (turn 2)
  const endNode = graph.snap(31.3496, 30.5205);   // customer in northern central district

  const leg1 = graph.shortestPath(startNode, midNode);
  const leg2 = graph.shortestPath(midNode, midNode2);
  const leg3 = graph.shortestPath(midNode2, endNode);

  // Stitch legs into one clean continuous road polyline
  const routePts = [...leg1.pts, ...leg2.pts.slice(1), ...leg3.pts.slice(1)];
  const routeCum = [0];
  let routeTotal = 0;
  for (let i = 1; i < routePts.length; i++) {
    routeTotal += distMeters(routePts[i - 1], routePts[i]);
    routeCum.push(routeTotal);
  }
  const route = { pts: routePts, cum: routeCum, total: routeTotal };

  // Compute route geographic bounds for overview camera framing
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const [lon, lat] of route.pts) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  const overviewCenter = [(minLon + maxLon) * 0.5, (minLat + maxLat) * 0.5];
  const purchasePt = route.pts[0];
  const customerPt = route.pts[route.pts.length - 1];

  // Active travel happens across:
  //   0..8s: overview (rider rolls gently along first 6% of route while route draws on)
  //   8..14s: flight in (rider rolls to 16%)
  //   14..36s: follow with two real turns (rider moves 16% -> 76%)
  //   36..44s: SIGNAL LOST (rider STOPS at 76%, zero faked movement!)
  //   44..53s: back online, final stretch (76% -> 100%)
  //   53..60s: arrival at customer circle
  const activeTravelDurationS = 45; // 36s before signal lost + 9s after signal lost
  const gpsSamples = buildFiveSecondSamples(route, activeTravelDurationS);

  const state = {
    paletteId,
    mode,
    simTime: 0,
    playing: true,
    phase: 'overview',
    // Smoothed camera & rider state
    smoothHeading: sampleRoute(route, 0).heading,
    camBearing: 0,
    camCenter: [...overviewCenter],
    camZoom: 14.3,
    camPitch: 0,
    smoothCurvature: 0,
    currentLean: 'none',
    lastSignalLostDist: 0,
    destroyed: false,
    styleReady: false,
    shimmerClock: 0,
    lastGeoUpdateMs: 0,
  };

  // Initialize MapLibre GL JS Map
  const map = new maplibregl.Map({
    container,
    style: buildMapStyle(paletteId, mode, osmData),
    center: overviewCenter,
    zoom: 14.3,
    pitch: 0,
    bearing: 0,
    maxPitch: 62,
    attributionControl: false,
    antialias: true,
    interactive: true,
    fadeDuration: 120,
  });

  function registerPoiIcons(palId, md) {
    const cats = ['station', 'hospital', 'pharmacy', 'market', 'worship', 'school'];
    for (const cat of cats) {
      const id = `poi-${cat}-${palId}-${md}`;
      if (!map.hasImage(id)) {
        const imgData = createPoiIconImageData(cat, palId, md);
        map.addImage(id, imgData, { pixelRatio: 2 });
      }
    }
  }

  map.on('style.load', () => {
    registerPoiIcons(state.paletteId, state.mode);
    state.styleReady = true;
    updateRouteGeoJson(true);
  });

  function setTheme(newPaletteId, newMode) {
    if (state.paletteId === newPaletteId && state.mode === newMode) return;
    state.paletteId = newPaletteId;
    state.mode = newMode;
    state.styleReady = false;
    map.setStyle(buildMapStyle(newPaletteId, newMode, osmData));
  }

  // Compute active travel time (freezes during signal lost 36..44s and after arrival 53..60s)
  function getActiveTravelTime(t) {
    if (t <= 36) return t;
    if (t <= 44) return 36; // frozen during signal lost!
    if (t <= 53) return 36 + (t - 44);
    return 45; // arrived!
  }

  function getPhaseInfo(t) {
    if (t < 8) return { id: 'overview', labelAr: 'نظرة عامة على المسار', signalLost: false, arrived: false };
    if (t < 14) return { id: 'flight', labelAr: 'اقتراب الكاميرا', signalLost: false, arrived: false };
    if (t < 36) return { id: 'follow', labelAr: 'متابعة المندوب', signalLost: false, arrived: false };
    if (t < 44) return { id: 'signal_lost', labelAr: 'انقطع الاتصال مؤقتاً', signalLost: true, arrived: false, lostSec: Math.floor(t - 36) };
    if (t < 53) return { id: 'resumed', labelAr: 'عاد الاتصال · في الطريق للعميل', signalLost: false, arrived: false };
    return { id: 'arrival', labelAr: 'وصل المندوب للعميل', signalLost: false, arrived: true };
  }

  let lastRiderDist = 0;
  let lastDrawFrac = 1;
  let lastRiderSample = sampleRoute(route, 0);

  function updateRouteGeoJson(force = false) {
    if (!state.styleReady) return;
    const now = performance.now();
    if (!force && now - state.lastGeoUpdateMs < 48) return; // ~20Hz GeoJSON update keeps WebGL silky 60fps
    state.lastGeoUpdateMs = now;

    const sDone = map.getSource('route-done');
    const sAhead = map.getSource('route-ahead');
    const sPulse = map.getSource('route-pulse');
    if (!sDone || !sAhead || !sPulse) return;

    const d = lastRiderDist;
    const drawEnd = lastDrawFrac * route.total;
    const doneCoords = sliceRoute(route, 0, d);
    const aheadCoords = sliceRoute(route, d, Math.max(d, drawEnd));

    // Traveling light pulse along the remaining ahead portion
    const remaining = Math.max(0, drawEnd - d);
    let pulseCoords = [];
    if (remaining > 35 && !getPhaseInfo(state.simTime).signalLost) {
      const pulsePhase = (state.shimmerClock * 0.42) % 1;
      const pulseLen = Math.min(95, remaining * 0.24);
      const pStart = d + pulsePhase * Math.max(1, remaining - pulseLen);
      pulseCoords = sliceRoute(route, pStart, Math.min(drawEnd, pStart + pulseLen));
    }

    sDone.setData({
      type: 'FeatureCollection',
      features: doneCoords.length >= 2 ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: doneCoords }, properties: {} }] : [],
    });
    sAhead.setData({
      type: 'FeatureCollection',
      features: aheadCoords.length >= 2 ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: aheadCoords }, properties: {} }] : [],
    });
    sPulse.setData({
      type: 'FeatureCollection',
      features: pulseCoords.length >= 2 ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: pulseCoords }, properties: {} }] : [],
    });
  }

  // Evaluate camera & rider for any time t (deterministic for seek/screenshots, smooth in live playback!)
  function evaluateAt(t, dtSec = 0.016, snapCamera = false) {
    const wrappedT = ((t % LOOP_DURATION_S) + LOOP_DURATION_S) % LOOP_DURATION_S;
    state.simTime = wrappedT;
    const info = getPhaseInfo(wrappedT);
    if (info.id !== state.phase) {
      state.phase = info.id;
      if (onPhaseChange) onPhaseChange(info);
    }

    // Route draws on progressively during first 3.5 seconds of overview
    lastDrawFrac = wrappedT < 3.5 ? easeInOutCubic(wrappedT / 3.5) : 1.0;

    // Rider position from real 5-second road samples
    const activeT = getActiveTravelTime(wrappedT);
    const riderDist = interpolateSampledDistance(gpsSamples, activeT, route);
    lastRiderDist = riderDist;
    const sample = sampleRoute(route, riderDist);
    lastRiderSample = sample;

    // Smooth rider heading along road (freeze heading during signal lost!)
    if (snapCamera) {
      state.smoothHeading = sample.heading;
    } else if (!info.signalLost && !info.arrived) {
      const rate = Math.min(1, dtSec * 6.5);
      state.smoothHeading = lerpAngleDeg(state.smoothHeading, sample.heading, rate);
    }

    // Lean from road curvature (with smooth low-pass damping and hysteresis)
    const rawCurv = info.signalLost || info.arrived ? 0 : computeCurvatureDeg(route, riderDist);
    state.smoothCurvature = snapCamera ? rawCurv : state.smoothCurvature + (rawCurv - state.smoothCurvature) * Math.min(1, dtSec * 5.0);
    if (state.smoothCurvature < -11) state.currentLean = 'left';
    else if (state.smoothCurvature > 11) state.currentLean = 'right';
    else if (Math.abs(state.smoothCurvature) < 6) state.currentLean = 'none';

    // Look-ahead point (~55m ahead along road heading) so rider sits gracefully in lower-center of follow frame
    const lookAheadPt = offsetLonLat(sample.pt, state.smoothHeading, 58);

    // Target follow bearing: slowly & smoothly trails the rider's heading (never nervous!)
    const targetFollowBearing = state.smoothHeading;
    if (snapCamera) {
      state.camBearing = wrappedT < 8 ? 0 : targetFollowBearing;
    } else {
      // Very gentle critically damped angular follow (~0.95 rad/s max feel)
      const bearRate = Math.min(1, dtSec * 1.15);
      state.camBearing = lerpAngleDeg(state.camBearing, targetFollowBearing, bearRate);
    }

    // Overview zoom adapts slightly to viewport width (390px phone vs 1440px desktop)
    const rect = container.getBoundingClientRect();
    const overviewZoom = rect.width > 800 ? 14.45 : 13.95;
    const followZoom = rect.width > 800 ? 17.15 : 16.95;
    const followPitch = 58;

    let targetCenter = overviewCenter;
    let targetZoom = overviewZoom;
    let targetPitch = 0;
    let targetBearing = 0;

    if (wrappedT < 8) {
      // Phase 1: Overview
      targetCenter = overviewCenter;
      targetZoom = overviewZoom;
      targetPitch = 0;
      targetBearing = 0;
    } else if (wrappedT < 14) {
      // Phase 2: One unified cinematic flight from overview into follow!
      const f = easeInOutCubic((wrappedT - 8) / 6);
      targetCenter = [
        overviewCenter[0] + (lookAheadPt[0] - overviewCenter[0]) * f,
        overviewCenter[1] + (lookAheadPt[1] - overviewCenter[1]) * f,
      ];
      targetZoom = overviewZoom + (followZoom - overviewZoom) * f;
      targetPitch = followPitch * f;
      targetBearing = lerpAngleDeg(0, state.camBearing, f);
    } else if (wrappedT < 54) {
      // Phase 3-5: Smooth follow (two real turns -> signal lost -> back online)
      targetCenter = lookAheadPt;
      targetZoom = followZoom;
      targetPitch = followPitch;
      targetBearing = state.camBearing;
    } else {
      // Phase 6: Arrival gentle pull-out breath (54..60s)
      const f = easeInOutCubic((wrappedT - 54) / 6);
      targetCenter = [
        lookAheadPt[0] + (customerPt[0] - lookAheadPt[0]) * f,
        lookAheadPt[1] + (customerPt[1] - lookAheadPt[1]) * f,
      ];
      targetZoom = followZoom - 0.85 * f;
      targetPitch = followPitch - 14 * f;
      targetBearing = state.camBearing;
    }

    if (snapCamera) {
      state.camCenter = [...targetCenter];
      state.camZoom = targetZoom;
      state.camPitch = targetPitch;
    } else {
      const posRate = Math.min(1, dtSec * 3.8);
      state.camCenter[0] += (targetCenter[0] - state.camCenter[0]) * posRate;
      state.camCenter[1] += (targetCenter[1] - state.camCenter[1]) * posRate;
      state.camZoom += (targetZoom - state.camZoom) * posRate;
      state.camPitch += (targetPitch - state.camPitch) * posRate;
    }

    map.jumpTo({
      center: state.camCenter,
      zoom: state.camZoom,
      pitch: state.camPitch,
      bearing: targetBearing,
    });

    updateRouteGeoJson(snapCamera);
    renderOverlay(info);
  }

  // ---------- 2D High-DPI Overlay Renderer (Rider Atlas + Shadow + Headlight Cone + Pins) ----------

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

  function drawCallout(ctx, sx, sy, text, th, offsetY = -26) {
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
    ctx.fillStyle = th.ui.primaryBg;
    ctx.fill();
    ctx.shadowColor = 'transparent';

    ctx.fillStyle = th.ui.primaryText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, sx, py + ph / 2 + 0.5);
    ctx.restore();
  }

  function drawAtlasFrame(ctx, img, frameIndex, dx, dy, drawSize, alpha = 1, desat = false, frameSizeOverride = null) {
    if (!img) return;
    const idx = atlasStore.index;
    const col = frameIndex % idx.cols;
    const row = Math.floor(frameIndex / idx.cols);
    const fs = frameSizeOverride || idx.frameSize;

    ctx.save();
    ctx.globalAlpha = alpha;
    if (desat) ctx.filter = 'saturate(0.06) brightness(0.92) contrast(0.95)';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      img,
      col * fs,
      row * fs,
      fs,
      fs,
      dx - drawSize * idx.anchor[0],
      dy - drawSize * idx.anchor[1],
      drawSize,
      drawSize
    );
    ctx.restore();
  }

  function renderOverlay(info) {
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(rect.width * dpr);
    const ch = Math.round(rect.height * dpr);
    if (overlayCanvas.width !== cw || overlayCanvas.height !== ch) {
      overlayCanvas.width = cw;
      overlayCanvas.height = ch;
    }

    const ctx = overlayCanvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const th = resolveTheme(state.paletteId, state.mode);
    const m = th.map;
    const pitch = map.getPitch();
    const bearing = map.getBearing();

    // 1. Place of Purchase — DIAMOND (per VISUAL_RULES.md)
    const pStart = map.project(purchasePt);
    if (pStart.x > -60 && pStart.x < rect.width + 60 && pStart.y > -60 && pStart.y < rect.height + 60) {
      ctx.save();
      ctx.translate(pStart.x, pStart.y);
      ctx.rotate(Math.PI / 4);
      ctx.shadowColor = 'rgba(0,0,0,0.28)';
      ctx.shadowBlur = 6;
      ctx.fillStyle = m.purchaseFill;
      ctx.strokeStyle = m.purchaseStroke;
      ctx.lineWidth = 2.6;
      ctx.fillRect(-7.5, -7.5, 15, 15);
      ctx.strokeRect(-7.5, -7.5, 15, 15);
      ctx.restore();
      drawCallout(ctx, pStart.x, pStart.y, 'محل الشراء', th, 24);
    }

    // 2. Customer — CIRCLE (per VISUAL_RULES.md)
    const pEnd = map.project(customerPt);
    if (pEnd.x > -60 && pEnd.x < rect.width + 60 && pEnd.y > -60 && pEnd.y < rect.height + 60) {
      if (info.arrived) {
        const pulse = (state.shimmerClock * 0.9) % 1;
        ctx.beginPath();
        ctx.arc(pEnd.x, pEnd.y, 12 + pulse * 24, 0, Math.PI * 2);
        ctx.strokeStyle = hexAlpha(th.tokens.brand, (1 - pulse) * 0.85);
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.28)';
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.arc(pEnd.x, pEnd.y, 9.5, 0, Math.PI * 2);
      ctx.fillStyle = m.customerFill;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = m.customerStroke;
      ctx.stroke();
      ctx.restore();
      drawCallout(ctx, pEnd.x, pEnd.y, 'العميل', th, -24);
    }

    // 3. Rider screen position & constant screen size (44px overview -> 72px follow)
    const pRider = map.project(lastRiderSample.pt);
    const pitchFrac = Math.max(0, Math.min(1, pitch / 52));
    const riderPx = 44 + (72 - 44) * pitchFrac; // 44 px in overview, ~72 px in follow!

    // 4. Night headlight cone lying on the 3D road plane ahead of the rider (soft falloff!)
    if (th.isNight && !info.signalLost) {
      const originGeo = offsetLonLat(lastRiderSample.pt, state.smoothHeading, 2.2);
      const farDistM = 40 + pitchFrac * 26;
      const farCenterGeo = offsetLonLat(lastRiderSample.pt, state.smoothHeading, farDistM);
      const farLeftGeo = offsetLonLat(farCenterGeo, state.smoothHeading - 90, 15.5);
      const farRightGeo = offsetLonLat(farCenterGeo, state.smoothHeading + 90, 15.5);
      const nearLeftGeo = offsetLonLat(originGeo, state.smoothHeading - 90, 1.5);
      const nearRightGeo = offsetLonLat(originGeo, state.smoothHeading + 90, 1.5);

      const pO = map.project(originGeo);
      const pFC = map.project(farCenterGeo);
      const pFL = map.project(farLeftGeo);
      const pFR = map.project(farRightGeo);
      const pNL = map.project(nearLeftGeo);
      const pNR = map.project(nearRightGeo);

      const coneGrad = ctx.createLinearGradient(pO.x, pO.y, pFC.x, pFC.y);
      coneGrad.addColorStop(0.0, hexAlpha(m.headlightCone, 0.52));
      coneGrad.addColorStop(0.45, hexAlpha(m.headlightCone, 0.24));
      coneGrad.addColorStop(1.0, hexAlpha(m.headlightCone, 0.0));

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.beginPath();
      ctx.moveTo(pNL.x, pNL.y);
      ctx.lineTo(pFL.x, pFL.y);
      ctx.quadraticCurveTo(pFC.x, pFC.y, pFR.x, pFR.y);
      ctx.lineTo(pNR.x, pNR.y);
      ctx.closePath();
      ctx.fillStyle = coneGrad;
      ctx.fill();
      ctx.restore();
    }

    // 5. Signal-lost dashed ring around rider (per VISUAL_RULES.md)
    if (info.signalLost) {
      const pulse = (state.shimmerClock * 0.7) % 1;
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([5, 4]);
      ctx.arc(pRider.x, pRider.y, riderPx * 0.44 + pulse * 6, 0, Math.PI * 2);
      ctx.strokeStyle = m.signalLostRing;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.restore();
    }

    // 6. Select exact atlas frame: (riderHeading - mapBearing), pitch (0/50 smooth crossfade), lean from curvature
    const relHeading = ((state.smoothHeading - bearing) % 360 + 360) % 360;
    const headingIdx = Math.round(relHeading / 5) % 72;
    const leanIdx = state.currentLean === 'left' ? 0 : state.currentLean === 'right' ? 2 : 1;
    const frameIndex = leanIdx * 72 + headingIdx;

    // When signal lost, use day sheet (headlight off!) desaturated!
    const sheetMode = info.signalLost ? 'day' : state.mode;
    const sh0 = atlasStore.getSheet('shadow-p0');
    const sh50 = atlasStore.getSheet('shadow-p50');
    const sp0 = atlasStore.getSheet(`${state.paletteId}-${sheetMode}-p0`);
    const sp50 = atlasStore.getSheet(`${state.paletteId}-${sheetMode}-p50`);

    // Smooth crossfade across pitch 16°..36° so flight from overview to follow has zero pop
    const blend50 = Math.max(0, Math.min(1, (pitch - 16) / 20));
    const shadowAlpha = th.isNight ? 0.85 : 0.72;

    const fsMap = atlasStore.index.frameSizes || {};
    const sh0Fs = fsMap.shadowP0 || atlasStore.index.shadowFrameSize || atlasStore.index.frameSize;
    const sh50Fs = fsMap.shadowP50 || atlasStore.index.shadowFrameSize || atlasStore.index.frameSize;
    const sp0Fs = fsMap.p0 || atlasStore.index.frameSize;
    const sp50Fs = fsMap.p50 || atlasStore.index.frameSize;

    if (blend50 < 0.99) {
      drawAtlasFrame(ctx, sh0, frameIndex, pRider.x, pRider.y, riderPx, (1 - blend50) * shadowAlpha, false, sh0Fs);
    }
    if (blend50 > 0.01) {
      drawAtlasFrame(ctx, sh50, frameIndex, pRider.x, pRider.y, riderPx, blend50 * shadowAlpha, false, sh50Fs);
    }
    if (blend50 < 0.99) {
      drawAtlasFrame(ctx, sp0, frameIndex, pRider.x, pRider.y, riderPx, 1 - blend50, info.signalLost, sp0Fs);
    }
    if (blend50 > 0.01) {
      drawAtlasFrame(ctx, sp50, frameIndex, pRider.x, pRider.y, riderPx, blend50, info.signalLost, sp50Fs);
    }

    // Signal lost badge with last-seen time (never fake movement!)
    if (info.signalLost) {
      const sec = Math.max(1, info.lostSec || 1);
      drawCallout(ctx, pRider.x, pRider.y, `انقطع الاتصال · منذ ${sec} ث`, th, -riderPx * 0.56 - 10);
    }
  }

  // ---------- Main 60fps RAF Loop (with canal shimmer & frame-time telemetry hook!) ----------
  let lastFrameMs = performance.now();
  let lastShimmerUpdateMs = 0;
  let rafId = 0;

  function tick(now) {
    if (state.destroyed) return;
    const dtMs = Math.min(100, Math.max(1, now - lastFrameMs));
    lastFrameMs = now;
    const dtSec = dtMs / 1000;

    if (state.playing) {
      state.shimmerClock += dtSec;
      // Gentle canal shimmer opacity pulse (throttled to ~10Hz during playback only so pause settles cleanly)
      if (state.styleReady && now - lastShimmerUpdateMs > 100 && map.getLayer('canal-shimmer')) {
        lastShimmerUpdateMs = now;
        const op = 0.22 + 0.22 * (0.5 + 0.5 * Math.sin(state.shimmerClock * 1.15));
        map.setPaintProperty('canal-shimmer', 'line-opacity', op);
      }
      evaluateAt(state.simTime + dtSec, dtSec, false);
    } else {
      renderOverlay(getPhaseInfo(state.simTime));
    }

    if (window.__onMapFrame) window.__onMapFrame(dtMs);
    rafId = requestAnimationFrame(tick);
  }

  rafId = requestAnimationFrame(tick);

  // Public control API (for UI controls & deterministic verification harness!)
  return {
    map,
    state,
    route,
    setTheme,
    setPlaying(v) {
      state.playing = !!v;
    },
    seekTo(tSec, snap = true) {
      evaluateAt(tSec, 0.016, snap);
    },
    resize() {
      map.resize();
      renderOverlay(getPhaseInfo(state.simTime));
    },
    destroy() {
      state.destroyed = true;
      cancelAnimationFrame(rafId);
      map.remove();
    },
  };
}
