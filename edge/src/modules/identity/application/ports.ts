import type { AllowedJwtAlg } from "../domain/jwt.js";

export type { AllowedJwtAlg };

export interface JwkKey {
  kty: string;
  alg?: string;
  kid?: string;
  crv?: string;
  x?: string;
  y?: string;
  n?: string;
  e?: string;
  use?: string;
}

export interface JwksProvider {
  getKeys(forceRefresh?: boolean, missedKid?: string): Promise<JwkKey[]>;
}

export interface JwtSignatureVerifier {
  verifySignature(
    alg: AllowedJwtAlg,
    jwk: JwkKey,
    signingInput: string,
    signatureBytes: Uint8Array,
  ): Promise<boolean>;
}

export class SmsNotSentError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = "SmsNotSentError";
    this.code = code;
  }
}

export interface SmsSender {
  sendOtp(phone: string, otp: string): Promise<void>;
}

export interface SmsQuotaRollback {
  phone: string;
  dayKey: string;
  consumedAtMs: number;
  prevLastSentMs: number | null;
  prevDayKey: string | null;
  prevPhoneDayCount: number;
}

export type SmsRateLimitResult =
  | { allowed: true; rollback: SmsQuotaRollback }
  | {
      allowed: false;
      reason: "phone_cooldown" | "phone_daily_limit" | "global_daily_limit";
      retryAfterSeconds: number;
    };

export interface SmsGuard {
  claimWebhookId(
    webhookId: string,
    nowMs: number,
    ttlMs: number,
  ): Promise<boolean>;
  checkAndConsumeSmsQuota(
    phone: string,
    nowMs: number,
    globalDailyLimit: number,
  ): Promise<SmsRateLimitResult>;
  releaseSmsQuota(rollback: SmsQuotaRollback): Promise<void>;
}

export interface WebhookSignatureVerifier {
  verify(
    secret: string,
    webhookId: string,
    timestamp: string,
    rawBody: string,
    signatureHeader: string,
  ): Promise<boolean>;
}

export interface RealtimeAccessRecord {
  role: "customer" | "courier" | "admin";
  cityId: string;
  courierId: string | null;
  orderId: string | null;
}

export interface RealtimeAccessReader {
  getAccess(
    accessToken: string,
    orderId?: string,
  ): Promise<RealtimeAccessRecord>;
}

export interface TicketSignerPayload {
  role: "courier" | "admin" | "customer";
  sub: string;
  city: string;
  courierId?: string;
  orderId?: string;
  dev?: string;
  exp: number;
  sessionExp: number;
}

export interface TicketSigner {
  sign(payload: TicketSignerPayload): Promise<string>;
}
