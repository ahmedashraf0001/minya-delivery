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
  /** Data-only: the app decides what to show (the courier's offer alert). */
  deviceTokens: string[];
  /** Shown by the phone even when the app is not running. */
  notices?: { token: string; title: string; body: string }[];
}

export interface NotificationRow {
  user_id: string;
  order_id: string;
  event_id: string;
  action: string;
  title: string;
  body: string;
}

/** The notifications inbox the apps list. */
export interface NotificationStore {
  recordNotifications(rows: NotificationRow[]): Promise<number>;
  pruneOldNotifications?(): Promise<number>;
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

/** An automatic order waiting for a courier. */
export interface PendingAutoOrder {
  orderId: string;
  cityId: string;
}

/** The minute job hands waiting automatic orders back to their city's hub, so a restarted hub forgets nothing. */
export interface AutoDispatchFeed {
  pendingAutoOrders(): Promise<PendingAutoOrder[]>;
  handToHub(cityId: string, orderIds: string[]): Promise<void>;
}
