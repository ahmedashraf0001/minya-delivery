// Pure street-graph A* router shared with the map/data/street-graph.json build artifact.
// Zero React, DOM, or MapLibre dependencies.

export interface StreetGraphData {
  readonly version: number;
  readonly classes: readonly string[];
  readonly nodes: readonly (readonly [number, number])[];
  /** Each edge: [fromIdx, toIdx, lengthM, classIdx, oneway (0 | 1)] */
  readonly edges: readonly (readonly [number, number, number, number, 0 | 1])[];
}

export interface StreetRouteResult {
  readonly streetPath: readonly [number, number][];
  readonly startConnector: readonly [[number, number], [number, number]] | null;
  readonly endConnector: readonly [[number, number], [number, number]] | null;
  readonly distanceM: number;
}

/** The closest street to a place, with its two ends. */
export interface NearestStreet {
  readonly point: readonly [number, number];
  readonly from: readonly [number, number];
  readonly to: readonly [number, number];
  readonly offM: number;
}

export interface StreetRouter {
  readonly nodeCount: number;
  readonly edgeCount: number;
  nearest(at: readonly [number, number]): NearestStreet | null;
  route(
    from: readonly [number, number],
    to: readonly [number, number]
  ): StreetRouteResult | null;
}

interface DirectedEdge {
  readonly to: number;
  readonly distM: number;
  readonly weight: number;
}

interface SnapResult {
  readonly edgeIdx: number;
  readonly u: number;
  readonly v: number;
  readonly oneway: 0 | 1;
  readonly t: number;
  readonly edgeDistM: number;
  readonly edgeWeight: number;
  readonly point: [number, number];
  readonly snapDistM: number;
}

const DEG2RAD = Math.PI / 180;
const MAX_SNAP_DIST_M = 250;
const DOOR_CONNECTOR_MIN_M = 3;

const CLASS_WEIGHT: Record<string, number> = {
  primary: 0.85,
  secondary: 0.9,
  tertiary: 0.95,
  residential: 1.05,
  service: 1.35,
};
const MIN_CLASS_WEIGHT = 0.85;

function geoDistM(a: readonly [number, number], b: readonly [number, number]): number {
  const mLat = 111_132;
  const mLon = 111_320 * Math.cos(((a[1] + b[1]) * 0.5) * DEG2RAD);
  return Math.hypot((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat);
}

function projectToSegment(
  p: readonly [number, number],
  a: readonly [number, number],
  b: readonly [number, number]
): { t: number; point: [number, number]; distM: number } {
  const mLat = 111_132;
  const mLon = 111_320 * Math.cos(p[1] * DEG2RAD);
  const ax = (a[0] - p[0]) * mLon;
  const ay = (a[1] - p[1]) * mLat;
  const bx = (b[0] - p[0]) * mLon;
  const by = (b[1] - p[1]) * mLat;
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
  const px = ax + t * dx;
  const py = ay + t * dy;
  return {
    t,
    point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
    distM: Math.hypot(px, py),
  };
}

function reachFrom(seed: number, links: readonly (readonly DirectedEdge[])[]) {
  const seen = new Uint8Array(links.length);
  const stack = [seed];
  seen[seed] = 1;
  while (stack.length > 0) {
    for (const { to } of links[stack.pop()!]!) {
      if (seen[to]) continue;
      seen[to] = 1;
      stack.push(to);
    }
  }
  return seen;
}

/** The largest set of nodes that can all reach each other, respecting one-way streets. */
function largestTwoWayReach(
  forward: readonly (readonly DirectedEdge[])[],
  backward: readonly (readonly DirectedEdge[])[]
) {
  const n = forward.length;
  const done = new Uint8Array(n);
  let best = new Uint8Array(n);
  let bestSize = 0;
  for (let seed = 0; seed < n; seed++) {
    if (done[seed]) continue;
    const there = reachFrom(seed, forward);
    const back = reachFrom(seed, backward);
    let size = 0;
    for (let i = 0; i < n; i++) {
      there[i] = there[i]! & back[i]!;
      if (!there[i]) continue;
      done[i] = 1;
      size += 1;
    }
    if (size > bestSize) {
      best = there;
      bestSize = size;
    }
    if (bestSize * 2 > n) break;
  }
  return best;
}

export function createStreetRouter(data: StreetGraphData): StreetRouter {
  const nodes = data.nodes;
  const edges = data.edges;
  const nCount = nodes.length;
  const adj: DirectedEdge[][] = Array.from({ length: nCount }, () => []);
  const reverse: DirectedEdge[][] = Array.from({ length: nCount }, () => []);

  const classMultipliers = data.classes.map((c) => CLASS_WEIGHT[c] ?? 1.05);

  // Spatial grid over edges for fast snapping (0.002 deg ~= 200 m cells)
  const cellDeg = 0.002;
  const edgeGrid = new Map<string, number[]>();
  const edgeWeights = new Float64Array(edges.length);

  for (let i = 0; i < edges.length; i++) {
    const [u, v, lenM, clsIdx, oneway] = edges[i]!;
    const mul = classMultipliers[clsIdx] ?? 1.05;
    const weight = lenM * mul;
    edgeWeights[i] = weight;

    adj[u]!.push({ to: v, distM: lenM, weight });
    reverse[v]!.push({ to: u, distM: lenM, weight });
    if (oneway === 0) {
      adj[v]!.push({ to: u, distM: lenM, weight });
      reverse[u]!.push({ to: v, distM: lenM, weight });
    }

    const nu = nodes[u]!;
    const nv = nodes[v]!;
    const minX = Math.floor(Math.min(nu[0], nv[0]) / cellDeg);
    const maxX = Math.floor(Math.max(nu[0], nv[0]) / cellDeg);
    const minY = Math.floor(Math.min(nu[1], nv[1]) / cellDeg);
    const maxY = Math.floor(Math.max(nu[1], nv[1]) / cellDeg);
    for (let gx = minX; gx <= maxX; gx++) {
      for (let gy = minY; gy <= maxY; gy++) {
        const k = `${gx},${gy}`;
        let list = edgeGrid.get(k);
        if (!list) {
          list = [];
          edgeGrid.set(k, list);
        }
        list.push(i);
      }
    }
  }

  // Positions snap only to these nodes' streets: a trip exists between any two of them.
  const connected = largestTwoWayReach(adj, reverse);

  function snapToStreet(pt: readonly [number, number]): SnapResult | null {
    const gx = Math.floor(pt[0] / cellDeg);
    const gy = Math.floor(pt[1] / cellDeg);
    const checked = new Set<number>();
    let best: SnapResult | null = null;

    // Search local 3x3 cells (~600 m square) first
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = edgeGrid.get(`${gx + dx},${gy + dy}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const edgeIdx = list[i]!;
          if (checked.has(edgeIdx)) continue;
          checked.add(edgeIdx);

          const [u, v, lenM, , oneway] = edges[edgeIdx]!;
          if (!connected[u] || !connected[v]) continue;
          const proj = projectToSegment(pt, nodes[u]!, nodes[v]!);
          if (proj.distM <= MAX_SNAP_DIST_M && (!best || proj.distM < best.snapDistM)) {
            best = {
              edgeIdx,
              u,
              v,
              oneway,
              t: proj.t,
              edgeDistM: lenM,
              edgeWeight: edgeWeights[edgeIdx]!,
              point: proj.point,
              snapDistM: proj.distM,
            };
          }
        }
      }
    }

    return best;
  }

  function route(
    from: readonly [number, number],
    to: readonly [number, number]
  ): StreetRouteResult | null {
    if (nCount === 0 || edges.length === 0) return null;
    const sSnap = snapToStreet(from);
    const eSnap = snapToStreet(to);
    if (!sSnap || !eSnap) return null;

    const startConnector: readonly [[number, number], [number, number]] | null =
      sSnap.snapDistM > DOOR_CONNECTOR_MIN_M
        ? [[from[0], from[1]], [sSnap.point[0], sSnap.point[1]]]
        : null;
    const endConnector: readonly [[number, number], [number, number]] | null =
      eSnap.snapDistM > DOOR_CONNECTOR_MIN_M
        ? [[eSnap.point[0], eSnap.point[1]], [to[0], to[1]]]
        : null;

    // Direct same-edge check (respecting one-way direction)
    let bestDirectWeight = Infinity;
    let bestDirectDist = Infinity;
    if (sSnap.edgeIdx === eSnap.edgeIdx) {
      const canGoDirect = sSnap.oneway === 0 || sSnap.t <= eSnap.t + 1e-9;
      if (canGoDirect) {
        const dt = Math.abs(eSnap.t - sSnap.t);
        bestDirectWeight = dt * sSnap.edgeWeight;
        bestDirectDist = dt * sSnap.edgeDistM;
      }
    }

    // Virtual goal node index = nCount
    const goalId = nCount;
    const gScore = new Float64Array(nCount + 1).fill(Infinity);
    const distAcc = new Float64Array(nCount + 1).fill(Infinity);
    const prev = new Int32Array(nCount + 1).fill(-1);
    const closed = new Uint8Array(nCount + 1);

    // Binary min-heap of [nodeId, fScore]
    const heapNode: number[] = [];
    const heapF: number[] = [];
    const push = (id: number, f: number) => {
      heapNode.push(id);
      heapF.push(f);
      let i = heapNode.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapF[p]! <= heapF[i]!) break;
        const tn = heapNode[p]!;
        const tf = heapF[p]!;
        heapNode[p] = heapNode[i]!;
        heapF[p] = heapF[i]!;
        heapNode[i] = tn;
        heapF[i] = tf;
        i = p;
      }
    };
    const pop = (): number => {
      const top = heapNode[0]!;
      const lastN = heapNode.pop()!;
      const lastF = heapF.pop()!;
      if (heapNode.length > 0) {
        heapNode[0] = lastN;
        heapF[0] = lastF;
        let i = 0;
        const len = heapNode.length;
        while (true) {
          let s = i;
          const l = (i << 1) + 1;
          const r = l + 1;
          if (l < len && heapF[l]! < heapF[s]!) s = l;
          if (r < len && heapF[r]! < heapF[s]!) s = r;
          if (s === i) break;
          const tn = heapNode[s]!;
          const tf = heapF[s]!;
          heapNode[s] = heapNode[i]!;
          heapF[s] = heapF[i]!;
          heapNode[i] = tn;
          heapF[i] = tf;
          i = s;
        }
      }
      return top;
    };

    const seedStart = (nodeId: number, weight: number, dM: number) => {
      if (weight < gScore[nodeId]!) {
        gScore[nodeId] = weight;
        distAcc[nodeId] = dM;
        prev[nodeId] = -2; // sentinel for startSnap
        push(nodeId, weight + geoDistM(nodes[nodeId]!, eSnap.point) * MIN_CLASS_WEIGHT);
      }
    };

    // From startSnap: can always go forward to v; can go backward to u only if two-way (or t === 0)
    seedStart(sSnap.v, (1 - sSnap.t) * sSnap.edgeWeight, (1 - sSnap.t) * sSnap.edgeDistM);
    if (sSnap.oneway === 0 || sSnap.t <= 1e-9) {
      seedStart(sSnap.u, sSnap.t * sSnap.edgeWeight, sSnap.t * sSnap.edgeDistM);
    }

    if (bestDirectWeight < Infinity) {
      gScore[goalId] = bestDirectWeight;
      distAcc[goalId] = bestDirectDist;
      prev[goalId] = -2;
      push(goalId, bestDirectWeight);
    }

    // Nodes that can directly reach endSnap along eSnap's edge
    const goalFromUWeight = eSnap.t * eSnap.edgeWeight;
    const goalFromUDist = eSnap.t * eSnap.edgeDistM;
    const goalFromVWeight =
      eSnap.oneway === 0 || eSnap.t >= 1 - 1e-9 ? (1 - eSnap.t) * eSnap.edgeWeight : Infinity;
    const goalFromVDist = (1 - eSnap.t) * eSnap.edgeDistM;

    while (heapNode.length > 0) {
      const u = pop();
      if (closed[u]) continue;
      closed[u] = 1;
      if (u === goalId) break;

      const gu = gScore[u]!;
      const du = distAcc[u]!;

      // Check transitions to virtual goal node
      if (u === eSnap.u) {
        const ng = gu + goalFromUWeight;
        if (ng < gScore[goalId]!) {
          gScore[goalId] = ng;
          distAcc[goalId] = du + goalFromUDist;
          prev[goalId] = u;
          push(goalId, ng);
        }
      }
      if (u === eSnap.v && goalFromVWeight < Infinity) {
        const ng = gu + goalFromVWeight;
        if (ng < gScore[goalId]!) {
          gScore[goalId] = ng;
          distAcc[goalId] = du + goalFromVDist;
          prev[goalId] = u;
          push(goalId, ng);
        }
      }

      const list = adj[u]!;
      for (let i = 0; i < list.length; i++) {
        const e = list[i]!;
        if (closed[e.to]) continue;
        const ng = gu + e.weight;
        if (ng < gScore[e.to]!) {
          gScore[e.to] = ng;
          distAcc[e.to] = du + e.distM;
          prev[e.to] = u;
          push(e.to, ng + geoDistM(nodes[e.to]!, eSnap.point) * MIN_CLASS_WEIGHT);
        }
      }
    }

    if (prev[goalId] === -1) {
      return null;
    }

    // Reconstruct polyline starting at startSnap and ending at endSnap
    const midNodes: number[] = [];
    let cur = prev[goalId]!;
    while (cur >= 0) {
      midNodes.push(cur);
      cur = prev[cur]!;
    }
    midNodes.reverse();

    const streetPath: [number, number][] = [];
    const appendPoint = (p: readonly [number, number]) => {
      const last = streetPath[streetPath.length - 1];
      if (!last || geoDistM(last, p) > 0.25) {
        streetPath.push([p[0], p[1]]);
      }
    };

    appendPoint(sSnap.point);
    for (let i = 0; i < midNodes.length; i++) {
      appendPoint(nodes[midNodes[i]!]!);
    }
    appendPoint(eSnap.point);

    if (streetPath.length === 1) {
      streetPath.push([eSnap.point[0], eSnap.point[1]]);
    }

    return {
      streetPath,
      startConnector,
      endConnector,
      distanceM: Math.round(distAcc[goalId]! * 10) / 10,
    };
  }

  return {
    nodeCount: nCount,
    edgeCount: edges.length,
    nearest(at) {
      const snap = snapToStreet(at);
      return snap && { point: snap.point, from: nodes[snap.u]!, to: nodes[snap.v]!, offM: snap.snapDistM };
    },
    route,
  };
}
