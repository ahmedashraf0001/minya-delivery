import type { PublishEventInput } from "../../tracking/index.js";
import type {
  OutboxDispatch,
  RealtimeEventPublisher,
} from "../application/ports.js";

interface CityHubPublishStub {
  publishEvent(input: PublishEventInput): Promise<{ sent: number }>;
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
