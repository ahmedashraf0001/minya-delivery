import type { DispatchDatabase, DispatchView, OfferOutcome } from "../application/dispatcher.js";

const DB_TIMEOUT_MS = 5_000;

/** Guards that mean this courier cannot take it now; the next one may. */
const COURIER_GUARDS = new Set([
  "guard_failed:courier_busy",
  "guard_failed:courier_off_shift",
  "guard_failed:courier_inactive",
]);

interface RawView {
  order_id?: unknown;
  state?: unknown;
  auto?: unknown;
  approved_at?: unknown;
  give_up_seconds?: unknown;
  pick?: { lat?: unknown; lng?: unknown } | null;
  couriers?: { courier_id?: unknown; tried?: unknown }[] | null;
}

class DispatchRpcError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
    this.name = "DispatchRpcError";
  }
}

/** The service-role dispatch functions of the auto dispatch migration. */
export class PostgrestDispatchDatabase implements DispatchDatabase {
  private readonly restBase: string;

  constructor(
    supabaseUrl: string,
    private readonly serviceKey: string,
  ) {
    this.restBase = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1`;
  }

  async expireOffers(): Promise<number> {
    const res = await this.rpc("expire_offers", {});
    return typeof res === "number" ? res : 0;
  }

  async candidates(orderId: string): Promise<DispatchView | null> {
    const raw = (await this.rpc("dispatch_candidates", { p_order_id: orderId })) as RawView | null;
    if (!raw || typeof raw !== "object" || typeof raw.state !== "string") return null;
    const approvedAtMs = typeof raw.approved_at === "string" ? Date.parse(raw.approved_at) : Number.NaN;
    const lat = raw.pick?.lat;
    const lng = raw.pick?.lng;
    return {
      orderId,
      state: raw.state,
      auto: raw.auto === true,
      approvedAtMs: Number.isFinite(approvedAtMs) ? approvedAtMs : null,
      giveUpSeconds: typeof raw.give_up_seconds === "number" && raw.give_up_seconds > 0 ? raw.give_up_seconds : 600,
      pick: typeof lat === "number" && typeof lng === "number" ? { lat, lng } : null,
      couriers: (Array.isArray(raw.couriers) ? raw.couriers : [])
        .filter((c): c is { courier_id: string; tried?: unknown } => typeof c?.courier_id === "string")
        .map((c) => ({ courierId: c.courier_id, tried: c.tried === true })),
    };
  }

  async offer(orderId: string, courierId: string): Promise<OfferOutcome> {
    try {
      await this.rpc("system_offer", { p_order_id: orderId, p_courier_id: courierId });
      return "offered";
    } catch (err) {
      if (err instanceof DispatchRpcError) {
        if (COURIER_GUARDS.has(err.code)) return "courier_unavailable";
        if (err.status === 404 || err.status === 422) return "order_unavailable";
      }
      throw err;
    }
  }

  async giveUp(orderId: string): Promise<boolean> {
    return (await this.rpc("system_give_up", { p_order_id: orderId })) === true;
  }

  private async rpc(fn: string, body: Record<string, unknown>): Promise<unknown> {
    const resp = await fetch(`${this.restBase}/rpc/${fn}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.serviceKey}`,
        apikey: this.serviceKey,
        Accept: "application/json",
        "Accept-Profile": "api",
        "Content-Profile": "api",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(DB_TIMEOUT_MS),
    });
    if (!resp.ok) {
      let code = `http_${resp.status}`;
      try {
        const parsed = (await resp.json()) as { message?: unknown };
        if (typeof parsed?.message === "string") code = parsed.message;
      } catch {
        // A reply that is not JSON keeps the status as its code.
      }
      throw new DispatchRpcError(resp.status, code);
    }
    return resp.json();
  }
}
