// A made-up town at work, against the LOCAL stack only: customers order, the Worker offers each order to the nearest
// free courier (or, in a city with auto_dispatch off, an office reviews and offers), couriers ride and deliver. It
// follows the same HTTP and socket contracts as the apps, so the real apps and dashboard can join in.
//
//   npx tsx sim/world.ts                                 run until every planned order is finished, then check the books
//     --customers 12 --couriers 5 --admins 1 --orders 30
//     --every 4        seconds between new orders
//     --speed 8        how much faster than a real town couriers ride and people think
//     --live           keep new orders coming until Ctrl+C or --minutes, for looking at the apps
//     --minutes 30     with --live: stop after this long
//     --apps           leave the seeded customer's orders to a person at the dashboard, and offer some orders to the
//                      seeded courier (the courier app)
//     --port 8787
//
// Needs `npm run db:start` at the root. Results: .agents/runs/sim/<time>.json. Exit code 1 when a check fails.
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import WebSocket from "ws";

const EDGE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO = path.resolve(EDGE, "..");
const OUT = path.join(REPO, ".agents", "runs", "sim");
const CITY = "10000000-0000-4000-8000-000000000001";
const PARTNER = "20000000-0000-4000-8000-000000000001";
const APP_CUSTOMER = "30000000-0000-4000-8000-000000000011";
const APP_COURIER = "30000000-0000-4000-8000-000000000021";
/** Where the local auth container delivers its codes: supabase/config.jsonc. */
const SMS_HOOK_PORT = 8799;
/** The active zone of supabase/seed.sql. */
const ZONE = { west: 31.321, east: 31.359, south: 30.501, north: 30.539 };
const OPEN_STATES = "('submitted','in_review','approved','offered','accepted','at_source','price_pending','purchased','on_the_way','arrived')";
/** The seeded city offers customers' orders by itself (docs/AUTO_DISPATCH.md); the office then only steps in. */
const AUTO = execFileSync(
  "docker",
  ["exec", "-i", "supabase_db_minya-delivery", "psql", "-U", "postgres", "-d", "postgres", "-qtA"],
  { encoding: "utf8", input: `SELECT auto_dispatch FROM app.settings WHERE city_id = '${CITY}';` },
).trim() === "t";

const { values: args } = parseArgs({
  options: {
    customers: { type: "string", default: "12" },
    couriers: { type: "string", default: "5" },
    admins: { type: "string", default: "1" },
    orders: { type: "string", default: "30" },
    every: { type: "string", default: "4" },
    speed: { type: "string", default: "8" },
    minutes: { type: "string", default: "30" },
    port: { type: "string", default: "8787" },
    live: { type: "boolean", default: false },
    apps: { type: "boolean", default: false },
  },
});
const num = (v: string) => {
  const n = Number(v);
  assert(Number.isFinite(n) && n > 0, `not a positive number: ${v}`);
  return n;
};
const SPEED = num(args.speed);
const API = `http://127.0.0.1:${num(args.port)}`;

type Json = Record<string, unknown>;
type Point = { lat: number; lng: number };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Shops a courier may name that the town's list does not have yet. */
const NEW_SHOPS = ["فرن الحاج سيد", "صيدلية د. منى", "بقالة أبو علي", "خضار الأمانة", "كشك الصفا", "مكتبة النور الجديدة"];
const between = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;
/** A person thinking for `a` to `b` real seconds, at the town's speed. */
const think = (a: number, b: number) => sleep((between(a, b) * 1000) / SPEED);
const say = (text: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${text}`);
let stopping = false;

// ---------------------------------------------------------------- local stack

function psql(sql: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", "supabase_db_minya-delivery", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-qtA"],
    { encoding: "utf8", input: sql },
  ).trim();
}

interface Stack {
  url: string;
  anon: string;
  service: string;
  hookSecret: string;
}

function localStack(): Stack {
  const hookSecret = /^SEND_SMS_HOOK_SECRET=(.+)$/m.exec(readFileSync(path.join(REPO, "supabase", ".env.local"), "utf8"))![1]!.trim();
  const out = execFileSync("npx supabase status -o json", {
    cwd: REPO,
    shell: true,
    encoding: "utf8",
    env: { ...process.env, SEND_SMS_HOOK_SECRET: hookSecret },
    stdio: ["ignore", "pipe", "ignore"],
  });
  const s = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)) as Record<string, string>;
  // Made-up people and orders must never reach the real project.
  assert.equal(new URL(s.API_URL!).hostname, "127.0.0.1", "the simulator only runs against the local stack");
  return { url: s.API_URL!, anon: s.ANON_KEY!, service: s.SERVICE_ROLE_KEY!, hookSecret };
}

let workerLog = "";
async function startWorker(sb: Stack, tmp: string): Promise<ChildProcess> {
  const envFile = path.join(tmp, "worker.env");
  const vars = {
    APP_ENV: "local",
    CORS_ALLOWED_ORIGINS: "http://127.0.0.1:5173",
    TICKET_SECRET: randomBytes(32).toString("hex"),
    METRICS_TOKEN: randomBytes(32).toString("hex"),
    SUPABASE_URL: sb.url,
    SUPABASE_ANON_KEY: sb.anon,
    SUPABASE_SERVICE_ROLE_KEY: sb.service,
    SUPABASE_JWT_ISSUER: `${sb.url}/auth/v1`,
    SUPABASE_JWT_AUDIENCE: "authenticated",
    SUPABASE_JWKS_URL: `${sb.url}/auth/v1/.well-known/jwks.json`,
    SEND_SMS_HOOK_SECRET: sb.hookSecret,
    SMS_PROVIDER: "local",
    SMS_DAILY_GLOBAL_LIMIT: "100",
  };
  writeFileSync(envFile, Object.entries(vars).map(([k, v]) => `${k}=${v}\n`).join(""));
  const child = spawn(
    process.execPath,
    [
      path.join(EDGE, "node_modules", "wrangler", "bin", "wrangler.js"),
      ...["dev", "--ip", "127.0.0.1", "--port", args.port, "--env-file", envFile],
      ...["--persist-to", path.join(tmp, "persist"), "--test-scheduled", "--show-interactive-dev-session=false"],
    ],
    { cwd: EDGE, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
  );
  for (const stream of [child.stdout!, child.stderr!]) stream.on("data", (d: Buffer) => (workerLog += d.toString("utf8")));
  const end = Date.now() + 60_000;
  for (;;) {
    if (await fetch(`${API}/v1/me`).then(() => true, () => false)) return child;
    assert(child.exitCode === null && Date.now() < end, `the Worker did not start:\n${workerLog.slice(-2000)}`);
    await sleep(300);
  }
}

function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill();
  } catch {
    // already gone
  }
}

/** The auth container calls a fixed port for sign-in codes; pass it on to the Worker. */
async function startSmsBridge(): Promise<http.Server> {
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = Object.fromEntries(
      Object.entries(req.headers).filter(([k]) => !["host", "connection", "content-length", "transfer-encoding"].includes(k)),
    ) as Record<string, string>;
    const answer = await fetch(API + req.url, { method: "POST", headers, body: Buffer.concat(chunks) }).catch(() => null);
    res.writeHead(answer?.status ?? 502, { "content-type": "application/json" });
    res.end(answer ? Buffer.from(await answer.arrayBuffer()) : "{}");
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(SMS_HOOK_PORT, "0.0.0.0", resolve));
  return server;
}

// ---------------------------------------------------------------- measuring

interface Sample {
  ms: number;
  status: number;
}
const samples = new Map<string, Sample[]>();
const refusals = new Map<string, number>();
const brokenCalls: string[] = [];
let socketIn = 0;
let socketOut = 0;
let retried = 0;

interface Answer<T = Json> {
  status: number;
  data: T;
  code: string | null;
}

/**
 * Like the apps: a busy server (503, or no answer) is asked again up to three times, two seconds apart, with the same
 * idempotency key. Every try is timed; only the last answer counts as broken.
 */
async function call<T = Json>(token: string | null, method: string, route: string, body?: unknown, key?: string): Promise<Answer<T>> {
  for (let tries = 1; ; tries++) {
    const answer = await callOnce<T>(token, method, route, body, key, tries < 4);
    if (!answer.retry) return answer;
    retried++;
    await sleep(2_000);
  }
}

async function callOnce<T>(token: string | null, method: string, route: string, body: unknown, key: string | undefined, mayRetry: boolean): Promise<Answer<T> & { retry?: boolean }> {
  const name = `${method} ${route.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ":id")}`;
  const started = performance.now();
  let status = 0;
  let data: unknown = null;
  try {
    const res = await fetch(API + route, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
    status = res.status;
    data = await res.json().catch(() => null);
  } catch (err) {
    data = { error: { code: err instanceof Error ? err.name : "network" } };
  }
  const list = samples.get(name) ?? [];
  list.push({ ms: performance.now() - started, status });
  samples.set(name, list);
  const code = status >= 200 && status < 300 ? null : (((data as Json | null)?.error as Json | undefined)?.code as string | undefined) ?? `http_${status}`;
  // A 200 whose body did not arrive whole is no answer either.
  if (mayRetry && (status === 0 || status === 503 || (status === 200 && data === null))) return { status, code, data: data as T, retry: true };
  if (code) {
    const detail = ((data as Json | null)?.error as Json | undefined)?.detail;
    const label = `${status} ${code}${typeof detail === "string" ? `:${detail}` : ""}`;
    refusals.set(label, (refusals.get(label) ?? 0) + 1);
    if (status === 0 || status >= 500) brokenCalls.push(`${name} ${label}`);
  }
  return { status, data: data as T, code };
}

const percentile = (sorted: number[], p: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0);

// ---------------------------------------------------------------- people

interface Person {
  id: string;
  name: string;
  token: string;
}

async function auth(sb: Stack, method: string, route: string, body: unknown, admin: boolean): Promise<{ status: number; data: Json }> {
  const key = admin ? sb.service : sb.anon;
  const res = await fetch(`${sb.url}/auth/v1/${route}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as Json };
}

async function signIn(sb: Stack, email: string, password: string): Promise<string> {
  const res = await auth(sb, "POST", "token?grant_type=password", { email, password }, false);
  assert.equal(res.status, 200, `sign-in of ${email} answered ${res.status} ${JSON.stringify(res.data)}`);
  return res.data.access_token as string;
}

const FIRST = ["محمد", "أحمد", "سارة", "منى", "كريم", "هبة", "يوسف", "نور", "مصطفى", "إيمان", "خالد", "دينا"];
const LAST = ["السيد", "حسن", "عبدالله", "إبراهيم", "فتحي", "شوقي", "رمضان", "عطية"];

/** The same made-up people every run; each run gives them a new password. */
async function people(sb: Stack, role: "customer" | "courier" | "admin", count: number, password: string): Promise<Person[]> {
  const digit = { customer: "1", courier: "2", admin: "3" }[role];
  const wanted = Array.from({ length: count }, (_, i) => ({
    email: `sim-${role}-${i + 1}@sim.local`,
    phone: `+20109${digit}${String(i + 1).padStart(6, "0")}`,
    name: `${FIRST[i % FIRST.length]} ${LAST[Math.floor(i / FIRST.length + i) % LAST.length]}`,
  }));
  const known = new Map(
    psql(`SELECT email || '|' || id FROM auth.users WHERE email LIKE 'sim-${role}-%@sim.local'`)
      .split("\n")
      .filter(Boolean)
      .map((l) => l.split("|") as [string, string]),
  );
  const ids: string[] = [];
  for (const w of wanted) {
    const id = known.get(w.email);
    const res = id
      ? await auth(sb, "PUT", `admin/users/${id}`, { password }, true)
      : await auth(sb, "POST", "admin/users", { ...w, password, email_confirm: true, phone_confirm: true, user_metadata: { name: w.name } }, true);
    assert.equal(res.status, 200, `${w.email}: ${JSON.stringify(res.data)}`);
    ids.push(res.data.id as string);
  }
  const list = ids.map((id) => `'${id}'`).join(",");
  psql(`UPDATE app.profiles SET role = '${role}', city_id = '${CITY}' WHERE id IN (${list});`);
  if (role === "courier") {
    psql(`INSERT INTO app.couriers (id, city_id, partner_id, active)
          SELECT id, '${CITY}', '${PARTNER}', true FROM app.profiles WHERE id IN (${list}) ON CONFLICT (id) DO NOTHING;`);
  }
  const out: Person[] = [];
  for (const [i, w] of wanted.entries()) out.push({ id: ids[i]!, name: w.name, token: await signIn(sb, w.email, password) });
  return out;
}

// ---------------------------------------------------------------- streets

const graph = JSON.parse(readFileSync(path.join(REPO, "map", "data", "street-graph.json"), "utf8")) as {
  nodes: [number, number][];
  edges: [number, number, number, number, number][];
};
const streets: { to: number; m: number }[][] = graph.nodes.map(() => []);
for (const [a, b, m] of graph.edges) {
  streets[a]!.push({ to: b, m });
  streets[b]!.push({ to: a, m });
}
const nodeAt = (i: number): Point => ({ lng: graph.nodes[i]![0], lat: graph.nodes[i]![1] });
const metres = (a: Point, b: Point) => Math.hypot((a.lat - b.lat) * 111_320, (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180));

/** Shortest way along the streets; a plain array as the queue is enough for a town of 9,600 corners. */
function route(from: number, to: number): number[] | null {
  const best = new Map<number, number>([[from, 0]]);
  const before = new Map<number, number>();
  const heap: [number, number][] = [[0, from]];
  const push = (item: [number, number]) => {
    let i = heap.push(item) - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p]![0] <= heap[i]![0]) break;
      [heap[p], heap[i]] = [heap[i]!, heap[p]!];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1;
        const r = l + 1;
        let s = i;
        if (l < heap.length && heap[l]![0] < heap[s]![0]) s = l;
        if (r < heap.length && heap[r]![0] < heap[s]![0]) s = r;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i]!, heap[s]!];
        i = s;
      }
    }
    return top;
  };
  while (heap.length) {
    const [d, n] = pop();
    if (n === to) {
      const way = [to];
      while (way[0] !== from) way.unshift(before.get(way[0]!)!);
      return way;
    }
    if (d > best.get(n)!) continue;
    for (const s of streets[n]!) {
      const next = d + s.m;
      if (next < (best.get(s.to) ?? Infinity)) {
        best.set(s.to, next);
        before.set(s.to, n);
        push([next, s.to]);
      }
    }
  }
  return null;
}

/** Corners inside the zone that can all reach each other. */
const corners = (() => {
  const seen = new Set<number>();
  let biggest: number[] = [];
  for (let start = 0; start < streets.length; start++) {
    if (seen.has(start)) continue;
    const part = [start];
    seen.add(start);
    for (let i = 0; i < part.length; i++) {
      for (const { to } of streets[part[i]!]!) {
        if (!seen.has(to)) {
          seen.add(to);
          part.push(to);
        }
      }
    }
    if (part.length > biggest.length) biggest = part;
  }
  return biggest.filter((i) => {
    const p = nodeAt(i);
    return p.lng > ZONE.west && p.lng < ZONE.east && p.lat > ZONE.south && p.lat < ZONE.north;
  });
})();
const cornerNear = (p: Point) => corners.reduce((a, b) => (metres(nodeAt(b), p) < metres(nodeAt(a), p) ? b : a));

// ---------------------------------------------------------------- the town

/**
 * What happens to an order, and the state it must end in. A dearer price waits for the customer's answer: in the app
 * (dearer_*) or told to the courier on the phone (price_by_phone, phone_refused). A clarification needs the office's
 * review, so it only happens where the office reviews orders.
 */
const STORIES = {
  plain: { ends: "delivered", weight: 8, auto: true, office: true },
  dearer_approved: { ends: "delivered", weight: 3, auto: true, office: true },
  dearer_refused: { ends: "cancelled", weight: 1, auto: true, office: true },
  price_by_phone: { ends: "delivered", weight: 1, auto: true, office: true },
  phone_refused: { ends: "cancelled", weight: 1, auto: true, office: true },
  clarification: { ends: "delivered", weight: 2, auto: false, office: true },
  courier_declines: { ends: "delivered", weight: 2, auto: true, office: true },
  offer_expires: { ends: "delivered", weight: 1, auto: true, office: true },
  reassigned: { ends: "delivered", weight: 1, auto: true, office: true },
  customer_cancels: { ends: "cancelled", weight: 1, auto: true, office: true },
  not_available: { ends: "unavailable", weight: 1, auto: true, office: true },
  refused_at_door: { ends: "refused", weight: 1, auto: true, office: true },
  ride_failed: { ends: "failed", weight: 1, auto: true, office: true },
} as const;
type Story = keyof typeof STORIES;
const STORY_NAMES = (Object.keys(STORIES) as Story[]).filter((s) => (AUTO ? STORIES[s].auto : STORIES[s].office));
/** Stories where the courier waits for the customer's answer to the price before buying. */
const ASKS_PRICE = new Set<Story>(["dearer_approved", "dearer_refused", "price_by_phone", "phone_refused"]);
const STORY_BAG = STORY_NAMES.flatMap((s) => Array<Story>(STORIES[s].weight).fill(s));

interface Order {
  id: string;
  story: Story;
  customer: Person;
  state: string;
  version: number;
  budget: number;
  bornAt: number;
  endedAt: number | null;
  /** The one-time turn of a story (declined, expired, reassigned) has happened. */
  turned: boolean;
  shop: number;
  door: number;
  /** Where the dispatcher measures from: the named shop, else the door. */
  pickAt: Point;
}
const orders = new Map<string, Order>();
const DONE = new Set(["delivered", "cancelled", "unavailable", "refused", "failed"]);
/** Answers that only mean someone else was faster. */
const RACES = new Set(["guard_failed:courier_busy", "guard_failed:offer_expired", "guard_failed:clarification_open"]);
const failures: string[] = [];
const fail = (text: string) => {
  failures.push(text);
  say(`FAILED  ${text}`);
};
const seenByOffice = new Map<string, number>();
/** Couriers with nothing in hand, and how often an offer went to the nearest of them. */
const idleCouriers = new Set<string>();
const offerStats = { seen: 0, toNearestIdle: 0 };
let finesCollected = 0;

/** One command with the newest version; a lost race is read again and tried once more, like a person would. */
async function command(who: Person, orderId: string, action: string, payload: Json = {}): Promise<Answer> {
  let last: Answer = { status: 0, data: {}, code: "not_sent" };
  for (let round = 0; round < 4; round++) {
    const now = await call(who.token, "GET", `/v1/orders/${orderId}`);
    if (now.status !== 200) return now;
    if (!(now.data.allowed_actions as string[]).includes(action)) return { status: 409, data: now.data, code: "not_allowed_now" };
    last = await call(who.token, "POST", `/v1/orders/${orderId}/commands`, { action, expected_version: now.data.version, payload }, randomUUID());
    if (last.status === 429) await sleep(5_000);
    else if (last.status !== 409) break;
  }
  if (last.status === 200) note(orderId, last.data.state as string, last.data.version as number);
  return last;
}

function note(orderId: string, state: string, version: number): void {
  const o = orders.get(orderId);
  if (!o || version <= o.version) return;
  o.state = state;
  o.version = version;
  if (DONE.has(state)) {
    o.endedAt = Date.now();
    say(`${o.story.padEnd(17)} ${state.padEnd(11)} ${o.customer.name}`);
  }
}

async function openSocket(who: Person, body: Json, onFrame: (m: Json) => void): Promise<WebSocket | null> {
  const ticket = await call<{ ticket: string; city_id: string }>(who.token, "POST", "/v1/realtime/ticket", body);
  if (ticket.status !== 200) return null;
  const ws = new WebSocket(`${API.replace("http", "ws")}/v1/realtime/${ticket.data.city_id}`, ["minya.v1", ticket.data.ticket]);
  ws.on("message", (d) => {
    socketIn++;
    onFrame(JSON.parse(d.toString()) as Json);
  });
  return new Promise((resolve) => {
    ws.once("open", () => resolve(ws));
    ws.once("error", () => resolve(null));
  });
}

const REQUESTS = [
  "عيش بلدي 10 وجبنة بيضا نص كيلو",
  "علبة لبن وكيس سكر وزيت",
  "فرخة مشوية ورز وسلطة",
  "دوا كحة للأطفال من أقرب صيدلية",
  "2 كيلو طماطم وكيلو خيار",
  "شاحن موبايل type c",
  "تصوير ورق 20 صفحة من المكتبة",
  "كيلو بسبوسة مشكل",
];

async function placeOrder(customer: Person, story: Story): Promise<void> {
  const door = pick(corners);
  const shop = pick(corners);
  const at = nodeAt(door);
  const address = await call(customer.token, "POST", "/v1/addresses", {
    city_id: CITY,
    lng: at.lng,
    lat: at.lat,
    street: `شارع المحاكاة ${door}`,
    landmark: "جنب المسجد",
  });
  if (!address.data?.id) return fail(`address refused: ${address.status} ${address.code}`);
  const budget = Math.round(between(40, 150)) * 100;
  const buy = nodeAt(shop);
  const named = Math.random() < 0.6;
  const body = {
    city_id: CITY,
    address_id: address.data.id,
    request_text: pick(REQUESTS),
    budget_piastres: budget,
    payment_method: "cash",
    ...(named ? { purchase_place_text: "محل السوق", purchase_lng: buy.lng, purchase_lat: buy.lat } : {}),
  };
  const key = randomUUID();
  // A shaky network sends the same order twice; it must stay one order.
  const twice = Math.random() < 0.25;
  const [first, second] = await Promise.all([
    call(customer.token, "POST", "/v1/orders", body, key),
    twice ? call(customer.token, "POST", "/v1/orders", body, key) : null,
  ]);
  if (first.status !== 201 && first.status !== 200) return fail(`order refused: ${first.status} ${first.code}`);
  if (second && second.data.id !== first.data.id) fail(`the same order sent twice became two: ${first.data.id} ${second.data.id}`);
  const id = first.data.id as string;
  orders.set(id, {
    id,
    story,
    customer,
    state: first.data.state as string,
    version: first.data.version as number,
    budget,
    bornAt: Date.now(),
    endedAt: null,
    turned: false,
    shop,
    door,
    pickAt: named ? buy : at,
  });
  void customerFollows(orders.get(id)!).catch((err: unknown) => fail(`customer of ${id}: ${String(err)}`));
}

/** The customer's side of one order: answers, approves or backs out, and watches the rider. */
async function customerFollows(o: Order): Promise<void> {
  const who = o.customer;
  let socket = null as WebSocket | null;
  let wake = () => {};
  if (o.story === "customer_cancels") {
    await think(5, 20);
    const res = await command(who, o.id, "cancel", {});
    if (res.status !== 200) fail(`cancel ${o.id}: ${res.status} ${res.code}`);
    return;
  }
  while (!stopping && !DONE.has(o.state)) {
    const now = await call(who.token, "GET", `/v1/orders/${o.id}`);
    if (now.status === 200) {
      const state = now.data.state as string;
      note(o.id, state, now.data.version as number);
      const can = now.data.allowed_actions as string[];
      if (can.includes("answer_clarification")) {
        await think(4, 15);
        await command(who, o.id, "answer_clarification", { answer: "أيوه، النوع العادي" });
      } else if (
        // Every price needs the customer's yes before the courier buys; some customers answer on the phone instead.
        state === "price_pending" &&
        can.includes("approve_price") &&
        o.story !== "price_by_phone" &&
        o.story !== "phone_refused"
      ) {
        await think(4, 15);
        if (o.story === "dearer_refused") await command(who, o.id, "reject_price");
        else if (now.data.approved_price_piastres !== now.data.quoted_price_piastres) await command(who, o.id, "approve_price");
      }
      const riding = ["accepted", "at_source", "price_pending", "purchased", "on_the_way", "arrived"].includes(state);
      if (riding && (!socket || socket.readyState !== WebSocket.OPEN)) {
        socket = await openSocket(who, { orderId: o.id }, (m) => {
          if (m.t === "evt") {
            if (m.o !== o.id) fail(`customer ${who.id} was told about another order ${String(m.o)}`);
            wake();
          }
        });
      }
    }
    if (DONE.has(o.state)) break;
    await Promise.race([sleep(5_000), new Promise<void>((r) => (wake = r))]);
  }
  socket?.close();
  if (o.state === "delivered") {
    const rated = await call(who.token, "POST", `/v1/orders/${o.id}/rating`, { stars: pick([3, 4, 5, 5]), tags: ["fast"] });
    if (rated.status >= 300) fail(`rating ${o.id}: ${rated.status} ${rated.code}`);
  }
}

// ---------------------------------------------------------------- office

interface CourierRow {
  courier_id: string;
  on_shift: boolean;
  current_order_id: string | null;
}
const position = new Map<string, Point>();
/** Couriers with an offer on its way, so two admins do not pick the same one. */
const asked = new Set<string>();
const inWork = new Set<string>();
let offersToApp = 0;

async function office(admin: Person, all: boolean): Promise<void> {
  let wake = () => {};
  let socket = null as WebSocket | null;
  while (!stopping) {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      socket = await openSocket(admin, { dev: `sim-${admin.id}` }, (m) => {
        if (m.t !== "evt") return;
        seenByOffice.set(m.o as string, Math.max(seenByOffice.get(m.o as string) ?? 0, m.v as number));
        wake();
      });
    }
    const [queue, fleet] = await Promise.all([
      call<Json[]>(admin.token, "GET", "/v1/admin/queue"),
      call<CourierRow[]>(admin.token, "GET", "/v1/admin/couriers"),
    ]);
    if (queue.status === 200 && fleet.status === 200) {
      for (const row of queue.data) {
        const id = row.id as string;
        const planned = orders.get(id);
        if (!planned && !all) continue; // a person at the dashboard takes it
        if (planned) note(id, row.state as string, row.version as number);
        if (inWork.has(id)) continue;
        inWork.add(id);
        try {
          await handle(admin, row, planned, fleet.data);
        } finally {
          inWork.delete(id);
        }
      }
    }
    await Promise.race([sleep(4_000), new Promise<void>((r) => (wake = r))]);
    await sleep(700); // a burst of hints is one look at the queue
  }
  socket?.close();
}

async function handle(admin: Person, row: Json, o: Order | undefined, fleet: CourierRow[]): Promise<void> {
  const id = row.id as string;
  const story = o?.story ?? "plain";
  const expect = (what: string, res: Answer) => {
    // Another hand may have been faster: the customer cancelled, or the offer ran out meanwhile.
    // 429 is the office's own limit of 30 commands a minute per admin; the order waits for the next look.
    if (![200, 409, 429].includes(res.status) && !RACES.has(res.code ?? "")) fail(`${what} ${id}: ${res.status} ${res.code}`);
  };
  switch (row.state) {
    case "submitted":
      if (story !== "customer_cancels") expect("start_review", await command(admin, id, "start_review"));
      return;
    case "in_review":
      if (row.needs_clarification) return;
      if (story === "not_available") expect("mark_unavailable", await command(admin, id, "mark_unavailable", { reason: "الصنف مش موجود" }));
      else if (story === "clarification" && o && !o.turned) {
        o.turned = true;
        expect("ask_clarification", await command(admin, id, "ask_clarification", { question: "تحب أي نوع؟" }));
      } else expect("approve", await command(admin, id, "approve", { budget_piastres: row.budget_piastres, delivery_fee_piastres: row.delivery_fee_piastres }));
      return;
    case "approved": {
      // The Worker offers customers' orders by itself; the office does not step in.
      if (AUTO) return;
      const free = fleet.filter((c) => c.on_shift && !c.current_order_id && !asked.has(c.courier_id));
      const bots = free.filter((c) => c.courier_id !== APP_COURIER);
      const person = args.apps && story === "plain" ? free.find((c) => c.courier_id === APP_COURIER) : undefined;
      const shop = o ? nodeAt(o.shop) : { lat: row.address_lat as number, lng: row.address_lng as number };
      const far = (c: CourierRow) => metres(position.get(c.courier_id) ?? shop, shop);
      const chosen = person ?? bots.sort((a, b) => far(a) - far(b))[0];
      if (!chosen) return;
      asked.add(chosen.courier_id);
      const res = await command(admin, id, "offer", { courier_id: chosen.courier_id });
      chosen.current_order_id = id; // this look at the fleet is old now; the next one tells the truth
      if (res.status !== 200) asked.delete(chosen.courier_id);
      else if (person) {
        offersToApp++;
        say(`offer sent to the courier app: ${String(row.request_text)}`);
        setTimeout(() => asked.delete(chosen.courier_id), 50_000);
      }
      expect("offer", res);
      return;
    }
    case "at_source":
    case "price_pending":
      // Where the office never reviewed the order, it learns at the shop that the item is not there.
      if (AUTO && story === "not_available" && o && !o.turned) {
        o.turned = true;
        expect("mark_unavailable", await command(admin, id, "mark_unavailable", { reason: "الصنف مش موجود" }));
      }
      return;
    case "accepted":
      if (story === "reassigned" && o && !o.turned) {
        o.turned = true;
        expect("reassign", await command(admin, id, "reassign", { reason: "المندوب اتعطل" }));
      }
      return;
    case "on_the_way":
      if (story === "ride_failed") expect("mark_failed", await command(admin, id, "mark_failed", { reason: "العنوان مش موجود" }));
      return;
    case "arrived":
      if (story === "refused_at_door") expect("mark_refused", await command(admin, id, "mark_refused", { reason: "العميل رفض يستلم" }));
      return;
  }
}

// ---------------------------------------------------------------- couriers

const JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z",
  "base64",
);

async function courier(who: Person): Promise<void> {
  let here = pick(corners);
  let at = nodeAt(here);
  let bearing = 0;
  let moving = false;
  let busy = false;
  let seq = 0;
  let wake = () => {};
  let socket = null as WebSocket | null;
  let everyMs = 5_000;
  position.set(who.id, at);

  const started = await call(who.token, "POST", "/v1/shifts/start", {});
  if (started.status !== 200) return fail(`shift of ${who.name}: ${started.status} ${started.code}`);

  const connect = async () => {
    seq = 0;
    socket = await openSocket(who, {}, (m) => {
      if (m.t === "cfg") everyMs = Math.min(5_000, (m.ivl as Record<string, number>).busy ?? 5_000);
      if (m.t === "evt") wake();
    });
  };
  const report = () => {
    if (socket?.readyState !== WebSocket.OPEN) return;
    socketOut++;
    const p = [0, Math.round(at.lat * 1e6), Math.round(at.lng * 1e6), Math.round(bearing) % 360, moving ? 60 : 0, 8];
    socket.send(JSON.stringify({ t: "loc", s: ++seq, ts: Date.now(), st: busy ? "busy" : "free", p: [p] }));
  };
  await connect();
  report();
  const reporting = (async () => {
    while (!stopping) {
      await sleep(everyMs);
      if (socket?.readyState !== WebSocket.OPEN) await connect();
      report();
    }
  })();

  /** Rides the streets at the town's 20 km/h, times the speed-up. Stops early when the order is taken away. */
  let carry = 0;
  const ride = async (to: number, still: () => boolean) => {
    const way = route(here, to) ?? [here, to];
    moving = true;
    const stepMs = 250;
    for (let i = 1; i < way.length; i++) {
      const a = nodeAt(way[i - 1]!);
      const b = nodeAt(way[i]!);
      const m = metres(a, b);
      bearing = (Math.atan2((b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat) * 180) / Math.PI + 360;
      carry += m;
      at = b;
      here = way[i]!;
      position.set(who.id, at);
      const perStep = (20_000 / 3_600_000) * stepMs * SPEED;
      while (carry >= perStep) {
        carry -= perStep;
        await sleep(stepMs);
        if (stopping || !still()) {
          moving = false;
          return;
        }
      }
    }
    moving = false;
  };

  /** For wandering a little when there is no work. */
  let idleSince = Date.now();
  while (!stopping) {
    const now = await call<{ offer: Json | null; order: Json | null }>(who.token, "GET", "/v1/courier/current");
    if (now.status === 200 && now.data.offer) {
      const id = now.data.offer.id as string;
      const o = orders.get(id);
      if (o && idleCouriers.has(who.id)) {
        offerStats.seen++;
        const mine = metres(at, o.pickAt);
        if ([...idleCouriers].every((c) => c === who.id || metres(position.get(c) ?? at, o.pickAt) >= mine)) offerStats.toNearestIdle++;
      }
      idleCouriers.delete(who.id);
      await think(3, 10);
      if (o && !o.turned && o.story === "offer_expires") {
        o.turned = true; // looks away until the server takes the offer back
        await sleep(47_000);
        asked.delete(who.id);
        continue;
      }
      if (o && !o.turned && o.story === "courier_declines") {
        o.turned = true;
        await command(who, id, "decline_offer", { reason: "بعيد عليا" });
        asked.delete(who.id);
        continue;
      }
      await call(who.token, "GET", `/v1/courier/orders/${id}/shops`);
      const res = await command(who, id, "accept_offer");
      asked.delete(who.id);
      if (![200, 404, 409].includes(res.status) && !RACES.has(res.code ?? "")) fail(`accept ${id}: ${res.status} ${res.code}`);
      continue;
    }
    if (now.status === 200 && now.data.order) {
      idleCouriers.delete(who.id);
      busy = true;
      idleSince = Date.now();
      await carryOrder(now.data.order);
      busy = false;
      continue;
    }
    if (now.status === 200) idleCouriers.add(who.id);
    // A customer who refused a price may owe the trip: the courier collects it and says so.
    const fines = await call<{ due: { order_id: string }[] }>(who.token, "GET", "/v1/courier/fines");
    for (const fine of fines.status === 200 ? fines.data.due : []) {
      await think(5, 15);
      const paid = await call(who.token, "POST", `/v1/courier/orders/${fine.order_id}/fine`, {});
      if (paid.status === 200) finesCollected++;
      else if (paid.code !== "guard_failed:fine_not_due") fail(`collect fine ${fine.order_id}: ${paid.status} ${paid.code}`);
    }
    if (Date.now() - idleSince > 40_000 / SPEED) {
      idleSince = Date.now();
      const near = corners.filter((c) => metres(nodeAt(c), at) < 350);
      if (near.length) void ride(pick(near), () => !busy);
    }
    await Promise.race([sleep(6_000), new Promise<void>((r) => (wake = r))]);
  }
  await reporting;
  socket?.close();

  /**
   * «اشتريت منين؟»: most couriers tap a suggested shop, some name a shop that is not on the list yet (it then
   * enters the list where they stand), a few skip it.
   */
  async function tellShop(id: string): Promise<void> {
    const roll = Math.random();
    if (roll < 0.1) return;
    const picks = await call<{ shops: { id: string }[] }>(who.token, "GET", `/v1/courier/orders/${id}/shops`);
    // Not always the first: real couriers spread over the shops near them.
    const first = picks.status === 200 && picks.data.shops.length ? pick(picks.data.shops.slice(0, 3)) : undefined;
    const body =
      first && roll < 0.75
        ? { shop_id: first.id, lat: at.lat, lng: at.lng }
        : { name: pick(NEW_SHOPS), lat: at.lat, lng: at.lng };
    const res = await call(who.token, "POST", `/v1/courier/orders/${id}/shop`, body);
    if (res.status >= 500 || res.status === 400 || res.status === 403) fail(`bought at ${id}: ${res.status} ${res.code}`);
  }

  /** One step of the order in hand, then the caller reads the server again. */
  async function carryOrder(row: Json): Promise<void> {
    const id = row.id as string;
    const o = orders.get(id);
    const price = row.quoted_price_piastres as number | null;
    // What the customer said they would spend; an automatic order's budget is their whole limit.
    const budget = o?.budget ?? (row.budget_piastres as number);
    const mine = () => !o || !DONE.has(o.state);
    const step = async (action: string, payload: Json = {}) => {
      const res = await command(who, id, action, payload);
      // 404 and 409: the office or the customer ended it a moment ago.
      if (![200, 404, 409].includes(res.status)) fail(`${action} ${id}: ${res.status} ${res.code}`);
      return res;
    };
    switch (row.state) {
      case "accepted":
        if (o?.story === "reassigned" && !o.turned) {
          await sleep(1_500);
          return;
        }
        await ride(o?.shop ?? pick(corners), mine);
        await step("arrive_at_source");
        return;
      case "at_source": {
        await think(20, 60);
        const dearer = o !== undefined && ASKS_PRICE.has(o.story);
        await step("enter_price", { quoted_price_piastres: Math.round((budget * (dearer ? between(1.1, 1.3) : between(0.7, 1))) / 100) * 100 });
        await tellShop(id);
        return;
      }
      case "price_pending": {
        // Nothing is bought before the customer agreed to this price.
        if (row.approved_price_piastres !== price) {
          // The customer answered on WhatsApp or the phone; the courier records it.
          if (o && !o.turned && (o.story === "price_by_phone" || o.story === "phone_refused")) {
            o.turned = true;
            await think(10, 30);
            await step(o.story === "price_by_phone" ? "approve_price" : "reject_price", {
              by: o.story === "price_by_phone" ? "whatsapp" : "phone",
            });
            return;
          }
          await Promise.race([sleep(3_000), new Promise<void>((r) => (wake = r))]);
          return;
        }
        const slot = await call<{ path: string; upload_url: string }>(who.token, "POST", `/v1/orders/${id}/uploads`, { content_type: "image/jpeg", size_bytes: JPEG.length });
        if (slot.status >= 300) {
          if (slot.status !== 403 && slot.status !== 404) fail(`receipt slot ${id}: ${slot.status} ${slot.code}`);
          await sleep(500);
          return;
        }
        const put = await fetch(slot.data.upload_url, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: JPEG });
        if (!put.ok) fail(`receipt upload ${id}: ${put.status}`);
        await step("mark_purchased", { receipt_attachment_path: slot.data.path });
        return;
      }
      case "purchased":
        await step("start_delivery");
        return;
      case "on_the_way": {
        if (o?.story === "ride_failed") {
          await sleep(1_500);
          return;
        }
        const door = o?.door ?? cornerNear(pointOf(row.address_point) ?? at);
        await ride(door, mine);
        await step("arrive_at_customer");
        return;
      }
      case "arrived":
        if (o?.story === "refused_at_door") {
          await sleep(1_500);
          return;
        }
        await think(10, 30);
        await step("mark_delivered", { collected_piastres: row.amount_due_piastres });
        return;
      default:
        await sleep(1_000);
    }
  }
}

function pointOf(geo: unknown): Point | null {
  const c = (geo as { coordinates?: [number, number] } | null)?.coordinates;
  return c ? { lng: c[0], lat: c[1] } : null;
}

// ---------------------------------------------------------------- what must be refused

async function trespass(customers: Person[], couriers: Person[]): Promise<void> {
  const [a, b] = customers;
  assert(b, "needs a second customer");
  const ofFirst = () => [...orders.values()].find((o) => o.customer.id === a!.id);
  for (let i = 0; i < 60 && !ofFirst(); i++) await sleep(500);
  const order = ofFirst();
  assert(order, "the first customer has no order");
  const address = await call(a!.token, "POST", "/v1/addresses", { city_id: CITY, lng: 31.34, lat: 30.52, street: "شارع الاختبار" });
  const outside = await call(a!.token, "POST", "/v1/addresses", { city_id: CITY, lng: 31.38, lat: 30.52, street: "بره المنطقة" });
  const body = (over: Json) => ({ city_id: CITY, address_id: address.data.id, request_text: "اختبار", budget_piastres: 5_000, payment_method: "cash", ...over });
  const idle = couriers.find((c) => c.id !== undefined)!;
  const expectRefusal = async (what: string, want: number[], res: Promise<Answer<unknown>>) => {
    const got = await res;
    if (!want.includes(got.status)) fail(`${what}: expected ${want.join(" or ")}, got ${got.status} ${got.code}`);
  };
  await expectRefusal("no sign-in", [401], call(null, "GET", "/v1/orders"));
  await expectRefusal("made-up token", [401], call("not.a.token", "GET", "/v1/orders"));
  await expectRefusal("another customer's order", [404], call(b.token, "GET", `/v1/orders/${order.id}`));
  await expectRefusal("cancelling another customer's order", [403, 404], call(b.token, "POST", `/v1/orders/${order.id}/commands`, { action: "cancel", expected_version: 1, payload: {} }, randomUUID()));
  await expectRefusal("watching another customer's rider", [403, 404], call(b.token, "POST", "/v1/realtime/ticket", { orderId: order.id }));
  for (const [what, token] of [["customer", a!.token], ["courier", idle.token]] as const) {
    const queue = await call<Json[]>(token, "GET", "/v1/admin/queue");
    if (queue.status === 200 && queue.data.length > 0) fail(`a ${what} can read the office queue`);
  }
  await expectRefusal("a customer starting a shift", [403], call(a!.token, "POST", "/v1/shifts/start", {}));
  await expectRefusal("budget above the limit", [422], call(a!.token, "POST", "/v1/orders", body({ budget_piastres: 9_000_000 }), randomUUID()));
  await expectRefusal("a door outside the zone", [422], call(a!.token, "POST", "/v1/orders", body({ address_id: outside.data.id }), randomUUID()));
  await expectRefusal("an empty request", [400, 422], call(a!.token, "POST", "/v1/orders", body({ request_text: "" }), randomUUID()));
  await expectRefusal("a payment method that is off", [422], call(a!.token, "POST", "/v1/orders", body({ payment_method: "instapay" }), randomUUID()));
}

// ---------------------------------------------------------------- the books

function checkBooks(): void {
  const ids = [...orders.keys()].map((id) => `'${id}'`).join(",");
  if (!ids) return;
  const mustBeEmpty = (what: string, sql: string) => {
    const rows = psql(sql);
    if (rows) fail(`${what}: ${rows.split("\n").slice(0, 5).join(" ; ")}`);
  };
  const real = new Map(psql(`SELECT id || '|' || state FROM app.orders WHERE id IN (${ids})`).split("\n").map((l) => l.split("|") as [string, string]));
  for (const o of orders.values()) {
    const state = real.get(o.id);
    // A live town stops mid-way: only the orders that finished are judged there.
    if ((!args.live || o.endedAt) && state !== STORIES[o.story].ends) fail(`${o.story} ${o.id} ended as ${state}, not ${STORIES[o.story].ends}`);
  }
  if (AUTO && !args.apps) {
    mustBeEmpty("the office approved or offered an automatic order", `SELECT order_id || ' ' || action FROM app.order_events WHERE order_id IN (${ids}) AND action IN ('start_review', 'approve', 'offer') AND actor_role <> 'system'`);
    mustBeEmpty("an order the system did not approve", `SELECT o.id FROM app.orders o WHERE o.id IN (${ids}) AND NOT EXISTS (SELECT 1 FROM app.order_events e WHERE e.order_id = o.id AND e.action = 'auto_approve')`);
    mustBeEmpty("a delivered order that never reached a courier by the system", `SELECT o.id FROM app.orders o WHERE o.id IN (${ids}) AND o.state = 'delivered' AND NOT EXISTS (SELECT 1 FROM app.order_events e WHERE e.order_id = o.id AND e.action = 'offer' AND e.actor_role = 'system')`);
  }
  mustBeEmpty("history does not match the version", `SELECT o.id FROM app.orders o WHERE o.id IN (${ids}) AND o.version <> (SELECT count(*) FROM app.order_events e WHERE e.order_id = o.id)`);
  mustBeEmpty("history with a gap", `SELECT order_id FROM (SELECT order_id, version, lag(version) OVER (PARTITION BY order_id ORDER BY version) AS before FROM app.order_events WHERE order_id IN (${ids})) x WHERE before IS NOT NULL AND version <> before + 1`);
  mustBeEmpty("money does not add up", `SELECT id FROM app.orders WHERE id IN (${ids}) AND state = 'delivered' AND collected_piastres IS DISTINCT FROM quoted_price_piastres + delivery_fee_piastres`);
  mustBeEmpty("delivered without a receipt", `SELECT o.id FROM app.orders o WHERE o.id IN (${ids}) AND o.state = 'delivered' AND NOT EXISTS (SELECT 1 FROM app.order_attachments a WHERE a.order_id = o.id AND a.kind = 'receipt')`);
  mustBeEmpty("bought above the budget without approval", `SELECT id FROM app.orders WHERE id IN (${ids}) AND state = 'delivered' AND quoted_price_piastres > (settings_snapshot->>'effective_max_order_piastres')::bigint`);
  mustBeEmpty("a courier with two open orders", `SELECT courier_id FROM app.orders WHERE courier_id IS NOT NULL AND state IN ${OPEN_STATES} GROUP BY courier_id HAVING count(*) > 1`);
  mustBeEmpty("messages that never left the outbox", `SELECT topic || ' ' || attempts || ' ' || coalesce(last_error, '') FROM app.outbox WHERE order_id IN (${ids}) AND delivered_at IS NULL AND topic NOT LIKE '%push%'`);
  mustBeEmpty("delivered without a note to the customer", `SELECT o.id FROM app.orders o WHERE o.id IN (${ids}) AND o.state = 'delivered' AND NOT EXISTS (SELECT 1 FROM app.notifications n WHERE n.order_id = o.id AND n.user_id = o.customer_id)`);
  let blind = 0;
  for (const o of orders.values()) if ((seenByOffice.get(o.id) ?? 0) < Number(psql(`SELECT version FROM app.orders WHERE id = '${o.id}'`))) blind++;
  if (blind && !args.live) fail(`the office was not told live about the last change of ${blind} orders`);
}

function report(startedAt: number): void {
  const done = [...orders.values()].filter((o) => o.endedAt);
  const delivered = done.filter((o) => o.state === "delivered");
  const minutes = (Date.now() - startedAt) / 60_000;
  const routes = [...samples.entries()]
    .map(([name, list]) => {
      const ms = list.map((s) => s.ms).sort((a, b) => a - b);
      return { name, calls: list.length, p50: percentile(ms, 50), p95: percentile(ms, 95), max: Math.round(ms.at(-1) ?? 0), broken: list.filter((s) => s.status === 0 || s.status >= 500).length };
    })
    .sort((a, b) => b.calls - a.calls);
  const calls = routes.reduce((n, r) => n + r.calls, 0);
  const all = [...samples.values()].flat().map((s) => s.ms).sort((a, b) => a - b);
  // What the Worker measured itself, without this machine's network and the simulator's own queue.
  const inside = [...workerLog.matchAll(/"duration_ms":(\d+)/g)].map((m) => Number(m[1])).sort((a, b) => a - b);
  const summary = {
    serverP50: percentile(inside, 50),
    serverP95: percentile(inside, 95),
    args,
    minutes: Number(minutes.toFixed(1)),
    orders: orders.size,
    finished: done.length,
    delivered: delivered.length,
    stories: Object.fromEntries(STORY_NAMES.map((s) => [s, [...orders.values()].filter((o) => o.story === s).length])),
    calls,
    callsPerSecond: Number((calls / minutes / 60).toFixed(1)),
    p50: percentile(all, 50),
    p95: percentile(all, 95),
    p99: percentile(all, 99),
    socketFramesIn: socketIn,
    socketFramesOut: socketOut,
    retriedAfterBusy: retried,
    offersToApp,
    auto: AUTO,
    offersSeenWhileIdle: offerStats.seen,
    offersToNearestIdle: offerStats.toNearestIdle,
    finesCollected,
    refusals: Object.fromEntries(refusals),
    brokenCalls: brokenCalls.slice(0, 50),
    failures,
    routes,
  };
  const file = path.join(OUT, `${new Date(startedAt).toISOString().slice(0, 19).replace(/:/g, "-")}.json`);
  writeFileSync(file, JSON.stringify(summary, null, 2));
  console.log(`\n${"route".padEnd(44)} calls    p50    p95    max  broken`);
  for (const r of routes) console.log(`${r.name.padEnd(44)} ${String(r.calls).padStart(5)} ${String(r.p50).padStart(6)} ${String(r.p95).padStart(6)} ${String(r.max).padStart(6)} ${String(r.broken).padStart(7)}`);
  console.log(`\n${orders.size} orders, ${done.length} finished, ${delivered.length} delivered in ${summary.minutes} min`);
  console.log(`${calls} calls (${summary.callsPerSecond}/s), p50 ${summary.p50} ms, p95 ${summary.p95} ms, p99 ${summary.p99} ms; socket frames ${socketOut} up, ${socketIn} down`);
  console.log(`inside the Worker: p50 ${summary.serverP50} ms, p95 ${summary.serverP95} ms`);
  console.log(`refusals: ${[...refusals].map(([k, n]) => `${k} x${n}`).join(", ") || "none"}`);
  console.log(
    `dispatch: ${AUTO ? "automatic" : "by the office"}; ${offerStats.toNearestIdle} of ${offerStats.seen} offers went to the nearest idle courier; ${finesCollected} fines collected`,
  );
  console.log(`details: ${path.relative(REPO, file)}`);
}

// ---------------------------------------------------------------- run

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const tmp = path.join(OUT, `tmp-${Date.now()}`);
  mkdirSync(tmp, { recursive: true });
  const sb = localStack();
  // Yesterday's town goes home: nothing open, nobody on shift.
  psql(`
    UPDATE app.dispatch_offers SET status = 'cancelled', responded_at = now() WHERE status = 'pending';
    UPDATE app.orders SET state = 'cancelled', courier_id = NULL WHERE state IN ${OPEN_STATES};
    UPDATE app.shifts SET ended_at = now() WHERE ended_at IS NULL;
    UPDATE app.outbox SET delivered_at = now() WHERE delivered_at IS NULL;
    UPDATE app.customer_fines f SET status = 'forgiven', settled_at = now(), settled_role = 'admin'
    FROM auth.users u WHERE u.id = f.customer_id AND u.email LIKE 'sim-%@sim.local' AND f.status = 'due';
    UPDATE app.profiles p SET blocked = false FROM auth.users u WHERE u.id = p.id AND u.email LIKE 'sim-%@sim.local';`);
  const password = randomBytes(18).toString("base64url");
  const [customers, couriers, admins] = [
    await people(sb, "customer", num(args.customers), password),
    await people(sb, "courier", num(args.couriers), password),
    await people(sb, "admin", num(args.admins), password),
  ];
  const worker = await startWorker(sb, tmp);
  const bridge = await startSmsBridge();
  if (args.apps) {
    // The dashboard signs in as the seeded admin; the file is not committed and only opens the local stack.
    const admin = "30000000-0000-4000-8000-000000000001";
    const own = randomBytes(12).toString("base64url");
    const res = await auth(sb, "PUT", `admin/users/${admin}`, { password: own, email_confirm: true }, true);
    assert.equal(res.status, 200);
    writeFileSync(path.join(OUT, "dashboard-login.txt"), `admin1@dev.local\n${own}\n`);
    writeFileSync(path.join(OUT, "worker.log"), "");
  }
  // The first calls wake the Worker and the database; they say nothing about a working day.
  for (const p of [customers[0]!, couriers[0]!, admins[0]!]) {
    for (let i = 0; i < 4; i++) await Promise.all(["/v1/me", "/v1/orders", "/v1/admin/queue", "/v1/courier/current"].map((r) => call(p.token, "GET", r)));
  }
  samples.clear();
  refusals.clear();
  brokenCalls.length = 0;
  const startedAt = Date.now();
  workerLog = "";
  say(`the town is open: ${customers.length} customers, ${couriers.length} couriers, ${admins.length} in the office, ${API}`);
  process.once("SIGINT", () => (stopping = true));

  const cron = setInterval(() => void fetch(`${API}/__scheduled?cron=*+*+*+*+*`).catch(() => {}), 20_000);
  // The app's sign-in reads its code from here (android/scripts/sim.sh).
  const codes = args.apps ? setInterval(() => writeFileSync(path.join(OUT, "worker.log"), workerLog.slice(-200_000)), 500) : undefined;
  try {
    const staff = [...couriers.map(courier), ...admins.map((a) => office(a, !args.apps))].map((p) =>
      p.catch((err: unknown) => fail(`someone gave up: ${err instanceof Error ? err.stack : String(err)}`)),
    );
    const wanted = args.live ? Infinity : num(args.orders);
    const closeAt = args.live ? startedAt + num(args.minutes) * 60_000 : Infinity;
    for (let i = 0; i < wanted && !stopping && Date.now() < closeAt; i++) {
      // Every story once first, then as often as its weight says.
      const story = !args.live && i < STORY_NAMES.length ? STORY_NAMES[i]! : pick(STORY_BAG);
      void placeOrder(customers[i % customers.length]!, story).catch((err: unknown) => fail(`order: ${String(err)}`));
      if (!args.live && i === 3) void sleep(1_500).then(() => trespass(customers, couriers)).catch((err: unknown) => fail(`trespass: ${String(err)}`));
      const pause = num(args.every) * 1_000 * between(0.5, 1.5);
      // In a live town the couriers set the pace: no more than two waiting orders each.
      do await sleep(Math.min(pause, 2_000));
      while (args.live && !stopping && Date.now() < closeAt && [...orders.values()].filter((o) => !o.endedAt).length >= couriers.length * 2);
      if (pause > 2_000) await sleep(pause - 2_000);
    }
    const giveUpAt = Date.now() + 15 * 60_000;
    while (!args.live && !stopping && [...orders.values()].some((o) => !o.endedAt)) {
      if (Date.now() > giveUpAt) {
        fail(`${[...orders.values()].filter((o) => !o.endedAt).length} orders never finished`);
        break;
      }
      await sleep(1_000);
    }
    await sleep(4_000); // the last messages leave the outbox
    stopping = true;
    await Promise.race([Promise.all(staff), sleep(60_000)]);
    checkBooks();
    for (const call of new Set(brokenCalls)) fail(`broken call: ${call}`);
    report(startedAt);
  } finally {
    clearInterval(cron);
    clearInterval(codes);
    bridge.close();
    bridge.closeAllConnections();
    writeFileSync(path.join(OUT, "worker-last.log"), workerLog);
    killTree(worker);
    await sleep(800);
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); // holds local keys
  }
  console.log(failures.length ? `\nTOWN FAILED: ${failures.length} problems` : "\nTOWN PASSED");
  process.exit(failures.length ? 1 : 0);
}

await main();
