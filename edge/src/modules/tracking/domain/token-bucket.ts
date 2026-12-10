const RATE_BUCKET_CAPACITY = 10;
const RATE_REFILL_PER_SEC = 1;
const RATE_DROP_WINDOW_MS = 60_000;
const RATE_MAX_DROPS_IN_WINDOW = 50;

export interface TokenBucketState {
  t: number;
  r: number;
  d: number[];
}

interface ConsumeResult {
  allowed: boolean;
  shouldClose: boolean;
}

export class TokenBucket {
  private tokens: number;
  private lastRefillMs: number;
  private dropTimestamps: number[];

  constructor(initialMs: number, state?: TokenBucketState) {
    if (state) {
      this.tokens = state.t;
      this.lastRefillMs = state.r;
      this.dropTimestamps = state.d.map((offsetMs) => state.r - offsetMs);
    } else {
      this.tokens = RATE_BUCKET_CAPACITY;
      this.lastRefillMs = initialMs;
      this.dropTimestamps = [];
    }
  }

  consume(nowMs: number): ConsumeResult {
    const elapsedMs = Math.max(0, nowMs - this.lastRefillMs);
    const refilled = (elapsedMs / 1000) * RATE_REFILL_PER_SEC;
    this.tokens = Math.min(RATE_BUCKET_CAPACITY, this.tokens + refilled);
    this.lastRefillMs = nowMs;

    const cutoff = nowMs - RATE_DROP_WINDOW_MS;
    let keepFrom = 0;
    while (keepFrom < this.dropTimestamps.length && this.dropTimestamps[keepFrom]! < cutoff) {
      keepFrom += 1;
    }
    if (keepFrom > 0) {
      this.dropTimestamps = this.dropTimestamps.slice(keepFrom);
    }

    if (this.tokens >= 1) {
      this.tokens -= 1;
      return { allowed: true, shouldClose: false };
    }

    this.dropTimestamps.push(nowMs);
    return {
      allowed: false,
      shouldClose: this.dropTimestamps.length >= RATE_MAX_DROPS_IN_WINDOW,
    };
  }

  snapshot(): TokenBucketState {
    return {
      t: Math.round(this.tokens * 1000) / 1000,
      r: this.lastRefillMs,
      d: this.dropTimestamps.map((ts) => Math.max(0, Math.round(this.lastRefillMs - ts))),
    };
  }
}
