import { SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JwkKey } from "../src/modules/identity/index.js";

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const b64urlJson = (obj: unknown) => b64url(enc.encode(JSON.stringify(obj)));

let keyPair: { privateKey: CryptoKey; jwk: JwkKey } | null = null;

async function identity(sub: string) {
  if (!keyPair) {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const pub = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JwkKey;
    keyPair = {
      privateKey: pair.privateKey,
      jwk: { kty: "EC", crv: "P-256", x: pub.x, y: pub.y, kid: "kid-reports", alg: "ES256", use: "sig" },
    };
  }
  const now = Math.floor(Date.now() / 1000);
  const input = `${b64urlJson({ alg: "ES256", typ: "JWT", kid: "kid-reports" })}.${b64urlJson({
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

afterEach(() => {
  vi.restoreAllMocks();
});

const ORDER_ID = "50000000-0000-4000-8000-000000000077";
const SHOP_ID = "60000000-0000-4000-8000-000000000001";
const OTHER_SHOP_ID = "60000000-0000-4000-8000-000000000002";
const BASE = "https://example.com";

/** Answers the keys and the one function asked for; remembers what the database was sent. */
async function mockDatabase(answers: Record<string, unknown | (() => Response)>) {
  const { jwk, token } = await identity(crypto.randomUUID());
  const sent: { fn: string; body: Record<string, unknown>; headers: Headers }[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/.well-known/jwks.json")) return json({ keys: [jwk] });
    const rpc = /\/rest\/v1\/rpc\/([a-z_]+)$/.exec(url)?.[1];
    if (rpc && rpc in answers) {
      sent.push({ fn: rpc, body: JSON.parse(String(init?.body)) as Record<string, unknown>, headers: new Headers(init?.headers) });
      const answer = answers[rpc];
      return typeof answer === "function" ? (answer as () => Response)() : json(answer);
    }
    if (url.endsWith("/storage/v1/object/sign/order-photos")) {
      sent.push({ fn: "sign", body: JSON.parse(String(init?.body)) as Record<string, unknown>, headers: new Headers(init?.headers) });
      return json([
        { path: `orders/${ORDER_ID}/a.jpg`, signedURL: `/object/sign/order-photos/orders/${ORDER_ID}/a.jpg?token=t1`, error: null },
        { path: `orders/${ORDER_ID}/gone.jpg`, signedURL: null, error: "not found" },
      ]);
    }
    throw new Error(`unexpected ${url}`);
  });
  const get = (path: string) => SELF.fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const send = (method: string, path: string, body?: unknown) =>
    SELF.fetch(`${BASE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { token, sent, spy, get, send };
}

describe("dashboard sections: who may ask", () => {
  const routes: [string, string][] = [
    ["GET", "/v1/admin/orders"],
    ["GET", `/v1/admin/orders/${ORDER_ID}/timeline`],
    ["GET", "/v1/admin/couriers/stats"],
    ["GET", "/v1/admin/shops"],
    ["PATCH", `/v1/admin/shops/${SHOP_ID}`],
    ["POST", `/v1/admin/shops/${SHOP_ID}/merge`],
    ["GET", "/v1/admin/numbers"],
  ];

  it("answers 401 without a token on every route", async () => {
    for (const [method, path] of routes) {
      const res = await SELF.fetch(`${BASE}${path}`, { method });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("answers 405 for the wrong method on every route", async () => {
    const { send } = await mockDatabase({});
    for (const [method, path] of routes) {
      const wrong = method === "GET" ? "POST" : "GET";
      const res = await send(wrong, path);
      expect(res.status, `${wrong} ${path}`).toBe(405);
    }
  });

  it("passes the database's refusal of a non-admin on as 403", async () => {
    const { get } = await mockDatabase({
      admin_orders: () => json({ code: "PT403", message: "transition_not_allowed", details: null, hint: null }, 403),
    });
    const res = await get("/v1/admin/orders");
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("transition_not_allowed");
  });

  it("answers 503 with Retry-After when the database does not answer in time", async () => {
    const { get } = await mockDatabase({
      admin_numbers: () => {
        throw new DOMException("timed out", "TimeoutError");
      },
    });
    const res = await get("/v1/admin/numbers");
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("2");
  });
});

describe("GET /v1/admin/orders", () => {
  it("asks for today, all states and 50 rows when nothing is said, with the person's own token", async () => {
    const { get, sent, token } = await mockDatabase({ admin_orders: { counts: {}, orders: [], next_before: null } });
    const res = await get("/v1/admin/orders");
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toEqual({ p_period: "today", p_state: "all", p_q: null, p_before: null, p_limit: 50 });
    expect(sent[0]!.headers.get("Authorization")).toBe(`Bearer ${token}`);
    expect(sent[0]!.headers.get("Accept-Profile")).toBe("api");
  });

  it("maps every query parameter", async () => {
    const { get, sent } = await mockDatabase({ admin_orders: { counts: {}, orders: [], next_before: null } });
    const before = "2026-12-18T10:00:00.123456Z";
    const res = await get(
      `/v1/admin/orders?period=week&state=cancelled&q=${encodeURIComponent(" كريم ")}&before=${encodeURIComponent(before)}&limit=20`,
    );
    expect(res.status).toBe(200);
    expect(sent[0]!.body).toEqual({ p_period: "week", p_state: "cancelled", p_q: "كريم", p_before: before, p_limit: 20 });
  });

  it("refuses what the contract refuses, without asking the database", async () => {
    const { get, sent } = await mockDatabase({ admin_orders: {} });
    const cases: [string, string][] = [
      ["period=year", "invalid_payload:period"],
      ["state=sideways", "invalid_payload:state"],
      ["limit=0", "invalid_payload:limit"],
      ["limit=101", "invalid_payload:limit"],
      ["limit=ten", "invalid_payload:limit"],
      ["before=yesterday", "invalid_payload:before"],
      [`q=${"x".repeat(81)}`, "invalid_payload:q"],
      ["page=2", "invalid_payload:query"],
      ["period=today&period=week", "invalid_payload:query"],
    ];
    for (const [query, code] of cases) {
      const res = await get(`/v1/admin/orders?${query}`);
      expect(res.status, query).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code, query).toBe(code);
    }
    expect(sent).toHaveLength(0);
  });

  it("answers what the database built", async () => {
    const doc = { counts: { all: 1 }, orders: [{ id: ORDER_ID, code: "50000000" }], next_before: null };
    const { get } = await mockDatabase({ admin_orders: doc });
    expect(await (await get("/v1/admin/orders")).json()).toEqual(doc);
  });
});

describe("GET /v1/admin/orders/:id/timeline", () => {
  const document = {
    order: { id: ORDER_ID },
    events: [],
    shop: null,
    photos: [
      { kind: "request", path: `orders/${ORDER_ID}/a.jpg` },
      { kind: "receipt", path: `orders/${ORDER_ID}/gone.jpg` },
    ],
  };

  it("hands out signed links for one hour and never the storage path", async () => {
    const { get, sent } = await mockDatabase({ admin_order_timeline: document });
    const res = await get(`/v1/admin/orders/${ORDER_ID}/timeline`);
    expect(res.status).toBe(200);
    expect(sent[0]).toMatchObject({ fn: "admin_order_timeline", body: { p_order_id: ORDER_ID } });
    const signing = sent.find((s) => s.fn === "sign")!;
    expect(signing.body.expiresIn).toBe(3600);
    expect(signing.headers.get("Authorization")).toBe("Bearer test-service-role-key");
    const text = await res.text();
    expect(text).not.toContain("\"path\"");
    const body = JSON.parse(text) as { photos: { kind: string; url: string }[] };
    expect(body.photos).toEqual([
      { kind: "request", url: `https://supabase.test/storage/v1/object/sign/order-photos/orders/${ORDER_ID}/a.jpg?token=t1` },
    ]);
  });

  it("does not call storage when there are no photos", async () => {
    const { get, sent } = await mockDatabase({ admin_order_timeline: { ...document, photos: [] } });
    const res = await get(`/v1/admin/orders/${ORDER_ID}/timeline`);
    expect(((await res.json()) as { photos: unknown[] }).photos).toEqual([]);
    expect(sent.some((s) => s.fn === "sign")).toBe(false);
  });

  it("answers 404 for an id that is not an id, and for the database's not_found", async () => {
    const { get, sent } = await mockDatabase({
      admin_order_timeline: () => json({ code: "PT404", message: "not_found", details: null, hint: null }, 404),
    });
    expect((await get("/v1/admin/orders/not-a-uuid/timeline")).status).toBe(404);
    expect(sent).toHaveLength(0);
    expect((await get(`/v1/admin/orders/${ORDER_ID}/timeline`)).status).toBe(404);
  });
});

describe("GET /v1/admin/couriers/stats and /v1/admin/numbers", () => {
  it("couriers stats: today by default, the period when given, 400 for the unknown", async () => {
    const { get, sent } = await mockDatabase({ admin_courier_stats: { summary: {}, couriers: [] } });
    expect((await get("/v1/admin/couriers/stats")).status).toBe(200);
    expect((await get("/v1/admin/couriers/stats?period=quarter")).status).toBe(200);
    expect(sent.map((s) => s.body)).toEqual([{ p_period: "today" }, { p_period: "quarter" }]);
    expect((await get("/v1/admin/couriers/stats?period=decade")).status).toBe(400);
  });

  it("numbers: the week by default, no today, nothing unknown", async () => {
    const { get, sent } = await mockDatabase({ admin_numbers: { totals: {} } });
    expect((await get("/v1/admin/numbers")).status).toBe(200);
    expect((await get("/v1/admin/numbers?period=month")).status).toBe(200);
    expect(sent.map((s) => s.body)).toEqual([{ p_period: "week" }, { p_period: "month" }]);
    const today = await get("/v1/admin/numbers?period=today");
    expect(today.status).toBe(400);
    expect(((await today.json()) as { error: { code: string } }).error.code).toBe("invalid_payload:period");
  });
});

describe("shops", () => {
  it("GET lists with the filter and the search", async () => {
    const { get, sent } = await mockDatabase({ admin_shops: { counts: {}, shops: [] } });
    expect((await get("/v1/admin/shops")).status).toBe(200);
    expect((await get(`/v1/admin/shops?filter=new&q=${encodeURIComponent("الهدى")}`)).status).toBe(200);
    expect(sent.map((s) => s.body)).toEqual([
      { p_filter: "all", p_q: null },
      { p_filter: "new", p_q: "الهدى" },
    ]);
    const bad = await get("/v1/admin/shops?filter=everything");
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe("invalid_payload:filter");
  });

  it("PATCH sends only what was given, the rest as null", async () => {
    const { send, sent } = await mockDatabase({ admin_update_shop: { id: SHOP_ID } });
    const res = await send("PATCH", `/v1/admin/shops/${SHOP_ID}`, { name: " فرن الأمل ", lat: 30.5, lng: 31.34, confirmed: true });
    expect(res.status).toBe(200);
    expect(sent[0]!.body).toEqual({
      p_shop_id: SHOP_ID, p_name: "فرن الأمل", p_category: null, p_lat: 30.5, p_lng: 31.34, p_confirmed: true, p_active: null,
    });
    await send("PATCH", `/v1/admin/shops/${SHOP_ID}`, { active: false });
    expect(sent[1]!.body).toMatchObject({ p_active: false, p_name: null, p_lat: null, p_lng: null });
  });

  it("PATCH refuses an empty body, a half point, an unknown key and odd values", async () => {
    const { send, sent } = await mockDatabase({ admin_update_shop: { id: SHOP_ID } });
    const bodies: unknown[] = [
      {},
      null,
      { lat: 30.5 },
      { lng: 31.3 },
      { name: "x" },
      { category: "casino" },
      { confirmed: "yes" },
      { lat: 120, lng: 31 },
      { name: "فرن", point: [1, 2] },
    ];
    for (const body of bodies) {
      const res = await send("PATCH", `/v1/admin/shops/${SHOP_ID}`, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await send("PATCH", "/v1/admin/shops/not-a-uuid", { active: false })).status).toBe(404);
    expect(sent).toHaveLength(0);
  });

  it("PATCH maps a move outside the city and another city's shop", async () => {
    const { send } = await mockDatabase({
      admin_update_shop: () => json({ code: "PT422", message: "guard_failed:outside_city", details: null, hint: null }, 422),
    });
    const res = await send("PATCH", `/v1/admin/shops/${SHOP_ID}`, { lat: 10, lng: 10 });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("guard_failed:outside_city");
  });

  it("POST merge sends both ids and checks the body", async () => {
    const { send, sent } = await mockDatabase({ admin_merge_shop: { id: OTHER_SHOP_ID } });
    const res = await send("POST", `/v1/admin/shops/${SHOP_ID}/merge`, { into: OTHER_SHOP_ID });
    expect(res.status).toBe(200);
    expect(sent[0]!.body).toEqual({ p_shop_id: SHOP_ID, p_into: OTHER_SHOP_ID });
    for (const body of [{}, { into: "nope" }, { into: OTHER_SHOP_ID, extra: 1 }, null]) {
      const bad = await send("POST", `/v1/admin/shops/${SHOP_ID}/merge`, body);
      expect(bad.status, JSON.stringify(body)).toBe(400);
    }
    expect(sent).toHaveLength(1);
  });

  it("POST merge maps the database's 400 for a shop into itself", async () => {
    const { send } = await mockDatabase({
      admin_merge_shop: () => json({ code: "PT400", message: "invalid_payload:into", details: null, hint: null }, 400),
    });
    const res = await send("POST", `/v1/admin/shops/${SHOP_ID}/merge`, { into: SHOP_ID });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("invalid_payload:into");
  });
});
