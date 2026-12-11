import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createCommandSender } from '../src/features/live/commandSender';
import { ApiError, createApiClient } from '../src/shared/api/apiClient';
import type { OrderCommand } from '../src/features/orders/commands';

const OFFER: OrderCommand = { orderId: 'o1', action: 'offer', courierId: 'c1' };
const NO_ANSWER = new ApiError('timeout', 'timeout', 0);

function senderWith(results: (Error | null)[]) {
  const keys: string[] = [];
  let made = 0;
  const send = createCommandSender(
    async (_command, _version, key) => {
      keys.push(key);
      const result = results.shift();
      if (result) throw result;
    },
    () => `key-${++made}`
  );
  return { keys, send };
}

describe('sending a decision', () => {
  it('keeps its key when no answer came, and takes a new one after an answer', async () => {
    const { keys, send } = senderWith([NO_ANSWER, new ApiError('server', 'http_502', 502), null, null]);
    await expect(send(OFFER, 3)).rejects.toBe(NO_ANSWER);
    await expect(send(OFFER, 3)).rejects.toBeInstanceOf(ApiError);
    await send(OFFER, 3);
    await send(OFFER, 3);
    expect(keys).toEqual(['key-1', 'key-1', 'key-1', 'key-2']);
  });

  it('takes a new key after a refusal, for another choice, and for a newer order', async () => {
    const { keys, send } = senderWith([new ApiError('server', 'guard_failed:courier_busy', 422), NO_ANSWER, NO_ANSWER, null]);
    await expect(send(OFFER, 3)).rejects.toThrow();
    await expect(send(OFFER, 3)).rejects.toThrow();
    await expect(send({ ...OFFER, courierId: 'c2' }, 3)).rejects.toThrow();
    await send({ ...OFFER, courierId: 'c2' }, 4);
    expect(new Set(keys).size).toBe(4);
  });
});

describe('api client', () => {
  const schema = z.object({ ok: z.boolean() });
  const client = (fetchImpl: typeof fetch, timeoutMs = 1_000) =>
    createApiClient({ baseUrl: 'http://api', getAccessToken: async () => 'jwt', fetch: fetchImpl, timeoutMs });

  it('tells a refusal from an answer that never came', async () => {
    const refused = client(async () => Response.json({ error: { code: 'version_conflict' } }, { status: 409 }));
    await expect(refused.get('/x', schema)).rejects.toMatchObject({ code: 'version_conflict', outcomeUnknown: false });

    const cut = client(async () => {
      throw new TypeError('failed');
    });
    await expect(cut.get('/x', schema)).rejects.toMatchObject({ kind: 'network', outcomeUnknown: true });

    const silent = client(
      (_url, init) => new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))),
      20
    );
    await expect(silent.get('/x', schema)).rejects.toMatchObject({ kind: 'timeout', outcomeUnknown: true });

    const strange = client(async () => Response.json({ ok: 'yes' }));
    await expect(strange.get('/x', schema)).rejects.toMatchObject({ kind: 'bad_response', outcomeUnknown: true });
  });

  it('sends nothing without a session', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const api = createApiClient({ baseUrl: 'http://api', getAccessToken: async () => null, fetch: fetchImpl });
    await expect(api.get('/x', schema)).rejects.toMatchObject({ status: 401 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
