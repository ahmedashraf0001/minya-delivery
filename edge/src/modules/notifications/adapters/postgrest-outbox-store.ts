import type {
  DeviceTokenRecord,
  DeviceTokenStore,
  NotificationRow,
  NotificationStore,
  OutboxRow,
  OutboxStore,
} from "../application/ports.js";

const DB_TIMEOUT_MS = 5_000;

export class PostgrestOutboxStore implements OutboxStore, DeviceTokenStore, NotificationStore {
  private readonly restBase: string;

  constructor(
    supabaseUrl: string,
    private readonly serviceRoleKey: string,
  ) {
    this.restBase = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1`;
  }

  async claimOutbox(limit: number): Promise<OutboxRow[]> {
    const res = await this.rpc("claim_outbox", { p_limit: limit });
    return Array.isArray(res) ? (res as OutboxRow[]) : [];
  }

  async markDelivered(ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const res = await this.rpc("mark_outbox_delivered", { p_ids: ids });
    return typeof res === "number" ? res : 0;
  }

  async failOutbox(id: string, error: string): Promise<number> {
    const res = await this.rpc("fail_outbox", {
      p_id: id,
      p_error: error.slice(0, 500),
    });
    return typeof res === "number" ? res : 0;
  }

  async expireOffers(): Promise<number> {
    const res = await this.rpc("expire_offers", {});
    return typeof res === "number" ? res : 0;
  }

  async getActiveTokensForUsers(userIds: string[]): Promise<DeviceTokenRecord[]> {
    if (userIds.length === 0) return [];
    const res = await this.rpc("device_tokens_for", { p_user_ids: userIds });
    return Array.isArray(res) ? (res as DeviceTokenRecord[]) : [];
  }

  async disableTokens(tokens: string[]): Promise<number> {
    if (tokens.length === 0) return 0;
    const res = await this.rpc("disable_device_tokens", { p_tokens: tokens });
    return typeof res === "number" ? res : 0;
  }

  async pruneDisabledTokens(): Promise<number> {
    const res = await this.rpc("prune_disabled_device_tokens", {});
    return typeof res === "number" ? res : 0;
  }

  async recordNotifications(rows: NotificationRow[]): Promise<number> {
    if (rows.length === 0) return 0;
    const res = await this.rpc("record_notifications", { p_rows: rows });
    return typeof res === "number" ? res : 0;
  }

  async pruneOldNotifications(): Promise<number> {
    const res = await this.rpc("prune_old_notifications", {});
    return typeof res === "number" ? res : 0;
  }

  /** Automatic orders waiting for a courier (api.pending_auto_orders). */
  async pendingAutoOrders(): Promise<{ orderId: string; cityId: string }[]> {
    const res = await this.rpc("pending_auto_orders", {});
    if (!Array.isArray(res)) return [];
    return res
      .filter((r): r is { order_id: string; city_id: string } => typeof r?.order_id === "string" && typeof r?.city_id === "string")
      .map((r) => ({ orderId: r.order_id, cityId: r.city_id }));
  }

  async listOrphanOrderPhotos(limit = 100): Promise<string[]> {
    const res = await this.rpc("list_orphan_order_photos", { p_limit: limit });
    return Array.isArray(res)
      ? res.filter((item): item is string => typeof item === "string")
      : [];
  }

  private async rpc(
    fnName: string,
    body: Record<string, unknown>,
  ): Promise<unknown> {
    const resp = await fetch(`${this.restBase}/rpc/${fnName}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.serviceRoleKey}`,
        apikey: this.serviceRoleKey,
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Profile": "api",
        "Content-Profile": "api",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(DB_TIMEOUT_MS),
    });

    if (!resp.ok) {
      throw new Error(`outbox_rpc_${fnName}_failed:${resp.status}`);
    }

    return resp.json();
  }
}
