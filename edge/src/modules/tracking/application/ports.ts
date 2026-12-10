import type { CourierRecord } from "../domain/courier-registry.js";
import type { CourierState, EvtFrame } from "../domain/frames.js";
import type { Role } from "../domain/ticket.js";
import type { TokenBucketState } from "../domain/token-bucket.js";

export interface SocketAttachment {
  role: Role;
  sub: string;
  city: string;
  courierId?: string;
  orderId?: string;
  dev?: string;
  sessionExp: number;
  lastSeq: number | null;
  invalidCount: number;
  rate?: TokenBucketState;
  lastState?: CourierState;
  lastSeenMs?: number;
  connectedAtMs?: number;
}

export interface PublishEventInput {
  frame: EvtFrame;
  customerId?: string;
  courierIds: string[];
}

export interface HubSocket {
  send(payload: string): boolean;
  close(code: number, reason: string): void;
  getAttachment(): SocketAttachment | null;
  setAttachment(attachment: SocketAttachment): void;
}

export interface HubPort {
  getSocketsByRole(role: Role): HubSocket[];
  getCourierSockets(courierId: string): HubSocket[];
  getCustomerSocketsForCourier(courierId: string): HubSocket[];
  getCustomerSocketsForOrder(customerId: string, orderId: string): HubSocket[];
  getAdminSocketsForDevice(adminId: string, dev: string): HubSocket[];
  getAllSockets(): HubSocket[];
  loadDisconnectedCouriers(): CourierRecord[];
  writeDisconnectedCouriers(saves: CourierRecord[], deletes: string[]): void;
  scheduleStorageFlush(delayMs: number): void;
  scheduleAdminFlush(delayMs: number): void;
  ensureAlarm(atMs: number): Promise<void>;
  resetAlarm(atMs: number | null): Promise<void>;
}

export interface HubMetrics {
  startedAt: number;
  sockets: {
    courier: number;
    customer: number;
    admin: number;
  };
  framesIn: number;
  pointsIn: number;
  framesOut: {
    cfg: number;
    snap: number;
    delta: number;
    cour: number;
    lost: number;
    evt: number;
  };
  droppedRate: number;
  droppedInvalid: number;
  closes: Record<string, number>;
}
