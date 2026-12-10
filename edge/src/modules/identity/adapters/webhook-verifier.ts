import type { WebhookSignatureVerifier } from "../application/ports.js";

const encoder = new TextEncoder();

function decodeBase64(b64: string): Uint8Array | null {
  if (!b64) return null;
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function decodeWebhookSecret(secret: string): Uint8Array | null {
  const trimmed = secret.trim();
  const withoutVersion = trimmed.startsWith("v1,") ? trimmed.slice(3) : trimmed;
  if (!withoutVersion.startsWith("whsec_")) {
    return null;
  }
  const b64 = withoutVersion.slice("whsec_".length);
  const bytes = decodeBase64(b64);
  if (!bytes || bytes.length === 0) {
    return null;
  }
  return bytes;
}

export class StandardWebhookVerifier implements WebhookSignatureVerifier {
  async verify(
    secret: string,
    webhookId: string,
    timestamp: string,
    rawBody: string,
    signatureHeader: string,
  ): Promise<boolean> {
    const keyBytes = decodeWebhookSecret(secret);
    if (!keyBytes) {
      return false;
    }

    const hmacKey = await crypto.subtle.importKey(
      "raw",
      keyBytes,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );

    const signedBytes = encoder.encode(`${webhookId}.${timestamp}.${rawBody}`);
    const parts = signatureHeader.trim().split(/\s+/);

    let matched = false;
    for (const part of parts) {
      if (!part.startsWith("v1,")) {
        continue;
      }
      const sigBytes = decodeBase64(part.slice(3));
      if (!sigBytes || sigBytes.length === 0) {
        continue;
      }
      const ok = await crypto.subtle.verify("HMAC", hmacKey, sigBytes, signedBytes);
      if (ok) {
        matched = true;
      }
    }
    return matched;
  }
}
