// How a courier gets from one reported position to the next: along the streets when they are near one,
// and which way they face on the way. Pure: no DOM, no MapLibre.
import { smoothRouteCorners } from './routeSmooth';
import type { StreetRouter } from './streetRouter';
import { createTripLine, pointAtM, type LngLat, type TripLine } from './tripGeometry';

const M_LON = 95_900;
const M_LAT = 111_200;

/** Further than this from a street, the courier is in a yard or a field: draw the real position. */
const MAX_OFF_STREET_M = 30;
/** A way by street much longer than the straight line is a wrong street, not where they rode. */
const MAX_DETOUR_FACTOR = 1.8;
const MAX_DETOUR_EXTRA_M = 40;
/** The bike turns from its old direction, and slides from its old place onto the street, over this much way. */
const JOIN_M = 12;
/** Half of the stretch whose direction is the bike's direction: about a bike's length on the map. */
const FACING_M = 3;

export function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** The short way from one direction to another, -180 to 180. */
export function turnDeg(from: number, to: number): number {
  return ((((to - from + 180) % 360) + 360) % 360) - 180;
}

export function distM(a: LngLat, b: LngLat): number {
  return Math.hypot((b[0] - a[0]) * M_LON, (b[1] - a[1]) * M_LAT);
}

export function directionDeg(a: LngLat, b: LngLat): number {
  return normalizeDeg((Math.atan2((b[0] - a[0]) * M_LON, (b[1] - a[1]) * M_LAT) * 180) / Math.PI);
}

function smooth01(x: number): number {
  const u = Math.max(0, Math.min(1, x));
  return u * u * (3 - 2 * u);
}

export interface Standing {
  readonly at: LngLat;
  readonly facingDeg: number;
}

/** Where a courier who is not moving stands: on the street next to them, facing along it. */
export function standingAt(router: StreetRouter | null, at: LngLat, reportedDeg: number): Standing {
  const street = router?.nearest(at);
  if (!street || street.offM > MAX_OFF_STREET_M) return { at, facingDeg: normalizeDeg(reportedDeg) };
  const along = directionDeg(street.from, street.to);
  const back = Math.abs(turnDeg(along, reportedDeg)) > 90;
  return { at: street.point, facingDeg: normalizeDeg(back ? along + 180 : along) };
}

export interface CourierWay {
  readonly line: TripLine;
  readonly startDeg: number;
  /** From the line's start to where the courier was drawn. */
  readonly offset: LngLat;
}

export function wayBetween(router: StreetRouter | null, from: LngLat, startDeg: number, to: LngLat): CourierWay {
  const straightM = distM(from, to);
  const found = router?.route(from, to);
  if (
    found &&
    distM(from, found.streetPath[0]!) <= MAX_OFF_STREET_M &&
    distM(to, found.streetPath[found.streetPath.length - 1]!) <= MAX_OFF_STREET_M &&
    found.distanceM <= straightM * MAX_DETOUR_FACTOR + MAX_DETOUR_EXTRA_M
  ) {
    const line = createTripLine(smoothRouteCorners(found.streetPath));
    if (line.lengthM > 1) {
      const start = line.points[0]!;
      return { line, startDeg, offset: [from[0] - start[0], from[1] - start[1]] };
    }
  }
  return { line: createTripLine([from, to]), startDeg, offset: [0, 0] };
}

export function placeOnWay(way: CourierWay, alongM: number): LngLat {
  const p = pointAtM(way.line, alongM);
  const left = 1 - smooth01(alongM / JOIN_M);
  return left === 0 ? p : [p[0] + way.offset[0] * left, p[1] + way.offset[1] * left];
}

export function facingOnWay(way: CourierWay, alongM: number): number {
  const { line, startDeg } = way;
  if (alongM <= 0) return startDeg;
  const d = Math.min(line.lengthM, alongM);
  const a = pointAtM(line, d - FACING_M);
  const b = pointAtM(line, d + FACING_M);
  const join = Math.min(JOIN_M, line.lengthM / 2);
  return normalizeDeg(startDeg + turnDeg(startDeg, directionDeg(a, b)) * smooth01(d / join));
}
