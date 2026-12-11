// The admin's live connection: docs/REALTIME_PROTOCOL.md, "Client rules". No React, no DOM.
import { z } from 'zod';
import type { AdminMapFrame } from '../map/protocol';

const courierStateSchema = z.tuple([
  z.string(),
  z.enum(['free', 'busy']),
  z.number(),
  z.number().int(),
  z.number().int(),
  z.number(),
  z.number(),
  z.number(),
  z.union([z.literal(0), z.literal(1)]),
]);

const frameSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('snap'), now: z.number(), c: z.array(courierStateSchema) }),
  z.object({ t: z.literal('delta'), now: z.number(), c: z.array(courierStateSchema), gone: z.array(z.string()) }),
  z.object({ t: z.literal('evt'), id: z.string(), o: z.string(), v: z.number(), k: z.string() }),
]);

export interface OrderEvent {
  readonly orderId: string;
  readonly version: number;
  readonly kind: string;
}

/** `replaced`: the same dashboard was opened elsewhere, so this one stays quiet until asked. */
export type LinkStatus = 'connecting' | 'up' | 'down' | 'replaced';

interface SocketHandlers {
  readonly onOpen: () => void;
  readonly onMessage: (data: unknown) => void;
  readonly onClose: (code: number) => void;
}

interface LiveSocket {
  close(): void;
}

interface RealtimeDeps {
  readonly getTicket: () => Promise<{ readonly ticket: string; readonly city_id: string }>;
  readonly openSocket: (cityId: string, ticket: string, handlers: SocketHandlers) => LiveSocket;
  readonly onMapFrame: (frame: AdminMapFrame) => void;
  readonly onOrderEvent: (event: OrderEvent) => void;
  readonly onStatus: (status: LinkStatus) => void;
  readonly random?: () => number;
}

export interface RealtimeClient {
  start(): void;
  stop(): void;
  /** The browser lost or regained its network. */
  setNetwork(online: boolean): void;
}

const BACKOFF_BASE_MS = 4_000;
const BACKOFF_MAX_MS = 30_000;
const STABLE_AFTER_MS = 30_000;
const SLOW_RETRY_MS = 60_000;
const KNOWN_EVENTS = 500;
const CLOSE_REPLACED = 4001;
const CLOSE_INVALID = 4002;
const CLOSE_SESSION_OVER = 4003;
const CLOSE_FLOOD = 4008;

export function createRealtimeClient(deps: RealtimeDeps): RealtimeClient {
  const random = deps.random ?? Math.random;
  const knownEvents = new Set<string>();
  let socket: LiveSocket | null = null;
  let running = false;
  let online = true;
  let attempt = 0;
  /** Raised on every stop and restart, so late answers of an older try are ignored. */
  let generation = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let stableTimer: ReturnType<typeof setTimeout> | undefined;

  function drop(): void {
    generation += 1;
    clearTimeout(retryTimer);
    clearTimeout(stableTimer);
    socket?.close();
    socket = null;
  }

  function retryLater(minMs = 0): void {
    if (!running || !online) return;
    const jitter = random() * Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** attempt);
    attempt += 1;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => void connect(), minMs + jitter);
  }

  function receive(data: unknown): void {
    let raw: unknown;
    try {
      raw = JSON.parse(String(data));
    } catch {
      return;
    }
    const parsed = frameSchema.safeParse(raw);
    if (!parsed.success) return;
    const frame = parsed.data;
    if (frame.t !== 'evt') {
      deps.onMapFrame(frame);
      return;
    }
    if (knownEvents.has(frame.id)) return;
    knownEvents.add(frame.id);
    if (knownEvents.size > KNOWN_EVENTS) knownEvents.delete(knownEvents.values().next().value!);
    deps.onOrderEvent({ orderId: frame.o, version: frame.v, kind: frame.k });
  }

  function closed(code: number): void {
    socket = null;
    clearTimeout(stableTimer);
    if (code === CLOSE_REPLACED) {
      running = false;
      deps.onStatus('replaced');
      return;
    }
    deps.onStatus('down');
    if (code === CLOSE_SESSION_OVER) attempt = 0;
    retryLater(code === CLOSE_INVALID || code === CLOSE_FLOOD ? SLOW_RETRY_MS : 0);
  }

  async function connect(): Promise<void> {
    const mine = generation;
    deps.onStatus('connecting');
    try {
      const { ticket, city_id } = await deps.getTicket();
      if (mine !== generation) return;
      const current = () => mine === generation;
      socket = deps.openSocket(city_id, ticket, {
        onOpen: () => {
          if (!current()) return;
          stableTimer = setTimeout(() => {
            attempt = 0;
          }, STABLE_AFTER_MS);
          deps.onStatus('up');
        },
        onMessage: (data) => {
          if (current()) receive(data);
        },
        onClose: (code) => {
          if (current()) closed(code);
        },
      });
    } catch {
      if (mine !== generation) return;
      deps.onStatus('down');
      retryLater();
    }
  }

  return {
    start() {
      drop();
      running = true;
      attempt = 0;
      if (online) void connect();
      else deps.onStatus('down');
    },
    stop() {
      running = false;
      drop();
    },
    setNetwork(next) {
      if (next === online) return;
      online = next;
      if (!running) return;
      if (next) {
        retryLater();
        return;
      }
      drop();
      deps.onStatus('down');
    },
  };
}
