import { DurableObject } from "cloudflare:workers";
import type { Env } from "../../../env.js";
import type {
  HubPort,
  HubSocket,
  PublishEventInput,
  SocketAttachment,
} from "../application/ports.js";
import { DISPATCH_TICK_MS, Dispatcher, type WaitingOrderStore } from "../application/dispatcher.js";
import { TrackingHub } from "../application/tracking-hub.js";
import type { CourierRecord } from "../domain/courier-registry.js";
import {
  PROTOCOL_SUBPROTOCOL,
  type CourierState,
} from "../domain/frames.js";
import { parseTicketPayload, type Role } from "../domain/ticket.js";
import { PostgrestDispatchDatabase } from "./postgrest-dispatch-db.js";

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

/** Set by the Worker entry: sends the outbox right after the hub made an offer or gave an order up. */
let afterDispatch: (env: Env) => Promise<unknown> = async () => undefined;

export function setAfterDispatch(run: (env: Env) => Promise<unknown>): void {
  afterDispatch = run;
}

export class CityHub extends DurableObject<Env> {
  private readonly socketWrappers = new WeakMap<WebSocket, CloudflareHubSocket>();
  private readonly hub: TrackingHub;
  private scheduledAlarmAt: number | null | undefined = undefined;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly dispatcher: Dispatcher;
  /** When the dispatcher wants to look again; null while no order waits. */
  private dispatchDueAt: number | null = null;
  private dispatching = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS disconnected_couriers (
        courier_id TEXT PRIMARY KEY,
        state_json TEXT NOT NULL,
        last_seen_ms INTEGER NOT NULL
      )`,
    );
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS dispatch_waiting (order_id TEXT PRIMARY KEY, added_ms INTEGER NOT NULL)",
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
      ensureAlarm: (atMs: number) => this.ensureAlarmAt(atMs),
      resetAlarm: async (atMs: number | null) => {
        // The hub and the dispatcher share the one alarm: the earlier of the two wins.
        const due =
          atMs === null ? this.dispatchDueAt : this.dispatchDueAt === null ? atMs : Math.min(atMs, this.dispatchDueAt);
        if (due === null) {
          if (this.scheduledAlarmAt !== null) {
            await this.ctx.storage.deleteAlarm();
          }
          this.scheduledAlarmAt = null;
          return;
        }
        await this.ctx.storage.setAlarm(due);
        this.scheduledAlarmAt = due;
      },
    };

    this.hub = new TrackingHub(port, Date.now());

    const sql = this.ctx.storage.sql;
    const waiting: WaitingOrderStore = {
      list: () =>
        sql
          .exec<{ order_id: string }>("SELECT order_id FROM dispatch_waiting ORDER BY added_ms, order_id")
          .toArray()
          .map((r) => r.order_id),
      add: (orderIds: string[]) => {
        const now = Date.now();
        for (const id of orderIds) {
          sql.exec("INSERT OR IGNORE INTO dispatch_waiting (order_id, added_ms) VALUES (?, ?)", id, now);
        }
      },
      remove: (orderId: string) => {
        sql.exec("DELETE FROM dispatch_waiting WHERE order_id = ?", orderId);
      },
    };
    this.dispatcher = new Dispatcher(
      new PostgrestDispatchDatabase(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY),
      waiting,
      (courierId) => this.hub.courierPosition(courierId),
    );
    // After a restart the stored waiting orders are looked at again straight away.
    if (this.dispatcher.hasWaiting()) {
      this.dispatchDueAt = Date.now();
      void this.ensureAlarmAt(this.dispatchDueAt).catch(() => {});
    }
  }

  private async ensureAlarmAt(atMs: number): Promise<void> {
    if (this.scheduledAlarmAt === undefined) {
      this.scheduledAlarmAt = await this.ctx.storage.getAlarm();
    }
    if (this.scheduledAlarmAt === null || atMs < this.scheduledAlarmAt) {
      await this.ctx.storage.setAlarm(atMs);
      this.scheduledAlarmAt = atMs;
    }
  }

  /** Orders of this city that wait for a courier (from a new order, a reassignment, or the minute job). */
  async dispatchOrders(orderIds: string[]): Promise<{ waiting: number }> {
    const ids = orderIds.filter((id) => typeof id === "string" && id.length > 0 && id.length <= 64).slice(0, 200);
    this.dispatcher.add(ids);
    if (this.dispatcher.hasWaiting()) {
      const now = Date.now();
      this.dispatchDueAt = this.dispatchDueAt === null ? now : Math.min(this.dispatchDueAt, now);
      await this.ensureAlarmAt(this.dispatchDueAt);
    }
    return { waiting: this.ctx.storage.sql.exec("SELECT order_id FROM dispatch_waiting").toArray().length };
  }

  private async runDispatch(nowMs: number): Promise<void> {
    if (this.dispatching) return;
    this.dispatching = true;
    try {
      const result = await this.dispatcher.tick(nowMs);
      if (result.offered > 0 || result.gaveUp > 0) {
        console.log(JSON.stringify({ event: "dispatch_tick", ...result }));
        // The offer reaches the courier through the outbox: relay it now, not at the minute job, or the 45 s
        // offer runs out before the courier ever sees it.
        await afterDispatch(this.env).catch((err: unknown) => {
          console.error(
            JSON.stringify({ level: "error", event: "outbox_relay_failed", error: err instanceof Error ? err.message : "unknown" }),
          );
        });
      }
    } catch (err) {
      console.error(
        JSON.stringify({ level: "error", event: "dispatch_tick_failed", error: err instanceof Error ? err.message : "unknown" }),
      );
    } finally {
      this.dispatching = false;
      this.dispatchDueAt = this.dispatcher.hasWaiting() ? Date.now() + DISPATCH_TICK_MS : null;
    }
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
    if (this.dispatchDueAt !== null && Date.now() >= this.dispatchDueAt) {
      await this.runDispatch(Date.now());
    }
    // The hub sets the next alarm, taking the dispatcher's next look into account.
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
