// Meshwar Map Engine — Real OSM Minya al-Qamh Canvas Renderer, Dijkstra Router & Motion Interpolator
// Designed for 60fps DPR-sharp rendering with Google-Maps-achievable vector styling.

export class MapGraph {
  constructor(osm) {
    this.osm = osm;
    this.centerLon = osm.center[0];
    this.centerLat = osm.center[1];
    this.mPerDegLat = 111132;
    this.mPerDegLon = 111320 * Math.cos((this.centerLat * Math.PI) / 180);

    // Pre-project all geometry to local meters (+x east, +y south for canvas)
    this.roads = osm.roads.map((r) => ({
      t: r.t,
      n: r.n || '',
      pts: r.pts.map((p) => this.project(p[0], p[1])),
    }));
    this.waterways = osm.waterways.map((w) => ({
      t: w.t,
      n: w.n || '',
      closed: !!w.closed,
      pts: w.pts.map((p) => this.project(p[0], p[1])),
    }));
    this.railways = osm.railways.map((r) => ({
      pts: r.pts.map((p) => this.project(p[0], p[1])),
    }));
    this.buildings = osm.buildings.map((b) => b.map((p) => this.project(p[0], p[1])));
    this.landuse = osm.landuse.map((l) => ({
      t: l.t,
      pts: l.pts.map((p) => this.project(p[0], p[1])),
    }));
    this.places = osm.places.map((pl) => ({
      t: pl.t,
      n: pl.n,
      pt: this.project(pl.pt[0], pl.pt[1]),
    }));

    this.roadLabels = this._buildRoadLabels();
    this._buildGraph();
  }

  project(lon, lat) {
    return {
      x: (lon - this.centerLon) * this.mPerDegLon,
      y: -(lat - this.centerLat) * this.mPerDegLat,
    };
  }

  _buildRoadLabels() {
    const bestByName = new Map();
    const prio = { primary: 4, secondary: 3, tertiary: 2, residential: 1, service: 0 };
    for (const r of this.roads) {
      if (!r.n || r.t === 'service') continue;
      let len = 0;
      for (let i = 0; i < r.pts.length - 1; i++) {
        len += Math.hypot(r.pts[i + 1].x - r.pts[i].x, r.pts[i + 1].y - r.pts[i].y);
      }
      if (len < 75) continue;
      const prev = bestByName.get(r.n);
      const score = (prio[r.t] || 0) * 1000 + len;
      if (!prev || score > prev.score) {
        const half = len * 0.5;
        let acc = 0;
        let mx = r.pts[0].x;
        let my = r.pts[0].y;
        let ang = 0;
        for (let i = 0; i < r.pts.length - 1; i++) {
          const seg = Math.hypot(r.pts[i + 1].x - r.pts[i].x, r.pts[i + 1].y - r.pts[i].y);
          if (acc + seg >= half && seg > 0.1) {
            const f = (half - acc) / seg;
            mx = r.pts[i].x + (r.pts[i + 1].x - r.pts[i].x) * f;
            my = r.pts[i].y + (r.pts[i + 1].y - r.pts[i].y) * f;
            ang = Math.atan2(r.pts[i + 1].y - r.pts[i].y, r.pts[i + 1].x - r.pts[i].x);
            break;
          }
          acc += seg;
        }
        if (ang > Math.PI / 2) ang -= Math.PI;
        if (ang < -Math.PI / 2) ang += Math.PI;
        bestByName.set(r.n, {
          name: r.n,
          type: r.t,
          x: mx,
          y: my,
          ang,
          prio: prio[r.t] || 1,
          score,
        });
      }
    }
    return [...bestByName.values()].sort((a, b) => b.score - a.score);
  }

  _buildGraph() {
    const keyOf = (pt) => `${Math.round(pt.x * 2)},${Math.round(pt.y * 2)}`;
    const nodeIndex = new Map();
    const nodes = [];
    const adj = [];

    const getId = (pt) => {
      const k = keyOf(pt);
      let id = nodeIndex.get(k);
      if (id === undefined) {
        id = nodes.length;
        nodeIndex.set(k, id);
        nodes.push({ id, x: pt.x, y: pt.y });
        adj.push([]);
      }
      return id;
    };

    const weightMul = {
      primary: 0.82,
      secondary: 0.88,
      tertiary: 0.94,
      residential: 1.0,
      service: 1.35,
    };

    for (const r of this.roads) {
      const mul = weightMul[r.t] || 1.0;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const a = getId(r.pts[i]);
        const b = getId(r.pts[i + 1]);
        if (a === b) continue;
        const dist = Math.hypot(nodes[b].x - nodes[a].x, nodes[b].y - nodes[a].y);
        const w = dist * mul;
        adj[a].push({ to: b, dist, w });
        adj[b].push({ to: a, dist, w });
      }
    }

    const visited = new Uint8Array(nodes.length);
    let bestComp = [];
    for (let i = 0; i < nodes.length; i++) {
      if (visited[i]) continue;
      const comp = [];
      const stack = [i];
      visited[i] = 1;
      while (stack.length) {
        const u = stack.pop();
        comp.push(u);
        for (const e of adj[u]) {
          if (!visited[e.to]) {
            visited[e.to] = 1;
            stack.push(e.to);
          }
        }
      }
      if (comp.length > bestComp.length) bestComp = comp;
    }

    this.nodes = nodes;
    this.adj = adj;
    this.mainNodes = bestComp;
    this.inMain = new Uint8Array(nodes.length);
    for (const id of bestComp) this.inMain[id] = 1;
  }

  snapLonLat(lon, lat) {
    const p = this.project(lon, lat);
    return this.snapXY(p.x, p.y);
  }

  snapXY(x, y) {
    let bestId = this.mainNodes[0];
    let bestD2 = Infinity;
    for (let i = 0; i < this.mainNodes.length; i++) {
      const id = this.mainNodes[i];
      const n = this.nodes[id];
      const d2 = (n.x - x) * (n.x - x) + (n.y - y) * (n.y - y);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestId = id;
      }
    }
    return bestId;
  }

  shortestPath(startId, endId) {
    if (startId === endId) {
      const n = this.nodes[startId];
      return { pts: [{ x: n.x, y: n.y }], cumDist: [0], totalMeters: 0, nodeIds: [startId] };
    }
    const N = this.nodes.length;
    const dist = new Float64Array(N);
    dist.fill(Infinity);
    const prev = new Int32Array(N);
    prev.fill(-1);

    const heapId = [];
    const heapD = [];
    const push = (id, d) => {
      heapId.push(id);
      heapD.push(d);
      let i = heapId.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapD[p] <= heapD[i]) break;
        [heapId[p], heapId[i]] = [heapId[i], heapId[p]];
        [heapD[p], heapD[i]] = [heapD[i], heapD[p]];
        i = p;
      }
    };
    const pop = () => {
      const topId = heapId[0];
      const topD = heapD[0];
      const lastId = heapId.pop();
      const lastD = heapD.pop();
      if (heapId.length > 0) {
        heapId[0] = lastId;
        heapD[0] = lastD;
        let i = 0;
        const len = heapId.length;
        while (true) {
          let s = i;
          const l = (i << 1) + 1;
          const r = l + 1;
          if (l < len && heapD[l] < heapD[s]) s = l;
          if (r < len && heapD[r] < heapD[s]) s = r;
          if (s === i) break;
          [heapId[s], heapId[i]] = [heapId[i], heapId[s]];
          [heapD[s], heapD[i]] = [heapD[i], heapD[s]];
          i = s;
        }
      }
      return [topId, topD];
    };

    dist[startId] = 0;
    push(startId, 0);

    while (heapId.length > 0) {
      const [u, du] = pop();
      if (du > dist[u]) continue;
      if (u === endId) break;
      const edges = this.adj[u];
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const nd = du + e.w;
        if (nd < dist[e.to]) {
          dist[e.to] = nd;
          prev[e.to] = u;
          push(e.to, nd);
        }
      }
    }

    const revIds = [];
    let cur = endId;
    while (cur !== -1) {
      revIds.push(cur);
      if (cur === startId) break;
      cur = prev[cur];
    }
    revIds.reverse();
    if (revIds[0] !== startId) {
      const a = this.nodes[startId];
      const b = this.nodes[endId];
      return {
        pts: [{ x: a.x, y: a.y }, { x: b.x, y: b.y }],
        cumDist: [0, Math.hypot(b.x - a.x, b.y - a.y)],
        totalMeters: Math.hypot(b.x - a.x, b.y - a.y),
        nodeIds: [startId, endId],
      };
    }

    const pts = revIds.map((id) => ({ x: this.nodes[id].x, y: this.nodes[id].y }));
    const cumDist = [0];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      cumDist.push(total);
    }
    return { pts, cumDist, totalMeters: total, nodeIds: revIds };
  }

  samplePath(path, dMeters) {
    const { pts, cumDist, totalMeters } = path;
    if (pts.length === 1 || totalMeters <= 0.01) {
      return { x: pts[0].x, y: pts[0].y, angle: 0, segIdx: 0 };
    }
    const d = Math.max(0, Math.min(totalMeters, dMeters));
    let lo = 0;
    let hi = cumDist.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cumDist[mid] <= d) lo = mid;
      else hi = mid - 1;
    }
    const segLen = Math.max(0.0001, cumDist[lo + 1] - cumDist[lo]);
    const t = (d - cumDist[lo]) / segLen;
    const a = pts[lo];
    const b = pts[lo + 1];
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      angle: Math.atan2(b.y - a.y, b.x - a.x),
      segIdx: lo,
    };
  }
}

export function lerpAngle(a, b, t) {
  const diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return a + diff * t;
}

export class CourierTrackAgent {
  constructor(path, options = {}) {
    this.path = path;
    this.speedMps = options.speedMps || 8.5;
    this.sampleIntervalMs = options.sampleIntervalMs || 1200;
    this.loop = !!options.loop;
    this.distance = options.startDist || 0;
    this.prevSampleDist = this.distance;
    this.targetSampleDist = Math.min(path.totalMeters, this.distance + this.speedMps * (this.sampleIntervalMs / 1000));
    this.sampleElapsed = 0;
    const init = sampleInit(path, this.distance);
    this.x = init.x;
    this.y = init.y;
    this.angle = init.angle;
    this.arrived = false;
  }

  setProgress(distMeters, graph) {
    this.distance = Math.max(0, Math.min(this.path.totalMeters, distMeters));
    this.prevSampleDist = this.distance;
    this.targetSampleDist = Math.min(
      this.path.totalMeters,
      this.distance + this.speedMps * (this.sampleIntervalMs / 1000)
    );
    this.sampleElapsed = 0;
    const s = graph.samplePath(this.path, this.distance);
    this.x = s.x;
    this.y = s.y;
    this.angle = s.angle;
    this.arrived = this.distance >= this.path.totalMeters - 1;
  }

  update(dtMs, graph, paused = false) {
    if (paused || this.arrived) return;
    this.sampleElapsed += dtMs;
    while (this.sampleElapsed >= this.sampleIntervalMs) {
      this.sampleElapsed -= this.sampleIntervalMs;
      this.prevSampleDist = this.targetSampleDist;
      if (this.prevSampleDist >= this.path.totalMeters - 0.5) {
        if (this.loop) {
          this.prevSampleDist = 0;
          this.targetSampleDist = Math.min(this.path.totalMeters, this.speedMps * (this.sampleIntervalMs / 1000));
        } else {
          this.distance = this.path.totalMeters;
          const end = graph.samplePath(this.path, this.distance);
          this.x = end.x;
          this.y = end.y;
          this.angle = end.angle;
          this.arrived = true;
          return;
        }
      } else {
        this.targetSampleDist = Math.min(
          this.path.totalMeters,
          this.prevSampleDist + this.speedMps * (this.sampleIntervalMs / 1000)
        );
      }
    }
    const frac = Math.max(0, Math.min(1, this.sampleElapsed / this.sampleIntervalMs));
    this.distance = this.prevSampleDist + (this.targetSampleDist - this.prevSampleDist) * frac;
    const sample = graph.samplePath(this.path, this.distance);
    this.x = sample.x;
    this.y = sample.y;
    const rotRate = Math.min(1, (dtMs / 1000) * 11);
    this.angle = lerpAngle(this.angle, sample.angle, rotRate);
  }
}

function sampleInit(path, d) {
  if (!path || path.pts.length < 2) {
    return { x: path?.pts?.[0]?.x || 0, y: path?.pts?.[0]?.y || 0, angle: 0 };
  }
  let idx = 0;
  while (idx < path.cumDist.length - 2 && path.cumDist[idx + 1] < d) idx++;
  const a = path.pts[idx];
  const b = path.pts[idx + 1];
  const seg = Math.max(0.001, path.cumDist[idx + 1] - path.cumDist[idx]);
  const f = Math.max(0, Math.min(1, (d - path.cumDist[idx]) / seg));
  return {
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    angle: Math.atan2(b.y - a.y, b.x - a.x),
  };
}

// Signature 36px Top-Down Delivery Motorcycle Marker
// On dark dashboard maps, uses a crisp light silhouette outline & lighter chassis so bodies never vanish.
// Free, busy, and lost are always distinguishable by geometry/shape alone.
export function drawMotorcycleMarker(ctx, sx, sy, angle, options = {}) {
  const {
    size = 36,
    status = 'live', // 'live' | 'free' | 'busy' | 'lost'
    selected = false,
    dark = false,
    pulse = 0,
  } = options;

  const scale = size / 36;
  ctx.save();
  ctx.translate(sx, sy);

  // Outer status/selection shape indicator (readable without color alone)
  if (status === 'lost') {
    const r = 19.5 * scale;
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([4 * scale, 3 * scale]);
    ctx.arc(0, 0, r + pulse * 3.5 * scale, 0, Math.PI * 2);
    ctx.strokeStyle = dark ? 'rgba(226, 232, 240, 0.72)' : 'rgba(20, 23, 28, 0.5)';
    ctx.lineWidth = 1.7 * scale;
    ctx.stroke();
    ctx.restore();
  } else if (status === 'busy' && dark) {
    // Busy: subtle chamfered square frame distinguishes busy from circular free/live
    const half = 17.5 * scale;
    roundRectPath(ctx, -half, -half, half * 2, half * 2, 5 * scale);
    ctx.strokeStyle = selected ? '#FFC629' : 'rgba(218, 226, 238, 0.45)';
    ctx.lineWidth = (selected ? 2.2 : 1.4) * scale;
    ctx.stroke();
  } else if (selected || status === 'live') {
    const ringR = (17 + pulse * 7) * scale;
    ctx.beginPath();
    ctx.arc(0, 0, ringR, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 198, 41, ${(1 - pulse) * (selected ? 0.92 : 0.55)})`;
    ctx.lineWidth = (selected ? 2.5 : 1.9) * scale;
    ctx.stroke();
  }

  // Ground shadow
  ctx.save();
  ctx.translate(1.5 * scale, 2.6 * scale);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  ctx.beginPath();
  ctx.ellipse(0, 0, 15.8, 8.6, 0, 0, Math.PI * 2);
  ctx.fillStyle = dark ? 'rgba(0, 0, 0, 0.65)' : 'rgba(20, 23, 28, 0.24)';
  ctx.fill();
  ctx.restore();

  // Rotate to heading (+X = forward)
  ctx.rotate(angle);
  ctx.scale(scale, scale);

  const ink = '#14171C';
  const isLost = status === 'lost';
  const outlineCol = dark ? (isLost ? '#B4BECB' : '#F2F5FA') : ink;

  // F7: On dark maps, draw a crisp light silhouette under-outline so the whole bike reads clearly at 100% zoom
  if (dark) {
    ctx.save();
    ctx.strokeStyle = outlineCol;
    ctx.lineWidth = 2.6;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    roundRectPath(ctx, -16.8, -2.7, 7, 5.4, 2.2);
    ctx.stroke();
    roundRectPath(ctx, 10.0, -2.5, 7, 5.0, 2.2);
    ctx.stroke();
    roundRectPath(ctx, -6.2, -4.7, 16, 9.4, 3.8);
    ctx.stroke();
    roundRectPath(ctx, -14.4, -7.0, 11.0, 14.0, 2.6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(7.4, -10.6);
    ctx.quadraticCurveTo(9.4, 0, 7.4, 10.6);
    ctx.lineWidth = 4.4;
    ctx.stroke();
    ctx.restore();
  }

  const boxFill =
    status === 'live' || status === 'free'
      ? '#FFC629'
      : status === 'busy'
        ? '#E6ECF5'
        : '#7F8897';
  const chassisFill = dark ? (isLost ? '#5D6675' : '#4C586B') : isLost ? '#4E5663' : '#232933';
  const fenderFill = dark ? (isLost ? '#6A7382' : '#5E6B80') : isLost ? '#5D6572' : '#2C333F';
  const jacketFill = dark ? (isLost ? '#697383' : '#3E4859') : isLost ? '#596270' : '#1E242D';

  // Rear tire
  roundRectPath(ctx, -16.5, -2.5, 6.5, 5, 2);
  ctx.fillStyle = dark ? '#272E3A' : ink;
  ctx.fill();

  // Front tire
  roundRectPath(ctx, 10.2, -2.2, 6.6, 4.4, 2);
  ctx.fillStyle = dark ? '#272E3A' : ink;
  ctx.fill();

  // Front fender + headlight
  roundRectPath(ctx, 8.8, -2.9, 5.8, 5.8, 2.4);
  ctx.fillStyle = fenderFill;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1;
  ctx.stroke();

  if (!isLost) {
    ctx.beginPath();
    ctx.ellipse(14.5, 0, 1.2, 2.2, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#FFF4C2';
    ctx.fill();
  }

  // Chassis / fuel tank
  roundRectPath(ctx, -6, -4.4, 15.5, 8.8, 3.6);
  ctx.fillStyle = chassisFill;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Handlebars
  ctx.beginPath();
  ctx.moveTo(7.4, -10.2);
  ctx.quadraticCurveTo(9.2, 0, 7.4, 10.2);
  ctx.strokeStyle = dark ? '#202631' : ink;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(7.8, -6.5);
  ctx.quadraticCurveTo(8.9, 0, 7.8, 6.5);
  ctx.strokeStyle = '#CFD7E3';
  ctx.lineWidth = 1.0;
  ctx.stroke();

  // Rear delivery box
  roundRectPath(ctx, -14.2, -6.8, 10.6, 13.6, 2.4);
  ctx.fillStyle = boxFill;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Shape distinction on box (readable without color alone)
  if (status === 'busy') {
    ctx.beginPath();
    ctx.moveTo(-12.4, -4.6);
    ctx.lineTo(-5.4, 4.6);
    ctx.moveTo(-12.4, 1.2);
    ctx.lineTo(-8.8, 5.2);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  } else if (status === 'lost') {
    ctx.beginPath();
    ctx.moveTo(-11.5, -3.5);
    ctx.lineTo(-6.3, 3.5);
    ctx.moveTo(-6.3, -3.5);
    ctx.lineTo(-11.5, 3.5);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.7;
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(-9.0, -6.0);
    ctx.lineTo(-9.0, 6.0);
    ctx.strokeStyle = 'rgba(20,23,28,0.38)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = '#C62828';
    ctx.fillRect(-14.6, -2.0, 1.1, 4.0);
  }

  // Rider shoulders
  ctx.beginPath();
  ctx.moveTo(-2.8, -5.8);
  ctx.quadraticCurveTo(2.4, -7.2, 6.8, -6.8);
  ctx.lineTo(6.8, 6.8);
  ctx.quadraticCurveTo(2.4, 7.2, -2.8, 5.8);
  ctx.closePath();
  ctx.fillStyle = jacketFill;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.0;
  ctx.stroke();

  // Rider helmet + forward visor
  ctx.beginPath();
  ctx.ellipse(0.6, 0, 5.0, 4.4, 0, 0, Math.PI * 2);
  ctx.fillStyle = isLost ? '#D0D6E0' : '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.3;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(1.0, 0, 3.9, -0.78, 0.78);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2.0;
  ctx.lineCap = 'round';
  ctx.stroke();

  ctx.restore();
}

function roundRectPath(ctx, x, y, w, h, r) {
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

// F12: Draw a polyline with smooth rounded corners (quadratic corner fillets)
function traceRoundedPolyline(ctx, screenPts, cornerRadius = 11) {
  if (screenPts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(screenPts[0].x, screenPts[0].y);
  if (screenPts.length === 2) {
    ctx.lineTo(screenPts[1].x, screenPts[1].y);
    return;
  }
  for (let i = 1; i < screenPts.length - 1; i++) {
    const prev = screenPts[i - 1];
    const curr = screenPts[i];
    const next = screenPts[i + 1];
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 1 || len2 < 1) {
      ctx.lineTo(curr.x, curr.y);
      continue;
    }
    const r = Math.min(cornerRadius, len1 * 0.42, len2 * 0.42);
    const p1x = curr.x + (v1x / len1) * r;
    const p1y = curr.y + (v1y / len1) * r;
    const p2x = curr.x + (v2x / len2) * r;
    const p2y = curr.y + (v2y / len2) * r;
    ctx.lineTo(p1x, p1y);
    ctx.quadraticCurveTo(curr.x, curr.y, p2x, p2y);
  }
  const last = screenPts[screenPts.length - 1];
  ctx.lineTo(last.x, last.y);
}

// Compute exact screen-space bounding box of a place pin + callout so street labels yield to it (F11)
export function getPinObstacleBox(ctx, sx, sy, label = '') {
  const boxes = [{ x: sx, y: sy, w: 34, h: 34 }];
  if (label) {
    ctx.save();
    ctx.font = '600 11px Alexandria, sans-serif';
    const tw = ctx.measureText(label).width;
    ctx.restore();
    boxes.push({ x: sx, y: sy - 24, w: tw + 30, h: 38 });
  }
  return boxes;
}

export const MAP_THEMES = {
  light: {
    bg: '#EEF0F3',
    landResidential: '#E6E9EE',
    landPark: '#DBE5DB',
    landFarmland: '#E7EBE6',
    landCommercial: '#E3E6EC',
    water: '#C6DCF0',
    waterStroke: '#AEC9E3',
    buildingFill: '#D9DFE8',
    buildingStroke: '#C5CDD9',
    railTrack: '#B8C0CC',
    railTick: '#8E98A8',
    roads: {
      service: { casing: null, fill: '#E2E6EC', w: 2.2 },
      residential: { casing: '#D1D7E0', fill: '#FFFFFF', w: 4.0, cw: 5.8 },
      tertiary: { casing: '#C2C9D4', fill: '#FFFFFF', w: 5.8, cw: 7.8 },
      secondary: { casing: '#B0B9C7', fill: '#FAFBFD', w: 7.5, cw: 9.8 },
      primary: { casing: '#9AA5B5', fill: '#F7F8FA', w: 9.4, cw: 12.2 },
    },
    labelFill: '#4B5563',
    labelHalo: '#EEF0F3',
    placeFill: '#14171C',
    routePast: 'rgba(130, 140, 155, 0.55)',
    routeCasing: '#14171C',
    routeActive: '#FFC629',
    attrText: '#4A515C',
    attrBg: 'rgba(238, 240, 243, 0.86)',
  },
  dark: {
    bg: '#12161C',
    landResidential: '#161B23',
    landPark: '#17231D',
    landFarmland: '#151D1A',
    landCommercial: '#1A2029',
    water: '#172C40',
    waterStroke: '#1E3952',
    buildingFill: '#1F2631',
    buildingStroke: '#2A3342',
    railTrack: '#313946',
    railTick: '#4C5667',
    roads: {
      service: { casing: null, fill: '#1C222B', w: 2.0 },
      residential: { casing: '#0E1217', fill: '#232B36', w: 3.6, cw: 5.2 },
      tertiary: { casing: '#0B0E13', fill: '#2B3544', w: 5.2, cw: 7.0 },
      secondary: { casing: '#090C10', fill: '#344052', w: 6.8, cw: 9.0 },
      primary: { casing: '#07090D', fill: '#425066', w: 8.6, cw: 11.2 },
    },
    labelFill: '#9AA5B4',
    labelHalo: '#12161C',
    placeFill: '#E6EAF0',
    routePast: 'rgba(138, 148, 164, 0.4)',
    routeCasing: '#090B0E',
    routeActive: '#FFC629',
    attrText: '#9AA5B4',
    attrBg: 'rgba(18, 22, 28, 0.86)',
  },
};

export class MapCanvas {
  constructor(canvas, graph, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.graph = graph;
    this.themeName = options.theme || 'light';
    this.cam = {
      x: options.x || 0,
      y: options.y || 0,
      scale: options.scale || 0.72,
      targetX: options.x || 0,
      targetY: options.y || 0,
      targetScale: options.scale || 0.72,
      offsetY: options.offsetY || 0,
    };
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = 0;
    this.height = 0;
    this.userPanned = false;
    this._bindInteractions(options.interactive !== false);
    this.resize();
  }

  _bindInteractions(enabled) {
    if (!enabled) return;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      this.cam.x -= dx / this.cam.scale;
      this.cam.y -= dy / this.cam.scale;
      this.cam.targetX = this.cam.x;
      this.cam.targetY = this.cam.y;
      if (Math.hypot(dx, dy) > 1.5) this.userPanned = true;
    });
    const endDrag = () => {
      dragging = false;
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 0.9 : 1.11;
        this.cam.targetScale = Math.max(0.24, Math.min(2.4, this.cam.targetScale * factor));
      },
      { passive: false }
    );
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = rect.width;
    this.height = rect.height;
    const pw = Math.round(rect.width * this.dpr);
    const ph = Math.round(rect.height * this.dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
  }

  setTarget(x, y, scale, instant = false) {
    this.cam.targetX = x;
    this.cam.targetY = y;
    if (scale !== undefined) this.cam.targetScale = scale;
    if (instant) {
      this.cam.x = x;
      this.cam.y = y;
      if (scale !== undefined) this.cam.scale = scale;
    }
  }

  stepCamera(dtMs, reducedMotion = false) {
    if (reducedMotion) {
      this.cam.x = this.cam.targetX;
      this.cam.y = this.cam.targetY;
      this.cam.scale = this.cam.targetScale;
      return;
    }
    const alpha = 1 - Math.exp(-(dtMs / 1000) * 6.5);
    this.cam.x += (this.cam.targetX - this.cam.x) * alpha;
    this.cam.y += (this.cam.targetY - this.cam.y) * alpha;
    this.cam.scale += (this.cam.targetScale - this.cam.scale) * alpha;
  }

  worldToScreen(wx, wy) {
    return {
      x: (wx - this.cam.x) * this.cam.scale + this.width * 0.5,
      y: (wy - this.cam.y) * this.cam.scale + this.height * 0.5 + this.cam.offsetY,
    };
  }

  render(overlayFn, options = {}) {
    if (this.width === 0 || this.height === 0) this.resize();
    if (this.width === 0 || this.height === 0) return;
    const ctx = this.ctx;
    const th = MAP_THEMES[this.themeName] || MAP_THEMES.light;
    const sc = this.cam.scale;
    const cx = this.width * 0.5;
    const cy = this.height * 0.5 + this.cam.offsetY;
    const camX = this.cam.x;
    const camY = this.cam.y;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    ctx.fillStyle = th.bg;
    ctx.fillRect(0, 0, this.width, this.height);

    const toX = (wx) => (wx - camX) * sc + cx;
    const toY = (wy) => (wy - camY) * sc + cy;

    const pad = 120 / sc;
    const minWX = camX - (cx + 120) / sc - pad;
    const maxWX = camX + (this.width - cx + 120) / sc + pad;
    const minWY = camY - (cy + 120) / sc - pad;
    const maxWY = camY + (this.height - cy + 120) / sc + pad;

    const inBounds = (pts) => {
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (p.x >= minWX && p.x <= maxWX && p.y >= minWY && p.y <= maxWY) return true;
      }
      return false;
    };

    // 2. Landuse
    for (const lu of this.graph.landuse) {
      if (!inBounds(lu.pts)) continue;
      ctx.beginPath();
      ctx.moveTo(toX(lu.pts[0].x), toY(lu.pts[0].y));
      for (let i = 1; i < lu.pts.length; i++) ctx.lineTo(toX(lu.pts[i].x), toY(lu.pts[i].y));
      ctx.closePath();
      ctx.fillStyle =
        lu.t === 'park'
          ? th.landPark
          : lu.t === 'farmland'
            ? th.landFarmland
            : lu.t === 'commercial'
              ? th.landCommercial
              : th.landResidential;
      ctx.fill();
    }

    // 3. Waterways
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const w of this.graph.waterways) {
      if (!inBounds(w.pts)) continue;
      ctx.beginPath();
      ctx.moveTo(toX(w.pts[0].x), toY(w.pts[0].y));
      for (let i = 1; i < w.pts.length; i++) ctx.lineTo(toX(w.pts[i].x), toY(w.pts[i].y));
      if (w.closed) {
        ctx.closePath();
        ctx.fillStyle = th.water;
        ctx.fill();
        ctx.strokeStyle = th.waterStroke;
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        const ww = Math.max(3, 11 * sc);
        ctx.strokeStyle = th.waterStroke;
        ctx.lineWidth = ww + 1.5;
        ctx.stroke();
        ctx.strokeStyle = th.water;
        ctx.lineWidth = ww;
        ctx.stroke();
      }
    }

    // 4. Buildings
    if (sc > 0.35 && this.graph.buildings.length > 0) {
      ctx.fillStyle = th.buildingFill;
      ctx.strokeStyle = th.buildingStroke;
      ctx.lineWidth = 1;
      for (const b of this.graph.buildings) {
        if (!inBounds(b)) continue;
        ctx.beginPath();
        ctx.moveTo(toX(b[0].x), toY(b[0].y));
        for (let i = 1; i < b.length; i++) ctx.lineTo(toX(b[i].x), toY(b[i].y));
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // 5. Railways
    if (this.graph.railways.length > 0) {
      ctx.save();
      ctx.beginPath();
      for (const rail of this.graph.railways) {
        if (!inBounds(rail.pts)) continue;
        ctx.moveTo(toX(rail.pts[0].x), toY(rail.pts[0].y));
        for (let i = 1; i < rail.pts.length; i++) ctx.lineTo(toX(rail.pts[i].x), toY(rail.pts[i].y));
      }
      ctx.strokeStyle = th.railTrack;
      ctx.lineWidth = Math.max(1.5, 2.2 * Math.min(1.4, sc));
      ctx.stroke();
      ctx.setLineDash([2, 6]);
      ctx.strokeStyle = th.railTick;
      ctx.lineWidth = Math.max(3, 4.4 * Math.min(1.3, sc));
      ctx.stroke();
      ctx.restore();
    }

    // 6. Roads
    const widthFactor = Math.max(0.55, Math.min(1.45, sc * 1.15));
    const order = ['service', 'residential', 'tertiary', 'secondary', 'primary'];

    for (const rt of order) {
      const st = th.roads[rt];
      if (!st.casing) continue;
      if (rt === 'service' && sc < 0.65) continue;
      ctx.beginPath();
      for (const r of this.graph.roads) {
        if (r.t !== rt || !inBounds(r.pts)) continue;
        ctx.moveTo(toX(r.pts[0].x), toY(r.pts[0].y));
        for (let i = 1; i < r.pts.length; i++) ctx.lineTo(toX(r.pts[i].x), toY(r.pts[i].y));
      }
      ctx.strokeStyle = st.casing;
      ctx.lineWidth = st.cw * widthFactor;
      ctx.stroke();
    }

    for (const rt of order) {
      const st = th.roads[rt];
      if (rt === 'service' && sc < 0.65) continue;
      ctx.beginPath();
      for (const r of this.graph.roads) {
        if (r.t !== rt || !inBounds(r.pts)) continue;
        ctx.moveTo(toX(r.pts[0].x), toY(r.pts[0].y));
        for (let i = 1; i < r.pts.length; i++) ctx.lineTo(toX(r.pts[i].x), toY(r.pts[i].y));
      }
      ctx.strokeStyle = st.fill;
      ctx.lineWidth = st.w * widthFactor;
      ctx.stroke();
    }

    // 7. Street & Place Labels (F11: markers & callouts win; colliding labels are hidden)
    const obstacles = typeof options.getObstacles === 'function' ? options.getObstacles(ctx, { toX, toY }) : options.obstacles || [];
    this._renderLabels(ctx, th, toX, toY, sc, options, obstacles);

    // 8. Overlays
    if (overlayFn) {
      overlayFn(ctx, { toX, toY, scale: sc, theme: th, width: this.width, height: this.height });
    }

    // 9. OSM Attribution
    if (!options.hideAttribution) {
      const attr = '© OpenStreetMap contributors';
      ctx.font = '500 10px Alexandria, sans-serif';
      const tw = ctx.measureText(attr).width;
      const ax = options.attrRight ? this.width - tw - 14 : 10;
      const ay = options.attrTop !== undefined ? options.attrTop : this.height - 10;
      ctx.fillStyle = th.attrBg;
      roundRectPath(ctx, ax - 5, ay - 11, tw + 10, 15, 3);
      ctx.fill();
      ctx.fillStyle = th.attrText;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.direction = 'ltr';
      ctx.fillText(attr, ax, ay);
    }

    ctx.restore();
  }

  _renderLabels(ctx, th, toX, toY, sc, options = {}, obstacles = []) {
    const placed = [];
    // Pre-seed placed boxes with marker & callout obstacles so markers ALWAYS win (F11)
    for (let i = 0; i < obstacles.length; i++) {
      placed.push(obstacles[i]);
    }
    const collides = (x, y, w, h) => {
      for (let i = 0; i < placed.length; i++) {
        const b = placed[i];
        if (Math.abs(x - b.x) < (w + b.w) * 0.54 && Math.abs(y - b.y) < (h + b.h) * 0.62) {
          return true;
        }
      }
      return false;
    };

    const minY = options.labelMinY !== undefined ? options.labelMinY : 86;
    const maxY = options.attrTop !== undefined ? options.attrTop - 28 : this.height - 64;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.direction = 'rtl';
    ctx.lineJoin = 'round';

    for (const pl of this.graph.places) {
      if (pl.t === 'suburb') continue;
      const sx = toX(pl.pt.x);
      const sy = toY(pl.pt.y);
      if (sx < 48 || sx > this.width - 48 || sy < minY || sy > maxY) continue;
      const text = pl.t === 'station' ? 'محطة منيا القمح' : pl.n;
      ctx.font = pl.t === 'town' ? '600 12px Alexandria, sans-serif' : '600 11px Alexandria, sans-serif';
      const w = ctx.measureText(text).width + 16;
      const h = 20;
      if (collides(sx, sy, w, h)) continue;
      placed.push({ x: sx, y: sy, w, h });
      ctx.strokeStyle = th.labelHalo;
      ctx.lineWidth = 3.5;
      ctx.strokeText(text, sx, sy);
      ctx.fillStyle = th.placeFill;
      ctx.fillText(text, sx, sy);
    }

    ctx.font = '500 10.5px Alexandria, sans-serif';
    let count = 0;
    const maxLabels = sc > 0.7 ? 9 : 6;
    for (const lb of this.graph.roadLabels) {
      if (count >= maxLabels) break;
      if (sc < 0.65 && lb.prio < 2) continue;
      const sx = toX(lb.x);
      const sy = toY(lb.y);
      if (sx < 60 || sx > this.width - 60 || sy < minY || sy > maxY) continue;
      const shortName = lb.name.length > 22 ? lb.name.split(',')[0].trim() : lb.name;
      const w = ctx.measureText(shortName).width + 18;
      const h = 20;
      if (collides(sx, sy, w, h)) continue;
      placed.push({ x: sx, y: sy, w, h });
      ctx.strokeStyle = th.labelHalo;
      ctx.lineWidth = 3.2;
      ctx.strokeText(shortName, sx, sy);
      ctx.fillStyle = th.labelFill;
      ctx.fillText(shortName, sx, sy);
      count++;
    }
    ctx.restore();
  }
}

// Helper: Extract sub-polyline between startDist and endDist in screen coordinates
function sliceScreenPolyline(path, startDist, endDist, toX, toY) {
  const { pts, cumDist, totalMeters } = path;
  const sD = Math.max(0, Math.min(totalMeters, startDist));
  const eD = Math.max(sD, Math.min(totalMeters, endDist));
  if (eD - sD < 0.5 || pts.length < 2) return [];

  const interpAt = (d) => {
    let idx = 0;
    while (idx < cumDist.length - 2 && cumDist[idx + 1] < d) idx++;
    const seg = Math.max(0.0001, cumDist[idx + 1] - cumDist[idx]);
    const f = Math.max(0, Math.min(1, (d - cumDist[idx]) / seg));
    const wx = pts[idx].x + (pts[idx + 1].x - pts[idx].x) * f;
    const wy = pts[idx].y + (pts[idx + 1].y - pts[idx].y) * f;
    return { x: toX(wx), y: toY(wy), idx };
  };

  const pStart = interpAt(sD);
  const pEnd = interpAt(eD);
  const out = [{ x: pStart.x, y: pStart.y }];
  for (let i = pStart.idx + 1; i <= pEnd.idx; i++) {
    out.push({ x: toX(pts[i].x), y: toY(pts[i].y) });
  }
  out.push({ x: pEnd.x, y: pEnd.y });
  return out;
}

// F12: Split route with rounded corners + animated draw-in progress (0..1)
export function drawSplitRoute(ctx, path, currentDist, toX, toY, th, opts = {}) {
  const { pts, totalMeters } = path;
  if (!pts || pts.length < 2) return;

  const d = Math.max(0, Math.min(totalMeters, currentDist));
  const drawFraction = opts.drawFraction !== undefined ? Math.max(0, Math.min(1, opts.drawFraction)) : 1;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Past segment (faded dashed behind courier)
  if (d > 2 && !opts.hidePast) {
    const pastPts = sliceScreenPolyline(path, 0, d, toX, toY);
    if (pastPts.length >= 2) {
      traceRoundedPolyline(ctx, pastPts, 10);
      ctx.strokeStyle = th.routePast;
      ctx.lineWidth = 4;
      ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Remaining active route (animated draw-in from courier forward, rounded corners)
  const aheadEnd = d + (totalMeters - d) * drawFraction;
  if (aheadEnd - d > 1) {
    const aheadPts = sliceScreenPolyline(path, d, aheadEnd, toX, toY);
    if (aheadPts.length >= 2) {
      traceRoundedPolyline(ctx, aheadPts, 11);
      if (opts.dashed) ctx.setLineDash([8, 6]);
      ctx.strokeStyle = th.routeCasing;
      ctx.lineWidth = opts.width ? opts.width + 2.6 : 7.4;
      ctx.stroke();

      ctx.strokeStyle = opts.color || th.routeActive;
      ctx.lineWidth = opts.width || 4.6;
      ctx.stroke();
    }
  }

  ctx.restore();
}

// Distinct architectural pin markers:
// - 'shop': rotated diamond/square marker (purchase place)
// - 'dest': circular target marker with yellow ring (customer destination)
// - 'user': dark solid pin with soft accuracy halo (home screen)
export function drawPlacePin(ctx, sx, sy, opts = {}) {
  const { label = '', type = 'dest', dark = false, pulse = 0 } = opts;
  ctx.save();

  if (type === 'dest' && pulse > 0) {
    ctx.beginPath();
    ctx.arc(sx, sy, 10 + pulse * 18, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 198, 41, ${(1 - pulse) * 0.85})`;
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }

  if (type === 'shop') {
    // Distinct square/diamond shape for place of purchase (F5)
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(Math.PI / 4);
    roundRectPath(ctx, -6.5, -6.5, 13, 13, 2.5);
    ctx.fillStyle = dark ? '#F2F4F8' : '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = dark ? '#FFC629' : '#14171C';
    ctx.stroke();
    ctx.fillStyle = '#14171C';
    ctx.fillRect(-2.2, -2.2, 4.4, 4.4);
    ctx.restore();
  } else {
    // Circular pin for customer / user
    ctx.beginPath();
    ctx.arc(sx, sy, type === 'user' ? 7 : 6.5, 0, Math.PI * 2);
    ctx.fillStyle = type === 'user' ? '#14171C' : '#14171C';
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = type === 'dest' ? '#FFC629' : '#FFFFFF';
    ctx.stroke();

    if (type === 'user') {
      ctx.beginPath();
      ctx.arc(sx, sy, 15, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(20, 23, 28, 0.12)';
      ctx.fill();
    }
  }

  if (label) {
    ctx.font = '600 11px Alexandria, sans-serif';
    ctx.direction = 'rtl';
    const tw = ctx.measureText(label).width;
    const bw = tw + 16;
    const bh = 24;
    const bx = sx - bw / 2;
    const by = sy - 35;

    ctx.fillStyle = dark ? '#1C222B' : '#14171C';
    roundRectPath(ctx, bx, by, bw, bh, 6);
    ctx.fill();
    if (dark) {
      ctx.strokeStyle = type === 'shop' ? '#FFC629' : '#4A5568';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, sx, by + bh / 2 + 0.5);
  }

  ctx.restore();
}
