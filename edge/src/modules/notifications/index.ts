import type { Env } from "../../env.js";
import { SupabaseOrderPhotoStorage } from "../orders/index.js";
import { CityHubEventPublisher } from "./adapters/city-hub-publisher.js";
import { FcmPushSender } from "./adapters/fcm-push-sender.js";
import { NoopPushSender } from "./adapters/noop-push-sender.js";
import { PostgrestOutboxStore } from "./adapters/postgrest-outbox-store.js";
import type { OrphanPhotoCleaner, PushSender } from "./application/ports.js";
import {
  createCoalescedRelayRunner,
  relayOutboxUseCase,
  runScheduledMaintenanceUseCase,
  type RelaySummary,
} from "./application/relay-outbox.js";

export { CityHubEventPublisher } from "./adapters/city-hub-publisher.js";
export { FcmPushSender, type FcmConfig } from "./adapters/fcm-push-sender.js";
export { NoopPushSender } from "./adapters/noop-push-sender.js";
export { PostgrestOutboxStore } from "./adapters/postgrest-outbox-store.js";
export type {
  DeviceTokenRecord,
  DeviceTokenStore,
  NotificationRow,
  NotificationStore,
  OrphanPhotoCleaner,
  OutboxDispatch,
  OutboxRow,
  OutboxStore,
  PushMessage,
  PushSendResult,
  PushSender,
  RealtimeEventPublisher,
} from "./application/ports.js";
export {
  createCoalescedRelayRunner,
  relayOutboxUseCase,
  runScheduledMaintenanceUseCase,
  type RelayDeps,
  type RelayOptions,
  type RelaySummary,
} from "./application/relay-outbox.js";
export {
  parseOutboxDispatch,
  type OutboxEvtFrame,
} from "./domain/outbox-event.js";

const sharedNoopPushSender = new NoopPushSender();

export function createPushSenderFromEnv(env: Env): PushSender {
  if (env.FCM_PROJECT_ID && env.FCM_CLIENT_EMAIL && env.FCM_PRIVATE_KEY) {
    return new FcmPushSender({
      projectId: env.FCM_PROJECT_ID,
      clientEmail: env.FCM_CLIENT_EMAIL,
      privateKeyPem: env.FCM_PRIVATE_KEY,
    });
  }
  return sharedNoopPushSender;
}

function buildRelayDeps(env: Env) {
  const store = new PostgrestOutboxStore(
    env.SUPABASE_URL,
    env.SUPABASE_SERVICE_ROLE_KEY,
  );
  const publisher = new CityHubEventPublisher(env.CITY_HUB);
  const pushSender = createPushSenderFromEnv(env);
  const photoStorage = new SupabaseOrderPhotoStorage(
    env.SUPABASE_URL,
    env.SUPABASE_SERVICE_ROLE_KEY,
  );
  const orphanPhotoCleaner: OrphanPhotoCleaner = {
    async cleanupOrphanPhotos(): Promise<number> {
      const paths = await store.listOrphanOrderPhotos(100);
      if (paths.length === 0) return 0;
      return photoStorage.deleteObjects(paths);
    },
  };
  return {
    store,
    publisher,
    pushSender,
    deviceTokenStore: store,
    notificationStore: store,
    orphanPhotoCleaner,
  };
}

let latestEnvForRelay: Env | null = null;
const coalescedRelay = createCoalescedRelayRunner(async () => {
  if (!latestEnvForRelay) {
    return { claimed: 0, delivered: 0, failed: 0 };
  }
  return relayOutboxUseCase(buildRelayDeps(latestEnvForRelay));
});

export async function runOutboxRelayForEnv(env: Env): Promise<RelaySummary> {
  latestEnvForRelay = env;
  return coalescedRelay();
}

export async function runScheduledForEnv(env: Env): Promise<{
  expiredOffers: number;
  prunedDeviceTokens: number;
  prunedOrphanPhotos: number;
  relay: RelaySummary;
}> {
  return runScheduledMaintenanceUseCase(buildRelayDeps(env));
}
