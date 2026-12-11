// Pure polyline maths for the courier's trip: where the courier is along it, how far is left,
// and the points of the part ahead. No DOM, no MapLibre.

export type LngLat = readonly [number, number];

export interface TripLine {
  readonly points: readonly LngLat[];
  /** Cumulative distance in metres at every point, cum[0] = 0. */
  readonly cum: readonly number[];
  readonly lengthM: number;
}

export interface LinePosition {
  /** Distance along the line of the closest point. */
  readonly alongM: number;
  /** Distance from the queried position to that point. */
  readonly offM: number;
}

const M_LON = 95_900;
const M_LAT = 111_200;

function segLenM(a: LngLat, b: LngLat): number {
  return Math.hypot((b[0] - a[0]) * M_LON, (b[1] - a[1]) * M_LAT);
}

export function createTripLine(points: readonly LngLat[]): TripLine {
  const cum: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1]! + segLenM(points[i - 1]!, points[i]!));
  }
  return { points, cum, lengthM: cum[cum.length - 1] ?? 0 };
}

export function pointAtM(line: TripLine, distM: number): LngLat {
  const pts = line.points;
  if (pts.length === 0) throw new Error('pointAtM on an empty line');
  const d = Math.max(0, Math.min(line.lengthM, distM));
  let lo = 0;
  let hi = pts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (line.cum[mid]! <= d) lo = mid;
    else hi = mid;
  }
  const a = pts[lo]!;
  const b = pts[hi] ?? a;
  const span = line.cum[hi]! - line.cum[lo]!;
  const f = span > 0 ? (d - line.cum[lo]!) / span : 0;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

/** Closest point of the line to `pos`. */
export function locateOnLine(line: TripLine, pos: LngLat): LinePosition {
  const pts = line.points;
  let bestOff = Infinity;
  let bestAlong = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const ax = (a[0] - pos[0]) * M_LON;
    const ay = (a[1] - pos[1]) * M_LAT;
    const bx = (b[0] - pos[0]) * M_LON;
    const by = (b[1] - pos[1]) * M_LAT;
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    if (off < bestOff) {
      bestOff = off;
      bestAlong = line.cum[i - 1]! + t * (line.cum[i]! - line.cum[i - 1]!);
    }
  }
  return { alongM: bestAlong, offM: Number.isFinite(bestOff) ? bestOff : 0 };
}

/** Points of the line between two distances, including both cut ends. */
export function sliceLine(line: TripLine, fromM: number, toM: number): LngLat[] {
  const from = Math.max(0, fromM);
  const to = Math.min(line.lengthM, toM);
  if (to <= from) return [];
  const out: LngLat[] = [pointAtM(line, from)];
  for (let i = 0; i < line.points.length; i++) {
    const d = line.cum[i]!;
    if (d > from && d < to) out.push(line.points[i]!);
  }
  out.push(pointAtM(line, to));
  return out;
}
