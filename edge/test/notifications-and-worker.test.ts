import { SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConfiguredSmsSender,
  LocalSmsSender,
  type JwkKey,
} from "../src/modules/identity/index.js";
import {
  FcmPushSender,
  NoopPushSender,
  parseOutboxDispatch,
  relayOutboxUseCase,
  runScheduledMaintenanceUseCase,
  type OutboxRow,
  type OutboxStore,
  type PushSender,
  type RealtimeEventPublisher,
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

async function makeEs256Identity(sub: string, kid = "kid-w-test") {
  const pair = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pub = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JwkKey;
  const jwk: JwkKey = {
    kty: "EC",
    crv: "P-256",
    x: pub.x,
    y: pub.y,
    kid,
    alg: "ES256",
    use: "sig",
  };
  const nowSec = Math.floor(Date.now() / 1000);
  const input = `${b64urlJson({ alg: "ES256", typ: "JWT", kid })}.${b64urlJson({
    sub,
    iss: "https://supabase.test/auth/v1",
    aud: "authenticated",
    role: "authenticated",
    exp: nowSec + 600,
  })}`;
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    pair.privateKey,
    enc.encode(input),
  );
  return { jwk, token: `${input}.${b64url(new Uint8Array(sig))}` };
}

async function signWebhook(
  secret: string,
  webhookId: string,
  tsSec: number,
  rawBody: string,
): Promise<Record<string, string>> {
  const b64 = secret.replace(/^v1,/, "").replace(/^whsec_/, "");
  const bin = atob(b64);
  const keyBytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) keyBytes[i] = bin.charCodeAt(i);
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, enc.encode(`${webhookId}.${tsSec}.${rawBody}`)),
  );
  let sigBin = "";
  for (let i = 0; i < sig.length; i++) sigBin += String.fromCharCode(sig[i]!);
  return {
    "webhook-id": webhookId,
    "webhook-timestamp": String(tsSec),
    "webhook-signature": `v1,${btoa(sigBin)}`,
    "Content-Type": "application/json",
  };
}

function makeOutboxRow(overrides: Partial<OutboxRow> = {}): OutboxRow {
  const eventId = overrides.event_id ?? "evt-1";
  const orderId = overrides.order_id ?? "ord-1";
  const cityId = overrides.city_id ?? "city-1";
  return {
    id: overrides.id ?? "ob-1",
    city_id: cityId,
    order_id: orderId,
    event_id: eventId,
    topic: overrides.topic ?? "order.changed",
    payload: overrides.payload ?? {
      event_id: eventId,
      order_id: orderId,
      city_id: cityId,
      action: "accept_offer",
      from_state: "offered",
      to_state: "accepted",
      version: 4,
      actor_id: "cour-1",
      actor_role: "courier",
      customer_id: "cust-1",
      courier_id: "cour-1",
    },
    attempts: overrides.attempts ?? 1,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("W5 Notifications: outbox parsing, relay isolation, push adapters", () => {
  it("parses outbox rows into PII-free evt frames and scopes customer/courier recipients", () => {
    const accepted = parseOutboxDispatch(makeOutboxRow());
    expect(accepted).toEqual({
      cityId: "city-1",
      frame: { t: "evt", id: "evt-1", o: "ord-1", v: 4, k: "accept_offer" },
      customerId: "cust-1",
      courierIds: ["cour-1"],
      actorRole: "courier",
      courierId: "cour-1",
    });
    expect(Object.keys(accepted!.frame).sort()).toEqual(["id", "k", "o", "t", "v"]);

    // Internal dispatch offer event is hidden from customer, delivered to offered courier
    const offered = parseOutboxDispatch(
      makeOutboxRow({
        payload: {
          event_id: "evt-2",
          order_id: "ord-1",
          city_id: "city-1",
          action: "offer",
          from_state: "approved",
          to_state: "offered",
          version: 3,
          actor_id: "adm-1",
          actor_role: "admin",
          customer_id: "cust-1",
          courier_id: "cour-1",
        },
      }),
    );
    expect(offered?.customerId).toBeUndefined();
    expect(offered?.courierIds).toEqual(["cour-1"]);

    // decline_offer clears courier_id in DB but actor_role=courier carries the courier's id
    const declined = parseOutboxDispatch(
      makeOutboxRow({
        payload: {
          event_id: "evt-3",
          order_id: "ord-1",
          city_id: "city-1",
          action: "decline_offer",
          from_state: "offered",
          to_state: "approved",
          version: 4,
          actor_id: "cour-1",
          actor_role: "courier",
          customer_id: "cust-1",
          courier_id: null,
        },
      }),
    );
    expect(declined?.customerId).toBeUndefined();
    expect(declined?.courierIds).toEqual(["cour-1"]);
  });

  it("isolates failed outbox rows so one failure does not block others, and cron runs expireOffers + relay", async () => {
    const row1 = makeOutboxRow({ id: "ob-fail", event_id: "e-fail" });
    const row2 = makeOutboxRow({ id: "ob-ok", event_id: "e-ok", order_id: "ord-2" });

    const store: OutboxStore = {
      claimOutbox: vi.fn(async () => [row1, row2]),
      markDelivered: vi.fn(async (ids) => ids.length),
      failOutbox: vi.fn(async () => 1),
      expireOffers: vi.fn(async () => 2),
    };
    const publisher: RealtimeEventPublisher = {
      publishEvent: vi.fn(async (input) => {
        if (input.frame.id === "e-fail") {
          throw new Error("hub_rpc_timeout");
        }
      }),
    };
    const pushSender: PushSender = {
      send: vi.fn(async () => {}),
    };

    const summary = await relayOutboxUseCase({ store, publisher, pushSender }, 50);
    expect(summary).toEqual({ claimed: 2, delivered: 1, failed: 1 });
    expect(store.failOutbox).toHaveBeenCalledWith("ob-fail", "hub_rpc_timeout");
    expect(store.markDelivered).toHaveBeenCalledWith(["ob-ok"]);
    expect(pushSender.send).toHaveBeenCalledTimes(1);

    const cronRes = await runScheduledMaintenanceUseCase({ store, publisher, pushSender });
    expect(store.expireOffers).toHaveBeenCalledTimes(1);
    expect(cronRes.expiredOffers).toBe(2);
  });

  it("G1: marks each row delivered right after publish, runs rows in parallel with bounded concurrency, times out stuck hub calls, and treats push failure as best-effort", async () => {
    const events: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;

    const rows = Array.from({ length: 6 }, (_, i) =>
      makeOutboxRow({ id: `ob-${i}`, event_id: `e-${i}`, order_id: `ord-${i}` }),
    );
    const store: OutboxStore = {
      claimOutbox: vi.fn(async () => rows),
      markDelivered: vi.fn(async (ids) => {
        events.push(`delivered:${ids.join(",")}`);
        return ids.length;
      }),
      failOutbox: vi.fn(async () => 1),
      expireOffers: vi.fn(async () => 0),
    };
    const publisher: RealtimeEventPublisher = {
      publishEvent: vi.fn(async (input) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        events.push(`publish:${input.frame.id}`);
        await new Promise((r) => setTimeout(r, 15));
        inFlight -= 1;
      }),
    };
    const pushSender: PushSender = {
      send: vi.fn(async (msg) => {
        events.push(`push:${msg.frame.id}`);
        throw new Error("fcm_transient_500");
      }),
    };

    const summary = await relayOutboxUseCase({ store, publisher, pushSender }, 50);
    expect(summary).toEqual({ claimed: 6, delivered: 6, failed: 0 });
    // Parallel (>1) but bounded (<= 4)
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(4);
    // Each row marked delivered individually BEFORE its push runs
    expect(store.markDelivered).toHaveBeenCalledTimes(6);
    expect(store.failOutbox).not.toHaveBeenCalled();
    expect(events.indexOf("delivered:ob-0")).toBeLessThan(events.indexOf("push:e-0"));

    // Stuck hub call times out
    const stuckStore: OutboxStore = {
      claimOutbox: vi.fn(async () => [makeOutboxRow({ id: "ob-stuck", event_id: "e-stuck" })]),
      markDelivered: vi.fn(async () => 1),
      failOutbox: vi.fn(async () => 1),
      expireOffers: vi.fn(async () => 0),
    };
    const stuckPub: RealtimeEventPublisher = {
      publishEvent: () => new Promise(() => {}),
    };
    const stuckRes = await relayOutboxUseCase(
      { store: stuckStore, publisher: stuckPub, pushSender: new NoopPushSender() },
      50,
      { hubTimeoutMs: 50 },
    );
    expect(stuckRes).toEqual({ claimed: 1, delivered: 0, failed: 1 });
    expect(stuckStore.failOutbox).toHaveBeenCalledWith("ob-stuck", "hub_publish_timeout");
  });

  it("H1: relay loads device tokens for recipients and disables tokens FCM reports as UNREGISTERED", async () => {
    const rsaPair = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const pkcs8 = new Uint8Array(
      (await crypto.subtle.exportKey("pkcs8", rsaPair.privateKey)) as ArrayBuffer,
    );
    let pemBin = "";
    for (let i = 0; i < pkcs8.length; i++) pemBin += String.fromCharCode(pkcs8[i]!);
    const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(pemBin)}\n-----END PRIVATE KEY-----`;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "ya29.tok", expires_in: 3600 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      const body = JSON.parse(String(init?.body)) as { message: { token: string } };
      if (body.message.token === "tok-dead") {
        return new Response(
          JSON.stringify({
            error: {
              code: 404,
              status: "NOT_FOUND",
              details: [{ "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", errorCode: "UNREGISTERED" }],
            },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ name: "projects/p/messages/1" }), { status: 200 });
    });

    const fcm = new FcmPushSender(
      { projectId: "p", clientEmail: "a@b.iam.gserviceaccount.com", privateKeyPem: pem },
      fetchMock as unknown as typeof fetch,
    );
    const disabled: string[][] = [];
    const store: OutboxStore = {
      claimOutbox: vi.fn(async () => [makeOutboxRow({ id: "ob-h1", event_id: "e-h1" })]),
      markDelivered: vi.fn(async () => 1),
      failOutbox: vi.fn(async () => 1),
      expireOffers: vi.fn(async () => 0),
    };
    const deviceTokenStore = {
      getActiveTokensForUsers: vi.fn(async () => [
        { user_id: "cust-1", platform: "android" as const, token: "tok-dead" },
        { user_id: "cour-1", platform: "web" as const, token: "tok-live" },
      ]),
      disableTokens: vi.fn(async (tokens: string[]) => {
        disabled.push(tokens);
        return tokens.length;
      }),
    };

    const res = await relayOutboxUseCase({
      store,
      publisher: { publishEvent: vi.fn(async () => {}) },
      pushSender: fcm,
      deviceTokenStore,
    });
    expect(res).toEqual({ claimed: 1, delivered: 1, failed: 0 });
    // accept_offer is the courier's own doing: only the customer is told, with words the phone shows.
    expect(deviceTokenStore.getActiveTokensForUsers).toHaveBeenCalledWith(["cust-1"]);
    expect(disabled).toEqual([["tok-dead"]]);
    const sent = fetchMock.mock.calls
      .filter(([input]) => String(input).includes("messages:send"))
      .map(([, init]) => JSON.parse(String(init?.body)) as { message?: { notification?: { title: string } } });
    expect(sent[0]?.message?.notification?.title).toBe("مندوب قبل طلبك");
  });

  it("records the inbox and sends couriers the raw offer only", async () => {
    const recorded: unknown[] = [];
    const sends: { deviceTokens: string[]; notices?: { token: string; title: string }[] }[] = [];
    const store: OutboxStore = {
      claimOutbox: vi.fn(async () => [
        makeOutboxRow({
          id: "ob-o",
          event_id: "e-o",
          payload: {
            event_id: "e-o", order_id: "ord-1", city_id: "city-1", action: "offer", version: 3,
            actor_id: "adm-1", actor_role: "admin", customer_id: "cust-1", courier_id: "cour-1",
          },
        }),
        makeOutboxRow({
          id: "ob-c",
          event_id: "e-c",
          payload: {
            event_id: "e-c", order_id: "ord-1", city_id: "city-1", action: "cancel", version: 4,
            actor_id: "adm-1", actor_role: "admin", customer_id: "cust-1", courier_id: "cour-1",
          },
        }),
      ]),
      markDelivered: vi.fn(async () => 1),
      failOutbox: vi.fn(async () => 1),
      expireOffers: vi.fn(async () => 0),
    };
    await relayOutboxUseCase(
      {
        store,
        publisher: { publishEvent: vi.fn(async () => {}) },
        pushSender: { send: vi.fn(async (m) => void sends.push(m)) },
        deviceTokenStore: {
          getActiveTokensForUsers: vi.fn(async (ids: string[]) =>
            ids.map((id) => ({ user_id: id, platform: "android" as const, token: `tok-${id}` }))),
          disableTokens: vi.fn(async () => 0),
        },
        notificationStore: { recordNotifications: vi.fn(async (rows) => (recorded.push(...rows), rows.length)) },
      },
      50,
      { concurrency: 1 },
    );
    const offer = sends.find((s) => s.deviceTokens.length > 0)!;
    expect(offer.deviceTokens).toEqual(["tok-cour-1"]);
    expect(offer.notices).toEqual([]);
    const cancel = sends.find((s) => (s.notices?.length ?? 0) > 0)!;
    expect(cancel.notices!.map((n) => n.token).sort()).toEqual(["tok-cour-1", "tok-cust-1"]);
    expect(recorded).toHaveLength(2);
    expect(recorded).toContainEqual(expect.objectContaining({ user_id: "cust-1", action: "cancel", title: "الإدارة لغت طلبك" }));
  });

  it("G8: several commands at once coalesce into one relay run, not one each", async () => {
    const { createCoalescedRelayRunner } = await import("../src/modules/notifications/index.js");
    let runs = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const runner = createCoalescedRelayRunner(async () => {
      runs += 1;
      if (runs === 1) await gate;
      return { claimed: 1, delivered: 1, failed: 0 };
    });

    const p1 = runner();
    const p2 = runner();
    const p3 = runner();
    const p4 = runner();
    const p5 = runner();
    expect(runs).toBe(1);
    release();
    await Promise.all([p1, p2, p3, p4, p5]);
    // At most 1 active run + 1 trailing drain, never 5
    expect(runs).toBeLessThanOrEqual(2);
  });

  it("K5: trigger arriving in the microtask window right as active run finishes is never lost", async () => {
    const { createCoalescedRelayRunner } = await import("../src/modules/notifications/index.js");
    let runs = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const runner = createCoalescedRelayRunner(async () => {
      runs += 1;
      if (runs === 1) await gate;
      return runs;
    });

    const p1 = runner();
    let p2: Promise<number> | undefined;
    // Queue a trigger right in the microtask window after run() resolves and execute() exits its loop,
    // before any trailing .finally() handler could clear `active`.
    gate.then(() => {
      queueMicrotask(() => {
        p2 = runner();
      });
    });

    release();
    await p1;
    await p2;
    expect(runs).toBe(2);
  });

  it("K7: scheduled maintenance prunes disabled device tokens older than 30 days", async () => {
    const store: OutboxStore = {
      claimOutbox: vi.fn(async () => []),
      markDelivered: vi.fn(async () => 0),
      failOutbox: vi.fn(async () => 0),
      expireOffers: vi.fn(async () => 0),
    };
    const deviceTokenStore = {
      getActiveTokensForUsers: vi.fn(async () => []),
      disableTokens: vi.fn(async () => 0),
      pruneDisabledTokens: vi.fn(async () => 3),
    };
    const res = await runScheduledMaintenanceUseCase({
      store,
      publisher: { publishEvent: vi.fn(async () => {}) },
      pushSender: new NoopPushSender(),
      deviceTokenStore,
    });
    expect(deviceTokenStore.pruneDisabledTokens).toHaveBeenCalledTimes(1);
    expect((res as { prunedDeviceTokens?: number }).prunedDeviceTokens).toBe(3);
  });

  it("NoopPushSender logs push_disabled once; FcmPushSender exchanges RS256 JWT and sends PII-free data message", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const noop = new NoopPushSender();
    await noop.send({
      cityId: "c1",
      frame: { t: "evt", id: "e1", o: "o1", v: 1, k: "create_order" },
      courierIds: [],
      deviceTokens: [],
    });
    await noop.send({
      cityId: "c1",
      frame: { t: "evt", id: "e2", o: "o1", v: 2, k: "start_review" },
      courierIds: [],
      deviceTokens: [],
    });
    const disabledLogs = logSpy.mock.calls.filter((c) =>
      String(c[0]).includes("push_disabled"),
    );
    expect(disabledLogs).toHaveLength(1);

    // Real RSA key for FcmPushSender OAuth2 JWT signing test
    const rsaPair = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const pkcs8 = new Uint8Array(
      (await crypto.subtle.exportKey("pkcs8", rsaPair.privateKey)) as ArrayBuffer,
    );
    let pemBin = "";
    for (let i = 0; i < pkcs8.length; i++) pemBin += String.fromCharCode(pkcs8[i]!);
    const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(pemBin)}\n-----END PRIVATE KEY-----`;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) {
        return new Response(
          JSON.stringify({ access_token: "ya29.fake-token", expires_in: 3600 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("fcm.googleapis.com/v1/projects/proj-test/messages:send")) {
        const body = JSON.parse(String(init?.body)) as {
          message: { token: string; data: Record<string, string> };
        };
        expect(body.message.token).toBe("fcm-device-tok-1");
        expect(body.message.data).toEqual({
          t: "evt",
          id: "e1",
          o: "o1",
          v: "3",
          k: "accept_offer",
        });
        return new Response(JSON.stringify({ name: "projects/proj-test/messages/1" }), {
          status: 200,
        });
      }
      return new Response("unexpected", { status: 500 });
    });

    const fcm = new FcmPushSender(
      {
        projectId: "proj-test",
        clientEmail: "fcm@proj-test.iam.gserviceaccount.com",
        privateKeyPem: pem,
      },
      fetchMock as unknown as typeof fetch,
    );
    await fcm.send({
      cityId: "city-1",
      frame: { t: "evt", id: "e1", o: "o1", v: 3, k: "accept_offer" },
      customerId: "cust-1",
      courierIds: ["cour-1"],
      deviceTokens: ["fcm-device-tok-1"],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("LocalSmsSender refuses non-local environments without logging OTP; ConfiguredSmsSender throws not_configured", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    const prodLocal = new LocalSmsSender("production");
    await expect(prodLocal.sendOtp("+201012345678", "998877")).rejects.toThrow(
      "local_sms_forbidden",
    );
    expect(logSpy).not.toHaveBeenCalled();

    const configured = new ConfiguredSmsSender("victorylink");
    await expect(configured.sendOtp("+201012345678", "998877")).rejects.toThrow(
      "not_configured",
    );
    expect(logSpy).not.toHaveBeenCalled();
  });
});

describe("Worker HTTP integration: W3, W4, W7 DO, W8 rate limit, W9 JSON logs", () => {
  it("enforces Idempotency-Key, 32 KB limit, X-Correlation-Id, forwards user JWT to PostgREST, and logs one PII-free JSON line", async () => {
    const { jwk, token } = await makeEs256Identity(
      "30000000-0000-4000-8000-000000000011",
      "kid-http-1",
    );

    const logLines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((msg: unknown) => {
      logLines.push(String(msg));
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/rest/v1/rpc/create_order")) {
        const headers = new Headers(init?.headers);
        expect(headers.get("Authorization")).toBe(`Bearer ${token}`);
        expect(headers.get("Content-Profile")).toBe("api");
        return new Response(
          JSON.stringify({
            id: "50000000-0000-4000-8000-000000000001",
            state: "submitted",
            version: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/rest/v1/rpc/claim_outbox")) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    // Missing Idempotency-Key -> 400 + generated X-Correlation-Id
    const missingKey = await SELF.fetch("https://example.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        city_id: "10000000-0000-4000-8000-000000000001",
        address_id: "40000000-0000-4000-8000-000000000001",
        request_text: "Secret medicine name",
        budget_piastres: 5000,
        payment_method: "cash",
      }),
    });
    expect(missingKey.status).toBe(400);
    expect(missingKey.headers.get("X-Correlation-Id")).toBeTruthy();

    // > 32 KB body -> 413
    const huge = await SELF.fetch("https://example.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Idempotency-Key": "60000000-0000-4000-8000-000000000001",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ pad: "x".repeat(33 * 1024) }),
    });
    expect(huge.status).toBe(413);

    // Valid POST /v1/orders with caller X-Correlation-Id -> 201
    const ok = await SELF.fetch("https://example.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Idempotency-Key": "60000000-0000-4000-8000-000000000002",
        "X-Correlation-Id": "corr-trace-12345",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        city_id: "10000000-0000-4000-8000-000000000001",
        address_id: "40000000-0000-4000-8000-000000000001",
        request_text: "Sensitive order text +201099998888",
        budget_piastres: 5000,
        payment_method: "cash",
      }),
    });
    expect(ok.status).toBe(201);
    expect(ok.headers.get("X-Correlation-Id")).toBe("corr-trace-12345");

    // Verify W9 structured JSON log line contains required fields and ZERO PII/token/body
    const reqLogRaw = logLines.find((l) => l.includes("corr-trace-12345"));
    expect(reqLogRaw).toBeTruthy();
    const reqLog = JSON.parse(reqLogRaw!) as Record<string, unknown>;
    expect(reqLog.correlation_id).toBe("corr-trace-12345");
    expect(reqLog.route).toBe("/v1/orders");
    expect(reqLog.status).toBe(201);
    expect(typeof reqLog.duration_ms).toBe("number");
    expect(reqLog.user_id).toBe("30000000-0000-4000-8000-000000000011");
    expect(reqLogRaw).not.toContain(token);
    expect(reqLogRaw).not.toContain("Sensitive order text");
    expect(reqLogRaw).not.toContain("+201099998888");
  });

  it("enforces W8 120/min command rate limit with 429 + Retry-After", async () => {
    const userId = crypto.randomUUID();
    const { jwk, token } = await makeEs256Identity(userId, `kid-rl-${Date.now()}`);

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({ id: "shift-1", started_at: new Date().toISOString() }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    for (let i = 0; i < 120; i++) {
      const r = await SELF.fetch("https://example.com/v1/shifts/start", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(r.status).toBe(200);
    }

    const limited = await SELF.fetch("https://example.com/v1/shifts/start", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
  });

  it("enforces W7 Send-SMS hook through real SmsRateLimiter DO (200 -> replay 401 -> 60s cooldown 429)", async () => {
    const secret = "v1,whsec_dGVzdC1zZW5kLXNtcy1ob29rLXNlY3JldC0zMmI=";
    const nowSec = Math.floor(Date.now() / 1000);
    const phone = `+2010${String(Date.now()).slice(-8)}`;
    const body = JSON.stringify({ user: { id: "u-do", phone }, sms: { otp: "123456" } });

    const h1 = await signWebhook(secret, `wh-do-1-${Date.now()}`, nowSec, body);
    const r1 = await SELF.fetch("https://example.com/v1/hooks/send-sms", {
      method: "POST",
      headers: h1,
      body,
    });
    expect(r1.status).toBe(200);

    // Exact replay rejected with 401
    const rReplay = await SELF.fetch("https://example.com/v1/hooks/send-sms", {
      method: "POST",
      headers: h1,
      body,
    });
    expect(rReplay.status).toBe(401);

    // New webhook-id within 60s for same phone -> 429 hook error shape
    const h2 = await signWebhook(secret, `wh-do-2-${Date.now()}`, nowSec, body);
    const r2 = await SELF.fetch("https://example.com/v1/hooks/send-sms", {
      method: "POST",
      headers: h2,
      body,
    });
    expect(r2.status).toBe(429);
    expect(await r2.json()).toEqual({
      error: { http_code: 429, message: "sms_rate_limited" },
    });
  });
});
