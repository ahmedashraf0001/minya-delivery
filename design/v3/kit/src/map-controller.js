// MapLibre GL JS Map Controller:
// - Prepares shared smoothed OSM roads (<= 1.35 m max deviation) & clean single railway corridor centerline
// - Builds real Dijkstra route on smoothed Minya al-Qamh road network (>= 2 real turns) so road, route & rider never separate
// - 60-second choreographed loop: overview -> flight in -> 3/4 follow with slow side-swing -> signal lost -> back -> arrival
// - Position interpolation over real 5s GPS samples along the road with corner easing
// - Follow camera sits ~30 deg off rider heading for crisp three-quarter view & swings slowly to the opposite side after turns
// - Renders DPR-2 crisp 3D rider atlas frames (128px p0 for 48px overview, 256px p50 for 112px follow) + separate shadow layer,
//   pitch-coupled soft horizon haze & sky band, night headlight cone, purchase diamond, customer circle, signal-lost ring & route pulse.
import * as THREE from 'three';
import { resolveTheme, hexAlpha } from './palettes.js';
import { createRiderRig, createStudioScene, positionMapCamera } from './rider-model.js';
import { buildMapStyle, createPoiIconImageData, prepareMapGeoJson, smoothPolylineBounded } from './map-style.js';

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
  // Round to ~0.3m so smoothed road anchors and snapped residential endpoints connect cleanly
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

// Smooth local tangent heading (averages over +/-10m so the bike never twitches on micro-segments)
function sampleSmoothHeading(route, dMeters) {
  const p0 = sampleRoute(route, Math.max(0, dMeters - 10)).pt;
  const p1 = sampleRoute(route, Math.min(route.total, dMeters + 10)).pt;
  if (distMeters(p0, p1) < 0.5) return sampleRoute(route, dMeters).heading;
  return bearingDeg(p0, p1);
}

// Compute smooth local road curvature (signed degrees per 32m) for realistic bike lean & corner easing
function computeCurvatureDeg(route, dMeters) {
  const hBack = sampleSmoothHeading(route, Math.max(0, dMeters - 16));
  const hAhead = sampleSmoothHeading(route, Math.min(route.total, dMeters + 16));
  return shortestAngleDiff(hBack, hAhead);
}

// Precompute smooth follow-camera side profile in [-1, +1] along route distance:
// +1 -> map bearing is +30 deg CW of rider heading (keeps right-curving road ahead centered; shows bike 3/4 rear-right)
// -1 -> map bearing is -30 deg CCW of rider heading (keeps left-curving road ahead centered; shows bike 3/4 rear-left)
// Swings slowly from one side to the other when upcoming turns favor the opposite side.
function buildCameraSideProfile(route) {
  const N = 200;
  const step = route.total / N;
  const rawSide = new Float32Array(N + 1);
  let curSide = 1; // start on +1 side (first big turn at ~516m is +76 deg RIGHT!)

  for (let i = 0; i <= N; i++) {
    const d = i * step;
    const hNow = sampleSmoothHeading(route, d);
    const pNow = sampleRoute(route, d).pt;
    // Measure upcoming bend across 90m..260m ahead so the camera anticipates turns gracefully
    const pMid = sampleRoute(route, Math.min(route.total, d + 120)).pt;
    const pFar = sampleRoute(route, Math.min(route.total, d + 240)).pt;
    const bMid = distMeters(pNow, pMid) > 5 ? bearingDeg(pNow, pMid) : hNow;
    const bFar = distMeters(pNow, pFar) > 5 ? bearingDeg(pNow, pFar) : hNow;
    const bend = shortestAngleDiff(hNow, bMid) * 0.55 + shortestAngleDiff(hNow, bFar) * 0.45;

    // Hysteresis prevents rapid flip-flopping on mild S-bends
    if (bend > 14) curSide = 1;
    else if (bend < -14) curSide = -1;
    rawSide[i] = curSide;
  }

  // Smooth the discrete side profile with a wide ~240m box-blur pass (2 iterations -> Gaussian-like slow swing)
  const radius = Math.max(2, Math.round(120 / Math.max(1, step)));
  let buf = rawSide;
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(N + 1);
    for (let i = 0; i <= N; i++) {
      let sum = 0;
      let cnt = 0;
      const lo = Math.max(0, i - radius);
      const hi = Math.min(N, i + radius);
      for (let j = lo; j <= hi; j++) {
        sum += buf[j];
        cnt++;
      }
      next[i] = sum / cnt;
    }
    buf = next;
  }

  // Push soft transitions slightly toward full +/-1 plateau while preserving smooth crossing
  return function sampleSide(dMeters) {
    const pos = Math.max(0, Math.min(N, dMeters / Math.max(0.001, step)));
    const i0 = Math.floor(pos);
    const i1 = Math.min(N, i0 + 1);
    const f = pos - i0;
    return buf[i0] + (buf[i1] - buf[i0]) * f;
  };
}

// Build realistic 5-second spaced GPS position samples along the road (with corner speed easing!)
function buildFiveSecondSamples(route, travelDurationS = 45) {
  const steps = 450;
  const dt = travelDurationS / steps;
  const rawSpeeds = [];
  let sumWeights = 0;
  for (let i = 0; i <= steps; i++) {
    const approxD = (i / steps) * route.total;
    const curv = Math.abs(computeCurvatureDeg(route, approxD));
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

function interpolateSampledDistance(samples, activeTimeS, route) {
  if (activeTimeS <= 0) return 0;
  const last = samples[samples.length - 1];
  if (activeTimeS >= last.t) return last.d;

  let i = 0;
  while (i < samples.length - 2 && samples[i + 1].t < activeTimeS) i++;
  const s0 = samples[i];
  const s1 = samples[i + 1];
  const f = (activeTimeS - s0.t) / Math.max(0.001, s1.t - s0.t);

  const midD = (s0.d + s1.d) * 0.5;
  const curv = Math.abs(computeCurvatureDeg(route, midD));
  const easeAmt = Math.min(0.35, curv / 140);
  const smoothF = f * (1 - easeAmt) + easeInOutCubic(f) * easeAmt;
  return s0.d + (s1.d - s0.d) * smoothF;
}

// ---------- Analytical Sprite Pitch & Ground-Contact Framing (A2 & A3) ----------
// Matches positionMapCamera(camera, { pitchDeg, distance, targetY, targetZ }) with fov=30
// so sprite pitch matches map pitch within <=2.5 deg across 0..60 and tires sit on exact road px.

export function computeSpriteAnchorY(pitchDeg, distance, targetY = 0.52, targetZ = -0.02, fovDeg = 30) {
  const elevRad = ((90 - pitchDeg) * Math.PI) / 180;
  const clampedElev = Math.max(0.06, Math.min(Math.PI / 2 - 0.002, elevRad));
  const sinE = Math.sin(clampedElev);
  const cosE = Math.cos(clampedElev);
  const zCam = distance + targetY * sinE - targetZ * cosE;
  const yCam = -targetY * cosE - targetZ * sinE;
  const tanHalf = Math.tan((fovDeg * 0.5 * Math.PI) / 180);
  const ndcY = yCam / (zCam * tanHalf);
  return 0.5 - 0.5 * ndcY;
}

export function getSpriteSpec(mapPitchDeg) {
  const clamped = Math.max(0, Math.min(60, mapPitchDeg || 0));
  const spritePitch = Math.round(clamped / 5) * 5;
  const frac = spritePitch / 60;
  const pitchFrac = clamped / 60;
  const distance = 3.85 + (4.45 - 3.85) * frac;
  const targetY = 0.52;
  const targetZ = -0.02;
  const anchorY = computeSpriteAnchorY(spritePitch, distance, targetY, targetZ, 30);
  const riderPx = 58 + (148 - 58) * pitchFrac;
  return { spritePitch, distance, targetY, targetZ, anchorY, riderPx, pitchFrac };
}

// ---------- High-DPI DPR-2 Rider Atlas Store (matches map pitch 0..60 in 5-deg steps, zero ghosting) ----------
// Renders lossless antialiased atlas cells on-demand from the exact untouched rider-model.js and caches them as
// synchronous HTMLCanvasElements so runtime overlay drawing is 0.05ms/frame with zero WebP blur or upscaling.

export function createAtlasStore(atlasIndex) {
  const frameCache = new Map();
  // Realistic city utility-bike lean angles (+/-8 deg) so the bike never looks fallen over on map turns
  const leans = [-8, 0, 8];
  const P0_PX = 144; // >= 58 * 2 (DPR 2) with generous framing room
  const P_TILT_PX = 300; // >= 148 * 2 (DPR 2) so rear tire & contact shadow never clip
  const SHADOW_PX = 192;

  let baker = null;
  function ensureBaker() {
    if (baker) return baker;
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.VSMShadowMap;
    renderer.setClearColor(0x000000, 0);

    const studio = createStudioScene('day', renderer);
    const rig = createRiderRig('nile', 'day');
    studio.scene.add(rig.root);

    const riderMeshes = [];
    rig.root.traverse((obj) => {
      if (obj.isMesh && obj.name !== 'ContactAOPlane') riderMeshes.push(obj);
    });

    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 30);
    baker = { renderer, studio, rig, riderMeshes, camera, curSize: 0 };
    return baker;
  }

  function bakeFrame({ paletteId, mode, pitchDeg, leanIdx, headingIdx, shadowOnly, signalLost }) {
    const qPitch = Math.round(Math.max(0, Math.min(60, pitchDeg || 0)) / 5) * 5;
    const key = shadowOnly
      ? `sh-${qPitch}-${leanIdx}-${headingIdx}`
      : `${paletteId}-${mode}-${signalLost ? 'lost' : 'ok'}-${qPitch}-${leanIdx}-${headingIdx}`;
    const hit = frameCache.get(key);
    if (hit) return hit;

    const b = ensureBaker();
    const outPx = shadowOnly ? SHADOW_PX : qPitch === 0 ? P0_PX : P_TILT_PX;
    if (b.curSize !== outPx) {
      b.renderer.setSize(outPx, outPx, false);
      b.curSize = outPx;
    }

    const leanDeg = leans[leanIdx] ?? 0;
    const steerDeg = leanDeg * 0.35;
    const headingDeg = (headingIdx % 72) * 5;
    const effMode = signalLost ? 'day' : mode;

    b.studio.setLightingMode(effMode);
    if (shadowOnly) {
      b.studio.shadowPlane.visible = true;
      b.rig.aoPlane.visible = true;
      b.renderer.shadowMap.enabled = true;
      b.camera.layers.set(1);
      b.rig.aoMat.opacity = 0.94;
    } else {
      b.studio.shadowPlane.visible = false;
      b.rig.aoPlane.visible = false;
      b.renderer.shadowMap.enabled = false;
      b.camera.layers.set(0);
    }

    b.rig.setPose({
      paletteId,
      mode: effMode,
      leanDeg,
      steerDeg,
      lidOpen: 0,
      suspension: 0,
      wheelSpin: (headingIdx * 0.25) % (Math.PI * 2),
      headlightOn: !signalLost && effMode === 'night',
      signalLost: !!signalLost,
    });
    b.rig.root.rotation.y = (-headingDeg * Math.PI) / 180;

    const spec = getSpriteSpec(qPitch);
    positionMapCamera(b.camera, { pitchDeg: qPitch, distance: spec.distance, targetY: spec.targetY, targetZ: spec.targetZ });
    b.renderer.render(b.studio.scene, b.camera);

    const cell = document.createElement('canvas');
    cell.width = outPx;
    cell.height = outPx;
    cell.getContext('2d').drawImage(b.renderer.domElement, 0, 0, outPx, outPx);
    frameCache.set(key, cell);
    return cell;
  }

  // Pre-warm the follow-mode heading arc (+/-60 deg around rear 3/4) at pitch 60 so live playback has zero misses
  function prewarmFollow(paletteId, mode) {
    const headings = [];
    for (let hi = 0; hi <= 12; hi++) headings.push(hi);
    for (let hi = 60; hi < 72; hi++) headings.push(hi);
    for (const hi of headings) {
      for (let li = 0; li < 3; li++) {
        bakeFrame({ paletteId, mode, pitchDeg: 60, leanIdx: li, headingIdx: hi, shadowOnly: false, signalLost: false });
        bakeFrame({ paletteId, mode, pitchDeg: 60, leanIdx: li, headingIdx: hi, shadowOnly: true, signalLost: false });
      }
    }
  }

  return {
    index: { ...atlasIndex, p0FrameSize: P0_PX, p50FrameSize: P_TILT_PX },
    preloadAll: () => Promise.resolve(),
    getFrame: bakeFrame,
    prewarmFollow,
  };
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
  styleTransform = null,
}) {
  // Prepare smoothed OSM roads (<= 1.35 m max deviation) + single clean railway centerline ONCE
  const preparedOsm = prepareMapGeoJson(osmData);

  // Build real multi-turn route in central Minya al-Qamh on the EXACT smoothed roads:
  const graph = buildRoadGraph(preparedOsm.layers.roads);
  const startNode = graph.snap(31.3469, 30.5076);
  const midNode = graph.snap(31.3452, 30.5128);
  const midNode2 = graph.snap(31.3506, 30.5166);
  const endNode = graph.snap(31.3496, 30.5205);

  const leg1 = graph.shortestPath(startNode, midNode);
  const leg2 = graph.shortestPath(midNode, midNode2);
  const leg3 = graph.shortestPath(midNode2, endNode);

  // Stitch legs and round only intersection corners within <= 1.25 m so route, road & rider stay aligned
  const rawRoutePts = [...leg1.pts, ...leg2.pts.slice(1), ...leg3.pts.slice(1)];
  const routePts = smoothPolylineBounded(rawRoutePts, 1.25, 5);
  const routeCum = [0];
  let routeTotal = 0;
  for (let i = 1; i < routePts.length; i++) {
    routeTotal += distMeters(routePts[i - 1], routePts[i]);
    routeCum.push(routeTotal);
  }
  const route = { pts: routePts, cum: routeCum, total: routeTotal };
  const sampleCameraSide = buildCameraSideProfile(route);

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

  const activeTravelDurationS = 45;
  const gpsSamples = buildFiveSecondSamples(route, activeTravelDurationS);

  const state = {
    paletteId,
    mode,
    simTime: 0,
    playing: true,
    phase: 'overview',
    smoothHeading: sampleSmoothHeading(route, 0),
    cameraSide: sampleCameraSide(0),
    camBearing: 0,
    camCenter: [...overviewCenter],
    camZoom: 14.3,
    camPitch: 0,
    smoothCurvature: 0,
    currentLean: 'none',
    destroyed: false,
    styleReady: false,
    shimmerClock: 0,
    lastGeoUpdateMs: 0,
    lastGeoRiderDist: -999,
    lastGeoDrawFrac: -1,
    safePadding: { top: 0, bottom: 0, left: 0, right: 0 },
    customerLabel: 'الزبون',
    cachedTheme: resolveTheme(paletteId, mode),
    cachedRect: { width: 390, height: 844 },
    lastSpritePitch: 0,
  };

  function refreshCachedRect() {
    const r = container.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      state.cachedRect = { width: r.width, height: r.height };
    }
    return state.cachedRect;
  }
  refreshCachedRect();

  function mercY(lat) {
    return (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;
  }
  const routeSpanX = Math.max(0.0001, (maxLon - minLon) / 360);
  const routeSpanY = Math.max(0.0001, Math.abs(mercY(minLat) - mercY(maxLat)));

  function computeOverviewZoom(rect, pad) {
    if (pad.top === 0 && pad.bottom === 0 && pad.left === 0 && pad.right === 0) {
      return rect.width > 800 ? 14.45 : 13.95;
    }
    // Keep route + both pins + callout labels + bike strictly inside uncovered map area with >=24px margin
    const extraX = 88;
    const extraY = 120;
    const availW = Math.max(120, rect.width - pad.left - pad.right - extraX);
    const availH = Math.max(120, rect.height - pad.top - pad.bottom - extraY);
    const zx = Math.log2(availW / (512 * routeSpanX));
    const zy = Math.log2(availH / (512 * routeSpanY));
    return Math.max(12.2, Math.min(zx, zy, rect.width > 800 ? 14.45 : 14.1));
  }

  function makeStyle(palId, md) {
    const st = buildMapStyle(palId, md, preparedOsm);
    return styleTransform ? styleTransform(st) : st;
  }

  // Initialize MapLibre GL JS Map using the smoothed OSM data
  const map = new maplibregl.Map({
    container,
    style: makeStyle(paletteId, mode),
    center: overviewCenter,
    zoom: 14.3,
    pitch: 0,
    bearing: 0,
    maxPitch: 64,
    attributionControl: false,
    antialias: true,
    interactive: true,
    renderWorldCopies: false,
    fadeDuration: 0,
    maxTileCacheSize: 400,
    crossSourceCollisions: false,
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
    state.cachedTheme = resolveTheme(newPaletteId, newMode);
    state.styleReady = false;
    map.setStyle(makeStyle(newPaletteId, newMode));
    atlasStore.prewarmFollow(newPaletteId, newMode);
  }

  function getActiveTravelTime(t) {
    if (t <= 36) return t;
    if (t <= 44) return 36;
    if (t <= 53) return 36 + (t - 44);
    return 45;
  }

  function getPhaseInfo(t) {
    if (t < 8) return { id: 'overview', labelAr: 'نظرة عامة على المسار', signalLost: false, arrived: false };
    if (t < 14) return { id: 'flight', labelAr: 'اقتراب الكاميرا', signalLost: false, arrived: false };
    if (t < 36) return { id: 'follow', labelAr: 'متابعة المندوب', signalLost: false, arrived: false };
    if (t < 44) return { id: 'signal_lost', labelAr: 'انقطع الاتصال مؤقتاً', signalLost: true, arrived: false, lostSec: Math.floor(t - 36) };
    if (t < 53) return { id: 'resumed', labelAr: 'عاد الاتصال · في الطريق للزبون', signalLost: false, arrived: false };
    return { id: 'arrival', labelAr: 'وصل المندوب للزبون', signalLost: false, arrived: true };
  }

  let lastRiderDist = 0;
  let lastDrawFrac = 1;
  let lastRiderSample = sampleRoute(route, 0);

  function updateRouteGeoJson(force = false) {
    if (!state.styleReady) return;
    const now = performance.now();
    // Skip redundant worker GeoJSON uploads during M3 flight once full route is on-map
    const inFlight = state.simTime >= 8.0 && state.simTime <= 15.5;
    if (!force && inFlight && state.lastGeoDrawFrac >= 0.99) {
      return;
    }
    if (!force && now - state.lastGeoUpdateMs < 64) return;
    state.lastGeoUpdateMs = now;
    state.lastGeoRiderDist = lastRiderDist;
    state.lastGeoDrawFrac = lastDrawFrac;

    const sDone = map.getSource('route-done');
    const sAhead = map.getSource('route-ahead');
    const sPulse = map.getSource('route-pulse');
    if (!sDone || !sAhead || !sPulse) return;

    const d = lastRiderDist;
    const drawEnd = lastDrawFrac * route.total;
    const doneCoords = sliceRoute(route, 0, d);
    const aheadCoords = sliceRoute(route, d, Math.max(d, drawEnd));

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

  // Evaluate camera & rider for any time t
  function evaluateAt(t, dtSec = 0.016, snapCamera = false) {
    const wrappedT = ((t % LOOP_DURATION_S) + LOOP_DURATION_S) % LOOP_DURATION_S;
    state.simTime = wrappedT;
    const info = getPhaseInfo(wrappedT);
    if (info.id !== state.phase) {
      state.phase = info.id;
      if (onPhaseChange) onPhaseChange(info);
    }

    lastDrawFrac = wrappedT < 3.5 ? easeInOutCubic(wrappedT / 3.5) : 1.0;

    const activeT = getActiveTravelTime(wrappedT);
    const riderDist = interpolateSampledDistance(gpsSamples, activeT, route);
    lastRiderDist = riderDist;
    const sample = sampleRoute(route, riderDist);
    lastRiderSample = sample;

    const smoothRoadHeading = sampleSmoothHeading(route, riderDist);
    if (snapCamera) {
      state.smoothHeading = smoothRoadHeading;
    } else if (!info.signalLost && !info.arrived) {
      const rate = Math.min(1, dtSec * 6.0);
      state.smoothHeading = lerpAngleDeg(state.smoothHeading, smoothRoadHeading, rate);
    }

    const rawCurv = info.signalLost || info.arrived ? 0 : computeCurvatureDeg(route, riderDist);
    state.smoothCurvature = snapCamera
      ? rawCurv
      : state.smoothCurvature + (rawCurv - state.smoothCurvature) * Math.min(1, dtSec * 4.5);
    if (snapCamera) {
      if (state.smoothCurvature < -18) state.currentLean = 'left';
      else if (state.smoothCurvature > 18) state.currentLean = 'right';
      else state.currentLean = 'none';
    } else {
      if (state.smoothCurvature < -18) state.currentLean = 'left';
      else if (state.smoothCurvature > 18) state.currentLean = 'right';
      else if (Math.abs(state.smoothCurvature) < 10) state.currentLean = 'none';
    }

    // F4: Follow camera bearing sits ~30 deg off rider heading for crisp 3/4 view,
    // swinging slowly to the opposite side when turns ahead make that side keep more route in view.
    const desiredSide = sampleCameraSide(riderDist);
    if (snapCamera) {
      state.cameraSide = desiredSide;
    } else if (!info.signalLost) {
      const sideRate = Math.min(1, dtSec * 0.75); // slow unhurried side-swing across turns
      state.cameraSide += (desiredSide - state.cameraSide) * sideRate;
    }

    const bearingOffsetDeg = state.cameraSide * 30;
    const targetFollowBearing = ((state.smoothHeading + bearingOffsetDeg) % 360 + 360) % 360;
    if (snapCamera) {
      state.camBearing = wrappedT < 8 ? 0 : targetFollowBearing;
    } else {
      const bearRate = Math.min(1, dtSec * 1.35);
      state.camBearing = lerpAngleDeg(state.camBearing, targetFollowBearing, bearRate);
    }

    const rect = state.cachedRect;
    const pad = state.safePadding;
    const availH = Math.max(160, rect.height - pad.top - pad.bottom);
    // Scale look-ahead gently when bottom sheet shrinks uncovered map height so rider never drops behind sheet
    const aheadScale = Math.max(0.28, Math.min(1.0, (availH - 90) / 480));
    const aheadRoutePt = sampleRoute(route, Math.min(route.total, riderDist + 76 * aheadScale)).pt;
    const forwardAxisPt = offsetLonLat(sample.pt, state.camBearing, 56 * aheadScale);
    const lookAheadPt = [
      aheadRoutePt[0] * 0.62 + forwardAxisPt[0] * 0.38,
      aheadRoutePt[1] * 0.62 + forwardAxisPt[1] * 0.38,
    ];

    const overviewZoom = computeOverviewZoom(rect, pad);
    const followZoom = rect.width > 800 ? 17.05 : 16.75;
    const followPitch = 60;

    let targetCenter = overviewCenter;
    let targetZoom = overviewZoom;
    let targetPitch = 0;
    let targetBearing = 0;

    if (wrappedT < 8) {
      targetCenter = overviewCenter;
      targetZoom = overviewZoom;
      targetPitch = 0;
      targetBearing = 0;
    } else if (wrappedT < 14) {
      const f = easeInOutCubic((wrappedT - 8) / 6);
      targetCenter = [
        overviewCenter[0] + (lookAheadPt[0] - overviewCenter[0]) * f,
        overviewCenter[1] + (lookAheadPt[1] - overviewCenter[1]) * f,
      ];
      targetZoom = overviewZoom + (followZoom - overviewZoom) * f;
      targetPitch = followPitch * f;
      targetBearing = lerpAngleDeg(0, state.camBearing, f);
    } else if (wrappedT < 54) {
      targetCenter = lookAheadPt;
      targetZoom = followZoom;
      targetPitch = followPitch;
      targetBearing = state.camBearing;
    } else {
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

    inEvaluate = true;
    const padKey = `${pad.top},${pad.bottom},${pad.left},${pad.right}`;
    const jumpOpts = {
      center: state.camCenter,
      zoom: state.camZoom,
      pitch: state.camPitch,
      bearing: targetBearing,
    };
    if (padKey !== state.lastPadKey) {
      jumpOpts.padding = pad;
      state.lastPadKey = padKey;
    }
    map.jumpTo(jumpOpts);
    inEvaluate = false;

    updateRouteGeoJson(snapCamera);
    renderOverlay(info);
  }

  // ---------- 2D High-DPI Overlay Renderer (Horizon Depth + DPR-2 Rider + Shadow + Headlight Cone + Pins) ----------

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

    // Fast drop shadow (avoids CPU-heavy shadowBlur during 4x-throttled M3 flight)
    drawRoundedPill(ctx, px, py + 2, pw, ph, 8);
    ctx.fillStyle = th.isNight ? 'rgba(0,0,0,0.42)' : 'rgba(6,24,28,0.16)';
    ctx.fill();

    drawRoundedPill(ctx, px, py, pw, ph, 8);
    ctx.fillStyle = th.ui.primaryBg;
    ctx.fill();

    ctx.fillStyle = th.ui.primaryText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, sx, py + ph / 2 + 0.5);
    ctx.restore();
  }

  function drawCell(ctx, cell, dx, dy, drawSize, alpha = 1, anchorY = 0.50) {
    if (!cell || alpha <= 0.005) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(
      cell,
      0,
      0,
      cell.width,
      cell.height,
      dx - drawSize * 0.5,
      dy - drawSize * anchorY,
      drawSize,
      drawSize
    );
    ctx.restore();
  }

  const overlayCtx = overlayCanvas.getContext('2d');

  function renderOverlay(info) {
    const rect = state.cachedRect;
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(rect.width * dpr);
    const ch = Math.round(rect.height * dpr);
    if (overlayCanvas.width !== cw || overlayCanvas.height !== ch) {
      overlayCanvas.width = cw;
      overlayCanvas.height = ch;
    }

    const ctx = overlayCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const th = state.cachedTheme;
    const m = th.map;
    const pitch = map.getPitch();
    const bearing = map.getBearing();
    const spec = getSpriteSpec(pitch);
    const pitchFrac = spec.pitchFrac;
    const safeBottomLimit = rect.height - Math.max(40, state.safePadding.bottom - 4);
    const safeTopLimit = Math.max(32, state.safePadding.top - 16);

    // 0. F6: Soft horizon haze & sky band in pitched follow view (pre-baked 1px strip blit for 0.1ms cost!)
    if (pitch > 16) {
      const hazeStrength = easeInOutCubic((pitch - 16) / 42);
      const bandH = Math.round(rect.height * 0.25);
      const hKey = `${state.paletteId}-${state.mode}-${bandH}`;
      if (!state.cachedHorizonStrip || state.cachedHorizonKey !== hKey) {
        const strip = document.createElement('canvas');
        strip.width = 1;
        strip.height = bandH;
        const sctx = strip.getContext('2d');
        const grad = sctx.createLinearGradient(0, 0, 0, bandH);
        grad.addColorStop(0.0, hexAlpha(m.skyTop, 0.92));
        grad.addColorStop(0.28, hexAlpha(m.horizon, 0.78));
        grad.addColorStop(0.62, hexAlpha(m.fog, 0.36));
        grad.addColorStop(1.0, hexAlpha(m.fog, 0.0));
        sctx.fillStyle = grad;
        sctx.fillRect(0, 0, 1, bandH);
        state.cachedHorizonStrip = strip;
        state.cachedHorizonKey = hKey;
      }
      ctx.globalAlpha = hazeStrength;
      ctx.drawImage(state.cachedHorizonStrip, 0, 0, 1, bandH, 0, 0, rect.width, bandH);
      ctx.globalAlpha = 1;
    }

    // 1. Place of Purchase — DIAMOND (per VISUAL_RULES.md)
    const pStart = map.project(purchasePt);
    if (pStart.x > -60 && pStart.x < rect.width + 60 && pStart.y > -60 && pStart.y < rect.height + 60) {
      ctx.save();
      ctx.translate(pStart.x, pStart.y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = m.purchaseFill;
      ctx.strokeStyle = m.purchaseStroke;
      ctx.lineWidth = 2.6;
      ctx.fillRect(-7.5, -7.5, 15, 15);
      ctx.strokeRect(-7.5, -7.5, 15, 15);
      ctx.restore();
      if (pStart.x > 46 && pStart.x < rect.width - 46 && pStart.y > safeTopLimit && pStart.y < safeBottomLimit) {
        drawCallout(ctx, pStart.x, pStart.y, 'محل الشراء', th, 24);
      }
    }

    // 2. Customer — CIRCLE (per VISUAL_RULES.md; "البيت" for customer, "الزبون" for courier/admin)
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
      ctx.beginPath();
      ctx.arc(pEnd.x, pEnd.y, 9.5, 0, Math.PI * 2);
      ctx.fillStyle = m.customerFill;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = m.customerStroke;
      ctx.stroke();
      ctx.restore();
      if (pEnd.x > 42 && pEnd.x < rect.width - 42 && pEnd.y > safeTopLimit && pEnd.y < safeBottomLimit) {
        drawCallout(ctx, pEnd.x, pEnd.y, state.customerLabel, th, -24);
      }
    }

    // 3. F4: Rider screen position & constant screen size (58px overview -> 148px follow)
    const pRider = map.project(lastRiderSample.pt);
    const riderPx = spec.riderPx;

    // 4. Night headlight cone lying on the 3D road plane ahead of the rider (soft falloff!)
    if (th.isNight && !info.signalLost) {
      const originGeo = offsetLonLat(lastRiderSample.pt, state.smoothHeading, 2.2);
      const farDistM = 42 + pitchFrac * 30;
      const farCenterGeo = offsetLonLat(lastRiderSample.pt, state.smoothHeading, farDistM);
      const farLeftGeo = offsetLonLat(farCenterGeo, state.smoothHeading - 90, 16);
      const farRightGeo = offsetLonLat(farCenterGeo, state.smoothHeading + 90, 16);
      const nearLeftGeo = offsetLonLat(originGeo, state.smoothHeading - 90, 1.6);
      const nearRightGeo = offsetLonLat(originGeo, state.smoothHeading + 90, 1.6);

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
      const ringRadius = riderPx * 0.34 + pulse * 6;
      const ringCenterY = pRider.y - riderPx * 0.12 * pitchFrac;
      ctx.arc(pRider.x, ringCenterY, ringRadius, 0, Math.PI * 2);
      ctx.strokeStyle = m.signalLostRing;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.restore();
    }

    // 6. Select exact atlas frame matching map pitch (0..60 in 5-deg steps, zero ghosted cross-fade!)
    const relHeading = ((state.smoothHeading - bearing) % 360 + 360) % 360;
    const headingIdx = Math.round(relHeading / 5) % 72;
    const leanIdx = state.currentLean === 'left' ? 0 : state.currentLean === 'right' ? 2 : 1;
    const spritePitch = spec.spritePitch;
    state.lastSpritePitch = spritePitch;

    const shadowAlpha = th.isNight ? 0.92 : 0.88;
    const sh = atlasStore.getFrame({
      paletteId: state.paletteId,
      mode: state.mode,
      pitchDeg: spritePitch,
      leanIdx,
      headingIdx,
      shadowOnly: true,
      signalLost: false,
    });
    const sp = atlasStore.getFrame({
      paletteId: state.paletteId,
      mode: state.mode,
      pitchDeg: spritePitch,
      leanIdx,
      headingIdx,
      shadowOnly: false,
      signalLost: info.signalLost,
    });
    drawCell(ctx, sh, pRider.x, pRider.y, riderPx, shadowAlpha, spec.anchorY);
    drawCell(ctx, sp, pRider.x, pRider.y, riderPx, 1.0, spec.anchorY);

    if (info.signalLost) {
      const sec = Math.max(1, info.lostSec || 1);
      drawCallout(ctx, pRider.x, pRider.y, `انقطع الاتصال · منذ ${sec} ث`, th, -riderPx * 0.58 - 8);
    }
  }

  // Pre-warm initial theme follow frames AND every pitch/heading step along M3 flight (0 cache misses during M3!)
  function prewarmM3(palId = state.paletteId, md = state.mode) {
    const warmedHeadings = new Set();
    let simBear = 0;
    for (let s = 0; s <= 48; s++) {
      const tSec = 8.0 + (s / 48) * 7.2;
      const activeT = getActiveTravelTime(tSec);
      const d = interpolateSampledDistance(gpsSamples, activeT, route);
      const h = sampleSmoothHeading(route, d);
      const side = sampleCameraSide(d);
      const f = tSec < 14 ? easeInOutCubic((tSec - 8) / 6) : 1;
      const followBear = ((h + side * 30) % 360 + 360) % 360;
      simBear = s === 0 ? 0 : lerpAngleDeg(simBear, followBear, 0.08);
      for (const candBear of [lerpAngleDeg(0, followBear, f), lerpAngleDeg(0, simBear, f)]) {
        const rel = ((h - candBear) % 360 + 360) % 360;
        const hi = Math.round(rel / 5) % 72;
        for (let dhi = -3; dhi <= 3; dhi++) {
          warmedHeadings.add((hi + dhi + 72) % 72);
        }
      }
    }
    for (let qPitch = 0; qPitch <= 60; qPitch += 5) {
      for (const idx of warmedHeadings) {
        for (let li = 0; li < 3; li++) {
          atlasStore.getFrame({ paletteId: palId, mode: md, pitchDeg: qPitch, leanIdx: li, headingIdx: idx, shadowOnly: false, signalLost: false });
          atlasStore.getFrame({ paletteId: palId, mode: md, pitchDeg: qPitch, leanIdx: li, headingIdx: idx, shadowOnly: true, signalLost: false });
        }
      }
    }
  }
  atlasStore.prewarmFollow(paletteId, mode);
  prewarmM3(paletteId, mode);

  // ---------- Main 60fps RAF Loop (with canal shimmer & frame-time telemetry hook!) ----------
  let lastFrameMs = performance.now();
  let lastShimmerUpdateMs = 0;
  let rafId = 0;
  let inEvaluate = false;
  let inFlightEase = false;

  // Keep overlay synced on interactive map drag/zoom even when paused (never double-fire inside evaluateAt or flight ease!)
  map.on('move', () => {
    if (!inEvaluate && !inFlightEase && !state.playing && !state.destroyed) {
      renderOverlay(getPhaseInfo(state.simTime));
    }
  });

  function tick(now) {
    if (state.destroyed) return;
    const dtMs = Math.min(100, Math.max(1, now - lastFrameMs));
    lastFrameMs = now;
    const dtSec = dtMs / 1000;

    if (state.playing) {
      state.shimmerClock += dtSec;
      if (state.styleReady && now - lastShimmerUpdateMs > 120 && map.getLayer('canal-shimmer')) {
        lastShimmerUpdateMs = now;
        const op = 0.22 + 0.22 * (0.5 + 0.5 * Math.sin(state.shimmerClock * 1.15));
        map.setPaintProperty('canal-shimmer', 'line-opacity', op);
      }
      evaluateAt(state.simTime + dtSec, dtSec, false);
      if (window.__onMapFrame) window.__onMapFrame(dtMs);
    }

    rafId = requestAnimationFrame(tick);
  }

  rafId = requestAnimationFrame(tick);

  return {
    map,
    state,
    route,
    preparedOsm,
    overviewCenter,
    computeOverviewZoom: (pad = state.safePadding) => computeOverviewZoom(refreshCachedRect(), pad),
    setTheme(newPaletteId, newMode) {
      setTheme(newPaletteId, newMode);
      prewarmM3(newPaletteId, newMode);
    },
    setSafePadding(pad) {
      state.safePadding = {
        top: Math.max(0, Math.round(pad?.top || 0)),
        bottom: Math.max(0, Math.round(pad?.bottom || 0)),
        left: Math.max(0, Math.round(pad?.left || 0)),
        right: Math.max(0, Math.round(pad?.right || 0)),
      };
    },
    setCustomerLabel(label) {
      state.customerLabel = label || 'الزبون';
    },
    setPlaying(v) {
      state.playing = !!v;
    },
    seekTo(tSec, snap = true) {
      inFlightEase = false;
      evaluateAt(tSec, 0.016, snap);
    },
    getDebugMetrics() {
      const pStart = map.project(purchasePt);
      const pEnd = map.project(customerPt);
      const pRider = map.project(lastRiderSample.pt);
      const pitch = map.getPitch();
      const spec = getSpriteSpec(pitch);
      return {
        mapPitch: Number(pitch.toFixed(2)),
        spritePitch: state.lastSpritePitch,
        specSpritePitch: spec.spritePitch,
        anchorY: Number(spec.anchorY.toFixed(4)),
        riderPx: Number(spec.riderPx.toFixed(1)),
        pStart: { x: Number(pStart.x.toFixed(1)), y: Number(pStart.y.toFixed(1)) },
        pEnd: { x: Number(pEnd.x.toFixed(1)), y: Number(pEnd.y.toFixed(1)) },
        pRider: { x: Number(pRider.x.toFixed(1)), y: Number(pRider.y.toFixed(1)) },
        safePadding: { ...state.safePadding },
        customerLabel: state.customerLabel,
      };
    },
    prewarmM3,
    resize() {
      map.resize();
      refreshCachedRect();
      renderOverlay(getPhaseInfo(state.simTime));
    },
    destroy() {
      state.destroyed = true;
      cancelAnimationFrame(rafId);
      map.remove();
    },
  };
}
