import { DatabaseRpcError, type PgErrorPayload } from "../../orders/index.js";
import type {
  RealtimeAccessReader,
  RealtimeAccessRecord,
} from "../application/ports.js";

const DB_TIMEOUT_MS = 5_000;

interface RealtimeAccessRow {
  role: string;
  city_id: string | null;
  courier_id: string | null;
  order_id: string | null;
}

export class PostgrestRealtimeAccessReader implements RealtimeAccessReader {
  private readonly rpcUrl: string;

  constructor(
    supabaseUrl: string,
    private readonly anonKey: string,
  ) {
    this.rpcUrl = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/realtime_access`;
  }

  async getAccess(
    accessToken: string,
    orderId?: string,
  ): Promise<RealtimeAccessRecord> {
    const resp = await fetch(this.rpcUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        apikey: this.anonKey,
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Profile": "api",
        "Content-Profile": "api",
      },
      body: JSON.stringify({
        p_order_id: orderId ?? null,
      }),
      signal: AbortSignal.timeout(DB_TIMEOUT_MS),
    });

    if (!resp.ok) {
      let pgErr: PgErrorPayload = {};
      try {
        pgErr = (await resp.json()) as PgErrorPayload;
      } catch {
        // non-json error
      }
      throw new DatabaseRpcError(pgErr, resp.status);
    }

    const raw = (await resp.json()) as RealtimeAccessRow[] | RealtimeAccessRow;
    const row = Array.isArray(raw) ? raw[0] : raw;
    if (
      !row ||
      !row.city_id ||
      (row.role !== "customer" && row.role !== "courier" && row.role !== "admin")
    ) {
      throw new DatabaseRpcError({ code: "PT404", message: "not_found" }, 404);
    }

    return {
      role: row.role,
      cityId: row.city_id,
      courierId: row.courier_id ?? null,
      orderId: row.order_id ?? null,
    };
  }
}
