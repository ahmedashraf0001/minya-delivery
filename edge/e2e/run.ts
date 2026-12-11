import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EDGE_DIR = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(EDGE_DIR, "..");
const TMP_ROOT = path.join(REPO_ROOT, ".agents", "runs", "tmp-edge");

const CITY_ID = "10000000-0000-4000-8000-000000000001";
const ADDR1_IN_ID = "40000000-0000-4000-8000-000000000001";
const ADMIN1_ID = "30000000-0000-4000-8000-000000000001";
const CUSTOMER1_ID = "30000000-0000-4000-8000-000000000011";
const CUSTOMER2_ID = "30000000-0000-4000-8000-000000000012";
const COURIER1_ID = "30000000-0000-4000-8000-000000000021";

interface SupabaseStatus {
  API_URL: string;
  ANON_KEY: string;
  SERVICE_ROLE_KEY: string;
}

function getSupabaseStatus(smsHookSecret: string): SupabaseStatus {
  const out = execFileSync(
    process.platform === "win32" ? "cmd.exe" : "npx",
    process.platform === "win32"
      ? ["/c", "npx", "supabase", "status", "-o", "json"]
      : ["supabase", "status", "-o", "json"],
    {
      cwd: REPO_ROOT,
      encoding: "utf8",
      env: { ...process.env, SEND_SMS_HOOK_SECRET: smsHookSecret },
    },
  );
  const jsonStart = out.indexOf("{");
  assert(jsonStart >= 0, `Could not parse supabase status JSON: ${out}`);
  const parsed = JSON.parse(out.slice(jsonStart)) as SupabaseStatus;
  assert(parsed.API_URL && parsed.ANON_KEY && parsed.SERVICE_ROLE_KEY);
  return parsed;
}

function psql(sql: string): string {
  return execFileSync(
    "docker",
    [
      "exec",
      "supabase_db_minya-delivery",
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-tAc",
      sql,
    ],
    { encoding: "utf8" },
  ).trim();
}

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        reject(new Error("Could not allocate free port"));
        return;
      }
      const { port } = addr;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function killProcessTree(pid: number | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (!pid) {
      resolve();
      return;
    }
    if (process.platform === "win32") {
      const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.on("close", () => resolve());
      killer.on("error", () => resolve());
    } else {
      try {
        process.kill(-pid, "SIGTERM");
      } catch {
        // already dead
      }
      resolve();
    }
  });
}

async function waitForWorkerReady(
  baseUrl: string,
  metricsToken: string,
  child: ReturnType<typeof spawn>,
): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`wrangler dev exited early with code ${child.exitCode}`);
    }
    try {
      const r = await fetch(`${baseUrl}/v1/metrics/e2e-ready`, {
        headers: { Authorization: `Bearer ${metricsToken}` },
      });
      if (r.status === 200) return;
    } catch {
      // not ready yet
    }
    await sleep(250);
  }
  throw new Error("Timed out waiting for wrangler dev");
}

function signWebhookHeaders(
  secret: string,
  webhookId: string,
  timestampSec: number,
  rawBody: string,
): Record<string, string> {
  const rawKey = Buffer.from(
    secret.replace(/^v1,/, "").replace(/^whsec_/, ""),
    "base64",
  );
  const sig = createHmac("sha256", rawKey)
    .update(`${webhookId}.${timestampSec}.${rawBody}`)
    .digest("base64");
  return {
    "Content-Type": "application/json",
    "webhook-id": webhookId,
    "webhook-timestamp": String(timestampSec),
    "webhook-signature": `v1,${sig}`,
  };
}

async function signInSeededUser(
  sb: SupabaseStatus,
  email: string,
): Promise<string> {
  const linkResp = await fetch(`${sb.API_URL}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: {
      apikey: sb.SERVICE_ROLE_KEY,
      Authorization: `Bearer ${sb.SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ type: "magiclink", email }),
  });
  assert.equal(
    linkResp.status,
    200,
    `generate_link failed for ${email}: ${await linkResp.clone().text()}`,
  );
  const linkData = (await linkResp.json()) as { hashed_token: string };

  const verifyResp = await fetch(`${sb.API_URL}/auth/v1/verify`, {
    method: "POST",
    headers: {
      apikey: sb.ANON_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      type: "magiclink",
      token_hash: linkData.hashed_token,
    }),
  });
  assert.equal(
    verifyResp.status,
    200,
    `verify failed for ${email}: ${await verifyResp.clone().text()}`,
  );
  const session = (await verifyResp.json()) as { access_token: string };
  const hdrJson = JSON.parse(
    Buffer.from(session.access_token.split(".")[0]!, "base64url").toString("utf8"),
  ) as { alg: string };
  assert.equal(hdrJson.alg, "ES256", "Expected real GoTrue ES256 JWT");
  return session.access_token;
}

interface LiveWs {
  ws: WebSocket;
  waitFor: <T = Record<string, unknown>>(
    predicate: (msg: Record<string, unknown>) => boolean,
    timeoutMs?: number,
  ) => Promise<T>;
  close: () => void;
}

function connectLiveWs(wsUrl: string, ticket: string): Promise<LiveWs> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, ["minya.v1", ticket]);
    const inbox: Record<string, unknown>[] = [];
    const waiters: Array<{
      predicate: (msg: Record<string, unknown>) => boolean;
      resolve: (msg: Record<string, unknown>) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }> = [];

    ws.on("message", (data) => {
      const parsed = JSON.parse(data.toString("utf8")) as Record<string, unknown>;
      for (let i = 0; i < waiters.length; i++) {
        const w = waiters[i]!;
        if (w.predicate(parsed)) {
          waiters.splice(i, 1);
          clearTimeout(w.timer);
          w.resolve(parsed);
          return;
        }
      }
      inbox.push(parsed);
    });

    ws.once("open", () => {
      resolve({
        ws,
        waitFor<T = Record<string, unknown>>(
          predicate: (msg: Record<string, unknown>) => boolean,
          timeoutMs = 8_000,
        ): Promise<T> {
          const idx = inbox.findIndex(predicate);
          if (idx >= 0) {
            return Promise.resolve(inbox.splice(idx, 1)[0] as T);
          }
          return new Promise<T>((res, rej) => {
            const timer = setTimeout(() => {
              const wi = waiters.findIndex((w) => w.timer === timer);
              if (wi >= 0) waiters.splice(wi, 1);
              rej(
                new Error(
                  `Timed out waiting for WS frame (${timeoutMs}ms). Inbox: ${JSON.stringify(inbox)}`,
                ),
              );
            }, timeoutMs);
            waiters.push({
              predicate,
              resolve: (m) => res(m as T),
              reject: rej,
              timer,
            });
          });
        },
        close() {
          try {
            ws.close();
          } catch {
            // ignore
          }
        },
      });
    });
    ws.once("error", reject);
  });
}

async function apiJson<T = Record<string, unknown>>(
  baseUrl: string,
  method: string,
  route: string,
  token: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<{ status: number; data: T; headers: Headers }> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...extraHeaders,
  };
  const resp = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await resp.json()) as T;
  return { status: resp.status, data, headers: resp.headers };
}

function getSendSmsHookSecretFromStack(): string {
  if (process.env.SEND_SMS_HOOK_SECRET?.trim()) {
    return process.env.SEND_SMS_HOOK_SECRET.trim();
  }
  const envLocalPath = path.join(REPO_ROOT, "supabase", ".env.local");
  if (existsSync(envLocalPath)) {
    const content = readFileSync(envLocalPath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      if (line.startsWith("SEND_SMS_HOOK_SECRET=")) {
        const value = line.slice("SEND_SMS_HOOK_SECRET=".length).trim();
        if (value) return value;
      }
    }
  }
  const envDump = execFileSync(
    "docker",
    [
      "inspect",
      "supabase_auth_minya-delivery",
      "--format",
      "{{range .Config.Env}}{{println .}}{{end}}",
    ],
    { encoding: "utf8" },
  );
  for (const line of envDump.split(/\r?\n/)) {
    if (line.startsWith("GOTRUE_HOOK_SEND_SMS_SECRETS=")) {
      const value = line.slice("GOTRUE_HOOK_SEND_SMS_SECRETS=".length).trim();
      if (value) return value;
    }
  }
  throw new Error(
    "SEND_SMS_HOOK_SECRET not set, not found in supabase/.env.local, and GOTRUE_HOOK_SEND_SMS_SECRETS not configured in supabase_auth_minya-delivery",
  );
}

function startHookForwarder(
  listenPort: number,
  targetBaseUrl: string,
): Promise<http.Server> {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const body = Buffer.concat(chunks);
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v === "string" && k.toLowerCase() !== "host") {
            headers[k] = v;
          }
        }
        const upstream = await fetch(`${targetBaseUrl}${req.url ?? "/"}`, {
          method: req.method ?? "POST",
          headers,
          body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
        });
        const respBuf = Buffer.from(await upstream.arrayBuffer());
        const outHeaders: Record<string, string> = {};
        upstream.headers.forEach((v, k) => {
          outHeaders[k] = v;
        });
        res.writeHead(upstream.status, outHeaders);
        res.end(respBuf);
      } catch (err) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { http_code: 502, message: String(err) } }));
      }
    });
    srv.once("error", reject);
    srv.listen(listenPort, "0.0.0.0", () => resolve(srv));
  });
}

async function signInWithPhoneOtp(
  sb: SupabaseStatus,
  phone: string,
  workerLogs: string[],
): Promise<string> {
  const startLen = workerLogs.join("").length;

  const otpResp = await fetch(`${sb.API_URL}/auth/v1/otp`, {
    method: "POST",
    headers: {
      apikey: sb.ANON_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ phone }),
  });
  assert.equal(
    otpResp.status,
    200,
    `GoTrue /otp failed (${otpResp.status}): ${await otpResp.clone().text()}`,
  );

  let otpCode: string | null = null;
  for (let i = 0; i < 60; i++) {
    const newLogs = workerLogs.join("").slice(startLen);
    const match = /\{"event":"local_sms_otp","otp":"(\d{6})"\}/.exec(newLogs);
    if (match?.[1]) {
      otpCode = match[1];
      break;
    }
    await sleep(100);
  }
  assert(
    otpCode,
    `Expected local_sms_otp log from GoTrue Send SMS hook. Captured logs:\n${workerLogs.join("").slice(startLen)}`,
  );
  assert(
    !workerLogs.join("").slice(startLen).includes(phone) &&
      !workerLogs.join("").slice(startLen).includes(phone.replace(/^\+/, "")),
    "Phone number must NEVER appear in logs",
  );

  const verifyResp = await fetch(`${sb.API_URL}/auth/v1/verify`, {
    method: "POST",
    headers: {
      apikey: sb.ANON_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      phone,
      token: otpCode,
      type: "sms",
    }),
  });
  assert.equal(
    verifyResp.status,
    200,
    `GoTrue /verify failed (${verifyResp.status}): ${await verifyResp.clone().text()}`,
  );
  const session = (await verifyResp.json()) as { access_token: string };
  const hdrJson = JSON.parse(
    Buffer.from(session.access_token.split(".")[0]!, "base64url").toString("utf8"),
  ) as { alg: string };
  assert.equal(hdrJson.alg, "ES256", "Expected real GoTrue ES256 JWT from phone OTP");
  return session.access_token;
}

async function main(): Promise<void> {
  const smsHookSecret = getSendSmsHookSecretFromStack();
  const sb = getSupabaseStatus(smsHookSecret);
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBaseUrl = `ws://127.0.0.1:${port}`;

  mkdirSync(TMP_ROOT, { recursive: true });
  const tempDir = path.join(TMP_ROOT, `e2e-${Date.now()}`);
  mkdirSync(tempDir, { recursive: true });

  const ticketSecret = randomBytes(32).toString("hex");
  const metricsToken = randomBytes(32).toString("hex");

  const envFile = path.join(tempDir, "e2e.env");
  const persistDir = path.join(tempDir, "persist");
  writeFileSync(
    envFile,
    [
      "APP_ENV=local",
      "CORS_ALLOWED_ORIGINS=http://127.0.0.1:3000",
      `TICKET_SECRET=${ticketSecret}`,
      `METRICS_TOKEN=${metricsToken}`,
      `SUPABASE_URL=${sb.API_URL}`,
      `SUPABASE_ANON_KEY=${sb.ANON_KEY}`,
      `SUPABASE_SERVICE_ROLE_KEY=${sb.SERVICE_ROLE_KEY}`,
      `SUPABASE_JWT_ISSUER=${sb.API_URL}/auth/v1`,
      "SUPABASE_JWT_AUDIENCE=authenticated",
      `SUPABASE_JWKS_URL=${sb.API_URL}/auth/v1/.well-known/jwks.json`,
      `SEND_SMS_HOOK_SECRET=${smsHookSecret}`,
      "SMS_PROVIDER=local",
      "SMS_DAILY_GLOBAL_LIMIT=100",
    ].join("\n") + "\n",
    "utf8",
  );

  // Close any leftover open shift/active order for courier1 so e2e is repeatable (H3: no auth.users repair).
  psql(`
    UPDATE app.orders SET state = 'cancelled', courier_id = NULL
      WHERE courier_id = '${COURIER1_ID}' AND app.is_active_order_state(state);
    UPDATE app.dispatch_offers SET status = 'cancelled', responded_at = now()
      WHERE courier_id = '${COURIER1_ID}' AND status = 'pending';
    UPDATE app.shifts SET ended_at = now()
      WHERE courier_id = '${COURIER1_ID}' AND ended_at IS NULL;
  `);

  const hookForwarder = await startHookForwarder(8799, baseUrl);

  const wranglerBin = path.join(
    EDGE_DIR,
    "node_modules",
    "wrangler",
    "bin",
    "wrangler.js",
  );
  const workerLogs: string[] = [];
  const server = spawn(
    process.execPath,
    [
      wranglerBin,
      "dev",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--env-file",
      envFile,
      "--persist-to",
      persistDir,
      "--test-scheduled",
      "--show-interactive-dev-session=false",
    ],
    {
      cwd: EDGE_DIR,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      detached: process.platform !== "win32",
    },
  );
  server.stdout.on("data", (chunk: Buffer) => workerLogs.push(chunk.toString("utf8")));
  server.stderr.on("data", (chunk: Buffer) => workerLogs.push(chunk.toString("utf8")));

  const sockets: LiveWs[] = [];
  const createdOrderIds: string[] = [];

  try {
    await waitForWorkerReady(baseUrl, metricsToken, server);

    // 1. F2: Real GoTrue /otp -> Send SMS hook -> local sender log -> /verify -> ES256 session for customer1
    const cust1Token = await signInWithPhoneOtp(sb, "+201000000011", workerLogs);

    // 1b. B5: Unknown phone with create_user=false returns an error mapped to UserNotRegistered by Android
    const unknownOtpResp = await fetch(`${sb.API_URL}/auth/v1/otp`, {
      method: "POST",
      headers: {
        apikey: sb.ANON_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ phone: "+201099999988", create_user: false }),
    });
    assert(
      unknownOtpResp.status >= 400 && unknownOtpResp.status < 500 && unknownOtpResp.status !== 429,
      `Expected 4xx (non-429) for unknown phone with create_user=false, got ${unknownOtpResp.status}`,
    );
    const unknownOtpBody = (await unknownOtpResp.json()) as { error_code?: string };
    const mappedUserNotRegisteredCodes = new Set(["otp_disabled", "user_not_found", "signup_disabled"]);
    assert(
      typeof unknownOtpBody.error_code === "string" &&
        mappedUserNotRegisteredCodes.has(unknownOtpBody.error_code.toLowerCase()),
      `Expected GoTrue error_code mapped to UserNotRegistered (${[...mappedUserNotRegisteredCodes].join("/")}), got: ${JSON.stringify(unknownOtpBody)}`,
    );

    // Direct Send-SMS hook replay (401) and canonicalized phone cooldown (429) on live Worker
    const nowSec = Math.floor(Date.now() / 1000);
    const smsNoPlusBody = JSON.stringify({
      user: { id: CUSTOMER2_ID, phone: "201099990011" },
      sms: { otp: "482913" },
    });
    const smsHeaders = signWebhookHeaders(
      smsHookSecret,
      `e2e-sms-${Date.now()}`,
      nowSec,
      smsNoPlusBody,
    );
    const smsOk = await fetch(`${baseUrl}/v1/hooks/send-sms`, {
      method: "POST",
      headers: smsHeaders,
      body: smsNoPlusBody,
    });
    assert.equal(smsOk.status, 200, `send-sms failed: ${await smsOk.clone().text()}`);
    assert.deepEqual(await smsOk.json(), {});

    const smsReplay = await fetch(`${baseUrl}/v1/hooks/send-sms`, {
      method: "POST",
      headers: smsHeaders,
      body: smsNoPlusBody,
    });
    assert.equal(smsReplay.status, 401, "Replayed webhook must return 401");

    const smsWithPlusBody = JSON.stringify({
      user: { id: CUSTOMER2_ID, phone: "+201099990011" },
      sms: { otp: "999111" },
    });
    const smsCooldown = await fetch(`${baseUrl}/v1/hooks/send-sms`, {
      method: "POST",
      headers: signWebhookHeaders(
        smsHookSecret,
        `e2e-sms-cd-${Date.now()}`,
        nowSec,
        smsWithPlusBody,
      ),
      body: smsWithPlusBody,
    });
    assert.equal(
      smsCooldown.status,
      429,
      "Second SMS within 60s (with + spelling) must share counter and return 429",
    );

    // 2. Real GoTrue ES256 tokens for other seeded users (H3: no runtime auth.users token repair)
    const [cust2Token, adminToken, courToken] = await Promise.all([
      signInSeededUser(sb, "customer2@dev.local"),
      signInSeededUser(sb, "admin1@dev.local"),
      signInSeededUser(sb, "courier1@dev.local"),
    ]);

    // 2b. S1: GET /v1/me returns caller's role, name, city_id and nothing else
    const meCustRes = await apiJson<{
      role: string;
      name: string;
      city_id: string | null;
    }>(baseUrl, "GET", "/v1/me", cust1Token);
    assert.equal(meCustRes.status, 200, JSON.stringify(meCustRes.data));
    assert.equal(meCustRes.headers.get("cache-control"), "no-store");
    assert.deepEqual(Object.keys(meCustRes.data).sort(), ["city_id", "name", "role"]);
    assert.equal(meCustRes.data.role, "customer");
    assert.equal(meCustRes.data.name, "Dev Customer 1");
    assert.equal(meCustRes.data.city_id, CITY_ID);

    const meCourRes = await apiJson<{
      role: string;
      name: string;
      city_id: string | null;
    }>(baseUrl, "GET", "/v1/me", courToken);
    assert.equal(meCourRes.status, 200, JSON.stringify(meCourRes.data));
    assert.equal(meCourRes.data.role, "courier");
    assert.equal(meCourRes.data.name, "Dev Courier 1");
    assert.equal(meCourRes.data.city_id, CITY_ID);

    // 3. Start shift & connect live admin + courier WebSockets
    const shiftStart = await apiJson(
      baseUrl,
      "POST",
      "/v1/shifts/start",
      courToken,
    );
    assert.equal(shiftStart.status, 200, JSON.stringify(shiftStart.data));

    const adminTicketRes = await apiJson<{ ticket: string; city_id: string }>(
      baseUrl,
      "POST",
      "/v1/realtime/ticket",
      adminToken,
      { dev: "e2e-admin-tab" },
    );
    assert.equal(adminTicketRes.status, 200, JSON.stringify(adminTicketRes.data));
    const adminWs = await connectLiveWs(
      `${wsBaseUrl}/v1/realtime/${adminTicketRes.data.city_id}`,
      adminTicketRes.data.ticket,
    );
    sockets.push(adminWs);
    await adminWs.waitFor((m) => m.t === "snap");

    const courTicketRes = await apiJson<{ ticket: string; city_id: string }>(
      baseUrl,
      "POST",
      "/v1/realtime/ticket",
      courToken,
    );
    assert.equal(courTicketRes.status, 200, JSON.stringify(courTicketRes.data));
    const courWs = await connectLiveWs(
      `${wsBaseUrl}/v1/realtime/${courTicketRes.data.city_id}`,
      courTicketRes.data.ticket,
    );
    sockets.push(courWs);
    await courWs.waitFor((m) => m.t === "cfg");

    // 4. Create order as customer1 & verify evt arrives on admin WS
    const createRes = await apiJson<{ id: string; state: string; version: number }>(
      baseUrl,
      "POST",
      "/v1/orders",
      cust1Token,
      {
        city_id: CITY_ID,
        address_id: ADDR1_IN_ID,
        request_text: "E2E order bread and water",
        budget_piastres: 10000,
        payment_method: "cash",
      },
      { "Idempotency-Key": randomUUID() },
    );
    assert.equal(createRes.status, 201, JSON.stringify(createRes.data));
    const orderId = createRes.data.id;
    createdOrderIds.push(orderId);
    assert.equal(createRes.data.state, "submitted");
    assert.equal(createRes.data.version, 1);

    const createEvt = await adminWs.waitFor(
      (m) => m.t === "evt" && m.o === orderId && m.v === 1,
    );
    assert.equal(createEvt.k, "create_order");
    assert.deepEqual(Object.keys(createEvt).sort(), ["id", "k", "o", "t", "v"]);

    // 5. Customer B gets 404 on customer A's order and no ticket for it
    const custBOrder = await apiJson(
      baseUrl,
      "GET",
      `/v1/orders/${orderId}`,
      cust2Token,
    );
    assert.equal(custBOrder.status, 404, "Customer B must get 404 on Customer A's order");

    const custBTicket = await apiJson(
      baseUrl,
      "POST",
      "/v1/realtime/ticket",
      cust2Token,
      { orderId },
    );
    assert.equal(custBTicket.status, 404, "Customer B must be refused a ticket");

    // 6. Same command 5 times in parallel runs once
    const parallelKey = randomUUID();
    const parallelResults = await Promise.all(
      Array.from({ length: 5 }, () =>
        apiJson<{ state: string; version: number; event_id: string }>(
          baseUrl,
          "POST",
          `/v1/orders/${orderId}/commands`,
          adminToken,
          { action: "start_review", expected_version: 1 },
          { "Idempotency-Key": parallelKey },
        ),
      ),
    );
    for (const r of parallelResults) {
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(r.data.state, "in_review");
      assert.equal(r.data.version, 2);
      assert.equal(r.data.event_id, parallelResults[0]!.data.event_id);
    }
    const v2Count = psql(
      `SELECT count(*) FROM app.order_events WHERE order_id = '${orderId}' AND version = 2;`,
    );
    assert.equal(v2Count, "1", "5 parallel identical commands must execute exactly once");

    // Helper for sequential order commands
    async function cmd(
      token: string,
      action: string,
      expectedVersion: number,
      payload?: Record<string, unknown>,
    ) {
      const r = await apiJson<{
        state: string;
        version: number;
        amount_due_piastres?: number;
      }>(
        baseUrl,
        "POST",
        `/v1/orders/${orderId}/commands`,
        token,
        {
          action,
          expected_version: expectedVersion,
          ...(payload ? { payload } : {}),
        },
        { "Idempotency-Key": randomUUID() },
      );
      assert.equal(
        r.status,
        200,
        `Command ${action} v${expectedVersion} failed (${r.status}): ${JSON.stringify(r.data)}`,
      );
      return r.data;
    }

    // 7. Full lifecycle to delivered
    assert.equal((await cmd(adminToken, "ask_clarification", 2, { question: "Which brand?" })).version, 3);
    assert.equal((await cmd(cust1Token, "answer_clarification", 3, { answer: "Any local brand" })).version, 4);
    assert.equal((await cmd(adminToken, "approve", 4)).state, "approved");

    assert.equal(
      (await cmd(adminToken, "offer", 5, { courier_id: COURIER1_ID })).state,
      "offered",
    );
    await courWs.waitFor((m) => m.t === "evt" && m.o === orderId && m.v === 6 && m.k === "offer");
    await adminWs.waitFor((m) => m.t === "evt" && m.o === orderId && m.v === 6 && m.k === "offer");

    const curOffer = await apiJson<{ offer: { id: string } | null }>(
      baseUrl,
      "GET",
      "/v1/courier/current",
      courToken,
    );
    assert.equal(curOffer.status, 200);
    assert.equal(curOffer.data.offer?.id, orderId);

    assert.equal((await cmd(courToken, "accept_offer", 6)).state, "accepted");
    await courWs.waitFor((m) => m.t === "evt" && m.o === orderId && m.v === 7 && m.k === "accept_offer");

    // 7b. P2: Admin reads /v1/admin/queue (with coordinates) and /v1/admin/couriers (with shift + open order)
    const [adminQueueRes, adminCouriersRes] = await Promise.all([
      apiJson<
        Array<{
          id: string;
          address_lat: number;
          address_lng: number;
          purchase_lat: number | null;
          purchase_lng: number | null;
        }>
      >(baseUrl, "GET", "/v1/admin/queue", adminToken),
      apiJson<
        Array<{
          courier_id: string;
          name: string;
          phone: string;
          partner_name: string;
          on_shift: boolean;
          shift_started_at: string | null;
          current_order_id: string | null;
        }>
      >(baseUrl, "GET", "/v1/admin/couriers", adminToken),
    ]);
    assert.equal(adminQueueRes.status, 200, JSON.stringify(adminQueueRes.data));
    assert.equal(adminQueueRes.headers.get("cache-control"), "no-store");
    const queuedOrder = adminQueueRes.data.find((o) => o.id === orderId);
    assert(queuedOrder, "Admin queue must include active order");
    assert.equal(queuedOrder.address_lat, 30.52);
    assert.equal(queuedOrder.address_lng, 31.34);
    assert.equal(queuedOrder.purchase_lat, null);
    assert.equal(queuedOrder.purchase_lng, null);

    assert.equal(adminCouriersRes.status, 200, JSON.stringify(adminCouriersRes.data));
    assert.equal(adminCouriersRes.headers.get("cache-control"), "no-store");
    const busyCour = adminCouriersRes.data.find((c) => c.courier_id === COURIER1_ID);
    assert(busyCour, "Admin couriers must include active courier1");
    assert.equal(busyCour.on_shift, true);
    assert(busyCour.shift_started_at, "courier1 must have shift_started_at");
    assert.equal(busyCour.current_order_id, orderId);
    assert(
      !adminCouriersRes.data.some((c) => c.courier_id === "30000000-0000-4000-8000-000000000023"),
      "Admin couriers must exclude inactive courier",
    );

    // Customer1 is now eligible for realtime ticket
    const custTicketRes = await apiJson<{ ticket: string; city_id: string }>(
      baseUrl,
      "POST",
      "/v1/realtime/ticket",
      cust1Token,
      { orderId },
    );
    assert.equal(custTicketRes.status, 200, JSON.stringify(custTicketRes.data));
    const custWs = await connectLiveWs(
      `${wsBaseUrl}/v1/realtime/${custTicketRes.data.city_id}`,
      custTicketRes.data.ticket,
    );
    sockets.push(custWs);

    // P2 courier app: a loc frame exactly as CourierLocationBatcher writes it reaches the customer.
    const locTs = Date.now();
    courWs.ws.send(
      `{"t":"loc","s":1,"ts":${locTs},"st":"busy","p":[[0,30511930,31346540,359,56,6],[2000,30512000,31346600,0,0,5]]}`,
    );
    const cour = await custWs.waitFor<{ t: string; ts: number; p: number[][] }>((m) => m.t === "cour");
    assert.equal(cour.p.length, 2);
    assert.deepEqual(cour.p[1]!.slice(1), [30512000, 31346600, 0, 0, 5]);

    assert.equal((await cmd(courToken, "arrive_at_source", 7)).state, "at_source");
    await Promise.all([
      custWs.waitFor((m) => m.t === "evt" && m.o === orderId && m.v === 8 && m.k === "arrive_at_source"),
      courWs.waitFor((m) => m.t === "evt" && m.o === orderId && m.v === 8 && m.k === "arrive_at_source"),
      adminWs.waitFor((m) => m.t === "evt" && m.o === orderId && m.v === 8 && m.k === "arrive_at_source"),
    ]);

    // P2 courier: the current order carries plain coordinates and the open shift.
    const curOrder = await apiJson<{
      order: { id: string; address_lat: number; address_lng: number } | null;
      shift: { id: string } | null;
    }>(baseUrl, "GET", "/v1/courier/current", courToken);
    assert.equal(curOrder.status, 200);
    assert.equal(curOrder.data.order?.id, orderId);
    assert.equal(typeof curOrder.data.order?.address_lat, "number");
    assert(curOrder.data.shift?.id, "courier/current must include the open shift");

    // P2 courier: price and receipt photos go through /v1/courier/uploads and real signed PUTs.
    const courierPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    async function courierUpload(kind: "price" | "receipt", put: boolean): Promise<string> {
      const slot = await apiJson<{ path: string; upload_url: string; kind: string }>(
        baseUrl,
        "POST",
        "/v1/courier/uploads",
        courToken,
        { order_id: orderId, kind, content_type: "image/png", size_bytes: courierPng.length },
      );
      assert.equal(slot.status, 200, JSON.stringify(slot.data));
      assert(slot.data.path.startsWith(`orders/${orderId}/${kind}-`));
      if (put) {
        const res = await fetch(slot.data.upload_url, {
          method: "PUT",
          headers: { "Content-Type": "image/png" },
          body: courierPng,
        });
        assert.equal(res.status, 200, `Courier signed upload failed: ${res.status} ${await res.text()}`);
      }
      return slot.data.path;
    }

    const pricePath = await courierUpload("price", true);
    assert.equal(
      (await cmd(courToken, "enter_price", 8, { quoted_price_piastres: 12000, price_attachment_path: pricePath })).state,
      "price_pending",
    );
    assert.equal((await cmd(cust1Token, "approve_price", 9)).version, 10);

    // A receipt that was never uploaded is refused before the database.
    const unsentReceipt = await courierUpload("receipt", false);
    const refused = await apiJson<{ error: { code: string } }>(
      baseUrl,
      "POST",
      `/v1/orders/${orderId}/commands`,
      courToken,
      { action: "mark_purchased", expected_version: 10, payload: { receipt_attachment_path: unsentReceipt } },
      { "Idempotency-Key": randomUUID() },
    );
    assert.equal(refused.status, 422, JSON.stringify(refused.data));
    assert.equal(refused.data.error.code, "guard_failed:attachment_missing");

    const receiptPath = await courierUpload("receipt", true);
    const purchased = await cmd(courToken, "mark_purchased", 10, {
      receipt_attachment_path: receiptPath,
    });
    assert.equal(purchased.state, "purchased");
    assert.equal(purchased.amount_due_piastres, 13500);

    assert.equal((await cmd(courToken, "start_delivery", 11)).state, "on_the_way");
    assert.equal((await cmd(courToken, "arrive_at_customer", 12)).state, "arrived");
    assert.equal(
      (await cmd(courToken, "mark_delivered", 13, { collected_piastres: 13500 })).state,
      "delivered",
    );

    await Promise.all([
      custWs.waitFor((m) => m.t === "evt" && m.o === orderId && m.v === 14 && m.k === "mark_delivered"),
      courWs.waitFor((m) => m.t === "evt" && m.o === orderId && m.v === 14 && m.k === "mark_delivered"),
      adminWs.waitFor((m) => m.t === "evt" && m.o === orderId && m.v === 14 && m.k === "mark_delivered"),
    ]);

    // 8. Ticket is refused after delivery & H2 finished order detail via GET /v1/orders/:id
    const postDeliveryTicket = await apiJson(
      baseUrl,
      "POST",
      "/v1/realtime/ticket",
      cust1Token,
      { orderId },
    );
    assert.equal(
      postDeliveryTicket.status,
      404,
      "Customer ticket must be refused after delivery",
    );

    const [custFinished, adminFinished, courFinished] = await Promise.all([
      apiJson<Record<string, unknown>>(baseUrl, "GET", `/v1/orders/${orderId}`, cust1Token),
      apiJson<Record<string, unknown>>(baseUrl, "GET", `/v1/orders/${orderId}`, adminToken),
      apiJson<Record<string, unknown>>(baseUrl, "GET", `/v1/orders/${orderId}`, courToken),
    ]);
    assert.equal(custFinished.status, 200);
    assert.equal(custFinished.data.state, "delivered");
    assert.equal(custFinished.data.courier_phone, null);
    assert.equal(adminFinished.status, 200);
    assert.equal(adminFinished.data.customer_phone, "+201000000011");
    assert.equal(courFinished.status, 200);
    assert.equal(courFinished.data.state, "delivered");
    assert.equal(courFinished.data.customer_phone, null);
    assert.equal(courFinished.data.address_street, null);
    assert.equal(courFinished.data.address_point, null);
    assert.equal(courFinished.data.purchase_point, null);

    // 8b. F1 end-to-end: courier receives evt on real WS when losing order via expire_offers, reassign, and cancel
    const f1Create = await apiJson<{ id: string }>(
      baseUrl,
      "POST",
      "/v1/orders",
      cust1Token,
      {
        city_id: CITY_ID,
        address_id: ADDR1_IN_ID,
        request_text: "F1 courier notification order",
        budget_piastres: 8000,
        payment_method: "cash",
        purchase_lat: 30.525,
        purchase_lng: 31.345,
      },
      { "Idempotency-Key": randomUUID() },
    );
    assert.equal(f1Create.status, 201, JSON.stringify(f1Create.data));
    const f1OrderId = f1Create.data.id;
    createdOrderIds.push(f1OrderId);

    async function f1Cmd(
      token: string,
      action: string,
      expectedVersion: number,
      payload?: Record<string, unknown>,
    ) {
      const r = await apiJson<{ state: string; version: number }>(
        baseUrl,
        "POST",
        `/v1/orders/${f1OrderId}/commands`,
        token,
        { action, expected_version: expectedVersion, ...(payload ? { payload } : {}) },
        { "Idempotency-Key": randomUUID() },
      );
      assert.equal(r.status, 200, `F1 ${action} v${expectedVersion} failed: ${JSON.stringify(r.data)}`);
      return r.data;
    }

    await f1Cmd(adminToken, "start_review", 1);
    await f1Cmd(adminToken, "approve", 2);

    // Path 1: expire_offers
    await f1Cmd(adminToken, "offer", 3, { courier_id: COURIER1_ID });
    await courWs.waitFor((m) => m.t === "evt" && m.o === f1OrderId && m.v === 4 && m.k === "offer");
    psql(
      `UPDATE app.dispatch_offers SET expires_at = now() - interval '1 second' WHERE order_id = '${f1OrderId}' AND status = 'pending';`,
    );
    const expCron = await fetch(`${baseUrl}/__scheduled?cron=*+*+*+*+*`);
    assert.equal(expCron.status, 200);
    await courWs.waitFor(
      (m) => m.t === "evt" && m.o === f1OrderId && m.v === 5 && m.k === "expire_offer",
    );

    // Path 2: reassign
    await f1Cmd(adminToken, "offer", 5, { courier_id: COURIER1_ID });
    await f1Cmd(courToken, "accept_offer", 6);
    // C7: courier order_detail exposes address_point and purchase_point as {lat, lng} while accepted
    const courAcceptedDetail = await apiJson<{
      address_point: { lat: number; lng: number };
      purchase_point: { lat: number; lng: number };
    }>(baseUrl, "GET", `/v1/orders/${f1OrderId}`, courToken);
    assert.equal(courAcceptedDetail.status, 200, JSON.stringify(courAcceptedDetail.data));
    assert.deepEqual(courAcceptedDetail.data.address_point, { lat: 30.52, lng: 31.34 });
    assert.deepEqual(courAcceptedDetail.data.purchase_point, { lat: 30.525, lng: 31.345 });
    await f1Cmd(adminToken, "reassign", 7, { reason: "bike issue" });
    await courWs.waitFor(
      (m) => m.t === "evt" && m.o === f1OrderId && m.v === 8 && m.k === "reassign",
    );

    // Path 3: cancel while offered
    await f1Cmd(adminToken, "offer", 8, { courier_id: COURIER1_ID });
    await f1Cmd(cust1Token, "cancel", 9);
    await courWs.waitFor(
      (m) => m.t === "evt" && m.o === f1OrderId && m.v === 10 && m.k === "cancel",
    );

    // 9. G3: Relay recovers when the REAL hub binding fails the first time
    const order2Resp = await fetch(`${sb.API_URL}/rest/v1/rpc/create_order`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cust1Token}`,
        apikey: sb.ANON_KEY,
        "Content-Type": "application/json",
        "Accept-Profile": "api",
        "Content-Profile": "api",
      },
      body: JSON.stringify({
        p_idempotency_key: randomUUID(),
        p_city_id: CITY_ID,
        p_address_id: ADDR1_IN_ID,
        p_request_text: "E2E relay recovery order",
        p_budget_piastres: 5000,
        p_payment_method: "cash",
      }),
    });
    assert.equal(
      order2Resp.status,
      200,
      `Direct create_order failed: ${await order2Resp.clone().text()}`,
    );
    const order2 = (await order2Resp.json()) as { id: string };
    createdOrderIds.push(order2.id);

    // Attempt 1: spin up a temporary Worker whose real CITY_HUB binding points to an unavailable script
    const failHubPort = await findFreePort();
    const failHubConfig = path.join(tempDir, "wrangler.failhub.jsonc");
    const mainEntryAbs = path.join(EDGE_DIR, "src", "index.ts").replace(/\\/g, "/");
    writeFileSync(
      failHubConfig,
      JSON.stringify(
        {
          name: "minya-delivery-edge-failhub",
          main: mainEntryAbs,
          compatibility_date: "2026-08-01",
          durable_objects: {
            bindings: [
              {
                name: "CITY_HUB",
                class_name: "CityHub",
                script_name: "unavailable-city-hub-script",
              },
              {
                name: "SMS_RATE_LIMITER",
                class_name: "SmsRateLimiter",
              },
            ],
          },
          migrations: [
            { tag: "v1", new_sqlite_classes: ["SmsRateLimiter"] },
          ],
          ratelimits: [
            { name: "COMMAND_RATE_LIMITER", namespace_id: "1001", simple: { limit: 30, period: 60 } },
            { name: "TICKET_RATE_LIMITER", namespace_id: "1002", simple: { limit: 20, period: 60 } },
            { name: "READ_RATE_LIMITER", namespace_id: "1003", simple: { limit: 120, period: 60 } },
          ],
          triggers: { crons: ["* * * * *"] },
        },
        null,
        2,
      ),
      "utf8",
    );
    const failHubServer = spawn(
      process.execPath,
      [
        wranglerBin,
        "dev",
        "--config",
        failHubConfig,
        "--ip",
        "127.0.0.1",
        "--port",
        String(failHubPort),
        "--env-file",
        envFile,
        "--persist-to",
        path.join(tempDir, "persist-failhub"),
        "--test-scheduled",
        "--show-interactive-dev-session=false",
      ],
      {
        cwd: EDGE_DIR,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        detached: process.platform !== "win32",
      },
    );
    try {
      const failHubBase = `http://127.0.0.1:${failHubPort}`;
      const deadline = Date.now() + 25_000;
      let failCronReady = false;
      while (Date.now() < deadline) {
        if (failHubServer.exitCode !== null) {
          throw new Error(`failHub wrangler dev exited early (${failHubServer.exitCode})`);
        }
        try {
          const r = await fetch(`${failHubBase}/__scheduled?cron=*+*+*+*+*`);
          if (r.status === 200) {
            failCronReady = true;
            break;
          }
        } catch {
          // starting
        }
        await sleep(250);
      }
      assert(failCronReady, "failHub worker did not become ready");

      // Wait briefly for waitUntil in failHub worker to record fail_outbox
      let afterFail = "";
      for (let i = 0; i < 30; i++) {
        afterFail = psql(
          `SELECT attempts || '|' || (last_error IS NOT NULL AND length(last_error) > 0)::text || '|' || COALESCE(delivered_at::text, 'NULL') FROM app.outbox WHERE order_id = '${order2.id}';`,
        );
        if (afterFail === "1|true|NULL") break;
        await sleep(150);
      }
      assert.equal(
        afterFail,
        "1|true|NULL",
        `Expected real hub binding failure to record attempts=1, last_error non-empty, delivered_at=NULL; got ${afterFail}`,
      );
    } finally {
      await killProcessTree(failHubServer.pid);
    }

    // Attempt 2: make row claimable now and trigger the LIVE healthy Worker's Cron Trigger (/__scheduled)
    psql(
      `UPDATE app.outbox SET available_at = now() - interval '1 second' WHERE order_id = '${order2.id}';`,
    );
    const cronResp = await fetch(`${baseUrl}/__scheduled?cron=*+*+*+*+*`);
    assert.equal(cronResp.status, 200, `Cron trigger failed: ${cronResp.status}`);

    const recoveredEvt = await adminWs.waitFor(
      (m) => m.t === "evt" && m.o === order2.id && m.v === 1 && m.k === "create_order",
    );
    assert.equal(recoveredEvt.o, order2.id);

    let afterRecover = "";
    for (let i = 0; i < 30; i++) {
      afterRecover = psql(
        `SELECT attempts || '|' || (delivered_at IS NOT NULL)::text FROM app.outbox WHERE order_id = '${order2.id}';`,
      );
      if (afterRecover === "2|true") break;
      await sleep(100);
    }
    assert.equal(afterRecover, "2|true");

    // 9. P2 Customer API: service, check, addresses, upload real PNG, create order with it, read back as owner, refused for customer 2
    const svcRes = await apiJson<{
      city_id: string;
      city_name: string;
      payment_methods: string[];
      max_budget_piastres: number;
      courier_speed_kmh: number;
    }>(baseUrl, "GET", "/v1/service", cust1Token);
    assert.equal(svcRes.status, 200, JSON.stringify(svcRes.data));
    assert.equal(svcRes.data.city_id, CITY_ID);
    assert.deepEqual(svcRes.data.payment_methods, ["cash"]);
    assert.equal(svcRes.data.courier_speed_kmh, 20);
    assert.equal(svcRes.data.max_budget_piastres, 50000);

    const svcForbidden = await apiJson(baseUrl, "GET", "/v1/service", adminToken);
    assert.equal(svcForbidden.status, 403, JSON.stringify(svcForbidden.data));

    const checkIn = await apiJson<{
      inside: boolean;
      zone_name?: string;
      delivery_fee_piastres?: number;
    }>(baseUrl, "POST", "/v1/service/check", cust1Token, {
      city_id: CITY_ID,
      lat: 30.52,
      lng: 31.34,
    });
    assert.equal(checkIn.status, 200, JSON.stringify(checkIn.data));
    assert.deepEqual(checkIn.data, {
      inside: true,
      zone_name: "Dev Central Zone",
      delivery_fee_piastres: 1500,
    });

    const checkOut = await apiJson<{ inside: boolean }>(
      baseUrl,
      "POST",
      "/v1/service/check",
      cust1Token,
      { city_id: CITY_ID, lat: 30.52, lng: 31.38 },
    );
    assert.equal(checkOut.status, 200, JSON.stringify(checkOut.data));
    assert.deepEqual(checkOut.data, { inside: false });

    const addrList = await apiJson<{
      addresses: Array<{
        id: string;
        point: { lat: number; lng: number };
        zone_name: string | null;
        delivery_fee_piastres: number | null;
      }>;
    }>(baseUrl, "GET", "/v1/addresses", cust1Token);
    assert.equal(addrList.status, 200, JSON.stringify(addrList.data));
    assert(addrList.data.addresses.length >= 2);
    const inAddr = addrList.data.addresses.find((a) => a.id === ADDR1_IN_ID);
    assert(inAddr, "Expected seeded in-zone address");
    assert.deepEqual(inAddr.point, { lat: 30.52, lng: 31.34 });
    assert.equal(inAddr.zone_name, "Dev Central Zone");

    // 1x1 valid PNG bytes
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    const photoOrderIdem = randomUUID();
    const uploadRes = await apiJson<{
      order_id: string;
      path: string;
      upload_url: string;
      expires_at: string;
    }>(baseUrl, "POST", "/v1/uploads", cust1Token, {
      idempotency_key: photoOrderIdem,
      content_type: "image/png",
      size_bytes: tinyPng.length,
    });
    assert.equal(uploadRes.status, 200, JSON.stringify(uploadRes.data));
    assert(uploadRes.data.path.startsWith(`orders/${uploadRes.data.order_id}/`));
    assert(uploadRes.data.path.endsWith(".png"));

    // Refuses order referencing a missing photo path with 422 guard_failed:attachment_missing
    const missingPhotoOrder = await apiJson<{ error: { code: string } }>(
      baseUrl,
      "POST",
      "/v1/orders",
      cust1Token,
      {
        city_id: CITY_ID,
        address_id: ADDR1_IN_ID,
        request_text: "Missing photo test",
        budget_piastres: 5000,
        payment_method: "cash",
        request_attachment_paths: [uploadRes.data.path],
      },
      { "Idempotency-Key": photoOrderIdem },
    );
    assert.equal(missingPhotoOrder.status, 422, JSON.stringify(missingPhotoOrder.data));
    assert.equal(missingPhotoOrder.data.error.code, "guard_failed:attachment_missing");

    // Upload real PNG to signed upload_url
    const putResp = await fetch(uploadRes.data.upload_url, {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: tinyPng,
    });
    assert.equal(putResp.status, 200, `Signed upload failed: ${putResp.status} ${await putResp.text()}`);

    // Create order with the uploaded photo path
    const photoOrderRes = await apiJson<{ id: string }>(
      baseUrl,
      "POST",
      "/v1/orders",
      cust1Token,
      {
        city_id: CITY_ID,
        address_id: ADDR1_IN_ID,
        request_text: "Customer photo order",
        budget_piastres: 7500,
        payment_method: "cash",
        request_attachment_paths: [uploadRes.data.path],
      },
      { "Idempotency-Key": photoOrderIdem },
    );
    assert.equal(photoOrderRes.status, 201, JSON.stringify(photoOrderRes.data));
    assert.equal(photoOrderRes.data.id, uploadRes.data.order_id);
    createdOrderIds.push(photoOrderRes.data.id);

    // Upload for existing order refused with 409
    const dupUpload = await apiJson(baseUrl, "POST", "/v1/uploads", cust1Token, {
      idempotency_key: photoOrderIdem,
      content_type: "image/png",
      size_bytes: tinyPng.length,
    });
    assert.equal(dupUpload.status, 409, JSON.stringify(dupUpload.data));

    // Read order back as owner: points formatted as {lat,lng} and photo readable via signed URL with kind
    const ownerDetail = await apiJson<{
      address_point: { lat: number; lng: number };
      purchase_point: null;
      photos: Array<{ kind: string; url: string; expires_at: string }>;
    }>(baseUrl, "GET", `/v1/orders/${photoOrderRes.data.id}`, cust1Token);
    assert.equal(ownerDetail.status, 200, JSON.stringify(ownerDetail.data));
    assert.deepEqual(ownerDetail.data.address_point, { lat: 30.52, lng: 31.34 });
    assert.equal(ownerDetail.data.purchase_point, null);
    assert.equal(ownerDetail.data.photos.length, 1);
    assert.equal(ownerDetail.data.photos[0]!.kind, "request");

    const dlResp = await fetch(ownerDetail.data.photos[0]!.url);
    assert.equal(dlResp.status, 200, `Signed download failed: ${dlResp.status}`);
    const dlBytes = Buffer.from(await dlResp.arrayBuffer());
    assert(dlBytes.equals(tinyPng), "Downloaded photo bytes do not match uploaded PNG");

    // Refused for another customer (404)
    const otherCustDetail = await apiJson(
      baseUrl,
      "GET",
      `/v1/orders/${photoOrderRes.data.id}`,
      cust2Token,
    );
    assert.equal(otherCustDetail.status, 404, JSON.stringify(otherCustDetail.data));

    // Cleanup uploaded test photo object via Storage API
    await fetch(`${sb.API_URL}/storage/v1/object/order-photos`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${sb.SERVICE_ROLE_KEY}`,
        apikey: sb.SERVICE_ROLE_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prefixes: [uploadRes.data.path] }),
    });

    // End courier shift cleanly via API
    const shiftEnd = await apiJson(baseUrl, "POST", "/v1/shifts/end", courToken);
    assert.equal(shiftEnd.status, 200, JSON.stringify(shiftEnd.data));

    console.log(
      JSON.stringify({
        e2e: "PASS",
        checks: [
          "f2_gotrue_otp_send_sms_hook_verify_session",
          "b5_gotrue_unknown_phone_create_user_false_maps_to_user_not_registered",
          "f2_phone_canonical_counter_and_replay_401",
          "gotrue_es256_jwks_auth",
          "create_order_and_admin_evt",
          "customer_b_404_order_and_ticket",
          "parallel_5x_idempotent_command",
          "full_lifecycle_to_delivered_with_live_ws_evts",
          "p2_courier_uploads_loc_frame_and_current",
          "p2_admin_queue_and_couriers",
          "post_delivery_ticket_refused_404",
          "h2_order_detail_finished_visibility",
          "f1_courier_evt_on_expire_reassign_cancel",
          "g3_real_hub_binding_failure_recovery",
          "p2_customer_api_service_check_upload_order_photo",
        ],
      }),
    );
  } finally {
    for (const s of sockets) s.close();
    hookForwarder.close();
    if (createdOrderIds.length > 0) {
      const idList = createdOrderIds.map((id) => `'${id}'`).join(",");
      try {
        psql(`
          DELETE FROM app.idempotency_keys WHERE order_id IN (${idList});
          DELETE FROM app.orders WHERE id IN (${idList});
          UPDATE app.shifts SET ended_at = now() WHERE courier_id = '${COURIER1_ID}' AND ended_at IS NULL;
        `);
      } catch {
        // best-effort DB cleanup
      }
    }
    await killProcessTree(server.pid);
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // best-effort temp cleanup
    }
  }
}

main().catch((err) => {
  console.error("E2E FAILED:", err);
  process.exit(1);
});
