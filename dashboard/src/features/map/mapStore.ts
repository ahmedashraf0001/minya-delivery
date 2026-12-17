import { distM, facingOnWay, normalizeDeg, placeOnWay, standingAt, turnDeg, wayBetween, type CourierWay } from './courierWay';
import type { AdminMapFrame, CourierAvailability, CourierStateTuple } from './protocol';
import type { StreetRouter } from './streetRouter';
import { sliceLine, type LngLat } from './tripGeometry';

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

/** A courier rides along `way` for `durationMs`; without a way they stand at `at`. */
interface CourierTrack {
  id: string;
  status: CourierAvailability;
  online: boolean;
  way: CourierWay | null;
  startMs: number;
  durationMs: number;
  at: LngLat;
  facingDeg: number;
  leanDeg: number;
  lastSampleTs: number;
  /** Places really passed, oldest first. */
  history: LngLat[];
}

export interface MapStore {
  applyFrame(frame: AdminMapFrame, renderNowMs?: number): void;
  sampleAll(renderNowMs?: number): SampledCourier[];
  getTrail(courierId: string, renderNowMs?: number): [number, number][];
  hasActiveMotion(renderNowMs?: number): boolean;
  /** The town's streets, once loaded: from then on couriers ride along them. */
  setStreets(router: StreetRouter | null): void;
  subscribe(listener: () => void): () => void;
}

// Per docs/REALTIME_PROTOCOL.md rule 5, 90s silence marks a courier stale.
const MAX_INTERPOLATION_GAP_MS = 90_000;
const COORD_SCALE = 1e6;
const TRAIL_MAX_M = 300;
const TRAIL_KEEP_M = 360;
const MAX_LEAN_DEG = 16;
const LEAN_GAIN = 0.55;
/** The lean is the turn over this long before and after now. */
const LEAN_WINDOW_MS = 300;
/** A phone lying still reports small moves: less than this is standing. */
const STILL_M = 4;
const STILL_NO_SPEED_M = 15;

function visualStateFor(status: CourierAvailability, online: boolean): CourierVisualState {
  if (!online) return 'lost';
  return status === 'busy' ? 'busy' : 'free';
}

function alongAt(track: CourierTrack, way: CourierWay, renderNowMs: number): number {
  const u = track.durationMs > 0 ? (renderNowMs - track.startMs) / track.durationMs : 1;
  return Math.max(0, Math.min(1, u)) * way.line.lengthM;
}

function isRiding(track: CourierTrack, renderNowMs: number): boolean {
  return track.way !== null && renderNowMs < track.startMs + track.durationMs;
}

function evaluateTrack(track: CourierTrack, renderNowMs: number): SampledCourier {
  const { way } = track;
  let { at, facingDeg, leanDeg } = track;
  if (way) {
    const along = alongAt(track, way, renderNowMs);
    at = placeOnWay(way, along);
    facingDeg = facingOnWay(way, along);
    if (isRiding(track, renderNowMs)) {
      const before = facingOnWay(way, alongAt(track, way, renderNowMs - LEAN_WINDOW_MS));
      const after = facingOnWay(way, alongAt(track, way, renderNowMs + LEAN_WINDOW_MS));
      const turnPerSec = (turnDeg(before, after) * 1000) / (2 * LEAN_WINDOW_MS);
      leanDeg = Math.max(-MAX_LEAN_DEG, Math.min(MAX_LEAN_DEG, turnPerSec * LEAN_GAIN));
    } else {
      leanDeg = 0;
    }
  }
  return {
    id: track.id,
    status: track.status,
    online: track.online,
    visualState: visualStateFor(track.status, track.online),
    lat: at[1],
    lng: at[0],
    bearing: facingDeg,
    leanDeg,
    lastSeenTs: track.lastSampleTs,
  };
}

/** History plus the part of the present way already ridden. */
function passedPlaces(track: CourierTrack, renderNowMs: number): LngLat[] {
  const { way } = track;
  if (!way) return [...track.history, track.at];
  const ridden = sliceLine(way.line, 0, alongAt(track, way, renderNowMs));
  const here = evaluateTrack(track, renderNowMs);
  return [...track.history, ...ridden.slice(1, -1), [here.lng, here.lat]];
}

/** The last `maxM` metres of a way, oldest first, with the cut end. */
function lastMetres(places: readonly LngLat[], maxM: number): [number, number][] {
  const end = places[places.length - 1];
  if (!end) return [];
  const rev: [number, number][] = [[end[0], end[1]]];
  let acc = 0;
  for (let i = places.length - 2; i >= 0; i--) {
    const newer = rev[rev.length - 1]!;
    const older = places[i]!;
    const seg = distM(newer, older);
    if (seg < 0.05) continue;
    if (acc + seg >= maxM) {
      const f = (maxM - acc) / seg;
      rev.push([newer[0] + (older[0] - newer[0]) * f, newer[1] + (older[1] - newer[1]) * f]);
      break;
    }
    acc += seg;
    rev.push([older[0], older[1]]);
  }
  return rev.reverse();
}

/** Stops the courier exactly where they are drawn now. */
function holdStill(track: CourierTrack, renderNowMs: number, keepLean: boolean): void {
  const cur = evaluateTrack(track, renderNowMs);
  track.history = lastMetres(passedPlaces(track, renderNowMs), TRAIL_KEEP_M);
  track.way = null;
  track.at = [cur.lng, cur.lat];
  track.facingDeg = cur.bearing;
  track.leanDeg = keepLean ? cur.leanDeg : 0;
  track.startMs = renderNowMs;
  track.durationMs = 0;
}

function makeStandingTrack(
  tuple: CourierStateTuple,
  renderNowMs: number,
  streets: StreetRouter | null
): CourierTrack {
  const [id, st, ts, latInt, lngInt, bearing, , , onlineNum] = tuple;
  const { at, facingDeg } = standingAt(streets, [lngInt / COORD_SCALE, latInt / COORD_SCALE], bearing);
  return {
    id,
    status: st,
    online: onlineNum === 1,
    way: null,
    startMs: renderNowMs,
    durationMs: 0,
    at,
    facingDeg: normalizeDeg(facingDeg),
    leanDeg: 0,
    lastSampleTs: ts,
    history: [at],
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
  let streets: StreetRouter | null = null;

  function notify(): void {
    for (const fn of listeners) {
      fn();
    }
  }

  function applyCourierDelta(tuple: CourierStateTuple, renderNowMs: number): void {
    const [id, st, ts, latInt, lngInt, , speed, , onlineNum] = tuple;
    const online = onlineNum === 1;
    const track = tracks.get(id);

    if (!track) {
      tracks.set(id, makeStandingTrack(tuple, renderNowMs, streets));
      return;
    }

    // Drop stale per-courier samples
    if (ts < track.lastSampleTs) return;

    const gapMs = ts - track.lastSampleTs;

    // Signal lost, or the same position again: no new place to go to, so never move.
    if (!online || gapMs === 0) {
      track.status = st;
      track.online = online;
      holdStill(track, renderNowMs, true);
      track.lastSampleTs = ts;
      return;
    }

    // Back after a silence: appear at the new place and restart the trail.
    if (!track.online || gapMs > MAX_INTERPOLATION_GAP_MS) {
      tracks.set(id, makeStandingTrack(tuple, renderNowMs, streets));
      return;
    }

    holdStill(track, renderNowMs, false);
    track.status = st;
    track.lastSampleTs = ts;
    const next: LngLat = [lngInt / COORD_SCALE, latInt / COORD_SCALE];
    const movedM = distM(track.at, next);
    if (movedM < STILL_M || (speed === 0 && movedM < STILL_NO_SPEED_M)) return;

    // Ride from where they are drawn to the new position over the real time between the two.
    track.way = wayBetween(streets, track.at, track.facingDeg, next);
    track.startMs = renderNowMs;
    track.durationMs = gapMs;
  }

  return {
    applyFrame(frame: AdminMapFrame, renderNowMs = performance.now()): void {
      if (frame.t === 'snap') {
        tracks.clear();
        lastFrameNow = frame.now;
        for (const tuple of frame.c) {
          tracks.set(tuple[0], makeStandingTrack(tuple, renderNowMs, streets));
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
      return lastMetres(passedPlaces(track, renderNowMs), TRAIL_MAX_M);
    },

    hasActiveMotion(renderNowMs = performance.now()): boolean {
      for (const track of tracks.values()) {
        if (isRiding(track, renderNowMs)) {
          return true;
        }
      }
      return false;
    },

    setStreets(router: StreetRouter | null): void {
      if (router === streets) return;
      streets = router;
      for (const track of tracks.values()) {
        if (track.way) continue;
        const standing = standingAt(streets, track.at, track.facingDeg);
        track.at = standing.at;
        track.facingDeg = standing.facingDeg;
      }
      notify();
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
