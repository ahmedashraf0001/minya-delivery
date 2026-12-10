import type {
  CreateAddressInput,
  CreateOrderInput,
  OrderCommandInput,
} from "../domain/commands.js";
import type {
  CommandRateLimiter,
  OrderRepository,
  OutboxTrigger,
} from "./ports.js";

export class RateLimitExceededError extends Error {
  constructor(readonly retryAfterSeconds = 60) {
    super("rate_limited");
    this.name = "RateLimitExceededError";
  }
}

export interface OrderUseCaseDeps {
  repo: OrderRepository;
  rateLimiter: CommandRateLimiter;
  outboxTrigger: OutboxTrigger;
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
  const result = await deps.repo.createOrder(
    actor.accessToken,
    idempotencyKey,
    input,
  );
  deps.outboxTrigger.triggerAfterCommand();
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
): Promise<unknown | null> {
  return repo.getOrderById(actor.accessToken, orderId);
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
