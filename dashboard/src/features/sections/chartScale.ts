/** Plain numbers behind the charts, kept apart from the drawing so they can be tested. */

export interface Bar {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** One bar per value in a `width` x `height` area; the tallest fills the height. Zero stays a thin stub. */
export function barLayout(values: readonly number[], width: number, height: number, gap = 0.36): Bar[] {
  if (values.length === 0) return [];
  const max = Math.max(...values, 0);
  const slot = width / values.length;
  const barWidth = slot * (1 - gap);
  return values.map((v, i) => {
    const h = max === 0 ? 0 : (Math.max(0, v) / max) * height;
    const shown = v > 0 ? Math.max(h, 3) : 0;
    return { x: i * slot + (slot - barWidth) / 2, y: height - shown, width: barWidth, height: shown };
  });
}

/** Which bars get a label under them, so long periods stay readable. */
export function labelIndexes(count: number, maxLabels: number): number[] {
  if (count <= 0) return [];
  if (count <= maxLabels) return Array.from({ length: count }, (_, i) => i);
  const step = Math.ceil(count / maxLabels);
  const out: number[] = [];
  for (let i = count - 1; i >= 0; i -= step) out.unshift(i);
  return out;
}

/** 0..1 for the heat grid: the busiest cell is 1, an empty cell 0. */
export function heatLevel(orders: number, max: number): number {
  if (max <= 0 || orders <= 0) return 0;
  return Math.min(1, orders / max);
}

export interface StageView {
  readonly stage: string;
  readonly minutes: number | null;
  readonly slowest: boolean;
}

/** The stage that takes longest is marked; with no minutes at all, none is. A tie marks the first. */
export function markSlowest(stages: readonly { stage: string; minutes: number | null }[]): StageView[] {
  let slowAt = -1;
  let slowMinutes = 0;
  stages.forEach((s, i) => {
    if (s.minutes !== null && s.minutes > slowMinutes) {
      slowMinutes = s.minutes;
      slowAt = i;
    }
  });
  return stages.map((s, i) => ({ ...s, slowest: i === slowAt }));
}

export interface Change {
  /** Whole percent, or null when there is nothing before to compare to. */
  readonly percent: number | null;
  readonly direction: 'up' | 'down' | 'same';
}

export function changeOf(now: number | null, before: number | null): Change {
  if (now === null || before === null || before === 0) return { percent: null, direction: 'same' };
  const percent = Math.round(((now - before) / before) * 100);
  return { percent, direction: percent > 0 ? 'up' : percent < 0 ? 'down' : 'same' };
}

/** `+18%`, `−3%` (a real minus sign), `0%`. */
export function percentText(percent: number): string {
  if (percent > 0) return `+${percent}%`;
  if (percent < 0) return `−${Math.abs(percent)}%`;
  return '0%';
}
