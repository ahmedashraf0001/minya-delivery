/** A point on the map in degrees. */
export interface GeoPoint {
  lat: number;
  lng: number;
}

/** A free courier as the database lists it for one order. */
export interface DispatchCandidate {
  courierId: string;
  /** Already declined this order or let an offer for it expire. */
  tried: boolean;
}

const EARTH_RADIUS_M = 6_371_000;

/** Straight-line distance in metres. */
export function haversineMetres(a: GeoPoint, b: GeoPoint): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Who gets the offer first: couriers who have not refused this order before those who have, then those whose
 * position is known by distance from the pick point, then those whose position is unknown. When every courier has
 * already refused, the whole list is ranked again by distance, so the round starts over. Ties keep the id order.
 */
export function rankCandidates(
  pick: GeoPoint | null,
  candidates: readonly DispatchCandidate[],
  positionOf: (courierId: string) => GeoPoint | null,
): string[] {
  const scored = candidates.map((c) => {
    const pos = pick ? positionOf(c.courierId) : null;
    return {
      id: c.courierId,
      tried: c.tried ? 1 : 0,
      known: pos ? 0 : 1,
      metres: pos && pick ? haversineMetres(pick, pos) : Number.POSITIVE_INFINITY,
    };
  });
  scored.sort(
    (a, b) =>
      a.tried - b.tried ||
      a.known - b.known ||
      a.metres - b.metres ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  return scored.map((s) => s.id);
}
