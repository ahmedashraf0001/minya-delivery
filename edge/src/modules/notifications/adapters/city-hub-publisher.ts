import type { PublishEventInput } from "../../tracking/index.js";
import type {
  OutboxDispatch,
  RealtimeEventPublisher,
} from "../application/ports.js";

interface CityHubPublishStub {
  publishEvent(input: PublishEventInput): Promise<{ sent: number }>;
}

interface CityHubDispatchStub {
  dispatchOrders(orderIds: string[]): Promise<{ waiting: number }>;
}

/** Hands waiting automatic orders to their city's hub, which offers them to couriers. */
export async function handOrdersToHub(
  cityHubNamespace: DurableObjectNamespace,
  cityId: string,
  orderIds: string[],
): Promise<void> {
  const stub = cityHubNamespace.get(cityHubNamespace.idFromName(cityId)) as unknown as CityHubDispatchStub;
  await stub.dispatchOrders(orderIds);
}

export class CityHubEventPublisher implements RealtimeEventPublisher {
  constructor(private readonly cityHubNamespace: DurableObjectNamespace) {}

  async publishEvent(input: OutboxDispatch): Promise<void> {
    const stub = this.cityHubNamespace.get(
      this.cityHubNamespace.idFromName(input.cityId),
    ) as unknown as CityHubPublishStub;

    await stub.publishEvent({
      frame: input.frame,
      ...(input.customerId ? { customerId: input.customerId } : {}),
      courierIds: input.courierIds,
    });
  }
}
