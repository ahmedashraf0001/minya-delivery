import type { Env } from "../../../env.js";
import { jsonError, jsonOk, logServerError } from "../../../shared/http.js";
import { DatabaseRpcError, mapPgError } from "../../orders/index.js";
import { PostgrestMeReader } from "../adapters/supabase-me.js";

export async function handleGetMeRoute(
  actor: { userId: string; accessToken: string },
  env: Env,
  correlationId: string,
): Promise<Response> {
  const reader = new PostgrestMeReader(env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
  try {
    const profile = await reader.getMe(actor.accessToken);
    return jsonOk(
      {
        role: profile.role,
        name: profile.name,
        city_id: profile.city_id,
        phone: profile.phone,
      },
      200,
    );
  } catch (err) {
    if (err instanceof DatabaseRpcError) {
      const mapped = mapPgError(err.pgError, correlationId);
      if (mapped.status >= 500) {
        logServerError(correlationId, err.pgError.code ?? null, err.httpStatus);
      }
      return jsonError(mapped.status, mapped.code, mapped.detail);
    }
    logServerError(correlationId, null, null);
    return jsonError(500, "internal", { correlation_id: correlationId });
  }
}
