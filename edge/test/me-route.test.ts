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
        kid: "kid-me-route-shared",
        alg: "ES256",
        use: "sig",
      },
    };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const input = `${b64urlJson({ alg: "ES256", typ: "JWT", kid: "kid-me-route-shared" })}.${b64urlJson({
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

describe("S1 GET /v1/me", () => {
  it("returns 200 with role, name, city_id only, forwards JWT + Accept-Profile, echoes X-Correlation-Id, and sets Cache-Control: no-store", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());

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
      // Even if upstream returned extra fields, route only projects role, name, city_id
      return new Response(
        JSON.stringify([
          {
            role: "courier",
            name: "Dev Courier 1",
            city_id: "10000000-0000-4000-8000-000000000001",
            phone: "+201000000021",
          },
        ]),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    });

    const res = await SELF.fetch("https://example.com/v1/me", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Correlation-Id": "corr-me-route-200",
      },
    });
    expect(res.status).toBe(200);
    expect(calledUrl).toContain("/rest/v1/me?select=role,name,city_id");
    expect(res.headers.get("X-Correlation-Id")).toBe("corr-me-route-200");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({
      role: "courier",
      name: "Dev Courier 1",
      city_id: "10000000-0000-4000-8000-000000000001",
      phone: "+201000000021",
    });
  });

  it("returns 401 when unauthenticated and 405 for non-GET methods", async () => {
    const unauth = await SELF.fetch("https://example.com/v1/me", {
      method: "GET",
      headers: { "X-Correlation-Id": "corr-me-401" },
    });
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("Cache-Control")).toBe("no-store");
    expect(unauth.headers.get("X-Correlation-Id")).toBe("corr-me-401");
    expect(await unauth.json()).toEqual({
      error: { code: "unauthenticated", detail: null },
    });

    const wrongMethod = await SELF.fetch("https://example.com/v1/me", {
      method: "POST",
      headers: { "X-Correlation-Id": "corr-me-405" },
    });
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get("Cache-Control")).toBe("no-store");
    expect(wrongMethod.headers.get("X-Correlation-Id")).toBe("corr-me-405");
    expect(await wrongMethod.json()).toEqual({
      error: { code: "method_not_allowed", detail: null },
    });
  });

  it("maps upstream DB errors safely without leaking raw SQL messages", async () => {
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
        JSON.stringify({ code: "42P01", message: "SECRET_ME_SQL_ERR" }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    });

    const res = await SELF.fetch("https://example.com/v1/me", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Correlation-Id": "corr-me-500",
      },
    });
    expect(res.status).toBe(500);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body).toEqual({
      error: { code: "internal", detail: { correlation_id: "corr-me-500" } },
    });
    expect(JSON.stringify(body)).not.toContain("SECRET_ME_SQL_ERR");
  });

  it("rate limits GET /v1/me to 120/min per user with 429 and Retry-After", async () => {
    const { jwk, token } = await makeEs256Identity(crypto.randomUUID());
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify([{ role: "customer", name: "Dev Customer 1", city_id: null }]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    for (let i = 0; i < 120; i++) {
      const r = await SELF.fetch("https://example.com/v1/me", {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(r.status).toBe(200);
    }

    const limited = await SELF.fetch("https://example.com/v1/me", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
    expect(limited.headers.get("Cache-Control")).toBe("no-store");
    expect(await limited.json()).toEqual({
      error: { code: "rate_limited", detail: { retry_after_seconds: 60 } },
    });
  });
});
