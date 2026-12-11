export interface ScreenBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface PlacementBounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

function overlapArea(a: ScreenBox, b: ScreenBox): number {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  if (ox <= 0) return 0;
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (oy <= 0) return 0;
  return ox * oy;
}

/**
 * Picks a free side around a shop or customer pin so its name tag never covers
 * a courier, a number badge, another tag, or the trip line.
 */
export function placePinTag(
  anchorX: number,
  anchorY: number,
  bw: number,
  bh: number,
  kind: 'shop' | 'customer',
  occupied: readonly ScreenBox[],
  bounds: PlacementBounds
): ScreenBox {
  const clampX = (x: number) => Math.max(bounds.left, Math.min(Math.max(bounds.left, bounds.right - bw), x));
  const clampY = (y: number) => Math.max(bounds.top, Math.min(Math.max(bounds.top, bounds.bottom - bh), y));

  const gap = 16;
  const above: ScreenBox = { x: clampX(anchorX - bw * 0.5), y: clampY(anchorY - gap - bh), w: bw, h: bh };
  const below: ScreenBox = { x: clampX(anchorX - bw * 0.5), y: clampY(anchorY + gap), w: bw, h: bh };
  const right: ScreenBox = { x: clampX(anchorX + gap + 2), y: clampY(anchorY - bh * 0.5), w: bw, h: bh };
  const left: ScreenBox = { x: clampX(anchorX - gap - 2 - bw), y: clampY(anchorY - bh * 0.5), w: bw, h: bh };
  const aboveRight: ScreenBox = { x: clampX(anchorX + 12), y: clampY(anchorY - gap - bh), w: bw, h: bh };
  const aboveLeft: ScreenBox = { x: clampX(anchorX - 12 - bw), y: clampY(anchorY - gap - bh), w: bw, h: bh };
  const belowRight: ScreenBox = { x: clampX(anchorX + 12), y: clampY(anchorY + gap), w: bw, h: bh };
  const belowLeft: ScreenBox = { x: clampX(anchorX - 12 - bw), y: clampY(anchorY + gap), w: bw, h: bh };

  const candidates =
    kind === 'shop'
      ? [right, left, below, above, belowRight, belowLeft, aboveRight, aboveLeft]
      : [above, right, left, below, aboveRight, aboveLeft, belowRight, belowLeft];

  let best = candidates[0]!;
  let bestOverlap = Infinity;

  for (const cand of candidates) {
    let total = 0;
    for (let i = 0; i < occupied.length; i++) {
      total += overlapArea(cand, occupied[i]!);
    }
    if (total === 0) return cand;
    if (total < bestOverlap) {
      bestOverlap = total;
      best = cand;
    }
  }

  return best;
}
