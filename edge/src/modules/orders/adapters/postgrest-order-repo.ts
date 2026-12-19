import type { RateOrderInput } from "../domain/commands.js";
import type { OrderRepository } from "../application/ports.js";
import type {
  CreateAddressInput,
  CreateOrderInput,
  OrderCommandInput,
  ServiceCheckInput,
} from "../domain/commands.js";
import { DatabaseRpcError, type PgErrorPayload } from "../domain/pg-error.js";

const DB_TIMEOUT_MS = 5_000;

export class PostgrestOrderRepository implements OrderRepository {
  private readonly restBase: string;

  constructor(
    supabaseUrl: string,
    private readonly anonKey: string,
  ) {
    this.restBase = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1`;
  }

  async createOrder(
    accessToken: string,
    idempotencyKey: string,
    input: CreateOrderInput,
  ): Promise<unknown> {
    return this.callRpc(accessToken, "create_order", {
      p_idempotency_key: idempotencyKey,
      p_city_id: input.city_id,
      p_address_id: input.address_id,
      p_request_text: input.request_text,
      p_budget_piastres: input.budget_piastres,
      p_payment_method: input.payment_method,
      p_purchase_place_text: input.purchase_place_text ?? null,
      p_purchase_lng: input.purchase_lng ?? null,
      p_purchase_lat: input.purchase_lat ?? null,
      p_request_attachment_paths: input.request_attachment_paths ?? null,
      p_customer_id: input.customer_id ?? null,
    });
  }

  async executeOrderCommand(
    accessToken: string,
    orderId: string,
    idempotencyKey: string,
    input: OrderCommandInput,
  ): Promise<unknown> {
    return this.callRpc(accessToken, "order_command", {
      p_order_id: orderId,
      p_action: input.action,
      p_expected_version: input.expected_version,
      p_idempotency_key: idempotencyKey,
      p_payload: input.payload ?? {},
    });
  }

  async startShift(accessToken: string): Promise<unknown> {
    return this.callRpc(accessToken, "start_shift", {});
  }

  async endShift(accessToken: string): Promise<unknown> {
    return this.callRpc(accessToken, "end_shift", {});
  }

  async createAddress(
    accessToken: string,
    input: CreateAddressInput,
  ): Promise<unknown> {
    return this.callRpc(accessToken, "create_address", {
      p_city_id: input.city_id,
      p_lng: input.lng,
      p_lat: input.lat,
      p_street: input.street,
      p_landmark: input.landmark ?? null,
      p_customer_id: input.customer_id ?? null,
    });
  }

  async listMyOrders(accessToken: string): Promise<unknown[]> {
    return this.selectView(accessToken, "my_orders?select=*");
  }

  async getOrderById(
    accessToken: string,
    orderId: string,
  ): Promise<unknown | null> {
    const res = await this.callRpc(accessToken, "order_detail", {
      p_order_id: orderId,
    });
    return Array.isArray(res) ? (res[0] ?? null) : null;
  }

  async getCourierCurrent(
    accessToken: string,
  ): Promise<{ offer: unknown | null; order: unknown | null }> {
    const [offers, orders] = await Promise.all([
      this.selectView(accessToken, "courier_current_offer?select=*"),
      this.selectView(accessToken, "courier_current_order?select=*"),
    ]);
    return {
      offer: offers[0] ?? null,
      order: orders[0] ?? null,
    };
  }

  async getAdminQueue(accessToken: string): Promise<unknown[]> {
    return this.selectView(accessToken, "admin_order_queue?select=*");
  }

  async getAdminCouriers(accessToken: string): Promise<unknown[]> {
    return this.selectView(accessToken, "admin_couriers?select=*");
  }

  async getCustomerService(accessToken: string): Promise<unknown> {
    return this.callRpc(accessToken, "customer_service", {});
  }

  async checkServiceZone(
    accessToken: string,
    input: ServiceCheckInput,
  ): Promise<unknown> {
    return this.callRpc(accessToken, "check_service_zone", {
      p_city_id: input.city_id,
      p_lat: input.lat,
      p_lng: input.lng,
    });
  }

  async listCustomerAddresses(accessToken: string): Promise<unknown> {
    return this.callRpc(accessToken, "list_customer_addresses", {});
  }

  async prepareOrderUpload(
    accessToken: string,
    idempotencyKey: string,
  ): Promise<{ order_id: string }> {
    const res = (await this.callRpc(accessToken, "prepare_order_upload", {
      p_idempotency_key: idempotencyKey,
    })) as { order_id?: unknown } | null;
    if (!res || typeof res.order_id !== "string") {
      throw new DatabaseRpcError(
        { code: "XX000", message: "invalid_prepare_order_upload_response" },
        500,
      );
    }
    return { order_id: res.order_id };
  }

  async prepareCourierUpload(
    accessToken: string,
    orderId: string,
  ): Promise<{ order_id: string }> {
    const res = (await this.callRpc(accessToken, "prepare_courier_upload", {
      p_order_id: orderId,
    })) as { order_id?: unknown } | null;
    if (!res || typeof res.order_id !== "string") {
      throw new DatabaseRpcError(
        { code: "XX000", message: "invalid_prepare_courier_upload_response" },
        500,
      );
    }
    return { order_id: res.order_id };
  }

  async rateOrder(accessToken: string, orderId: string, input: RateOrderInput): Promise<unknown> {
    return this.callRpc(accessToken, "rate_order", { p_order_id: orderId, p_stars: input.stars, p_tags: input.tags });
  }

  async getOrderRating(accessToken: string, orderId: string): Promise<unknown> {
    return this.callRpc(accessToken, "my_order_rating", { p_order_id: orderId });
  }

  async deleteMyAccount(accessToken: string): Promise<unknown> {
    return this.callRpc(accessToken, "delete_my_account", {});
  }

  async registerDevice(accessToken: string, platform: string, token: string): Promise<unknown> {
    return this.callRpc(accessToken, "register_device_token", { p_platform: platform, p_token: token });
  }

  async unregisterDevice(accessToken: string, token: string): Promise<unknown> {
    return this.callRpc(accessToken, "unregister_device_token", { p_token: token });
  }

  async listNotifications(accessToken: string): Promise<unknown> {
    return this.callRpc(accessToken, "my_notifications", { p_limit: 50 });
  }

  async readNotifications(accessToken: string): Promise<unknown> {
    return this.callRpc(accessToken, "read_my_notifications", {});
  }

  async getAppConfig(serviceKey: string): Promise<unknown> {
    return this.callRpc(serviceKey, "app_config", {});
  }

  async myFines(accessToken: string): Promise<unknown> {
    return this.callRpc(accessToken, "my_fines", {});
  }

  async courierFines(accessToken: string): Promise<unknown> {
    return this.callRpc(accessToken, "courier_fines", {});
  }

  async collectFine(accessToken: string, orderId: string): Promise<unknown> {
    return this.callRpc(accessToken, "courier_collect_fine", { p_order_id: orderId });
  }

  async reportNotReceived(accessToken: string, orderId: string, note: string | null): Promise<unknown> {
    return this.callRpc(accessToken, "customer_not_received", { p_order_id: orderId, p_note: note });
  }

  private async callRpc(
    accessToken: string,
    fnName: string,
    body: Record<string, unknown>,
  ): Promise<unknown> {
    const resp = await fetch(`${this.restBase}/rpc/${fnName}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        apikey: this.anonKey,
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Profile": "api",
        "Content-Profile": "api",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(DB_TIMEOUT_MS),
    });

    if (!resp.ok) {
      throw await this.parseError(resp);
    }

    return resp.json();
  }

  private async selectView(
    accessToken: string,
    pathAndQuery: string,
  ): Promise<unknown[]> {
    const resp = await fetch(`${this.restBase}/${pathAndQuery}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        apikey: this.anonKey,
        Accept: "application/json",
        "Accept-Profile": "api",
      },
      signal: AbortSignal.timeout(DB_TIMEOUT_MS),
    });

    if (!resp.ok) {
      throw await this.parseError(resp);
    }

    const data = await resp.json();
    return Array.isArray(data) ? data : [];
  }

  private async parseError(resp: Response): Promise<DatabaseRpcError> {
    let payload: PgErrorPayload = {};
    try {
      const parsed = (await resp.json()) as PgErrorPayload;
      if (parsed && typeof parsed === "object") {
        payload = parsed;
      }
    } catch {
      // non-JSON upstream error -> mapped to 500 internal
    }
    return new DatabaseRpcError(payload, resp.status);
  }
}
