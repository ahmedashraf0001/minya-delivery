import type { z } from 'zod';

export type ApiErrorKind = 'network' | 'timeout' | 'bad_response' | 'server';

export class ApiError extends Error {
  constructor(
    readonly kind: ApiErrorKind,
    /** The server's error code, such as `version_conflict`; the kind itself when there was no answer. */
    readonly code: string,
    readonly status: number
  ) {
    super(`${kind}:${code}`);
    this.name = 'ApiError';
  }

  /** The request may have been carried out although no answer came. */
  get outcomeUnknown(): boolean {
    return this.kind !== 'server' || this.status >= 500;
  }
}

interface ApiClientDeps {
  readonly baseUrl: string;
  readonly getAccessToken: () => Promise<string | null>;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

interface RequestOptions {
  readonly body?: unknown;
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal;
}

export interface ApiClient {
  get<T>(path: string, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T>;
  post<T>(path: string, schema: z.ZodType<T>, options: RequestOptions): Promise<T>;
  patch<T>(path: string, schema: z.ZodType<T>, options: RequestOptions): Promise<T>;
}

const DEFAULT_TIMEOUT_MS = 12_000;

async function errorCodeOf(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { code?: unknown } };
    return typeof body.error?.code === 'string' ? body.error.code : `http_${res.status}`;
  } catch {
    return `http_${res.status}`;
  }
}

export function createApiClient(deps: ApiClientDeps): ApiClient {
  const doFetch = deps.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function send<T>(method: string, path: string, schema: z.ZodType<T>, options: RequestOptions): Promise<T> {
    const token = await deps.getAccessToken();
    if (!token) throw new ApiError('server', 'unauthenticated', 401);

    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
    let res: Response;
    try {
      res = await doFetch(`${deps.baseUrl}${path}`, {
        method,
        signal,
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Correlation-Id': crypto.randomUUID(),
          ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
    } catch (err) {
      if (options.signal?.aborted) throw err;
      throw timeout.aborted ? new ApiError('timeout', 'timeout', 0) : new ApiError('network', 'network', 0);
    }
    if (!res.ok) throw new ApiError('server', await errorCodeOf(res), res.status);

    const body: unknown = await res.json().catch(() => undefined);
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new ApiError('bad_response', 'bad_response', res.status);
    return parsed.data;
  }

  return {
    get: (path, schema, signal) => send('GET', path, schema, signal ? { signal } : {}),
    post: (path, schema, options) => send('POST', path, schema, options),
    patch: (path, schema, options) => send('PATCH', path, schema, options),
  };
}
