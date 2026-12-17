import { DatabaseRpcError, type PgErrorPayload } from "../../orders/index.js";
import type { NewShop, PlacesRepository, PurchaseShop, RecordedShop } from "../application/places.js";
import { isShopCategory } from "../domain/categories.js";
import type { LatLng, OrderBrief, Shop } from "../domain/suggest.js";

const DB_TIMEOUT_MS = 5_000;

function pointOf(value: unknown): LatLng | null {
  if (!value || typeof value !== "object") return null;
  const { lat, lng } = value as { lat?: unknown; lng?: unknown };
  const la = Number(lat);
  const ln = Number(lng);
  return Number.isFinite(la) && Number.isFinite(ln) ? { lat: la, lng: ln } : null;
}

function invalidResponse(): DatabaseRpcError {
  return new DatabaseRpcError({ code: "XX000", message: "invalid_places_response" }, 500);
}

/** api.* functions of the shops migration, called with the person's own token. */
export class PostgrestPlacesRepository implements PlacesRepository {
  private readonly restBase: string;

  constructor(
    supabaseUrl: string,
    private readonly anonKey: string,
  ) {
    this.restBase = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1`;
  }

  async orderBrief(accessToken: string, orderId: string): Promise<OrderBrief> {
    const raw = (await this.rpc(accessToken, "courier_order_brief", { p_order_id: orderId })) as Record<string, unknown> | null;
    if (!raw || typeof raw.order_id !== "string" || typeof raw.request_text !== "string") throw invalidResponse();
    return {
      orderId: raw.order_id,
      state: String(raw.state ?? ""),
      requestText: raw.request_text,
      purchasePlaceText: typeof raw.purchase_place_text === "string" ? raw.purchase_place_text : null,
      purchasePoint: pointOf(raw.purchase_point),
      customerPoint: pointOf(raw.customer_point),
      updatedAt: String(raw.updated_at ?? ""),
    };
  }

  async shops(accessToken: string): Promise<Shop[]> {
    const raw = await this.rpc(accessToken, "courier_shops", {});
    if (!Array.isArray(raw)) throw invalidResponse();
    const out: Shop[] = [];
    for (const row of raw as Record<string, unknown>[]) {
      const lat = Number(row.lat);
      const lng = Number(row.lng);
      if (typeof row.id !== "string" || typeof row.name !== "string" || !isShopCategory(row.category)) continue;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      out.push({
        id: row.id,
        name: row.name,
        category: row.category,
        lat,
        lng,
        note: typeof row.note === "string" ? row.note : null,
        confirmed: row.confirmed !== false,
        purchases: Number.isInteger(row.purchases) ? Number(row.purchases) : 0,
        alsoSells: Array.isArray(row.also_sells) ? row.also_sells.filter(isShopCategory) : [],
      });
    }
    return out;
  }

  async addShop(accessToken: string, shop: NewShop): Promise<{ id: string; created: boolean }> {
    const raw = (await this.rpc(accessToken, "add_shop", {
      p_name: shop.name,
      p_category: shop.category,
      p_lat: shop.lat,
      p_lng: shop.lng,
      p_note: shop.note,
    })) as { id?: unknown; created?: unknown } | null;
    if (!raw || typeof raw.id !== "string") throw invalidResponse();
    return { id: raw.id, created: raw.created === true };
  }

  async recordPurchaseShop(accessToken: string, orderId: string, choice: PurchaseShop): Promise<RecordedShop> {
    const raw = (await this.rpc(accessToken, "record_purchase_shop", {
      p_order_id: orderId,
      p_shop_id: choice.shopId,
      p_name: choice.name,
      p_category: choice.category,
      p_kind: choice.kind,
      p_lat: choice.lat,
      p_lng: choice.lng,
    })) as { id?: unknown; name?: unknown; created?: unknown } | null;
    if (!raw || typeof raw.id !== "string" || typeof raw.name !== "string") throw invalidResponse();
    return { id: raw.id, name: raw.name, created: raw.created === true };
  }

  async setMyAvatar(accessToken: string, path: string | null) {
    const raw = (await this.rpc(accessToken, "set_my_avatar", { p_path: path })) as
      | { avatar_path?: unknown; old_path?: unknown }
      | null;
    if (!raw) throw invalidResponse();
    return {
      avatar_path: typeof raw.avatar_path === "string" ? raw.avatar_path : null,
      old_path: typeof raw.old_path === "string" ? raw.old_path : null,
    };
  }

  async myFace(accessToken: string): Promise<{ avatar_path: string | null; picture_url: string | null }> {
    const raw = (await this.rpc(accessToken, "my_face", {})) as { avatar_path?: unknown; picture_url?: unknown } | null;
    return {
      avatar_path: typeof raw?.avatar_path === "string" ? raw.avatar_path : null,
      picture_url: typeof raw?.picture_url === "string" ? raw.picture_url : null,
    };
  }

  private headers(accessToken: string): Record<string, string> {
    return {
      Authorization: `Bearer ${accessToken}`,
      apikey: this.anonKey,
      Accept: "application/json",
      "Accept-Profile": "api",
      "Content-Profile": "api",
    };
  }

  private async rpc(accessToken: string, fn: string, body: Record<string, unknown>): Promise<unknown> {
    const resp = await fetch(`${this.restBase}/rpc/${fn}`, {
      method: "POST",
      headers: { ...this.headers(accessToken), "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(DB_TIMEOUT_MS),
    });
    if (!resp.ok) throw await this.parseError(resp);
    return resp.json();
  }

  private async parseError(resp: Response): Promise<DatabaseRpcError> {
    let payload: PgErrorPayload = {};
    try {
      const parsed = (await resp.json()) as PgErrorPayload;
      if (parsed && typeof parsed === "object") payload = parsed;
    } catch {
      // non-JSON upstream error: mapped to 500
    }
    return new DatabaseRpcError(payload, resp.status);
  }
}
