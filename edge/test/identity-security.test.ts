import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import canonicalPhoneCases from "../../supabase/tests/canonical-phone-cases.json";
import { ConfiguredSmsSender } from "../src/modules/identity/adapters/sms-sender-configured.js";
import { StandardWebhookVerifier } from "../src/modules/identity/adapters/webhook-verifier.js";
import { handleSendSmsHook } from "../src/modules/identity/application/handle-send-sms.js";
import type {
  JwkKey,
  JwksProvider,
  SmsGuard,
  SmsSender,
} from "../src/modules/identity/application/ports.js";
import { verifySupabaseToken } from "../src/modules/identity/application/verify-token.js";
import { canonicalizePhone, isEgyptianMobile } from "../src/modules/identity/domain/phone.js";

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlJson(obj: unknown): string {
  return b64url(enc.encode(JSON.stringify(obj)));
}

async function generateEs256KeyPair(kid: string) {
  const pair = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pubJwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JwkKey;
  return {
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    jwk: {
      kty: pubJwk.kty,
      crv: pubJwk.crv,
      x: pubJwk.x,
      y: pubJwk.y,
      kid,
      alg: "ES256",
      use: "sig",
    } satisfies JwkKey,
  };
}

async function signEs256Jwt(
  privateKey: CryptoKey,
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
): Promise<string> {
  const input = `${b64urlJson(header)}.${b64urlJson(payload)}`;
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    enc.encode(input),
  );
  return `${input}.${b64url(new Uint8Array(sig))}`;
}

async function signHmacSha256Raw(
  keyBytes: Uint8Array,
  message: string,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return new Uint8Array(sig);
}

async function signStandardWebhook(
  secret: string,
  webhookId: string,
  timestampSec: number,
  rawBody: string,
): Promise<Headers> {
  const stripped = secret.replace(/^v1,/, "").replace(/^whsec_/, "");
  const bin = atob(stripped);
  const keyBytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) keyBytes[i] = bin.charCodeAt(i);
  const sigBytes = await signHmacSha256Raw(
    keyBytes,
    `${webhookId}.${timestampSec}.${rawBody}`,
  );
  let sigBin = "";
  for (let i = 0; i < sigBytes.length; i++) sigBin += String.fromCharCode(sigBytes[i]!);
  const sigB64 = btoa(sigBin);
  return new Headers({
    "webhook-id": webhookId,
    "webhook-timestamp": String(timestampSec),
    "webhook-signature": `v1,${sigB64}`,
  });
}

let limiterSeq = 0;
function makeRealSmsGuard(): SmsGuard {
  limiterSeq += 1;
  return env.SMS_RATE_LIMITER.get(
    env.SMS_RATE_LIMITER.idFromName(`test-sms-guard-${Date.now()}-${limiterSeq}`),
  ) as unknown as SmsGuard;
}

const ISSUER = "https://supabase.test/auth/v1";
const AUDIENCE = "authenticated";
const WEBHOOK_SECRET = "v1,whsec_dGVzdC1zZW5kLXNtcy1ob29rLXNlY3JldC0zMmI=";

describe("W2 JWT Security: asymmetric JWKS verification", () => {
  it("accepts a valid ES256 token and rejects forged, expired, wrong issuer, wrong audience, alg none, and HS256-with-public-key", async () => {
    // Run each security case in its own test below; this test validates happy path.
    const kp = await generateEs256KeyPair("kid-valid");
    const nowSec = 1_750_000_000;
    const validSub = "30000000-0000-4000-8000-000000000011";
    const token = await signEs256Jwt(
      kp.privateKey,
      { alg: "ES256", typ: "JWT", kid: "kid-valid" },
      { sub: validSub, iss: ISSUER, aud: AUDIENCE, role: "authenticated", exp: nowSec + 300 },
    );
    const jwks: JwksProvider = { getKeys: async () => [kp.jwk] };
    const { WebCryptoJwtSignatureVerifier } = await import(
      "../src/modules/identity/adapters/jwks-verifier.js"
    );
    const res = await verifySupabaseToken(
      token,
      { jwks, verifier: new WebCryptoJwtSignatureVerifier() },
      { expectedIssuer: ISSUER, expectedAudience: AUDIENCE },
      nowSec * 1000,
    );
    expect(res).toEqual({ ok: true, userId: validSub, token });
  });

  it("SECURITY-1: rejects forged JWT signed by a different key", async () => {
    const trusted = await generateEs256KeyPair("kid-1");
    const attacker = await generateEs256KeyPair("kid-1");
    const nowSec = 1_750_000_000;
    const forged = await signEs256Jwt(
      attacker.privateKey,
      { alg: "ES256", typ: "JWT", kid: "kid-1" },
      { sub: "user-1", iss: ISSUER, aud: AUDIENCE, role: "authenticated", exp: nowSec + 300 },
    );
    const jwks: JwksProvider = { getKeys: async () => [trusted.jwk] };
    const mod = await import("../src/modules/identity/adapters/jwks-verifier.js").catch(() => null);
    const verifier = mod ? new mod.WebCryptoJwtSignatureVerifier() : { verifySignature: async () => false };
    const res = await verifySupabaseToken(
      forged,
      { jwks, verifier },
      { expectedIssuer: ISSUER, expectedAudience: AUDIENCE },
      nowSec * 1000,
    );
    expect(res.ok).toBe(false);
  });

  it("SECURITY-2: rejects expired JWT", async () => {
    const kp = await generateEs256KeyPair("kid-exp");
    const nowSec = 1_750_000_000;
    const expired = await signEs256Jwt(
      kp.privateKey,
      { alg: "ES256", typ: "JWT", kid: "kid-exp" },
      { sub: "user-1", iss: ISSUER, aud: AUDIENCE, role: "authenticated", exp: nowSec - 1 },
    );
    const jwks: JwksProvider = { getKeys: async () => [kp.jwk] };
    const mod = await import("../src/modules/identity/adapters/jwks-verifier.js").catch(() => null);
    const verifier = mod ? new mod.WebCryptoJwtSignatureVerifier() : { verifySignature: async () => true };
    const res = await verifySupabaseToken(
      expired,
      { jwks, verifier },
      { expectedIssuer: ISSUER, expectedAudience: AUDIENCE },
      nowSec * 1000,
    );
    expect(res.ok).toBe(false);
  });

  it("SECURITY-3: rejects wrong issuer JWT", async () => {
    const kp = await generateEs256KeyPair("kid-iss");
    const nowSec = 1_750_000_000;
    const wrongIss = await signEs256Jwt(
      kp.privateKey,
      { alg: "ES256", typ: "JWT", kid: "kid-iss" },
      { sub: "user-1", iss: "https://evil.example/auth/v1", aud: AUDIENCE, role: "authenticated", exp: nowSec + 300 },
    );
    const jwks: JwksProvider = { getKeys: async () => [kp.jwk] };
    const mod = await import("../src/modules/identity/adapters/jwks-verifier.js").catch(() => null);
    const verifier = mod ? new mod.WebCryptoJwtSignatureVerifier() : { verifySignature: async () => true };
    const res = await verifySupabaseToken(
      wrongIss,
      { jwks, verifier },
      { expectedIssuer: ISSUER, expectedAudience: AUDIENCE },
      nowSec * 1000,
    );
    expect(res.ok).toBe(false);
  });

  it("SECURITY-4: rejects wrong audience JWT", async () => {
    const kp = await generateEs256KeyPair("kid-aud");
    const nowSec = 1_750_000_000;
    const wrongAud = await signEs256Jwt(
      kp.privateKey,
      { alg: "ES256", typ: "JWT", kid: "kid-aud" },
      { sub: "user-1", iss: ISSUER, aud: "wrong-audience", role: "authenticated", exp: nowSec + 300 },
    );
    const jwks: JwksProvider = { getKeys: async () => [kp.jwk] };
    const mod = await import("../src/modules/identity/adapters/jwks-verifier.js").catch(() => null);
    const verifier = mod ? new mod.WebCryptoJwtSignatureVerifier() : { verifySignature: async () => true };
    const res = await verifySupabaseToken(
      wrongAud,
      { jwks, verifier },
      { expectedIssuer: ISSUER, expectedAudience: AUDIENCE },
      nowSec * 1000,
    );
    expect(res.ok).toBe(false);
  });

  it("SECURITY-5: rejects alg: none token", async () => {
    const kp = await generateEs256KeyPair("kid-none");
    const nowSec = 1_750_000_000;
    const header = b64urlJson({ alg: "none", typ: "JWT", kid: "kid-none" });
    const payload = b64urlJson({
      sub: "user-1",
      iss: ISSUER,
      aud: AUDIENCE,
      role: "authenticated",
      exp: nowSec + 300,
    });
    const algNoneToken = `${header}.${payload}.`;
    const jwks: JwksProvider = { getKeys: async () => [kp.jwk] };
    const mod = await import("../src/modules/identity/adapters/jwks-verifier.js").catch(() => null);
    const verifier = mod ? new mod.WebCryptoJwtSignatureVerifier() : { verifySignature: async () => true };
    const res = await verifySupabaseToken(
      algNoneToken,
      { jwks, verifier },
      { expectedIssuer: ISSUER, expectedAudience: AUDIENCE },
      nowSec * 1000,
    );
    expect(res.ok).toBe(false);
  });

  it("SECURITY-6: rejects HS256-with-public-key algorithm confusion token", async () => {
    const kp = await generateEs256KeyPair("kid-hs");
    const nowSec = 1_750_000_000;
    const signingInput = `${b64urlJson({ alg: "HS256", typ: "JWT", kid: "kid-hs" })}.${b64urlJson({
      sub: "user-1",
      iss: ISSUER,
      aud: AUDIENCE,
      role: "authenticated",
      exp: nowSec + 300,
    })}`;
    const spkiBytes = new Uint8Array(
      (await crypto.subtle.exportKey("spki", kp.publicKey)) as ArrayBuffer,
    );
    const hmacSig = await signHmacSha256Raw(spkiBytes, signingInput);
    const hsToken = `${signingInput}.${b64url(hmacSig)}`;

    const jwks: JwksProvider = { getKeys: async () => [kp.jwk] };
    const mod = await import("../src/modules/identity/adapters/jwks-verifier.js").catch(() => null);
    const verifier = mod ? new mod.WebCryptoJwtSignatureVerifier() : { verifySignature: async () => true };
    const res = await verifySupabaseToken(
      hsToken,
      { jwks, verifier },
      { expectedIssuer: ISSUER, expectedAudience: AUDIENCE },
      nowSec * 1000,
    );
    expect(res.ok).toBe(false);
  });
});

describe("W7 Send-SMS Webhook Security, Egyptian phone validation, and limits", () => {
  const validBody = JSON.stringify({
    user: { id: "u-1", phone: "+201012345678" },
    sms: { otp: "654321" },
  });

  const webhookVerifier = new StandardWebhookVerifier();

  it("SECURITY-7: rejects bad webhook signature", async () => {
    const nowSec = 1_750_000_000;
    const headers = await signStandardWebhook(
      "v1,whsec_d3Jvbmctc2VjcmV0LWtleS0xMjM0NTY3ODkwMTI=",
      "msg_bad_sig",
      nowSec,
      validBody,
    );
    const sender: SmsSender = { sendOtp: vi.fn(async () => {}) };
    const res = await handleSendSmsHook(
      { headers, rawBody: validBody },
      { webhookVerifier, guard: makeRealSmsGuard(), sender },
      { secret: WEBHOOK_SECRET, globalDailyLimit: 50 },
      nowSec * 1000,
    );
    expect(res.status).toBe(401);
    expect(sender.sendOtp).not.toHaveBeenCalled();
  });

  it("SECURITY-8: rejects old webhook signature (> 5 minutes)", async () => {
    const nowSec = 1_750_000_000;
    const oldSec = nowSec - 301;
    const headers = await signStandardWebhook(WEBHOOK_SECRET, "msg_old", oldSec, validBody);
    const sender: SmsSender = { sendOtp: vi.fn(async () => {}) };
    const res = await handleSendSmsHook(
      { headers, rawBody: validBody },
      { webhookVerifier, guard: makeRealSmsGuard(), sender },
      { secret: WEBHOOK_SECRET, globalDailyLimit: 50 },
      nowSec * 1000,
    );
    expect(res.status).toBe(401);
    expect(sender.sendOtp).not.toHaveBeenCalled();
  });

  it("SECURITY-9: rejects replayed webhook signature with same webhook-id", async () => {
    const nowSec = 1_750_000_000;
    const headers = await signStandardWebhook(WEBHOOK_SECRET, "msg_replay_1", nowSec, validBody);
    const guard = makeRealSmsGuard();
    const sender: SmsSender = { sendOtp: vi.fn(async () => {}) };

    const first = await handleSendSmsHook(
      { headers, rawBody: validBody },
      { webhookVerifier, guard, sender },
      { secret: WEBHOOK_SECRET, globalDailyLimit: 50 },
      nowSec * 1000,
    );
    expect(first.status).toBe(200);

    const replay = await handleSendSmsHook(
      { headers, rawBody: validBody },
      { webhookVerifier, guard, sender },
      { secret: WEBHOOK_SECRET, globalDailyLimit: 50 },
      (nowSec + 10) * 1000,
    );
    expect(replay.status).toBe(401);
    expect(sender.sendOtp).toHaveBeenCalledTimes(1);
  });

  it("validates Egyptian mobile numbers strictly (+20 followed by 10/11/12/15 and 8 digits)", () => {
    expect(isEgyptianMobile("+201012345678")).toBe(true);
    expect(isEgyptianMobile("+201112345678")).toBe(true);
    expect(isEgyptianMobile("+201212345678")).toBe(true);
    expect(isEgyptianMobile("+201512345678")).toBe(true);

    expect(isEgyptianMobile("+201312345678")).toBe(false);
    expect(isEgyptianMobile("+20101234567")).toBe(false);
    expect(isEgyptianMobile("+2010123456789")).toBe(false);
    expect(isEgyptianMobile("01012345678")).toBe(false);
    expect(isEgyptianMobile("+14155551234")).toBe(false);
  });

  it("enforces 1/60s per phone, 5/day per phone, and global daily cap with real SmsRateLimiter DO", async () => {
    const guard = makeRealSmsGuard();
    const sender: SmsSender = { sendOtp: vi.fn(async () => {}) };
    const verifier = webhookVerifier;
    let nowSec = 1_750_000_000;

    // 1st send succeeds
    const h1 = await signStandardWebhook(WEBHOOK_SECRET, "m1", nowSec, validBody);
    expect(
      (
        await handleSendSmsHook(
          { headers: h1, rawBody: validBody },
          { webhookVerifier: verifier, guard, sender },
          { secret: WEBHOOK_SECRET, globalDailyLimit: 6 },
          nowSec * 1000,
        )
      ).status,
    ).toBe(200);

    // 2nd send within 60s -> 429 hook error shape
    const h2 = await signStandardWebhook(WEBHOOK_SECRET, "m2", nowSec + 10, validBody);
    const r2 = await handleSendSmsHook(
      { headers: h2, rawBody: validBody },
      { webhookVerifier: verifier, guard, sender },
      { secret: WEBHOOK_SECRET, globalDailyLimit: 6 },
      (nowSec + 10) * 1000,
    );
    expect(r2.status).toBe(429);
    expect(r2.body).toEqual({
      error: { http_code: 429, message: "sms_rate_limited" },
    });

    // Sends 2..5 spaced by 65s succeed
    for (let i = 2; i <= 5; i++) {
      nowSec += 65;
      const hi = await signStandardWebhook(WEBHOOK_SECRET, `m-day-${i}`, nowSec, validBody);
      const ri = await handleSendSmsHook(
        { headers: hi, rawBody: validBody },
        { webhookVerifier: verifier, guard, sender },
        { secret: WEBHOOK_SECRET, globalDailyLimit: 6 },
        nowSec * 1000,
      );
      expect(ri.status).toBe(200);
    }

    // 6th send same phone same day -> 429 phone_daily_limit
    nowSec += 65;
    const h6 = await signStandardWebhook(WEBHOOK_SECRET, "m-day-6", nowSec, validBody);
    const r6 = await handleSendSmsHook(
      { headers: h6, rawBody: validBody },
      { webhookVerifier: verifier, guard, sender },
      { secret: WEBHOOK_SECRET, globalDailyLimit: 6 },
      nowSec * 1000,
    );
    expect(r6.status).toBe(429);

    // Different phone hits global limit after 1 more send (5 + 1 = 6)
    const body2 = JSON.stringify({ user: { id: "u-2", phone: "+201112345678" }, sms: { otp: "111222" } });
    const h7 = await signStandardWebhook(WEBHOOK_SECRET, "m-g1", nowSec, body2);
    expect(
      (
        await handleSendSmsHook(
          { headers: h7, rawBody: body2 },
          { webhookVerifier: verifier, guard, sender },
          { secret: WEBHOOK_SECRET, globalDailyLimit: 6 },
          nowSec * 1000,
        )
      ).status,
    ).toBe(200);

    const body3 = JSON.stringify({ user: { id: "u-3", phone: "+201212345678" }, sms: { otp: "333444" } });
    const h8 = await signStandardWebhook(WEBHOOK_SECRET, "m-g2", nowSec, body3);
    const r8 = await handleSendSmsHook(
      { headers: h8, rawBody: body3 },
      { webhookVerifier: verifier, guard, sender },
      { secret: WEBHOOK_SECRET, globalDailyLimit: 6 },
      nowSec * 1000,
    );
    expect(r8.status).toBe(429);
  });

  it("F2: canonicalizes digits without '+' to +20... so both spellings share one counter", async () => {
    const guard = makeRealSmsGuard();
    const sendOtp = vi.fn(async () => {});
    const sender: SmsSender = { sendOtp };
    const nowSec = 1_750_000_000;

    const noPlusBody = JSON.stringify({
      user: { id: "u-f2", phone: "201055551234" },
      sms: { otp: "123456" },
    });
    const h1 = await signStandardWebhook(WEBHOOK_SECRET, "f2-1", nowSec, noPlusBody);
    const r1 = await handleSendSmsHook(
      { headers: h1, rawBody: noPlusBody },
      { webhookVerifier, guard, sender },
      { secret: WEBHOOK_SECRET, globalDailyLimit: 50 },
      nowSec * 1000,
    );
    expect(r1.status).toBe(200);
    expect(sendOtp).toHaveBeenCalledWith("+201055551234", "123456");

    // Sending with '+' within 60s hits the SAME cooldown counter
    const withPlusBody = JSON.stringify({
      user: { id: "u-f2", phone: "+201055551234" },
      sms: { otp: "654321" },
    });
    const h2 = await signStandardWebhook(WEBHOOK_SECRET, "f2-2", nowSec + 10, withPlusBody);
    const r2 = await handleSendSmsHook(
      { headers: h2, rawBody: withPlusBody },
      { webhookVerifier, guard, sender },
      { secret: WEBHOOK_SECRET, globalDailyLimit: 50 },
      (nowSec + 10) * 1000,
    );
    expect(r2.status).toBe(429);
  });

  it("K2: canonicalizePhone matches every case in the shared table", () => {
    for (const c of canonicalPhoneCases) {
      expect(canonicalizePhone(c.input), `input=${JSON.stringify(c.input)}`).toBe(c.expected);
    }
  });

  it("K4: refunds SMS quota only on typed certainly-not-sent errors, keeps quota on timeouts/unknown errors, and keeps webhook id used in every case", async () => {
    const nowSec = 1_750_000_000;
    const body = JSON.stringify({
      user: { id: "u-k4", phone: "+201066661234" },
      sms: { otp: "777888" },
    });

    // Case 1: typed certainly-not-sent error (ConfiguredSmsSender -> not_configured)
    // refunds quota so a NEW webhook-id immediately succeeds, while the old webhook-id stays used (401).
    const guard1 = makeRealSmsGuard();
    const hNotSent = await signStandardWebhook(WEBHOOK_SECRET, "k4-not-sent-1", nowSec, body);
    const rNotSent = await handleSendSmsHook(
      { headers: hNotSent, rawBody: body },
      { webhookVerifier, guard: guard1, sender: new ConfiguredSmsSender("victorylink") },
      { secret: WEBHOOK_SECRET, globalDailyLimit: 1 },
      nowSec * 1000,
    );
    expect(rNotSent.status).toBe(503);

    // Same webhook-id must stay used -> 401
    const okSender: SmsSender = { sendOtp: vi.fn(async () => {}) };
    const rReplayAfterNotSent = await handleSendSmsHook(
      { headers: hNotSent, rawBody: body },
      { webhookVerifier, guard: guard1, sender: okSender },
      { secret: WEBHOOK_SECRET, globalDailyLimit: 1 },
      (nowSec + 1) * 1000,
    );
    expect(rReplayAfterNotSent.status).toBe(401);

    // New webhook-id succeeds immediately because quota was refunded
    const hFreshAfterNotSent = await signStandardWebhook(WEBHOOK_SECRET, "k4-not-sent-2", nowSec + 1, body);
    const rFreshAfterNotSent = await handleSendSmsHook(
      { headers: hFreshAfterNotSent, rawBody: body },
      { webhookVerifier, guard: guard1, sender: okSender },
      { secret: WEBHOOK_SECRET, globalDailyLimit: 1 },
      (nowSec + 1) * 1000,
    );
    expect(rFreshAfterNotSent.status).toBe(200);

    // Case 2: unknown error / timeout keeps quota AND keeps webhook-id used
    for (const [label, err] of [
      ["timeout", new DOMException("The operation timed out", "TimeoutError")],
      ["unknown", new Error("provider_down")],
    ] as const) {
      const guard = makeRealSmsGuard();
      const failingSender: SmsSender = {
        sendOtp: vi.fn(async () => {
          throw err;
        }),
      };
      const h1 = await signStandardWebhook(WEBHOOK_SECRET, `k4-${label}-1`, nowSec, body);
      const rFail = await handleSendSmsHook(
        { headers: h1, rawBody: body },
        { webhookVerifier, guard, sender: failingSender },
        { secret: WEBHOOK_SECRET, globalDailyLimit: 1 },
        nowSec * 1000,
      );
      expect(rFail.status).toBe(502);

      // Replaying same webhook-id -> 401
      const rReplay = await handleSendSmsHook(
        { headers: h1, rawBody: body },
        { webhookVerifier, guard, sender: okSender },
        { secret: WEBHOOK_SECRET, globalDailyLimit: 1 },
        (nowSec + 1) * 1000,
      );
      expect(rReplay.status).toBe(401);

      // New webhook-id -> 429 because quota was KEPT
      const h2 = await signStandardWebhook(WEBHOOK_SECRET, `k4-${label}-2`, nowSec + 1, body);
      const rKept = await handleSendSmsHook(
        { headers: h2, rawBody: body },
        { webhookVerifier, guard, sender: okSender },
        { secret: WEBHOOK_SECRET, globalDailyLimit: 1 },
        (nowSec + 1) * 1000,
      );
      expect(rKept.status).toBe(429);
    }
  });
});
