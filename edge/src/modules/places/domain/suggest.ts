import {
  CATEGORY_LABELS,
  SHOP_CATEGORIES,
  isShopCategory,
  keywordNeeds,
  normalizeArabic,
  type ShopCategory,
} from "./categories.js";

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Shop {
  id: string;
  name: string;
  category: ShopCategory;
  lat: number;
  lng: number;
  note: string | null;
  /** False for a shop from open data that nobody bought from yet: it may be gone or misplaced. */
  confirmed: boolean;
  /** Orders bought there. */
  purchases: number;
  /** Other kinds bought there at least twice. */
  alsoSells: ShopCategory[];
}

/** What the database tells the edge about one request (api.courier_order_brief). */
export interface OrderBrief {
  orderId: string;
  state: string;
  requestText: string;
  purchasePlaceText: string | null;
  purchasePoint: LatLng | null;
  /** The door once the courier may see it; before that a rough spot. */
  customerPoint: LatLng | null;
  updatedAt: string;
}

/** What a language model may answer: the kinds needed and picked shops, each with a short reason. */
export interface ModelAnswer {
  needs: ShopCategory[];
  picks: { id: string; reason: string }[];
}

export interface SuggestedShop {
  id: string;
  name: string;
  category: ShopCategory;
  category_label: string;
  lat: number;
  lng: number;
  /** From the spot the courier would buy near: the named place, else the customer. */
  distance_m: number | null;
  reason: string;
  /** 1 is the best pick. */
  rank: number;
}

export interface ShopSuggestions {
  order_id: string;
  source: "ai" | "keywords";
  needs: { category: ShopCategory; label: string }[];
  shops: SuggestedShop[];
}

const EARTH_RADIUS_M = 6_371_000;

export function distanceM(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Where shops are measured from: the place the customer pointed at, else the customer. */
export function anchorOf(brief: OrderBrief): LatLng | null {
  return brief.purchasePoint ?? brief.customerPoint;
}

/** Shops whose name the customer wrote in the request or as the place to buy from. */
export function namedShops(brief: OrderBrief, shops: Shop[]): Shop[] {
  const haystack = ` ${normalizeArabic(`${brief.purchasePlaceText ?? ""} ${brief.requestText}`)} `;
  return shops.filter((shop) => {
    const name = normalizeArabic(shop.name);
    if (name.length < 3) return false;
    if (haystack.includes(` ${name} `)) return true;
    // "فرن الأمل" written as "الأمل": the shop's own name without its kind word.
    const parts = name.split(" ").filter((p) => p.length >= 3);
    const distinctive = parts.length > 1 ? parts.slice(1).join(" ") : null;
    return distinctive !== null && distinctive.length >= 4 && haystack.includes(` ${distinctive} `);
  });
}

/** Whether a shop sells this kind: its own kind, or one couriers bought there again and again. */
export function sells(shop: Shop, kind: ShopCategory): boolean {
  return shop.category === kind || shop.alsoSells.includes(kind);
}

/** Purchases past this count no more: a favourite shop must not win from across town by habit alone. */
export const TRUSTED_PURCHASES = 15;

/**
 * How far a shop feels: a shop couriers keep buying from counts as nearer (at most 2.4 times), one nobody confirmed
 * as further. With no purchases and confirmed, it is the real distance.
 */
export function feltDistanceM(anchor: LatLng, shop: Shop): number {
  const trust = (shop.confirmed ? 1 : 0.6) * (1 + 0.35 * Math.log2(1 + Math.min(shop.purchases, TRUSTED_PURCHASES)));
  return distanceM(anchor, shop) / trust;
}

/** Why a shop of this kind is suggested, with what the couriers learned about it. */
export function kindReason(shop: Shop, kind: ShopCategory): string {
  const label = `${CATEGORY_LABELS[kind]} قريب`;
  if (shop.purchases > 0) return `${label}، المناديب اشتروا منه ${timesArabic(shop.purchases)}`;
  if (!shop.confirmed) return `${label}، لسه محدش اشترى منه`;
  return label;
}

export function timesArabic(n: number): string {
  if (n === 1) return "مرة";
  if (n === 2) return "مرتين";
  if (n <= 10) return `${n} مرات`;
  return `${n} مرة`;
}

/** The nearest shops to a spot, at most [limit], for the model to choose from. */
export function candidatesFor(brief: OrderBrief, shops: Shop[], limit = 60): Shop[] {
  const anchor = anchorOf(brief);
  if (!anchor) return shops.slice(0, limit);
  return [...shops].sort((a, b) => distanceM(anchor, a) - distanceM(anchor, b)).slice(0, limit);
}

function suggested(shop: Shop, anchor: LatLng | null, reason: string, rank: number): SuggestedShop {
  return {
    id: shop.id,
    name: shop.name,
    category: shop.category,
    category_label: CATEGORY_LABELS[shop.category],
    lat: shop.lat,
    lng: shop.lng,
    distance_m: anchor ? Math.round(distanceM(anchor, shop)) : null,
    reason,
    rank,
  };
}

function needsList(needs: ShopCategory[]) {
  return needs.map((category) => ({ category, label: CATEGORY_LABELS[category] }));
}

/**
 * Picks without a model: the shops the customer named first, then for each needed kind its nearest shops
 * (three for the first kind, two for the others), at most eight in all.
 */
export function suggestByKeywords(brief: OrderBrief, shops: Shop[]): ShopSuggestions {
  const anchor = anchorOf(brief);
  const needs = keywordNeeds(`${brief.purchasePlaceText ?? ""} ${brief.requestText}`);
  const out: SuggestedShop[] = [];
  const taken = new Set<string>();
  const add = (shop: Shop, reason: string) => {
    if (taken.has(shop.id) || out.length >= 8) return;
    taken.add(shop.id);
    out.push(suggested(shop, anchor, reason, out.length + 1));
  };

  for (const shop of namedShops(brief, shops)) add(shop, "العميل كاتب اسم المحل ده");

  needs.forEach((category, index) => {
    const ofKind = shops.filter((s) => sells(s, category));
    const sorted = anchor
      ? ofKind.sort((a, b) => feltDistanceM(anchor, a) - feltDistanceM(anchor, b))
      : ofKind.sort((a, b) => b.purchases - a.purchases);
    for (const shop of sorted.slice(0, index === 0 ? 3 : 2)) {
      add(shop, kindReason(shop, category));
    }
  });

  return { order_id: brief.orderId, source: "keywords", needs: needsList(needs), shops: out };
}

/** The model's picks, kept only where they name real candidates; the keyword picks fill what it left out. */
export function mergeModelAnswer(brief: OrderBrief, candidates: Shop[], answer: ModelAnswer): ShopSuggestions {
  const anchor = anchorOf(brief);
  const byId = new Map(candidates.map((s) => [s.id, s]));
  const out: SuggestedShop[] = [];
  const taken = new Set<string>();
  for (const pick of answer.picks) {
    const shop = byId.get(pick.id);
    if (!shop || taken.has(shop.id) || out.length >= 8) continue;
    taken.add(shop.id);
    out.push(suggested(shop, anchor, pick.reason, out.length + 1));
  }
  const needs = answer.needs.length > 0 ? answer.needs : keywordNeeds(brief.requestText);
  if (out.length === 0) {
    const fallback = suggestByKeywords(brief, candidates);
    return { ...fallback, source: "ai", needs: needsList(needs) };
  }
  return { order_id: brief.orderId, source: "ai", needs: needsList(needs), shops: out };
}

/** The chat messages for the model. Shop ids are short numbers so the answer stays small. */
export function buildModelPrompt(brief: OrderBrief, candidates: Shop[]): { system: string; user: string } {
  const anchor = anchorOf(brief);
  const lines = candidates.map((shop, i) => {
    const away = anchor ? `${Math.round(distanceM(anchor, shop))}م` : "?";
    const kinds = [shop.category, ...shop.alsoSells].join("+");
    const learned = shop.purchases > 0 ? `اشتروا منه ${shop.purchases}` : shop.confirmed ? "" : "غير مؤكد";
    // A name is typed by couriers: no line breaks or separators that could change the list the model reads.
    const name = shop.name.replace(/[\u0000-\u001f|]+/g, " ").trim();
    return `${i + 1}|${name}|${kinds}|${away}|${learned}`;
  });
  const system = [
    "You help a delivery courier in a small Egyptian town decide where to buy what a customer asked for.",
    "The request is in Egyptian Arabic. Work out which kinds of shop sell the items, then pick the best shops",
    "from the numbered list: a shop the customer named comes first, then the right kind, then one couriers",
    "already bought from (اشتروا منه N), then the nearest. Avoid shops marked غير مؤكد when another fits.",
    "Pick at most 6 shops, only from the list. If no listed shop fits, pick none.",
    `Kinds: ${SHOP_CATEGORIES.join(", ")}.`,
    'Answer with JSON only, no other text: {"needs":["kind",...],"picks":[{"n":<list number>,"why":"<Egyptian Arabic, at most 8 words>"}]}',
  ].join(" ");
  const user = [
    `الطلب: ${brief.requestText.slice(0, 800)}`,
    brief.purchasePlaceText ? `مكان الشرا اللي العميل كتبه: ${brief.purchasePlaceText.slice(0, 200)}` : "",
    "المحلات (رقم|اسم|نوع|المسافة|اللي اتعلمناه):",
    lines.length > 0 ? lines.join("\n") : "(مفيش محلات متسجلة)",
  ]
    .filter(Boolean)
    .join("\n");
  return { system, user };
}

/** Reads the model's text; anything that is not the agreed JSON gives null. */
export function parseModelAnswer(raw: string, candidates: Shop[]): ModelAnswer | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as { needs?: unknown; picks?: unknown };
  const needs = Array.isArray(obj.needs) ? obj.needs.filter(isShopCategory).slice(0, 5) : [];
  const picks: { id: string; reason: string }[] = [];
  if (Array.isArray(obj.picks)) {
    for (const item of obj.picks.slice(0, 8)) {
      if (!item || typeof item !== "object") continue;
      const { n, why } = item as { n?: unknown; why?: unknown };
      const index = typeof n === "number" ? n : typeof n === "string" ? Number(n) : NaN;
      const shop = Number.isInteger(index) ? candidates[index - 1] : undefined;
      if (!shop) continue;
      const reason = typeof why === "string" && why.trim() ? why.trim().slice(0, 80) : CATEGORY_LABELS[shop.category];
      picks.push({ id: shop.id, reason });
    }
  }
  if (needs.length === 0 && picks.length === 0) return null;
  return { needs, picks };
}
