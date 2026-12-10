import { z } from "zod";

export const PROTOCOL_SUBPROTOCOL = "minya.v1";
export const MAX_FRAME_BYTES = 4096;
const MAX_POINTS_PER_FRAME = 20;
export const STALE_AFTER_MS = 90_000;
export const REMOVE_AFTER_MS = 15 * 60 * 1000;
export const ADMIN_FLUSH_INTERVAL_MS = 2_000;
export const MAX_INVALID_FRAMES = 10;

export const CLOSE_CODES = {
  IDLE_TIMEOUT: 1000,
  REPLACED: 4001,
  INVALID: 4002,
  SESSION_EXPIRED: 4003,
  RATE_LIMITED: 4008,
} as const;

type CourierStatus = "free" | "busy";

export type Point = [
  dt: number,
  lat: number,
  lng: number,
  bearing: number,
  speed: number,
  accuracy: number,
];

export type CourierState = [
  courierId: string,
  st: CourierStatus,
  ts: number,
  lat: number,
  lng: number,
  bearing: number,
  speed: number,
  accuracy: number,
  online: 0 | 1,
];

export interface LocFrame {
  t: "loc";
  s: number;
  ts: number;
  st: CourierStatus;
  p: Point[];
}

export interface CfgFrame {
  t: "cfg";
  ivl: {
    busy: number;
    free: number;
    idle: number;
  };
  smp: number;
}

export interface SnapFrame {
  t: "snap";
  now: number;
  c: CourierState[];
}

export interface DeltaFrame {
  t: "delta";
  now: number;
  c: CourierState[];
  gone: string[];
}

export interface CourFrame {
  t: "cour";
  ts: number;
  p: Point[];
}

export interface LostFrame {
  t: "lost";
  at: number;
}

export interface EvtFrame {
  t: "evt";
  id: string;
  o: string;
  v: number;
  k: string;
}

export const DEFAULT_CFG_FRAME: CfgFrame = {
  t: "cfg",
  ivl: { busy: 5000, free: 15000, idle: 60000 },
  smp: 2000,
};

const pointSchema = z.tuple([
  z.number().int(),
  z.number().int().min(-90_000_000).max(90_000_000),
  z.number().int().min(-180_000_000).max(180_000_000),
  z.number().int().min(0).max(359),
  z.number().int().min(0),
  z.number().int().min(0),
]);

const locFrameSchema = z
  .object({
    t: z.literal("loc"),
    s: z.number().int().min(0),
    ts: z.number().int().positive(),
    st: z.enum(["free", "busy"]),
    p: z.array(pointSchema).min(1).max(MAX_POINTS_PER_FRAME),
  })
  .strict();

function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function parseLocFrame(
  raw: string,
): { ok: true; frame: LocFrame } | { ok: false; reason: string } {
  if (utf8ByteLength(raw) > MAX_FRAME_BYTES) {
    return { ok: false, reason: "frame_too_large" };
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }

  const parsed = locFrameSchema.safeParse(decoded);
  if (!parsed.success) {
    return { ok: false, reason: "invalid_schema" };
  }

  const points = parsed.data.p;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    if (curr[0] <= prev[0]) {
      return { ok: false, reason: "non_ascending_dt" };
    }
  }

  return { ok: true, frame: parsed.data };
}
