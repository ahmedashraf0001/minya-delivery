import { parseJwtToken, validateJwtClaims } from "../domain/jwt.js";
import type { JwkKey, JwksProvider, JwtSignatureVerifier } from "./ports.js";

export interface VerifyTokenConfig {
  expectedIssuer: string;
  expectedAudience: string;
}

export type VerifyTokenResult =
  | { ok: true; userId: string; token: string }
  | { ok: false; reason: string };

function findMatchingKeys(keys: JwkKey[], alg: "ES256" | "RS256", kid?: string): JwkKey[] {
  const expectedKty = alg === "ES256" ? "EC" : "RSA";
  return keys.filter((k) => {
    if (k.kty !== expectedKty) return false;
    if (k.alg !== undefined && k.alg !== alg) return false;
    if (k.use !== undefined && k.use !== "sig") return false;
    if (alg === "ES256" && k.crv !== "P-256") return false;
    if (kid !== undefined) return k.kid === kid;
    return true;
  });
}

export async function verifySupabaseToken(
  token: string,
  deps: { jwks: JwksProvider; verifier: JwtSignatureVerifier },
  config: VerifyTokenConfig,
  nowMs: number,
): Promise<VerifyTokenResult> {
  const parsed = parseJwtToken(token);
  if (!parsed.ok) {
    return { ok: false, reason: parsed.reason };
  }

  const { jwt } = parsed;
  const nowSec = Math.floor(nowMs / 1000);
  const claimsCheck = validateJwtClaims(
    jwt.claims,
    config.expectedIssuer,
    config.expectedAudience,
    nowSec,
  );
  if (!claimsCheck.ok) {
    return { ok: false, reason: claimsCheck.reason };
  }

  let keys: JwkKey[];
  try {
    keys = await deps.jwks.getKeys(false);
  } catch {
    return { ok: false, reason: "jwks_unavailable" };
  }
  let candidates = findMatchingKeys(keys, jwt.alg, jwt.kid);

  if (candidates.length === 0 && jwt.kid) {
    try {
      keys = await deps.jwks.getKeys(true, jwt.kid);
    } catch {
      return { ok: false, reason: "jwks_unavailable" };
    }
    candidates = findMatchingKeys(keys, jwt.alg, jwt.kid);
  }

  if (candidates.length === 0) {
    return { ok: false, reason: "key_not_found" };
  }

  for (const jwk of candidates) {
    const valid = await deps.verifier.verifySignature(
      jwt.alg,
      jwk,
      jwt.signingInput,
      jwt.signatureBytes,
    );
    if (valid) {
      return { ok: true, userId: jwt.claims.sub, token };
    }
  }

  return { ok: false, reason: "invalid_signature" };
}
