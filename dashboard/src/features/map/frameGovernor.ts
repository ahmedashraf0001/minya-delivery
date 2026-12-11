// Decides what decoration to drop when frames are late: dashes and sway first, trees second.

/** 0 = everything, 1 = no dashes and no sway, 2 = also no trees. */
export type DetailLevel = 0 | 1 | 2;

export interface FrameGovernor {
  record(dtMs: number): void;
  level(): DetailLevel;
}

const EMA_ALPHA = 0.12;
/** Average frame time above which a level is dropped (60 fps is 16.7 ms). */
const DROP_TO_1_MS = 21;
const DROP_TO_2_MS = 28;
/** Average frame time below which a level is given back, after RECOVER_FRAMES in a row. */
const RECOVER_BELOW_MS = 15.5;
const RECOVER_FRAMES = 90;
/** Gaps longer than this are a hidden tab or a stop in drawing, not slow frames. */
const MAX_COUNTED_DT_MS = 100;

export function createFrameGovernor(): FrameGovernor {
  let ema = 16.7;
  let level: DetailLevel = 0;
  let fastFrames = 0;

  return {
    record(dtMs: number): void {
      if (dtMs <= 0 || dtMs > MAX_COUNTED_DT_MS) return;
      ema += (dtMs - ema) * EMA_ALPHA;
      if (ema > DROP_TO_2_MS) {
        level = 2;
        fastFrames = 0;
      } else if (ema > DROP_TO_1_MS && level < 1) {
        level = 1;
        fastFrames = 0;
      } else if (ema < RECOVER_BELOW_MS && level > 0) {
        fastFrames += 1;
        if (fastFrames >= RECOVER_FRAMES) {
          level = (level - 1) as DetailLevel;
          fastFrames = 0;
        }
      } else {
        fastFrames = 0;
      }
    },
    level: () => level,
  };
}
