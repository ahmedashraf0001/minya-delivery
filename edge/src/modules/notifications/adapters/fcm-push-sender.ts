import type {
  PushMessage,
  PushSendResult,
  PushSender,
} from "../application/ports.js";

const encoder = new TextEncoder();
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const FCM_TIMEOUT_MS = 5_000;
/** The Android channel both apps create for order updates. */
const ORDERS_CHANNEL = "orders";

export interface FcmConfig {
  projectId: string;
  clientEmail: string;
  privateKeyPem: string;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToDerBytes(pem: string): Uint8Array {
  const normalized = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN [A-Z ]+-----/g, "")
    .replace(/-----END [A-Z ]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(normalized);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

async function isUnregisteredFcmResponse(resp: Response): Promise<boolean> {
  if (resp.status !== 404 && resp.status !== 400) {
    return false;
  }
  try {
    const body = (await resp.json()) as {
      error?: {
        status?: string;
        details?: Array<{ errorCode?: string }>;
      };
    };
    const details = body.error?.details;
    if (
      Array.isArray(details) &&
      details.some((d) => d?.errorCode === "UNREGISTERED")
    ) {
      return true;
    }
    return resp.status === 404 && body.error?.status === "NOT_FOUND";
  } catch {
    return resp.status === 404;
  }
}

export class FcmPushSender implements PushSender {
  readonly enabled = true;
  private cachedToken: { token: string; expiresAtMs: number } | null = null;
  private signingKey: CryptoKey | null = null;

  constructor(
    private readonly config: FcmConfig,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
  ) {}

  async send(message: PushMessage): Promise<PushSendResult> {
    const notices = message.notices ?? [];
    if (message.deviceTokens.length === 0 && notices.length === 0) {
      return { unregisteredTokens: [] };
    }

    const accessToken = await this.getAccessToken();
    const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
      this.config.projectId,
    )}/messages:send`;

    const data: Record<string, string> = {
      t: message.frame.t,
      id: message.frame.id,
      o: message.frame.o,
      v: String(message.frame.v),
      k: message.frame.k,
    };

    const unregisteredTokens: string[] = [];
    const post = async (token: string, body: unknown): Promise<void> => {
      const resp = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(FCM_TIMEOUT_MS),
      });
      if (!resp.ok) {
        if (await isUnregisteredFcmResponse(resp)) {
          unregisteredTokens.push(token);
        } else {
          console.warn(JSON.stringify({ level: "warn", event: "fcm_send_failed", status: resp.status }));
        }
      }
    };

    for (const token of message.deviceTokens) {
      // Data-only messages wake the app at once only with high priority; offers last seconds.
      await post(token, { message: { token, data, android: { priority: "high", ttl: "60s" } } });
    }
    for (const notice of notices) {
      // Shown by the phone itself, even with the app closed; one per order, the newest replacing the last.
      await post(notice.token, {
        message: {
          token: notice.token,
          notification: { title: notice.title, body: notice.body },
          data,
          android: {
            priority: "high",
            ttl: "3600s",
            notification: { channel_id: ORDERS_CHANNEL, tag: message.frame.o },
          },
        },
      });
    }

    return { unregisteredTokens };
  }

  private async getAccessToken(): Promise<string> {
    const nowMs = Date.now();
    if (this.cachedToken && nowMs < this.cachedToken.expiresAtMs - 60_000) {
      return this.cachedToken.token;
    }

    const key = await this.getSigningKey();
    const nowSec = Math.floor(nowMs / 1000);
    const header = encodeBase64Url(
      encoder.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })),
    );
    const claimSet = encodeBase64Url(
      encoder.encode(
        JSON.stringify({
          iss: this.config.clientEmail,
          scope: FCM_SCOPE,
          aud: GOOGLE_TOKEN_URL,
          iat: nowSec,
          exp: nowSec + 3600,
        }),
      ),
    );
    const signingInput = `${header}.${claimSet}`;
    const sigBuf = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      key,
      encoder.encode(signingInput),
    );
    const assertion = `${signingInput}.${encodeBase64Url(new Uint8Array(sigBuf))}`;

    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    });
    const resp = await this.fetchImpl(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(FCM_TIMEOUT_MS),
    });
    if (!resp.ok) {
      throw new Error(`fcm_oauth_failed:${resp.status}`);
    }
    const json = (await resp.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) {
      throw new Error("fcm_oauth_missing_token");
    }
    this.cachedToken = {
      token: json.access_token,
      expiresAtMs: nowMs + (json.expires_in ?? 3600) * 1000,
    };
    return this.cachedToken.token;
  }

  private async getSigningKey(): Promise<CryptoKey> {
    if (this.signingKey) {
      return this.signingKey;
    }
    const der = pemToDerBytes(this.config.privateKeyPem);
    this.signingKey = await crypto.subtle.importKey(
      "pkcs8",
      der,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
    return this.signingKey;
  }
}
