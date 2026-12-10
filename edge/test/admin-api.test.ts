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
        kid: "kid-admin-api-shared",
        alg: "ES256",
        use: "sig",
      },
    };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const input = `${b64urlJson({ alg: "ES256", typ: "JWT", kid: "kid-admin-api-shared" })}.${b64urlJson({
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

describe("P2 Admin API: /v1/admin/couriers and /v1/admin/queue", () => {
  it("GET /v1/admin/couriers returns couriers, forwards JWT + Accept-Profile, echoes X-Correlation-Id, and sets Cache-Control: no-store", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
    const rows = [
      {
        courier_id: "30000000-0000-4000-8000-000000000021",
        name: "Dev Courier 1",
        phone: "+201000000021",
        partner_name: "Dev Partner Alpha",
        on_shift: true,
        shift_started_at: "2026-12-10T12:00:00Z",
        current_order_id: "50000000-0000-4000-8000-000000000001",
      },
      {
        courier_id: "30000000-0000-4000-8000-000000000022",
        name: "Dev Courier 2",
        phone: "+201000000022",
        partner_name: "Dev Partner Beta",
        on_shift: false,
        shift_started_at: null,
        current_order_id: null,
      },
    ];

    let calledUrl = "";
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      calledUrl = url;
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe(`Bearer ${token}`);
      expect(headers.get("Accept-Profile")).toBe("api");
      return new Response(JSON.stringify(rows), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const res = await SELF.fetch("https://example.com/v1/admin/couriers", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Correlation-Id": "corr-admin-couriers-1",
      },
    });
    expect(res.status).toBe(200);
    expect(calledUrl).toContain("/rest/v1/admin_couriers?select=*");
    expect(res.headers.get("X-Correlation-Id")).toBe("corr-admin-couriers-1");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual(rows);
  });

  it("GET /v1/admin/queue passes through address_lat/lng and purchase_lat/lng and sets Cache-Control: no-store", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
    const queueRows = [
      {
        id: "50000000-0000-4000-8000-000000000010",
        state: "submitted",
        address_lat: 30.52,
        address_lng: 31.34,
        purchase_lat: null,
        purchase_lng: null,
      },
      {
        id: "50000000-0000-4000-8000-000000000011",
        state: "in_review",
        address_lat: 30.51,
        address_lng: 31.33,
        purchase_lat: 30.525,
        purchase_lng: 31.345,
      },
    ];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(queueRows), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const res = await SELF.fetch("https://example.com/v1/admin/queue", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual(queueRows);
  });

  it("returns empty array for non-admin callers on /v1/admin/couriers (matching /v1/admin/queue)", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("[]", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const res = await SELF.fetch("https://example.com/v1/admin/couriers", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual([]);
  });

  it("returns 401 when unauthenticated and 405 for non-GET methods on /v1/admin/couriers", async () => {
    const unauth = await SELF.fetch("https://example.com/v1/admin/couriers", {
      method: "GET",
    });
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("Cache-Control")).toBe("no-store");
    expect(await unauth.json()).toEqual({
      error: { code: "unauthenticated", detail: null },
    });

    const wrongMethod = await SELF.fetch("https://example.com/v1/admin/couriers", {
      method: "POST",
    });
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("Cache-Control")).toBe("no-store");
    expect(await wrongMethod.json()).toEqual({
      error: { code: "method_not_allowed", detail: null },
    });
  });

  it("maps upstream DB errors safely on /v1/admin/couriers without leaking raw SQL messages", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({ code: "42P01", message: "SECRET_INTERNAL_RELATION" }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    });

    const res = await SELF.fetch("https://example.com/v1/admin/couriers", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Correlation-Id": "corr-admin-couriers-500",
      },
    });
    expect(res.status).toBe(500);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body).toEqual({
      error: { code: "internal", detail: { correlation_id: "corr-admin-couriers-500" } },
    });
    expect(JSON.stringify(body)).not.toContain("SECRET_INTERNAL_RELATION");
  });

  it("rate limits GET /v1/admin/couriers to 120/min per user with 429 and Retry-After", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("[]", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    for (let i = 0; i < 120; i++) {
      const r = await SELF.fetch("https://example.com/v1/admin/couriers", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(r.status).toBe(200);
    }

    const limited = await SELF.fetch("https://example.com/v1/admin/couriers", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
    expect(limited.headers.get("Cache-Control")).toBe("no-store");
  });
});
