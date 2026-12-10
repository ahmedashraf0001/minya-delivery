import { SELF, env, runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signTicket } from "../src/modules/tracking/index.js";
import type { CfgFrame, SnapFrame } from "../src/modules/tracking/domain/frames.js";
import type { TicketPayload } from "../src/modules/tracking/domain/ticket.js";

const SECRET = "test-ticket-secret-32-bytes-minimum";

let seq = 0;
function uniqueCity(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}-${Date.now()}`;
}

interface WsClient {
  nextMessage: <T = unknown>(timeoutMs?: number) => Promise<T>;
  expectNoMessage: (waitMs?: number) => Promise<void>;
  waitClose: (timeoutMs?: number) => Promise<{ code: number; reason: string }>;
  sendJson: (data: unknown) => void;
  close: () => void;
}

function wrapSocket(ws: WebSocket): WsClient {
  const queue: unknown[] = [];
  const waiters: Array<{
    resolve: (v: unknown) => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  let closed: { code: number; reason: string } | null = null;
  const closeWaiters: Array<{
    resolve: (v: { code: number; reason: string }) => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  ws.accept();
  ws.addEventListener("message", (event) => {
    const parsed: unknown =
      typeof event.data === "string" ? JSON.parse(event.data) : event.data;
    const waiter = waiters.shift();
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.resolve(parsed);
    } else {
      queue.push(parsed);
    }
  });
  ws.addEventListener("close", (event) => {
    closed = { code: event.code, reason: event.reason };
    while (closeWaiters.length > 0) {
      const cw = closeWaiters.shift()!;
      clearTimeout(cw.timer);
      cw.resolve(closed);
    }
  });

  return {
    nextMessage<T = unknown>(timeoutMs = 5000): Promise<T> {
      if (queue.length > 0) return Promise.resolve(queue.shift() as T);
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = waiters.findIndex((w) => w.timer === timer);
          if (idx >= 0) waiters.splice(idx, 1);
          reject(new Error(`Timed out waiting for WS message after ${timeoutMs}ms`));
        }, timeoutMs);
        waiters.push({ resolve: (v) => resolve(v as T), reject, timer });
      });
    },
    async expectNoMessage(waitMs = 200): Promise<void> {
      if (queue.length > 0) {
        throw new Error(`Expected no message, got: ${JSON.stringify(queue[0])}`);
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = waiters.findIndex((w) => w.timer === timer);
          if (idx >= 0) waiters.splice(idx, 1);
          resolve();
        }, waitMs);
        waiters.push({
          resolve: (v) => {
            clearTimeout(timer);
            reject(new Error(`Expected no message, got: ${JSON.stringify(v)}`));
          },
          reject,
          timer,
        });
      });
    },
    waitClose(timeoutMs = 5000): Promise<{ code: number; reason: string }> {
      if (closed) return Promise.resolve(closed);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = closeWaiters.findIndex((w) => w.timer === timer);
          if (idx >= 0) closeWaiters.splice(idx, 1);
          reject(new Error(`Timed out waiting for WS close after ${timeoutMs}ms`));
        }, timeoutMs);
        closeWaiters.push({ resolve, reject, timer });
      });
    },
    sendJson(data: unknown): void {
      ws.send(JSON.stringify(data));
    },
    close(): void {
      try {
        ws.close(1000, "done");
      } catch {
        // ignore
      }
    },
  };
}

async function connectWs(city: string, payload: Record<string, unknown>): Promise<WsClient> {
  const ticket = await signTicket(payload as TicketPayload, SECRET);
  const resp = await SELF.fetch(`https://example.com/v1/realtime/${city}`, {
    headers: {
      Upgrade: "websocket",
      "Sec-WebSocket-Protocol": `minya.v1, ${ticket}`,
    },
  });
  expect(resp.status).toBe(101);
  return wrapSocket(resp.webSocket!);
}

interface PublishableHubStub {
  publishEvent(input: {
    frame: { t: "evt"; id: string; o: string; v: number; k: string };
    customerId?: string;
    courierIds: string[];
  }): Promise<{ sent: number }>;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CityHub W6: publishEvent RPC, ghost sockets, 15m silent courier close", () => {
  it("publishEvent fans out scoped evt frames to admins, matching customer+order, and matching couriers only", async () => {
    const city = uniqueCity("evt");
    const t = Math.floor(Date.now() / 1000);

    const admin = await connectWs(city, {
      role: "admin",
      sub: "admin-1",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await admin.nextMessage<SnapFrame>();

    const custMatch = await connectWs(city, {
      role: "customer",
      sub: "cust-1",
      city,
      courierId: "cour-1",
      orderId: "ord-1",
      exp: t + 60,
      sessionExp: t + 3600,
    });
    const custWrongOrder = await connectWs(city, {
      role: "customer",
      sub: "cust-1",
      city,
      courierId: "cour-1",
      orderId: "ord-2",
      exp: t + 60,
      sessionExp: t + 3600,
    });
    const custOther = await connectWs(city, {
      role: "customer",
      sub: "cust-2",
      city,
      courierId: "cour-1",
      orderId: "ord-1",
      exp: t + 60,
      sessionExp: t + 3600,
    });
    const courMatch = await connectWs(city, {
      role: "courier",
      sub: "cour-1",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await courMatch.nextMessage<CfgFrame>();

    const courOther = await connectWs(city, {
      role: "courier",
      sub: "cour-2",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await courOther.nextMessage<CfgFrame>();

    const stub = env.CITY_HUB.get(
      env.CITY_HUB.idFromName(city),
    ) as unknown as PublishableHubStub;
    const evt = { t: "evt" as const, id: "evt-1", o: "ord-1", v: 3, k: "accept_offer" };
    const res = await stub.publishEvent({
      frame: evt,
      customerId: "cust-1",
      courierIds: ["cour-1"],
    });
    expect(res.sent).toBe(3);

    expect(await admin.nextMessage()).toEqual(evt);
    expect(await custMatch.nextMessage()).toEqual(evt);
    expect(await courMatch.nextMessage()).toEqual(evt);

    await custWrongOrder.expectNoMessage(150);
    await custOther.expectNoMessage(150);
    await courOther.expectNoMessage(150);

    admin.close();
    custMatch.close();
    custWrongOrder.close();
    custOther.close();
    courMatch.close();
    courOther.close();
  });

  it("closes older customer socket for the same (sub, orderId) with 4001 without closing a different orderId", async () => {
    const city = uniqueCity("ghost-cust");
    const t = Math.floor(Date.now() / 1000);

    const first = await connectWs(city, {
      role: "customer",
      sub: "cust-1",
      city,
      courierId: "cour-1",
      orderId: "ord-1",
      exp: t + 60,
      sessionExp: t + 3600,
    });
    const otherOrder = await connectWs(city, {
      role: "customer",
      sub: "cust-1",
      city,
      courierId: "cour-1",
      orderId: "ord-2",
      exp: t + 60,
      sessionExp: t + 3600,
    });

    const second = await connectWs(city, {
      role: "customer",
      sub: "cust-1",
      city,
      courierId: "cour-1",
      orderId: "ord-1",
      exp: t + 60,
      sessionExp: t + 3600,
    });

    const closed = await first.waitClose();
    expect(closed.code).toBe(4001);

    // otherOrder remains open and still receives evt
    const stub = env.CITY_HUB.get(
      env.CITY_HUB.idFromName(city),
    ) as unknown as PublishableHubStub;
    await stub.publishEvent({
      frame: { t: "evt", id: "e-2", o: "ord-2", v: 2, k: "arrive_at_source" },
      customerId: "cust-1",
      courierIds: [],
    });
    expect(await otherOrder.nextMessage()).toEqual({
      t: "evt",
      id: "e-2",
      o: "ord-2",
      v: 2,
      k: "arrive_at_source",
    });

    second.close();
    otherOrder.close();
  });

  it("closes older admin socket with the same (sub, dev) using 4001 while keeping a different dev open", async () => {
    const city = uniqueCity("ghost-admin");
    const t = Math.floor(Date.now() / 1000);

    const tab1Old = await connectWs(city, {
      role: "admin",
      sub: "admin-1",
      city,
      dev: "tab-1",
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await tab1Old.nextMessage<SnapFrame>();

    const tab2 = await connectWs(city, {
      role: "admin",
      sub: "admin-1",
      city,
      dev: "tab-2",
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await tab2.nextMessage<SnapFrame>();

    const tab1New = await connectWs(city, {
      role: "admin",
      sub: "admin-1",
      city,
      dev: "tab-1",
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await tab1New.nextMessage<SnapFrame>();

    const closed = await tab1Old.waitClose();
    expect(closed.code).toBe(4001);

    const stub = env.CITY_HUB.get(
      env.CITY_HUB.idFromName(city),
    ) as unknown as PublishableHubStub;
    await stub.publishEvent({
      frame: { t: "evt", id: "e-a", o: "ord-a", v: 1, k: "create_order" },
      courierIds: [],
    });
    expect(await tab2.nextMessage()).toEqual({
      t: "evt",
      id: "e-a",
      o: "ord-a",
      v: 1,
      k: "create_order",
    });
    expect(await tab1New.nextMessage()).toEqual({
      t: "evt",
      id: "e-a",
      o: "ord-a",
      v: 1,
      k: "create_order",
    });

    tab2.close();
    tab1New.close();
  });

  it("closes courier sockets silent for 15 minutes (both after loc and when never sending loc)", async () => {
    const city = uniqueCity("silent-courier");
    const t0 = Date.now();
    const tSec = Math.floor(t0 / 1000);

    const silentNeverSent = await connectWs(city, {
      role: "courier",
      sub: "cour-silent-0",
      city,
      exp: tSec + 60,
      sessionExp: tSec + 3600,
    });
    await silentNeverSent.nextMessage<CfgFrame>();

    const silentAfterLoc = await connectWs(city, {
      role: "courier",
      sub: "cour-silent-1",
      city,
      exp: tSec + 60,
      sessionExp: tSec + 3600,
    });
    await silentAfterLoc.nextMessage<CfgFrame>();
    silentAfterLoc.sendJson({
      t: "loc",
      s: 1,
      ts: t0,
      st: "free",
      p: [[0, 30_510_000, 31_350_000, 0, 0, 5]],
    });
    await new Promise((r) => setTimeout(r, 80));

    const stub = env.CITY_HUB.get(env.CITY_HUB.idFromName(city));
    const spy = vi.spyOn(Date, "now").mockReturnValue(t0 + 15 * 60 * 1000 + 5_000);
    await runDurableObjectAlarm(stub);

    const close0 = await silentNeverSent.waitClose();
    const close1 = await silentAfterLoc.waitClose();
    expect(close0.code).toBe(1000);
    expect(close1.code).toBe(1000);

    spy.mockRestore();
  });
});
