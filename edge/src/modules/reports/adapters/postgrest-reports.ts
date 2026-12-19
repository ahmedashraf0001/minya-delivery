import { DatabaseRpcError, type PgErrorPayload } from "../../orders/index.js";
import type {
  OrdersQuery,
  ReportsRepository,
  ReviewGroup,
  ShareChange,
  ShopPatch,
} from "../application/reports.js";

const DB_TIMEOUT_MS = 8_000;

/** The api.admin_* functions of the admin sections and auto dispatch migrations, called with the person's own token. */
export class PostgrestReportsRepository implements ReportsRepository {
  private readonly restBase: string;

  constructor(
    supabaseUrl: string,
    private readonly anonKey: string,
  ) {
    this.restBase = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1`;
  }

  orders(accessToken: string, query: OrdersQuery): Promise<unknown> {
    return this.rpc(accessToken, "admin_orders", {
      p_period: query.period,
      p_state: query.state,
      p_q: query.q,
      p_before: query.before,
      p_limit: query.limit,
    });
  }

  orderTimeline(accessToken: string, orderId: string): Promise<unknown> {
    return this.rpc(accessToken, "admin_order_timeline", { p_order_id: orderId });
  }

  courierStats(accessToken: string, period: string): Promise<unknown> {
    return this.rpc(accessToken, "admin_courier_stats", { p_period: period });
  }

  shops(accessToken: string, filter: string, q: string | null): Promise<unknown> {
    return this.rpc(accessToken, "admin_shops", { p_filter: filter, p_q: q });
  }

  updateShop(accessToken: string, shopId: string, patch: ShopPatch): Promise<unknown> {
    return this.rpc(accessToken, "admin_update_shop", {
      p_shop_id: shopId,
      p_name: patch.name,
      p_category: patch.category,
      p_lat: patch.lat,
      p_lng: patch.lng,
      p_confirmed: patch.confirmed,
      p_active: patch.active,
    });
  }

  mergeShop(accessToken: string, shopId: string, into: string): Promise<unknown> {
    return this.rpc(accessToken, "admin_merge_shop", { p_shop_id: shopId, p_into: into });
  }

  numbers(accessToken: string, period: string): Promise<unknown> {
    return this.rpc(accessToken, "admin_numbers", { p_period: period });
  }

  fines(accessToken: string, status: string): Promise<unknown> {
    return this.rpc(accessToken, "admin_fines", { p_status: status });
  }

  settleFine(accessToken: string, fineId: string, status: string): Promise<unknown> {
    return this.rpc(accessToken, "admin_settle_fine", { p_fine_id: fineId, p_status: status });
  }

  blockCustomer(accessToken: string, customerId: string, blocked: boolean): Promise<unknown> {
    return this.rpc(accessToken, "admin_block_customer", { p_customer_id: customerId, p_blocked: blocked });
  }

  resolveFlag(accessToken: string, flagId: string): Promise<unknown> {
    return this.rpc(accessToken, "admin_resolve_flag", { p_flag_id: flagId });
  }

  dayCount(accessToken: string, day: string | null): Promise<unknown> {
    return this.rpc(accessToken, "admin_day_count", { p_day: day });
  }

  closeDay(accessToken: string, day: string): Promise<unknown> {
    return this.rpc(accessToken, "admin_close_day", { p_day: day });
  }

  dayReport(accessToken: string, day: string): Promise<unknown> {
    return this.rpc(accessToken, "admin_day_report", { p_day: day }, true);
  }

  setShare(accessToken: string, change: ShareChange): Promise<unknown> {
    return this.rpc(accessToken, "admin_set_share", {
      p_mode: change.mode,
      p_value: change.value,
      p_courier_id: change.courierId,
    });
  }

  reviewTick(accessToken: string, orderId: string, group: ReviewGroup, done: boolean): Promise<unknown> {
    return this.rpc(accessToken, "admin_review_tick", { p_order_id: orderId, p_group: group, p_done: done });
  }

  /** The document the function answered; null only where the function may answer nothing (allowNull). */
  private async rpc(
    accessToken: string,
    fn: string,
    body: Record<string, unknown>,
    allowNull = false,
  ): Promise<unknown> {
    const resp = await fetch(`${this.restBase}/rpc/${fn}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        apikey: this.anonKey,
        Accept: "application/json",
        "Accept-Profile": "api",
        "Content-Profile": "api",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(DB_TIMEOUT_MS),
    });
    if (!resp.ok) throw await this.parseError(resp);
    const doc = (await resp.json()) as unknown;
    if (doc === null && allowNull) return null;
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
      throw new DatabaseRpcError({ code: "XX000", message: "invalid_reports_response" }, 500);
    }
    return doc;
  }

  private async parseError(resp: Response): Promise<DatabaseRpcError> {
    let payload: PgErrorPayload = {};
    try {
      const parsed = (await resp.json()) as PgErrorPayload;
      if (parsed && typeof parsed === "object") payload = parsed;
    } catch {
      // A reply that is not JSON is mapped to 500.
    }
    return new DatabaseRpcError(payload, resp.status);
  }
}
