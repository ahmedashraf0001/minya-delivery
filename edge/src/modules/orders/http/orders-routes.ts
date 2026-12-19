import { jsonError, jsonOk, logServerError, readBoundedBody, unexpectedError } from "../../../shared/http.js";
import {
  AttachmentMissingError,
  InvalidAttachmentPathError,
  RateLimitExceededError,
  checkServiceZoneUseCase,
  collectFineUseCase,
  courierFinesUseCase,
  createAddressUseCase,
  createOrderUseCase,
  createUploadUseCase,
  endShiftUseCase,
  executeOrderCommandUseCase,
  getAdminCouriersUseCase,
  getAdminQueueUseCase,
  getCourierCurrentUseCase,
  createCourierUploadUseCase,
  getCustomerServiceUseCase,
  rateOrderUseCase,
  getOrderRatingUseCase,
  deleteMyAccountUseCase,
  getAppConfigUseCase,
  getOrderUseCase,
  listCustomerAddressesUseCase,
  listOrdersUseCase,
  myFinesUseCase,
  reportNotReceivedUseCase,
  startShiftUseCase,
  type AuthenticatedActor,
  type OrderUseCaseDeps,
} from "../application/order-commands.js";
import {
  createAddressBodySchema,
  createOrderBodySchema,
  createCourierUploadBodySchema,
  createUploadBodySchema,
  emptyBodySchema,
  notReceivedBodySchema,
  orderCommandBodySchema,
  rateOrderBodySchema,
  registerDeviceBodySchema,
  unregisterDeviceBodySchema,
  serviceCheckBodySchema,
  uuidSchema,
} from "../domain/commands.js";
import { DatabaseRpcError, mapPgError } from "../domain/pg-error.js";

function handleError(err: unknown, correlationId: string): Response {
  if (err instanceof RateLimitExceededError) {
    return jsonError(
      429,
      "rate_limited",
      { retry_after_seconds: err.retryAfterSeconds },
      { "Retry-After": String(err.retryAfterSeconds) },
    );
  }
  if (err instanceof AttachmentMissingError) {
    return jsonError(422, "guard_failed:attachment_missing");
  }
  if (err instanceof InvalidAttachmentPathError) {
    return jsonError(400, "invalid_payload:request_attachment_paths");
  }
  if (err instanceof DatabaseRpcError) {
    const mapped = mapPgError(err.pgError, correlationId);
    if (mapped.status >= 500) {
      logServerError(correlationId, err.pgError.code ?? null, err.httpStatus);
    }
    return jsonError(mapped.status, mapped.code, mapped.detail);
  }
  return unexpectedError(err, correlationId);
}

function readIdempotencyKey(headers: Headers): string | null {
  const raw = headers.get("Idempotency-Key")?.trim();
  if (!raw) return null;
  const parsed = uuidSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

async function readJsonPayload(
  request: Request,
  allowEmpty = false,
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const bodyRes = await readBoundedBody(request);
  if (!bodyRes.ok) {
    return { ok: false, response: jsonError(413, "payload_too_large") };
  }
  const trimmed = bodyRes.text.trim();
  if (trimmed.length === 0) {
    if (allowEmpty) {
      return { ok: true, value: {} };
    }
    return { ok: false, response: jsonError(400, "invalid_payload:body") };
  }
  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch {
    return { ok: false, response: jsonError(400, "invalid_payload:json") };
  }
}

export async function handleCreateOrder(
  request: Request,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  const idempotencyKey = readIdempotencyKey(request.headers);
  if (!idempotencyKey) {
    return jsonError(400, "invalid_payload:idempotency_key");
  }
  const body = await readJsonPayload(request, false);
  if (!body.ok) return body.response;

  const parsed = createOrderBodySchema.safeParse(body.value);
  if (!parsed.success) {
    return jsonError(400, "invalid_payload:body");
  }

  try {
    const data = await createOrderUseCase(actor, idempotencyKey, parsed.data, deps);
    return jsonOk(data, 201);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleOrderCommand(
  request: Request,
  orderId: string,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  const idParsed = uuidSchema.safeParse(orderId);
  if (!idParsed.success) {
    return jsonError(400, "invalid_payload:order_id");
  }
  const idempotencyKey = readIdempotencyKey(request.headers);
  if (!idempotencyKey) {
    return jsonError(400, "invalid_payload:idempotency_key");
  }
  const body = await readJsonPayload(request, false);
  if (!body.ok) return body.response;

  const parsed = orderCommandBodySchema.safeParse(body.value);
  if (!parsed.success) {
    return jsonError(400, "invalid_payload:body");
  }

  try {
    const data = await executeOrderCommandUseCase(
      actor,
      idParsed.data,
      idempotencyKey,
      parsed.data,
      deps,
    );
    return jsonOk(data, 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleStartShift(
  request: Request,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  const body = await readJsonPayload(request, true);
  if (!body.ok) return body.response;
  if (!emptyBodySchema.safeParse(body.value).success) {
    return jsonError(400, "invalid_payload:body");
  }

  try {
    const data = await startShiftUseCase(actor, deps);
    return jsonOk(data, 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleEndShift(
  request: Request,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  const body = await readJsonPayload(request, true);
  if (!body.ok) return body.response;
  if (!emptyBodySchema.safeParse(body.value).success) {
    return jsonError(400, "invalid_payload:body");
  }

  try {
    const data = await endShiftUseCase(actor, deps);
    return jsonOk(data, 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleCreateAddress(
  request: Request,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  const body = await readJsonPayload(request, false);
  if (!body.ok) return body.response;

  const parsed = createAddressBodySchema.safeParse(body.value);
  if (!parsed.success) {
    return jsonError(400, "invalid_payload:body");
  }

  try {
    const data = await createAddressUseCase(actor, parsed.data, deps);
    return jsonOk(data, 201);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleListOrders(
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  try {
    const data = await listOrdersUseCase(actor, deps.repo);
    return jsonOk(data, 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleGetOrder(
  orderId: string,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  const idParsed = uuidSchema.safeParse(orderId);
  if (!idParsed.success) {
    return jsonError(400, "invalid_payload:order_id");
  }

  try {
    const data = await getOrderUseCase(
      actor,
      idParsed.data,
      deps.repo,
      deps.photoStorage,
      correlationId,
    );
    if (!data) {
      return jsonError(404, "not_found");
    }
    return jsonOk(data, 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleGetCourierCurrent(
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  try {
    const data = await getCourierCurrentUseCase(actor, deps.repo);
    return jsonOk(data, 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleGetAdminQueue(
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  try {
    const data = await getAdminQueueUseCase(actor, deps.repo);
    return jsonOk(data, 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleGetAdminCouriers(
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  try {
    const data = await getAdminCouriersUseCase(actor, deps.repo);
    return jsonOk(data, 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleRateOrder(
  request: Request,
  orderId: string,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  const body = await readJsonPayload(request, false);
  if (!body.ok) return body.response;
  const parsed = rateOrderBodySchema.safeParse(body.value);
  if (!parsed.success) return jsonError(400, "invalid_payload:body");
  try {
    return jsonOk(await rateOrderUseCase(actor, orderId, parsed.data, deps.repo), 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleGetOrderRating(
  orderId: string,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  try {
    return jsonOk(await getOrderRatingUseCase(actor, orderId, deps.repo), 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleDeleteMyAccount(
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  try {
    return jsonOk(await deleteMyAccountUseCase(actor, deps.repo), 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** POST /v1/devices registers this phone for pushes; DELETE removes it (sign-out). */
export async function handleDevice(
  request: Request,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  const body = await readJsonPayload(request, false);
  if (!body.ok) return body.response;
  try {
    if (request.method === "DELETE") {
      const parsed = unregisterDeviceBodySchema.safeParse(body.value);
      if (!parsed.success) return jsonError(400, "invalid_payload:body");
      return jsonOk(await deps.repo.unregisterDevice(actor.accessToken, parsed.data.token), 200);
    }
    const parsed = registerDeviceBodySchema.safeParse(body.value);
    if (!parsed.success) return jsonError(400, "invalid_payload:body");
    return jsonOk(await deps.repo.registerDevice(actor.accessToken, parsed.data.platform, parsed.data.token), 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** GET /v1/notifications lists the inbox; POST /v1/notifications/read marks it all read. */
export async function handleNotifications(
  read: boolean,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  const repo = deps.repo;
  if (!repo.listNotifications || !repo.readNotifications) return jsonError(501, "not_implemented");
  try {
    if (read) {
      return jsonOk({ read: await repo.readNotifications(actor.accessToken) }, 200);
    }
    return jsonOk(await repo.listNotifications(actor.accessToken), 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleGetAppConfig(
  serviceKey: string,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  try {
    return jsonOk(await getAppConfigUseCase(serviceKey, deps.repo), 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleGetCustomerService(
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  try {
    const data = await getCustomerServiceUseCase(actor, deps.repo);
    return jsonOk(data, 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleCheckServiceZone(
  request: Request,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  const body = await readJsonPayload(request, false);
  if (!body.ok) return body.response;

  const parsed = serviceCheckBodySchema.safeParse(body.value);
  if (!parsed.success) {
    return jsonError(400, "invalid_payload:body");
  }

  try {
    const data = await checkServiceZoneUseCase(actor, parsed.data, deps.repo);
    return jsonOk(data, 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleListCustomerAddresses(
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  try {
    const data = await listCustomerAddressesUseCase(actor, deps.repo);
    return jsonOk(data, 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleCreateUpload(
  request: Request,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  const body = await readJsonPayload(request, false);
  if (!body.ok) return body.response;

  const parsed = createUploadBodySchema.safeParse(body.value);
  if (!parsed.success) {
    return jsonError(400, "invalid_payload:body");
  }

  try {
    const data = await createUploadUseCase(actor, parsed.data, deps);
    return jsonOk(data, 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

export async function handleCreateCourierUpload(
  request: Request,
  orderId: string,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  const body = await readJsonPayload(request, false);
  if (!body.ok) return body.response;

  const parsed = createCourierUploadBodySchema.safeParse(body.value);
  if (!parsed.success) {
    return jsonError(400, "invalid_payload:body");
  }

  try {
    const data = await createCourierUploadUseCase(actor, orderId, parsed.data, deps);
    return jsonOk(data, 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** POST /v1/orders/:id/not-received {note?}: the order's customer says a delivered order did not arrive. */
export async function handleNotReceived(
  request: Request,
  orderId: string,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  const idParsed = uuidSchema.safeParse(orderId);
  if (!idParsed.success) {
    return jsonError(400, "invalid_payload:order_id");
  }
  const body = await readJsonPayload(request, true);
  if (!body.ok) return body.response;
  const parsed = notReceivedBodySchema.safeParse(body.value);
  if (!parsed.success) {
    return jsonError(400, "invalid_payload:body");
  }
  try {
    return jsonOk(await reportNotReceivedUseCase(actor, idParsed.data, parsed.data.note || null, deps), 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** GET /v1/me/fines: the customer's fines still due. */
export async function handleMyFines(
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  try {
    return jsonOk(await myFinesUseCase(actor, deps.repo), 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** GET /v1/courier/fines: fines still due on orders the courier carried. */
export async function handleCourierFines(
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  try {
    return jsonOk(await courierFinesUseCase(actor, deps.repo), 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}

/** POST /v1/courier/orders/:id/fine {}: the order's courier collected its fine. */
export async function handleCollectFine(
  request: Request,
  orderId: string,
  actor: AuthenticatedActor,
  deps: OrderUseCaseDeps,
  correlationId: string,
): Promise<Response> {
  const idParsed = uuidSchema.safeParse(orderId);
  if (!idParsed.success) {
    return jsonError(400, "invalid_payload:order_id");
  }
  const body = await readJsonPayload(request, true);
  if (!body.ok) return body.response;
  if (!emptyBodySchema.safeParse(body.value).success) {
    return jsonError(400, "invalid_payload:body");
  }
  try {
    return jsonOk(await collectFineUseCase(actor, idParsed.data, deps), 200);
  } catch (err) {
    return handleError(err, correlationId);
  }
}
