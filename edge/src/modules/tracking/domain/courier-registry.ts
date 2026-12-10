import {
  REMOVE_AFTER_MS,
  STALE_AFTER_MS,
  type CourierState,
  type DeltaFrame,
  type LocFrame,
  type SnapFrame,
} from "./frames.js";

export interface CourierRecord {
  state: CourierState;
  lastSeenMs: number;
}

interface SweepResult {
  wentStale: Array<{ courierId: string; at: number }>;
  removed: string[];
}

export class CourierRegistry {
  private readonly records = new Map<string, CourierRecord>();
  private readonly dirty = new Set<string>();
  private readonly gone = new Set<string>();

  recordLocation(
    courierId: string,
    frame: LocFrame,
    nowMs: number,
    trackDirty: boolean,
  ): CourierState {
    const newest = frame.p[frame.p.length - 1]!;
    const pointTs = frame.ts + newest[0];
    const state: CourierState = [
      courierId,
      frame.st,
      pointTs,
      newest[1],
      newest[2],
      newest[3],
      newest[4],
      newest[5],
      1,
    ];
    this.records.set(courierId, { state, lastSeenMs: nowMs });
    this.gone.delete(courierId);
    if (trackDirty) {
      this.dirty.add(courierId);
    }
    return state;
  }

  hydrate(record: CourierRecord): void {
    const courierId = record.state[0];
    const existing = this.records.get(courierId);
    if (!existing || record.lastSeenMs >= existing.lastSeenMs) {
      this.records.set(courierId, {
        state: [...record.state],
        lastSeenMs: record.lastSeenMs,
      });
    }
    this.dirty.add(courierId);
  }

  get(courierId: string): CourierRecord | undefined {
    return this.records.get(courierId);
  }

  snapshot(nowMs: number): SnapFrame {
    const c: CourierState[] = [];
    for (const record of this.records.values()) {
      c.push(record.state);
    }
    return { t: "snap", now: nowMs, c };
  }

  hasDirty(): boolean {
    return this.dirty.size > 0 || this.gone.size > 0;
  }

  clearDirty(): void {
    this.dirty.clear();
    this.gone.clear();
  }

  flushDelta(nowMs: number): DeltaFrame | null {
    if (!this.hasDirty()) {
      return null;
    }
    const c: CourierState[] = [];
    for (const courierId of this.dirty) {
      const record = this.records.get(courierId);
      if (record) {
        c.push(record.state);
      }
    }
    const gone = Array.from(this.gone);
    this.dirty.clear();
    this.gone.clear();
    if (c.length === 0 && gone.length === 0) {
      return null;
    }
    return { t: "delta", now: nowMs, c, gone };
  }

  sweep(nowMs: number, trackDirty: boolean): SweepResult {
    const wentStale: Array<{ courierId: string; at: number }> = [];
    const removed: string[] = [];

    for (const [courierId, record] of this.records) {
      const ageMs = nowMs - record.lastSeenMs;
      if (ageMs >= REMOVE_AFTER_MS) {
        if (record.state[8] === 1) {
          wentStale.push({ courierId, at: record.lastSeenMs + STALE_AFTER_MS });
        }
        this.records.delete(courierId);
        this.dirty.delete(courierId);
        if (trackDirty) {
          this.gone.add(courierId);
        }
        removed.push(courierId);
      } else if (record.state[8] === 1 && ageMs >= STALE_AFTER_MS) {
        const prev = record.state;
        record.state = [
          prev[0],
          prev[1],
          prev[2],
          prev[3],
          prev[4],
          prev[5],
          prev[6],
          prev[7],
          0,
        ];
        if (trackDirty) {
          this.dirty.add(courierId);
        }
        wentStale.push({ courierId, at: record.lastSeenMs + STALE_AFTER_MS });
      }
    }

    return { wentStale, removed };
  }

  nextDueMs(): number | null {
    let earliest: number | null = null;
    for (const record of this.records.values()) {
      const due =
        record.state[8] === 1
          ? record.lastSeenMs + STALE_AFTER_MS
          : record.lastSeenMs + REMOVE_AFTER_MS;
      if (earliest === null || due < earliest) {
        earliest = due;
      }
    }
    return earliest;
  }
}
