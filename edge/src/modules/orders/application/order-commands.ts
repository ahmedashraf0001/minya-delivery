import {
  ORDER_PHOTO_MIME_TO_EXT,
  isSafeAttachmentPath,
  normalizeOrderPoint,
  type CreateAddressInput,
  type CreateOrderInput,
  type CreateCourierUploadInput,
  type CreateUploadInput,
  type OrderCommandInput,
  type RateOrderInput,
  type ServiceCheckInput,
} from "../domain/commands.js";
import type {
  CommandRateLimiter,
  DispatchTrigger,
  OrderPhotoKind,
  OrderPhotoRef,
  OrderPhotoStorage,
  OrderRepository,
  OutboxTrigger,
} from "./ports.js";

const VALID_PHOTO_KINDS = new Set<OrderPhotoKind>(["request", "price", "receipt"]);
const textEncoder = new TextEncoder();

async function uuidV5(namespaceUuid: string, name: string): Promise<string> {
  const nsHex = namespaceUuid.replace(/-/g, "");
  const nsBytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    nsBytes[i] = parseInt(nsHex.slice(i * 2, i * 2 + 2), 16);
  }
  const nameBytes = textEncoder.encode(name);
  const input = new Uint8Array(16 + nameBytes.length);
  input.set(nsBytes, 0);
  input.set(nameBytes, 16);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", input));
  digest[6] = (digest[6]! & 0x0f) | 0x50;
  digest[8] = (digest[8]! & 0x3f) | 0x80;
  const hex = Array.from(digest.slice(0, 16), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function parsePhotoItems(raw: unknown): OrderPhotoRef[] {
  if (!Array.isArray(raw)) return [];
  const items: OrderPhotoRef[] = [];
  for (const entry of raw) {
    if (
      entry &&
      typeof entry === "object" &&
      typeof (entry as Record<string, unknown>).path === "string" &&
      typeof (entry as Record<string, unknown>).kind === "string" &&
      VALID_PHOTO_KINDS.has(
        (entry as Record<string, unknown>).kind as OrderPhotoKind,
      )
    ) {
      items.push({
        path: (entry as Record<string, unknown>).path as string,
        kind: (entry as Record<string, unknown>).kind as OrderPhotoKind,
      });
    }
  }
  return items;
}

export class RateLimitExceededError extends Error {
  constructor(readonly retryAfterSeconds = 60) {
    super("rate_limited");
    this.name = "RateLimitExceededError";
  }
}

export class AttachmentMissingError extends Error {
  constructor() {
    super("guard_failed:attachment_missing");
    this.name = "AttachmentMissingError";
  }
}

export class InvalidAttachmentPathError extends Error {
  constructor() {
    super("invalid_payload:request_attachment_paths");
    this.name = "InvalidAttachmentPathError";
  }
}

export interface OrderUseCaseDeps {
  repo: OrderRepository;
  rateLimiter: CommandRateLimiter;
  outboxTrigger: OutboxTrigger;
  photoStorage?: OrderPhotoStorage;
  uploadRateLimiter?: CommandRateLimiter;
  dispatchTrigger?: DispatchTrigger;
}

/** An order the system approved, or one sent back to approved, waits for a courier: its city's hub is told. */
function dispatchIfWaiting(result: unknown, fallbackCityId: string | null, trigger: DispatchTrigger | undefined): void {
  if (!trigger || !result || typeof result !== "object") return;
  const r = result as { id?: unknown; state?: unknown; city_id?: unknown };
  const cityId = typeof r.city_id === "string" ? r.city_id : fallbackCityId;
  if (r.state === "approved" && typeof r.id === "string" && cityId) {
    trigger.dispatchOrder(cityId, r.id);
  }
}

export interface AuthenticatedActor {
  userId: string;
  accessToken: string;
}

async function assertRateLimit(
  rateLimiter: CommandRateLimiter,
  userId: string,
): Promise<void> {
  const allowed = await rateLimiter.checkLimit(userId);
  if (!allowed) {
    throw new RateLimitExceededError(60);
  }
}

export async function createOrderUseCase(
  actor: AuthenticatedActor,
  idempotencyKey: string,
  input: CreateOrderInput,
  deps: OrderUseCaseDeps,
): Promise<unknown> {
  await assertRateLimit(deps.rateLimiter, actor.userId);
  if (
    input.request_attachment_paths &&
    input.request_attachment_paths.length > 0
  ) {
    for (const p of input.request_attachment_paths) {
      if (!isSafeAttachmentPath(p)) {
        throw new InvalidAttachmentPathError();
      }
    }
    const expectedOrderId = await uuidV5(
      actor.userId,
      idempotencyKey.toLowerCase(),
    );
    const expectedPrefix = `orders/${expectedOrderId}/`;
    const allBelongToOrder = input.request_attachment_paths.every((p) =>
      p.toLowerCase().startsWith(expectedPrefix),
    );
    if (allBelongToOrder) {
      if (!deps.photoStorage) {
        throw new Error("photo_storage_not_configured");
      }
      const existence = await Promise.all(
        input.request_attachment_paths.map((p) =>
          deps.photoStorage!.objectExists(p),
        ),
      );
      if (existence.some((exists) => !exists)) {
        throw new AttachmentMissingError();
      }
    }
  }
  const result = await deps.repo.createOrder(
    actor.accessToken,
    idempotencyKey,
    input,
  );
  deps.outboxTrigger.triggerAfterCommand();
  dispatchIfWaiting(result, input.city_id, deps.dispatchTrigger);
  return result;
}

export async function executeOrderCommandUseCase(
  actor: AuthenticatedActor,
  orderId: string,
  idempotencyKey: string,
  input: OrderCommandInput,
  deps: OrderUseCaseDeps,
): Promise<unknown> {
  await assertRateLimit(deps.rateLimiter, actor.userId);
  const result = await deps.repo.executeOrderCommand(
    actor.accessToken,
    orderId,
    idempotencyKey,
    input,
  );
  deps.outboxTrigger.triggerAfterCommand();
  dispatchIfWaiting(result, null, deps.dispatchTrigger);
  return result;
}

export async function startShiftUseCase(
  actor: AuthenticatedActor,
  deps: Pick<OrderUseCaseDeps, "repo" | "rateLimiter">,
): Promise<unknown> {
  await assertRateLimit(deps.rateLimiter, actor.userId);
  return deps.repo.startShift(actor.accessToken);
}

export async function endShiftUseCase(
  actor: AuthenticatedActor,
  deps: Pick<OrderUseCaseDeps, "repo" | "rateLimiter">,
): Promise<unknown> {
  await assertRateLimit(deps.rateLimiter, actor.userId);
  return deps.repo.endShift(actor.accessToken);
}

export async function createAddressUseCase(
  actor: AuthenticatedActor,
  input: CreateAddressInput,
  deps: Pick<OrderUseCaseDeps, "repo" | "rateLimiter">,
): Promise<unknown> {
  await assertRateLimit(deps.rateLimiter, actor.userId);
  return deps.repo.createAddress(actor.accessToken, input);
}

export async function listOrdersUseCase(
  actor: AuthenticatedActor,
  repo: OrderRepository,
): Promise<unknown[]> {
  return repo.listMyOrders(actor.accessToken);
}

export async function getOrderUseCase(
  actor: AuthenticatedActor,
  orderId: string,
  repo: OrderRepository,
  photoStorage?: OrderPhotoStorage,
  correlationId?: string,
): Promise<unknown | null> {
  const raw = await repo.getOrderById(actor.accessToken, orderId);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return raw;
  }
  const row = { ...(raw as Record<string, unknown>) };
  if ("address_point" in row) {
    row.address_point = normalizeOrderPoint(row.address_point);
  }
  if ("purchase_point" in row) {
    row.purchase_point = normalizeOrderPoint(row.purchase_point);
  }
  if ("photo_items" in row) {
    const rawItems = parsePhotoItems(row.photo_items);
    delete row.photo_items;
    if (rawItems.length === 0) {
      row.photos = [];
    } else if (!photoStorage) {
      console.error(
        JSON.stringify({
          level: "error",
          event: "order_photos_sign_failed",
          correlation_id: correlationId ?? null,
        }),
      );
      row.photos = [];
      row.photos_unavailable = true;
    } else {
      try {
        row.photos = await photoStorage.createSignedDownloadUrls(rawItems);
      } catch {
        console.error(
          JSON.stringify({
            level: "error",
            event: "order_photos_sign_failed",
            correlation_id: correlationId ?? null,
          }),
        );
        row.photos = [];
        row.photos_unavailable = true;
      }
    }
  }
  return row;
}

export async function getCourierCurrentUseCase(
  actor: AuthenticatedActor,
  repo: OrderRepository,
): Promise<{ offer: unknown | null; order: unknown | null }> {
  return repo.getCourierCurrent(actor.accessToken);
}

export async function getAdminQueueUseCase(
  actor: AuthenticatedActor,
  repo: OrderRepository,
): Promise<unknown[]> {
  return repo.getAdminQueue(actor.accessToken);
}

export async function getAdminCouriersUseCase(
  actor: AuthenticatedActor,
  repo: OrderRepository,
): Promise<unknown[]> {
  return repo.getAdminCouriers(actor.accessToken);
}

export async function rateOrderUseCase(
  actor: AuthenticatedActor,
  orderId: string,
  input: RateOrderInput,
  repo: OrderRepository,
): Promise<unknown> {
  return repo.rateOrder(actor.accessToken, orderId, input);
}

export async function getOrderRatingUseCase(
  actor: AuthenticatedActor,
  orderId: string,
  repo: OrderRepository,
): Promise<unknown> {
  return repo.getOrderRating(actor.accessToken, orderId);
}

export async function deleteMyAccountUseCase(actor: AuthenticatedActor, repo: OrderRepository): Promise<unknown> {
  return repo.deleteMyAccount(actor.accessToken);
}

export async function myFinesUseCase(actor: AuthenticatedActor, repo: OrderRepository): Promise<unknown> {
  return repo.myFines(actor.accessToken);
}

export async function courierFinesUseCase(actor: AuthenticatedActor, repo: OrderRepository): Promise<unknown> {
  return repo.courierFines(actor.accessToken);
}

export async function collectFineUseCase(
  actor: AuthenticatedActor,
  orderId: string,
  deps: Pick<OrderUseCaseDeps, "repo" | "rateLimiter">,
): Promise<unknown> {
  await assertRateLimit(deps.rateLimiter, actor.userId);
  return deps.repo.collectFine(actor.accessToken, orderId);
}

export async function reportNotReceivedUseCase(
  actor: AuthenticatedActor,
  orderId: string,
  note: string | null,
  deps: Pick<OrderUseCaseDeps, "repo" | "rateLimiter">,
): Promise<unknown> {
  await assertRateLimit(deps.rateLimiter, actor.userId);
  return deps.repo.reportNotReceived(actor.accessToken, orderId, note);
}

export async function getAppConfigUseCase(serviceKey: string, repo: OrderRepository): Promise<unknown> {
  return repo.getAppConfig(serviceKey);
}

export async function getCustomerServiceUseCase(
  actor: AuthenticatedActor,
  repo: OrderRepository,
): Promise<unknown> {
  return repo.getCustomerService(actor.accessToken);
}

export async function checkServiceZoneUseCase(
  actor: AuthenticatedActor,
  input: ServiceCheckInput,
  repo: OrderRepository,
): Promise<unknown> {
  return repo.checkServiceZone(actor.accessToken, input);
}

export async function listCustomerAddressesUseCase(
  actor: AuthenticatedActor,
  repo: OrderRepository,
): Promise<unknown> {
  return repo.listCustomerAddresses(actor.accessToken);
}

export async function createUploadUseCase(
  actor: AuthenticatedActor,
  input: CreateUploadInput,
  deps: Pick<OrderUseCaseDeps, "repo" | "photoStorage" | "uploadRateLimiter">,
): Promise<{
  order_id: string;
  path: string;
  upload_url: string;
  expires_at: string;
}> {
  if (deps.uploadRateLimiter) {
    await assertRateLimit(deps.uploadRateLimiter, actor.userId);
  }
  if (!deps.photoStorage) {
    throw new Error("photo_storage_not_configured");
  }
  const { order_id } = await deps.repo.prepareOrderUpload(
    actor.accessToken,
    input.idempotency_key,
  );
  const ext = ORDER_PHOTO_MIME_TO_EXT[input.content_type];
  const path = `orders/${order_id}/${crypto.randomUUID()}.${ext}`;
  const signed = await deps.photoStorage.createSignedUploadUrl(path);
  return {
    order_id,
    path,
    upload_url: signed.uploadUrl,
    expires_at: signed.expiresAt,
  };
}

/** A signed slot for the assigned courier's price or receipt photo, under this order's folder. */
export async function createCourierUploadUseCase(
  actor: AuthenticatedActor,
  orderId: string,
  input: CreateCourierUploadInput,
  deps: Pick<OrderUseCaseDeps, "repo" | "photoStorage" | "uploadRateLimiter">,
): Promise<{
  order_id: string;
  path: string;
  upload_url: string;
  expires_at: string;
}> {
  if (deps.uploadRateLimiter) {
    await assertRateLimit(deps.uploadRateLimiter, actor.userId);
  }
  if (!deps.photoStorage) {
    throw new Error("photo_storage_not_configured");
  }
  const { order_id } = await deps.repo.prepareCourierUpload(actor.accessToken, orderId);
  const ext = ORDER_PHOTO_MIME_TO_EXT[input.content_type];
  const path = `orders/${order_id}/${crypto.randomUUID()}.${ext}`;
  const signed = await deps.photoStorage.createSignedUploadUrl(path);
  return {
    order_id,
    path,
    upload_url: signed.uploadUrl,
    expires_at: signed.expiresAt,
  };
}
