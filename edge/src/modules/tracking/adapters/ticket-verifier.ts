import {
  parseTicketPayload,
  validateTicketClaims,
  type TicketPayload,
} from "../domain/ticket.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64Url(input: string): Uint8Array | null {
  if (input.length === 0 || !BASE64URL_RE.test(input)) {
    return null;
  }
  const padLen = (4 - (input.length % 4)) % 4;
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLen);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(
  secret: string,
  usages: ReadonlyArray<"sign" | "verify">,
): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [...usages],
  );
}

export async function signTicket(
  payload: TicketPayload,
  secret: string,
): Promise<string> {
  const payloadPart = encodeBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret, ["sign"]);
  const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(payloadPart));
  const sigPart = encodeBase64Url(new Uint8Array(sigBuf));
  return `${payloadPart}.${sigPart}`;
}

type VerifyTicketResult =
  | { ok: true; payload: TicketPayload }
  | { ok: false; status: 401 | 403; reason: string };

export async function verifyTicket(
  token: string,
  secret: string,
  expectedCity: string,
  nowMs: number,
): Promise<VerifyTicketResult> {
  if (secret.length === 0) {
    return { ok: false, status: 401, reason: "missing_secret" };
  }

  const parts = token.split(".");
  if (parts.length !== 2) {
    return { ok: false, status: 401, reason: "malformed_ticket" };
  }

  const [payloadPart, sigPart] = parts;
  if (!payloadPart || !sigPart) {
    return { ok: false, status: 401, reason: "malformed_ticket" };
  }

  const sigBytes = decodeBase64Url(sigPart);
  if (!sigBytes) {
    return { ok: false, status: 401, reason: "malformed_signature" };
  }

  const key = await importHmacKey(secret, ["verify"]);
  const validSig = await crypto.subtle.verify(
    "HMAC",
    key,
    sigBytes,
    encoder.encode(payloadPart),
  );
  if (!validSig) {
    return { ok: false, status: 401, reason: "invalid_signature" };
  }

  const payloadBytes = decodeBase64Url(payloadPart);
  if (!payloadBytes) {
    return { ok: false, status: 401, reason: "malformed_payload" };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(decoder.decode(payloadBytes));
  } catch {
    return { ok: false, status: 401, reason: "invalid_json" };
  }

  const payload = parseTicketPayload(parsedJson);
  if (!payload) {
    return { ok: false, status: 401, reason: "invalid_payload_schema" };
  }

  const claims = validateTicketClaims(payload, expectedCity, nowMs);
  if (!claims.ok) {
    return {
      ok: false,
      status: claims.reason === "city_mismatch" ? 403 : 401,
      reason: claims.reason,
    };
  }

  return { ok: true, payload };
}
