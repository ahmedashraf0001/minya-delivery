import { z } from "zod";

export const WEBHOOK_TOLERANCE_SECONDS = 300;
const TIMESTAMP_RE = /^\d{1,13}$/;

export interface WebhookHeaders {
  webhookId: string;
  webhookTimestamp: string;
  timestampSec: number;
  webhookSignature: string;
}

export function parseWebhookHeaders(
  headers: Headers,
): { ok: true; value: WebhookHeaders } | { ok: false; reason: string } {
  const webhookId = headers.get("webhook-id")?.trim() ?? "";
  const webhookTimestamp = headers.get("webhook-timestamp")?.trim() ?? "";
  const webhookSignature = headers.get("webhook-signature")?.trim() ?? "";

  if (!webhookId || webhookId.length > 256 || !webhookTimestamp || !webhookSignature) {
    return { ok: false, reason: "missing_webhook_headers" };
  }
  if (!TIMESTAMP_RE.test(webhookTimestamp)) {
    return { ok: false, reason: "invalid_webhook_timestamp" };
  }
  const timestampSec = Number(webhookTimestamp);
  if (!Number.isSafeInteger(timestampSec) || timestampSec <= 0) {
    return { ok: false, reason: "invalid_webhook_timestamp" };
  }

  return {
    ok: true,
    value: {
      webhookId,
      webhookTimestamp,
      timestampSec,
      webhookSignature,
    },
  };
}

export function isWebhookTimestampFresh(
  timestampSec: number,
  nowSec: number,
): boolean {
  return Math.abs(nowSec - timestampSec) <= WEBHOOK_TOLERANCE_SECONDS;
}

const sendSmsPayloadSchema = z.object({
  user: z.object({
    phone: z.string().min(1),
  }),
  sms: z.object({
    otp: z.string().min(1).max(32),
  }),
});

export function parseSendSmsPayload(
  rawBody: string,
): { ok: true; phone: string; otp: string } | { ok: false; reason: string } {
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawBody);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
  const parsed = sendSmsPayloadSchema.safeParse(decoded);
  if (!parsed.success) {
    return { ok: false, reason: "invalid_payload" };
  }
  return {
    ok: true,
    phone: parsed.data.user.phone,
    otp: parsed.data.sms.otp,
  };
}
