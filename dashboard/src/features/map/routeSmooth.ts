const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function geoDistM(a: readonly [number, number], b: readonly [number, number]): number {
  const mLat = 111_132;
  const mLon = 111_320 * Math.cos(((a[1] + b[1]) * 0.5) * DEG2RAD);
  return Math.hypot((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat);
}

function geoBearingDeg(a: readonly [number, number], b: readonly [number, number]): number {
  const mLat = 111_132;
  const mLon = 111_320 * Math.cos(((a[1] + b[1]) * 0.5) * DEG2RAD);
  return (((Math.atan2((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat) * RAD2DEG) % 360) + 360) % 360;
}

function shortestDiffDeg(a: number, b: number): number {
  return ((b - a + 540) % 360) - 180;
}

/**
 * Rounds corners of a street trip polyline using bounded quadratic Bezier fillets.
 * Straight segments (turn < 5 deg) are left untouched; every curved point stays
 * strictly within maxDevM (default 6 m, safely <= 8 m) of the street centerline.
 */
export function smoothRouteCorners(
  coords: readonly (readonly [number, number])[],
  maxDevM = 6,
  samples = 6
): [number, number][] {
  if (coords.length <= 2) {
    return coords.map((pt) => [pt[0], pt[1]]);
  }

  const out: [number, number][] = [[coords[0]![0], coords[0]![1]]];
  const maxCutM = 16;

  for (let i = 1; i < coords.length - 1; i++) {
    const prev = coords[i - 1]!;
    const cur = coords[i]!;
    const next = coords[i + 1]!;

    const l0 = geoDistM(prev, cur);
    const l1 = geoDistM(cur, next);
    if (l0 < 2 || l1 < 2) {
      out.push([cur[0], cur[1]]);
      continue;
    }

    const turnDeg = Math.abs(shortestDiffDeg(geoBearingDeg(prev, cur), geoBearingDeg(cur, next)));
    if (turnDeg < 5) {
      out.push([cur[0], cur[1]]);
      continue;
    }

    const sinHalf = Math.max(0.05, Math.sin((turnDeg * 0.5) * DEG2RAD));
    // Midpoint deviation from vertex B is 0.5 * d * sin(turn/2) <= maxDevM
    const d = Math.min(0.42 * l0, 0.42 * l1, (2 * maxDevM) / sinHalf, maxCutM);
    if (d < 0.8) {
      out.push([cur[0], cur[1]]);
      continue;
    }

    const f0 = d / l0;
    const f1 = d / l1;
    const q0: [number, number] = [
      cur[0] + (prev[0] - cur[0]) * f0,
      cur[1] + (prev[1] - cur[1]) * f0,
    ];
    const q1: [number, number] = [
      cur[0] + (next[0] - cur[0]) * f1,
      cur[1] + (next[1] - cur[1]) * f1,
    ];

    const steps = Math.max(3, samples);
    for (let s = 0; s < steps; s++) {
      const t = s / (steps - 1);
      const u = 1 - t;
      const lng = u * u * q0[0] + 2 * u * t * cur[0] + t * t * q1[0];
      const lat = u * u * q0[1] + 2 * u * t * cur[1] + t * t * q1[1];
      const last = out[out.length - 1]!;
      if (geoDistM(last, [lng, lat]) > 0.35) {
        out.push([lng, lat]);
      }
    }
  }

  const end = coords[coords.length - 1]!;
  out.push([end[0], end[1]]);
  return out;
}
