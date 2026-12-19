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
      jwk: { kty: "EC", crv: "P-256", x: pub.x, y: pub.y, kid: "kid-courier-flow", alg: "ES256", use: "sig" },
    };
  }
  const now = Math.floor(Date.now() / 1000);
  const input = `${b64urlJson({ alg: "ES256", typ: "JWT", kid: "kid-courier-flow" })}.${b64urlJson({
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


import { customerNotice, courierNotice } from "../src/modules/notifications/domain/notification-copy.js";
import { parseOutboxDispatch } from "../src/modules/notifications/domain/outbox-event.js";

const FLAG_ID = "70000000-0000-4000-8000-000000000001";

function outboxRow(payload: Record<string, unknown>) {
  return {
    id: "80000000-0000-4000-8000-000000000001",
    city_id: "10000000-0000-4000-8000-000000000001",
    order_id: ORDER_ID,
    event_id: "90000000-0000-4000-8000-000000000001",
    topic: "order.changed",
    attempts: 0,
    payload: {
      event_id: "90000000-0000-4000-8000-000000000001",
      order_id: ORDER_ID,
      city_id: "10000000-0000-4000-8000-000000000001",
      version: 5,
      customer_id: "30000000-0000-4000-8000-000000000011",
      actor_role: "courier",
      ...payload,
    },
  };
}

describe("what the customer reads about the courier's flow", () => {
  it("shows the whole amount when the price is entered", () => {
    const dispatch = parseOutboxDispatch(
      outboxRow({ action: "enter_price", quoted_price_piastres: 18500, delivery_fee_piastres: 3000 }),
    )!;
    expect(dispatch.amounts).toEqual({ quotedPiastres: 18500, deliveryFeePiastres: 3000 });
    expect(customerNotice("enter_price", "courier", undefined, { amounts: dispatch.amounts! })?.title).toBe(
      "السعر 185 ج + 30 توصيل = 215 ج",
    );
  });

  it("falls back to the plain price words without amounts", () => {
    expect(customerNotice("enter_price", "courier")?.title).toBe("السعر محتاج موافقتك");
  });

  it("tells the customer the drop point moved, and what to do when not received", () => {
    expect(customerNotice("move_drop", "courier")?.title).toBe("المندوب عدّل مكان التسليم");
    expect(customerNotice("mark_delivered", "courier")).toEqual({ title: "طلبك اتسلّم", body: "لو مستلمتش بلّغنا." });
  });

  it("tells the customer when the courier closes an order the shop cannot fill", () => {
    expect(customerNotice("close_unavailable", "courier")?.title).toBe("الطلب مش متاح دلوقتي");
  });

  it("says the customer did not answer, not that they refused", () => {
    expect(customerNotice("reject_price", "courier", undefined, { by: "no_answer" })?.body).toContain("ومردّتش");
    expect(customerNotice("reject_price", "courier", undefined, { by: "phone" })?.body).toContain("رفضت");
  });

  it("stays quiet for the flags and the shop choice", () => {
    expect(customerNotice("report_problem", "courier")).toBeNull();
    expect(customerNotice("set_purchase_shop", "courier")).toBeNull();
    expect(customerNotice("report_not_received", "customer")).toBeNull();
    expect(courierNotice("report_problem", "courier", true)).toBeNull();
  });

  it("carries how a price answer was recorded", () => {
    expect(parseOutboxDispatch(outboxRow({ action: "reject_price", by: "no_answer" }))?.by).toBe("no_answer");
    expect(parseOutboxDispatch(outboxRow({ action: "report_problem", by: null, flag_kind: "other" }))?.by).toBeUndefined();
  });
});

describe("POST /v1/orders/:id/not-received", () => {
  it("answers 401 without a token and 405 for another method", async () => {
    expect((await SELF.fetch(`${BASE}/v1/orders/${ORDER_ID}/not-received`, { method: "POST" })).status).toBe(401);
    const { get } = await mockDatabase({});
    expect((await get(`/v1/orders/${ORDER_ID}/not-received`)).status).toBe(405);
  });

  it("sends the note to the database and returns the order", async () => {
    const { send, sent } = await mockDatabase({ customer_not_received: { id: ORDER_ID, state: "delivered" } });
    const res = await send("POST", `/v1/orders/${ORDER_ID}/not-received`, { note: "  ما وصلنيش  " });
    expect(res.status).toBe(200);
    expect(sent[0]).toMatchObject({ fn: "customer_not_received", body: { p_order_id: ORDER_ID, p_note: "ما وصلنيش" } });
  });

  it("sends no note when none is given", async () => {
    const { send, sent } = await mockDatabase({ customer_not_received: { id: ORDER_ID, state: "delivered" } });
    expect((await send("POST", `/v1/orders/${ORDER_ID}/not-received`)).status).toBe(200);
    expect(sent[0]!.body).toEqual({ p_order_id: ORDER_ID, p_note: null });
  });

  it("refuses unknown fields and an id that is not an id", async () => {
    const { send, sent } = await mockDatabase({});
    expect((await send("POST", `/v1/orders/${ORDER_ID}/not-received`, { extra: 1 })).status).toBe(400);
    expect((await send("POST", "/v1/orders/not-an-id/not-received", {})).status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("passes the database's guards on", async () => {
    for (const [code, message, status] of [
      ["PT422", "guard_failed:too_late", 422],
      ["PT422", "guard_failed:already_reported", 422],
      ["PT404", "not_found", 404],
    ] as const) {
      const { send } = await mockDatabase({
        customer_not_received: () => json({ code, message, details: null, hint: null }, status),
      });
      const res = await send("POST", `/v1/orders/${ORDER_ID}/not-received`, {});
      expect(res.status).toBe(status);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe(message);
    }
  });
});

describe("POST /v1/admin/flags/:id/resolve", () => {
  it("answers 401 without a token and 405 for another method", async () => {
    expect((await SELF.fetch(`${BASE}/v1/admin/flags/${FLAG_ID}/resolve`, { method: "POST" })).status).toBe(401);
    const { get } = await mockDatabase({});
    expect((await get(`/v1/admin/flags/${FLAG_ID}/resolve`)).status).toBe(405);
  });

  it("resolves the flag through the database", async () => {
    const { send, sent } = await mockDatabase({ admin_resolve_flag: { id: FLAG_ID, resolved_at: "2026-12-19T10:00:00Z" } });
    const res = await send("POST", `/v1/admin/flags/${FLAG_ID}/resolve`, {});
    expect(res.status).toBe(200);
    expect(sent[0]).toMatchObject({ fn: "admin_resolve_flag", body: { p_flag_id: FLAG_ID } });
    expect(await res.json()).toEqual({ id: FLAG_ID, resolved_at: "2026-12-19T10:00:00Z" });
  });

  it("accepts an empty body, refuses a body with fields, 404 for a bad id", async () => {
    const { send, sent } = await mockDatabase({ admin_resolve_flag: { id: FLAG_ID, resolved_at: "2026-12-19T10:00:00Z" } });
    expect((await send("POST", `/v1/admin/flags/${FLAG_ID}/resolve`)).status).toBe(200);
    expect((await send("POST", `/v1/admin/flags/${FLAG_ID}/resolve`, { x: 1 })).status).toBe(400);
    expect((await send("POST", "/v1/admin/flags/nope/resolve", {})).status).toBe(404);
    expect(sent).toHaveLength(1);
  });

  it("passes a non-admin's refusal on as 403", async () => {
    const { send } = await mockDatabase({
      admin_resolve_flag: () => json({ code: "PT403", message: "transition_not_allowed", details: null, hint: null }, 403),
    });
    expect((await send("POST", `/v1/admin/flags/${FLAG_ID}/resolve`, {})).status).toBe(403);
  });
});

describe("the timeline's flags", () => {
  it("turns a flag's photo path into a signed link and never hands out the path", async () => {
    const { get } = await mockDatabase({
      admin_order_timeline: {
        order: { id: ORDER_ID },
        events: [],
        shop: null,
        photos: [],
        flags: [
          { id: FLAG_ID, kind: "no_receipt", note: null, photo_path: `orders/${ORDER_ID}/a.jpg`, resolved_at: null },
          { id: "70000000-0000-4000-8000-000000000002", kind: "other", note: "x", photo_path: `orders/${ORDER_ID}/gone.jpg`, resolved_at: null },
          { id: "70000000-0000-4000-8000-000000000003", kind: "shop_closed", note: null, photo_path: null, resolved_at: null },
        ],
      },
    });
    const res = await get(`/v1/admin/orders/${ORDER_ID}/timeline`);
    const text = await res.text();
    expect(text).not.toContain("photo_path");
    const flags = (JSON.parse(text) as { flags: { kind: string; photo_url?: string }[] }).flags;
    expect(flags.map((f) => f.kind)).toEqual(["no_receipt", "other", "shop_closed"]);
    expect(flags[0]!.photo_url).toBe(`https://supabase.test/storage/v1/object/sign/order-photos/orders/${ORDER_ID}/a.jpg?token=t1`);
    expect(flags[1]!.photo_url).toBeUndefined();
    expect(flags[2]!.photo_url).toBeUndefined();
  });
});
