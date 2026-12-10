import type { Env } from "../../../env.js";
import { readBoundedBody } from "../../../shared/http.js";
import { ConfiguredSmsSender } from "../adapters/sms-sender-configured.js";
import { LocalSmsSender } from "../adapters/sms-sender-local.js";
import { StandardWebhookVerifier } from "../adapters/webhook-verifier.js";
import { handleSendSmsHook } from "../application/handle-send-sms.js";
import type { SmsGuard, SmsSender } from "../application/ports.js";

const DEFAULT_GLOBAL_DAILY_SMS_LIMIT = 200;
const webhookVerifier = new StandardWebhookVerifier();

function parseGlobalLimit(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : DEFAULT_GLOBAL_DAILY_SMS_LIMIT;
}

function buildSmsSender(env: Env): SmsSender {
  const provider = (env.SMS_PROVIDER ?? "").trim().toLowerCase();
  if (provider === "local") {
    return new LocalSmsSender(env.APP_ENV);
  }
  return new ConfiguredSmsSender(provider || "unconfigured");
}

export async function handleSendSmsRoute(
  request: Request,
  env: Env,
): Promise<Response> {
  const bodyRes = await readBoundedBody(request);
  if (!bodyRes.ok) {
    return new Response(
      JSON.stringify({ error: { http_code: 413, message: "payload_too_large" } }),
      { status: 413, headers: { "Content-Type": "application/json" } },
    );
  }

  const guardStub = env.SMS_RATE_LIMITER.get(
    env.SMS_RATE_LIMITER.idFromName("global"),
  ) as unknown as SmsGuard;

  const result = await handleSendSmsHook(
    { headers: request.headers, rawBody: bodyRes.text },
    {
      webhookVerifier,
      guard: guardStub,
      sender: buildSmsSender(env),
    },
    {
      secret: env.SEND_SMS_HOOK_SECRET ?? "",
      globalDailyLimit: parseGlobalLimit(env.SMS_DAILY_GLOBAL_LIMIT),
    },
    Date.now(),
  );

  const headers = new Headers({ "Content-Type": "application/json" });
  if (result.retryAfter !== undefined) {
    headers.set("Retry-After", String(result.retryAfter));
  }
  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers,
  });
}
