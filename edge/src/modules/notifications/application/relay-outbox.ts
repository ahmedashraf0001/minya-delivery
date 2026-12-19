import { courierNotice, customerNotice, type NoticeCopy } from "../domain/notification-copy.js";
import { parseOutboxDispatch, type OutboxDispatch } from "../domain/outbox-event.js";
import type {
  AutoDispatchFeed,
  DeviceTokenStore,
  NotificationStore,
  OrphanPhotoCleaner,
  OutboxStore,
  PushSender,
  RealtimeEventPublisher,
} from "./ports.js";

export interface RelayDeps {
  store: OutboxStore;
  publisher: RealtimeEventPublisher;
  pushSender: PushSender;
  deviceTokenStore?: DeviceTokenStore;
  notificationStore?: NotificationStore;
  orphanPhotoCleaner?: OrphanPhotoCleaner;
  autoDispatch?: AutoDispatchFeed;
}

export interface RelayOptions {
  hubTimeoutMs?: number;
  concurrency?: number;
}

export interface RelaySummary {
  claimed: number;
  delivered: number;
  failed: number;
}

const DEFAULT_HUB_TIMEOUT_MS = 3_000;
const DEFAULT_CONCURRENCY = 4;

function shortErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.slice(0, 500) || "relay_error";
}

async function publishWithTimeout(
  publisher: RealtimeEventPublisher,
  dispatch: OutboxDispatch,
  timeoutMs: number,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      publisher.publishEvent(dispatch),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("hub_publish_timeout")), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/** Who reads what for one event: the customer's and each courier's words, if any. */
function noticesFor(dispatch: OutboxDispatch): Map<string, NoticeCopy> {
  const notices = new Map<string, NoticeCopy>();
  const action = dispatch.frame.k;
  for (const courierId of dispatch.courierIds) {
    const copy = courierNotice(action, dispatch.actorRole, courierId === dispatch.courierId, dispatch.finePiastres);
    if (copy) notices.set(courierId, copy);
  }
  if (dispatch.customerId) {
    const copy = customerNotice(action, dispatch.actorRole, dispatch.finePiastres, {
      ...(dispatch.by ? { by: dispatch.by } : {}),
      ...(dispatch.amounts ? { amounts: dispatch.amounts } : {}),
    });
    if (copy) notices.set(dispatch.customerId, copy);
  }
  return notices;
}

async function sendBestEffortPush(
  deps: RelayDeps,
  dispatch: OutboxDispatch,
): Promise<void> {
  const notices = noticesFor(dispatch);
  if (deps.notificationStore && notices.size > 0) {
    try {
      await deps.notificationStore.recordNotifications(
        Array.from(notices, ([userId, copy]) => ({
          user_id: userId,
          order_id: dispatch.frame.o,
          event_id: dispatch.frame.id,
          action: dispatch.frame.k,
          title: copy.title,
          body: copy.body,
        })),
      );
    } catch {
      // The inbox is best-effort too; the push still goes.
    }
  }
  try {
    const deviceTokens: string[] = [];
    const noticed: { token: string; title: string; body: string }[] = [];
    // Couriers' apps get the raw event only for an offer, which they turn into the offer alert.
    const dataUsers = new Set(dispatch.frame.k === "offer" ? dispatch.courierIds : []);
    if (deps.pushSender.enabled !== false && deps.deviceTokenStore) {
      const userIds = Array.from(new Set([...notices.keys(), ...dataUsers]));
      if (userIds.length > 0) {
        const records = await deps.deviceTokenStore.getActiveTokensForUsers(userIds);
        for (const r of records) {
          const copy = notices.get(r.user_id);
          if (copy) noticed.push({ token: r.token, title: copy.title, body: copy.body });
          else if (dataUsers.has(r.user_id)) deviceTokens.push(r.token);
        }
      }
    }
    const result = await deps.pushSender.send({
      ...dispatch,
      deviceTokens,
      notices: noticed,
    });

    if (
      result &&
      result.unregisteredTokens.length > 0 &&
      deps.deviceTokenStore
    ) {
      await deps.deviceTokenStore.disableTokens(result.unregisteredTokens);
    }
  } catch {
    // Push is strictly best-effort after markDelivered; never re-enqueue evt
  }
}

export async function relayOutboxUseCase(
  deps: RelayDeps,
  batchLimit = 50,
  options: RelayOptions = {},
): Promise<RelaySummary> {
  const rows = await deps.store.claimOutbox(batchLimit);
  if (rows.length === 0) {
    return { claimed: 0, delivered: 0, failed: 0 };
  }

  const hubTimeoutMs = options.hubTimeoutMs ?? DEFAULT_HUB_TIMEOUT_MS;
  const concurrency = Math.max(
    1,
    Math.min(options.concurrency ?? DEFAULT_CONCURRENCY, rows.length),
  );

  let delivered = 0;
  let failed = 0;
  let cursor = 0;

  async function worker(): Promise<void> {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= rows.length) {
        return;
      }
      const row = rows[idx]!;
      const dispatch = parseOutboxDispatch(row);
      if (!dispatch) {
        failed += 1;
        try {
          await deps.store.failOutbox(row.id, "invalid_outbox_payload");
        } catch {
          // do not block other rows
        }
        continue;
      }

      try {
        await publishWithTimeout(deps.publisher, dispatch, hubTimeoutMs);
        await deps.store.markDelivered([row.id]);
        delivered += 1;
      } catch (err) {
        failed += 1;
        try {
          await deps.store.failOutbox(row.id, shortErrorMessage(err));
        } catch {
          // do not block other rows
        }
        continue;
      }

      await sendBestEffortPush(deps, dispatch);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  return {
    claimed: rows.length,
    delivered,
    failed,
  };
}

export function createCoalescedRelayRunner<T>(
  run: () => Promise<T>,
): () => Promise<T> {
  let active: Promise<T> | null = null;
  let rerunRequested = false;

  const execute = async (): Promise<T> => {
    try {
      while (true) {
        const lastResult = await run();
        if (!rerunRequested) {
          active = null;
          return lastResult;
        }
        rerunRequested = false;
      }
    } catch (err) {
      rerunRequested = false;
      active = null;
      throw err;
    }
  };

  return () => {
    if (active) {
      rerunRequested = true;
      return active;
    }
    active = execute();
    return active;
  };
}

export async function runScheduledMaintenanceUseCase(
  deps: RelayDeps,
  batchLimit = 50,
  options: RelayOptions = {},
): Promise<{
  expiredOffers: number;
  handedToHubs: number;
  prunedDeviceTokens: number;
  prunedOrphanPhotos: number;
  relay: RelaySummary;
}> {
  let expiredOffers = 0;
  try {
    expiredOffers = await deps.store.expireOffers();
  } catch {
    // Still run outbox relay even if expire_offers fails transiently
  }

  let handedToHubs = 0;
  if (deps.autoDispatch) {
    try {
      const byCity = new Map<string, string[]>();
      for (const p of await deps.autoDispatch.pendingAutoOrders()) {
        byCity.set(p.cityId, [...(byCity.get(p.cityId) ?? []), p.orderId]);
      }
      for (const [cityId, orderIds] of byCity) {
        try {
          await deps.autoDispatch.handToHub(cityId, orderIds);
          handedToHubs += orderIds.length;
        } catch {
          // Other cities still get theirs; this one is tried again next minute.
        }
      }
    } catch {
      // Still run outbox relay even if the waiting list cannot be read
    }
  }

  let prunedDeviceTokens = 0;
  if (deps.deviceTokenStore?.pruneDisabledTokens) {
    try {
      prunedDeviceTokens = await deps.deviceTokenStore.pruneDisabledTokens();
    } catch {
      // Still run outbox relay even if token pruning fails transiently
    }
  }

  if (deps.notificationStore?.pruneOldNotifications) {
    try {
      await deps.notificationStore.pruneOldNotifications();
    } catch {
      // Still run outbox relay even if pruning fails transiently
    }
  }

  let prunedOrphanPhotos = 0;
  if (deps.orphanPhotoCleaner) {
    try {
      prunedOrphanPhotos = await deps.orphanPhotoCleaner.cleanupOrphanPhotos();
    } catch {
      // Still run outbox relay even if orphan photo cleanup fails transiently
    }
  }

  const relay = await relayOutboxUseCase(deps, batchLimit, options);
  return { expiredOffers, handedToHubs, prunedDeviceTokens, prunedOrphanPhotos, relay };
}
