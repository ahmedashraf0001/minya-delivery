import { SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JwkKey } from "../src/modules/identity/index.js";

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlJson(obj: unknown): string {
  return b64url(enc.encode(JSON.stringify(obj)));
}

let sharedKeyPair: { privateKey: CryptoKey; jwk: JwkKey } | null = null;

async function makeEs256Identity(sub: string) {
  if (!sharedKeyPair) {
    const pair = (await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const pub = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JwkKey;
    sharedKeyPair = {
      privateKey: pair.privateKey,
      jwk: {
        kty: "EC",
        crv: "P-256",
        x: pub.x,
        y: pub.y,
        kid: "kid-courier-api-shared",
        alg: "ES256",
        use: "sig",
      },
    };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const input = `${b64urlJson({ alg: "ES256", typ: "JWT", kid: "kid-courier-api-shared" })}.${b64urlJson({
    sub,
    iss: "https://supabase.test/auth/v1",
    aud: "authenticated",
    role: "authenticated",
    exp: nowSec + 600,
  })}`;
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    sharedKeyPair.privateKey,
    enc.encode(input),
  );
  return { jwk: sharedKeyPair.jwk, token: `${input}.${b64url(new Uint8Array(sig))}` };
}

afterEach(() => {
  vi.restoreAllMocks();
});

const COURIER_ID = "30000000-0000-4000-8000-000000000021";
const ORDER_ID = "50000000-0000-4000-8000-000000000077";
const OTHER_ORDER_ID = "50000000-0000-4000-8000-000000000078";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("P2 Courier API routes", () => {
  it("POST /v1/courier/uploads signs a price/receipt upload under the order and validates the body", async () => {
    const { jwk, token } = await makeEs256Identity(COURIER_ID);
    let rpcBody: unknown = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) return jsonResponse({ keys: [jwk] });
      if (url.includes("/rest/v1/rpc/prepare_courier_upload")) {
        rpcBody = JSON.parse(String(init?.body));
        return jsonResponse({ order_id: ORDER_ID, kind: "receipt" });
      }
      if (url.includes("/storage/v1/object/upload/sign/order-photos/")) {
        expect(url).toMatch(new RegExp(`order-photos/orders/${ORDER_ID}/receipt-[0-9a-f-]{36}\\.webp$`));
        return jsonResponse({ url: `/object/upload/sign/order-photos/orders/${ORDER_ID}/x.webp?token=t` });
      }
      return new Response("not found", { status: 404 });
    });

    const ok = await SELF.fetch("https://example.com/v1/courier/uploads", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ order_id: ORDER_ID, kind: "receipt", content_type: "image/webp", size_bytes: 4096 }),
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { order_id: string; kind: string; path: string; upload_url: string };
    expect(rpcBody).toEqual({ p_order_id: ORDER_ID, p_kind: "receipt" });
    expect(body.order_id).toBe(ORDER_ID);
    expect(body.kind).toBe("receipt");
    expect(body.path).toMatch(new RegExp(`^orders/${ORDER_ID}/receipt-[0-9a-f-]{36}\\.webp$`));
    expect(body.upload_url).toContain("/storage/v1/object/upload/sign/order-photos/");
    expect(JSON.stringify(body)).not.toContain("test-service-role-key");

    for (const bad of [
      { order_id: ORDER_ID, kind: "request", content_type: "image/jpeg", size_bytes: 10 },
      { order_id: "nope", kind: "price", content_type: "image/jpeg", size_bytes: 10 },
      { order_id: ORDER_ID, kind: "price", content_type: "image/gif", size_bytes: 10 },
      { order_id: ORDER_ID, kind: "price", content_type: "image/jpeg", size_bytes: 2 * 1024 * 1024 + 1 },
      { order_id: ORDER_ID, kind: "price", content_type: "image/jpeg", size_bytes: 10, extra: 1 },
    ]) {
      const res = await SELF.fetch("https://example.com/v1/courier/uploads", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(bad),
      });
      expect(res.status).toBe(400);
    }

    const wrongMethod = await SELF.fetch("https://example.com/v1/courier/uploads", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(wrongMethod.status).toBe(405);

    const anon = await SELF.fetch("https://example.com/v1/courier/uploads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order_id: ORDER_ID, kind: "price", content_type: "image/jpeg", size_bytes: 10 }),
    });
    expect(anon.status).toBe(401);
  });

  it("POST /v1/courier/uploads maps database refusals (403, 404, 429)", async () => {
    const { jwk, token } = await makeEs256Identity(COURIER_ID);
    const cases: Array<[string, string, number, number]> = [
      ["PT403", "transition_not_allowed", 403, 403],
      ["PT404", "not_found", 404, 404],
      ["PT429", "rate_limited", 429, 429],
    ];
    for (const [code, message, upstream, expected] of cases) {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        if (String(input).endsWith("/.well-known/jwks.json")) return jsonResponse({ keys: [jwk] });
        return jsonResponse({ code, message }, upstream);
      });
      const res = await SELF.fetch("https://example.com/v1/courier/uploads", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: ORDER_ID, kind: "price", content_type: "image/jpeg", size_bytes: 10 }),
      });
      expect(res.status).toBe(expected);
      vi.restoreAllMocks();
    }
  });

  it("mark_purchased with a receipt missing in Storage returns 422 guard_failed:attachment_missing before the database", async () => {
    const { jwk, token } = await makeEs256Identity(COURIER_ID);
    const path = `orders/${ORDER_ID}/receipt-11111111-1111-4111-8111-111111111111.jpg`;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) return jsonResponse({ keys: [jwk] });
      if (url.includes("/storage/v1/object/info/order-photos/")) return jsonResponse({ error: "not_found" }, 404);
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const res = await SELF.fetch(`https://example.com/v1/orders/${ORDER_ID}/commands`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({ action: "mark_purchased", expected_version: 7, payload: { receipt_attachment_path: path } }),
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: { code: "guard_failed:attachment_missing", detail: null } });
  });

  it("enter_price with an uploaded photo reaches the database; another order's path is left to the database", async () => {
    const { jwk, token } = await makeEs256Identity(COURIER_ID);
    const seen: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) return jsonResponse({ keys: [jwk] });
      if (url.includes("/storage/v1/object/info/order-photos/")) {
        seen.push("storage");
        return jsonResponse({ name: "x" });
      }
      if (url.includes("/rest/v1/rpc/order_command")) {
        seen.push("rpc");
        return jsonResponse({ id: ORDER_ID, state: "price_pending", version: 7 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const ok = await SELF.fetch(`https://example.com/v1/orders/${ORDER_ID}/commands`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        action: "enter_price",
        expected_version: 6,
        payload: {
          quoted_price_piastres: 7000,
          price_attachment_path: `orders/${ORDER_ID}/price-11111111-1111-4111-8111-111111111111.jpg`,
        },
      }),
    });
    expect(ok.status).toBe(200);
    expect(seen).toEqual(["storage", "rpc"]);

    seen.length = 0;
    const foreign = await SELF.fetch(`https://example.com/v1/orders/${ORDER_ID}/commands`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        action: "enter_price",
        expected_version: 6,
        payload: {
          quoted_price_piastres: 7000,
          price_attachment_path: `orders/${OTHER_ORDER_ID}/price-1.jpg`,
        },
      }),
    });
    expect(foreign.status).toBe(200);
    expect(seen).toEqual(["rpc"]);
  });

  it("GET /v1/courier/current returns offer, order and the open shift", async () => {
    const { jwk, token } = await makeEs256Identity(COURIER_ID);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) return jsonResponse({ keys: [jwk] });
      if (url.includes("/rest/v1/courier_current_offer")) return jsonResponse([]);
      if (url.includes("/rest/v1/courier_current_order")) return jsonResponse([]);
      if (url.includes("/rest/v1/courier_open_shift")) {
        return jsonResponse([{ id: "s1", city_id: "c1", started_at: "2026-12-12T08:00:00Z" }]);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    const res = await SELF.fetch("https://example.com/v1/courier/current", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      offer: null,
      order: null,
      shift: { id: "s1", city_id: "c1", started_at: "2026-12-12T08:00:00Z" },
    });
  });
});
