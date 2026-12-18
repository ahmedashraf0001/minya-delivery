import { CourierRegistry, type CourierRecord } from "../domain/courier-registry.js";
import {
  ADMIN_FLUSH_INTERVAL_MS,
  CLOSE_CODES,
  DEFAULT_CFG_FRAME,
  MAX_INVALID_FRAMES,
  REMOVE_AFTER_MS,
  STALE_AFTER_MS,
  parseLocFrame,
  type CourFrame,
  type EvtFrame,
  type LostFrame,
} from "../domain/frames.js";
import type { TicketPayload } from "../domain/ticket.js";
import { TokenBucket } from "../domain/token-bucket.js";
import type {
  HubMetrics,
  HubPort,
  HubSocket,
  PublishEventInput,
  SocketAttachment,
} from "./ports.js";

const STORAGE_FLUSH_MS = 1_000;
const SAVE_GRACE_MS = 10_000;
const CFG_PAYLOAD = JSON.stringify(DEFAULT_CFG_FRAME);

export class TrackingHub {
  private readonly registry = new CourierRegistry();
  private readonly buckets = new WeakMap<HubSocket, TokenBucket>();
  private readonly recordedCloses = new WeakSet<HubSocket>();
  private readonly persistedCloses = new WeakSet<HubSocket>();
  private readonly persistedDisconnected = new Set<string>();
  private readonly grace = new Map<string, { record: CourierRecord; dueMs: number }>();
  private readonly pendingDeletes = new Set<string>();
  private storageFlushPending = false;
  private readonly startedAt: number;
  private adminFlushPending = false;
  private lastAdminFlushMs = 0;

  private framesIn = 0;
  private pointsIn = 0;
  private readonly framesOut = {
    cfg: 0,
    snap: 0,
    delta: 0,
    cour: 0,
    lost: 0,
    evt: 0,
  };
  private droppedRate = 0;
  private droppedInvalid = 0;
  private readonly closes: Record<string, number> = {};

  constructor(
    private readonly port: HubPort,
    startedAt: number,
  ) {
    this.startedAt = startedAt;
    this.hydrateOnWake();
  }

  private hydrateOnWake(): void {
    const courierSockets = this.port.getSocketsByRole("courier");
    const live = new Set<string>();
    for (const socket of courierSockets) {
      const sub = socket.getAttachment()?.sub;
      if (sub) live.add(sub);
    }

    // Rows older than 15 min or for a courier with a live socket are stale: ignore and delete.
    for (const record of this.port.loadDisconnectedCouriers()) {
      const id = record.state[0];
      this.persistedDisconnected.add(id);
      if (live.has(id) || this.startedAt - record.lastSeenMs >= REMOVE_AFTER_MS) {
        this.queueDelete(id);
      } else {
        this.registry.hydrate(record);
      }
    }

    for (const socket of courierSockets) {
      const attachment = socket.getAttachment();
      if (attachment?.lastState && typeof attachment.lastSeenMs === "number") {
        this.registry.hydrate({
          state: attachment.lastState,
          lastSeenMs: attachment.lastSeenMs,
        });
      }
    }

    if (
      this.registry.hasDirty() &&
      this.port.getSocketsByRole("admin").length > 0
    ) {
      this.scheduleAdminFlushIfNeeded();
    }
  }

  async onConnect(
    socket: HubSocket,
    ticket: TicketPayload,
    nowMs: number,
  ): Promise<void> {
    let initialBucket: TokenBucket | undefined;
    if (ticket.role === "courier") {
      initialBucket = new TokenBucket(nowMs);
      this.buckets.set(socket, initialBucket);
    }

    const attachment: SocketAttachment = {
      role: ticket.role,
      sub: ticket.sub,
      city: ticket.city,
      sessionExp: ticket.sessionExp,
      lastSeq: null,
      invalidCount: 0,
      ...(initialBucket ? { rate: initialBucket.snapshot(), connectedAtMs: nowMs } : {}),
      ...(ticket.role === "customer"
        ? { courierId: ticket.courierId, orderId: ticket.orderId }
        : {}),
      ...(ticket.role === "admin" && ticket.dev ? { dev: ticket.dev } : {}),
    };
    socket.setAttachment(attachment);

    if (ticket.role === "courier") {
      this.queueDelete(ticket.sub);

      const existing = this.port.getCourierSockets(ticket.sub);
      for (const other of existing) {
        if (other !== socket) {
          this.closeSocket(other, CLOSE_CODES.REPLACED, "replaced");
        }
      }
      if (socket.send(CFG_PAYLOAD)) {
        this.framesOut.cfg += 1;
      }
    } else if (ticket.role === "customer") {
      const existing = this.port.getCustomerSocketsForOrder(
        ticket.sub,
        ticket.orderId,
      );
      for (const other of existing) {
        if (other !== socket) {
          this.closeSocket(other, CLOSE_CODES.REPLACED, "replaced");
        }
      }

      const record = this.registry.get(ticket.courierId);
      if (record) {
        const s = record.state;
        const cour: CourFrame = {
          t: "cour",
          ts: s[2],
          p: [[0, s[3], s[4], s[5], s[6], s[7]]],
        };
        if (socket.send(JSON.stringify(cour))) {
          this.framesOut.cour += 1;
        }
        if (s[8] === 0) {
          const lost: LostFrame = {
            t: "lost",
            at: record.lastSeenMs + STALE_AFTER_MS,
          };
          if (socket.send(JSON.stringify(lost))) {
            this.framesOut.lost += 1;
          }
        }
      }
    } else {
      if (ticket.dev) {
        const existing = this.port.getAdminSocketsForDevice(ticket.sub, ticket.dev);
        for (const other of existing) {
          if (other !== socket) {
            this.closeSocket(other, CLOSE_CODES.REPLACED, "replaced");
          }
        }
      }
      const admins = this.port.getSocketsByRole("admin");
      const snap = this.registry.snapshot(nowMs);
      if (socket.send(JSON.stringify(snap))) {
        this.framesOut.snap += 1;
      }
      if (admins.length <= 1) {
        this.registry.clearDirty();
      }
    }

    const alarmAt =
      ticket.role === "courier"
        ? Math.min(ticket.sessionExp * 1000, nowMs + REMOVE_AFTER_MS)
        : ticket.sessionExp * 1000;
    await this.port.ensureAlarm(alarmAt);
  }

  publishEvent(input: PublishEventInput, nowMs: number): { sent: number } {
    const cleanFrame: EvtFrame = {
      t: "evt",
      id: input.frame.id,
      o: input.frame.o,
      v: input.frame.v,
      k: input.frame.k,
    };
    const payload = JSON.stringify(cleanFrame);

    const targets = new Set<HubSocket>();
    for (const adminSocket of this.port.getSocketsByRole("admin")) {
      targets.add(adminSocket);
    }
    if (input.customerId) {
      for (const customerSocket of this.port.getCustomerSocketsForOrder(
        input.customerId,
        cleanFrame.o,
      )) {
        targets.add(customerSocket);
      }
    }
    for (const courierId of input.courierIds) {
      for (const courierSocket of this.port.getCourierSockets(courierId)) {
        targets.add(courierSocket);
      }
    }

    let sent = 0;
    for (const socket of targets) {
      if (this.closeIfExpired(socket, nowMs)) {
        continue;
      }
      if (socket.send(payload)) {
        this.framesOut.evt += 1;
        sent += 1;
      }
    }
    return { sent };
  }

  async onMessage(
    socket: HubSocket,
    message: string | ArrayBuffer,
    nowMs: number,
  ): Promise<void> {
    const attachment = socket.getAttachment();
    if (!attachment) {
      this.closeSocket(socket, CLOSE_CODES.INVALID, "missing_attachment");
      return;
    }

    if (nowMs >= attachment.sessionExp * 1000) {
      this.closeSocket(socket, CLOSE_CODES.SESSION_EXPIRED, "session_expired");
      return;
    }

    this.framesIn += 1;

    if (attachment.role !== "courier" || typeof message !== "string") {
      this.recordInvalid(socket, attachment);
      return;
    }

    const parsed = parseLocFrame(message);
    if (!parsed.ok) {
      this.recordInvalid(socket, attachment);
      return;
    }

    const bucket = this.getBucket(socket, attachment, nowMs);
    const rate = bucket.consume(nowMs);
    attachment.rate = bucket.snapshot();
    if (!rate.allowed) {
      this.droppedRate += 1;
      socket.setAttachment(attachment);
      if (rate.shouldClose) {
        this.closeSocket(socket, CLOSE_CODES.RATE_LIMITED, "rate_limited");
      }
      return;
    }

    const frame = parsed.frame;
    if (attachment.lastSeq !== null && frame.s <= attachment.lastSeq) {
      socket.setAttachment(attachment);
      return;
    }

    this.pointsIn += frame.p.length;
    const hasAdmins = this.port.getSocketsByRole("admin").length > 0;
    const state = this.registry.recordLocation(
      attachment.sub,
      frame,
      nowMs,
      hasAdmins,
    );

    attachment.lastSeq = frame.s;
    attachment.lastState = state;
    attachment.lastSeenMs = nowMs;
    socket.setAttachment(attachment);

    const customers = this.port.getCustomerSocketsForCourier(attachment.sub);
    if (customers.length > 0) {
      const courPayload = JSON.stringify({
        t: "cour",
        ts: frame.ts,
        p: frame.p,
      } satisfies CourFrame);

      for (const customerSocket of customers) {
        if (this.closeIfExpired(customerSocket, nowMs)) {
          continue;
        }
        if (customerSocket.send(courPayload)) {
          this.framesOut.cour += 1;
        }
      }
    }

    if (hasAdmins) {
      this.scheduleAdminFlushIfNeeded();
    }

    await this.port.ensureAlarm(nowMs + STALE_AFTER_MS);
  }

  onClose(socket: HubSocket, code: number, nowMs: number): void {
    this.recordCloseCode(socket, code);
    if (this.persistedCloses.has(socket)) {
      return;
    }
    this.persistedCloses.add(socket);

    const att = socket.getAttachment();
    if (att?.role === "courier" && code !== CLOSE_CODES.REPLACED) {
      const hasReplacement = this.port
        .getCourierSockets(att.sub)
        .some((other) => other !== socket);
      if (!hasReplacement) {
        const record = this.registry.get(att.sub);
        if (record) {
          this.grace.set(att.sub, { record, dueMs: nowMs + SAVE_GRACE_MS });
          this.scheduleStorageFlush();
        }
      }
    }
  }

  onStorageFlush(nowMs: number): void {
    this.storageFlushPending = false;
    const saves: CourierRecord[] = [];
    for (const [id, entry] of this.grace) {
      if (entry.dueMs <= nowMs) {
        this.grace.delete(id);
        saves.push(entry.record);
        this.persistedDisconnected.add(id);
      }
    }
    if (saves.length > 0 || this.pendingDeletes.size > 0) {
      const deletes = [...this.pendingDeletes];
      this.pendingDeletes.clear();
      this.port.writeDisconnectedCouriers(saves, deletes);
    }
    if (this.grace.size > 0) this.scheduleStorageFlush();
  }

  private queueDelete(courierId: string): void {
    this.grace.delete(courierId);
    if (this.persistedDisconnected.delete(courierId)) {
      this.pendingDeletes.add(courierId);
      this.scheduleStorageFlush();
    }
  }

  private scheduleStorageFlush(): void {
    if (this.storageFlushPending) return;
    this.storageFlushPending = true;
    this.port.scheduleStorageFlush(STORAGE_FLUSH_MS);
  }

  onAdminFlushTimer(nowMs: number): void {
    this.adminFlushPending = false;
    this.flushAdmins(this.port.getSocketsByRole("admin"), nowMs);
  }

  /** The courier's last known position in degrees, for dispatch; null when the hub has none. */
  courierPosition(courierId: string): { lat: number; lng: number } | null {
    const record = this.registry.get(courierId);
    return record ? { lat: record.state[3] / 1e6, lng: record.state[4] / 1e6 } : null;
  }

  async onAlarm(nowMs: number): Promise<void> {
    let earliestSocketDueMs: number | null = null;
    const liveAdmins: HubSocket[] = [];
    const silentCouriersToClose: HubSocket[] = [];

    for (const socket of this.port.getAllSockets()) {
      const att = socket.getAttachment();
      if (!att) continue;
      const expMs = att.sessionExp * 1000;
      if (nowMs >= expMs) {
        this.closeSocket(socket, CLOSE_CODES.SESSION_EXPIRED, "session_expired");
        continue;
      }
      let dueMs = expMs;
      if (att.role === "courier") {
        const lastActivityMs = att.lastSeenMs ?? att.connectedAtMs;
        if (lastActivityMs !== undefined) {
          const idleCloseAt = lastActivityMs + REMOVE_AFTER_MS;
          if (nowMs >= idleCloseAt) {
            silentCouriersToClose.push(socket);
            continue;
          }
          dueMs = Math.min(dueMs, idleCloseAt);
        }
      }
      if (earliestSocketDueMs === null || dueMs < earliestSocketDueMs) {
        earliestSocketDueMs = dueMs;
      }
      if (att.role === "admin") {
        liveAdmins.push(socket);
      }
    }

    const hasAdmins = liveAdmins.length > 0;
    const { wentStale, removed } = this.registry.sweep(nowMs, hasAdmins);

    for (const entry of wentStale) {
      const courierSockets = this.port.getCourierSockets(entry.courierId);
      const record = this.registry.get(entry.courierId);
      if (record) {
        for (const cs of courierSockets) {
          const att = cs.getAttachment();
          if (att) {
            att.lastState = record.state;
            cs.setAttachment(att);
          }
        }
      }

      const customers = this.port.getCustomerSocketsForCourier(entry.courierId);
      if (customers.length > 0) {
        const lostPayload = JSON.stringify({
          t: "lost",
          at: entry.at,
        } satisfies LostFrame);
        for (const customerSocket of customers) {
          if (this.closeIfExpired(customerSocket, nowMs)) {
            continue;
          }
          if (customerSocket.send(lostPayload)) {
            this.framesOut.lost += 1;
          }
        }
      }
    }

    for (const courierId of removed) {
      const courierSockets = this.port.getCourierSockets(courierId);
      for (const cs of courierSockets) {
        const att = cs.getAttachment();
        if (att && att.lastState) {
          delete att.lastState;
          delete att.lastSeenMs;
          cs.setAttachment(att);
        }
      }
      this.queueDelete(courierId);
    }

    for (const cs of silentCouriersToClose) {
      this.closeSocket(cs, CLOSE_CODES.IDLE_TIMEOUT, "idle_timeout");
    }

    if (hasAdmins && this.registry.hasDirty()) {
      const sinceLastFlush = nowMs - this.lastAdminFlushMs;
      if (this.lastAdminFlushMs === 0 || sinceLastFlush >= ADMIN_FLUSH_INTERVAL_MS) {
        this.flushAdmins(liveAdmins, nowMs);
      } else if (!this.adminFlushPending) {
        this.adminFlushPending = true;
        this.port.scheduleAdminFlush(ADMIN_FLUSH_INTERVAL_MS - sinceLastFlush);
      }
    }

    const regDue = this.registry.nextDueMs();
    const nextDue =
      regDue === null
        ? earliestSocketDueMs
        : earliestSocketDueMs === null
          ? regDue
          : Math.min(regDue, earliestSocketDueMs);
    await this.port.resetAlarm(nextDue);
  }

  getMetrics(): HubMetrics {
    return {
      startedAt: this.startedAt,
      sockets: {
        courier: this.port.getSocketsByRole("courier").length,
        customer: this.port.getSocketsByRole("customer").length,
        admin: this.port.getSocketsByRole("admin").length,
      },
      framesIn: this.framesIn,
      pointsIn: this.pointsIn,
      framesOut: { ...this.framesOut },
      droppedRate: this.droppedRate,
      droppedInvalid: this.droppedInvalid,
      closes: { ...this.closes },
    };
  }

  private getBucket(
    socket: HubSocket,
    attachment: SocketAttachment,
    nowMs: number,
  ): TokenBucket {
    let bucket = this.buckets.get(socket);
    if (!bucket) {
      bucket = new TokenBucket(nowMs, attachment.rate);
      this.buckets.set(socket, bucket);
    }
    return bucket;
  }

  private recordInvalid(socket: HubSocket, attachment: SocketAttachment): void {
    this.droppedInvalid += 1;
    attachment.invalidCount += 1;
    socket.setAttachment(attachment);
    if (attachment.invalidCount >= MAX_INVALID_FRAMES) {
      this.closeSocket(socket, CLOSE_CODES.INVALID, "invalid_frames");
    }
  }

  private closeIfExpired(socket: HubSocket, nowMs: number): boolean {
    const att = socket.getAttachment();
    if (att && nowMs >= att.sessionExp * 1000) {
      this.closeSocket(socket, CLOSE_CODES.SESSION_EXPIRED, "session_expired");
      return true;
    }
    return false;
  }

  private closeSocket(socket: HubSocket, code: number, reason: string): void {
    this.recordCloseCode(socket, code);
    socket.close(code, reason);
  }

  private recordCloseCode(socket: HubSocket, code: number): boolean {
    if (this.recordedCloses.has(socket)) {
      return false;
    }
    this.recordedCloses.add(socket);
    const key = String(code);
    this.closes[key] = (this.closes[key] ?? 0) + 1;
    return true;
  }

  private scheduleAdminFlushIfNeeded(): void {
    if (this.adminFlushPending || !this.registry.hasDirty()) {
      return;
    }
    this.adminFlushPending = true;
    this.port.scheduleAdminFlush(ADMIN_FLUSH_INTERVAL_MS);
  }

  private flushAdmins(admins: HubSocket[], nowMs: number): void {
    if (admins.length === 0) {
      this.registry.clearDirty();
      return;
    }
    const delta = this.registry.flushDelta(nowMs);
    if (!delta) {
      return;
    }
    const serialized = JSON.stringify(delta);
    this.lastAdminFlushMs = nowMs;
    for (const adminSocket of admins) {
      if (this.closeIfExpired(adminSocket, nowMs)) {
        continue;
      }
      if (adminSocket.send(serialized)) {
        this.framesOut.delta += 1;
      }
    }
  }
}
