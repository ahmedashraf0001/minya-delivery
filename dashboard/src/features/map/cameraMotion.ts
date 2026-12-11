// Pure camera flight & look-ahead follow controller (runs outside React).
// Matches docs/VISUAL_RULES.md (Live map) and design/live-map/index.html.

export interface CameraPose {
  readonly center: readonly [number, number];
  readonly zoom: number;
}

export interface FollowSample {
  readonly lng: number;
  readonly lat: number;
  readonly bearing: number;
}

export type CameraMode = 'idle' | 'flying' | 'following' | 'detached' | 'returning';

export const FOLLOW_ZOOM_DESKTOP = 16.9;
export const LOOK_AHEAD_M = 46;
export const FLIGHT_TO_MS = 1_250;
export const FLIGHT_BACK_MS = 1_000;
const PULL_BACK_ZOOM = 0.22;
const LOOK_SMOOTH_RATE = 1.6;
const M_LON_AT_MINYA = 95_900;
const M_LAT = 111_200;
const DEG2RAD = Math.PI / 180;

function easeInOutCubic(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function shortestAngleDiffDeg(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}

function mix(a: number, b: number, f: number): number {
  return a + (b - a) * f;
}

export interface CameraMotionController {
  getMode(): CameraMode;
  getTargetCourierId(): string | null;
  getPose(): CameraPose;
  getFlightStartMs(): number;
  isAnimating(nowMs: number): boolean;
  syncPose(pose: CameraPose): void;
  flyToCourier(courierId: string, nowMs: number, reducedMotion: boolean): void;
  flyToPose(target: CameraPose, nowMs: number, reducedMotion: boolean): void;
  stopFollowing(currentPose: CameraPose): void;
  resumeFollowing(nowMs: number, reducedMotion: boolean): void;
  clearTarget(): void;
  step(nowMs: number, courierSample: FollowSample | null, verticalShiftM?: number): CameraPose;
}

export function createCameraMotion(initialPose: CameraPose): CameraMotionController {
  let mode: CameraMode = 'idle';
  let targetCourierId: string | null = null;
  let pose: CameraPose = { center: [initialPose.center[0], initialPose.center[1]], zoom: initialPose.zoom };
  let fromPose: CameraPose = pose;
  let returnTarget: CameraPose | null = null;
  let sinceMs = 0;
  let lastStepMs: number | null = null;
  let lookDeg: number | null = null;

  function computeFollowPose(sample: FollowSample, dtSec: number, verticalShiftM: number): CameraPose {
    if (lookDeg === null) {
      lookDeg = sample.bearing;
    } else if (dtSec > 0) {
      const dh = shortestAngleDiffDeg(lookDeg, sample.bearing);
      lookDeg += dh * Math.min(1, dtSec * LOOK_SMOOTH_RATE);
    }
    const rad = lookDeg * DEG2RAD;
    const lng = sample.lng + (Math.sin(rad) * LOOK_AHEAD_M) / M_LON_AT_MINYA;
    const lat = sample.lat + (Math.cos(rad) * LOOK_AHEAD_M - verticalShiftM) / M_LAT;
    return {
      center: [lng, lat],
      zoom: FOLLOW_ZOOM_DESKTOP,
    };
  }

  return {
    getMode: () => mode,
    getTargetCourierId: () => targetCourierId,
    getPose: () => pose,
    getFlightStartMs: () => sinceMs,

    isAnimating(nowMs: number): boolean {
      if (mode === 'flying') return nowMs < sinceMs + FLIGHT_TO_MS + 16;
      if (mode === 'returning') return nowMs < sinceMs + FLIGHT_BACK_MS + 16;
      return false;
    },

    syncPose(next: CameraPose): void {
      pose = { center: [next.center[0], next.center[1]], zoom: next.zoom };
    },

    flyToCourier(courierId: string, nowMs: number, reducedMotion: boolean): void {
      if (courierId !== targetCourierId) {
        lookDeg = null;
      }
      targetCourierId = courierId;
      returnTarget = null;
      fromPose = { center: [pose.center[0], pose.center[1]], zoom: pose.zoom };
      sinceMs = nowMs;
      lastStepMs = nowMs;
      mode = reducedMotion ? 'following' : 'flying';
    },

    flyToPose(target: CameraPose, nowMs: number, reducedMotion: boolean): void {
      targetCourierId = null;
      lookDeg = null;
      fromPose = { center: [pose.center[0], pose.center[1]], zoom: pose.zoom };
      returnTarget = { center: [target.center[0], target.center[1]], zoom: target.zoom };
      sinceMs = nowMs;
      lastStepMs = nowMs;
      if (reducedMotion) {
        pose = returnTarget;
        returnTarget = null;
        mode = 'idle';
      } else {
        mode = 'returning';
      }
    },

    stopFollowing(currentPose: CameraPose): void {
      pose = { center: [currentPose.center[0], currentPose.center[1]], zoom: currentPose.zoom };
      returnTarget = null;
      if (targetCourierId !== null) {
        mode = 'detached';
      } else {
        mode = 'idle';
      }
    },

    resumeFollowing(nowMs: number, reducedMotion: boolean): void {
      if (!targetCourierId) return;
      fromPose = { center: [pose.center[0], pose.center[1]], zoom: pose.zoom };
      sinceMs = nowMs;
      lastStepMs = nowMs;
      mode = reducedMotion ? 'following' : 'flying';
    },

    clearTarget(): void {
      targetCourierId = null;
      returnTarget = null;
      lookDeg = null;
      mode = 'idle';
    },

    step(nowMs: number, courierSample: FollowSample | null, verticalShiftM = 34): CameraPose {
      const dtSec = lastStepMs !== null ? Math.max(0, Math.min(0.1, (nowMs - lastStepMs) / 1000)) : 0;
      lastStepMs = nowMs;

      if (mode === 'returning' && returnTarget) {
        const u = Math.max(0, Math.min(1, (nowMs - sinceMs) / FLIGHT_BACK_MS));
        const f = easeInOutCubic(u);
        const pullback = Math.sin(Math.PI * f) * PULL_BACK_ZOOM;
        pose = {
          center: [
            mix(fromPose.center[0], returnTarget.center[0], f),
            mix(fromPose.center[1], returnTarget.center[1], f),
          ],
          zoom: mix(fromPose.zoom, returnTarget.zoom, f) - pullback,
        };
        if (u >= 1) {
          pose = returnTarget;
          returnTarget = null;
          mode = 'idle';
        }
        return pose;
      }

      if ((mode === 'flying' || mode === 'following') && courierSample) {
        // Compute live follow target on every frame so hand-over at u = 1 has zero jump
        const liveTarget = computeFollowPose(courierSample, dtSec, verticalShiftM);
        if (mode === 'flying') {
          const u = Math.max(0, Math.min(1, (nowMs - sinceMs) / FLIGHT_TO_MS));
          const f = easeInOutCubic(u);
          const pullback = Math.sin(Math.PI * f) * PULL_BACK_ZOOM;
          pose = {
            center: [
              mix(fromPose.center[0], liveTarget.center[0], f),
              mix(fromPose.center[1], liveTarget.center[1], f),
            ],
            zoom: mix(fromPose.zoom, liveTarget.zoom, f) - pullback,
          };
          if (u >= 1) {
            pose = liveTarget;
            mode = 'following';
          }
          return pose;
        }
        pose = liveTarget;
        return pose;
      }

      return pose;
    },
  };
}
