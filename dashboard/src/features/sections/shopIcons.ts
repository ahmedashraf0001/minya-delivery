import type { ShopKind } from './shopTools';

export const ICON_SIZE = 32;
export const ICON_SELECTED_SIZE = 46;
const PIXEL_RATIO = 2;

export interface ShopPalette {
  readonly ink: string;
  readonly surface: string;
  readonly yellow: string;
  readonly grey: string;
  readonly teal: string;
}

export function readShopPalette(el: HTMLElement): ShopPalette {
  const css = getComputedStyle(el);
  const get = (name: string) => css.getPropertyValue(name).trim();
  return {
    ink: get('--color-ink'),
    surface: get('--color-surface'),
    yellow: get('--color-yellow'),
    grey: get('--color-shop-unconfirmed'),
    teal: get('--color-teal'),
  };
}

export function iconName(kind: ShopKind, selected: boolean): string {
  return `shop-${kind}${selected ? '-sel' : ''}`;
}

export const SHOP_KINDS: readonly ShopKind[] = ['confirmed', 'learned', 'open', 'learned-open'];

function diamond(ctx: CanvasRenderingContext2D, c: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(c, c - r);
  ctx.lineTo(c + r, c);
  ctx.lineTo(c, c + r);
  ctx.lineTo(c - r, c);
  ctx.closePath();
}

/** A diamond: white confirmed, yellow learned from purchases, dashed grey unconfirmed. Selected is larger with a teal ring. */
export function drawShopIcon(kind: ShopKind, selected: boolean, pal: ShopPalette): ImageData {
  const size = selected ? ICON_SELECTED_SIZE : ICON_SIZE;
  const px = size * PIXEL_RATIO;
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d unavailable');
  ctx.scale(PIXEL_RATIO, PIXEL_RATIO);
  const c = size / 2;
  if (selected) {
    diamond(ctx, c, c - 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = pal.teal;
    ctx.stroke();
  }
  diamond(ctx, c, 10);
  ctx.fillStyle = kind === 'learned' || kind === 'learned-open' ? pal.yellow : pal.surface;
  ctx.fill();
  const open = kind === 'open' || kind === 'learned-open';
  ctx.lineWidth = 2.5;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = open ? pal.grey : pal.ink;
  ctx.setLineDash(open ? [4, 3] : []);
  ctx.stroke();
  return ctx.getImageData(0, 0, px, px);
}

export const ICON_PIXEL_RATIO = PIXEL_RATIO;
