import { rankCandidates, type DispatchCandidate, type GeoPoint } from "../domain/dispatch-rank.js";

/** One order as the database sees it for dispatch (api.dispatch_candidates). */
export interface DispatchView {
  orderId: string;
  state: string;
  auto: boolean;
  /** When the search for a courier started, in ms; null when unknown. */
  approvedAtMs: number | null;
  giveUpSeconds: number;
  pick: GeoPoint | null;
  couriers: DispatchCandidate[];
}

export type OfferOutcome = "offered" | "courier_unavailable" | "order_unavailable";

/** The database calls the dispatcher makes, with the service key. */
export interface DispatchDatabase {
  expireOffers(): Promise<number>;
  candidates(orderId: string): Promise<DispatchView | null>;
  /** courier_unavailable: try the next courier. order_unavailable: the order is no longer waiting. */
  offer(orderId: string, courierId: string): Promise<OfferOutcome>;
  giveUp(orderId: string): Promise<boolean>;
}

/** The ids of waiting orders, kept in the hub's storage so a restart does not forget them. */
export interface WaitingOrderStore {
  list(): string[];
  add(orderIds: string[]): void;
  remove(orderId: string): void;
}

export interface DispatchTickResult {
  offered: number;
  gaveUp: number;
  dropped: number;
  waiting: number;
}

/** How often the hub looks again while orders wait. */
export const DISPATCH_TICK_MS = 3_000;

/** Offers waiting automatic orders to the nearest free courier, one tick at a time. */
export class Dispatcher {
  constructor(
    private readonly db: DispatchDatabase,
    private readonly store: WaitingOrderStore,
    private readonly positionOf: (courierId: string) => GeoPoint | null,
  ) {}

  /** Orders to look after from now on. Returns whether any were new. */
  add(orderIds: readonly string[]): boolean {
    const known = new Set(this.store.list());
    const fresh = orderIds.filter((id) => !known.has(id));
    if (fresh.length > 0) this.store.add(fresh);
    return fresh.length > 0;
  }

  hasWaiting(): boolean {
    return this.store.list().length > 0;
  }

  /**
   * Runs out stale offers first, so a courier who did not answer frees the order on time. Then, for each waiting
   * order: an offered one waits for its answer; an approved one is given up when its time is up, otherwise offered
   * to the best ranked courier who can take it. An order that left those two states is dropped from the list.
   */
  async tick(nowMs: number): Promise<DispatchTickResult> {
    const result: DispatchTickResult = { offered: 0, gaveUp: 0, dropped: 0, waiting: 0 };
    try {
      await this.db.expireOffers();
    } catch {
      // The orders are still looked at; the next tick expires them.
    }
    for (const orderId of this.store.list()) {
      let view: DispatchView | null;
      try {
        view = await this.db.candidates(orderId);
      } catch {
        continue;
      }
      if (!view || !view.auto || (view.state !== "approved" && view.state !== "offered")) {
        this.store.remove(orderId);
        result.dropped += 1;
        continue;
      }
      if (view.state === "offered") continue;

      const dueMs = view.approvedAtMs === null ? null : view.approvedAtMs + view.giveUpSeconds * 1000;
      if (dueMs !== null && nowMs >= dueMs) {
        try {
          if (await this.db.giveUp(orderId)) {
            this.store.remove(orderId);
            result.gaveUp += 1;
          }
        } catch {
          // Tried again on the next tick.
        }
        continue;
      }

      for (const courierId of rankCandidates(view.pick, view.couriers, this.positionOf)) {
        let outcome: OfferOutcome;
        try {
          outcome = await this.db.offer(orderId, courierId);
        } catch {
          break;
        }
        if (outcome === "offered") {
          result.offered += 1;
          break;
        }
        if (outcome === "order_unavailable") break;
      }
    }
    result.waiting = this.store.list().length;
    return result;
  }
}
