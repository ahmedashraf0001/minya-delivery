import type { AdminMapFrame, CourierAvailability, CourierStateTuple } from './protocol';

export type CourierVisualState = 'free' | 'busy' | 'lost';

export interface SampledCourier {
  readonly id: string;
  readonly status: CourierAvailability;
  readonly online: boolean;
  readonly visualState: CourierVisualState;
  readonly lat: number;
  readonly lng: number;
  readonly bearing: number;
  readonly leanDeg: number;
  readonly lastSeenTs: number;
}

interface TrailPoint {
  readonly lng: number;
  readonly lat: number;
}

interface CourierTrack {
  id: string;
  status: CourierAvailability;
  online: boolean;
  fromLat: number;
  fromLng: number;
  fromBearing: number;
  fromLean: number;
  toLat: number;
  toLng: number;
  toBearing: number;
  toLean: number;
  animStartMs: number;
  animDurationMs: number;
  lastSampleTs: number;
  history: TrailPoint[];
}

export interface MapStore {
  applyFrame(frame: AdminMapFrame, renderNowMs?: number): void;
  sampleAll(renderNowMs?: number): SampledCourier[];
  getTrail(courierId: string, renderNowMs?: number): [number, number][];
  hasActiveMotion(renderNowMs?: number): boolean;
  subscribe(listener: () => void): () => void;
}

// Per docs/REALTIME_PROTOCOL.md rule 5, 90s silence marks a courier stale.
const MAX_INTERPOLATION_GAP_MS = 90_000;
const COORD_SCALE = 1e6;
const TRAIL_MAX_M = 300;
const TRAIL_KEEP_M = 360;
const MAX_LEAN_DEG = 16;
const LEAN_GAIN = 0.75;
const LEAN_RESPONSE_RATE = 5.0;
const M_LON_AT_MINYA = 95_900;
const M_LAT = 111_200;

function normalizeAngleDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function shortestAngleDiffDeg(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}

function lerpAngleDeg(fromDeg: number, toDeg: number, t: number): number {
  return normalizeAngleDeg(fromDeg + shortestAngleDiffDeg(fromDeg, toDeg) * t);
}

function clamp(v: number, lo: number, hi: number): number {
  if (v <= lo) return lo;
  if (v >= hi) return hi;
  return v;
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

function approxDistM(aLng: number, aLat: number, bLng: number, bLat: number): number {
  return Math.hypot((bLng - aLng) * M_LON_AT_MINYA, (bLat - aLat) * M_LAT);
}

function visualStateFor(status: CourierAvailability, online: boolean): CourierVisualState {
  if (!online) return 'lost';
  return status === 'busy' ? 'busy' : 'free';
}

function evaluateTrack(track: CourierTrack, renderNowMs: number): SampledCourier {
  const u =
    track.animDurationMs > 0
      ? clamp01((renderNowMs - track.animStartMs) / track.animDurationMs)
      : 1;

  const lat = track.fromLat + (track.toLat - track.fromLat) * u;
  const lng = track.fromLng + (track.toLng - track.fromLng) * u;
  const bearing = u >= 1 ? track.toBearing : lerpAngleDeg(track.fromBearing, track.toBearing, u);
  const elapsedSec = Math.max(0, (renderNowMs - track.animStartMs) / 1000);
  const leanFactor =
    track.animDurationMs > 0 ? 1 - Math.exp(-elapsedSec * LEAN_RESPONSE_RATE) : 1;
  const leanDeg = track.fromLean + (track.toLean - track.fromLean) * leanFactor;

  return {
    id: track.id,
    status: track.status,
    online: track.online,
    visualState: visualStateFor(track.status, track.online),
    lat,
    lng,
    bearing,
    leanDeg,
    lastSeenTs: track.lastSampleTs,
  };
}

function pushTrailPoint(history: TrailPoint[], lng: number, lat: number): void {
  const last = history[history.length - 1];
  if (last && approxDistM(last.lng, last.lat, lng, lat) < 0.8) {
    return;
  }
  history.push({ lng, lat });
  // Prune old points beyond TRAIL_KEEP_M
  let acc = 0;
  let cutIdx = 0;
  for (let i = history.length - 1; i > 0; i--) {
    const a = history[i]!;
    const b = history[i - 1]!;
    acc += approxDistM(a.lng, a.lat, b.lng, b.lat);
    if (acc > TRAIL_KEEP_M) {
      cutIdx = i - 1;
      break;
    }
  }
  if (cutIdx > 0) {
    history.splice(0, cutIdx);
  }
}

function buildTrimmedTrail(track: CourierTrack, renderNowMs: number): [number, number][] {
  const cur = evaluateTrack(track, renderNowMs);
  const pts: TrailPoint[] = track.history.slice();
  const last = pts[pts.length - 1];
  if (!last || approxDistM(last.lng, last.lat, cur.lng, cur.lat) > 0.2) {
    pts.push({ lng: cur.lng, lat: cur.lat });
  }
  if (pts.length < 2) {
    return pts.map((p) => [p.lng, p.lat]);
  }

  // Walk backwards from current pose collecting up to TRAIL_MAX_M
  const rev: [number, number][] = [[pts[pts.length - 1]!.lng, pts[pts.length - 1]!.lat]];
  let acc = 0;
  for (let i = pts.length - 2; i >= 0; i--) {
    const nxt = pts[i + 1]!;
    const prv = pts[i]!;
    const seg = approxDistM(nxt.lng, nxt.lat, prv.lng, prv.lat);
    if (seg < 0.05) continue;
    if (acc + seg >= TRAIL_MAX_M) {
      const rem = TRAIL_MAX_M - acc;
      const frac = rem / seg;
      rev.push([nxt.lng + (prv.lng - nxt.lng) * frac, nxt.lat + (prv.lat - nxt.lat) * frac]);
      break;
    }
    acc += seg;
    rev.push([prv.lng, prv.lat]);
  }
  rev.reverse();
  return rev;
}

function freezeTrackAt(track: CourierTrack, cur: SampledCourier, renderNowMs: number): void {
  pushTrailPoint(track.history, cur.lng, cur.lat);
  track.fromLat = cur.lat;
  track.fromLng = cur.lng;
  track.fromBearing = cur.bearing;
  track.fromLean = cur.leanDeg;
  track.toLat = cur.lat;
  track.toLng = cur.lng;
  track.toBearing = cur.bearing;
  track.toLean = cur.leanDeg;
  track.animStartMs = renderNowMs;
  track.animDurationMs = 0;
}

function makeStationaryTrack(tuple: CourierStateTuple, renderNowMs: number): CourierTrack {
  const [id, st, ts, latInt, lngInt, bearing, , , onlineNum] = tuple;
  const lat = latInt / COORD_SCALE;
  const lng = lngInt / COORD_SCALE;
  const normBearing = normalizeAngleDeg(bearing);

  return {
    id,
    status: st,
    online: onlineNum === 1,
    fromLat: lat,
    fromLng: lng,
    fromBearing: normBearing,
    fromLean: 0,
    toLat: lat,
    toLng: lng,
    toBearing: normBearing,
    toLean: 0,
    animStartMs: renderNowMs,
    animDurationMs: 0,
    lastSampleTs: ts,
    history: [{ lng, lat }],
  };
}

/**
 * External real-time courier location store.
 * Intentionally decoupled from React state so incoming WS frames never trigger React re-renders.
 */
export function createMapStore(): MapStore {
  const tracks = new Map<string, CourierTrack>();
  const listeners = new Set<() => void>();
  let lastFrameNow = -Infinity;

  function notify(): void {
    for (const fn of listeners) {
      fn();
    }
  }

  function applyCourierDelta(tuple: CourierStateTuple, renderNowMs: number): void {
    const [id, st, ts, latInt, lngInt, bearing, , , onlineNum] = tuple;
    const online = onlineNum === 1;
    const existing = tracks.get(id);

    if (!existing) {
      tracks.set(id, makeStationaryTrack(tuple, renderNowMs));
      return;
    }

    // Drop stale per-courier samples
    if (ts < existing.lastSampleTs) {
      return;
    }

    const cur = evaluateTrack(existing, renderNowMs);

    // Offline transition or offline heartbeat: freeze pose, lean, and trail immediately
    if (!online) {
      existing.status = st;
      existing.online = false;
      freezeTrackAt(existing, cur, renderNowMs);
      existing.lastSampleTs = ts;
      return;
    }

    // Same sample timestamp (no new GPS fix): freeze pose immediately, never move
    if (ts === existing.lastSampleTs) {
      existing.status = st;
      existing.online = true;
      freezeTrackAt(existing, cur, renderNowMs);
      return;
    }

    const nextLat = latInt / COORD_SCALE;
    const nextLng = lngInt / COORD_SCALE;
    const nextBearing = normalizeAngleDeg(bearing);
    const gapMs = ts - existing.lastSampleTs;

    // Returning from offline or after a stale silence gap: snap cleanly and restart trail
    if (!existing.online || gapMs > MAX_INTERPOLATION_GAP_MS) {
      existing.status = st;
      existing.online = true;
      existing.fromLat = nextLat;
      existing.fromLng = nextLng;
      existing.fromBearing = nextBearing;
      existing.fromLean = 0;
      existing.toLat = nextLat;
      existing.toLng = nextLng;
      existing.toBearing = nextBearing;
      existing.toLean = 0;
      existing.animStartMs = renderNowMs;
      existing.animDurationMs = 0;
      existing.lastSampleTs = ts;
      existing.history = [{ lng: nextLng, lat: nextLat }];
      return;
    }

    // Record real reached point in history before interpolating to the new fix
    pushTrailPoint(existing.history, cur.lng, cur.lat);

    const movedM = approxDistM(cur.lng, cur.lat, nextLng, nextLat);
    const turnDeg = shortestAngleDiffDeg(cur.bearing, nextBearing);
    const gapSec = Math.max(0.25, gapMs / 1000);
    const targetLean =
      movedM > 1 && Math.abs(turnDeg) > 1
        ? clamp((turnDeg / gapSec) * LEAN_GAIN, -MAX_LEAN_DEG, MAX_LEAN_DEG)
        : 0;

    // Interpolate from current rendered pose to new fix over the real gap between samples
    existing.status = st;
    existing.online = true;
    existing.fromLat = cur.lat;
    existing.fromLng = cur.lng;
    existing.fromBearing = cur.bearing;
    existing.fromLean = cur.leanDeg;
    existing.toLat = nextLat;
    existing.toLng = nextLng;
    existing.toBearing = nextBearing;
    existing.toLean = targetLean;
    existing.animStartMs = renderNowMs;
    existing.animDurationMs = gapMs;
    existing.lastSampleTs = ts;
  }

  return {
    applyFrame(frame: AdminMapFrame, renderNowMs = performance.now()): void {
      if (frame.t === 'snap') {
        tracks.clear();
        lastFrameNow = frame.now;
        for (const tuple of frame.c) {
          tracks.set(tuple[0], makeStationaryTrack(tuple, renderNowMs));
        }
        notify();
        return;
      }

      // Drop out-of-order older delta frames
      if (frame.now < lastFrameNow) {
        return;
      }
      lastFrameNow = frame.now;

      // Apply updates first, then removals: per docs/REALTIME_PROTOCOL.md rule 5,
      // `gone` means the courier has been removed from the hub.
      for (const tuple of frame.c) {
        applyCourierDelta(tuple, renderNowMs);
      }
      for (const id of frame.gone) {
        tracks.delete(id);
      }
      notify();
    },

    sampleAll(renderNowMs = performance.now()): SampledCourier[] {
      const out: SampledCourier[] = [];
      for (const track of tracks.values()) {
        out.push(evaluateTrack(track, renderNowMs));
      }
      return out;
    },

    getTrail(courierId: string, renderNowMs = performance.now()): [number, number][] {
      const track = tracks.get(courierId);
      if (!track) return [];
      return buildTrimmedTrail(track, renderNowMs);
    },

    hasActiveMotion(renderNowMs = performance.now()): boolean {
      for (const track of tracks.values()) {
        if (track.animDurationMs > 0 && renderNowMs < track.animStartMs + track.animDurationMs) {
          return true;
        }
      }
      return false;
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
