import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import WebSocket from "ws";
import {
  DEFAULT_CFG_FRAME,
  PROTOCOL_SUBPROTOCOL,
  type CfgFrame,
  type CourFrame,
  type DeltaFrame,
  type LocFrame,
  type Point,
  type SnapFrame,
} from "../src/modules/tracking/domain/frames.js";
import {
  COOLDOWN_CLOSE_MS,
  MAX_OFFLINE_POINTS,
  nextReconnectAction,
  reconnectDelayMs,
  shouldResetReconnectAttempt,
} from "../src/modules/tracking/domain/reconnect.js";
import type { TicketPayload } from "../src/modules/tracking/domain/ticket.js";

const LAT_MIN = 30.49;
const LAT_MAX = 30.54;
const LNG_MIN = 31.32;
const LNG_MAX = 31.38;
const METERS_PER_DEG_LAT = 111_320;
const METERS_PER_DEG_LNG = 111_320 * Math.cos((30.515 * Math.PI) / 180);
const SPEED_MIN_MPS = (15 * 1000) / 3600;
const SPEED_MAX_MPS = (45 * 1000) / 3600;
const DRAIN_MS = 2_500;
const CONNECT_WAVE_SIZE = 100;
const RECONNECT_WINDOW_CAP_MS = 45_000;

interface SimConfig {
  url: string;
  city: string;
  couriers: number;
  customers: number;
  admins: number;
  seconds: number;
  dropAllAt: number | null;
  out: string | null;
}

interface LatencySummary {
  p50: number;
  p95: number;
  p99: number;
  count: number;
}

interface SimOutput {
  config: SimConfig;
  framesSent: number;
  framesReceivedByCustomers: number;
  expectedCustomerFrames: number;
  excludedFrames: number;
  deliveryRatio: number | null;
  customerLatencyMs: LatencySummary;
  adminLatencyMs: LatencySummary;
  sampleAgeMs: LatencySummary;
  recoverySeconds: number | null;
  eventLoopDelayP99Ms: number;
  connectionsDropped: Record<string, number>;
  handshakeFailures: Record<string, number>;
  hubMetrics: unknown;
}

function parseArgs(argv: string[]): SimConfig {
  const map = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const val = argv[i + 1];
      if (val === undefined || val.startsWith("--")) {
        throw new Error(`Missing value for flag --${key}`);
      }
      map.set(key, val);
      i += 1;
    }
  }

  const url = map.get("url");
  if (!url) throw new Error("--url is required");

  const couriers = Number(map.get("couriers") ?? "10");
  const customers = Number(map.get("customers") ?? "6");
  const admins = Number(map.get("admins") ?? "1");
  const seconds = Number(map.get("seconds") ?? "30");
  const dropAllAtRaw = map.get("drop-all-at");
  const dropAllAt = dropAllAtRaw !== undefined ? Number(dropAllAtRaw) : null;
  const city = map.get("city") ?? "minya-al-qamh";
  const out = map.get("out") ?? null;

  if (!Number.isInteger(couriers) || couriers < 1) {
    throw new Error("--couriers must be a positive integer");
  }
  if (!Number.isInteger(customers) || customers < 0 || customers > couriers) {
    throw new Error("--customers must be an integer between 0 and couriers");
  }
  if (!Number.isInteger(admins) || admins < 0) {
    throw new Error("--admins must be a non-negative integer");
  }
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error("--seconds must be positive");
  }
  if (dropAllAt !== null && (!Number.isFinite(dropAllAt) || dropAllAt <= 0 || dropAllAt >= seconds)) {
    throw new Error("--drop-all-at must be between 0 and --seconds");
  }

  return { url, city, couriers, customers, admins, seconds, dropAllAt, out };
}

function signTicketSync(payload: TicketPayload, secret: string): string {
  const payloadPart = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sigPart = createHmac("sha256", secret).update(payloadPart).digest("base64url");
  return `${payloadPart}.${sigPart}`;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

function summarizeLatencies(samples: number[]): LatencySummary {
  if (samples.length === 0) {
    return { p50: 0, p95: 0, p99: 0, count: 0 };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    p50: Number(percentile(sorted, 50).toFixed(2)),
    p95: Number(percentile(sorted, 95).toFixed(2)),
    p99: Number(percentile(sorted, 99).toFixed(2)),
    count: sorted.length,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildWsUrl(baseUrl: string, city: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  return `${trimmed}/v1/realtime/${encodeURIComponent(city)}`;
}

function buildMetricsUrl(baseUrl: string, city: string): string {
  const httpBase = baseUrl
    .replace(/^wss:\/\//, "https://")
    .replace(/^ws:\/\//, "http://")
    .replace(/\/+$/, "");
  return `${httpBase}/v1/metrics/${encodeURIComponent(city)}`;
}

interface SampledPoint {
  sampleMs: number;
  lat: number;
  lng: number;
  bearing: number;
  speed: number;
  accuracy: number;
}

class ManagedClient {
  ws: WebSocket | null = null;
  connected = false;
  private attempt = 0;
  private connectedAtMs = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalDrop = false;
  private stopped = false;

  constructor(
    private readonly wsUrl: string,
    private readonly buildTicket: () => string,
    private readonly onOpenCb: () => void,
    private readonly onMessageCb: (data: string) => void,
    private readonly onConnectionDropped: (code: number) => void,
    private readonly onHandshakeFailure: (reason: string) => void,
  ) {}

  connect(): Promise<void> {
    return new Promise((resolve) => {
      if (this.stopped) {
        resolve();
        return;
      }
      const ticket = this.buildTicket();
      const ws = new WebSocket(this.wsUrl, [PROTOCOL_SUBPROTOCOL, ticket]);
      this.ws = ws;
      let resolved = false;
      let opened = false;
      let handshakeReason: string | null = null;

      const done = (): void => {
        if (!resolved) {
          resolved = true;
          resolve();
        }
      };

      ws.on("open", () => {
        if (this.ws !== ws) return;
        opened = true;
        this.connected = true;
        this.connectedAtMs = Date.now();
        this.onOpenCb();
        done();
      });

      ws.on("message", (raw) => {
        if (this.ws !== ws) return;
        const text = typeof raw === "string" ? raw : raw.toString("utf8");
        this.onMessageCb(text);
      });

      ws.on("unexpected-response", (_req, res) => {
        handshakeReason = `HTTP_${res.statusCode ?? "UNKNOWN"}`;
        res.resume();
        ws.terminate();
      });

      ws.on("error", (err: NodeJS.ErrnoException) => {
        if (!opened && !handshakeReason) {
          handshakeReason = err.code ?? err.message ?? "ERROR";
        }
      });

      ws.on("close", (code) => {
        const wasCurrent = this.ws === ws;
        if (wasCurrent) {
          this.ws = null;
          this.connected = false;
        }
        done();

        if (this.stopped || !wasCurrent) {
          return;
        }

        const wasIntentional = this.intentionalDrop;
        this.intentionalDrop = false;

        if (!wasIntentional && code !== 1000) {
          if (opened) {
            this.onConnectionDropped(code);
          } else {
            this.onHandshakeFailure(handshakeReason ?? `CLOSE_${code}`);
          }
        }

        if (this.connectedAtMs > 0 && shouldResetReconnectAttempt(Date.now() - this.connectedAtMs)) {
          this.attempt = 0;
        }
        this.connectedAtMs = 0;

        const action = nextReconnectAction(code);
        if (action === "stop") {
          this.stopped = true;
          return;
        }

        const delayMs =
          action === "cooldown_60s"
            ? COOLDOWN_CLOSE_MS
            : reconnectDelayMs(this.attempt, Math.random);

        this.attempt += 1;
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          void this.connect();
        }, delayMs);
      });
    });
  }

  terminateForDrop(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.connected = false;
    if (this.ws) {
      this.intentionalDrop = true;
      this.ws.terminate();
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.connected = false;
    if (this.ws) {
      try {
        this.ws.close(1000, "sim_done");
      } catch {
        this.ws.terminate();
      }
      this.ws = null;
    }
  }

  send(payload: string): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(payload);
    return true;
  }
}

async function runInWaves(tasks: Array<() => Promise<void>>): Promise<void> {
  for (let i = 0; i < tasks.length; i += CONNECT_WAVE_SIZE) {
    const batch = tasks.slice(i, i + CONNECT_WAVE_SIZE);
    await Promise.all(batch.map((fn) => fn()));
  }
}

async function main(): Promise<void> {
  const config = parseArgs(process.argv.slice(2));
  const ticketSecret = process.env["TICKET_SECRET"];
  if (!ticketSecret) {
    throw new Error("TICKET_SECRET environment variable is required");
  }
  const metricsToken = process.env["METRICS_TOKEN"] ?? "";
  const wsUrl = buildWsUrl(config.url, config.city);

  const elMonitor = monitorEventLoopDelay({ resolution: 10 });
  elMonitor.enable();

  const connectionsDropped: Record<string, number> = {};
  const handshakeFailures: Record<string, number> = {};
  const recordConnectionDropped = (code: number): void => {
    const key = String(code);
    connectionsDropped[key] = (connectionsDropped[key] ?? 0) + 1;
  };
  const recordHandshakeFailure = (reason: string): void => {
    handshakeFailures[reason] = (handshakeFailures[reason] ?? 0) + 1;
  };

  const sessionTtlSec = Math.max(3600, Math.ceil(config.seconds) + 600);
  const makeTicket = (payloadFactory: (nowSec: number) => TicketPayload): (() => string) => {
    return () => {
      const nowSec = Math.floor(Date.now() / 1000);
      return signTicketSync(payloadFactory(nowSec), ticketSecret);
    };
  };

  let framesSent = 0;
  let expectedCustomerFrames = 0;
  let excludedFrames = 0;
  let framesReceivedByCustomers = 0;
  const customerLatencies: number[] = [];
  const adminLatencies: number[] = [];
  const sampleAges: number[] = [];

  let dropAtMs: number | null = null;
  let recoveredAtMs: number | null = null;
  let reconnectSettledAtMs: number | null = null;
  let sendingEnabled = false;

  const expectedByCourier = new Map<string, Set<number>>();
  const pointTsToSendMs = new Map<string, Map<number, number>>();
  const customerClients: ManagedClient[] = [];
  const adminClients: ManagedClient[] = [];
  const courierClients: ManagedClient[] = [];

  const adminOnlineAfterDrop: Array<Set<string>> = [];
  const targetRecoveryCount = Math.ceil(config.couriers * 0.95);

  const checkReconnectSettled = (): void => {
    if (dropAtMs === null || reconnectSettledAtMs !== null || recoveredAtMs === null) {
      return;
    }
    const connectedCustomers = customerClients.filter((c) => c.connected).length;
    if (connectedCustomers >= Math.ceil(config.customers * 0.99)) {
      reconnectSettledAtMs = Math.min(Date.now() + 500, dropAtMs + RECONNECT_WINDOW_CAP_MS);
    }
  };

  const isOutsideReconnectWindow = (nowMs: number): boolean => {
    if (dropAtMs === null) return true;
    if (nowMs < dropAtMs) return true;
    if (nowMs >= dropAtMs + RECONNECT_WINDOW_CAP_MS) return true;
    if (reconnectSettledAtMs !== null && nowMs >= reconnectSettledAtMs) return true;
    return false;
  };

  // 1. Setup admins
  for (let a = 0; a < config.admins; a++) {
    const onlineSet = new Set<string>();
    adminOnlineAfterDrop.push(onlineSet);
    const adminId = `admin-${a}`;
    const client = new ManagedClient(
      wsUrl,
      makeTicket((nowSec) => ({
        role: "admin",
        sub: adminId,
        city: config.city,
        exp: nowSec + 60,
        sessionExp: nowSec + sessionTtlSec,
      })),
      () => {},
      (text) => {
        const recvMs = Date.now();
        const frame = JSON.parse(text) as SnapFrame | DeltaFrame;
        if (frame.t === "snap" || frame.t === "delta") {
          for (const entry of frame.c) {
            const courierId = entry[0];
            const pointTs = entry[2];
            const online = entry[8];
            if (frame.t === "delta" && online === 1 && sendingEnabled) {
              const sendMs = pointTsToSendMs.get(courierId)?.get(pointTs);
              if (sendMs !== undefined) {
                adminLatencies.push(Math.max(0, recvMs - sendMs));
                sampleAges.push(Math.max(0, sendMs - pointTs));
              }
            }
            if (dropAtMs !== null && recoveredAtMs === null && online === 1 && pointTs >= dropAtMs) {
              onlineSet.add(courierId);
              if (onlineSet.size >= targetRecoveryCount) {
                recoveredAtMs = recvMs;
                checkReconnectSettled();
              }
            }
          }
        }
      },
      recordConnectionDropped,
      recordHandshakeFailure,
    );
    adminClients.push(client);
  }

  // 2. Setup customers (each follows distinct courier-0 .. courier-(M-1))
  for (let m = 0; m < config.customers; m++) {
    const courierId = `courier-${m}`;
    const expectedSet = new Set<number>();
    expectedByCourier.set(courierId, expectedSet);
    const client = new ManagedClient(
      wsUrl,
      makeTicket((nowSec) => ({
        role: "customer",
        sub: `customer-${m}`,
        city: config.city,
        courierId,
        orderId: `order-${m}`,
        exp: nowSec + 60,
        sessionExp: nowSec + sessionTtlSec,
      })),
      () => {
        checkReconnectSettled();
      },
      (text) => {
        const recvMs = Date.now();
        const frame = JSON.parse(text) as CourFrame | { t: "lost"; at: number };
        if (frame.t === "cour") {
          if (expectedSet.delete(frame.ts)) {
            framesReceivedByCustomers += 1;
            customerLatencies.push(Math.max(0, recvMs - frame.ts));
          }
        }
      },
      recordConnectionDropped,
      recordHandshakeFailure,
    );
    customerClients.push(client);
  }

  // 3. Setup couriers
  interface CourierRuntime {
    id: string;
    index: number;
    client: ManagedClient;
    lat: number;
    lng: number;
    heading: number;
    speedMps: number;
    seq: number;
    cfg: CfgFrame;
    buffer: SampledPoint[];
    sampleTimer: ReturnType<typeof setInterval> | null;
    sendStartTimer: ReturnType<typeof setTimeout> | null;
    sendTimer: ReturnType<typeof setInterval> | null;
    hasSentOnce: boolean;
    lastSentTs: number;
  }

  const couriers: CourierRuntime[] = [];

  const sampleCourierPoint = (c: CourierRuntime, nowMs: number): void => {
    const dtSec = c.cfg.smp / 1000;
    c.heading = (c.heading + (Math.random() - 0.5) * 30 + 360) % 360;
    c.speedMps = Math.min(
      SPEED_MAX_MPS,
      Math.max(SPEED_MIN_MPS, c.speedMps + (Math.random() - 0.5) * 1.5),
    );

    const rad = (c.heading * Math.PI) / 180;
    const dLat = (Math.cos(rad) * c.speedMps * dtSec) / METERS_PER_DEG_LAT;
    const dLng = (Math.sin(rad) * c.speedMps * dtSec) / METERS_PER_DEG_LNG;
    let nextLat = c.lat + dLat;
    let nextLng = c.lng + dLng;

    if (nextLat < LAT_MIN || nextLat > LAT_MAX) {
      nextLat = Math.min(LAT_MAX, Math.max(LAT_MIN, nextLat));
      c.heading = (180 - c.heading + 360) % 360;
    }
    if (nextLng < LNG_MIN || nextLng > LNG_MAX) {
      nextLng = Math.min(LNG_MAX, Math.max(LNG_MIN, nextLng));
      c.heading = (360 - c.heading) % 360;
    }

    c.lat = nextLat;
    c.lng = nextLng;

    c.buffer.push({
      sampleMs: nowMs,
      lat: Math.round(c.lat * 1e6),
      lng: Math.round(c.lng * 1e6),
      bearing: ((Math.round(c.heading) % 360) + 360) % 360,
      speed: Math.round(c.speedMps * 10),
      accuracy: 5,
    });

    if (c.buffer.length > MAX_OFFLINE_POINTS) {
      c.buffer.splice(0, c.buffer.length - MAX_OFFLINE_POINTS);
    }
  };

  const recordSendPointTs = (courierId: string, pointTs: number, sendMs: number): void => {
    let map = pointTsToSendMs.get(courierId);
    if (!map) {
      map = new Map<number, number>();
      pointTsToSendMs.set(courierId, map);
    }
    map.set(pointTs, sendMs);
    if (map.size > 10) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) {
        map.delete(oldest);
      }
    }
  };

  const sendCourierBatch = (c: CourierRuntime): void => {
    if (!sendingEnabled || !c.client.connected) {
      return;
    }
    const now = Date.now();
    const sendMs = now > c.lastSentTs ? now : c.lastSentTs + 1;
    c.lastSentTs = sendMs;
    if (c.buffer.length === 0) {
      sampleCourierPoint(c, sendMs);
    }

    const batch = c.buffer.splice(0, MAX_OFFLINE_POINTS);
    const points: Point[] = [];
    let prevDt = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < batch.length; i++) {
      const sp = batch[i]!;
      let dt = Math.round(sp.sampleMs - sendMs);
      if (dt <= prevDt) {
        dt = prevDt + 1;
      }
      prevDt = dt;
      points.push([dt, sp.lat, sp.lng, sp.bearing, sp.speed, sp.accuracy]);
    }

    c.seq += 1;
    const frame: LocFrame = {
      t: "loc",
      s: c.seq,
      ts: sendMs,
      st: "busy",
      p: points,
    };

    const newestPoint = points[points.length - 1]!;
    recordSendPointTs(c.id, sendMs + newestPoint[0], sendMs);

    if (c.client.send(JSON.stringify(frame))) {
      framesSent += 1;
      c.hasSentOnce = true;

      const customerIndex = c.index;
      if (customerIndex < config.customers) {
        if (isOutsideReconnectWindow(sendMs)) {
          expectedCustomerFrames += 1;
          expectedByCourier.get(c.id)?.add(sendMs);
        } else {
          excludedFrames += 1;
        }
      }
    }
  };

  for (let n = 0; n < config.couriers; n++) {
    const courierId = `courier-${n}`;
    const runtime: CourierRuntime = {
      id: courierId,
      index: n,
      client: null as unknown as ManagedClient,
      lat: LAT_MIN + Math.random() * (LAT_MAX - LAT_MIN),
      lng: LNG_MIN + Math.random() * (LNG_MAX - LNG_MIN),
      heading: Math.random() * 360,
      speedMps: SPEED_MIN_MPS + Math.random() * (SPEED_MAX_MPS - SPEED_MIN_MPS),
      seq: 0,
      cfg: DEFAULT_CFG_FRAME,
      buffer: [],
      sampleTimer: null,
      sendStartTimer: null,
      sendTimer: null,
      hasSentOnce: false,
      lastSentTs: 0,
    };

    runtime.client = new ManagedClient(
      wsUrl,
      makeTicket((nowSec) => ({
        role: "courier",
        sub: courierId,
        city: config.city,
        exp: nowSec + 60,
        sessionExp: nowSec + sessionTtlSec,
      })),
      () => {
        runtime.seq = 0;
      },
      (text) => {
        const parsed = JSON.parse(text) as CfgFrame;
        if (parsed.t === "cfg") {
          runtime.cfg = parsed;
          if (sendingEnabled && dropAtMs !== null && runtime.hasSentOnce) {
            sampleCourierPoint(runtime, Date.now());
            sendCourierBatch(runtime);
          }
        }
      },
      recordConnectionDropped,
      recordHandshakeFailure,
    );

    couriers.push(runtime);
    courierClients.push(runtime.client);
  }

  // Connect admins, customers, then couriers in waves
  await runInWaves(adminClients.map((c) => () => c.connect()));
  await runInWaves(customerClients.map((c) => () => c.connect()));
  await runInWaves(courierClients.map((c) => () => c.connect()));

  // Start random walks and evenly staggered courier transmissions
  sendingEnabled = true;
  for (const c of couriers) {
    const smpMs = c.cfg.smp;
    const ivlMs = c.cfg.ivl.busy;
    const offsetMs = Math.floor((c.index / config.couriers) * ivlMs);

    sampleCourierPoint(c, Date.now());
    c.sampleTimer = setInterval(() => {
      sampleCourierPoint(c, Date.now());
    }, smpMs);

    c.sendStartTimer = setTimeout(() => {
      c.sendStartTimer = null;
      sendCourierBatch(c);
      c.sendTimer = setInterval(() => {
        sendCourierBatch(c);
      }, ivlMs);
    }, offsetMs);
  }

  const startMs = Date.now();
  const endMs = startMs + config.seconds * 1000;

  if (config.dropAllAt !== null) {
    const waitDropMs = Math.max(0, startMs + config.dropAllAt * 1000 - Date.now());
    await sleep(waitDropMs);
    dropAtMs = Date.now();
    for (const set of adminOnlineAfterDrop) {
      set.clear();
    }
    for (const client of adminClients) client.terminateForDrop();
    for (const client of customerClients) client.terminateForDrop();
    for (const client of courierClients) client.terminateForDrop();
  }

  const remainingMs = Math.max(0, endMs - Date.now());
  await sleep(remainingMs);

  // Stop sending and allow in-flight frames to drain
  sendingEnabled = false;
  for (const c of couriers) {
    if (c.sampleTimer) clearInterval(c.sampleTimer);
    if (c.sendStartTimer) clearTimeout(c.sendStartTimer);
    if (c.sendTimer) clearInterval(c.sendTimer);
  }
  await sleep(DRAIN_MS);

  // Fetch hub metrics before closing sockets so active socket counts are visible
  let hubMetrics: unknown = null;
  if (metricsToken) {
    const resp = await fetch(buildMetricsUrl(config.url, config.city), {
      headers: { Authorization: `Bearer ${metricsToken}` },
    });
    if (resp.ok) {
      hubMetrics = await resp.json();
    } else {
      hubMetrics = { error: `HTTP ${resp.status}` };
    }
  }

  // Clean shutdown
  for (const client of courierClients) client.stop();
  for (const client of customerClients) client.stop();
  for (const client of adminClients) client.stop();

  elMonitor.disable();
  const eventLoopDelayP99Ms = Number((elMonitor.percentile(99) / 1e6).toFixed(2));

  const deliveryRatio =
    expectedCustomerFrames > 0
      ? Number((framesReceivedByCustomers / expectedCustomerFrames).toFixed(6))
      : null;

  const recoverySeconds =
    dropAtMs !== null && recoveredAtMs !== null
      ? Number(((recoveredAtMs - dropAtMs) / 1000).toFixed(3))
      : null;

  const output: SimOutput = {
    config,
    framesSent,
    framesReceivedByCustomers,
    expectedCustomerFrames,
    excludedFrames,
    deliveryRatio,
    customerLatencyMs: summarizeLatencies(customerLatencies),
    adminLatencyMs: summarizeLatencies(adminLatencies),
    sampleAgeMs: summarizeLatencies(sampleAges),
    recoverySeconds,
    eventLoopDelayP99Ms,
    connectionsDropped,
    handshakeFailures,
    hubMetrics,
  };

  if (config.out) {
    mkdirSync(dirname(config.out), { recursive: true });
    writeFileSync(config.out, JSON.stringify(output, null, 2) + "\n", "utf8");
  }

  process.stdout.write(JSON.stringify(output, null, 2) + "\n");

  if (deliveryRatio === null) {
    process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  if (err instanceof Error) {
    process.stderr.write(`${err.stack ?? err.message}\n`);
    if (err.cause !== undefined) {
      process.stderr.write(`cause: ${String(err.cause)}\n`);
    }
  } else {
    process.stderr.write(`${String(err)}\n`);
  }
  process.exit(1);
});
