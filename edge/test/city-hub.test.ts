import {
  SELF,
  env,
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signTicket } from "../src/modules/tracking/adapters/ticket-verifier.js";
import type {
  CfgFrame,
  CourFrame,
  DeltaFrame,
  LocFrame,
  LostFrame,
  SnapFrame,
} from "../src/modules/tracking/domain/frames.js";
import type { TicketPayload } from "../src/modules/tracking/domain/ticket.js";

const SECRET = "test-ticket-secret-32-bytes-minimum";
const METRICS_TOKEN = "test-metrics-token-secret";

let citySeq = 0;
function uniqueCity(prefix: string): string {
  citySeq += 1;
  return `${prefix}-${citySeq}-${Date.now()}`;
}

interface WsClient {
  ws: WebSocket;
  nextMessage: <T = unknown>(timeoutMs?: number) => Promise<T>;
  expectNoMessage: (waitMs?: number) => Promise<void>;
  waitClose: (timeoutMs?: number) => Promise<{ code: number; reason: string }>;
  sendJson: (data: unknown) => void;
  sendRaw: (raw: string) => void;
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
    ws,
    nextMessage<T = unknown>(timeoutMs = 5000): Promise<T> {
      if (queue.length > 0) {
        return Promise.resolve(queue.shift() as T);
      }
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = waiters.findIndex((w) => w.timer === timer);
          if (idx >= 0) waiters.splice(idx, 1);
          reject(new Error(`Timed out waiting for WebSocket message after ${timeoutMs}ms`));
        }, timeoutMs);
        waiters.push({
          resolve: (v) => resolve(v as T),
          reject,
          timer,
        });
      });
    },
    async expectNoMessage(waitMs = 250): Promise<void> {
      if (queue.length > 0) {
        throw new Error(`Expected no message, but queue already had: ${JSON.stringify(queue[0])}`);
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
            reject(new Error(`Expected no message, but received: ${JSON.stringify(v)}`));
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
          reject(new Error(`Timed out waiting for WebSocket close after ${timeoutMs}ms`));
        }, timeoutMs);
        closeWaiters.push({ resolve, reject, timer });
      });
    },
    sendJson(data: unknown): void {
      ws.send(JSON.stringify(data));
    },
    sendRaw(raw: string): void {
      ws.send(raw);
    },
    close(): void {
      try {
        ws.close(1000, "test done");
      } catch {
        // already closed
      }
    },
  };
}

async function connectWs(
  city: string,
  payload: TicketPayload,
  secret = SECRET,
): Promise<{ resp: Response; client: WsClient }> {
  const ticket = await signTicket(payload, secret);
  const resp = await SELF.fetch(`https://example.com/v1/realtime/${city}`, {
    headers: {
      Upgrade: "websocket",
      "Sec-WebSocket-Protocol": `minya.v1, ${ticket}`,
    },
  });
  expect(resp.status).toBe(101);
  expect(resp.headers.get("Sec-WebSocket-Protocol")).toBe("minya.v1");
  expect(resp.webSocket).not.toBeNull();
  return { resp, client: wrapSocket(resp.webSocket!) };
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

function makeLoc(s: number, ts: number, lat = 30_510_000, lng = 31_350_000): LocFrame {
  return {
    t: "loc",
    s,
    ts,
    st: "busy",
    p: [[0, lat, lng, 180, 60, 5]],
  };
}

interface MetricsResponse {
  startedAt: number;
  sockets: { courier: number; customer: number; admin: number };
  framesIn: number;
  pointsIn: number;
  framesOut: { cfg: number; snap: number; delta: number; cour: number; lost: number };
  droppedRate: number;
  droppedInvalid: number;
  closes: Record<string, number>;
}

async function fetchMetrics(city: string, token = METRICS_TOKEN): Promise<Response> {
  return SELF.fetch(`https://example.com/v1/metrics/${city}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CityHub realtime protocol integration", () => {
  it("enforces ticket auth, city match (403), and upgrade header (426)", async () => {
    const city = uniqueCity("auth");
    const t = nowSec();
    const validPayload: TicketPayload = {
      role: "courier",
      sub: "c-auth",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    };
    const validTicket = await signTicket(validPayload, SECRET);

    // No upgrade header -> 426
    const noUpgrade = await SELF.fetch(`https://example.com/v1/realtime/${city}`, {
      headers: { "Sec-WebSocket-Protocol": `minya.v1, ${validTicket}` },
    });
    expect(noUpgrade.status).toBe(426);

    // Missing ticket -> 401
    const missing = await SELF.fetch(`https://example.com/v1/realtime/${city}`, {
      headers: { Upgrade: "websocket", "Sec-WebSocket-Protocol": "minya.v1" },
    });
    expect(missing.status).toBe(401);

    // Bad signature -> 401
    const badSigTicket = await signTicket(validPayload, "wrong-secret");
    const badSig = await SELF.fetch(`https://example.com/v1/realtime/${city}`, {
      headers: {
        Upgrade: "websocket",
        "Sec-WebSocket-Protocol": `minya.v1, ${badSigTicket}`,
      },
    });
    expect(badSig.status).toBe(401);

    // Tampered payload -> 401
    const [, sigPart] = validTicket.split(".");
    const tamperedPayload = btoa(
      JSON.stringify({ ...validPayload, sub: "evil-courier" }),
    )
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    const tampered = await SELF.fetch(`https://example.com/v1/realtime/${city}`, {
      headers: {
        Upgrade: "websocket",
        "Sec-WebSocket-Protocol": `minya.v1, ${tamperedPayload}.${sigPart}`,
      },
    });
    expect(tampered.status).toBe(401);

    // Expired ticket -> 401
    const expiredTicket = await signTicket({ ...validPayload, exp: t - 5 }, SECRET);
    const expired = await SELF.fetch(`https://example.com/v1/realtime/${city}`, {
      headers: {
        Upgrade: "websocket",
        "Sec-WebSocket-Protocol": `minya.v1, ${expiredTicket}`,
      },
    });
    expect(expired.status).toBe(401);

    // Wrong city -> 403
    const wrongCityTicket = await signTicket({ ...validPayload, city: "other-city" }, SECRET);
    const wrongCity = await SELF.fetch(`https://example.com/v1/realtime/${city}`, {
      headers: {
        Upgrade: "websocket",
        "Sec-WebSocket-Protocol": `minya.v1, ${wrongCityTicket}`,
      },
    });
    expect(wrongCity.status).toBe(403);

    // 129-char sub -> 401; 129-char courierId -> 401
    const longSubTicket = await signTicket({ ...validPayload, sub: "s".repeat(129) }, SECRET);
    const longSub = await SELF.fetch(`https://example.com/v1/realtime/${city}`, {
      headers: {
        Upgrade: "websocket",
        "Sec-WebSocket-Protocol": `minya.v1, ${longSubTicket}`,
      },
    });
    expect(longSub.status).toBe(401);

    const longCourierTicket = await signTicket(
      {
        role: "customer",
        sub: "u-len",
        city,
        courierId: "c".repeat(129),
        orderId: "ord-1",
        exp: t + 60,
        sessionExp: t + 3600,
      },
      SECRET,
    );
    const longCourier = await SELF.fetch(`https://example.com/v1/realtime/${city}`, {
      headers: {
        Upgrade: "websocket",
        "Sec-WebSocket-Protocol": `minya.v1, ${longCourierTicket}`,
      },
    });
    expect(longCourier.status).toBe(401);

    // Valid ticket -> 101 + cfg frame
    const { client } = await connectWs(city, validPayload);
    const cfg = await client.nextMessage<CfgFrame>();
    expect(cfg).toEqual({
      t: "cfg",
      ivl: { busy: 5000, free: 15000, idle: 60000 },
      smp: 2000,
    });
    client.close();
  });

  it("isolates customers to their own courier, gives couriers zero courier data, and sends last point on late customer connect", async () => {
    const city = uniqueCity("iso");
    const t = nowSec();

    const { client: c1 } = await connectWs(city, {
      role: "courier",
      sub: "c-1",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    const { client: c2 } = await connectWs(city, {
      role: "courier",
      sub: "c-2",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await c1.nextMessage<CfgFrame>();
    await c2.nextMessage<CfgFrame>();

    const { client: cust1 } = await connectWs(city, {
      role: "customer",
      sub: "u-1",
      city,
      courierId: "c-1",
      orderId: "ord-1",
      exp: t + 60,
      sessionExp: t + 3600,
    });

    const ts1 = Date.now();
    c2.sendJson(makeLoc(1, ts1, 30_520_000, 31_370_000));
    c1.sendJson(makeLoc(1, ts1 + 10, 30_510_000, 31_350_000));

    // Customer 1 receives ONLY courier 1's frame
    const courFrame = await cust1.nextMessage<CourFrame>();
    expect(courFrame).toEqual({
      t: "cour",
      ts: ts1 + 10,
      p: [[0, 30_510_000, 31_350_000, 180, 60, 5]],
    });
    await cust1.expectNoMessage(200);

    // Couriers receive zero courier data
    await c1.expectNoMessage(150);
    await c2.expectNoMessage(150);

    // Late customer for courier 2 receives last known point on connect
    const { client: cust2Late } = await connectWs(city, {
      role: "customer",
      sub: "u-2",
      city,
      courierId: "c-2",
      orderId: "ord-2",
      exp: t + 60,
      sessionExp: t + 3600,
    });
    const lateFrame = await cust2Late.nextMessage<CourFrame>();
    expect(lateFrame).toEqual({
      t: "cour",
      ts: ts1,
      p: [[0, 30_520_000, 31_370_000, 180, 60, 5]],
    });

    c1.close();
    c2.close();
    cust1.close();
    cust2Late.close();
  });

  it("closes the first courier socket with 4001 on second connection and keeps courier online", async () => {
    const city = uniqueCity("dup");
    const t = nowSec();
    const payload: TicketPayload = {
      role: "courier",
      sub: "c-dup",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    };

    const { client: first } = await connectWs(city, payload);
    await first.nextMessage<CfgFrame>();
    const ts1 = Date.now();
    first.sendJson(makeLoc(1, ts1, 30_510_000));

    const { client: second } = await connectWs(city, payload);
    await second.nextMessage<CfgFrame>();

    const closeInfo = await first.waitClose();
    expect(closeInfo.code).toBe(4001);

    // Admin sees courier still online
    const { client: admin } = await connectWs(city, {
      role: "admin",
      sub: "a-1",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    const snap = await admin.nextMessage<SnapFrame>();
    expect(snap.t).toBe("snap");
    expect(snap.c).toHaveLength(1);
    expect(snap.c[0]?.[0]).toBe("c-dup");
    expect(snap.c[0]?.[8]).toBe(1);

    second.close();
    admin.close();
  });

  it("drops repeated or lower sequence number s without forwarding", async () => {
    const city = uniqueCity("seq");
    const t = nowSec();

    const { client: courier } = await connectWs(city, {
      role: "courier",
      sub: "c-seq",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await courier.nextMessage<CfgFrame>();

    const { client: cust } = await connectWs(city, {
      role: "customer",
      sub: "u-seq",
      city,
      courierId: "c-seq",
      orderId: "o-seq",
      exp: t + 60,
      sessionExp: t + 3600,
    });

    const ts = Date.now();
    courier.sendJson(makeLoc(5, ts, 30_500_000));
    expect((await cust.nextMessage<CourFrame>()).p[0]?.[1]).toBe(30_500_000);

    // Repeated s=5 and lower s=4 must be dropped
    courier.sendJson(makeLoc(5, ts + 100, 30_501_000));
    courier.sendJson(makeLoc(4, ts + 200, 30_502_000));
    await cust.expectNoMessage(200);

    // Higher s=6 is forwarded
    courier.sendJson(makeLoc(6, ts + 300, 30_503_000));
    expect((await cust.nextMessage<CourFrame>()).p[0]?.[1]).toBe(30_503_000);

    courier.close();
    cust.close();
  });

  it("rate limits: 11 immediate frames give 10 forwarded + droppedRate 1; 50 drops close with 4008", async () => {
    const city = uniqueCity("rate");
    const t = nowSec();

    const { client: courier } = await connectWs(city, {
      role: "courier",
      sub: "c-rate",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await courier.nextMessage<CfgFrame>();

    const { client: cust } = await connectWs(city, {
      role: "customer",
      sub: "u-rate",
      city,
      courierId: "c-rate",
      orderId: "o-rate",
      exp: t + 60,
      sessionExp: t + 3600,
    });

    const baseTs = Date.now();
    for (let i = 1; i <= 11; i++) {
      courier.sendJson(makeLoc(i, baseTs + i, 30_500_000 + i));
    }

    for (let i = 1; i <= 10; i++) {
      const msg = await cust.nextMessage<CourFrame>();
      expect(msg.p[0]?.[1]).toBe(30_500_000 + i);
    }
    await cust.expectNoMessage(200);

    const mResp1 = await fetchMetrics(city);
    expect(mResp1.status).toBe(200);
    const m1 = (await mResp1.json()) as MetricsResponse;
    expect(m1.droppedRate).toBe(1);

    // Send 49 more immediate frames -> total 50 drops within 60 s -> close 4008
    for (let i = 12; i <= 60; i++) {
      courier.sendJson(makeLoc(i, baseTs + i, 30_500_000 + i));
    }
    const closeInfo = await courier.waitClose();
    expect(closeInfo.code).toBe(4008);

    const mResp2 = await fetchMetrics(city);
    const m2 = (await mResp2.json()) as MetricsResponse;
    expect(m2.droppedRate).toBe(50);
    expect(m2.closes["4008"]).toBe(1);

    cust.close();
  });

  it("closes with 4002 after 10 invalid frames covering bad JSON, 21 points, >4 KB, lat out of range, non-ascending dt", async () => {
    const city = uniqueCity("inv");
    const t = nowSec();

    const { client: courier } = await connectWs(city, {
      role: "courier",
      sub: "c-inv",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await courier.nextMessage<CfgFrame>();

    const ts = Date.now();
    const p21 = Array.from({ length: 21 }, (_, i) => [i * 1000, 30_500_000, 31_350_000, 0, 50, 5]);
    const invalidFrames: string[] = [
      "{not-json",
      JSON.stringify({ t: "loc", s: 1, ts, st: "busy", p: p21 }),
      "a".repeat(4097),
      JSON.stringify({ t: "loc", s: 2, ts, st: "busy", p: [[0, 91_000_000, 31_350_000, 0, 50, 5]] }),
      JSON.stringify({
        t: "loc",
        s: 3,
        ts,
        st: "busy",
        p: [
          [2000, 30_500_000, 31_350_000, 0, 50, 5],
          [1000, 30_500_100, 31_350_100, 0, 50, 5],
        ],
      }),
      JSON.stringify({ t: "loc", s: 4, ts, st: "busy", p: [] }),
      JSON.stringify({ t: "loc", s: 5, ts, st: "busy", p: [[0, -90_000_001, 31_350_000, 0, 50, 5]] }),
      JSON.stringify({ t: "loc", s: 6, ts, st: "busy", p: [[0, 30_500_000, 180_000_001, 0, 50, 5]] }),
      JSON.stringify({ t: "loc", s: 7, ts, st: "busy", p: [[0, 30_500_000, 31_350_000, 360, 50, 5]] }),
      JSON.stringify({
        t: "loc",
        s: 8,
        ts,
        st: "busy",
        p: [
          [1000, 30_500_000, 31_350_000, 0, 50, 5],
          [1000, 30_500_100, 31_350_100, 0, 50, 5],
        ],
      }),
    ];

    for (const raw of invalidFrames) {
      courier.sendRaw(raw);
    }

    const closeInfo = await courier.waitClose();
    expect(closeInfo.code).toBe(4002);

    const mResp = await fetchMetrics(city);
    const m = (await mResp.json()) as MetricsResponse;
    expect(m.droppedInvalid).toBe(10);
    expect(m.closes["4002"]).toBe(1);
  });

  it("closes with 4003 once sessionExp has passed and forwards nothing after it", async () => {
    const city = uniqueCity("sexp");
    const t = nowSec();

    const { client: courier } = await connectWs(city, {
      role: "courier",
      sub: "c-exp",
      city,
      exp: t + 60,
      sessionExp: t + 1,
    });
    await courier.nextMessage<CfgFrame>();

    const { client: cust } = await connectWs(city, {
      role: "customer",
      sub: "u-exp",
      city,
      courierId: "c-exp",
      orderId: "o-exp",
      exp: t + 60,
      sessionExp: t + 3600,
    });

    // Wait past sessionExp (real 1.2s): alarm closes expired socket with 4003
    await new Promise((r) => setTimeout(r, 1200));

    const closeInfo = await courier.waitClose();
    expect(closeInfo.code).toBe(4003);
    await cust.expectNoMessage(250);

    // Also verify message arriving after sessionExp (before alarm fires) closes with 4003 and forwards nothing
    const t2 = nowSec();
    const { client: courier2 } = await connectWs(city, {
      role: "courier",
      sub: "c-exp-2",
      city,
      exp: t2 + 60,
      sessionExp: t2 + 300,
    });
    await courier2.nextMessage<CfgFrame>();
    const { client: cust2 } = await connectWs(city, {
      role: "customer",
      sub: "u-exp-2",
      city,
      courierId: "c-exp-2",
      orderId: "o-exp-2",
      exp: t2 + 60,
      sessionExp: t2 + 600,
    });

    const spy = vi.spyOn(Date, "now").mockReturnValue((t2 + 301) * 1000);
    courier2.sendJson(makeLoc(1, (t2 + 301) * 1000, 30_510_000));
    const closeInfo2 = await courier2.waitClose();
    expect(closeInfo2.code).toBe(4003);
    await cust2.expectNoMessage(200);
    spy.mockRestore();

    cust.close();
    cust2.close();
  });

  it("marks courier stale at 90 s (online 0 + customer lost) and removes it at 15 min (gone)", async () => {
    const city = uniqueCity("stale");
    const t0 = Date.now();
    const tSec = Math.floor(t0 / 1000);

    const { client: courier } = await connectWs(city, {
      role: "courier",
      sub: "c-stale",
      city,
      exp: tSec + 60,
      sessionExp: tSec + 3600,
    });
    await courier.nextMessage<CfgFrame>();

    const { client: cust } = await connectWs(city, {
      role: "customer",
      sub: "u-stale",
      city,
      courierId: "c-stale",
      orderId: "o-stale",
      exp: tSec + 60,
      sessionExp: tSec + 3600,
    });

    courier.sendJson(makeLoc(1, t0, 30_510_000));
    await cust.nextMessage<CourFrame>();
    const afterRecvMs = Date.now();

    const { client: admin } = await connectWs(city, {
      role: "admin",
      sub: "a-stale",
      city,
      exp: tSec + 60,
      sessionExp: tSec + 3600,
    });
    const snap = await admin.nextMessage<SnapFrame>();
    expect(snap.c).toHaveLength(1);
    expect(snap.c[0]?.[8]).toBe(1);

    const stub = env.CITY_HUB.get(env.CITY_HUB.idFromName(city));

    // Advance clock to > 90 s past lastSeenMs and fire the single DO alarm
    // lost.at must be exact lastSeenMs + 90_000 (not nowMs!)
    const staleFireAt = afterRecvMs + 95_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(staleFireAt);
    const ranStale = await runDurableObjectAlarm(stub);
    expect(ranStale).toBe(true);

    const lost = await cust.nextMessage<LostFrame>();
    expect(lost.t).toBe("lost");
    expect(lost.at).toBeGreaterThanOrEqual(t0 + 90_000);
    expect(lost.at).toBeLessThanOrEqual(afterRecvMs + 90_000);
    expect(lost.at).toBeLessThan(staleFireAt);

    // Late customer connecting while stale also receives the exact same lost.at
    const { client: lateCust } = await connectWs(city, {
      role: "customer",
      sub: "u-stale-late",
      city,
      courierId: "c-stale",
      orderId: "o-stale-late",
      exp: Math.floor(staleFireAt / 1000) + 60,
      sessionExp: Math.floor(staleFireAt / 1000) + 3600,
    });
    await lateCust.nextMessage<CourFrame>();
    const lateLost = await lateCust.nextMessage<LostFrame>();
    expect(lateLost).toEqual(lost);
    lateCust.close();

    const staleDelta = await admin.nextMessage<DeltaFrame>();
    expect(staleDelta.t).toBe("delta");
    expect(staleDelta.c).toHaveLength(1);
    expect(staleDelta.c[0]?.[0]).toBe("c-stale");
    expect(staleDelta.c[0]?.[8]).toBe(0);
    expect(staleDelta.gone).toEqual([]);

    // Advance clock to >= 15 min past lastSeenMs and fire the single DO alarm
    nowSpy.mockReturnValue(afterRecvMs + 15 * 60 * 1000);
    const ranRemove = await runDurableObjectAlarm(stub);
    expect(ranRemove).toBe(true);

    const goneDelta = await admin.nextMessage<DeltaFrame>();
    expect(goneDelta.t).toBe("delta");
    expect(goneDelta.c).toEqual([]);
    expect(goneDelta.gone).toEqual(["c-stale"]);

    nowSpy.mockRestore();
    courier.close();
    cust.close();
    admin.close();
  });

  it("admin gets snap on connect, coalesces 2 updates inside 2 s into 1 delta, and gets no delta when idle", async () => {
    const city = uniqueCity("admin");
    const t = nowSec();

    const { client: courier } = await connectWs(city, {
      role: "courier",
      sub: "c-adm",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await courier.nextMessage<CfgFrame>();

    const { client: admin } = await connectWs(city, {
      role: "admin",
      sub: "a-adm",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    const snap = await admin.nextMessage<SnapFrame>();
    expect(snap.t).toBe("snap");
    expect(snap.c).toEqual([]);

    const ts = Date.now();
    courier.sendJson(makeLoc(1, ts, 30_500_000));
    courier.sendJson(makeLoc(2, ts + 100, 30_515_000));

    // Within ~2s, admin receives ONE delta with the newest coordinates
    const delta = await admin.nextMessage<DeltaFrame>(3500);
    expect(delta.t).toBe("delta");
    expect(delta.c).toHaveLength(1);
    expect(delta.c[0]?.[0]).toBe("c-adm");
    expect(delta.c[0]?.[3]).toBe(30_515_000);
    expect(delta.gone).toEqual([]);

    // Nothing changed -> no more deltas over the next 2.3 s
    await admin.expectNoMessage(2300);

    courier.close();
    admin.close();
  });

  it("rebuilds registry from WebSocket attachments after the Durable Object is evicted", async () => {
    const city = uniqueCity("evict");
    const t = nowSec();

    const { client: courier } = await connectWs(city, {
      role: "courier",
      sub: "c-evict",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await courier.nextMessage<CfgFrame>();

    const ts = Date.now();
    courier.sendJson(makeLoc(1, ts, 30_525_000, 31_360_000));

    // Confirm hub processed frame via metrics before eviction
    const mBefore = (await (await fetchMetrics(city)).json()) as MetricsResponse;
    expect(mBefore.pointsIn).toBe(1);

    // Evict DO while hibernating WebSockets
    const stub = env.CITY_HUB.get(env.CITY_HUB.idFromName(city));
    await evictDurableObject(stub, { webSockets: "hibernate" });

    // A brand-new admin connecting wakes a fresh CityHub that rebuilds its registry from attachments
    const { client: admin } = await connectWs(city, {
      role: "admin",
      sub: "a-evict",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    const snap = await admin.nextMessage<SnapFrame>();
    expect(snap.t).toBe("snap");
    expect(snap.c).toHaveLength(1);
    expect(snap.c[0]?.[0]).toBe("c-evict");
    expect(snap.c[0]?.[3]).toBe(30_525_000);
    expect(snap.c[0]?.[4]).toBe(31_360_000);
    expect(snap.c[0]?.[8]).toBe(1);

    courier.close();
    admin.close();
  });

  it("protects GET /v1/metrics/:cityId with constant-time bearer token check", async () => {
    const city = uniqueCity("metrics");

    expect((await fetchMetrics(city, "")).status).toBe(401);
    expect((await fetchMetrics(city, "wrong-token")).status).toBe(401);

    const okResp = await fetchMetrics(city, METRICS_TOKEN);
    expect(okResp.status).toBe(200);
    const body = (await okResp.json()) as MetricsResponse;
    expect(typeof body.startedAt).toBe("number");
    expect(body.sockets).toEqual({ courier: 0, customer: 0, admin: 0 });
    expect(body.framesIn).toBe(0);
    expect(body.pointsIn).toBe(0);
    expect(body.droppedRate).toBe(0);
    expect(body.droppedInvalid).toBe(0);
  });

  it("F1: persists rate limit state across eviction and keeps attachment under 2048 bytes with 49 drops", async () => {
    const city = uniqueCity("f1-rate-hib");
    const t = nowSec();
    const courierId = "c".repeat(128);

    const { client: courier } = await connectWs(city, {
      role: "courier",
      sub: courierId,
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await courier.nextMessage<CfgFrame>();

    const { client: cust } = await connectWs(city, {
      role: "customer",
      sub: "u-f1",
      city,
      courierId,
      orderId: "o-f1",
      exp: t + 60,
      sessionExp: t + 3600,
    });

    const fixedNow = Date.now();
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(fixedNow);

    // Exhaust 10 tokens
    for (let i = 1; i <= 10; i++) {
      courier.sendJson(makeLoc(i, fixedNow + i, 30_500_000 + i));
    }
    for (let i = 1; i <= 10; i++) {
      await cust.nextMessage<CourFrame>();
    }

    // Evict DO while keeping hibernated WebSockets alive
    const stub = env.CITY_HUB.get(env.CITY_HUB.idFromName(city));
    await evictDurableObject(stub, { webSockets: "hibernate" });

    // Send 1 more frame immediately at the same timestamp -> must be dropped
    courier.sendJson(makeLoc(11, fixedNow + 11, 30_500_011));
    await cust.expectNoMessage(200);

    const m1 = (await (await fetchMetrics(city)).json()) as MetricsResponse;
    expect(m1.droppedRate).toBe(1);

    // Send 48 more immediate frames -> total 49 drops (not closed yet), check attachment byte size < 2048
    for (let i = 12; i <= 59; i++) {
      courier.sendJson(makeLoc(i, fixedNow + i, 30_500_000 + i));
    }
    await cust.expectNoMessage(200);

    const attachBytes = await runInDurableObject(stub, (_instance, state) => {
      const ws = state.getWebSockets(`courier:${courierId}`)[0]!;
      const att = ws.deserializeAttachment();
      return new TextEncoder().encode(JSON.stringify(att)).byteLength;
    });
    expect(attachBytes).toBeLessThan(2048);

    // 50th drop closes with 4008
    courier.sendJson(makeLoc(60, fixedNow + 60, 30_500_060));
    expect((await courier.waitClose()).code).toBe(4008);

    nowSpy.mockRestore();
    cust.close();
  });

  it("F2: persists courier state on disconnect across eviction (stale -> lost -> gone -> row deleted) and does zero storage writes for 20 loc frames", async () => {
    const city = uniqueCity("f2-persist");
    const t0 = Date.now();
    const tSec = Math.floor(t0 / 1000);

    const { client: courier } = await connectWs(city, {
      role: "courier",
      sub: "c-dc",
      city,
      exp: tSec + 60,
      sessionExp: tSec + 3600,
    });
    await courier.nextMessage<CfgFrame>();

    const { client: cust } = await connectWs(city, {
      role: "customer",
      sub: "u-dc",
      city,
      courierId: "c-dc",
      orderId: "o-dc",
      exp: tSec + 60,
      sessionExp: tSec + 3600,
    });

    // Send initial frame (schedules the single 90 s alarm)
    courier.sendJson(makeLoc(1, t0, 30_500_000));
    await cust.nextMessage<CourFrame>();

    const stub = env.CITY_HUB.get(env.CITY_HUB.idFromName(city));
    const countRows = (): Promise<number> =>
      runInDurableObject(stub, (_instance, state) => {
        const rows = state.storage.sql
          .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM disconnected_couriers")
          .toArray();
        return rows[0]?.cnt ?? -1;
      });

    // A short drop writes nothing, before or after the reconnect
    courier.close();
    await new Promise((r) => setTimeout(r, 100));
    expect(await countRows()).toBe(0);

    const { client: courier2 } = await connectWs(city, {
      role: "courier",
      sub: "c-dc",
      city,
      exp: tSec + 60,
      sessionExp: tSec + 3600,
    });
    await courier2.nextMessage<CfgFrame>();
    await new Promise((r) => setTimeout(r, 100));
    expect(await countRows()).toBe(0);

    // Spy on DO storage writes while sending 20 accepted location frames
    const spies: Array<{ mock: { calls: unknown[] } }> = [];
    await runInDurableObject(stub, (_instance, state) => {
      spies.push(
        vi.spyOn(state.storage, "put"),
        vi.spyOn(state.storage, "delete"),
        vi.spyOn(state.storage, "setAlarm"),
        vi.spyOn(state.storage, "deleteAlarm"),
        vi.spyOn(state.storage.sql, "exec"),
      );
    });

    // Send 20 valid frames spaced by 2 s each (within 90 s alarm, no rate limit)
    let curMs = t0 + 2_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => curMs);
    for (let i = 2; i <= 21; i++) {
      curMs = t0 + i * 2_000;
      courier2.sendJson(makeLoc(i, curMs, 30_500_000 + i));
      await cust.nextMessage<CourFrame>();
    }
    const storageWrites = spies.reduce((sum, s) => sum + s.mock.calls.length, 0);
    expect(storageWrites).toBe(0);
    nowSpy.mockRestore();
    const lastSeenMs = curMs;

    // Restore storage spies before disconnect so close writes cleanly
    vi.restoreAllMocks();
    const clockSpy = vi.spyOn(Date, "now").mockReturnValue(lastSeenMs + 1_000);

    // Courier disconnects -> last state stored once in DO SQLite
    courier2.close();
    await new Promise((r) => setTimeout(r, 100)); // close processed at lastSeen + 1 s
    expect(await countRows()).toBe(0); // inside the 10 s grace: nothing written
    clockSpy.mockReturnValue(lastSeenMs + 12_000); // past the grace
    await new Promise((r) => setTimeout(r, 1300)); // one storage tick
    expect(await countRows()).toBe(1);

    // Evict DO while customer stays hibernated
    await evictDurableObject(stub, { webSockets: "hibernate" });

    // Advance clock past 90 s -> alarm fires on woken DO -> customer gets lost, new admin sees online: 0
    clockSpy.mockReturnValue(lastSeenMs + 95_000);
    const ranStale = await runDurableObjectAlarm(stub);
    expect(ranStale).toBe(true);

    const lost = await cust.nextMessage<LostFrame>();
    expect(lost).toEqual({ t: "lost", at: lastSeenMs + 90_000 });

    const { client: admin } = await connectWs(city, {
      role: "admin",
      sub: "a-dc",
      city,
      exp: Math.floor((lastSeenMs + 95_000) / 1000) + 60,
      sessionExp: Math.floor((lastSeenMs + 95_000) / 1000) + 3600,
    });
    const snap = await admin.nextMessage<SnapFrame>();
    expect(snap.c).toHaveLength(1);
    expect(snap.c[0]?.[0]).toBe("c-dc");
    expect(snap.c[0]?.[8]).toBe(0);

    // Advance clock to 15 min -> alarm removes courier, admin gets gone, SQLite row deleted
    clockSpy.mockReturnValue(lastSeenMs + 15 * 60 * 1000);
    const ranRemove = await runDurableObjectAlarm(stub);
    expect(ranRemove).toBe(true);

    const goneDelta = await admin.nextMessage<DeltaFrame>();
    expect(goneDelta.gone).toEqual(["c-dc"]);

    await new Promise((r) => setTimeout(r, 1300)); // storage flush is batched once per second
    expect(await countRows()).toBe(0);

    clockSpy.mockRestore();
    cust.close();
    admin.close();
  }, 20_000);

  it("rule 10: close and reconnect after 2 s writes nothing to storage", async () => {
    const city = uniqueCity("r10-short");
    const t0 = Date.now();
    const tSec = Math.floor(t0 / 1000);
    const mk = () =>
      connectWs(city, { role: "courier", sub: "c-s", city, exp: tSec + 60, sessionExp: tSec + 3600 });
    const { client: c1 } = await mk();
    await c1.nextMessage<CfgFrame>();
    c1.sendJson(makeLoc(1, t0));
    const stub = env.CITY_HUB.get(env.CITY_HUB.idFromName(city));
    const writes: string[] = [];
    await runInDurableObject(stub, (_i, state) => {
      const orig = state.storage.sql.exec.bind(state.storage.sql);
      vi.spyOn(state.storage.sql, "exec").mockImplementation(((q: string, ...b: unknown[]) => {
        if (/^\s*(INSERT|DELETE|UPDATE)/i.test(q)) writes.push(q);
        return orig(q, ...b);
      }) as typeof state.storage.sql.exec);
    });
    await new Promise((r) => setTimeout(r, 100));
    const spy = vi.spyOn(Date, "now").mockReturnValue(t0);
    c1.close();
    await new Promise((r) => setTimeout(r, 100));
    spy.mockReturnValue(t0 + 2_000);
    const { client: c2 } = await mk();
    await c2.nextMessage<CfgFrame>();
    spy.mockReturnValue(t0 + 15_000);
    await new Promise((r) => setTimeout(r, 1500));
    expect(writes).toEqual([]);
    spy.mockRestore();
    c2.close();
  }, 20_000);

  it("rule 10: a courier closed by the hub with 4008 is saved after the grace period", async () => {
    const city = uniqueCity("r10-4008");
    const t0 = Date.now();
    const tSec = Math.floor(t0 / 1000);
    const { client: c } = await connectWs(city, {
      role: "courier", sub: "c-rl", city, exp: tSec + 60, sessionExp: tSec + 3600,
    });
    await c.nextMessage<CfgFrame>();
    const spy = vi.spyOn(Date, "now").mockReturnValue(t0);
    for (let i = 1; i <= 62; i++) c.sendJson(makeLoc(i, t0 + i, 30_500_000 + i));
    expect((await c.waitClose()).code).toBe(4008);
    await new Promise((r) => setTimeout(r, 200));
    spy.mockReturnValue(t0 + 12_000);
    const stub = env.CITY_HUB.get(env.CITY_HUB.idFromName(city));
    let rows = 0;
    for (let i = 0; i < 6 && rows !== 1; i++) {
      await new Promise((r) => setTimeout(r, 500));
      rows = await runInDurableObject(stub, (_i, state) =>
        state.storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM disconnected_couriers").one().n,
      );
    }
    spy.mockRestore();
    expect(rows).toBe(1);
  }, 20_000);

  it("attachment stays under 2048 bytes with 128-char ids, 64-char city and 49 spread-out drops", async () => {
    const city = "k".repeat(64);
    const t0 = Date.now();
    const tSec = Math.floor(t0 / 1000);
    const id = "c".repeat(128);
    const { client: c } = await connectWs(city, {
      role: "courier", sub: id, city, exp: tSec + 60, sessionExp: tSec + 3600,
    });
    await c.nextMessage<CfgFrame>();
    const spy = vi.spyOn(Date, "now");
    // 10 tokens, then drops spread over time
    for (let i = 1; i <= 10; i++) {
      spy.mockReturnValue(t0 + i);
      c.sendJson(makeLoc(i, t0 + i, 30_500_000 + i));
      await new Promise((r) => setTimeout(r, 10));
    }
    let drops = 0;
    for (let i = 11; drops < 49; i++) {
      spy.mockReturnValue(t0 + 10 + (i - 10) * 200); // 0.2 s apart: most frames are dropped, offsets spread over ~12 s
      c.sendJson(makeLoc(i, t0 + i, 30_500_000 + i));
      await new Promise((r) => setTimeout(r, 10));
      drops = (await (await fetchMetrics(city)).json() as MetricsResponse).droppedRate;
      if (i > 100) break;
    }
    const stub = env.CITY_HUB.get(env.CITY_HUB.idFromName(city));
    const bytes = await runInDurableObject(stub, (_i, state) =>
      new TextEncoder().encode(JSON.stringify(state.getWebSockets(`courier:${id}`)[0]!.deserializeAttachment())).byteLength,
    );
    spy.mockRestore();
    expect(drops).toBe(49);
    expect(bytes).toBeLessThan(2048);
  }, 30_000);

  it("F3: marks every rebuilt courier dirty so a hibernated admin gets a full delta after eviction", async () => {
    const city = uniqueCity("f3-dirty");
    const t = nowSec();

    const { client: c1 } = await connectWs(city, {
      role: "courier",
      sub: "c-1",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    const { client: c2 } = await connectWs(city, {
      role: "courier",
      sub: "c-2",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await c1.nextMessage<CfgFrame>();
    await c2.nextMessage<CfgFrame>();

    const ts = Date.now();
    c1.sendJson(makeLoc(1, ts, 30_501_000));
    c2.sendJson(makeLoc(1, ts, 30_502_000));

    // Wait briefly so both frames are processed, then connect admin (clears dirty after snap)
    await new Promise((r) => setTimeout(r, 100));
    const { client: admin } = await connectWs(city, {
      role: "admin",
      sub: "a-f3",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    const snap = await admin.nextMessage<SnapFrame>();
    expect(snap.c).toHaveLength(2);

    // Evict DO while couriers + admin stay hibernated
    const stub = env.CITY_HUB.get(env.CITY_HUB.idFromName(city));
    await evictDurableObject(stub, { webSockets: "hibernate" });

    // Wake DO (metrics call triggers constructor rebuild without any new loc frame)
    const mResp = await fetchMetrics(city);
    expect(mResp.status).toBe(200);

    // Surviving admin must receive a full delta containing both rebuilt couriers
    const delta = await admin.nextMessage<DeltaFrame>(3500);
    expect(delta.t).toBe("delta");
    expect(delta.c.map((entry) => entry[0]).sort()).toEqual(["c-1", "c-2"]);

    c1.close();
    c2.close();
    admin.close();
  });

  it("F11: closes customer and admin sockets with 4003 once sessionExp has passed and forwards nothing after", async () => {
    const city = uniqueCity("f11-sexp");
    const t = nowSec();

    const { client: courier } = await connectWs(city, {
      role: "courier",
      sub: "c-f11",
      city,
      exp: t + 60,
      sessionExp: t + 3600,
    });
    await courier.nextMessage<CfgFrame>();

    const { client: cust } = await connectWs(city, {
      role: "customer",
      sub: "u-f11",
      city,
      courierId: "c-f11",
      orderId: "o-f11",
      exp: t + 60,
      sessionExp: t + 300,
    });
    const { client: admin } = await connectWs(city, {
      role: "admin",
      sub: "a-f11",
      city,
      exp: t + 60,
      sessionExp: t + 300,
    });
    await admin.nextMessage<SnapFrame>();

    // Jump clock past customer & admin sessionExp (before alarm fires)
    const pastMs = (t + 301) * 1000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(pastMs);

    // Courier sends a loc frame: customer must be closed 4003 immediately without receiving cour
    courier.sendJson(makeLoc(1, pastMs, 30_510_000));
    expect((await cust.waitClose()).code).toBe(4003);
    await cust.expectNoMessage(200);

    // Admin flush fires at ~2s: admin must be closed 4003 without receiving delta
    expect((await admin.waitClose(3500)).code).toBe(4003);
    await admin.expectNoMessage(200);

    nowSpy.mockRestore();
    courier.close();
  });
});
