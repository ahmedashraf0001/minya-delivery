import type { DispatchTrigger } from "../application/ports.js";

interface CityHubDispatchStub {
  dispatchOrders(orderIds: string[]): Promise<{ waiting: number }>;
}

/** Hands an order that waits for a courier to its city's hub, after the answer has gone out. */
export class CityHubDispatchTrigger implements DispatchTrigger {
  constructor(
    private readonly cityHubNamespace: DurableObjectNamespace,
    private readonly waitUntil: (work: Promise<unknown>) => void,
  ) {}

  dispatchOrder(cityId: string, orderId: string): void {
    const stub = this.cityHubNamespace.get(this.cityHubNamespace.idFromName(cityId)) as unknown as CityHubDispatchStub;
    this.waitUntil(
      stub.dispatchOrders([orderId]).catch((err: unknown) => {
        console.error(
          JSON.stringify({
            level: "error",
            event: "dispatch_handoff_failed",
            error: err instanceof Error ? err.message : "unknown",
          }),
        );
      }),
    );
  }
}
