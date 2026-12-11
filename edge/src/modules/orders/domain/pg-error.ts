export interface PgErrorPayload {
  code?: string;
  message?: string;
  details?: string | null;
  hint?: string | null;
}

export interface HttpErrorSpec {
  status: number;
  code: string;
  detail: unknown;
}

export class DatabaseRpcError extends Error {
  constructor(
    readonly pgError: PgErrorPayload,
    readonly httpStatus: number,
  ) {
    super(pgError.message ?? `postgrest_${httpStatus}`);
    this.name = "DatabaseRpcError";
  }
}

const INVALID_PAYLOAD_RE = /^invalid_payload:[a-z0-9_]+$/;
const GUARD_FAILED_RE = /^guard_failed:[a-z0-9_]+$/;

function parseDetailJson(raw: string | null | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export function mapPgError(
  pgErr: PgErrorPayload | undefined,
  correlationId: string,
): HttpErrorSpec {
  const sqlstate = pgErr?.code ?? "";
  const message = pgErr?.message ?? "";

  if (sqlstate === "PT400" && INVALID_PAYLOAD_RE.test(message)) {
    return {
      status: 400,
      code: message,
      detail: pgErr?.details ?? null,
    };
  }
  if (
    sqlstate === "PT401" ||
    sqlstate === "PGRST301" ||
    sqlstate === "PGRST302" ||
    sqlstate === "PGRST303"
  ) {
    return { status: 401, code: "unauthenticated", detail: null };
  }
  if (sqlstate === "PT403" && message === "transition_not_allowed") {
    return { status: 403, code: "transition_not_allowed", detail: null };
  }
  if (sqlstate === "PT404" && message === "not_found") {
    return { status: 404, code: "not_found", detail: null };
  }
  if (sqlstate === "PT409" && message === "version_conflict") {
    return {
      status: 409,
      code: "version_conflict",
      detail: parseDetailJson(pgErr?.details),
    };
  }
  if (sqlstate === "PT409" && message === "order_already_exists") {
    return { status: 409, code: "order_already_exists", detail: null };
  }
  if (sqlstate === "P0409" && message === "idempotency_mismatch") {
    return { status: 409, code: "idempotency_mismatch", detail: null };
  }
  if (sqlstate === "PT422" && GUARD_FAILED_RE.test(message)) {
    return { status: 422, code: message, detail: null };
  }
  if (sqlstate === "PT429" && message === "rate_limited") {
    return { status: 429, code: "rate_limited", detail: null };
  }

  return {
    status: 500,
    code: "internal",
    detail: { correlation_id: correlationId },
  };
}
