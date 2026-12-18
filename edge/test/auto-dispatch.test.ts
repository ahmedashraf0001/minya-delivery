import { SELF, env, runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JwkKey } from "../src/modules/identity/index.js";
import {
  Dispatcher,
  type DispatchDatabase,
  type DispatchView,
  type OfferOutcome,
  type WaitingOrderStore,
} from "../src/modules/tracking/application/dispatcher.js";
import { haversineMetres, rankCandidates, type GeoPoint } from "../src/modules/tracking/domain/dispatch-rank.js";
import { customerNotice, courierNotice } from "../src/modules/notifications/domain/notification-copy.js";
import { parseOutboxDispatch } from "../src/modules/notifications/domain/outbox-event.js";
import { NoopPushSender, runScheduledMaintenanceUseCase, type OutboxStore } from "../src/modules/notifications/index.js";
import { createOrderUseCase, executeOrderCommandUseCase } from "../src/modules/orders/application/order-commands.js";
import type { OrderRepository } from "../src/modules/orders/index.js";

const enc = new TextEncoder();
const BASE = "https://example.com";
const ORDER_ID = "50000000-0000-4000-8000-000000000101";
const FINE_ID = "70000000-0000-4000-8000-000000000001";
const CUSTOMER_ID = "30000000-0000-4000-8000-000000000012";
const CITY_ID = "10000000-0000-4000-8000-000000000001";

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------- ranking

describe("ranking couriers for an order", () => {
  const pick: GeoPoint = { lat: 30.52, lng: 31.34 };
  const at: Record<string, GeoPoint> = {
    near: { lat: 30.521, lng: 31.341 },
    mid: { lat: 30.53, lng: 31.35 },
    far: { lat: 30.55, lng: 31.38 },
  };
  const positionOf = (id: string) => at[id] ?? null;

  it("measures straight-line metres", () => {
    expect(Math.round(haversineMetres({ lat: 0, lng: 0 }, { lat: 0, lng: 1 }))).toBe(111195);
  });

  it("puts the nearest first and couriers with no known position last", () => {
    const order = rankCandidates(
      pick,
      [
        { courierId: "unknown", tried: false },
        { courierId: "far", tried: false },
        { courierId: "near", tried: false },
        { courierId: "mid", tried: false },
      ],
      positionOf,
    );
    expect(order).toEqual(["near", "mid", "far", "unknown"]);
  });

  it("puts a courier who already refused after everyone who has not, even a nearer one", () => {
    const order = rankCandidates(
      pick,
      [
        { courierId: "near", tried: true },
        { courierId: "far", tried: false },
        { courierId: "unknown", tried: false },
      ],
      positionOf,
    );
    expect(order).toEqual(["far", "unknown", "near"]);
  });

  it("starts the round again by distance when everyone has refused", () => {
    const order = rankCandidates(
      pick,
      [
        { courierId: "far", tried: true },
        { courierId: "near", tried: true },
      ],
      positionOf,
    );
    expect(order).toEqual(["near", "far"]);
  });

  it("without a pick point keeps the id order", () => {
    expect(rankCandidates(null, [{ courierId: "b", tried: false }, { courierId: "a", tried: false }], positionOf)).toEqual(["a", "b"]);
  });
});

// ---------------------------------------------------------------- the loop

function memoryStore(initial: string[]): WaitingOrderStore & { ids: string[] } {
  const ids = [...initial];
  return {
    ids,
    list: () => [...ids],
    add: (more) => ids.push(...more.filter((id) => !ids.includes(id))),
    remove: (id) => {
      const i = ids.indexOf(id);
      if (i >= 0) ids.splice(i, 1);
    },
  };
}

function view(over: Partial<DispatchView> = {}): DispatchView {
  return {
    orderId: ORDER_ID,
    state: "approved",
    auto: true,
    approvedAtMs: 1_000_000,
    giveUpSeconds: 600,
    pick: { lat: 30.52, lng: 31.34 },
    couriers: [
      { courierId: "far", tried: false },
      { courierId: "near", tried: false },
    ],
    ...over,
  };
}

function fakeDb(v: DispatchView | null, outcomes: Record<string, OfferOutcome> = {}) {
  const calls: string[] = [];
  const db: DispatchDatabase = {
    expireOffers: vi.fn(async () => {
      calls.push("expire");
      return 0;
    }),
    candidates: vi.fn(async () => v),
    offer: vi.fn(async (_order: string, courier: string) => {
      calls.push(`offer:${courier}`);
      return outcomes[courier] ?? "offered";
    }),
    giveUp: vi.fn(async () => {
      calls.push("give_up");
      return true;
    }),
  };
  return { db, calls };
}

const positions = (id: string): GeoPoint | null =>
  id === "near" ? { lat: 30.5201, lng: 31.3401 } : id === "far" ? { lat: 30.56, lng: 31.39 } : null;

describe("the dispatch loop", () => {
  it("expires stale offers first, then offers the order to the nearest courier", async () => {
    const { db, calls } = fakeDb(view());
    const store = memoryStore([ORDER_ID]);
    const result = await new Dispatcher(db, store, positions).tick(1_000_000 + 5_000);
    expect(calls).toEqual(["expire", "offer:near"]);
    expect(result).toMatchObject({ offered: 1, waiting: 1 });
  });

  it("tries the next courier when one turned busy meanwhile", async () => {
    const { db, calls } = fakeDb(view(), { near: "courier_unavailable" });
    await new Dispatcher(db, memoryStore([ORDER_ID]), positions).tick(1_000_000);
    expect(calls).toEqual(["expire", "offer:near", "offer:far"]);
  });

  it("gives up when the time is up, and forgets the order", async () => {
    const { db, calls } = fakeDb(view());
    const store = memoryStore([ORDER_ID]);
    const result = await new Dispatcher(db, store, positions).tick(1_000_000 + 600_000);
    expect(calls).toEqual(["expire", "give_up"]);
    expect(result.gaveUp).toBe(1);
    expect(store.ids).toEqual([]);
  });

  it("does not give up a second before the time", async () => {
    const { db, calls } = fakeDb(view());
    await new Dispatcher(db, memoryStore([ORDER_ID]), positions).tick(1_000_000 + 599_000);
    expect(calls).not.toContain("give_up");
  });

  it("waits while an offer is open and keeps the order", async () => {
    const { db, calls } = fakeDb(view({ state: "offered" }));
    const store = memoryStore([ORDER_ID]);
    await new Dispatcher(db, store, positions).tick(1_000_000 + 900_000);
    expect(calls).toEqual(["expire"]);
    expect(store.ids).toEqual([ORDER_ID]);
  });

  it("drops an order that was accepted, cancelled, unknown or not automatic", async () => {
    for (const v of [view({ state: "accepted" }), view({ state: "cancelled" }), null, view({ auto: false })]) {
      const { db } = fakeDb(v);
      const store = memoryStore([ORDER_ID]);
      const result = await new Dispatcher(db, store, positions).tick(1_000_000);
      expect(result.dropped).toBe(1);
      expect(store.ids).toEqual([]);
    }
  });

  it("with no free courier keeps waiting", async () => {
    const { db, calls } = fakeDb(view({ couriers: [] }));
    const store = memoryStore([ORDER_ID]);
    await new Dispatcher(db, store, positions).tick(1_000_000);
    expect(calls).toEqual(["expire"]);
    expect(store.ids).toEqual([ORDER_ID]);
  });
});

describe("the city hub runs the loop on its alarm", () => {
  it("offers a handed-over order to the courier the database lists", async () => {
    const sent: { fn: string; body: Record<string, unknown>; auth: string | null }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const fn = /\/rest\/v1\/rpc\/([a-z_]+)$/.exec(String(input))?.[1] ?? "?";
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      sent.push({ fn, body, auth: new Headers(init?.headers).get("Authorization") });
      const answer =
        fn === "expire_offers"
          ? 0
          : fn === "dispatch_candidates"
            ? {
                order_id: ORDER_ID,
                state: "approved",
                auto: true,
                approved_at: new Date().toISOString(),
                give_up_seconds: 600,
                pick: { lat: 30.52, lng: 31.34 },
                couriers: [{ courier_id: "30000000-0000-4000-8000-000000000021", tried: false }],
              }
            : { id: ORDER_ID, state: "offered" };
      return new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const stub = env.CITY_HUB.get(env.CITY_HUB.idFromName(`dispatch-${Date.now()}`)) as unknown as DurableObjectStub & {
      dispatchOrders(ids: string[]): Promise<{ waiting: number }>;
    };
    expect(await stub.dispatchOrders([ORDER_ID])).toEqual({ waiting: 1 });
    // The alarm is due at once; it may already have run by itself.
    await runDurableObjectAlarm(stub);
    for (let i = 0; i < 50 && !sent.some((s) => s.fn === "system_offer"); i++) await new Promise((r) => setTimeout(r, 20));
    expect(sent.map((s) => s.fn).slice(0, 3)).toEqual(["expire_offers", "dispatch_candidates", "system_offer"]);
    // Right after the offer the outbox goes out, so the courier sees it within its 45 seconds.
    for (let i = 0; i < 50 && sent.length < 4; i++) await new Promise((r) => setTimeout(r, 20));
    expect(sent.length).toBeGreaterThan(3);
    expect(sent[2]!.body).toEqual({ p_order_id: ORDER_ID, p_courier_id: "30000000-0000-4000-8000-000000000021" });
    expect(sent[2]!.auth).toBe("Bearer test-service-role-key");
  });
});

// ---------------------------------------------------------------- orders tell the hub

describe("orders that wait for a courier are handed to the hub", () => {
  const actor = { userId: CUSTOMER_ID, accessToken: "t" };
  const deps = (answer: unknown) => {
    const dispatchOrder = vi.fn();
    const repo = {
      createOrder: vi.fn(async () => answer),
      executeOrderCommand: vi.fn(async () => answer),
    } as unknown as OrderRepository;
    return {
      dispatchOrder,
      deps: {
        repo,
        rateLimiter: { checkLimit: async () => true },
        outboxTrigger: { triggerAfterCommand: () => {} },
        dispatchTrigger: { dispatchOrder },
      },
    };
  };
  const input = { city_id: CITY_ID, address_id: CITY_ID, request_text: "x", budget_piastres: 100, payment_method: "cash" as const };

  it("a new order approved by the system", async () => {
    const { deps: d, dispatchOrder } = deps({ id: ORDER_ID, state: "approved", city_id: CITY_ID });
    await createOrderUseCase(actor, ORDER_ID, input, d);
    expect(dispatchOrder).toHaveBeenCalledWith(CITY_ID, ORDER_ID);
  });

  it("not an order waiting for the office", async () => {
    const { deps: d, dispatchOrder } = deps({ id: ORDER_ID, state: "submitted" });
    await createOrderUseCase(actor, ORDER_ID, input, d);
    expect(dispatchOrder).not.toHaveBeenCalled();
  });

  it("an order sent back to approved by a command", async () => {
    const { deps: d, dispatchOrder } = deps({ id: ORDER_ID, state: "approved", city_id: CITY_ID });
    await executeOrderCommandUseCase(actor, ORDER_ID, ORDER_ID, { action: "reassign", expected_version: 4 }, d);
    expect(dispatchOrder).toHaveBeenCalledWith(CITY_ID, ORDER_ID);
  });
});

describe("the minute job hands waiting orders to their hubs", () => {
  it("groups them by city", async () => {
    const store: OutboxStore = {
      claimOutbox: vi.fn(async () => []),
      markDelivered: vi.fn(async () => 0),
      failOutbox: vi.fn(async () => 0),
      expireOffers: vi.fn(async () => 0),
    };
    const handToHub = vi.fn(async () => {});
    const res = await runScheduledMaintenanceUseCase({
      store,
      publisher: { publishEvent: vi.fn(async () => {}) },
      pushSender: new NoopPushSender(),
      autoDispatch: {
        pendingAutoOrders: async () => [
          { orderId: "o1", cityId: "c1" },
          { orderId: "o2", cityId: "c2" },
          { orderId: "o3", cityId: "c1" },
        ],
        handToHub,
      },
    });
    expect(handToHub.mock.calls).toEqual([
      ["c1", ["o1", "o3"]],
      ["c2", ["o2"]],
    ]);
    expect(res.handedToHubs).toBe(3);
  });
});

// ---------------------------------------------------------------- notices

describe("notices for the new steps", () => {
  it("the customer hears when nobody took the order", () => {
    expect(customerNotice("give_up", "system")?.title).toBe("مفيش مندوب فاضي دلوقتي");
    expect(customerNotice("auto_approve", "system")).toBeNull();
  });

  it("a fine is announced to the customer whoever cancelled, and the courier is told to collect it", () => {
    expect(customerNotice("cancel", "customer", 1500)?.body).toContain("15 جنيه");
    expect(customerNotice("reject_price", "courier", 1500)?.title).toBe("عليك غرامة إلغاء");
    expect(courierNotice("reject_price", "customer", true, 1500)?.body).toContain("حصّل 15 جنيه");
    expect(courierNotice("reject_price", "customer", true)?.title).toBe("الزبون رفض السعر");
  });

  it("an answer the courier recorded from the phone is confirmed to the customer", () => {
    expect(customerNotice("approve_price", "courier")?.title).toBe("المندوب سجّل موافقتك على السعر");
    expect(customerNotice("approve_price", "customer")).toBeNull();
    expect(customerNotice("reject_price", "customer")).toBeNull();
  });

  it("the outbox row carries the fine", () => {
    const dispatch = parseOutboxDispatch({
      id: "r1",
      city_id: CITY_ID,
      order_id: ORDER_ID,
      event_id: "e1",
      topic: "order.changed",
      attempts: 0,
      payload: {
        event_id: "e1",
        order_id: ORDER_ID,
        city_id: CITY_ID,
        action: "reject_price",
        version: 7,
        actor_role: "customer",
        actor_id: CUSTOMER_ID,
        customer_id: CUSTOMER_ID,
        courier_id: "c9",
        fine_piastres: 1500,
      },
    });
    expect(dispatch?.finePiastres).toBe(1500);
    expect(dispatch?.courierIds).toEqual(["c9"]);
  });
});

// ---------------------------------------------------------------- routes

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const b64urlJson = (obj: unknown) => b64url(enc.encode(JSON.stringify(obj)));
let keyPair: { privateKey: CryptoKey; jwk: JwkKey } | null = null;

async function identity(sub: string) {
  if (!keyPair) {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const pub = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JwkKey;
    keyPair = {
      privateKey: pair.privateKey,
      jwk: { kty: "EC", crv: "P-256", x: pub.x, y: pub.y, kid: "kid-dispatch", alg: "ES256", use: "sig" },
    };
  }
  const now = Math.floor(Date.now() / 1000);
  const input = `${b64urlJson({ alg: "ES256", typ: "JWT", kid: "kid-dispatch" })}.${b64urlJson({
    sub,
    iss: "https://supabase.test/auth/v1",
    aud: "authenticated",
    role: "authenticated",
    exp: now + 600,
  })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keyPair.privateKey, enc.encode(input));
  return { jwk: keyPair.jwk, token: `${input}.${b64url(new Uint8Array(sig))}` };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function mockDatabase(answers: Record<string, unknown | (() => Response)>) {
  const { jwk, token } = await identity(crypto.randomUUID());
  const sent: { fn: string; body: Record<string, unknown>; headers: Headers }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/.well-known/jwks.json")) return json({ keys: [jwk] });
    const rpc = /\/rest\/v1\/rpc\/([a-z_]+)$/.exec(url)?.[1];
    if (rpc && rpc in answers) {
      sent.push({ fn: rpc, body: JSON.parse(String(init?.body)) as Record<string, unknown>, headers: new Headers(init?.headers) });
      const answer = answers[rpc];
      return typeof answer === "function" ? (answer as () => Response)() : json(answer);
    }
    throw new Error(`unexpected ${url}`);
  });
  const send = (method: string, path: string, body?: unknown) =>
    SELF.fetch(`${BASE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { token, sent, send };
}

const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

describe("fines and blocking routes", () => {
  const routes: [string, string][] = [
    ["GET", "/v1/me/fines"],
    ["GET", "/v1/courier/fines"],
    ["POST", `/v1/courier/orders/${ORDER_ID}/fine`],
    ["GET", "/v1/admin/fines"],
    ["POST", `/v1/admin/fines/${FINE_ID}`],
    ["POST", `/v1/admin/customers/${CUSTOMER_ID}/block`],
  ];

  it("answers 401 without a token and 405 for the wrong method", async () => {
    for (const [method, path] of routes) {
      expect((await SELF.fetch(`${BASE}${path}`, { method })).status, `${method} ${path}`).toBe(401);
    }
    const { send } = await mockDatabase({});
    for (const [method, path] of routes) {
      const wrong = method === "GET" ? "POST" : "GET";
      expect((await send(wrong, path)).status, `${wrong} ${path}`).toBe(405);
    }
  });

  it("customer and courier reads call their functions with the person's token", async () => {
    const { send, sent, token } = await mockDatabase({ my_fines: { due: [] }, courier_fines: { due: [] } });
    expect(await (await send("GET", "/v1/me/fines")).json()).toEqual({ due: [] });
    expect((await send("GET", "/v1/courier/fines")).status).toBe(200);
    expect(sent.map((s) => s.fn)).toEqual(["my_fines", "courier_fines"]);
    expect(sent[0]!.headers.get("Authorization")).toBe(`Bearer ${token}`);
  });

  it("the courier collects with an empty body; anything else is refused", async () => {
    const { send, sent } = await mockDatabase({
      courier_collect_fine: () => json({ code: "PT422", message: "guard_failed:fine_not_due", details: null, hint: null }, 422),
    });
    const bad = await send("POST", `/v1/courier/orders/${ORDER_ID}/fine`, { amount: 5 });
    expect(bad.status).toBe(400);
    expect((await send("POST", "/v1/courier/orders/not-an-id/fine", {})).status).toBe(400);
    expect(sent).toHaveLength(0);
    const refused = await send("POST", `/v1/courier/orders/${ORDER_ID}/fine`, {});
    expect(refused.status).toBe(422);
    expect(await errorCode(refused)).toBe("guard_failed:fine_not_due");
    expect(sent[0]!.body).toEqual({ p_order_id: ORDER_ID });
  });

  it("the office lists due fines by default and the status asked for", async () => {
    const { send, sent } = await mockDatabase({ admin_fines: { fines: [] } });
    expect((await send("GET", "/v1/admin/fines")).status).toBe(200);
    expect((await send("GET", "/v1/admin/fines?status=all")).status).toBe(200);
    const bad = await send("GET", "/v1/admin/fines?status=late");
    expect(bad.status).toBe(400);
    expect(await errorCode(bad)).toBe("invalid_payload:status");
    expect(sent.map((s) => s.body)).toEqual([{ p_status: "due" }, { p_status: "all" }]);
  });

  it("the office settles a fine paid or forgiven, nothing else", async () => {
    const { send, sent } = await mockDatabase({ admin_settle_fine: { id: FINE_ID, status: "forgiven" } });
    expect((await send("POST", `/v1/admin/fines/${FINE_ID}`, { status: "forgiven" })).status).toBe(200);
    const bad = await send("POST", `/v1/admin/fines/${FINE_ID}`, { status: "due" });
    expect(bad.status).toBe(400);
    expect(await errorCode(bad)).toBe("invalid_payload:status");
    expect((await send("POST", "/v1/admin/fines/nope", { status: "paid" })).status).toBe(404);
    expect(sent.map((s) => s.body)).toEqual([{ p_fine_id: FINE_ID, p_status: "forgiven" }]);
  });

  it("the office blocks with a boolean; the database's refusal passes through", async () => {
    const { send, sent } = await mockDatabase({
      admin_block_customer: () => json({ code: "PT404", message: "not_found", details: null, hint: null }, 404),
    });
    const bad = await send("POST", `/v1/admin/customers/${CUSTOMER_ID}/block`, { blocked: "yes" });
    expect(bad.status).toBe(400);
    expect(await errorCode(bad)).toBe("invalid_payload:blocked");
    expect((await send("POST", `/v1/admin/customers/${CUSTOMER_ID}/block`, { blocked: true })).status).toBe(404);
    expect(sent[0]!.body).toEqual({ p_customer_id: CUSTOMER_ID, p_blocked: true });
  });

  it("reject_price goes through the commands route with by=phone", async () => {
    const { token, sent } = await mockDatabase({ order_command: { id: ORDER_ID, state: "cancelled", city_id: CITY_ID } });
    const res = await SELF.fetch(`${BASE}/v1/orders/${ORDER_ID}/commands`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({ action: "reject_price", expected_version: 6, payload: { by: "phone" } }),
    });
    expect(res.status).toBe(200);
    expect(sent[0]!.body).toMatchObject({ p_action: "reject_price", p_payload: { by: "phone" } });
  });
});
