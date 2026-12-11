import { ApiError } from '../../shared/api/apiClient';
import type { OrderCommand } from '../orders/commands';

type Send = (command: OrderCommand, expectedVersion: number, idempotencyKey: string) => Promise<void>;

interface Pending {
  readonly fingerprint: string;
  readonly version: number;
  readonly key: string;
}

/**
 * Sends decisions so that each happens at most once. When no answer came, the same decision sent again
 * keeps its key, so the server answers with the first result instead of doing it twice. Once the order
 * moved on to another version it is a new decision with a new key.
 */
export function createCommandSender(send: Send, newKey: () => string = () => crypto.randomUUID()) {
  const unanswered = new Map<string, Pending>();

  return async (command: OrderCommand, currentVersion: number): Promise<void> => {
    const fingerprint = JSON.stringify(command);
    const earlier = unanswered.get(command.orderId);
    const attempt: Pending =
      earlier?.fingerprint === fingerprint && earlier.version === currentVersion
        ? earlier
        : { fingerprint, version: currentVersion, key: newKey() };
    unanswered.set(command.orderId, attempt);
    try {
      await send(command, attempt.version, attempt.key);
      unanswered.delete(command.orderId);
    } catch (err) {
      if (err instanceof ApiError && !err.outcomeUnknown) unanswered.delete(command.orderId);
      throw err;
    }
  };
}
