import { ApiError } from '../../shared/api/apiClient';
import type { Shop } from './sectionsApi';

/** How a shop is drawn: its source and whether anyone confirmed it. */
export type ShopKind = 'confirmed' | 'learned' | 'open' | 'learned-open';

export function shopKind(shop: Pick<Shop, 'source' | 'confirmed'>): ShopKind {
  if (shop.source === 'purchase') return shop.confirmed ? 'learned' : 'learned-open';
  return shop.confirmed ? 'confirmed' : 'open';
}

const WEEK_MS = 7 * 24 * 3_600_000;

/** Shops the system learned from purchases in the last 7 days, newest first. */
export function learnedRecently(shops: readonly Shop[], nowMs: number, limit = 5): Shop[] {
  return shops
    .filter((s) => s.source === 'purchase' && nowMs - Date.parse(s.created_at) <= WEEK_MS)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, limit);
}

export function topPurchased(shops: readonly Shop[], limit = 5): Shop[] {
  return shops
    .filter((s) => s.purchases > 0)
    .sort((a, b) => b.purchases - a.purchases || a.name.localeCompare(b.name, 'ar'))
    .slice(0, limit);
}

/** Search text without the differences people type differently: diacritics, alef forms, ya, ta marbuta. */
export function normalizeName(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Metres between two points; good enough inside one town. */
export function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const kLat = 111_320;
  const kLng = 111_320 * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot((a.lat - b.lat) * kLat, (a.lng - b.lng) * kLng);
}

/** Other shops whose name matches `text` (all of them when empty), the nearest first. */
export function mergeCandidates(from: Shop, shops: readonly Shop[], text: string, limit = 8): Shop[] {
  const needle = normalizeName(text);
  return shops
    .filter((s) => s.id !== from.id && (needle === '' || normalizeName(s.name).includes(needle)))
    .map((s) => ({ s, d: metresBetween(from, s) }))
    .sort((x, y) => x.d - y.d)
    .slice(0, limit)
    .map((x) => x.s);
}

/** What went wrong with an edit, and that nothing was saved. */
export function shopErrorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.kind !== 'server') return 'مفيش اتصال، والتعديل ما اتحفظش. حاول تاني.';
    if (err.code.startsWith('invalid_payload')) return 'البيانات مش مظبوطة، والتعديل ما اتحفظش. راجعها وحاول تاني.';
    if (err.status === 404) return 'المحل ده اتغيّر أو اتمسح. حدّث الصفحة.';
    if (err.status === 403) return 'مش مسموح لك بالتعديل ده.';
  }
  return 'التعديل ما اتحفظش. حاول تاني.';
}
