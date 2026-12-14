import type { Env } from "../../../env.js";
import { jsonError, jsonOk, logServerError, readBoundedBody } from "../../../shared/http.js";

const ARABIC_DIGITS: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
  "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};

function normalizeDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (d) => ARABIC_DIGITS[d] ?? d);
}

/** The text the person sends on WhatsApp; the webhook finds the 6 digits in it. */
export function phoneCheckMessage(code: string): string {
  return `كود التأكيد ${code}`;
}

async function rpc(env: Env, bearer: string, fn: string, body: unknown): Promise<Response> {
  return fetch(`${env.SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${bearer}`,
      apikey: env.SUPABASE_ANON_KEY,
      "Content-Type": "application/json",
      "Content-Profile": "api",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
  });
}

/** POST /v1/me/phone {"phone"}: a code to send from that number to the app's WhatsApp. */
export async function handleStartPhoneCheck(
  request: Request,
  actor: { accessToken: string },
  env: Env,
  correlationId: string,
): Promise<Response> {
  const number = (env.WHATSAPP_NUMBER ?? "").replace(/[^0-9]/g, "");
  if (!number) return jsonError(503, "phone_check_unavailable");
  const read = await readBoundedBody(request, 1024);
  if (!read.ok) return jsonError(413, "payload_too_large");
  let phone: unknown;
  try {
    phone = (JSON.parse(read.text || "{}") as { phone?: unknown }).phone;
  } catch {
    return jsonError(400, "invalid_payload:body");
  }
  if (typeof phone !== "string" || phone.length > 32) return jsonError(400, "invalid_payload:body");

  const resp = await rpc(env, actor.accessToken, "start_phone_check", { p_phone: phone });
  const body = (await resp.json().catch(() => null)) as { phone?: string; code?: string; expires_at?: string; message?: string } | null;
  if (!resp.ok || !body?.code) {
    const message = body?.message ?? "";
    if (message.startsWith("validation_failed")) return jsonError(400, "validation_failed:phone");
    if (message === "rate_limited") return jsonError(429, "rate_limited");
    if (resp.status === 401) return jsonError(401, "unauthenticated");
    logServerError(correlationId, null, resp.status);
    return jsonError(500, "internal");
  }
  const text = phoneCheckMessage(body.code);
  return jsonOk(
    {
      phone: body.phone,
      code: body.code,
      expires_at: body.expires_at,
      whatsapp_number: number,
      link: `https://wa.me/${number}?text=${encodeURIComponent(text)}`,
    },
    200,
  );
}

const encoder = new TextEncoder();

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacHex(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

interface WhatsAppPayload {
  entry?: { changes?: { value?: { messages?: { from?: string; type?: string; text?: { body?: string } }[] } }[] }[];
}

/**
 * GET: Meta's subscription check. POST: incoming messages, signed with the app secret. A text with a 6-digit code
 * from the number being confirmed confirms it; everything else is ignored. Always 200 once the signature is right,
 * so Meta does not retry.
 */
export async function handleWhatsAppWebhook(request: Request, env: Env, correlationId: string): Promise<Response> {
  if (request.method === "GET") {
    const url = new URL(request.url);
    const token = env.WHATSAPP_VERIFY_TOKEN ?? "";
    if (token && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === token) {
      return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
    }
    return jsonError(403, "forbidden");
  }

  const secret = env.WHATSAPP_APP_SECRET ?? "";
  if (!secret) return jsonError(503, "webhook_unavailable");
  const read = await readBoundedBody(request, 256 * 1024);
  if (!read.ok) return jsonError(413, "payload_too_large");
  const raw = read.text;
  const header = request.headers.get("X-Hub-Signature-256") ?? "";
  const given = header.startsWith("sha256=") ? header.slice(7).toLowerCase() : "";
  if (!given || !timingSafeEqualHex(given, await hmacHex(secret, raw))) {
    console.warn(JSON.stringify({ level: "warn", event: "whatsapp_invalid_signature", correlation_id: correlationId }));
    return jsonError(401, "invalid_signature");
  }

  let payload: WhatsAppPayload;
  try {
    payload = JSON.parse(raw) as WhatsAppPayload;
  } catch {
    return new Response(null, { status: 200 });
  }
  const messages = (payload.entry ?? []).flatMap((e) => e.changes ?? []).flatMap((c) => c.value?.messages ?? []);
  console.log(JSON.stringify({ level: "info", event: "whatsapp_webhook", correlation_id: correlationId, message_count: messages.length }));
  for (const m of messages) {
    if (m.type !== "text" || !m.from || !m.text?.body) continue;
    try {
      const resp = await rpc(env, env.SUPABASE_SERVICE_ROLE_KEY, "confirm_phone_check", {
        p_from: m.from,
        p_text: normalizeDigits(m.text.body),
      });
      if (!resp.ok) {
        logServerError(correlationId, null, resp.status);
        continue;
      }
      const result = (await resp.json().catch(() => null)) as { matched?: boolean; reason?: string } | null;
      console.log(
        JSON.stringify({
          level: "info",
          event: "whatsapp_confirm_result",
          correlation_id: correlationId,
          matched: Boolean(result?.matched),
          reason: result?.reason ?? null,
        }),
      );
      if (result?.matched) await replyConfirmed(env, m.from);
    } catch {
      logServerError(correlationId, null, null);
    }
  }
  return new Response(null, { status: 200 });
}

async function replyConfirmed(env: Env, to: string): Promise<void> {
  if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) return;
  const resp = await fetch(`https://graph.facebook.com/v23.0/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to,
      type: "text",
      text: { body: "تم تأكيد رقمك ✅ ارجع للتطبيق وكمّل." },
    }),
  }).catch(() => null);
  if (resp && !resp.ok) {
    console.warn(JSON.stringify({ level: "warn", event: "whatsapp_reply_failed", status: resp.status }));
  }
}
