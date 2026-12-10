import { z } from "zod";

export type AllowedJwtAlg = "ES256" | "RS256";

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const ALLOWED_ALGS: ReadonlySet<string> = new Set<AllowedJwtAlg>(["ES256", "RS256"]);

function decodeBase64UrlToBytes(input: string): Uint8Array | null {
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

function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return null;
  }
}

const jwtHeaderSchema = z.object({
  alg: z.string().min(1),
  kid: z.string().min(1).max(256).optional(),
  typ: z.string().optional(),
});

const jwtPayloadSchema = z.object({
  sub: z.string().uuid(),
  iss: z.string().min(1),
  aud: z.union([z.string().min(1), z.array(z.string().min(1))]),
  exp: z.number().int(),
  nbf: z.number().int().optional(),
  role: z.string().min(1),
});

export interface ParsedJwt {
  alg: AllowedJwtAlg;
  kid?: string;
  signingInput: string;
  signatureBytes: Uint8Array;
  claims: z.infer<typeof jwtPayloadSchema>;
}

export function parseJwtToken(
  token: string,
): { ok: true; jwt: ParsedJwt } | { ok: false; reason: string } {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, reason: "malformed_jwt" };
  }
  const [headerPart, payloadPart, sigPart] = parts;
  if (!headerPart || !payloadPart || !sigPart) {
    return { ok: false, reason: "malformed_jwt" };
  }

  const headerBytes = decodeBase64UrlToBytes(headerPart);
  const payloadBytes = decodeBase64UrlToBytes(payloadPart);
  const signatureBytes = decodeBase64UrlToBytes(sigPart);
  if (!headerBytes || !payloadBytes || !signatureBytes || signatureBytes.length === 0) {
    return { ok: false, reason: "malformed_base64url" };
  }

  const headerStr = decodeUtf8(headerBytes);
  const payloadStr = decodeUtf8(payloadBytes);
  if (!headerStr || !payloadStr) {
    return { ok: false, reason: "invalid_utf8" };
  }

  let headerJson: unknown;
  let payloadJson: unknown;
  try {
    headerJson = JSON.parse(headerStr);
    payloadJson = JSON.parse(payloadStr);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }

  const parsedHeader = jwtHeaderSchema.safeParse(headerJson);
  if (!parsedHeader.success) {
    return { ok: false, reason: "invalid_header" };
  }

  if (!ALLOWED_ALGS.has(parsedHeader.data.alg)) {
    return { ok: false, reason: "disallowed_alg" };
  }

  const parsedPayload = jwtPayloadSchema.safeParse(payloadJson);
  if (!parsedPayload.success) {
    return { ok: false, reason: "invalid_claims" };
  }

  return {
    ok: true,
    jwt: {
      alg: parsedHeader.data.alg as AllowedJwtAlg,
      ...(parsedHeader.data.kid ? { kid: parsedHeader.data.kid } : {}),
      signingInput: `${headerPart}.${payloadPart}`,
      signatureBytes,
      claims: parsedPayload.data,
    },
  };
}

export function validateJwtClaims(
  claims: ParsedJwt["claims"],
  expectedIssuer: string,
  expectedAudience: string,
  nowSec: number,
): { ok: true } | { ok: false; reason: string } {
  if (claims.iss !== expectedIssuer) {
    return { ok: false, reason: "issuer_mismatch" };
  }
  const audMatches = Array.isArray(claims.aud)
    ? claims.aud.includes(expectedAudience)
    : claims.aud === expectedAudience;
  if (!audMatches) {
    return { ok: false, reason: "audience_mismatch" };
  }
  if (claims.role !== "authenticated") {
    return { ok: false, reason: "role_mismatch" };
  }
  if (nowSec >= claims.exp) {
    return { ok: false, reason: "token_expired" };
  }
  if (claims.nbf !== undefined && nowSec < claims.nbf) {
    return { ok: false, reason: "token_not_yet_valid" };
  }
  return { ok: true };
}
