import { z } from "zod";
import { jsonError, jsonOk, logServerError, readBoundedBody, unexpectedError } from "../../../shared/http.js";
import { DatabaseRpcError, mapPgError } from "../../orders/index.js";
import {
  InvalidAvatarError,
  addShopUseCase,
  createAvatarUploadUseCase,
  getMyAvatarUseCase,
  listShopsUseCase,
  recordPurchaseShopUseCase,
  setAvatarUseCase,
  suggestShopsUseCase,
  withCustomerPhotos,
  type PlacesActor,
  type PlacesDeps,
} from "../application/places.js";
import { SHOP_CATEGORIES } from "../domain/categories.js";

const uuid = z.string().uuid();

const addShopSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    category: z.enum(SHOP_CATEGORIES),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    note: z.string().trim().max(200).nullish(),
  })
  .strict();

const purchaseShopSchema = z.union([
  z.object({ shop_id: uuid, lat: z.number().min(-90).max(90).nullish(), lng: z.number().min(-180).max(180).nullish() }).strict(),
  z
    .object({
      name: z.string().trim().min(2).max(80),
      category: z.enum(SHOP_CATEGORIES).nullish(),
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
    })
    .strict(),
]);

const avatarUploadSchema = z
  .object({ content_type: z.string(), size_bytes: z.number().int().positive() })
  .strict();

const avatarSetSchema = z.object({ path: z.string().max(200).nullable() }).strict();

function handleError(err: unknown, correlationId: string): Response {
  if (err instanceof InvalidAvatarError) return jsonError(400, "invalid_payload:body");
  if (err instanceof DatabaseRpcError) {
    const mapped = mapPgError(err.pgError, correlationId);
    if (mapped.status >= 500) logServerError(correlationId, err.pgError.code ?? null, err.httpStatus);
    return jsonError(mapped.status, mapped.code, mapped.detail);
  }
  return unexpectedError(err, correlationId);
}

async function readBody(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const body = await readBoundedBody(request);
  if (!body.ok) return { ok: false, response: jsonError(413, "payload_too_large") };
  try {
    return { ok: true, value: JSON.parse(body.text.trim() || "null") };
  } catch {
    return { ok: false, response: jsonError(400, "invalid_payload:json") };
  }
}

/** GET /v1/courier/orders/:id/shops */
export async function handleSuggestShops(
  orderId: string,
  actor: PlacesActor,
  deps: PlacesDeps,
  correlationId: string,
): Promise<Response> {
  if (!uuid.safeParse(orderId).success) return jsonError(404, "not_found");
  try {
    return jsonOk(await suggestShopsUseCase(actor, orderId, deps));
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** POST /v1/courier/orders/:id/shop {shop_id} | {name, category?, lat, lng}: where the courier bought. */
export async function handlePurchaseShop(
  request: Request,
  orderId: string,
  actor: PlacesActor,
  deps: PlacesDeps,
  correlationId: string,
): Promise<Response> {
  if (!uuid.safeParse(orderId).success) return jsonError(404, "not_found");
  const body = await readBody(request);
  if (!body.ok) return body.response;
  const parsed = purchaseShopSchema.safeParse(body.value);
  if (!parsed.success) return jsonError(400, "invalid_payload:body");
  const value = parsed.data;
  try {
    const input =
      "shop_id" in value
        ? { shopId: value.shop_id, name: null, category: null, lat: value.lat ?? null, lng: value.lng ?? null }
        : { shopId: null, name: value.name, category: value.category ?? null, lat: value.lat, lng: value.lng };
    const result = await recordPurchaseShopUseCase(actor, orderId, input, deps);
    return jsonOk(result, result.created ? 201 : 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** GET /v1/courier/shops, POST /v1/courier/shops */
export async function handleShops(
  request: Request,
  actor: PlacesActor,
  deps: PlacesDeps,
  correlationId: string,
): Promise<Response> {
  try {
    if (request.method === "GET") return jsonOk(await listShopsUseCase(actor, deps));
    const body = await readBody(request);
    if (!body.ok) return body.response;
    const parsed = addShopSchema.safeParse(body.value);
    if (!parsed.success) return jsonError(400, "invalid_payload:body");
    const { note, ...rest } = parsed.data;
    const result = await addShopUseCase(actor, { ...rest, note: note ?? null }, deps);
    return jsonOk(result, result.created ? 201 : 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** GET /v1/me/avatar, PUT /v1/me/avatar {path|null} */
export async function handleMyAvatar(
  request: Request,
  actor: PlacesActor,
  deps: PlacesDeps,
  correlationId: string,
): Promise<Response> {
  try {
    if (request.method === "GET") return jsonOk(await getMyAvatarUseCase(actor, deps));
    const body = await readBody(request);
    if (!body.ok) return body.response;
    const parsed = avatarSetSchema.safeParse(body.value);
    if (!parsed.success) return jsonError(400, "invalid_payload:body");
    return jsonOk(await setAvatarUseCase(actor, parsed.data.path, deps));
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** POST /v1/me/avatar/upload {content_type, size_bytes} */
export async function handleAvatarUpload(
  request: Request,
  actor: PlacesActor,
  deps: PlacesDeps,
  correlationId: string,
): Promise<Response> {
  const body = await readBody(request);
  if (!body.ok) return body.response;
  const parsed = avatarUploadSchema.safeParse(body.value);
  if (!parsed.success) return jsonError(400, "invalid_payload:body");
  try {
    return jsonOk(await createAvatarUploadUseCase(actor, parsed.data.content_type, parsed.data.size_bytes, deps));
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** Wraps GET /v1/courier/current: the customer's photo link and first name instead of the raw face. */
export async function handleCourierCurrentWithPhotos(
  load: () => Promise<Response>,
  deps: PlacesDeps,
): Promise<Response> {
  const response = await load();
  if (!response.ok) return response;
  try {
    const data = (await response.clone().json()) as { offer?: Record<string, unknown> | null; order?: Record<string, unknown> | null };
    const [offer, order] = await withCustomerPhotos([data.offer ?? null, data.order ?? null], deps.avatars);
    return jsonOk({ ...data, offer, order }, response.status);
  } catch {
    return response;
  }
}
