import type {
  AllowedJwtAlg,
  JwkKey,
  JwksProvider,
  JwtSignatureVerifier,
} from "../application/ports.js";

const encoder = new TextEncoder();
const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_JWKS_MAX_STALE_MS = 60 * 60 * 1000;
const JWKS_FORCED_REFRESH_MIN_GAP_MS = 10 * 1000;
const JWKS_FAILURE_BACKOFF_MS = 60 * 1000;
const JWKS_FETCH_TIMEOUT_MS = 5_000;

export interface CachedJwksProviderOptions {
  maxStaleMs?: number;
}

export class CachedJwksProvider implements JwksProvider {
  private cachedKeys: JwkKey[] = [];
  private fetchedAtMs = 0;
  private lastForcedRefreshAtMs = 0;
  private lastFailureAtMs = 0;
  private inFlight: Promise<JwkKey[]> | null = null;
  private readonly maxStaleMs: number;

  constructor(
    private readonly jwksUrl: string,
    options: CachedJwksProviderOptions = {},
  ) {
    this.maxStaleMs =
      typeof options.maxStaleMs === "number" &&
      Number.isFinite(options.maxStaleMs) &&
      options.maxStaleMs > 0
        ? options.maxStaleMs
        : DEFAULT_JWKS_MAX_STALE_MS;
  }

  private hasUsableStale(now: number): boolean {
    return (
      this.cachedKeys.length > 0 && now - this.fetchedAtMs <= this.maxStaleMs
    );
  }

  async getKeys(forceRefresh = false, _missedKid?: string): Promise<JwkKey[]> {
    const now = Date.now();

    if (!forceRefresh) {
      if (
        this.cachedKeys.length > 0 &&
        now - this.fetchedAtMs < JWKS_CACHE_TTL_MS
      ) {
        return this.cachedKeys;
      }
      if (
        this.lastFailureAtMs > 0 &&
        now - this.lastFailureAtMs < JWKS_FAILURE_BACKOFF_MS
      ) {
        if (this.hasUsableStale(now)) {
          return this.cachedKeys;
        }
        throw new Error("jwks_unavailable");
      }
    } else if (this.cachedKeys.length > 0) {
      if (
        (this.lastForcedRefreshAtMs > 0 &&
          now - this.lastForcedRefreshAtMs < JWKS_FORCED_REFRESH_MIN_GAP_MS) ||
        (this.lastFailureAtMs > 0 &&
          now - this.lastFailureAtMs < JWKS_FAILURE_BACKOFF_MS)
      ) {
        if (this.hasUsableStale(now)) {
          return this.cachedKeys;
        }
        throw new Error("jwks_unavailable");
      }
    }

    if (this.inFlight) {
      return this.inFlight;
    }

    if (forceRefresh) {
      this.lastForcedRefreshAtMs = now;
    }

    this.inFlight = this.fetchAndCache(now).finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async fetchAndCache(now: number): Promise<JwkKey[]> {
    try {
      const resp = await fetch(this.jwksUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(JWKS_FETCH_TIMEOUT_MS),
      });
      if (!resp.ok) {
        throw new Error(`jwks_fetch_failed:${resp.status}`);
      }

      const body = (await resp.json()) as { keys?: unknown };
      if (!Array.isArray(body.keys)) {
        throw new Error("jwks_invalid_response");
      }

      this.cachedKeys = body.keys.filter(
        (k): k is JwkKey =>
          typeof k === "object" &&
          k !== null &&
          typeof (k as { kty?: unknown }).kty === "string",
      );
      this.fetchedAtMs = now;
      this.lastFailureAtMs = 0;
      return this.cachedKeys;
    } catch {
      this.lastFailureAtMs = now;
      if (this.hasUsableStale(now)) {
        return this.cachedKeys;
      }
      throw new Error("jwks_unavailable");
    }
  }
}

export class WebCryptoJwtSignatureVerifier implements JwtSignatureVerifier {
  private readonly keyCache = new Map<string, CryptoKey>();

  async verifySignature(
    alg: AllowedJwtAlg,
    jwk: JwkKey,
    signingInput: string,
    signatureBytes: Uint8Array,
  ): Promise<boolean> {
    try {
      const cryptoKey = await this.importVerifyKey(alg, jwk);
      if (alg === "ES256") {
        return await crypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" },
          cryptoKey,
          signatureBytes,
          encoder.encode(signingInput),
        );
      }
      return await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        cryptoKey,
        signatureBytes,
        encoder.encode(signingInput),
      );
    } catch {
      return false;
    }
  }

  private async importVerifyKey(alg: AllowedJwtAlg, jwk: JwkKey): Promise<CryptoKey> {
    const cacheKey = `${alg}:${jwk.kid ?? ""}:${jwk.x ?? jwk.n ?? ""}:${jwk.y ?? jwk.e ?? ""}`;
    const existing = this.keyCache.get(cacheKey);
    if (existing) {
      return existing;
    }

    const publicJwk: JsonWebKey =
      alg === "ES256"
        ? {
            kty: "EC",
            crv: "P-256",
            x: jwk.x,
            y: jwk.y,
            ext: true,
          }
        : {
            kty: "RSA",
            n: jwk.n,
            e: jwk.e,
            ext: true,
          };

    const algorithm =
      alg === "ES256"
        ? ({ name: "ECDSA", namedCurve: "P-256" } as const)
        : ({ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const);

    const imported = await crypto.subtle.importKey(
      "jwk",
      publicJwk,
      algorithm,
      false,
      ["verify"],
    );
    this.keyCache.set(cacheKey, imported);
    return imported;
  }
}
