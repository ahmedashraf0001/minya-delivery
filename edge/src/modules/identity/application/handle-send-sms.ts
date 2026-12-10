import { canonicalizePhone, isEgyptianMobile } from "../domain/phone.js";
import {
  WEBHOOK_TOLERANCE_SECONDS,
  isWebhookTimestampFresh,
  parseSendSmsPayload,
  parseWebhookHeaders,
} from "../domain/sms-webhook.js";
import {
  SmsNotSentError,
  type SmsGuard,
  type SmsSender,
  type WebhookSignatureVerifier,
} from "./ports.js";

export interface SendSmsHookConfig {
  secret: string;
  globalDailyLimit: number;
}

export interface SendSmsHookResult {
  status: number;
  body: Record<string, unknown>;
  retryAfter?: number;
}

function hookError(httpCode: number, message: string, retryAfter?: number): SendSmsHookResult {
  return {
    status: httpCode,
    body: {
      error: {
        http_code: httpCode,
        message,
      },
    },
    ...(retryAfter !== undefined ? { retryAfter } : {}),
  };
}

export async function handleSendSmsHook(
  input: { headers: Headers; rawBody: string },
  deps: {
    webhookVerifier: WebhookSignatureVerifier;
    guard: SmsGuard;
    sender: SmsSender;
  },
  config: SendSmsHookConfig,
  nowMs: number,
): Promise<SendSmsHookResult> {
  if (!config.secret) {
    return hookError(500, "hook_not_configured");
  }

  const parsedHeaders = parseWebhookHeaders(input.headers);
  if (!parsedHeaders.ok) {
    return hookError(401, parsedHeaders.reason);
  }

  const { webhookId, webhookTimestamp, timestampSec, webhookSignature } = parsedHeaders.value;
  const nowSec = Math.floor(nowMs / 1000);
  if (!isWebhookTimestampFresh(timestampSec, nowSec)) {
    return hookError(401, "webhook_timestamp_out_of_range");
  }

  const sigValid = await deps.webhookVerifier.verify(
    config.secret,
    webhookId,
    webhookTimestamp,
    input.rawBody,
    webhookSignature,
  );
  if (!sigValid) {
    return hookError(401, "invalid_webhook_signature");
  }

  const claimed = await deps.guard.claimWebhookId(
    webhookId,
    nowMs,
    WEBHOOK_TOLERANCE_SECONDS * 2 * 1000,
  );
  if (!claimed) {
    return hookError(401, "webhook_replayed");
  }

  const payload = parseSendSmsPayload(input.rawBody);
  if (!payload.ok) {
    return hookError(400, payload.reason);
  }

  const phone = canonicalizePhone(payload.phone);
  if (!phone || !isEgyptianMobile(phone)) {
    return hookError(400, "invalid_egyptian_mobile");
  }

  const quota = await deps.guard.checkAndConsumeSmsQuota(
    phone,
    nowMs,
    config.globalDailyLimit,
  );
  if (!quota.allowed) {
    return hookError(429, "sms_rate_limited", quota.retryAfterSeconds);
  }

  try {
    await deps.sender.sendOtp(phone, payload.otp);
  } catch (err) {
    if (err instanceof SmsNotSentError) {
      await deps.guard.releaseSmsQuota(quota.rollback);
      if (err.code === "not_configured" || err.code === "local_sms_forbidden") {
        return hookError(503, err.code);
      }
    }
    return hookError(502, "sms_send_failed");
  }

  return { status: 200, body: {} };
}
