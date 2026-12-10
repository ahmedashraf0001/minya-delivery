import { describe, expect, it } from "vitest";
import { CourierRegistry } from "../src/modules/tracking/domain/courier-registry.js";
import {
  MAX_FRAME_BYTES,
  REMOVE_AFTER_MS,
  STALE_AFTER_MS,
  parseLocFrame,
  type LocFrame,
} from "../src/modules/tracking/domain/frames.js";
import {
  RECONNECT_CAP_MS,
  nextReconnectAction,
  reconnectDelayMs,
  shouldResetReconnectAttempt,
} from "../src/modules/tracking/domain/reconnect.js";
import { parseTicketPayload, validateTicketClaims } from "../src/modules/tracking/domain/ticket.js";
import { TokenBucket } from "../src/modules/tracking/domain/token-bucket.js";

describe("TokenBucket", () => {
  it("allows 10 immediate frames, drops the 11th, and refills at 1 per second up to capacity 10", () => {
    const t0 = 1_700_000_000_000;
    const bucket = new TokenBucket(t0);

    for (let i = 0; i < 10; i++) {
      expect(bucket.consume(t0)).toEqual({ allowed: true, shouldClose: false });
    }
    expect(bucket.consume(t0)).toEqual({ allowed: false, shouldClose: false });

    // Half a second later: still < 1 token
    expect(bucket.consume(t0 + 500)).toEqual({ allowed: false, shouldClose: false });

    // Full 1 second from t0: 1 token refilled
    expect(bucket.consume(t0 + 1000)).toEqual({ allowed: true, shouldClose: false });
    expect(bucket.consume(t0 + 1000)).toEqual({ allowed: false, shouldClose: false });

    // 30 seconds later: capped at 10 tokens, never exceeds capacity
    for (let i = 0; i < 10; i++) {
      expect(bucket.consume(t0 + 31_000)).toEqual({ allowed: true, shouldClose: false });
    }
    expect(bucket.consume(t0 + 31_000)).toEqual({ allowed: false, shouldClose: false });
  });

  it("signals close (4008) on the 50th drop within a 60 s sliding window, and expires old drops", () => {
    const t0 = 1_700_000_000_000;
    const bucket = new TokenBucket(t0);

    // Exhaust 10 tokens
    for (let i = 0; i < 10; i++) {
      bucket.consume(t0);
    }
    // 49 drops at t0 -> not closed yet
    for (let i = 0; i < 49; i++) {
      expect(bucket.consume(t0)).toEqual({ allowed: false, shouldClose: false });
    }

    // 61 seconds later, those 49 drops aged out of the 60 s window
    const tLater = t0 + 61_000;
    for (let i = 0; i < 10; i++) {
      expect(bucket.consume(tLater)).toEqual({ allowed: true, shouldClose: false });
    }
    for (let i = 0; i < 49; i++) {
      expect(bucket.consume(tLater)).toEqual({ allowed: false, shouldClose: false });
    }
    // 50th drop inside the new 60 s window triggers shouldClose
    expect(bucket.consume(tLater + 100)).toEqual({ allowed: false, shouldClose: true });
  });
});

describe("CourierRegistry and delta building", () => {
  const makeLoc = (s: number, ts: number, lat: number, st: "free" | "busy" = "busy"): LocFrame => ({
    t: "loc",
    s,
    ts,
    st,
    p: [[0, lat, 31_350_000, 90, 80, 5]],
  });

  it("coalesces multiple updates for one courier into a single delta entry with newest values", () => {
    const registry = new CourierRegistry();
    const t0 = 1_700_000_000_000;

    registry.recordLocation("c-1", makeLoc(1, t0, 30_500_000, "free"), t0, true);
    registry.recordLocation("c-1", makeLoc(2, t0 + 500, 30_510_000, "busy"), t0 + 500, true);

    expect(registry.hasDirty()).toBe(true);
    const delta = registry.flushDelta(t0 + 2000);
    expect(delta).toEqual({
      t: "delta",
      now: t0 + 2000,
      c: [["c-1", "busy", t0 + 500, 30_510_000, 31_350_000, 90, 80, 5, 1]],
      gone: [],
    });

    expect(registry.hasDirty()).toBe(false);
    expect(registry.flushDelta(t0 + 4000)).toBeNull();
  });

  it("marks courier stale at 90 s and removes it into gone at 15 min", () => {
    const registry = new CourierRegistry();
    const t0 = 1_700_000_000_000;

    registry.recordLocation("c-1", makeLoc(1, t0, 30_500_000), t0, true);
    registry.flushDelta(t0 + 1000);

    expect(registry.nextDueMs()).toBe(t0 + STALE_AFTER_MS);
    expect(registry.sweep(t0 + STALE_AFTER_MS - 1, true)).toEqual({ wentStale: [], removed: [] });

    const staleSweep = registry.sweep(t0 + STALE_AFTER_MS + 5_000, true);
    expect(staleSweep).toEqual({
      wentStale: [{ courierId: "c-1", at: t0 + STALE_AFTER_MS }],
      removed: [],
    });

    const staleDelta = registry.flushDelta(t0 + STALE_AFTER_MS);
    expect(staleDelta?.c).toEqual([
      ["c-1", "busy", t0, 30_500_000, 31_350_000, 90, 80, 5, 0],
    ]);
    expect(staleDelta?.gone).toEqual([]);
    expect(registry.nextDueMs()).toBe(t0 + REMOVE_AFTER_MS);

    const removeSweep = registry.sweep(t0 + REMOVE_AFTER_MS, true);
    expect(removeSweep).toEqual({ wentStale: [], removed: ["c-1"] });

    const goneDelta = registry.flushDelta(t0 + REMOVE_AFTER_MS);
    expect(goneDelta).toEqual({
      t: "delta",
      now: t0 + REMOVE_AFTER_MS,
      c: [],
      gone: ["c-1"],
    });
    expect(registry.nextDueMs()).toBeNull();
  });

  it("marks every hydrated courier dirty after a rebuild", () => {
    const registry = new CourierRegistry();
    const t0 = 1_700_000_000_000;
    registry.hydrate({
      state: ["c-1", "busy", t0, 30_500_000, 31_350_000, 90, 80, 5, 1],
      lastSeenMs: t0,
    });
    registry.hydrate({
      state: ["c-2", "free", t0, 30_510_000, 31_360_000, 180, 40, 5, 0],
      lastSeenMs: t0,
    });
    expect(registry.hasDirty()).toBe(true);
    const delta = registry.flushDelta(t0 + 2000);
    expect(delta?.c.map((entry) => entry[0]).sort()).toEqual(["c-1", "c-2"]);
    expect(delta?.gone).toEqual([]);
  });
});

describe("Reconnect full jitter and close code rules", () => {
  it("computes full jitter bounds random(0, min(30 s, 4 s * 2^attempt))", () => {
    expect(reconnectDelayMs(0, () => 0)).toBe(0);
    expect(reconnectDelayMs(0, () => 0.9999)).toBeLessThan(4_000);
    expect(reconnectDelayMs(0, () => 0.5)).toBe(2_000);

    expect(reconnectDelayMs(1, () => 0.5)).toBe(4_000);
    expect(reconnectDelayMs(2, () => 0.5)).toBe(8_000);
    expect(reconnectDelayMs(3, () => 0.5)).toBe(15_000); // min(30_000, 32_000) * 0.5
    expect(reconnectDelayMs(10, () => 0.9999)).toBeLessThan(RECONNECT_CAP_MS);
    expect(reconnectDelayMs(10, () => 0.5)).toBe(15_000);
  });

  it("resets attempt after 30 s stable connection and classifies close codes", () => {
    expect(shouldResetReconnectAttempt(29_999)).toBe(false);
    expect(shouldResetReconnectAttempt(30_000)).toBe(true);

    expect(nextReconnectAction(4001)).toBe("stop");
    expect(nextReconnectAction(4002)).toBe("cooldown_60s");
    expect(nextReconnectAction(4003)).toBe("refresh_ticket");
    expect(nextReconnectAction(4008)).toBe("cooldown_60s");
    expect(nextReconnectAction(1006)).toBe("backoff");
  });
});

describe("Frame and ticket validation", () => {
  it("rejects frames over 4 KB, 21 points, out-of-range latitude, and non-ascending dt", () => {
    const valid = parseLocFrame(
      JSON.stringify({
        t: "loc",
        s: 1,
        ts: 1_700_000_000_000,
        st: "busy",
        p: [
          [-2000, 30_500_000, 31_350_000, 120, 75, 6],
          [0, 30_500_100, 31_350_100, 121, 76, 5],
        ],
      }),
    );
    expect(valid.ok).toBe(true);

    // > 4 KB
    expect(parseLocFrame("x".repeat(MAX_FRAME_BYTES + 1)).ok).toBe(false);

    // 21 points
    const p21 = Array.from({ length: 21 }, (_, i) => [i * 1000, 30_500_000, 31_350_000, 0, 50, 5]);
    expect(
      parseLocFrame(JSON.stringify({ t: "loc", s: 1, ts: 1_700_000_000_000, st: "busy", p: p21 })).ok,
    ).toBe(false);

    // latitude out of range
    expect(
      parseLocFrame(
        JSON.stringify({
          t: "loc",
          s: 1,
          ts: 1_700_000_000_000,
          st: "busy",
          p: [[0, 90_000_001, 31_350_000, 0, 50, 5]],
        }),
      ).ok,
    ).toBe(false);

    // non-ascending dt
    expect(
      parseLocFrame(
        JSON.stringify({
          t: "loc",
          s: 1,
          ts: 1_700_000_000_000,
          st: "busy",
          p: [
            [1000, 30_500_000, 31_350_000, 0, 50, 5],
            [1000, 30_500_100, 31_350_100, 0, 50, 5],
          ],
        }),
      ).ok,
    ).toBe(false);
  });

  it("validates ticket payload shape, expiry, and city match", () => {
    const customer = parseTicketPayload({
      role: "customer",
      sub: "u-1",
      city: "minya",
      courierId: "c-1",
      orderId: "o-1",
      exp: 1000,
      sessionExp: 2000,
    });
    expect(customer).not.toBeNull();
    expect(validateTicketClaims(customer!, "minya", 999_000)).toEqual({ ok: true });
    expect(validateTicketClaims(customer!, "cairo", 999_000)).toEqual({
      ok: false,
      reason: "city_mismatch",
    });
    expect(validateTicketClaims(customer!, "minya", 1001_000)).toEqual({
      ok: false,
      reason: "expired",
    });

    // Customer without courierId is malformed
    expect(
      parseTicketPayload({
        role: "customer",
        sub: "u-1",
        city: "minya",
        orderId: "o-1",
        exp: 1000,
        sessionExp: 2000,
      }),
    ).toBeNull();

    // Ticket ids: 128 chars allowed, 129 chars rejected
    expect(
      parseTicketPayload({
        role: "courier",
        sub: "c".repeat(128),
        city: "minya",
        exp: 1000,
        sessionExp: 2000,
      }),
    ).not.toBeNull();
    expect(
      parseTicketPayload({
        role: "courier",
        sub: "c".repeat(129),
        city: "minya",
        exp: 1000,
        sessionExp: 2000,
      }),
    ).toBeNull();
    expect(
      parseTicketPayload({
        role: "customer",
        sub: "u-1",
        city: "minya",
        courierId: "k".repeat(129),
        orderId: "o-1",
        exp: 1000,
        sessionExp: 2000,
      }),
    ).toBeNull();
  });
});
