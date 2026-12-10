import { z } from "zod";
import type { Env } from "../../../env.js";
import {
  jsonError,
  jsonOk,
  logServerError,
  readBoundedBody,
} from "../../../shared/http.js";
import { DatabaseRpcError, mapPgError } from "../../orders/index.js";
import { signTicket, type TicketPayload } from "../../tracking/index.js";
import { PostgrestRealtimeAccessReader } from "../adapters/supabase-realtime-access.js";
import { issueRealtimeTicket } from "../application/issue-ticket.js";
import type { TicketSignerPayload } from "../application/ports.js";

const ticketBodySchema = z
  .object({
    orderId: z.string().uuid().optional(),
    dev: z.string().min(1).max(128).optional(),
  })
  .strict();

export async function handleRealtimeTicketRoute(
  request: Request,
  actor: { userId: string; accessToken: string },
  env: Env,
  correlationId: string,
): Promise<Response> {
  const bodyRes = await readBoundedBody(request);
  if (!bodyRes.ok) {
    return jsonError(413, "payload_too_large");
  }

  let rawJson: unknown = {};
  const trimmed = bodyRes.text.trim();
  if (trimmed.length > 0) {
    try {
      rawJson = JSON.parse(trimmed);
    } catch {
      return jsonError(400, "invalid_payload:json");
    }
  }

  const parsed = ticketBodySchema.safeParse(rawJson);
  if (!parsed.success) {
    return jsonError(400, "invalid_payload:body");
  }

  const accessReader = new PostgrestRealtimeAccessReader(
    env.SUPABASE_URL,
    env.SUPABASE_ANON_KEY,
  );
  const signer = {
    sign: (payload: TicketSignerPayload) =>
      signTicket(payload as TicketPayload, env.TICKET_SECRET),
  };

  try {
    const issued = await issueRealtimeTicket(
      {
        userId: actor.userId,
        accessToken: actor.accessToken,
        orderId: parsed.data.orderId,
        dev: parsed.data.dev,
      },
      { accessReader, signer },
      Date.now(),
    );
    return jsonOk(issued, 200);
  } catch (err) {
    if (err instanceof DatabaseRpcError) {
      const mapped = mapPgError(err.pgError, correlationId);
      if (mapped.status >= 500) {
        logServerError(correlationId, err.pgError.code ?? null, err.httpStatus);
      }
      return jsonError(mapped.status, mapped.code, mapped.detail);
    }
    if (err instanceof Error && err.message === "not_found") {
      return jsonError(404, "not_found");
    }
    logServerError(correlationId, null, null);
    return jsonError(500, "internal", { correlation_id: correlationId });
  }
}
