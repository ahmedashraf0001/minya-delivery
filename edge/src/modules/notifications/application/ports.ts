import type { OutboxDispatch, OutboxRow } from "../domain/outbox-event.js";

export type { OutboxDispatch, OutboxRow };

export interface OutboxStore {
  claimOutbox(limit: number): Promise<OutboxRow[]>;
  markDelivered(ids: string[]): Promise<number>;
  failOutbox(id: string, error: string): Promise<number>;
  expireOffers(): Promise<number>;
}

export interface DeviceTokenRecord {
  user_id: string;
  platform: "android" | "web";
  token: string;
}

export interface DeviceTokenStore {
  getActiveTokensForUsers(userIds: string[]): Promise<DeviceTokenRecord[]>;
  disableTokens(tokens: string[]): Promise<number>;
  pruneDisabledTokens?(): Promise<number>;
}

export interface RealtimeEventPublisher {
  publishEvent(input: OutboxDispatch): Promise<void>;
}

export interface PushMessage extends OutboxDispatch {
  deviceTokens: string[];
}

export interface PushSendResult {
  unregisteredTokens: string[];
}

export interface PushSender {
  readonly enabled?: boolean;
  send(message: PushMessage): Promise<PushSendResult | void>;
}

export interface OrphanPhotoCleaner {
  cleanupOrphanPhotos(): Promise<number>;
}
