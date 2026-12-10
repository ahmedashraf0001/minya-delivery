import { DurableObject } from "cloudflare:workers";
import type { Env } from "../../../env.js";
import type {
  HubPort,
  HubSocket,
  PublishEventInput,
  SocketAttachment,
} from "../application/ports.js";
import { TrackingHub } from "../application/tracking-hub.js";
import type { CourierRecord } from "../domain/courier-registry.js";
import {
  PROTOCOL_SUBPROTOCOL,
  type CourierState,
} from "../domain/frames.js";
import { parseTicketPayload, type Role } from "../domain/ticket.js";

const TICKET_HEADER = "X-Minya-Ticket";

type DisconnectedCourierRow = {
  courier_id: string;
  state_json: string;
  last_seen_ms: number;
};

class CloudflareHubSocket implements HubSocket {
  private cachedAttachment: SocketAttachment | null | undefined = undefined;

  constructor(private readonly ws: WebSocket) {}

  send(payload: string): boolean {
    if (this.ws.readyState !== WebSocket.READY_STATE_OPEN) {
      return false;
    }
    try {
      this.ws.send(payload);
      return true;
    } catch {
      return false;
    }
  }

  close(code: number, reason: string): void {
    try {
      this.ws.close(code, reason);
    } catch {
      // socket already closing/closed
    }
  }

  getAttachment(): SocketAttachment | null {
    if (this.cachedAttachment !== undefined) {
      return this.cachedAttachment;
    }
    const raw = this.ws.deserializeAttachment() as SocketAttachment | null;
    this.cachedAttachment = raw;
    return raw;
  }

  setAttachment(attachment: SocketAttachment): void {
    this.cachedAttachment = attachment;
    this.ws.serializeAttachment(attachment);
  }
}

export class CityHub extends DurableObject<Env> {
  private readonly socketWrappers = new WeakMap<WebSocket, CloudflareHubSocket>();
  private readonly hub: TrackingHub;
  private scheduledAlarmAt: number | null | undefined = undefined;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS disconnected_couriers (
        courier_id TEXT PRIMARY KEY,
        state_json TEXT NOT NULL,
        last_seen_ms INTEGER NOT NULL
      )`,
    );

    const port: HubPort = {
      getSocketsByRole: (role: Role) =>
        this.wrapAll(this.ctx.getWebSockets(`role:${role}`)),
      getCourierSockets: (courierId: string) =>
        this.wrapAll(this.ctx.getWebSockets(`courier:${courierId}`)),
      getCustomerSocketsForCourier: (courierId: string) =>
        this.wrapAll(this.ctx.getWebSockets(`follow:${courierId}`)),
      getCustomerSocketsForOrder: (customerId: string, orderId: string) =>
        this.wrapAll(this.ctx.getWebSockets(`order:${orderId}`)).filter((s) => {
          const att = s.getAttachment();
          return (
            att?.role === "customer" &&
            att.sub === customerId &&
            att.orderId === orderId
          );
        }),
      getAdminSocketsForDevice: (adminId: string, dev: string) =>
        this.wrapAll(this.ctx.getWebSockets(`admindev:${dev}`)).filter((s) => {
          const att = s.getAttachment();
          return (
            att?.role === "admin" && att.sub === adminId && att.dev === dev
          );
        }),
      getAllSockets: () => this.wrapAll(this.ctx.getWebSockets()),
      loadDisconnectedCouriers: (): CourierRecord[] => {
        const rows = this.ctx.storage.sql
          .exec<DisconnectedCourierRow>(
            "SELECT courier_id, state_json, last_seen_ms FROM disconnected_couriers",
          )
          .toArray();
        const records: CourierRecord[] = [];
        for (const row of rows) {
          const state = JSON.parse(row.state_json) as CourierState;
          records.push({ state, lastSeenMs: row.last_seen_ms });
        }
        return records;
      },
      writeDisconnectedCouriers: (saves: CourierRecord[], deletes: string[]) => {
        // Two statements per flush however many couriers (json_each), so a mass disconnect does not block the hub.
        const sql = this.ctx.storage.sql;
        this.ctx.storage.transactionSync(() => {
          if (deletes.length > 0) {
            sql.exec(
              "DELETE FROM disconnected_couriers WHERE courier_id IN (SELECT value FROM json_each(?))",
              JSON.stringify(deletes),
            );
          }
          if (saves.length > 0) {
            sql.exec(
              "INSERT OR REPLACE INTO disconnected_couriers (courier_id, state_json, last_seen_ms) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?)",
              JSON.stringify(
                saves.map((r) => [r.state[0], JSON.stringify(r.state), r.lastSeenMs]),
              ),
            );
          }
        });
      },
      scheduleStorageFlush: (delayMs: number) => {
        setTimeout(() => this.hub.onStorageFlush(Date.now()), delayMs);
      },
      scheduleAdminFlush: (delayMs: number) => {
        if (this.flushTimer !== null) {
          clearTimeout(this.flushTimer);
        }
        this.flushTimer = setTimeout(() => {
          this.flushTimer = null;
          this.hub.onAdminFlushTimer(Date.now());
        }, delayMs);
      },
      ensureAlarm: async (atMs: number) => {
        if (this.scheduledAlarmAt === undefined) {
          this.scheduledAlarmAt = await this.ctx.storage.getAlarm();
        }
        if (this.scheduledAlarmAt === null || atMs < this.scheduledAlarmAt) {
          await this.ctx.storage.setAlarm(atMs);
          this.scheduledAlarmAt = atMs;
        }
      },
      resetAlarm: async (atMs: number | null) => {
        if (atMs === null) {
          if (this.scheduledAlarmAt !== null) {
            await this.ctx.storage.deleteAlarm();
          }
          this.scheduledAlarmAt = null;
          return;
        }
        await this.ctx.storage.setAlarm(atMs);
        this.scheduledAlarmAt = atMs;
      },
    };

    this.hub = new TrackingHub(port, Date.now());
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/metrics" && request.method === "GET") {
      return Response.json(this.hub.getMetrics());
    }

    if (url.pathname === "/connect" && request.method === "GET") {
      const rawTicket = request.headers.get(TICKET_HEADER);
      if (!rawTicket) {
        return new Response("Missing verified ticket", { status: 401 });
      }
      let decoded: unknown;
      try {
        decoded = JSON.parse(rawTicket);
      } catch {
        return new Response("Invalid ticket header", { status: 400 });
      }
      const ticket = parseTicketPayload(decoded);
      if (!ticket) {
        return new Response("Invalid ticket payload", { status: 400 });
      }

      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];

      const tags: string[] = [`role:${ticket.role}`];
      if (ticket.role === "courier") {
        tags.push(`courier:${ticket.sub}`);
      } else if (ticket.role === "customer") {
        tags.push(`follow:${ticket.courierId}`, `order:${ticket.orderId}`);
      } else if (ticket.role === "admin" && ticket.dev) {
        tags.push(`admindev:${ticket.dev}`);
      }

      this.ctx.acceptWebSocket(server, tags);
      await this.hub.onConnect(this.wrap(server), ticket, Date.now());

      return new Response(null, {
        status: 101,
        webSocket: client,
        headers: {
          "Sec-WebSocket-Protocol": PROTOCOL_SUBPROTOCOL,
        },
      });
    }

    return new Response("Not Found", { status: 404 });
  }

  async publishEvent(input: PublishEventInput): Promise<{ sent: number }> {
    return this.hub.publishEvent(input, Date.now());
  }

  override async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    await this.hub.onMessage(this.wrap(ws), message, Date.now());
  }

  override async webSocketClose(
    ws: WebSocket,
    code: number,
  ): Promise<void> {
    this.hub.onClose(this.wrap(ws), code, Date.now());
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.hub.onClose(this.wrap(ws), 1006, Date.now());
  }

  override async alarm(): Promise<void> {
    this.scheduledAlarmAt = null;
    await this.hub.onAlarm(Date.now());
  }

  private wrap(ws: WebSocket): CloudflareHubSocket {
    let wrapped = this.socketWrappers.get(ws);
    if (!wrapped) {
      wrapped = new CloudflareHubSocket(ws);
      this.socketWrappers.set(ws, wrapped);
    }
    return wrapped;
  }

  private wrapAll(sockets: WebSocket[]): CloudflareHubSocket[] {
    return sockets.map((ws) => this.wrap(ws));
  }
}

export { TICKET_HEADER };
