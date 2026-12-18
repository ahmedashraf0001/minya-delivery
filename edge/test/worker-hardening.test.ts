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

async function makeEs256Identity(sub: string, _kid: string) {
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
        kid: "kid-hardening-shared",
        alg: "ES256",
        use: "sig",
      },
    };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const input = `${b64urlJson({ alg: "ES256", typ: "JWT", kid: "kid-hardening-shared" })}.${b64urlJson({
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

describe("G4 CORS and WebSocket Origin checks", () => {
  it("answers OPTIONS preflight before auth for allowed origins with Vary: Origin, no credentials, no wildcard, and omits CORS headers for unknown origins", async () => {
    const allowed = await SELF.fetch("https://example.com/v1/orders", {
      method: "OPTIONS",
      headers: { Origin: "https://dashboard.minya.test" },
    });
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://dashboard.minya.test",
    );
    expect(allowed.headers.get("Vary")).toContain("Origin");
    expect(allowed.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    expect(allowed.headers.get("Access-Control-Allow-Methods")).toBe(
      "GET, POST, PATCH, OPTIONS",
    );
    expect(allowed.headers.get("Access-Control-Allow-Headers")).toContain(
      "Authorization",
    );

    const unknown = await SELF.fetch("https://example.com/v1/orders", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    expect(unknown.status).toBe(204);
    expect(unknown.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(unknown.headers.get("Access-Control-Allow-Methods")).toBeNull();
    expect(unknown.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });

  it("rejects WebSocket upgrade when Origin header is present and not in allowlist", async () => {
    const res = await SELF.fetch("https://example.com/v1/realtime/city-1", {
      method: "GET",
      headers: {
        Upgrade: "websocket",
        Origin: "https://evil.example",
      },
    });
    expect(res.status).toBe(403);
  });
});

describe("G6 Malformed path handling", () => {
  it("returns 400 or 404, never 500, for malformed percent-encoding in path params", async () => {
    const r1 = await SELF.fetch("https://example.com/v1/realtime/%E0%A4%A", {
      method: "GET",
      headers: { Upgrade: "websocket" },
    });
    expect([400, 404]).toContain(r1.status);

    const { jwk, token } = await makeEs256Identity(crypto.randomUUID(), "kid-g6");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("[]", { status: 200 });
    });

    const r2 = await SELF.fetch("https://example.com/v1/orders/%E0%A4%A", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect([400, 404]).toContain(r2.status);
  });
});

describe("G7 5xx structured logging", () => {
  it("logs correlation_id, sqlstate, and upstream_status on 5xx, never the raw error message", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID(), "kid-g7");
    const errLines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((msg: unknown) => {
      errLines.push(String(msg));
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          code: "42P01",
          message: 'SENSITIVE_RAW_SQL_MESSAGE relation "app.secret" missing',
        }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    });

    const res = await SELF.fetch("https://example.com/v1/admin/queue", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Correlation-Id": "corr-g7-check-1",
      },
    });
    expect(res.status).toBe(500);

    const logged = errLines.find((l) => l.includes("corr-g7-check-1"));
    expect(logged).toBeTruthy();
    const parsed = JSON.parse(logged!) as Record<string, unknown>;
    expect(parsed.correlation_id).toBe("corr-g7-check-1");
    expect(parsed.sqlstate).toBe("42P01");
    expect(parsed.upstream_status).toBe(500);
    expect(logged).not.toContain("SENSITIVE_RAW_SQL_MESSAGE");
  });
});

describe("G8 + H2: single DB call for GET /v1/orders/:id, ticket 20/min and GET 120/min rate limits", () => {
  it("GET /v1/orders/:id makes exactly one database call to rpc/order_detail", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID(), "kid-h2-onecall");
    const orderId = "50000000-0000-4000-8000-000000000099";
    const dbCalls: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      dbCalls.push(url);
      return new Response(
        JSON.stringify([{ id: orderId, state: "delivered", version: 14 }]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const res = await SELF.fetch(`https://example.com/v1/orders/${orderId}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect(dbCalls).toHaveLength(1);
    expect(dbCalls[0]).toContain("/rest/v1/rpc/order_detail");
  });

  it("rate limits POST /v1/realtime/ticket to 20/min per user", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID(), "kid-rl-ticket");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify([{ role: "admin", city_id: "city-1", courier_id: null, order_id: null }]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    for (let i = 0; i < 20; i++) {
      const r = await SELF.fetch("https://example.com/v1/realtime/ticket", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: "{}",
      });
      expect(r.status).toBe(200);
    }

    const limited = await SELF.fetch("https://example.com/v1/realtime/ticket", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
  });

  it("rate limits GET routes to 120/min per user", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID(), "kid-rl-get");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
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
      const r = await SELF.fetch("https://example.com/v1/orders", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(r.status).toBe(200);
    }

    const limited = await SELF.fetch("https://example.com/v1/orders", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
  });
});
