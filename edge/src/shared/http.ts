export const MAX_BODY_BYTES = 32 * 1024;
const CORRELATION_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

export function resolveCorrelationId(headers: Headers): string {
  const incoming = headers.get("X-Correlation-Id")?.trim();
  if (incoming && CORRELATION_ID_RE.test(incoming)) {
    return incoming;
  }
  return crypto.randomUUID();
}

export function extractBearerToken(headers: Headers): string | null {
  const auth = headers.get("Authorization");
  if (!auth || !auth.startsWith("Bearer ")) {
    return null;
  }
  const token = auth.slice("Bearer ".length).trim();
  return token.length > 0 ? token : null;
}

export async function readBoundedBody(
  request: Request,
  maxBytes = MAX_BODY_BYTES,
): Promise<{ ok: true; text: string } | { ok: false; status: 413 }> {
  const contentLengthHeader = request.headers.get("Content-Length");
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 413 };
    }
  }

  if (!request.body) {
    return { ok: true, text: "" };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(combined) };
}

export function jsonError(
  status: number,
  code: string,
  detail: unknown = null,
  extraHeaders?: Record<string, string>,
): Response {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(JSON.stringify({ error: { code, detail } }), {
    status,
    headers,
  });
}

export function jsonOk(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function safeDecodePathParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export function parseAllowedOrigins(raw: string | undefined): Set<string> {
  const out = new Set<string>();
  if (!raw) return out;
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (trimmed && trimmed !== "*") {
      out.add(trimmed);
    }
  }
  return out;
}

export function isOriginAllowed(
  origin: string | null,
  allowedOrigins: ReadonlySet<string>,
): origin is string {
  return origin !== null && allowedOrigins.has(origin);
}

export function buildCorsPreflightResponse(
  request: Request,
  allowedOrigins: ReadonlySet<string>,
): Response {
  const origin = request.headers.get("Origin");
  const headers = new Headers();
  if (isOriginAllowed(origin, allowedOrigins)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
    headers.set(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, Idempotency-Key, X-Correlation-Id",
    );
    headers.set("Access-Control-Max-Age", "600");
    headers.set("Vary", "Origin");
  }
  return new Response(null, { status: 204, headers });
}

export function applyCorsHeaders(
  headers: Headers,
  requestOrigin: string | null,
  allowedOrigins: ReadonlySet<string>,
): void {
  if (isOriginAllowed(requestOrigin, allowedOrigins)) {
    headers.set("Access-Control-Allow-Origin", requestOrigin);
    headers.set("Access-Control-Expose-Headers", "X-Correlation-Id, Retry-After");
    headers.append("Vary", "Origin");
  }
}

export function logServerError(
  correlationId: string,
  sqlstate: string | null,
  upstreamStatus: number | null,
): void {
  console.error(
    JSON.stringify({
      level: "error",
      event: "server_5xx",
      correlation_id: correlationId,
      sqlstate,
      upstream_status: upstreamStatus,
    }),
  );
}

/** The database or storage did not answer in time, or could not be reached. */
export function isUpstreamUnreachable(err: unknown): boolean {
  if (err instanceof DOMException) return err.name === "TimeoutError" || err.name === "AbortError";
  return err instanceof TypeError && /fetch|network|connect/i.test(err.message);
}

/**
 * The answer for an error nobody planned for: a busy or unreachable database is 503 with a short Retry-After, so the
 * apps try again; anything else is 500.
 */
export function unexpectedError(err: unknown, correlationId: string): Response {
  if (isUpstreamUnreachable(err)) {
    console.warn(JSON.stringify({ level: "warn", event: "upstream_unreachable", correlation_id: correlationId }));
    return jsonError(503, "upstream_unavailable", { retry_after_seconds: 2 }, { "Retry-After": "2" });
  }
  logServerError(correlationId, null, null);
  return jsonError(500, "internal", { correlation_id: correlationId });
}
