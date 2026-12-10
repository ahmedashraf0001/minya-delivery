import type {
  RealtimeAccessReader,
  TicketSigner,
  TicketSignerPayload,
} from "./ports.js";

const TICKET_CONNECT_TTL_SEC = 60;
const CUSTOMER_SESSION_MAX_SEC = 3 * 3600;
const STAFF_SESSION_MAX_SEC = 12 * 3600;

export interface IssuedTicketResponse {
  ticket: string;
  city_id: string;
  role: "customer" | "courier" | "admin";
  exp: number;
  session_exp: number;
}

export async function issueRealtimeTicket(
  input: {
    userId: string;
    accessToken: string;
    orderId?: string;
    dev?: string;
  },
  deps: {
    accessReader: RealtimeAccessReader;
    signer: TicketSigner;
  },
  nowMs: number,
): Promise<IssuedTicketResponse> {
  const access = await deps.accessReader.getAccess(input.accessToken, input.orderId);
  const nowSec = Math.floor(nowMs / 1000);
  const exp = nowSec + TICKET_CONNECT_TTL_SEC;
  const sessionExp =
    nowSec +
    (access.role === "customer" ? CUSTOMER_SESSION_MAX_SEC : STAFF_SESSION_MAX_SEC);

  let payload: TicketSignerPayload;
  if (access.role === "customer") {
    if (!access.courierId || !access.orderId) {
      throw new Error("not_found");
    }
    payload = {
      role: "customer",
      sub: input.userId,
      city: access.cityId,
      courierId: access.courierId,
      orderId: access.orderId,
      exp,
      sessionExp,
    };
  } else if (access.role === "admin") {
    payload = {
      role: "admin",
      sub: input.userId,
      city: access.cityId,
      ...(input.dev ? { dev: input.dev } : {}),
      exp,
      sessionExp,
    };
  } else {
    payload = {
      role: "courier",
      sub: input.userId,
      city: access.cityId,
      exp,
      sessionExp,
    };
  }

  const ticket = await deps.signer.sign(payload);
  return {
    ticket,
    city_id: access.cityId,
    role: access.role,
    exp,
    session_exp: sessionExp,
  };
}
