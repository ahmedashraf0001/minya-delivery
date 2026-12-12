import { SELF, env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JwkKey } from "../src/modules/identity/index.js";
import {
  runScheduledForEnv,
  runScheduledMaintenanceUseCase,
} from "../src/modules/notifications/index.js";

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
        kid: "kid-customer-api-shared",
        alg: "ES256",
        use: "sig",
      },
    };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const input = `${b64urlJson({ alg: "ES256", typ: "JWT", kid: "kid-customer-api-shared" })}.${b64urlJson({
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

const CITY_ID = "10000000-0000-4000-8000-000000000001";
const ADDR_ID = "40000000-0000-4000-8000-000000000001";
const ORDER_ID = "50000000-0000-4000-8000-000000000055";
const IDEM_KEY = "60000000-0000-4000-8000-000000000001";

describe("P2 Customer API routes", () => {
  it("GET /v1/service returns customer service info, maps 403/404, and hides upstream SQL errors", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
    const payload = {
      city_id: CITY_ID,
      city_name: "Dev City Box",
      payment_methods: ["cash"],
      max_budget_piastres: 20000,
      courier_speed_kmh: 20,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      expect(url).toContain("/rest/v1/rpc/customer_service");
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const ok = await SELF.fetch("https://example.com/v1/service", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, "X-Correlation-Id": "corr-svc-200" },
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Cache-Control")).toBe("no-store");
    expect(await ok.json()).toEqual(payload);

    // Wrong role -> 403
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ code: "PT403", message: "transition_not_allowed" }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    });
    const forbidden = await SELF.fetch("https://example.com/v1/service", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(forbidden.status).toBe(403);

    // Upstream 500 without leaking raw text
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ code: "42P01", message: "SECRET_SVC_SQL" }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    });
    const errRes = await SELF.fetch("https://example.com/v1/service", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, "X-Correlation-Id": "corr-svc-500" },
    });
    expect(errRes.status).toBe(500);
    const errBody = await errRes.json();
    expect(errBody).toEqual({
      error: { code: "internal", detail: { correlation_id: "corr-svc-500" } },
    });
    expect(JSON.stringify(errBody)).not.toContain("SECRET_SVC_SQL");
  });

  it("POST /v1/service/check validates body, returns zone check, maps 403, and hides upstream errors", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      expect(url).toContain("/rest/v1/rpc/check_service_zone");
      return new Response(
        JSON.stringify({ inside: true, zone_name: "Dev Central Zone", delivery_fee_piastres: 1500 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const ok = await SELF.fetch("https://example.com/v1/service/check", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ city_id: CITY_ID, lat: 30.52, lng: 31.34 }),
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      inside: true,
      zone_name: "Dev Central Zone",
      delivery_fee_piastres: 1500,
    });

    // Bad input -> 400
    const bad = await SELF.fetch("https://example.com/v1/service/check", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ city_id: CITY_ID, lat: 999, lng: 31.34 }),
    });
    expect(bad.status).toBe(400);

    // Wrong role -> 403
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ code: "PT403", message: "transition_not_allowed" }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    });
    const forbidden = await SELF.fetch("https://example.com/v1/service/check", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ city_id: CITY_ID, lat: 30.52, lng: 31.34 }),
    });
    expect(forbidden.status).toBe(403);

    // Upstream failure without leaking raw text
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ code: "42P01", message: "SECRET_CHECK_SQL" }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    });
    const errRes = await SELF.fetch("https://example.com/v1/service/check", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-Correlation-Id": "corr-check-500",
      },
      body: JSON.stringify({ city_id: CITY_ID, lat: 30.52, lng: 31.34 }),
    });
    expect(errRes.status).toBe(500);
    expect(JSON.stringify(await errRes.json())).not.toContain("SECRET_CHECK_SQL");
  });

  it("GET /v1/addresses returns customer address list, maps 403, and hides upstream errors", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
    const addressesPayload = {
      addresses: [
        {
          id: ADDR_ID,
          street: "Dev Main St 10",
          landmark: "Near Dev Square",
          point: { lat: 30.52, lng: 31.34 },
          zone_name: "Dev Central Zone",
          delivery_fee_piastres: 1500,
        },
      ],
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      expect(url).toContain("/rest/v1/rpc/list_customer_addresses");
      return new Response(JSON.stringify(addressesPayload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const ok = await SELF.fetch("https://example.com/v1/addresses", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual(addressesPayload);

    // Wrong role -> 403
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ code: "PT403", message: "transition_not_allowed" }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    });
    const forbidden = await SELF.fetch("https://example.com/v1/addresses", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(forbidden.status).toBe(403);

    // Upstream failure without leaking raw text
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ code: "42P01", message: "SECRET_ADDR_SQL" }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    });
    const errRes = await SELF.fetch("https://example.com/v1/addresses", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, "X-Correlation-Id": "corr-addr-500" },
    });
    expect(errRes.status).toBe(500);
    expect(JSON.stringify(await errRes.json())).not.toContain("SECRET_ADDR_SQL");
  });

  it("GET /v1/app needs no sign-in and reads with the service key; rating and account deletion go to their RPCs", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
    const calls: { fn: string; auth: string | null; body: unknown }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      const m = /\/rest\/v1\/rpc\/(\w+)/.exec(url);
      if (m) {
        const fn = m[1] ?? "";
        calls.push({ fn, auth: new Headers(init?.headers).get("Authorization"), body: JSON.parse(String(init?.body ?? "{}")) });
        if (fn === "rate_order") {
          return new Response(JSON.stringify({ code: "PT422", message: "guard_failed:already_rated" }), {
            status: 422,
            headers: { "Content-Type": "application/json" },
          });
        }
        const payload = fn === "register_device_token" || fn === "unregister_device_token" ? { ok: true } : fn === "app_config" ? { min_customer_version: 1, open_now: false } : fn === "my_order_rating" ? { rating: null } : { deleted: true };
        return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("not found", { status: 404 });
    });

    const app = await SELF.fetch("https://example.com/v1/app");
    expect(app.status).toBe(200);
    expect(((await app.json()) as { open_now: boolean }).open_now).toBe(false);
    expect(calls.at(-1)).toMatchObject({ fn: "app_config", auth: "Bearer test-service-role-key" });

    const badStars = await SELF.fetch(`https://example.com/v1/orders/${ORDER_ID}/rating`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ stars: 6 }),
    });
    expect(badStars.status).toBe(400);

    const twice = await SELF.fetch(`https://example.com/v1/orders/${ORDER_ID}/rating`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ stars: 4, tags: ["fast"] }),
    });
    expect(twice.status).toBe(422);
    expect(calls.at(-1)).toMatchObject({ fn: "rate_order", body: { p_order_id: ORDER_ID, p_stars: 4, p_tags: ["fast"] } });

    const read = await SELF.fetch(`https://example.com/v1/orders/${ORDER_ID}/rating`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(read.status).toBe(200);
    expect(calls.at(-1)?.fn).toBe("my_order_rating");

    const anonDelete = await SELF.fetch("https://example.com/v1/me", { method: "DELETE" });
    expect(anonDelete.status).toBe(401);
    const del = await SELF.fetch("https://example.com/v1/me", { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
    expect(del.status).toBe(200);
    expect(calls.at(-1)).toMatchObject({ fn: "delete_my_account", auth: `Bearer ${token}` });

    const badDevice = await SELF.fetch("https://example.com/v1/devices", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ platform: "ios", token: "t" }),
    });
    expect(badDevice.status).toBe(400);
    const device = await SELF.fetch("https://example.com/v1/devices", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ platform: "android", token: "fcm-token-1" }),
    });
    expect(device.status).toBe(200);
    expect(calls.at(-1)).toMatchObject({ fn: "register_device_token", body: { p_platform: "android", p_token: "fcm-token-1" } });
    const gone = await SELF.fetch("https://example.com/v1/devices", {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ token: "fcm-token-1" }),
    });
    expect(gone.status).toBe(200);
    expect(calls.at(-1)).toMatchObject({ fn: "unregister_device_token" });
  });

  it("POST /v1/uploads signs upload URL, validates type/size, maps 409/403, and never leaks service key", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (url.includes("/rest/v1/rpc/prepare_order_upload")) {
        return new Response(JSON.stringify({ order_id: ORDER_ID }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/storage/v1/object/upload/sign/order-photos/")) {
        const headers = new Headers(init?.headers);
        expect(headers.get("Authorization")).toBe("Bearer test-service-role-key");
        return new Response(
          JSON.stringify({ url: `/object/upload/sign/order-photos/orders/${ORDER_ID}/file.jpg?token=tok123` }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const ok = await SELF.fetch("https://example.com/v1/uploads", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        idempotency_key: IDEM_KEY,
        content_type: "image/jpeg",
        size_bytes: 1024,
      }),
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as {
      order_id: string;
      path: string;
      upload_url: string;
      expires_at: string;
    };
    expect(body.order_id).toBe(ORDER_ID);
    expect(body.path).toMatch(new RegExp(`^orders/${ORDER_ID}/[0-9a-f-]{36}\\.jpg$`));
    expect(body.upload_url).toContain("/storage/v1/object/upload/sign/order-photos/");
    expect(typeof body.expires_at).toBe("string");
    expect(JSON.stringify(body)).not.toContain("test-service-role-key");

    // Bad content_type -> 400
    const badType = await SELF.fetch("https://example.com/v1/uploads", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        idempotency_key: IDEM_KEY,
        content_type: "application/pdf",
        size_bytes: 1024,
      }),
    });
    expect(badType.status).toBe(400);

    // Oversized -> 400
    const tooBig = await SELF.fetch("https://example.com/v1/uploads", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        idempotency_key: IDEM_KEY,
        content_type: "image/png",
        size_bytes: 2 * 1024 * 1024 + 1,
      }),
    });
    expect(tooBig.status).toBe(400);

    // Existing order -> 409
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ code: "PT409", message: "order_already_exists" }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      );
    });
    const conflict = await SELF.fetch("https://example.com/v1/uploads", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        idempotency_key: IDEM_KEY,
        content_type: "image/webp",
        size_bytes: 512,
      }),
    });
    expect(conflict.status).toBe(409);

    // Wrong role -> 403
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ code: "PT403", message: "transition_not_allowed" }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    });
    const forbidden = await SELF.fetch("https://example.com/v1/uploads", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        idempotency_key: IDEM_KEY,
        content_type: "image/jpeg",
        size_bytes: 512,
      }),
    });
    expect(forbidden.status).toBe(403);

    // Upstream storage failure without leaking raw text
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (url.includes("/rest/v1/rpc/prepare_order_upload")) {
        return new Response(JSON.stringify({ order_id: ORDER_ID }), { status: 200 });
      }
      return new Response("SECRET_STORAGE_ERR", { status: 500 });
    });
    const storageErr = await SELF.fetch("https://example.com/v1/uploads", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-Correlation-Id": "corr-upload-500",
      },
      body: JSON.stringify({
        idempotency_key: IDEM_KEY,
        content_type: "image/jpeg",
        size_bytes: 512,
      }),
    });
    expect(storageErr.status).toBe(500);
    expect(JSON.stringify(await storageErr.json())).not.toContain("SECRET_STORAGE_ERR");
  });

  it("POST /v1/orders returns 422 guard_failed:attachment_missing when an attached photo for this order is missing in Storage", async () => {
    const userId = "30000000-0000-4000-8000-000000000011";
    const { jwk, token } = await makeEs256Identity(userId);
    // Compute uuid_v5(userId, IDEM_KEY) via WebCrypto SHA-1
    const nsHex = userId.replace(/-/g, "");
    const nsBytes = new Uint8Array(16);
    for (let i = 0; i < 16; i++) {
      nsBytes[i] = parseInt(nsHex.slice(i * 2, i * 2 + 2), 16);
    }
    const nameBytes = enc.encode(IDEM_KEY.toLowerCase());
    const combined = new Uint8Array(16 + nameBytes.length);
    combined.set(nsBytes, 0);
    combined.set(nameBytes, 16);
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", combined));
    hash[6] = (hash[6]! & 0x0f) | 0x50;
    hash[8] = (hash[8]! & 0x3f) | 0x80;
    const hex = Array.from(hash.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
    const expectedOrderId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
    const missingPath = `orders/${expectedOrderId}/11111111-1111-4111-8111-111111111111.jpg`;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (url.includes("/storage/v1/object/info/order-photos/")) {
        return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const res = await SELF.fetch("https://example.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Idempotency-Key": IDEM_KEY,
      },
      body: JSON.stringify({
        city_id: CITY_ID,
        address_id: ADDR_ID,
        request_text: "Needs photo",
        budget_piastres: 5000,
        payment_method: "cash",
        request_attachment_paths: [missingPath],
      }),
    });
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: { code: "guard_failed:attachment_missing", detail: null },
    });
  });

  it("C4: POST /v1/orders with another order's path skips storage check and returns database's own error", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
    const otherOrderPath = `orders/${ORDER_ID}/11111111-1111-4111-8111-111111111111.jpg`;
    let storageCalled = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (url.includes("/storage/v1/")) {
        storageCalled = true;
        return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
      }
      if (url.includes("/rest/v1/rpc/create_order")) {
        return new Response(
          JSON.stringify({ code: "PT400", message: "invalid_payload:request_attachment_paths" }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const res = await SELF.fetch("https://example.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Idempotency-Key": IDEM_KEY,
      },
      body: JSON.stringify({
        city_id: CITY_ID,
        address_id: ADDR_ID,
        request_text: "Other order photo",
        budget_piastres: 5000,
        payment_method: "cash",
        request_attachment_paths: [otherOrderPath],
      }),
    });
    expect(storageCalled).toBe(false);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: { code: "invalid_payload:request_attachment_paths", detail: null },
    });
  });

  it("C6: POST /v1/orders refuses path traversal without calling storage or database", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
    let upstreamCalled = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      upstreamCalled = true;
      throw new Error(`Unexpected upstream fetch: ${url}`);
    });

    const res = await SELF.fetch("https://example.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Idempotency-Key": IDEM_KEY,
      },
      body: JSON.stringify({
        city_id: CITY_ID,
        address_id: ADDR_ID,
        request_text: "Traversal attempt",
        budget_piastres: 5000,
        payment_method: "cash",
        request_attachment_paths: [`orders/${ORDER_ID}/../secret.jpg`],
      }),
    });
    expect(upstreamCalled).toBe(false);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: { code: "invalid_payload:request_attachment_paths", detail: null },
    });
  });

  it("C2: GET /v1/orders/:id formats GeoJSON points to {lat,lng} and signs photo_items into photos with kind", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
    const reqPath = `orders/${ORDER_ID}/22222222-2222-4222-8222-222222222222.png`;
    const receiptPath = `orders/${ORDER_ID}/33333333-3333-4333-8333-333333333333.jpg`;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (url.includes("/rest/v1/rpc/order_detail")) {
        return new Response(
          JSON.stringify([
            {
              id: ORDER_ID,
              state: "purchased",
              version: 10,
              address_point: { type: "Point", coordinates: [31.34, 30.52] },
              purchase_point: null,
              photo_items: [
                { path: reqPath, kind: "request" },
                { path: receiptPath, kind: "receipt" },
              ],
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/storage/v1/object/sign/order-photos")) {
        return new Response(
          JSON.stringify([
            {
              error: null,
              path: reqPath,
              signedURL: `/object/sign/order-photos/${reqPath}?token=readtok1`,
            },
            {
              error: null,
              path: receiptPath,
              signedURL: `/object/sign/order-photos/${receiptPath}?token=readtok2`,
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const res = await SELF.fetch(`https://example.com/v1/orders/${ORDER_ID}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.address_point).toEqual({ lat: 30.52, lng: 31.34 });
    expect(body.purchase_point).toBeNull();
    expect(body.photo_items).toBeUndefined();
    const photos = body.photos as Array<{ kind: string; url: string; expires_at: string }>;
    expect(photos).toHaveLength(2);
    expect(photos[0]!.kind).toBe("request");
    expect(photos[0]!.url).toContain("/storage/v1/object/sign/order-photos/");
    expect(typeof photos[0]!.expires_at).toBe("string");
    expect(photos[1]!.kind).toBe("receipt");
    expect(photos[1]!.url).toContain(receiptPath);
  });

  it("C1 + C6: GET /v1/orders/:id never fails when photo signing fails (customer, courier, admin), logs without upstream text or service key", async () => {
    const photoPath = `orders/${ORDER_ID}/22222222-2222-4222-8222-222222222222.png`;
    const roleFixtures = [
      {
        label: "customer",
        row: {
          id: ORDER_ID,
          state: "submitted",
          version: 1,
          customer_name: null,
          address_point: { type: "Point", coordinates: [31.34, 30.52] },
          purchase_point: null,
          photo_items: [{ path: photoPath, kind: "request" }],
        },
      },
      {
        label: "courier",
        row: {
          id: ORDER_ID,
          state: "accepted",
          version: 7,
          customer_name: "Dev Customer 1",
          address_point: { type: "Point", coordinates: [31.34, 30.52] },
          purchase_point: { type: "Point", coordinates: [31.345, 30.525] },
          photo_items: [{ path: photoPath, kind: "request" }],
        },
      },
      {
        label: "admin",
        row: {
          id: ORDER_ID,
          state: "in_review",
          version: 2,
          customer_name: "Dev Customer 1",
          address_point: null,
          purchase_point: null,
          photo_items: [{ path: photoPath, kind: "request" }],
        },
      },
    ];

    for (const fixture of roleFixtures) {
      const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith("/.well-known/jwks.json")) {
          return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
        }
        if (url.includes("/rest/v1/rpc/order_detail")) {
          return new Response(JSON.stringify([fixture.row]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("/storage/v1/object/sign/order-photos")) {
          return new Response("SECRET_STORAGE_DOWN_UPSTREAM_BODY", { status: 503 });
        }
        return new Response("not found", { status: 404 });
      });

      const res = await SELF.fetch(`https://example.com/v1/orders/${ORDER_ID}`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "X-Correlation-Id": `corr-sign-fail-${fixture.label}`,
        },
      });
      expect(res.status, fixture.label).toBe(200);
      const rawText = await res.text();
      expect(rawText).not.toContain("SECRET_STORAGE_DOWN_UPSTREAM_BODY");
      expect(rawText).not.toContain("test-service-role-key");
      const body = JSON.parse(rawText) as Record<string, unknown>;
      expect(body.photos).toEqual([]);
      expect(body.photos_unavailable).toBe(true);
      expect(body.photo_items).toBeUndefined();

      expect(errSpy).toHaveBeenCalled();
      const allLogs = [
        ...errSpy.mock.calls.flatMap((c) => c.map(String)),
        ...logSpy.mock.calls.flatMap((c) => c.map(String)),
      ].join("\n");
      expect(allLogs).not.toContain("SECRET_STORAGE_DOWN_UPSTREAM_BODY");
      expect(allLogs).not.toContain("test-service-role-key");

      vi.restoreAllMocks();
    }
  });

  it("POST /v1/orders/:id/uploads gives the assigned courier a slot under that order and maps 404/403", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
    let rpcBody: unknown = null;
    const json = { "Content-Type": "application/json" };
    let rpcAnswer: { status: number; body: unknown } = { status: 200, body: { order_id: ORDER_ID } };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (url.includes("/rest/v1/rpc/prepare_courier_upload")) {
        rpcBody = JSON.parse(String(init?.body));
        return new Response(JSON.stringify(rpcAnswer.body), { status: rpcAnswer.status, headers: json });
      }
      if (url.includes("/storage/v1/object/upload/sign/order-photos/")) {
        return new Response(
          JSON.stringify({ url: `/object/upload/sign/order-photos/orders/${ORDER_ID}/file.webp?token=tok` }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const post = (body: unknown, id = ORDER_ID) =>
      SELF.fetch(`https://example.com/v1/orders/${id}/uploads`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    const ok = await post({ content_type: "image/webp", size_bytes: 2048 });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { order_id: string; path: string; upload_url: string };
    expect(rpcBody).toEqual({ p_order_id: ORDER_ID });
    expect(body.order_id).toBe(ORDER_ID);
    expect(body.path).toMatch(new RegExp(`^orders/${ORDER_ID}/[0-9a-f-]{36}\\.webp$`));
    expect(JSON.stringify(body)).not.toContain("test-service-role-key");

    // The order id comes from the path only.
    expect((await post({ content_type: "image/jpeg", size_bytes: 10, order_id: "x" })).status).toBe(400);
    expect((await post({ content_type: "image/gif", size_bytes: 10 })).status).toBe(400);

    rpcAnswer = { status: 404, body: { code: "PT404", message: "not_found" } };
    expect((await post({ content_type: "image/jpeg", size_bytes: 10 })).status).toBe(404);
    rpcAnswer = { status: 403, body: { code: "PT403", message: "transition_not_allowed" } };
    expect((await post({ content_type: "image/jpeg", size_bytes: 10 })).status).toBe(403);

    const wrongMethod = await SELF.fetch(`https://example.com/v1/orders/${ORDER_ID}/uploads`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(wrongMethod.status).toBe(405);
  });

  it("C5 + C6: POST /v1/uploads maps PT429 and enforces UPLOAD_RATE_LIMITER 429 without leaking service key", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // 1. Postgres PT429 (pending quota exceeded) -> 429
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ code: "PT429", message: "rate_limited" }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      );
    });
    const dbLimited = await SELF.fetch("https://example.com/v1/uploads", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        idempotency_key: IDEM_KEY,
        content_type: "image/jpeg",
        size_bytes: 512,
      }),
    });
    expect(dbLimited.status).toBe(429);
    expect(await dbLimited.json()).toEqual({
      error: { code: "rate_limited", detail: null },
    });

    // 2. UPLOAD_RATE_LIMITER (limit 20/60s in wrangler.jsonc) -> 429 on 21st request for a fresh user
    const { jwk: rlJwk, token: rlToken } = await makeEs256Identity(crypto.randomUUID());
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [rlJwk] }), { status: 200 });
      }
      if (url.includes("/rest/v1/rpc/prepare_order_upload")) {
        return new Response(JSON.stringify({ order_id: ORDER_ID }), { status: 200 });
      }
      if (url.includes("/storage/v1/object/upload/sign/order-photos/")) {
        return new Response(
          JSON.stringify({ url: `/object/upload/sign/order-photos/orders/${ORDER_ID}/f.jpg?token=t` }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    });

    for (let i = 0; i < 20; i++) {
      const r = await SELF.fetch("https://example.com/v1/uploads", {
        method: "POST",
        headers: { Authorization: `Bearer ${rlToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotency_key: IDEM_KEY,
          content_type: "image/jpeg",
          size_bytes: 512,
        }),
      });
      expect(r.status, `request ${i + 1}`).toBe(200);
      expect(await r.text()).not.toContain("test-service-role-key");
    }
    const blocked = await SELF.fetch("https://example.com/v1/uploads", {
      method: "POST",
      headers: { Authorization: `Bearer ${rlToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        idempotency_key: IDEM_KEY,
        content_type: "image/jpeg",
        size_bytes: 512,
      }),
    });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBe("60");
    expect(await blocked.json()).toEqual({
      error: { code: "rate_limited", detail: { retry_after_seconds: 60 } },
    });

    const allLogs = [
      ...errSpy.mock.calls.flatMap((c) => c.map(String)),
      ...logSpy.mock.calls.flatMap((c) => c.map(String)),
    ].join("\n");
    expect(allLogs).not.toContain("test-service-role-key");
  });

  it("C6: scheduled orphan cleanup passes exact listed paths to deleteObjects", async () => {
    const listedPaths = [
      `orders/${ORDER_ID}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.jpg`,
      `orders/${ORDER_ID}/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png`,
    ];
    let deleteBody: unknown = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/rest/v1/rpc/expire_offers")) {
        return new Response(JSON.stringify(0), { status: 200 });
      }
      if (url.includes("/rest/v1/rpc/prune_stale_device_tokens")) {
        return new Response(JSON.stringify(0), { status: 200 });
      }
      if (url.includes("/rest/v1/rpc/claim_outbox")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes("/rest/v1/rpc/list_orphan_order_photos")) {
        return new Response(JSON.stringify(listedPaths), { status: 200 });
      }
      if (
        url.includes("/storage/v1/object/order-photos") &&
        init?.method === "DELETE"
      ) {
        deleteBody = JSON.parse(String(init.body));
        return new Response(JSON.stringify(listedPaths.map((name) => ({ name }))), {
          status: 200,
        });
      }
      throw new Error(`Unexpected scheduled fetch: ${init?.method ?? "GET"} ${url}`);
    });

    const summary = await runScheduledForEnv(env);
    expect(summary.prunedOrphanPhotos).toBe(2);
    expect(deleteBody).toEqual({ prefixes: listedPaths });
  });

  it("scheduled maintenance prunes orphan order photos older than 24h", async () => {
    const deleteOrphans = vi.fn(async () => 2);
    const result = await runScheduledMaintenanceUseCase({
      store: {
        claimOutbox: async () => [],
        markDelivered: async () => 0,
        failOutbox: async () => 0,
        expireOffers: async () => 0,
      },
      publisher: { publishEvent: async () => {} },
      pushSender: { enabled: false, send: async () => ({ sent: 0, unregisteredTokens: [] }) },
      orphanPhotoCleaner: { cleanupOrphanPhotos: deleteOrphans },
    });
    expect(deleteOrphans).toHaveBeenCalledTimes(1);
    expect(result.prunedOrphanPhotos).toBe(2);
  });
});
