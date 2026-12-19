import { z } from "zod";

export const uuidSchema = z.string().uuid();

export const createOrderBodySchema = z
  .object({
    city_id: uuidSchema,
    address_id: uuidSchema,
    request_text: z.string().min(1).max(1000),
    budget_piastres: z.number().int().positive(),
    payment_method: z.enum(["cash", "vodafone_cash", "instapay"]),
    purchase_place_text: z.string().max(300).optional(),
    purchase_lng: z.number().min(-180).max(180).optional(),
    purchase_lat: z.number().min(-90).max(90).optional(),
    request_attachment_paths: z.array(z.string().min(1).max(300)).max(10).optional(),
    customer_id: uuidSchema.optional(),
  })
  .strict();

export type CreateOrderInput = z.infer<typeof createOrderBodySchema>;

export const orderCommandBodySchema = z
  .object({
    action: z.string().min(1).max(64),
    expected_version: z.number().int().positive(),
    payload: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export type OrderCommandInput = z.infer<typeof orderCommandBodySchema>;

export const createAddressBodySchema = z
  .object({
    city_id: uuidSchema,
    lng: z.number().min(-180).max(180),
    lat: z.number().min(-90).max(90),
    street: z.string().min(1).max(300),
    landmark: z.string().max(300).optional(),
    customer_id: uuidSchema.optional(),
  })
  .strict();

export type CreateAddressInput = z.infer<typeof createAddressBodySchema>;

export const emptyBodySchema = z.object({}).strict();

export const serviceCheckBodySchema = z
  .object({
    city_id: uuidSchema,
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  })
  .strict();

export type ServiceCheckInput = z.infer<typeof serviceCheckBodySchema>;

export const MAX_ORDER_PHOTO_BYTES = 2 * 1024 * 1024;

export const ORDER_PHOTO_MIME_TO_EXT = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

export type OrderPhotoContentType = keyof typeof ORDER_PHOTO_MIME_TO_EXT;

export const createUploadBodySchema = z
  .object({
    idempotency_key: uuidSchema,
    content_type: z.enum(["image/jpeg", "image/png", "image/webp"]),
    size_bytes: z.number().int().min(1).max(MAX_ORDER_PHOTO_BYTES),
  })
  .strict();

export type CreateUploadInput = z.infer<typeof createUploadBodySchema>;

/** A courier's price or receipt photo for the order they carry; the order comes from the path. */
export const createCourierUploadBodySchema = z
  .object({
    content_type: z.enum(["image/jpeg", "image/png", "image/webp"]),
    size_bytes: z.number().int().min(1).max(MAX_ORDER_PHOTO_BYTES),
  })
  .strict();

export type CreateCourierUploadInput = z.infer<typeof createCourierUploadBodySchema>;

export const registerDeviceBodySchema = z
  .object({
    platform: z.enum(["android", "web"]),
    token: z.string().trim().min(1).max(512),
  })
  .strict();

export type RegisterDeviceInput = z.infer<typeof registerDeviceBodySchema>;

export const unregisterDeviceBodySchema = z.object({ token: z.string().trim().min(1).max(512) }).strict();

export const RATING_TAGS = ["fast", "polite", "fair_price", "problem"] as const;

export const rateOrderBodySchema = z
  .object({
    stars: z.number().int().min(1).max(5),
    tags: z.array(z.enum(RATING_TAGS)).max(RATING_TAGS.length).default([]),
  })
  .strict();

export type RateOrderInput = z.infer<typeof rateOrderBodySchema>;

/** The customer says a delivered order never reached them. */
export const notReceivedBodySchema = z.object({ note: z.string().trim().max(500).optional() }).strict();

export type NotReceivedInput = z.infer<typeof notReceivedBodySchema>;

const SAFE_ATTACHMENT_PATH_RE =
  /^orders\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[^/?#\\]+$/i;

export function isSafeAttachmentPath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 300 &&
    path === path.trim() &&
    !path.includes("..") &&
    SAFE_ATTACHMENT_PATH_RE.test(path)
  );
}

export function normalizeOrderPoint(
  value: unknown,
): { lat: number; lng: number } | null {
  if (value === null || value === undefined || typeof value !== "object") {
    return null;
  }
  const obj = value as Record<string, unknown>;
  if (
    obj.type === "Point" &&
    Array.isArray(obj.coordinates) &&
    obj.coordinates.length >= 2 &&
    typeof obj.coordinates[0] === "number" &&
    typeof obj.coordinates[1] === "number"
  ) {
    return { lat: obj.coordinates[1], lng: obj.coordinates[0] };
  }
  if (typeof obj.lat === "number" && typeof obj.lng === "number") {
    return { lat: obj.lat, lng: obj.lng };
  }
  return null;
}
