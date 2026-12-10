// Meshwar Explore Map Engine — Real OSM Minya al-Qamh Renderer, Dijkstra Router,
// Organic Delta Field Edge Layer, 3D Perspective Tilt/Bearing (Night) & Motion Interpolator.

export class MapGraph {
  constructor(osm) {
    this.osm = osm;
    this.centerLon = osm.center[0];
    this.centerLat = osm.center[1];
    this.mPerDegLat = 111132;
    this.mPerDegLon = 111320 * Math.cos((this.centerLat * Math.PI) / 180);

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

    this.deltaFields = this._buildDeltaFields();
    this.roadLabels = this._buildRoadLabels();
    this._buildGraph();
  }

  project(lon, lat) {
    return {
      x: (lon - this.centerLon) * this.mPerDegLon,
      y: -(lat - this.centerLat) * this.mPerDegLat,
    };
  }

  // Derive agricultural field parcels around the real edges of town where OSM street density drops off.
  _buildDeltaFields() {
    const cell = 135;
    const urbanCounts = new Map();
    const key = (gx, gy) => `${gx},${gy}`;

    for (const r of this.roads) {
      if (r.t === 'primary' || r.t === 'service') continue;
      for (const p of r.pts) {
        if (Math.abs(p.x) > 1900 || Math.abs(p.y) > 1900) continue;
        const gx = Math.floor(p.x / cell);
        const gy = Math.floor(p.y / cell);
        urbanCounts.set(key(gx, gy), (urbanCounts.get(key(gx, gy)) || 0) + 1);
      }
    }

    const isUrban = (gx, gy) => {
      if ((urbanCounts.get(key(gx, gy)) || 0) >= 3) return true;
      // Keep town core warm urban even across small gaps
      const cx = (gx + 0.5) * cell;
      const cy = (gy + 0.5) * cell;
      if (Math.hypot(cx - 40, cy + 40) < 420) return true;
      return false;
    };

    const fields = [];
    for (let gx = -12; gx <= 12; gx++) {
      for (let gy = -12; gy <= 12; gy++) {
        if (isUrban(gx, gy)) continue;
        const x0 = gx * cell;
        const y0 = gy * cell;
        const h = Math.abs(Math.sin(gx * 12.9898 + gy * 78.233) * 43758.5453) % 1;
        // Split each outer cell into two elongated Egyptian Delta feddan strips
        const splitHoriz = (gx + gy) % 2 === 0;
        const pad = 2.5;
        const subRects = splitHoriz
          ? [
              { rx: x0 + pad, ry: y0 + pad, rw: cell - pad * 2, rh: cell * (0.44 + h * 0.14) - pad * 2, t: h < 0.4 ? 0 : 1 },
              { rx: x0 + pad, ry: y0 + cell * (0.44 + h * 0.14) + pad, rw: cell - pad * 2, rh: cell * (0.56 - h * 0.14) - pad * 2, t: h < 0.5 ? 2 : 0 },
            ]
          : [
              { rx: x0 + pad, ry: y0 + pad, rw: cell * (0.45 + h * 0.12) - pad * 2, rh: cell - pad * 2, t: h < 0.45 ? 1 : 2 },
              { rx: x0 + cell * (0.45 + h * 0.12) + pad, ry: y0 + pad, rw: cell * (0.55 - h * 0.12) - pad * 2, rh: cell - pad * 2, t: h < 0.5 ? 0 : 1 },
            ];
        for (const r of subRects) {
          fields.push({
            pts: [
              { x: r.rx, y: r.ry },
              { x: r.rx + r.rw, y: r.ry },
              { x: r.rx + r.rw, y: r.ry + r.rh },
              { x: r.rx, y: r.ry + r.rh },
            ],
            tone: r.t,
            horiz: splitHoriz,
            x0: r.rx,
            y0: r.ry,
            w: r.rw,
            h: r.rh,
          });
        }
      }
    }
    return fields;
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

// Larger, richer top-down delivery motorcycle with soft contact shadow and night headlight cone
export function drawMotorcycleMarker(ctx, sx, sy, angle, options = {}) {
  const {
    size = 46,
    status = 'live', // 'live' | 'free' | 'busy' | 'lost'
    selected = false,
    dark = false,
    headlight = false,
    pulse = 0,
  } = options;

  const scale = size / 36;
  ctx.save();
  ctx.translate(sx, sy);

  // Night headlight cone (only when dark/night & not signal lost)
  if ((dark || headlight) && status !== 'lost') {
    ctx.save();
    ctx.rotate(angle);
    ctx.scale(scale, scale);
    const beamLen = status === 'live' || selected ? 86 : 48;
    const beamHalfW = status === 'live' || selected ? 30 : 18;
    const grad = ctx.createRadialGradient(13, 0, 2, 13 + beamLen * 0.45, 0, beamLen);
    const peak = status === 'live' || selected ? 0.36 : 0.18;
    grad.addColorStop(0, `rgba(255, 214, 92, ${peak})`);
    grad.addColorStop(0.45, `rgba(255, 198, 41, ${peak * 0.42})`);
    grad.addColorStop(1, 'rgba(255, 198, 41, 0)');
    ctx.beginPath();
    ctx.moveTo(13, -3.5);
    ctx.lineTo(13 + beamLen, -beamHalfW);
    ctx.quadraticCurveTo(13 + beamLen * 1.12, 0, 13 + beamLen, beamHalfW);
    ctx.lineTo(13, 3.5);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();
  }

  // Outer status/selection indicator (readable without color alone)
  if (status === 'lost') {
    const r = 19.5 * scale;
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([4 * scale, 3 * scale]);
    ctx.arc(0, 0, r + pulse * 3 * scale, 0, Math.PI * 2);
    ctx.strokeStyle = dark ? 'rgba(246, 242, 233, 0.72)' : 'rgba(20, 23, 28, 0.55)';
    ctx.lineWidth = 1.7 * scale;
    ctx.stroke();
    ctx.restore();
  } else if (status === 'busy' && dark) {
    const half = 17.5 * scale;
    roundRectPath(ctx, -half, -half, half * 2, half * 2, 5 * scale);
    ctx.strokeStyle = selected ? '#FFC629' : 'rgba(235, 230, 218, 0.42)';
    ctx.lineWidth = (selected ? 2.2 : 1.3) * scale;
    ctx.stroke();
  } else if (selected || status === 'live') {
    const ringR = (17 + pulse * 7) * scale;
    ctx.beginPath();
    ctx.arc(0, 0, ringR, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 198, 41, ${(1 - pulse) * (selected ? 0.92 : 0.6)})`;
    ctx.lineWidth = (selected ? 2.5 : 1.9) * scale;
    ctx.stroke();
  }

  // Soft layered ground contact shadow
  ctx.save();
  ctx.translate(1.8 * scale, 3.6 * scale);
  ctx.rotate(angle);
  ctx.scale(scale, scale);
  const shGrad = ctx.createRadialGradient(0, 0, 3, 0, 0, 19);
  shGrad.addColorStop(0, dark ? 'rgba(0, 0, 0, 0.72)' : 'rgba(20, 23, 28, 0.34)');
  shGrad.addColorStop(0.6, dark ? 'rgba(0, 0, 0, 0.32)' : 'rgba(20, 23, 28, 0.14)');
  shGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.beginPath();
  ctx.ellipse(0, 0, 18.5, 11.2, 0, 0, Math.PI * 2);
  ctx.fillStyle = shGrad;
  ctx.fill();
  ctx.restore();

  // Rotate to heading (+X = forward)
  ctx.rotate(angle);
  ctx.scale(scale, scale);

  const ink = '#14171C';
  const isLost = status === 'lost';
  const outlineCol = dark ? (isLost ? '#B4BECB' : '#F6F2E9') : ink;

  // Crisp bright silhouette rim on dark maps so the motorcycle NEVER disappears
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
  const chassisFill = dark ? (isLost ? '#5D6675' : '#4C586B') : isLost ? '#4E5663' : '#1E2A2E';
  const fenderFill = dark ? (isLost ? '#6A7382' : '#5E6B80') : isLost ? '#5D6572' : '#0F5C5C';
  const jacketFill = dark ? (isLost ? '#697383' : '#2C384E') : isLost ? '#596270' : '#0F5C5C';

  // Rear & front tires
  roundRectPath(ctx, -16.5, -2.5, 6.5, 5, 2);
  ctx.fillStyle = dark ? '#272E3A' : ink;
  ctx.fill();
  roundRectPath(ctx, 10.2, -2.2, 6.6, 4.4, 2);
  ctx.fillStyle = dark ? '#272E3A' : ink;
  ctx.fill();

  // Front fender + warm headlight lens
  roundRectPath(ctx, 8.8, -2.9, 5.8, 5.8, 2.4);
  ctx.fillStyle = fenderFill;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1;
  ctx.stroke();

  if (!isLost) {
    ctx.beginPath();
    ctx.ellipse(14.7, 0, 1.4, 2.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#FFF6C8';
    ctx.fill();
  }

  // Chassis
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

  // Shape distinction on box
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
    ctx.strokeStyle = 'rgba(20,23,28,0.35)';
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

  // Helmet + visor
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

export function getPinObstacleBox(ctx, sx, sy, label = '') {
  const boxes = [{ x: sx, y: sy, w: 38, h: 38 }];
  if (label) {
    ctx.save();
    ctx.font = '600 11px Alexandria, sans-serif';
    const tw = ctx.measureText(label).width;
    ctx.restore();
    boxes.push({ x: sx, y: sy - 26, w: tw + 32, h: 40 });
  }
  return boxes;
}

// Rich Delta Daylight (Direction A: سوق الصبح) & Night Road (Direction B: طريق بالليل) Map Palettes
export const MAP_THEMES = {
  morning: {
    bg: '#F2EEE3',
    fieldTones: ['#D5E3C6', '#C9DBB7', '#DFE6C9'],
    fieldFurrow: 'rgba(15, 92, 92, 0.08)',
    landResidential: '#EDE8DB',
    landPark: '#C1DAB2',
    landFarmland: '#D4E3C5',
    landCommercial: '#E7E1D3',
    water: '#3A9496',
    waterStroke: '#1D6B6E',
    waterHighlight: 'rgba(255, 255, 255, 0.28)',
    buildingFill: '#DFD8C8',
    buildingStroke: '#C8BFA9',
    railTrack: '#7C7870',
    railTick: '#555049',
    stationBg: '#0F5C5C',
    stationText: '#FFFFFF',
    roads: {
      service: { casing: null, fill: '#E5DFD2', w: 1.8 },
      residential: { casing: '#DDD6C7', fill: '#FAF8F3', w: 3.3, cw: 4.9 },
      tertiary: { casing: '#C9C0AD', fill: '#FFFFFF', w: 5.8, cw: 7.8 },
      secondary: { casing: '#A89E8A', fill: '#FFFDF7', w: 8.6, cw: 11.4 },
      primary: { casing: '#0F5C5C', fill: '#FFF7DF', w: 11.2, cw: 14.4 },
    },
    labelFill: '#354046',
    labelHalo: '#F2EEE3',
    placeFill: '#0F5C5C',
    routePast: 'rgba(15, 92, 92, 0.36)',
    routeCasing: '#14171C',
    routeActive: '#FFC629',
    attrText: '#424B54',
    attrBg: 'rgba(242, 238, 227, 0.9)',
    horizonFade: null,
  },
  night: {
    bg: '#0E1420',
    fieldTones: ['#101C1D', '#0E181A', '#132020'],
    fieldFurrow: 'rgba(255, 198, 41, 0.035)',
    landResidential: '#121927',
    landPark: '#12221F',
    landFarmland: '#101B1B',
    landCommercial: '#151E2E',
    water: '#11303E',
    waterStroke: '#1F4F63',
    waterHighlight: 'rgba(130, 210, 230, 0.16)',
    buildingFill: '#1A2336',
    buildingStroke: '#25324B',
    railTrack: '#3B4861',
    railTick: '#5E6E8C',
    stationBg: '#1F2A3F',
    stationText: '#F6F2E9',
    roads: {
      service: { casing: null, fill: '#172033', w: 1.6 },
      residential: { casing: '#0A0F18', fill: '#1E2A40', w: 3.1, cw: 4.5 },
      tertiary: { casing: '#090D16', fill: '#2B3B57', w: 5.5, cw: 7.4 },
      secondary: { casing: '#070B12', fill: '#3A4D6E', w: 8.2, cw: 10.6 },
      primary: { casing: '#05080E', fill: '#4E6282', w: 10.6, cw: 13.4, centerLamp: 'rgba(255, 222, 130, 0.22)' },
    },
    labelFill: '#C4C0B5',
    labelHalo: '#0E1420',
    placeFill: '#F6F2E9',
    routePast: 'rgba(196, 192, 181, 0.35)',
    routeCasing: '#090D14',
    routeActive: '#FFC629',
    attrText: '#B8B4A9',
    attrBg: 'rgba(14, 20, 32, 0.88)',
    horizonFade: '#0E1420',
  },
};

export class MapCanvas {
  constructor(canvas, graph, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.graph = graph;
    this.themeName = options.theme || 'morning';
    this.cam = {
      x: options.x || 0,
      y: options.y || 0,
      scale: options.scale || 0.72,
      targetX: options.x || 0,
      targetY: options.y || 0,
      targetScale: options.scale || 0.72,
      offsetY: options.offsetY || 0,
      tiltDeg: options.tiltDeg || 0,
      bearingDeg: options.bearingDeg || 0,
    };
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = 0;
    this.height = 0;
    this.userPanned = false;
    this._bindInteractions(options.interactive !== false);
    this.resize();
  }

  setTheme(name, tiltDeg = 0, bearingDeg = 0) {
    this.themeName = name;
    this.cam.tiltDeg = tiltDeg;
    this.cam.bearingDeg = bearingDeg;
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
      const bRad = -(this.cam.bearingDeg * Math.PI) / 180;
      const cosB = Math.cos(bRad);
      const sinB = Math.sin(bRad);
      const tiltScale = Math.max(0.45, Math.cos((this.cam.tiltDeg * Math.PI) / 180));
      const wx = (dx * cosB - (dy / tiltScale) * sinB) / this.cam.scale;
      const wy = (dx * sinB + (dy / tiltScale) * cosB) / this.cam.scale;
      this.cam.x -= wx;
      this.cam.y -= wy;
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
        this.cam.targetScale = Math.max(0.26, Math.min(2.4, this.cam.targetScale * factor));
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

  _makeProjector() {
    const sc = this.cam.scale;
    const cx = this.width * 0.5;
    const cy = this.height * 0.5 + this.cam.offsetY;
    const camX = this.cam.x;
    const camY = this.cam.y;
    const tiltRad = (this.cam.tiltDeg * Math.PI) / 180;
    const bearRad = (this.cam.bearingDeg * Math.PI) / 180;
    const hasTilt = this.cam.tiltDeg > 0.5 || Math.abs(this.cam.bearingDeg) > 0.5;

    if (!hasTilt) {
      return {
        projectPt: (wx, wy) => ({ x: (wx - camX) * sc + cx, y: (wy - camY) * sc + cy, p: 1 }),
        projectAngle: (wx, wy, worldAngle) => worldAngle,
      };
    }

    const cosB = Math.cos(bearRad);
    const sinB = Math.sin(bearRad);
    const cosT = Math.cos(tiltRad);
    const sinT = Math.sin(tiltRad);
    const focal = Math.max(680, Math.min(1150, this.height * 1.15));

    const projectPt = (wx, wy) => {
      const dx = wx - camX;
      const dy = wy - camY;
      const rx = dx * cosB - dy * sinB;
      const ry = dx * sinB + dy * cosB;
      // Positive ry is closer (south / bottom), negative ry recedes toward horizon (north / top)
      const z = ry * sinT * sc;
      const persp = focal / Math.max(240, focal - z);
      return {
        x: cx + rx * sc * persp,
        y: cy + ry * cosT * sc * persp,
        p: persp,
      };
    };

    const projectAngle = (wx, wy, worldAngle) => {
      const p0 = projectPt(wx, wy);
      const p1 = projectPt(wx + Math.cos(worldAngle) * 8, wy + Math.sin(worldAngle) * 8);
      return Math.atan2(p1.y - p0.y, p1.x - p0.x);
    };

    return { projectPt, projectAngle };
  }

  worldToScreen(wx, wy) {
    return this._makeProjector().projectPt(wx, wy);
  }

  render(overlayFn, options = {}) {
    if (this.width === 0 || this.height === 0) this.resize();
    if (this.width === 0 || this.height === 0) return;
    const ctx = this.ctx;
    const th = MAP_THEMES[this.themeName] || MAP_THEMES.morning;
    const sc = this.cam.scale;
    const { projectPt, projectAngle } = this._makeProjector();

    const toX = (wx, wy = 0) => projectPt(wx, wy).x;
    const toY = (wx, wy = 0) => projectPt(wx, wy).y;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    ctx.fillStyle = th.bg;
    ctx.fillRect(0, 0, this.width, this.height);

    // Wide culling bounds (accounts for perspective horizon spread)
    const reach = (Math.max(this.width, this.height) * (this.cam.tiltDeg > 0 ? 1.85 : 0.95)) / sc;
    const minWX = this.cam.x - reach;
    const maxWX = this.cam.x + reach;
    const minWY = this.cam.y - reach;
    const maxWY = this.cam.y + reach;

    const inBounds = (pts) => {
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (p.x >= minWX && p.x <= maxWX && p.y >= minWY && p.y <= maxWY) return true;
      }
      return false;
    };

    // 1. Delta agricultural fields at the edge of town
    for (const f of this.graph.deltaFields) {
      if (!inBounds(f.pts)) continue;
      const p0 = projectPt(f.pts[0].x, f.pts[0].y);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      for (let i = 1; i < f.pts.length; i++) {
        const pi = projectPt(f.pts[i].x, f.pts[i].y);
        ctx.lineTo(pi.x, pi.y);
      }
      ctx.closePath();
      ctx.fillStyle = th.fieldTones[f.tone];
      ctx.fill();

      // Subtle crop rows inside field
      ctx.strokeStyle = th.fieldFurrow;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let k = 1; k <= 3; k++) {
        const frac = k / 4;
        if (f.horiz) {
          const a = projectPt(f.x0 + 6, f.y0 + f.h * frac);
          const b = projectPt(f.x0 + f.w - 6, f.y0 + f.h * frac);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        } else {
          const a = projectPt(f.x0 + f.w * frac, f.y0 + 6);
          const b = projectPt(f.x0 + f.w * frac, f.y0 + f.h - 6);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
      }
      ctx.stroke();
    }

    // 2. OSM Landuse
    for (const lu of this.graph.landuse) {
      if (!inBounds(lu.pts)) continue;
      const p0 = projectPt(lu.pts[0].x, lu.pts[0].y);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      for (let i = 1; i < lu.pts.length; i++) {
        const pi = projectPt(lu.pts[i].x, lu.pts[i].y);
        ctx.lineTo(pi.x, pi.y);
      }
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

    // 3. Waterways (Bahr Mouis & Minya canals — rich & unmistakably present)
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const w of this.graph.waterways) {
      if (!inBounds(w.pts)) continue;
      ctx.beginPath();
      const p0 = projectPt(w.pts[0].x, w.pts[0].y);
      ctx.moveTo(p0.x, p0.y);
      for (let i = 1; i < w.pts.length; i++) {
        const pi = projectPt(w.pts[i].x, w.pts[i].y);
        ctx.lineTo(pi.x, pi.y);
      }
      if (w.closed) {
        ctx.closePath();
        ctx.fillStyle = th.water;
        ctx.fill();
        ctx.strokeStyle = th.waterStroke;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      } else {
        const ww = Math.max(7, 18 * sc);
        ctx.strokeStyle = th.waterStroke;
        ctx.lineWidth = ww + 3;
        ctx.stroke();
        ctx.strokeStyle = th.water;
        ctx.lineWidth = ww;
        ctx.stroke();
        // Gentle water current highlight
        ctx.save();
        ctx.setLineDash([16, 22]);
        ctx.strokeStyle = th.waterHighlight;
        ctx.lineWidth = Math.max(1.2, ww * 0.16);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 4. Buildings
    if (sc > 0.35 && this.graph.buildings.length > 0) {
      ctx.fillStyle = th.buildingFill;
      ctx.strokeStyle = th.buildingStroke;
      ctx.lineWidth = 1;
      for (const b of this.graph.buildings) {
        if (!inBounds(b)) continue;
        const p0 = projectPt(b[0].x, b[0].y);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        for (let i = 1; i < b.length; i++) {
          const pi = projectPt(b[i].x, b[i].y);
          ctx.lineTo(pi.x, pi.y);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // 5. Railways (twin track + sleepers)
    if (this.graph.railways.length > 0) {
      ctx.save();
      ctx.beginPath();
      for (const rail of this.graph.railways) {
        if (!inBounds(rail.pts)) continue;
        const p0 = projectPt(rail.pts[0].x, rail.pts[0].y);
        ctx.moveTo(p0.x, p0.y);
        for (let i = 1; i < rail.pts.length; i++) {
          const pi = projectPt(rail.pts[i].x, rail.pts[i].y);
          ctx.lineTo(pi.x, pi.y);
        }
      }
      ctx.strokeStyle = th.railTrack;
      ctx.lineWidth = Math.max(2, 2.8 * Math.min(1.3, sc));
      ctx.stroke();
      ctx.setLineDash([2.5, 6.5]);
      ctx.strokeStyle = th.railTick;
      ctx.lineWidth = Math.max(4.2, 6 * Math.min(1.25, sc));
      ctx.stroke();
      ctx.restore();
    }

    // 6. Roads (strong visual hierarchy: primary & secondary much clearer than lanes)
    const widthFactor = Math.max(0.58, Math.min(1.38, sc * 1.12));
    const order = ['service', 'residential', 'tertiary', 'secondary', 'primary'];

    for (const rt of order) {
      const st = th.roads[rt];
      if (!st.casing) continue;
      if (rt === 'service' && sc < 0.65) continue;
      ctx.beginPath();
      for (const r of this.graph.roads) {
        if (r.t !== rt || !inBounds(r.pts)) continue;
        const p0 = projectPt(r.pts[0].x, r.pts[0].y);
        ctx.moveTo(p0.x, p0.y);
        for (let i = 1; i < r.pts.length; i++) {
          const pi = projectPt(r.pts[i].x, r.pts[i].y);
          ctx.lineTo(pi.x, pi.y);
        }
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
        const p0 = projectPt(r.pts[0].x, r.pts[0].y);
        ctx.moveTo(p0.x, p0.y);
        for (let i = 1; i < r.pts.length; i++) {
          const pi = projectPt(r.pts[i].x, r.pts[i].y);
          ctx.lineTo(pi.x, pi.y);
        }
      }
      ctx.strokeStyle = st.fill;
      ctx.lineWidth = st.w * widthFactor;
      ctx.stroke();

      // Night softly-lit arterial centerline
      if (st.centerLamp) {
        ctx.save();
        ctx.setLineDash([8, 12]);
        ctx.strokeStyle = st.centerLamp;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 7. Horizon atmospheric depth on tilted night map
    if (th.horizonFade && this.cam.tiltDeg > 10) {
      const fadeH = Math.min(110, this.height * 0.22);
      const hg = ctx.createLinearGradient(0, 0, 0, fadeH);
      hg.addColorStop(0, th.horizonFade);
      hg.addColorStop(1, 'rgba(14, 20, 32, 0)');
      ctx.fillStyle = hg;
      ctx.fillRect(0, 0, this.width, fadeH);
    }

    // 8. Street, Canal & Station Labels (markers & callouts win)
    const helpers = { projectPt, projectAngle, toX, toY, scale: sc, theme: th, width: this.width, height: this.height };
    const obstacles =
      typeof options.getObstacles === 'function' ? options.getObstacles(ctx, helpers) : options.obstacles || [];
    this._renderLabels(ctx, th, projectPt, sc, options, obstacles);

    // 9. Overlays (routes, pins, motorcycles)
    if (overlayFn) {
      overlayFn(ctx, helpers);
    }

    // 10. OSM Attribution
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

  _renderLabels(ctx, th, projectPt, sc, options = {}, obstacles = []) {
    const placed = [...obstacles];
    const collides = (x, y, w, h) => {
      for (let i = 0; i < placed.length; i++) {
        const b = placed[i];
        if (Math.abs(x - b.x) < (w + b.w) * 0.54 && Math.abs(y - b.y) < (h + b.h) * 0.62) {
          return true;
        }
      }
      return false;
    };

    const minY = options.labelMinY !== undefined ? options.labelMinY : 64;
    const maxY = options.attrTop !== undefined ? options.attrTop - 28 : this.height - 54;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.direction = 'rtl';
    ctx.lineJoin = 'round';

    // Station & Town places
    for (const pl of this.graph.places) {
      if (pl.t === 'suburb') continue;
      const sp = projectPt(pl.pt.x, pl.pt.y);
      if (sp.x < 56 || sp.x > this.width - 56 || sp.y < minY || sp.y > maxY) continue;
      if (pl.t === 'station') {
        const text = 'محطة منيا القمح';
        ctx.font = '600 10.5px Alexandria, sans-serif';
        const tw = ctx.measureText(text).width;
        const bw = tw + 24;
        const bh = 22;
        if (collides(sp.x, sp.y, bw + 6, bh + 6)) continue;
        placed.push({ x: sp.x, y: sp.y, w: bw + 6, h: bh + 6 });
        ctx.fillStyle = th.stationBg;
        roundRectPath(ctx, sp.x - bw / 2, sp.y - bh / 2, bw, bh, 6);
        ctx.fill();
        ctx.fillStyle = '#FFC629';
        ctx.fillRect(sp.x + bw / 2 - 11, sp.y - 4, 5, 8);
        ctx.fillStyle = th.stationText;
        ctx.fillText(text, sp.x - 4, sp.y + 0.5);
      } else {
        const text = pl.n;
        ctx.font = '700 12.5px Alexandria, sans-serif';
        const w = ctx.measureText(text).width + 18;
        const h = 22;
        if (collides(sp.x, sp.y, w, h)) continue;
        placed.push({ x: sp.x, y: sp.y, w, h });
        ctx.strokeStyle = th.labelHalo;
        ctx.lineWidth = 4;
        ctx.strokeText(text, sp.x, sp.y);
        ctx.fillStyle = th.placeFill;
        ctx.fillText(text, sp.x, sp.y);
      }
    }

    // Street labels
    ctx.font = '500 10.5px Alexandria, sans-serif';
    let count = 0;
    const maxLabels = options.maxLabels !== undefined ? options.maxLabels : sc > 0.7 ? 7 : 5;
    for (const lb of this.graph.roadLabels) {
      if (count >= maxLabels) break;
      if (sc < 0.62 && lb.prio < 2) continue;
      const sp = projectPt(lb.x, lb.y);
      if (sp.x < 64 || sp.x > this.width - 64 || sp.y < minY || sp.y > maxY) continue;
      const shortName = lb.name.length > 22 ? lb.name.split(',')[0].trim() : lb.name;
      const w = ctx.measureText(shortName).width + 20;
      const h = 20;
      if (collides(sp.x, sp.y, w, h)) continue;
      placed.push({ x: sp.x, y: sp.y, w, h });
      ctx.strokeStyle = th.labelHalo;
      ctx.lineWidth = 3.2;
      ctx.strokeText(shortName, sp.x, sp.y);
      ctx.fillStyle = th.labelFill;
      ctx.fillText(shortName, sp.x, sp.y);
      count++;
    }
    ctx.restore();
  }
}

function sliceScreenPolyline(path, startDist, endDist, projectPt) {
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
    const sp = projectPt(wx, wy);
    return { x: sp.x, y: sp.y, idx };
  };

  const pStart = interpAt(sD);
  const pEnd = interpAt(eD);
  const out = [{ x: pStart.x, y: pStart.y }];
  for (let i = pStart.idx + 1; i <= pEnd.idx; i++) {
    const sp = projectPt(pts[i].x, pts[i].y);
    out.push({ x: sp.x, y: sp.y });
  }
  out.push({ x: pEnd.x, y: pEnd.y });
  return out;
}

export function drawSplitRoute(ctx, path, currentDist, projectPt, th, opts = {}) {
  const { pts, totalMeters } = path;
  if (!pts || pts.length < 2) return;

  const d = Math.max(0, Math.min(totalMeters, currentDist));
  const drawFraction = opts.drawFraction !== undefined ? Math.max(0, Math.min(1, opts.drawFraction)) : 1;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Past segment (dashed behind courier)
  if (d > 2 && !opts.hidePast) {
    const pastPts = sliceScreenPolyline(path, 0, d, projectPt);
    if (pastPts.length >= 2) {
      traceRoundedPolyline(ctx, pastPts, 10);
      ctx.strokeStyle = th.routePast;
      ctx.lineWidth = 4;
      ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Remaining active route (bright yellow with crisp dark casing)
  const aheadEnd = d + (totalMeters - d) * drawFraction;
  if (aheadEnd - d > 1) {
    const aheadPts = sliceScreenPolyline(path, d, aheadEnd, projectPt);
    if (aheadPts.length >= 2) {
      traceRoundedPolyline(ctx, aheadPts, 11);
      if (opts.dashed) ctx.setLineDash([8, 6]);

      // Subtle warm luminance under-stroke at night so route leads the eye
      if (opts.nightGlow) {
        ctx.strokeStyle = 'rgba(255, 198, 41, 0.22)';
        ctx.lineWidth = (opts.width || 5.4) + 9;
        ctx.stroke();
      }

      ctx.strokeStyle = th.routeCasing;
      ctx.lineWidth = (opts.width || 5.2) + 3;
      ctx.stroke();

      ctx.strokeStyle = opts.color || th.routeActive;
      ctx.lineWidth = opts.width || 5.2;
      ctx.stroke();
    }
  }

  ctx.restore();
}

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
    // Diamond marker for place of purchase (binding VISUAL_RULES)
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(Math.PI / 4);
    roundRectPath(ctx, -7, -7, 14, 14, 2.5);
    ctx.fillStyle = dark ? '#F6F2E9' : '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = dark ? '#FFC629' : '#0F5C5C';
    ctx.stroke();
    ctx.fillStyle = dark ? '#0E1420' : '#0F5C5C';
    ctx.fillRect(-2.4, -2.4, 4.8, 4.8);
    ctx.restore();
  } else {
    // Circle marker for customer / user (binding VISUAL_RULES)
    if (type === 'user') {
      ctx.beginPath();
      ctx.arc(sx, sy, 18, 0, Math.PI * 2);
      ctx.fillStyle = dark ? 'rgba(255, 198, 41, 0.16)' : 'rgba(15, 92, 92, 0.15)';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(sx, sy, 7.5, 0, Math.PI * 2);
    ctx.fillStyle = dark ? '#0E1420' : '#14171C';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = type === 'dest' || dark ? '#FFC629' : '#FFFFFF';
    ctx.stroke();
  }

  if (label) {
    ctx.font = '600 11px Alexandria, sans-serif';
    ctx.direction = 'rtl';
    const tw = ctx.measureText(label).width;
    const bw = tw + 18;
    const bh = 25;
    const maxW = opts.canvasWidth || 9999;
    const bx = Math.max(10, Math.min(maxW - bw - 10, sx - bw / 2));
    const by = sy - 38;

    ctx.fillStyle = dark ? '#1F2A3F' : '#14171C';
    roundRectPath(ctx, bx, by, bw, bh, 7);
    ctx.fill();
    if (dark) {
      ctx.strokeStyle = type === 'shop' ? '#FFC629' : '#3C4D6B';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    ctx.fillStyle = dark ? '#F6F2E9' : '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
  }

  ctx.restore();
}
