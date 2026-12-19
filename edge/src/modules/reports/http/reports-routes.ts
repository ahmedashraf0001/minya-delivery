import { z } from "zod";
import { jsonError, jsonOk, logServerError, readBoundedBody, unexpectedError } from "../../../shared/http.js";
import { DatabaseRpcError, mapPgError } from "../../orders/index.js";
import { SHOP_CATEGORIES } from "../../places/index.js";
import {
  orderTimelineUseCase,
  type OrdersQuery,
  type ReportsActor,
  type ReportsDeps,
  type ShopPatch,
} from "../application/reports.js";

const uuid = z.string().uuid();

const ALL_PERIODS = ["today", "week", "month", "quarter"] as const;
const NUMBER_PERIODS = ["week", "month", "quarter"] as const;

const ordersQuerySchema = z
  .object({
    period: z.enum(ALL_PERIODS).default("today"),
    state: z.enum(["all", "delivered", "cancelled", "refused", "active"]).default("all"),
    q: z.string().trim().max(80).optional(),
    before: z.iso.datetime({ offset: true }).optional(),
    limit: z
      .string()
      .regex(/^\d{1,3}$/)
      .transform(Number)
      .pipe(z.number().int().min(1).max(100))
      .default(50),
  })
  .strict();

const periodQuerySchema = z.object({ period: z.enum(ALL_PERIODS).default("today") }).strict();
const numbersQuerySchema = z.object({ period: z.enum(NUMBER_PERIODS).default("week") }).strict();

const shopsQuerySchema = z
  .object({
    filter: z.enum(["all", "unconfirmed", "new"]).default("all"),
    q: z.string().trim().max(80).optional(),
  })
  .strict();

const shopPatchSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    category: z.enum(SHOP_CATEGORIES),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    confirmed: z.boolean(),
    active: z.boolean(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, "empty")
  .refine((v) => (v.lat === undefined) === (v.lng === undefined), "point");

const mergeSchema = z.object({ into: uuid }).strict();

const finesQuerySchema = z.object({ status: z.enum(["due", "paid", "forgiven", "all"]).default("due") }).strict();
const settleFineSchema = z.object({ status: z.enum(["paid", "forgiven"]) }).strict();
const blockSchema = z.object({ blocked: z.boolean() }).strict();

function handleError(err: unknown, correlationId: string): Response {
  if (err instanceof DatabaseRpcError) {
    const mapped = mapPgError(err.pgError, correlationId);
    if (mapped.status >= 500) logServerError(correlationId, err.pgError.code ?? null, err.httpStatus);
    return jsonError(mapped.status, mapped.code, mapped.detail);
  }
  return unexpectedError(err, correlationId);
}

/** The query string as an object; a parameter given twice is refused. */
function queryObject(request: Request): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [key, value] of new URL(request.url).searchParams) {
    if (key in out) return null;
    out[key] = value;
  }
  return out;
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

/** The name of the first query parameter that failed, so the answer says which one is wrong. */
function badQuery(error: z.ZodError | null): Response {
  const key = error?.issues[0]?.path[0];
  return jsonError(400, `invalid_payload:${typeof key === "string" && /^[a-z_]+$/.test(key) ? key : "query"}`);
}

/** GET /v1/admin/orders */
export async function handleAdminOrders(
  request: Request,
  actor: ReportsActor,
  deps: ReportsDeps,
  correlationId: string,
): Promise<Response> {
  const raw = queryObject(request);
  const parsed = raw ? ordersQuerySchema.safeParse(raw) : null;
  if (!parsed?.success) return badQuery(parsed?.error ?? null);
  const query: OrdersQuery = {
    period: parsed.data.period,
    state: parsed.data.state,
    q: parsed.data.q || null,
    before: parsed.data.before ?? null,
    limit: parsed.data.limit,
  };
  try {
    return jsonOk(await deps.repo.orders(actor.accessToken, query));
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** GET /v1/admin/orders/:id/timeline */
export async function handleAdminOrderTimeline(
  orderId: string,
  actor: ReportsActor,
  deps: ReportsDeps,
  correlationId: string,
): Promise<Response> {
  if (!uuid.safeParse(orderId).success) return jsonError(404, "not_found");
  try {
    return jsonOk(await orderTimelineUseCase(actor, orderId, deps));
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** GET /v1/admin/couriers/stats */
export async function handleAdminCourierStats(
  request: Request,
  actor: ReportsActor,
  deps: ReportsDeps,
  correlationId: string,
): Promise<Response> {
  const raw = queryObject(request);
  const parsed = raw ? periodQuerySchema.safeParse(raw) : null;
  if (!parsed?.success) return badQuery(parsed?.error ?? null);
  try {
    return jsonOk(await deps.repo.courierStats(actor.accessToken, parsed.data.period));
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** GET /v1/admin/numbers */
export async function handleAdminNumbers(
  request: Request,
  actor: ReportsActor,
  deps: ReportsDeps,
  correlationId: string,
): Promise<Response> {
  const raw = queryObject(request);
  const parsed = raw ? numbersQuerySchema.safeParse(raw) : null;
  if (!parsed?.success) return badQuery(parsed?.error ?? null);
  try {
    return jsonOk(await deps.repo.numbers(actor.accessToken, parsed.data.period));
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** GET /v1/admin/shops */
export async function handleAdminShops(
  request: Request,
  actor: ReportsActor,
  deps: ReportsDeps,
  correlationId: string,
): Promise<Response> {
  const raw = queryObject(request);
  const parsed = raw ? shopsQuerySchema.safeParse(raw) : null;
  if (!parsed?.success) return badQuery(parsed?.error ?? null);
  try {
    return jsonOk(await deps.repo.shops(actor.accessToken, parsed.data.filter, parsed.data.q || null));
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** PATCH /v1/admin/shops/:id */
export async function handleAdminUpdateShop(
  request: Request,
  shopId: string,
  actor: ReportsActor,
  deps: ReportsDeps,
  correlationId: string,
): Promise<Response> {
  if (!uuid.safeParse(shopId).success) return jsonError(404, "not_found");
  const body = await readBody(request);
  if (!body.ok) return body.response;
  const parsed = shopPatchSchema.safeParse(body.value);
  if (!parsed.success) return jsonError(400, "invalid_payload:body");
  const v = parsed.data;
  const patch: ShopPatch = {
    name: v.name ?? null,
    category: v.category ?? null,
    lat: v.lat ?? null,
    lng: v.lng ?? null,
    confirmed: v.confirmed ?? null,
    active: v.active ?? null,
  };
  try {
    return jsonOk(await deps.repo.updateShop(actor.accessToken, shopId, patch));
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** POST /v1/admin/shops/:id/merge {into} */
export async function handleAdminMergeShop(
  request: Request,
  shopId: string,
  actor: ReportsActor,
  deps: ReportsDeps,
  correlationId: string,
): Promise<Response> {
  if (!uuid.safeParse(shopId).success) return jsonError(404, "not_found");
  const body = await readBody(request);
  if (!body.ok) return body.response;
  const parsed = mergeSchema.safeParse(body.value);
  if (!parsed.success) return jsonError(400, "invalid_payload:into");
  try {
    return jsonOk(await deps.repo.mergeShop(actor.accessToken, shopId, parsed.data.into));
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** GET /v1/admin/fines?status=due|paid|forgiven|all */
export async function handleAdminFines(
  request: Request,
  actor: ReportsActor,
  deps: ReportsDeps,
  correlationId: string,
): Promise<Response> {
  const raw = queryObject(request);
  const parsed = raw ? finesQuerySchema.safeParse(raw) : null;
  if (!parsed?.success) return badQuery(parsed?.error ?? null);
  try {
    return jsonOk(await deps.repo.fines(actor.accessToken, parsed.data.status));
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** POST /v1/admin/fines/:id {status: paid|forgiven} */
export async function handleAdminSettleFine(
  request: Request,
  fineId: string,
  actor: ReportsActor,
  deps: ReportsDeps,
  correlationId: string,
): Promise<Response> {
  if (!uuid.safeParse(fineId).success) return jsonError(404, "not_found");
  const body = await readBody(request);
  if (!body.ok) return body.response;
  const parsed = settleFineSchema.safeParse(body.value);
  if (!parsed.success) return jsonError(400, "invalid_payload:status");
  try {
    return jsonOk(await deps.repo.settleFine(actor.accessToken, fineId, parsed.data.status));
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** POST /v1/admin/flags/:id/resolve {} */
export async function handleAdminResolveFlag(
  request: Request,
  flagId: string,
  actor: ReportsActor,
  deps: ReportsDeps,
  correlationId: string,
): Promise<Response> {
  if (!uuid.safeParse(flagId).success) return jsonError(404, "not_found");
  const body = await readBody(request);
  if (!body.ok) return body.response;
  if (!z.object({}).strict().safeParse(body.value ?? {}).success) return jsonError(400, "invalid_payload:body");
  try {
    return jsonOk(await deps.repo.resolveFlag(actor.accessToken, flagId));
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** POST /v1/admin/customers/:id/block {blocked} */
export async function handleAdminBlockCustomer(
  request: Request,
  customerId: string,
  actor: ReportsActor,
  deps: ReportsDeps,
  correlationId: string,
): Promise<Response> {
  if (!uuid.safeParse(customerId).success) return jsonError(404, "not_found");
  const body = await readBody(request);
  if (!body.ok) return body.response;
  const parsed = blockSchema.safeParse(body.value);
  if (!parsed.success) return jsonError(400, "invalid_payload:blocked");
  try {
    return jsonOk(await deps.repo.blockCustomer(actor.accessToken, customerId, parsed.data.blocked));
  } catch (err) {
    return handleError(err, correlationId);
  }
}
