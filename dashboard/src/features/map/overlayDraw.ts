// Canvas drawing of the live-map marks (docs/VISUAL_RULES.md, Map and Live map).
// Values follow design/live-map/index.html. Pure drawing: no map, store or React here.
import type { RiderFrame, RiderSprites, RiderState } from './riderSprites';
import type { ScreenBox } from './tagPlacement';

export interface OverlayPalette {
  readonly ink: string;
  readonly onInk: string;
  readonly surface: string;
  readonly teal: string;
  readonly onTeal: string;
  readonly yellow: string;
  readonly busyDrop: string;
  readonly lostDrop: string;
  readonly pillShadow: string;
  readonly trail: string;
  readonly ringFill: string;
  readonly treeShadow: string;
  readonly treeACrown: string;
  readonly treeATop: string;
  readonly treeBCrown: string;
  readonly treeBTop: string;
  readonly fontFamily: string;
}

export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

export function readPalette(el: Element): OverlayPalette {
  const cs = getComputedStyle(el);
  const v = (name: string): string => {
    const value = cs.getPropertyValue(name).trim();
    if (!value) throw new Error(`Missing design token ${name}`);
    return value;
  };
  return {
    ink: v('--color-ink'),
    onInk: v('--color-on-ink'),
    surface: v('--color-surface'),
    teal: v('--color-teal'),
    onTeal: v('--color-on-teal'),
    yellow: v('--color-yellow'),
    busyDrop: v('--color-drop-busy'),
    lostDrop: v('--color-drop-lost'),
    pillShadow: v('--color-pill-shadow'),
    trail: v('--color-trail'),
    ringFill: v('--color-ring-fill'),
    treeShadow: v('--color-tree-shadow'),
    treeACrown: v('--color-tree-a-crown'),
    treeATop: v('--color-tree-a-top'),
    treeBCrown: v('--color-tree-b-crown'),
    treeBTop: v('--color-tree-b-top'),
    fontFamily: v('--font-family'),
  };
}

export function mix(a: number, b: number, f: number): number {
  return a + (b - a) * f;
}

export function smoothstep(a: number, b: number, x: number): number {
  const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

export function easeInOutCubic(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function tracePath(ctx: CanvasRenderingContext2D, pts: readonly ScreenPoint[]): void {
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
}

// ---------------------------------------------------------------------------------------------
// Trees: flat decoration on green ground, a little sway.
// ---------------------------------------------------------------------------------------------

/** About 200 m: more than any tree crown is wide on screen at zoom 14 and closer. */
const CULL_PAD_DEG = 0.002;

/** Flat array of [lng, lat, size, shade] groups of four, as written by map/scripts/build-trees.mjs. */
export interface TreeField {
  readonly data: Float32Array;
}

export function drawTrees(
  ctx: CanvasRenderingContext2D,
  trees: TreeField,
  project: (lng: number, lat: number) => ScreenPoint,
  west: number,
  east: number,
  south: number,
  north: number,
  zoom: number,
  tSec: number,
  alpha: number,
  swaying: boolean,
  pal: OverlayPalette,
  w: number,
  h: number
): void {
  const unit = Math.pow(2, zoom - 16.9) * 13;
  const d = trees.data;
  ctx.save();
  ctx.globalAlpha = alpha;
  for (let i = 0; i < d.length; i += 4) {
    const lng = d[i]!;
    const lat = d[i + 1]!;
    if (lng < west - CULL_PAD_DEG || lng > east + CULL_PAD_DEG || lat < south - CULL_PAD_DEG || lat > north + CULL_PAD_DEG) continue;
    const p = project(lng, lat);
    if (p.x < -40 || p.y < -40 || p.x > w + 40 || p.y > h + 40) continue;
    const r = unit * d[i + 2]!;
    const shade = d[i + 3]!;
    const sway = swaying ? Math.sin(tSec * 1.3 + shade * 9) * r * 0.05 : 0;
    ctx.fillStyle = pal.treeShadow;
    ctx.beginPath();
    ctx.ellipse(p.x + r * 0.5, p.y + r * 0.3, r * 1.05, r * 0.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = shade > 0.5 ? pal.treeACrown : pal.treeBCrown;
    ctx.beginPath();
    ctx.arc(p.x + sway, p.y - r * 0.45, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = shade > 0.5 ? pal.treeATop : pal.treeBTop;
    ctx.beginPath();
    ctx.arc(p.x + sway - r * 0.22, p.y - r * 0.68, r * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// Courier marks
// ---------------------------------------------------------------------------------------------

export type MarkState = RiderState;

/** The small drop of a courier who does not matter for the current question. */
export function drawDrop(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  bearingDeg: number,
  state: MarkState,
  alpha: number,
  scale: number,
  pal: OverlayPalette
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate((bearingDeg * Math.PI) / 180);

  const q = 8.5;
  const tip = 15.5;
  ctx.beginPath();
  ctx.moveTo(0, -tip);
  ctx.quadraticCurveTo(3.4, -10.5, q * 0.78, -q * 0.62);
  ctx.arc(0, 0, q, -0.67, Math.PI + 0.67);
  ctx.quadraticCurveTo(-3.4, -10.5, 0, -tip);
  ctx.closePath();

  ctx.lineJoin = 'round';
  if (state === 'lost') {
    ctx.fillStyle = pal.surface;
    ctx.fill();
    ctx.setLineDash([3.5, 2.5]);
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = pal.lostDrop;
    ctx.stroke();
  } else {
    ctx.lineWidth = 5;
    ctx.strokeStyle = pal.surface;
    ctx.stroke();
    ctx.fillStyle = state === 'busy' ? pal.busyDrop : pal.teal;
    ctx.fill();
    if (state === 'busy') {
      ctx.beginPath();
      ctx.arc(0, 0, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = pal.surface;
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Soft ring that breathes under the followed courier; dashed and still when the signal is lost. */
export function drawRing(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  pulse01: number,
  lost: boolean,
  alpha: number,
  pal: OverlayPalette
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(
    x,
    y - size * 0.02,
    size * (0.3 + 0.012 * pulse01),
    size * (0.25 + 0.01 * pulse01),
    0,
    0,
    Math.PI * 2
  );
  if (lost) {
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = pal.lostDrop;
  } else {
    ctx.fillStyle = pal.ringFill;
    ctx.fill();
    ctx.strokeStyle = pal.teal;
  }
  ctx.stroke();
  ctx.restore();
}

/** Rider from the shared sprite sheets: soft shadow on the ground, then the rider on its ground point. */
export function drawRider(
  ctx: CanvasRenderingContext2D,
  sprites: RiderSprites,
  frame: RiderFrame,
  sheet: HTMLImageElement,
  x: number,
  y: number,
  size: number,
  headingDeg: number,
  alpha: number
): void {
  const m = sprites.manifest;
  ctx.save();
  ctx.globalAlpha *= alpha;

  const sh = m.shadow;
  ctx.save();
  ctx.translate(x + size * sh.offset[0], y + size * sh.offset[1]);
  ctx.rotate((headingDeg * Math.PI) / 180);
  const shW = (size * sh.width) / sh.sourceSize;
  const shH = (size * sh.height) / sh.sourceSize;
  ctx.drawImage(sprites.shadow, -shW / 2, -shH / 2, shW, shH);
  ctx.restore();

  const drawW = (size * m.frameWidth) / m.sourceSize;
  const drawH = (size * m.frameHeight) / m.sourceSize;
  const left = x - drawW * m.anchor[0];
  const top = y - drawH * m.anchor[1];
  const sx = frame.col * m.frameWidth;
  const sy = frame.row * m.frameHeight;
  if (frame.flip) {
    ctx.translate(x, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(sheet, sx, sy, m.frameWidth, m.frameHeight, -drawW * m.anchor[0], top, drawW, drawH);
  } else {
    ctx.drawImage(sheet, sx, sy, m.frameWidth, m.frameHeight, left, top, drawW, drawH);
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// Trail, trip, destination
// ---------------------------------------------------------------------------------------------

/** Teal trail behind the courier that fades out towards its far end. */
export function drawTrail(
  ctx: CanvasRenderingContext2D,
  pts: readonly ScreenPoint[],
  lineWidth: number,
  alpha: number,
  pal: OverlayPalette
): void {
  if (pts.length < 2) return;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  const gradient = ctx.createLinearGradient(first.x, first.y, last.x, last.y);
  gradient.addColorStop(0, withAlpha(pal.trail, 0));
  gradient.addColorStop(1, withAlpha(pal.trail, 0.6));
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  tracePath(ctx, pts);
  ctx.strokeStyle = gradient;
  ctx.lineWidth = lineWidth * 0.8;
  ctx.stroke();
  ctx.restore();
}

/** Yellow trip with a thin ink edge and small white dashes that move along it. */
export function drawTripAhead(
  ctx: CanvasRenderingContext2D,
  pts: readonly ScreenPoint[],
  lineWidth: number,
  dashOffset: number | null,
  alpha: number,
  pal: OverlayPalette
): void {
  if (pts.length < 2) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  tracePath(ctx, pts);
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = lineWidth + 4;
  ctx.stroke();
  ctx.strokeStyle = pal.yellow;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  if (dashOffset !== null) {
    ctx.setLineDash([2, 26]);
    ctx.lineDashOffset = dashOffset;
    ctx.strokeStyle = pal.surface;
    ctx.lineWidth = lineWidth * 0.42;
    ctx.stroke();
  }
  ctx.restore();
}

/** Thin dotted last metres between a street and a door. */
export function drawConnectors(
  ctx: CanvasRenderingContext2D,
  connectors: readonly (readonly [ScreenPoint, ScreenPoint])[],
  alpha: number,
  pal: OverlayPalette
): void {
  if (connectors.length === 0) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.lineCap = 'round';
  ctx.setLineDash([0.1, 5]);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = pal.ink;
  for (const [a, b] of connectors) {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();
}

/** Ink dot with white ring; a slow pulse spreads from it when `pulse01` is given. */
export function drawDestination(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  pulse01: number | null,
  alpha: number,
  pal: OverlayPalette
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  if (pulse01 !== null) {
    ctx.strokeStyle = withAlpha(pal.ink, 0.35 * (1 - pulse01));
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, 9 + pulse01 * 22, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = pal.ink;
  ctx.strokeStyle = pal.surface;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(x, y, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** Short ring where the admin touched a courier. */
export function drawTapRipple(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  progress01: number,
  pal: OverlayPalette
): void {
  ctx.save();
  ctx.strokeStyle = withAlpha(pal.ink, 0.5 * (1 - progress01));
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(x, y, 10 + progress01 * 30, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

// ---------------------------------------------------------------------------------------------
// Pins and tags
// ---------------------------------------------------------------------------------------------

export function drawShopPin(ctx: CanvasRenderingContext2D, x: number, y: number, pal: OverlayPalette): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = pal.surface;
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = 4;
  drawRoundedRect(ctx, -8, -8, 16, 16, 3);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export function drawCustomerPin(ctx: CanvasRenderingContext2D, x: number, y: number, pal: OverlayPalette): void {
  ctx.save();
  ctx.fillStyle = pal.ink;
  ctx.strokeStyle = pal.surface;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(x, y, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export function drawCourierPill(
  ctx: CanvasRenderingContext2D,
  cx: number,
  bottomY: number,
  name: string,
  rank: number | undefined,
  selected: boolean,
  alpha: number,
  pal: OverlayPalette
): ScreenBox {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.font = `600 14px ${pal.fontFamily}`;
  const nameW = Math.ceil(ctx.measureText(name).width);
  const circleD = rank !== undefined ? 22 : 0;
  const gap = rank !== undefined ? 6 : 0;
  const padRight = 12;
  const padLeft = rank !== undefined ? 4 : 12;
  const pillW = padLeft + circleD + gap + nameW + padRight;
  const pillH = 28;
  const px = Math.round(cx - pillW * 0.5);
  const py = Math.round(bottomY - pillH);

  ctx.shadowColor = pal.pillShadow;
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  drawRoundedRect(ctx, px, py, pillW, pillH, pillH * 0.5);
  ctx.fillStyle = selected ? pal.teal : pal.surface;
  ctx.fill();
  ctx.shadowColor = 'transparent';

  // RTL layout inside the pill: name on the right, number circle on the left
  if (rank !== undefined) {
    const badgeCx = px + padLeft + circleD * 0.5;
    const badgeCy = py + pillH * 0.5;
    ctx.beginPath();
    ctx.arc(badgeCx, badgeCy, circleD * 0.5, 0, Math.PI * 2);
    ctx.fillStyle = selected ? pal.yellow : pal.ink;
    ctx.fill();
    ctx.fillStyle = selected ? pal.ink : pal.onInk;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(rank), badgeCx, badgeCy + 0.5);
  }

  ctx.direction = 'rtl';
  ctx.fillStyle = selected ? pal.onTeal : pal.ink;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, px + pillW - padRight, py + pillH * 0.5 + 0.5);
  ctx.restore();

  return { x: px, y: py, w: pillW, h: pillH };
}

export function measureInkTag(
  ctx: CanvasRenderingContext2D,
  title: string,
  subLine: string | null,
  pal: OverlayPalette
): { bw: number; bh: number } {
  ctx.save();
  ctx.font = `600 14px ${pal.fontFamily}`;
  const titleW = ctx.measureText(title).width;
  let subW = 0;
  if (subLine) {
    ctx.font = `400 14px ${pal.fontFamily}`;
    subW = ctx.measureText(subLine).width;
  }
  ctx.restore();
  return { bw: Math.ceil(Math.max(titleW, subW) + 24), bh: subLine ? 48 : 30 };
}

export function drawInkTag(
  ctx: CanvasRenderingContext2D,
  box: ScreenBox,
  title: string,
  subLine: string | null,
  pal: OverlayPalette
): void {
  ctx.save();
  drawRoundedRect(ctx, box.x, box.y, box.w, box.h, 10);
  ctx.fillStyle = pal.ink;
  ctx.fill();

  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = pal.onInk;
  ctx.font = `600 14px ${pal.fontFamily}`;

  if (subLine) {
    ctx.fillText(title, box.x + box.w * 0.5, box.y + 15);
    ctx.font = `400 14px ${pal.fontFamily}`;
    ctx.globalAlpha = 0.88;
    ctx.fillText(subLine, box.x + box.w * 0.5, box.y + 34);
  } else {
    ctx.fillText(title, box.x + box.w * 0.5, box.y + box.h * 0.5 + 0.5);
  }
  ctx.restore();
}

/** #rrggbb or `rgb(...)` token with a new alpha; tokens are the only colour source. */
function withAlpha(color: string, alpha: number): string {
  if (color.startsWith('#')) {
    const n = parseInt(color.slice(1, 7), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }
  const m = /rgba?\(([^)]+)\)/.exec(color);
  if (!m) throw new Error(`Unsupported colour token ${color}`);
  const [r, g, b] = m[1]!.split(',').map((s) => s.trim());
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
