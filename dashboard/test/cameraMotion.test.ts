import { describe, expect, it } from 'vitest';
import {
  createCameraMotion,
  FOLLOW_ZOOM_DESKTOP,
  LOOK_AHEAD_M,
} from '../src/features/map/cameraMotion';

function approxDistM(a: readonly [number, number], b: readonly [number, number]): number {
  return Math.hypot((b[0] - a[0]) * 95_900, (b[1] - a[1]) * 111_200);
}

describe('cameraMotion', () => {
  it('flies with a slight pull-back arc and hands over to follow with zero jump', () => {
    const cam = createCameraMotion({ center: [31.3465, 30.5119], zoom: 15.0 });
    const startMs = 1_000;
    cam.flyToCourier('c-1', startMs, false);

    // Moving courier heading North at ~9 m/s
    const sampleCourier = (nowMs: number) => {
      const dtSec = (nowMs - startMs) / 1000;
      return {
        lng: 31.348,
        lat: 30.512 + (dtSec * 9) / 111_200,
        bearing: 0,
      };
    };

    // Mid-flight pull-back check (at f = 0.5, zoom is strictly below linear midpoint)
    const midMs = startMs + 625;
    const midPose = cam.step(midMs, sampleCourier(midMs), 0);
    const linearMidZoom = (15.0 + FOLLOW_ZOOM_DESKTOP) * 0.5;
    expect(midPose.zoom).toBeLessThan(linearMidZoom - 0.1);

    // Step finely across the 1250ms flight -> follow hand-over boundary
    let prev = midPose;
    for (let t = startMs + 1100; t <= startMs + 1400; t += 16) {
      const next = cam.step(t, sampleCourier(t), 0);
      const jumpM = approxDistM(prev.center, next.center);
      const zoomJump = Math.abs(next.zoom - prev.zoom);
      if (t >= startMs + 1200) {
        // Courier moves ~0.14 m per 16ms frame; camera must be completely smooth (< 3 m/frame)
        expect(jumpM).toBeLessThan(3);
        expect(zoomJump).toBeLessThan(0.05);
      }
      prev = next;
    }

    expect(cam.getMode()).toBe('following');
    expect(prev.zoom).toBeCloseTo(FOLLOW_ZOOM_DESKTOP, 3);
  });

  it('looks ahead in the direction of travel and damps heading changes smoothly', () => {
    const cam = createCameraMotion({ center: [31.3465, 30.5119], zoom: 16.9 });
    cam.flyToCourier('c-1', 0, true); // instant jump (reduced motion)

    // Heading East (90 deg)
    const eastPose = cam.step(16, { lng: 31.347, lat: 30.512, bearing: 90 }, 0);
    const eastOffsetM = (eastPose.center[0] - 31.347) * 95_900;
    expect(eastOffsetM).toBeCloseTo(LOOK_AHEAD_M, 0);

    // Courier turns South (180 deg) -> camera look-ahead damps smoothly rather than snapping
    const turn1 = cam.step(116, { lng: 31.347, lat: 30.512, bearing: 180 }, 0);
    const eastAfter100ms = (turn1.center[0] - 31.347) * 95_900;
    expect(eastAfter100ms).toBeGreaterThan(20);
    expect(eastAfter100ms).toBeLessThan(LOOK_AHEAD_M);

    // After several seconds of stepping, look-ahead settles southward
    let settled = turn1;
    for (let t = 166; t <= 4000; t += 50) {
      settled = cam.step(t, { lng: 31.347, lat: 30.512, bearing: 180 }, 0);
    }
    const southOffsetM = (30.512 - settled.center[1]) * 111_200;
    expect(southOffsetM).toBeGreaterThan(LOOK_AHEAD_M * 0.85);
  });

  it('switches couriers cleanly in mid-flight without jumping', () => {
    const cam = createCameraMotion({ center: [31.345, 30.51], zoom: 15.0 });
    cam.flyToCourier('c-1', 0, false);
    const at500 = cam.step(500, { lng: 31.347, lat: 30.512, bearing: 0 }, 0);

    // Switch to c-2 in mid-flight
    cam.flyToCourier('c-2', 500, false);
    const at516 = cam.step(516, { lng: 31.351, lat: 30.515, bearing: 90 }, 0);
    expect(approxDistM(at500.center, at516.center)).toBeLessThan(5);
    expect(Math.abs(at516.zoom - at500.zoom)).toBeLessThan(0.05);
    expect(cam.getTargetCourierId()).toBe('c-2');
  });

  it('stops following on user drag/zoom and resumes cleanly on demand', () => {
    const cam = createCameraMotion({ center: [31.346, 30.511], zoom: 15.0 });
    cam.flyToCourier('c-1', 0, true);
    cam.step(16, { lng: 31.347, lat: 30.512, bearing: 0 }, 0);
    expect(cam.getMode()).toBe('following');

    cam.stopFollowing({ center: [31.349, 30.514], zoom: 16.2 });
    expect(cam.getMode()).toBe('detached');
    expect(cam.getTargetCourierId()).toBe('c-1');
    expect(cam.isAnimating(100)).toBe(false);

    cam.resumeFollowing(200, false);
    expect(cam.getMode()).toBe('flying');
    const pose = cam.step(200, { lng: 31.347, lat: 30.512, bearing: 0 }, 0);
    expect(pose.center[0]).toBeCloseTo(31.349, 5);
    expect(pose.zoom).toBeCloseTo(16.2, 4);
  });
});
