import { CLOSE_CODES } from "./frames.js";

const RECONNECT_BASE_MS = 4_000;
export const RECONNECT_CAP_MS = 30_000;
const STABLE_CONNECTION_MS = 30_000;
export const COOLDOWN_CLOSE_MS = 60_000;
export const MAX_OFFLINE_POINTS = 20;

type ReconnectAction =
  | "stop"
  | "refresh_ticket"
  | "cooldown_60s"
  | "backoff";

export function reconnectDelayMs(attempt: number, random: () => number): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const cap = Math.min(RECONNECT_CAP_MS, RECONNECT_BASE_MS * 2 ** safeAttempt);
  const r = Math.min(0.999999999999, Math.max(0, random()));
  return Math.floor(r * cap);
}

export function shouldResetReconnectAttempt(connectedDurationMs: number): boolean {
  return connectedDurationMs >= STABLE_CONNECTION_MS;
}

export function nextReconnectAction(closeCode: number): ReconnectAction {
  switch (closeCode) {
    case CLOSE_CODES.REPLACED:
      return "stop";
    case CLOSE_CODES.SESSION_EXPIRED:
      return "refresh_ticket";
    case CLOSE_CODES.INVALID:
    case CLOSE_CODES.RATE_LIMITED:
      return "cooldown_60s";
    default:
      return "backoff";
  }
}
