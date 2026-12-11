import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRealtimeClient, type LinkStatus, type OrderEvent } from '../src/features/live/realtimeClient';

type Handlers = Parameters<Parameters<typeof createRealtimeClient>[0]['openSocket']>[2];

function setup() {
  const sockets: { handlers: Handlers; closed: boolean }[] = [];
  const statuses: LinkStatus[] = [];
  const events: OrderEvent[] = [];
  const getTicket = vi.fn(async () => ({ ticket: 't', city_id: 'city' }));
  const client = createRealtimeClient({
    getTicket,
    openSocket: (_city, _ticket, handlers) => {
      const socket = { handlers, closed: false };
      sockets.push(socket);
      return { close: () => void (socket.closed = true) };
    },
    onMapFrame: () => {},
    onOrderEvent: (e) => events.push(e),
    onStatus: (s) => statuses.push(s),
    random: () => 1,
  });
  return { client, sockets, statuses, events, getTicket };
}

describe('live connection', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('waits longer after each failure and starts over after a stable connection', async () => {
    const { client, sockets } = setup();
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    for (const wait of [4_000, 8_000, 16_000, 30_000]) {
      const before = sockets.length;
      sockets.at(-1)!.handlers.onClose(1006);
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(sockets.length).toBe(before);
      await vi.advanceTimersByTimeAsync(1);
      expect(sockets.length).toBe(before + 1);
    }
    sockets.at(-1)!.handlers.onOpen();
    await vi.advanceTimersByTimeAsync(30_000);
    const before = sockets.length;
    sockets.at(-1)!.handlers.onClose(1006);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(sockets.length).toBe(before + 1);
  });

  it('stops when opened elsewhere until asked to come back', async () => {
    const { client, sockets, statuses } = setup();
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.handlers.onClose(4001);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(sockets.length).toBe(1);
    expect(statuses.at(-1)).toBe('replaced');
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets.length).toBe(2);
  });

  it.each([4002, 4008])('waits at least a minute after close code %i', async (code) => {
    const { client, sockets } = setup();
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.handlers.onClose(code);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets.length).toBe(1);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(sockets.length).toBe(2);
  });

  it('closes without a network, returns with it, and takes a fresh ticket each time', async () => {
    const { client, sockets, statuses, getTicket } = setup();
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    client.setNetwork(false);
    expect(sockets[0]!.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(sockets.length).toBe(1);
    expect(statuses.at(-1)).toBe('down');
    client.setNetwork(true);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(sockets.length).toBe(2);
    expect(getTicket).toHaveBeenCalledTimes(2);
  });

  it('opens nothing when stopped while the ticket was on its way', async () => {
    const { client, sockets } = setup();
    client.start();
    client.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets.length).toBe(0);
  });

  it('reports a repeated event once and survives nonsense', async () => {
    const { client, sockets, events } = setup();
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    const { onMessage } = sockets[0]!.handlers;
    const event = JSON.stringify({ t: 'evt', id: 'e1', o: 'o1', v: 2, k: 'approve' });
    for (const data of [event, event, '{', '{"t":"other"}']) onMessage(data);
    expect(events).toEqual([{ orderId: 'o1', version: 2, kind: 'approve' }]);
  });
});
