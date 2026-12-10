import { DurableObject } from "cloudflare:workers";
import type { Env } from "../../../env.js";
import type {
  SmsGuard,
  SmsQuotaRollback,
  SmsRateLimitResult,
} from "../application/ports.js";

const PHONE_COOLDOWN_MS = 60_000;
const PHONE_DAILY_LIMIT = 5;

function utcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function secondsUntilNextUtcDay(nowMs: number): number {
  const d = new Date(nowMs);
  const nextMidnight = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate() + 1,
    0,
    0,
    0,
    0,
  );
  return Math.max(1, Math.ceil((nextMidnight - nowMs) / 1000));
}

export class SmsRateLimiter extends DurableObject<Env> implements SmsGuard {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS seen_webhooks (
        webhook_id TEXT PRIMARY KEY,
        expires_at_ms INTEGER NOT NULL
      )`,
    );
    this.ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS phone_limits (
        phone TEXT PRIMARY KEY,
        last_sent_ms INTEGER NOT NULL,
        day_key TEXT NOT NULL,
        day_count INTEGER NOT NULL
      )`,
    );
    this.ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS global_daily (
        day_key TEXT PRIMARY KEY,
        day_count INTEGER NOT NULL
      )`,
    );
  }

  async claimWebhookId(
    webhookId: string,
    nowMs: number,
    ttlMs: number,
  ): Promise<boolean> {
    const sql = this.ctx.storage.sql;
    let claimed = false;
    this.ctx.storage.transactionSync(() => {
      sql.exec("DELETE FROM seen_webhooks WHERE expires_at_ms <= ?", nowMs);
      const existing = sql
        .exec<{ webhook_id: string }>(
          "SELECT webhook_id FROM seen_webhooks WHERE webhook_id = ?",
          webhookId,
        )
        .toArray();
      if (existing.length > 0) {
        claimed = false;
        return;
      }
      sql.exec(
        "INSERT INTO seen_webhooks (webhook_id, expires_at_ms) VALUES (?, ?)",
        webhookId,
        nowMs + ttlMs,
      );
      claimed = true;
    });
    return claimed;
  }

  async checkAndConsumeSmsQuota(
    phone: string,
    nowMs: number,
    globalDailyLimit: number,
  ): Promise<SmsRateLimitResult> {
    const sql = this.ctx.storage.sql;
    const day = utcDayKey(nowMs);
    let result: SmsRateLimitResult = {
      allowed: true,
      rollback: {
        phone,
        dayKey: day,
        consumedAtMs: nowMs,
        prevLastSentMs: null,
        prevDayKey: null,
        prevPhoneDayCount: 0,
      },
    };

    this.ctx.storage.transactionSync(() => {
      const phoneRows = sql
        .exec<{ last_sent_ms: number; day_key: string; day_count: number }>(
          "SELECT last_sent_ms, day_key, day_count FROM phone_limits WHERE phone = ?",
          phone,
        )
        .toArray();
      const phoneRow = phoneRows[0];
      const currentPhoneDayCount =
        phoneRow && phoneRow.day_key === day ? phoneRow.day_count : 0;

      if (phoneRow && nowMs - phoneRow.last_sent_ms < PHONE_COOLDOWN_MS) {
        result = {
          allowed: false,
          reason: "phone_cooldown",
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((PHONE_COOLDOWN_MS - (nowMs - phoneRow.last_sent_ms)) / 1000),
          ),
        };
        return;
      }

      if (currentPhoneDayCount >= PHONE_DAILY_LIMIT) {
        result = {
          allowed: false,
          reason: "phone_daily_limit",
          retryAfterSeconds: secondsUntilNextUtcDay(nowMs),
        };
        return;
      }

      const globalRows = sql
        .exec<{ day_count: number }>(
          "SELECT day_count FROM global_daily WHERE day_key = ?",
          day,
        )
        .toArray();
      const globalCount = globalRows[0]?.day_count ?? 0;

      if (globalCount >= globalDailyLimit) {
        result = {
          allowed: false,
          reason: "global_daily_limit",
          retryAfterSeconds: secondsUntilNextUtcDay(nowMs),
        };
        return;
      }

      sql.exec(
        `INSERT INTO phone_limits (phone, last_sent_ms, day_key, day_count)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(phone) DO UPDATE SET
           last_sent_ms = excluded.last_sent_ms,
           day_key = excluded.day_key,
           day_count = excluded.day_count`,
        phone,
        nowMs,
        day,
        currentPhoneDayCount + 1,
      );

      sql.exec(
        `INSERT INTO global_daily (day_key, day_count)
         VALUES (?, ?)
         ON CONFLICT(day_key) DO UPDATE SET day_count = excluded.day_count`,
        day,
        globalCount + 1,
      );

      // Keep global_daily table compact by removing older days
      sql.exec("DELETE FROM global_daily WHERE day_key < ?", day);
      result = {
        allowed: true,
        rollback: {
          phone,
          dayKey: day,
          consumedAtMs: nowMs,
          prevLastSentMs: phoneRow ? phoneRow.last_sent_ms : null,
          prevDayKey: phoneRow ? phoneRow.day_key : null,
          prevPhoneDayCount: phoneRow ? phoneRow.day_count : 0,
        },
      };
    });

    return result;
  }

  async releaseSmsQuotaAndWebhook(
    webhookId: string,
    rollback: SmsQuotaRollback,
  ): Promise<void> {
    const sql = this.ctx.storage.sql;
    this.ctx.storage.transactionSync(() => {
      sql.exec("DELETE FROM seen_webhooks WHERE webhook_id = ?", webhookId);

      const phoneRows = sql
        .exec<{ last_sent_ms: number; day_key: string; day_count: number }>(
          "SELECT last_sent_ms, day_key, day_count FROM phone_limits WHERE phone = ?",
          rollback.phone,
        )
        .toArray();
      const current = phoneRows[0];
      if (current && current.day_key === rollback.dayKey) {
        const decremented = Math.max(0, current.day_count - 1);
        if (rollback.prevLastSentMs === null && decremented === 0) {
          sql.exec("DELETE FROM phone_limits WHERE phone = ?", rollback.phone);
        } else {
          const restoredLastSent =
            current.last_sent_ms === rollback.consumedAtMs &&
            rollback.prevLastSentMs !== null
              ? rollback.prevLastSentMs
              : current.last_sent_ms;
          const restoredDayKey =
            decremented === 0 && rollback.prevDayKey !== null
              ? rollback.prevDayKey
              : current.day_key;
          const restoredDayCount =
            decremented === 0 && rollback.prevDayKey !== null
              ? rollback.prevPhoneDayCount
              : decremented;
          sql.exec(
            `UPDATE phone_limits
             SET last_sent_ms = ?, day_key = ?, day_count = ?
             WHERE phone = ?`,
            restoredLastSent,
            restoredDayKey,
            restoredDayCount,
            rollback.phone,
          );
        }
      }

      sql.exec(
        "UPDATE global_daily SET day_count = MAX(0, day_count - 1) WHERE day_key = ?",
        rollback.dayKey,
      );
    });
  }
}
