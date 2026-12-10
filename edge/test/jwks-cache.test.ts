import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CachedJwksProvider,
  WebCryptoJwtSignatureVerifier,
  verifySupabaseToken,
  type JwkKey,
} from "../src/modules/identity/index.js";

const enc = new TextEncoder();
const ISSUER = "https://supabase.test/auth/v1";
const AUDIENCE = "authenticated";
const SUB = "30000000-0000-4000-8000-000000000011";
const JWKS_URL = "https://supabase.test/auth/v1/.well-known/jwks.json";
const START_MS = 1_800_000_000_000;

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlJson(obj: unknown): string {
  return b64url(enc.encode(JSON.stringify(obj)));
}

async function makeKey(kid: string) {
  const pair = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pub = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JwkKey;
  const jwk: JwkKey = { kty: "EC", crv: "P-256", x: pub.x, y: pub.y, kid, alg: "ES256", use: "sig" };
  return { jwk, privateKey: pair.privateKey };
}

async function sign(
  privateKey: CryptoKey,
  kid: string,
  claims: Record<string, unknown>,
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const input = `${b64urlJson({ alg: "ES256", typ: "JWT", kid })}.${b64urlJson({
    sub: SUB,
    iss: ISSUER,
    aud: AUDIENCE,
    role: "authenticated",
    exp: nowSec + 3600,
    ...claims,
  })}`;
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    enc.encode(input),
  );
  return `${input}.${b64url(new Uint8Array(sig))}`;
}

function verify(provider: CachedJwksProvider, token: string) {
  return verifySupabaseToken(
    token,
    { jwks: provider, verifier: new WebCryptoJwtSignatureVerifier() },
    { expectedIssuer: ISSUER, expectedAudience: AUDIENCE },
    Date.now(),
  );
}

function jwksResponse(keys: JwkKey[]): Response {
  return new Response(JSON.stringify({ keys }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START_MS);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("F3 JWKS cache cannot be used against us", () => {
  it("1000 tokens with random unknown kids cause at most 1 upstream fetch", async () => {
    const trusted = await makeKey("kid-trusted");
    const attacker = await makeKey("kid-x");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => jwksResponse([trusted.jwk]));
    const provider = new CachedJwksProvider(JWKS_URL);

    expect((await verify(provider, await sign(trusted.privateKey, "kid-trusted", {}))).ok).toBe(true);
    const warmFetches = fetchSpy.mock.calls.length;
    expect(warmFetches).toBe(1);

    const tokens = await Promise.all(
      Array.from({ length: 1000 }, (_, i) => sign(attacker.privateKey, `random-kid-${i}`, {})),
    );
    const results = await Promise.all(tokens.map((t) => verify(provider, t)));
    expect(results.every((r) => !r.ok)).toBe(true);
    expect(fetchSpy.mock.calls.length - warmFetches).toBeLessThanOrEqual(1);
  });

  it("50 parallel cold requests share one in-flight fetch", async () => {
    const trusted = await makeKey("kid-cold");
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      await gate;
      return jwksResponse([trusted.jwk]);
    });
    const provider = new CachedJwksProvider(JWKS_URL);
    const token = await sign(trusted.privateKey, "kid-cold", {});

    const pending = Array.from({ length: 50 }, () => verify(provider, token));
    release();
    const results = await Promise.all(pending);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("K3: forced refreshes for a legitimately rotated key are at least 10 s apart", async () => {
    const oldKey = await makeKey("kid-old");
    const newKey = await makeKey("kid-new");
    let keys = [oldKey.jwk];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => jwksResponse(keys));
    const provider = new CachedJwksProvider(JWKS_URL);

    expect((await verify(provider, await sign(oldKey.privateKey, "kid-old", {}))).ok).toBe(true);
    keys = [oldKey.jwk, newKey.jwk];
    const rotated = await sign(newKey.privateKey, "kid-new", {});

    vi.setSystemTime(START_MS + 10_000);
    expect((await verify(provider, rotated)).ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const unknown = await makeKey("kid-unknown");
    const probe = await sign(unknown.privateKey, "kid-unknown", {});
    vi.setSystemTime(START_MS + 15_000);
    expect((await verify(provider, probe)).ok).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    vi.setSystemTime(START_MS + 21_000);
    expect((await verify(provider, probe)).ok).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("upstream 500 and timeout still accept a token signed with a cached key, without refetching on every request", async () => {
    const trusted = await makeKey("kid-cached");
    const token = await sign(trusted.privateKey, "kid-cached", { exp: Math.floor(START_MS / 1000) + 86_400 });
    let mode: "ok" | "500" | "timeout" = "ok";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      if (mode === "500") return new Response("boom", { status: 500 });
      if (mode === "timeout") throw new DOMException("The operation timed out", "TimeoutError");
      return jwksResponse([trusted.jwk]);
    });
    const provider = new CachedJwksProvider(JWKS_URL);
    expect((await verify(provider, token)).ok).toBe(true);

    mode = "500";
    vi.setSystemTime(START_MS + 6 * 60_000);
    expect((await verify(provider, token)).ok).toBe(true);
    const afterFirstFailure = fetchSpy.mock.calls.length;
    expect(afterFirstFailure).toBe(2);
    for (let i = 0; i < 20; i++) {
      expect((await verify(provider, token)).ok).toBe(true);
    }
    expect(fetchSpy.mock.calls.length).toBe(afterFirstFailure);

    mode = "timeout";
    vi.setSystemTime(START_MS + 8 * 60_000);
    expect((await verify(provider, token)).ok).toBe(true);
    expect(fetchSpy.mock.calls.length).toBe(afterFirstFailure + 1);
  });

  it("K3: stops trusting cached keys after default 1 h of upstream outage and honors configurable maxStaleMs", async () => {
    const trusted = await makeKey("kid-1h");
    const token = await sign(trusted.privateKey, "kid-1h", { exp: Math.floor(START_MS / 1000) + 3 * 86_400 });
    let up = true;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      up ? jwksResponse([trusted.jwk]) : new Response("down", { status: 503 }),
    );
    const provider = new CachedJwksProvider(JWKS_URL);
    expect((await verify(provider, token)).ok).toBe(true);

    up = false;
    vi.setSystemTime(START_MS + 55 * 60_000);
    expect((await verify(provider, token)).ok).toBe(true);
    vi.setSystemTime(START_MS + 61 * 60_000);
    const res = await verify(provider, token);
    expect(res).toEqual({ ok: false, reason: "jwks_unavailable" });

    // Custom maxStaleMs (10 minutes)
    up = true;
    vi.setSystemTime(START_MS);
    const customProvider = new CachedJwksProvider(JWKS_URL, { maxStaleMs: 10 * 60_000 });
    expect((await verify(customProvider, token)).ok).toBe(true);
    up = false;
    vi.setSystemTime(START_MS + 9 * 60_000);
    expect((await verify(customProvider, token)).ok).toBe(true);
    vi.setSystemTime(START_MS + 11 * 60_000);
    expect(await verify(customProvider, token)).toEqual({ ok: false, reason: "jwks_unavailable" });
  });
});

describe("G2 token claims: role authenticated and uuid sub", () => {
  async function verifyWith(claims: Record<string, unknown>) {
    const trusted = await makeKey("kid-claims");
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => jwksResponse([trusted.jwk]));
    const provider = new CachedJwksProvider(JWKS_URL);
    return verify(provider, await sign(trusted.privateKey, "kid-claims", claims));
  }

  it("accepts role authenticated with a uuid sub", async () => {
    expect(await verifyWith({})).toMatchObject({ ok: true, userId: SUB });
  });

  it("rejects anon, service_role and a missing role", async () => {
    expect(await verifyWith({ role: "anon" })).toMatchObject({ ok: false });
    expect(await verifyWith({ role: "service_role" })).toMatchObject({ ok: false });
    expect(await verifyWith({ role: undefined })).toMatchObject({ ok: false });
  });

  it("rejects a token whose nbf is in the future", async () => {
    const res = await verifyWith({ nbf: Math.floor(START_MS / 1000) + 300 });
    expect(res).toEqual({ ok: false, reason: "token_not_yet_valid" });
  });

  it("rejects a sub that is not a uuid", async () => {
    expect(await verifyWith({ sub: "user-1" })).toMatchObject({ ok: false });
  });
});
