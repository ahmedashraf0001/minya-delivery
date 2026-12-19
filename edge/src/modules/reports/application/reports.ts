/** Who is asking: the person's own token goes to the database, which decides if they are an admin. */
export interface ReportsActor {
  userId: string;
  accessToken: string;
}

export interface OrdersQuery {
  period: string;
  state: string;
  q: string | null;
  before: string | null;
  limit: number;
}

export interface ShopPatch {
  name: string | null;
  category: string | null;
  lat: number | null;
  lng: number | null;
  confirmed: boolean | null;
  active: boolean | null;
}

export type ShareMode = "percent" | "fixed" | "none" | "city";

/** The office's share of the delivery fee: the city default when courierId is null, else that courier's override. */
export interface ShareChange {
  mode: ShareMode;
  value: number | null;
  courierId: string | null;
}

export const REVIEW_GROUPS = [
  "price_by_phone",
  "price_refused",
  "cancelled_at_shop",
  "fine_due",
  "open",
  "no_receipt",
] as const;
export type ReviewGroup = (typeof REVIEW_GROUPS)[number];

/** Each call answers the document the database built, as parsed JSON. */
export interface ReportsRepository {
  orders(accessToken: string, query: OrdersQuery): Promise<unknown>;
  orderTimeline(accessToken: string, orderId: string): Promise<unknown>;
  courierStats(accessToken: string, period: string): Promise<unknown>;
  shops(accessToken: string, filter: string, q: string | null): Promise<unknown>;
  updateShop(accessToken: string, shopId: string, patch: ShopPatch): Promise<unknown>;
  mergeShop(accessToken: string, shopId: string, into: string): Promise<unknown>;
  numbers(accessToken: string, period: string): Promise<unknown>;
  fines(accessToken: string, status: string): Promise<unknown>;
  settleFine(accessToken: string, fineId: string, status: string): Promise<unknown>;
  blockCustomer(accessToken: string, customerId: string, blocked: boolean): Promise<unknown>;
  resolveFlag(accessToken: string, flagId: string): Promise<unknown>;
  /** day is YYYY-MM-DD in Cairo; null means today. */
  dayCount(accessToken: string, day: string | null): Promise<unknown>;
  closeDay(accessToken: string, day: string): Promise<unknown>;
  /** The saved report, or null when the day was never closed. */
  dayReport(accessToken: string, day: string): Promise<unknown>;
  setShare(accessToken: string, change: ShareChange): Promise<unknown>;
  reviewTick(accessToken: string, orderId: string, group: ReviewGroup, done: boolean): Promise<unknown>;
}

export interface OrderPhotoSigner {
  /** Signed links for the paths that exist, keyed by path. */
  signedUrls(paths: string[]): Promise<Map<string, string>>;
}

export interface ReportsDeps {
  repo: ReportsRepository;
  photos: OrderPhotoSigner;
}

interface TimelineDocument {
  photos?: { kind?: unknown; path?: unknown }[] | null;
  flags?: { photo_path?: unknown; [key: string]: unknown }[] | null;
  [key: string]: unknown;
}

/**
 * The timeline as the database gives it has storage paths for photos. Paths never leave the Worker: each becomes a
 * signed link, and a photo whose file is gone is left out.
 */
export async function orderTimelineUseCase(
  actor: ReportsActor,
  orderId: string,
  deps: ReportsDeps,
): Promise<Record<string, unknown>> {
  const doc = (await deps.repo.orderTimeline(actor.accessToken, orderId)) as TimelineDocument;
  const raw = Array.isArray(doc.photos) ? doc.photos : [];
  const rawFlags = Array.isArray(doc.flags) ? doc.flags : [];
  const paths = [...raw.map((p) => p.path), ...rawFlags.map((f) => f.photo_path)].filter(
    (p): p is string => typeof p === "string" && p.length > 0,
  );
  const signed = paths.length > 0 ? await deps.photos.signedUrls(paths) : new Map<string, string>();
  const photos: { kind: unknown; url: string }[] = [];
  for (const photo of raw) {
    const url = typeof photo.path === "string" ? signed.get(photo.path) : undefined;
    if (url) photos.push({ kind: photo.kind, url });
  }
  // A flag's photo path becomes a signed link too; a photo whose file is gone is left out.
  const flags = rawFlags.map(({ photo_path: path, ...flag }) => {
    const url = typeof path === "string" ? signed.get(path) : undefined;
    return url ? { ...flag, photo_url: url } : flag;
  });
  return { ...doc, photos, flags };
}
