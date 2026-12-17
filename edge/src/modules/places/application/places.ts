import { isShopCategory, keywordNeeds, type ShopCategory } from "../domain/categories.js";
import {
  buildModelPrompt,
  candidatesFor,
  mergeModelAnswer,
  parseModelAnswer,
  suggestByKeywords,
  type OrderBrief,
  type Shop,
  type ShopSuggestions,
} from "../domain/suggest.js";

export interface PlacesActor {
  userId: string;
  accessToken: string;
}

export interface NewShop {
  name: string;
  category: ShopCategory;
  lat: number;
  lng: number;
  note: string | null;
}

/** Where the courier bought: a listed shop, or a new one by name at the courier's position. */
export interface PurchaseShop {
  shopId: string | null;
  name: string | null;
  category: ShopCategory | null;
  /** What kind of thing was bought, read from the request. */
  kind: ShopCategory | null;
  lat: number | null;
  lng: number | null;
}

export interface RecordedShop {
  id: string;
  name: string;
  created: boolean;
}

export interface PlacesRepository {
  orderBrief(accessToken: string, orderId: string): Promise<OrderBrief>;
  shops(accessToken: string): Promise<Shop[]>;
  addShop(accessToken: string, shop: NewShop): Promise<{ id: string; created: boolean }>;
  recordPurchaseShop(accessToken: string, orderId: string, choice: PurchaseShop): Promise<RecordedShop>;
  setMyAvatar(accessToken: string, path: string | null): Promise<{ avatar_path: string | null; old_path: string | null }>;
  /** The caller's face as couriers see it: the uploaded photo's path, else a Google picture link, else neither. */
  myFace(accessToken: string): Promise<{ avatar_path: string | null; picture_url: string | null }>;
}

export interface AvatarStorage {
  createSignedUploadUrl(path: string): Promise<{ uploadUrl: string; expiresAt: string }>;
  /** Signed links for the paths that exist, keyed by path. */
  createSignedDownloadUrls(paths: string[]): Promise<Map<string, string>>;
  remove(path: string): Promise<void>;
}

/** A language model: the text of its answer, or null when it is out of reach (no key, limit, timeout). */
export interface ShopModel {
  answer(system: string, user: string): Promise<string | null>;
}

export interface SuggestionCache {
  get(key: string): Promise<ShopSuggestions | null>;
  put(key: string, value: ShopSuggestions): Promise<void>;
}

export interface PlacesDeps {
  repo: PlacesRepository;
  avatars: AvatarStorage;
  model: ShopModel | null;
  cache: SuggestionCache | null;
}

/**
 * Where the courier can buy what the order asks for. The model is asked once per request text and shop list;
 * without it (no key, free limit used up, bad answer) the keyword picks answer, so the courier always gets one.
 */
export async function suggestShopsUseCase(
  actor: PlacesActor,
  orderId: string,
  deps: PlacesDeps,
): Promise<ShopSuggestions> {
  const [brief, shops] = await Promise.all([
    deps.repo.orderBrief(actor.accessToken, orderId),
    deps.repo.shops(actor.accessToken),
  ]);
  const candidates = candidatesFor(brief, shops);
  const key = await cacheKey(brief, candidates);
  const cached = deps.cache ? await deps.cache.get(key).catch(() => null) : null;
  if (cached) return cached;

  let result: ShopSuggestions | null = null;
  if (deps.model && candidates.length > 0) {
    const prompt = buildModelPrompt(brief, candidates);
    const raw = await deps.model.answer(prompt.system, prompt.user).catch(() => null);
    const answer = raw ? parseModelAnswer(raw, candidates) : null;
    if (answer) result = mergeModelAnswer(brief, candidates, answer);
  }
  const final = result ?? suggestByKeywords(brief, shops);
  // Keyword picks are cheap: only a model's answer is worth keeping.
  if (deps.cache && final.source === "ai") await deps.cache.put(key, final).catch(() => undefined);
  return final;
}

async function cacheKey(brief: OrderBrief, candidates: Shop[]): Promise<string> {
  const text = [
    brief.orderId,
    brief.requestText,
    brief.purchasePlaceText ?? "",
    brief.purchasePoint ? `${brief.purchasePoint.lat},${brief.purchasePoint.lng}` : "",
    brief.customerPoint ? `${brief.customerPoint.lat},${brief.customerPoint.lng}` : "",
    candidates.map((s) => `${s.id}:${s.purchases}:${s.confirmed ? 1 : 0}:${s.alsoSells.join("+")}`).join(","),
  ].join("|");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The courier says where they bought. What was bought is read from the request, so a shop learns the kinds it sells;
 * a new shop takes that kind unless the courier chose one.
 */
export async function recordPurchaseShopUseCase(
  actor: PlacesActor,
  orderId: string,
  input: { shopId: string | null; name: string | null; category: ShopCategory | null; lat: number | null; lng: number | null },
  deps: PlacesDeps,
): Promise<RecordedShop> {
  const brief = await deps.repo.orderBrief(actor.accessToken, orderId);
  const kind = keywordNeeds(`${brief.purchasePlaceText ?? ""} ${brief.requestText}`)[0] ?? null;
  return deps.repo.recordPurchaseShop(actor.accessToken, orderId, {
    ...input,
    category: input.shopId ? null : (input.category ?? kind ?? "other"),
    kind,
  });
}

export async function listShopsUseCase(actor: PlacesActor, deps: PlacesDeps): Promise<{ shops: Shop[] }> {
  return { shops: await deps.repo.shops(actor.accessToken) };
}

export async function addShopUseCase(actor: PlacesActor, input: NewShop, deps: PlacesDeps) {
  if (!isShopCategory(input.category)) throw new Error("invalid_category");
  return deps.repo.addShop(actor.accessToken, input);
}

const AVATAR_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/webp": "webp" };
export const AVATAR_MAX_BYTES = 1_048_576;

export class InvalidAvatarError extends Error {}

/** A place to put the new photo: avatars/<user>/<random>.<ext>. The profile points at it only after confirm. */
export async function createAvatarUploadUseCase(
  actor: PlacesActor,
  contentType: string,
  sizeBytes: number,
  deps: PlacesDeps,
): Promise<{ path: string; upload_url: string; expires_at: string }> {
  const ext = AVATAR_TYPES[contentType];
  if (!ext || !Number.isInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > AVATAR_MAX_BYTES) {
    throw new InvalidAvatarError();
  }
  const path = `avatars/${actor.userId}/${crypto.randomUUID()}.${ext}`;
  const signed = await deps.avatars.createSignedUploadUrl(path);
  return { path, upload_url: signed.uploadUrl, expires_at: signed.expiresAt };
}

/** Points the profile at the uploaded photo (or at none) and removes the photo it replaces. */
export async function setAvatarUseCase(
  actor: PlacesActor,
  path: string | null,
  deps: PlacesDeps,
): Promise<{ avatar_path: string | null; avatar_url: string | null }> {
  const result = await deps.repo.setMyAvatar(actor.accessToken, path);
  if (result.old_path) await deps.avatars.remove(result.old_path).catch(() => undefined);
  const url = result.avatar_path
    ? ((await deps.avatars.createSignedDownloadUrls([result.avatar_path])).get(result.avatar_path) ?? null)
    : null;
  return { avatar_path: result.avatar_path, avatar_url: url };
}

/**
 * The caller's own photo, exactly what a courier sees: `source` says whether it is one they uploaded, their Google
 * picture, or none (also after they removed it).
 */
export async function getMyAvatarUseCase(
  actor: PlacesActor,
  deps: PlacesDeps,
): Promise<{ avatar_url: string | null; source: "uploaded" | "google" | "none" }> {
  const face = await deps.repo.myFace(actor.accessToken);
  if (face.avatar_path) {
    const urls = await deps.avatars.createSignedDownloadUrls([face.avatar_path]);
    const url = urls.get(face.avatar_path) ?? null;
    if (url) return { avatar_url: url, source: "uploaded" };
  }
  if (face.picture_url) return { avatar_url: face.picture_url, source: "google" };
  return { avatar_url: null, source: "none" };
}

interface FaceJson {
  avatar_path?: unknown;
  picture_url?: unknown;
  first_name?: unknown;
}

/**
 * Turns each row's `customer_face` (a storage path or a Google picture) into `customer_photo_url` and
 * `customer_first_name`, signing all uploaded photos in one call. The raw face never leaves the edge.
 */
export async function withCustomerPhotos<T extends Record<string, unknown>>(
  rows: (T | null)[],
  avatars: AvatarStorage,
): Promise<(Record<string, unknown> | null)[]> {
  const paths = rows
    .map((row) => (row?.customer_face as FaceJson | null | undefined)?.avatar_path)
    .filter((p): p is string => typeof p === "string" && p.length > 0);
  const signed = paths.length > 0 ? await avatars.createSignedDownloadUrls(paths).catch(() => new Map<string, string>()) : new Map<string, string>();
  return rows.map((row) => {
    if (!row) return null;
    const { customer_face: rawFace, ...rest } = row;
    const face = (rawFace ?? {}) as FaceJson;
    const uploaded = typeof face.avatar_path === "string" ? signed.get(face.avatar_path) : undefined;
    const google = typeof face.picture_url === "string" ? face.picture_url : undefined;
    return {
      ...rest,
      customer_photo_url: uploaded ?? google ?? null,
      customer_first_name: typeof face.first_name === "string" ? face.first_name : null,
    };
  });
}
