import { DatabaseRpcError, type PgErrorPayload } from "../../orders/index.js";

const DB_TIMEOUT_MS = 5_000;

const ALLOWED_ROLES = new Set([
  "customer",
  "courier",
  "admin",
  "partner_manager",
]);

export interface MeProfile {
  role: "customer" | "courier" | "admin" | "partner_manager";
  name: string;
  city_id: string | null;
  /** Confirmed phone, or null until the WhatsApp check is done. */
  phone: string | null;
}

interface RawMeRow {
  role?: unknown;
  name?: unknown;
  city_id?: unknown;
  phone?: unknown;
}

export class PostgrestMeReader {
  private readonly viewUrl: string;

  constructor(
    supabaseUrl: string,
    private readonly anonKey: string,
  ) {
    this.viewUrl = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/me?select=role,name,city_id,phone`;
  }

  async getMe(accessToken: string): Promise<MeProfile> {
    const resp = await fetch(this.viewUrl, {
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
      let pgErr: PgErrorPayload = {};
      try {
        pgErr = (await resp.json()) as PgErrorPayload;
      } catch {
        // non-json error
      }
      throw new DatabaseRpcError(pgErr, resp.status);
    }

    const raw = (await resp.json()) as RawMeRow[] | RawMeRow;
    const row = Array.isArray(raw) ? raw[0] : raw;
    if (
      !row ||
      typeof row.role !== "string" ||
      !ALLOWED_ROLES.has(row.role) ||
      typeof row.name !== "string" ||
      (row.city_id !== null && typeof row.city_id !== "string")
    ) {
      throw new DatabaseRpcError({ code: "PT404", message: "not_found" }, 404);
    }

    return {
      role: row.role as MeProfile["role"],
      name: row.name,
      city_id: row.city_id,
      phone: typeof row.phone === "string" ? row.phone : null,
    };
  }
}
