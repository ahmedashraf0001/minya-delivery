import type { Env } from "../../../env.js";
import { TICKET_HEADER } from "../adapters/city-hub.js";
import { constantTimeEqual } from "../adapters/constant-time.js";
import { verifyTicket } from "../adapters/ticket-verifier.js";
import { PROTOCOL_SUBPROTOCOL } from "../domain/frames.js";

function extractTicketFromSubprotocol(header: string | null): string | null {
  if (!header) {
    return null;
  }
  const parts = header
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length !== 2 || parts[0] !== PROTOCOL_SUBPROTOCOL) {
    return null;
  }
  return parts[1] ?? null;
}

export async function handleRealtimeUpgrade(
  request: Request,
  env: Env,
  cityId: string,
): Promise<Response> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return new Response("Upgrade Required", { status: 426 });
  }

  const token = extractTicketFromSubprotocol(
    request.headers.get("Sec-WebSocket-Protocol"),
  );
  if (!token) {
    return new Response("Unauthorized", { status: 401 });
  }

  const verification = await verifyTicket(
    token,
    env.TICKET_SECRET,
    cityId,
    Date.now(),
  );
  if (!verification.ok) {
    return new Response(verification.reason, { status: verification.status });
  }

  const id = env.CITY_HUB.idFromName(cityId);
  const stub = env.CITY_HUB.get(id);
  const headers = new Headers(request.headers);
  headers.set(TICKET_HEADER, JSON.stringify(verification.payload));

  return stub.fetch(
    new Request("https://city-hub/connect", {
      method: "GET",
      headers,
    }),
  );
}

export async function handleMetricsRequest(
  request: Request,
  env: Env,
  cityId: string,
): Promise<Response> {
  if (!env.METRICS_TOKEN) {
    return new Response("Unauthorized", { status: 401 });
  }

  const auth = request.headers.get("Authorization");
  if (!auth || !auth.startsWith("Bearer ")) {
    return new Response("Unauthorized", { status: 401 });
  }

  const provided = auth.slice("Bearer ".length);
  const valid = await constantTimeEqual(provided, env.METRICS_TOKEN);
  if (!valid) {
    return new Response("Unauthorized", { status: 401 });
  }

  const id = env.CITY_HUB.idFromName(cityId);
  const stub = env.CITY_HUB.get(id);
  return stub.fetch("https://city-hub/metrics");
}
