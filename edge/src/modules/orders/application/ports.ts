import type { RateOrderInput } from "../domain/commands.js";
import type {
  CreateAddressInput,
  CreateOrderInput,
  OrderCommandInput,
  ServiceCheckInput,
} from "../domain/commands.js";

export interface SignedUploadUrl {
  uploadUrl: string;
  expiresAt: string;
}

export type OrderPhotoKind = "request" | "price" | "receipt";

export interface OrderPhotoRef {
  path: string;
  kind: OrderPhotoKind;
}

export interface SignedPhotoUrl {
  kind: OrderPhotoKind;
  url: string;
  expires_at: string;
}

export interface OrderPhotoStorage {
  createSignedUploadUrl(path: string): Promise<SignedUploadUrl>;
  createSignedDownloadUrls(photos: OrderPhotoRef[]): Promise<SignedPhotoUrl[]>;
  objectExists(path: string): Promise<boolean>;
  deleteObjects(paths: string[]): Promise<number>;
}

export interface OrderRepository {
  createOrder(
    accessToken: string,
    idempotencyKey: string,
    input: CreateOrderInput,
  ): Promise<unknown>;
  executeOrderCommand(
    accessToken: string,
    orderId: string,
    idempotencyKey: string,
    input: OrderCommandInput,
  ): Promise<unknown>;
  startShift(accessToken: string): Promise<unknown>;
  endShift(accessToken: string): Promise<unknown>;
  createAddress(
    accessToken: string,
    input: CreateAddressInput,
  ): Promise<unknown>;
  listMyOrders(accessToken: string): Promise<unknown[]>;
  getOrderById(accessToken: string, orderId: string): Promise<unknown | null>;
  getCourierCurrent(
    accessToken: string,
  ): Promise<{ offer: unknown | null; order: unknown | null }>;
  getAdminQueue(accessToken: string): Promise<unknown[]>;
  getAdminCouriers(accessToken: string): Promise<unknown[]>;
  getCustomerService(accessToken: string): Promise<unknown>;
  checkServiceZone(
    accessToken: string,
    input: ServiceCheckInput,
  ): Promise<unknown>;
  listCustomerAddresses(accessToken: string): Promise<unknown>;
  prepareOrderUpload(
    accessToken: string,
    idempotencyKey: string,
  ): Promise<{ order_id: string }>;
  prepareCourierUpload(
    accessToken: string,
    orderId: string,
  ): Promise<{ order_id: string }>;
  rateOrder(accessToken: string, orderId: string, input: RateOrderInput): Promise<unknown>;
  getOrderRating(accessToken: string, orderId: string): Promise<unknown>;
  deleteMyAccount(accessToken: string): Promise<unknown>;
  registerDevice(accessToken: string, platform: string, token: string): Promise<unknown>;
  unregisterDevice(accessToken: string, token: string): Promise<unknown>;
  /** The signed-in person's notifications inbox. */
  listNotifications?(accessToken: string): Promise<unknown>;
  readNotifications?(accessToken: string): Promise<unknown>;
  /** Called with the service key: what an app needs before sign-in. */
  getAppConfig(serviceKey: string): Promise<unknown>;
  /** The customer's own fines still due. */
  myFines(accessToken: string): Promise<unknown>;
  /** Fines still due on orders the courier carried. */
  courierFines(accessToken: string): Promise<unknown>;
  /** The order's courier records its fine as collected. */
  collectFine(accessToken: string, orderId: string): Promise<unknown>;
  /** The customer reports that a delivered order did not reach them. */
  reportNotReceived(accessToken: string, orderId: string, note: string | null): Promise<unknown>;
}

export interface CommandRateLimiter {
  checkLimit(userId: string): Promise<boolean>;
}

export interface OutboxTrigger {
  triggerAfterCommand(): void;
}

/** Tells the city's live hub that an order waits for a courier. Best effort: the minute job catches up. */
export interface DispatchTrigger {
  dispatchOrder(cityId: string, orderId: string): void;
}
