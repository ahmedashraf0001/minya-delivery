import type {
  CreateAddressInput,
  CreateOrderInput,
  OrderCommandInput,
} from "../domain/commands.js";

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
}

export interface CommandRateLimiter {
  checkLimit(userId: string): Promise<boolean>;
}

export interface OutboxTrigger {
  triggerAfterCommand(): void;
}
