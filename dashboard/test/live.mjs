// The real dashboard against the local Supabase stack and a local Worker. Needs `npx supabase start` and a
// seeded database. Orders and shifts made here are closed again at the end. Screenshots: test/shots-live.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const DASH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(DASH, '..');
const EDGE = path.join(REPO, 'edge');
const SHOTS = path.join(DASH, 'test', 'shots-live');
const TMP = path.join(REPO, '.agents', 'runs', 'tmp-dash', `live-${Date.now()}`);
const API = 'http://127.0.0.1:8791';
const PAGE = 'http://127.0.0.1:4181';
/** Where the local Supabase auth container delivers its codes: supabase/config.toml. */
const SMS_HOOK_PORT = 8799;
const CITY = '10000000-0000-4000-8000-000000000001';
const ADDRESS = '40000000-0000-4000-8000-000000000001';
const COURIER = '30000000-0000-4000-8000-000000000021';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, what, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await sleep(150);
  }
  throw new Error(`Timed out: ${what}`);
}

const psql = (sql) =>
  execFileSync(
    'docker',
    ['exec', 'supabase_db_minya-delivery', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-tAc', sql],
    { encoding: 'utf8' }
  ).trim();

const closeOldWork = () =>
  psql(`
    UPDATE app.orders SET state = 'cancelled', courier_id = NULL
      WHERE (courier_id = '${COURIER}' OR request_text LIKE 'LIVE %') AND app.is_active_order_state(state);
    UPDATE app.dispatch_offers SET status = 'cancelled', responded_at = now()
      WHERE courier_id = '${COURIER}' AND status = 'pending';
    UPDATE app.shifts SET ended_at = now() WHERE courier_id = '${COURIER}' AND ended_at IS NULL;`);

const children = [];
let workerLog = '';
function run(cwd, args, env = {}) {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, windowsHide: true });
  children.push(child);
  return child;
}
function killAll() {
  for (const { pid } of children) {
    if (process.platform !== 'win32') process.kill(pid);
    else {
      try {
        execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {
        // already gone
      }
    }
  }
}

function localStack() {
  const envFile = fs.readFileSync(path.join(REPO, 'supabase', '.env.local'), 'utf8');
  const hookSecret = /^SEND_SMS_HOOK_SECRET=(.+)$/m.exec(envFile)[1].trim();
  const out = execFileSync('npx supabase status -o json', {
    cwd: REPO,
    shell: true,
    encoding: 'utf8',
    env: { ...process.env, SEND_SMS_HOOK_SECRET: hookSecret },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return { hookSecret, ...JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1)) };
}

async function startServers(sb) {
  fs.mkdirSync(TMP, { recursive: true });
  const envFile = path.join(TMP, 'worker.env');
  const vars = {
    APP_ENV: 'local',
    CORS_ALLOWED_ORIGINS: PAGE,
    TICKET_SECRET: randomBytes(32).toString('hex'),
    METRICS_TOKEN: randomBytes(32).toString('hex'),
    SUPABASE_URL: sb.API_URL,
    SUPABASE_ANON_KEY: sb.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: sb.SERVICE_ROLE_KEY,
    SUPABASE_JWT_ISSUER: `${sb.API_URL}/auth/v1`,
    SUPABASE_JWT_AUDIENCE: 'authenticated',
    SUPABASE_JWKS_URL: `${sb.API_URL}/auth/v1/.well-known/jwks.json`,
    SEND_SMS_HOOK_SECRET: sb.hookSecret,
    SMS_PROVIDER: 'local',
    SMS_DAILY_GLOBAL_LIMIT: '100',
  };
  fs.writeFileSync(envFile, Object.entries(vars).map(([k, v]) => `${k}=${v}\n`).join(''));
  const worker = run(EDGE, [
    path.join(EDGE, 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
    ...['dev', '--ip', '127.0.0.1', '--port', new URL(API).port, '--env-file', envFile],
    ...['--persist-to', path.join(TMP, 'persist'), '--show-interactive-dev-session=false'],
  ]);
  for (const stream of [worker.stdout, worker.stderr]) stream.on('data', (d) => (workerLog += d));

  run(DASH, [path.join(DASH, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', new URL(PAGE).port, '--strictPort'], {
    VITE_API_URL: API,
    VITE_SUPABASE_URL: sb.API_URL,
    VITE_SUPABASE_PUBLISHABLE_KEY: sb.ANON_KEY,
  });

  // The auth container calls a fixed port on this machine; pass it on to the Worker.
  const bridge = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const headers = { ...req.headers };
    for (const name of ['host', 'connection', 'content-length', 'transfer-encoding']) delete headers[name];
    const answer = await fetch(API + req.url, { method: req.method, headers, body: Buffer.concat(chunks) });
    res.writeHead(answer.status, { 'content-type': 'application/json' });
    res.end(Buffer.from(await answer.arrayBuffer()));
  });
  await new Promise((resolve, reject) => bridge.once('error', reject).listen(SMS_HOOK_PORT, '0.0.0.0', resolve));

  const answers = (url) => fetch(url).then(() => true, () => false);
  await until(() => answers(`${API}/v1/me`), 'the Worker to start', 60_000);
  await until(() => answers(PAGE), 'the page server to start', 30_000);
  return bridge;
}

async function signInDirectly(sb, email) {
  const post = async (route, key, body) => {
    const res = await fetch(`${sb.API_URL}/auth/v1/${route}`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 200, `${route} answered ${res.status}`);
    return res.json();
  };
  const link = await post('admin/generate_link', sb.SERVICE_ROLE_KEY, { type: 'magiclink', email });
  return (await post('verify', sb.ANON_KEY, { type: 'magiclink', token_hash: link.hashed_token })).access_token;
}

async function api(token, method, route, body) {
  const res = await fetch(API + route, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': randomUUID(),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json();
  assert.ok(res.ok, `${method} ${route} answered ${res.status} ${data.error?.code}`);
  return data;
}

/** Rides a small circle and reports it like the courier app does. */
async function ride(token) {
  const { ticket, city_id } = await api(token, 'POST', '/v1/realtime/ticket');
  const ws = new WebSocket(`${API.replace('http', 'ws')}/v1/realtime/${city_id}`, ['minya.v1', ticket]);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let s = 0;
  const report = () => {
    s += 1;
    const lat = Math.round((30.5125 + 0.0006 * Math.sin(s / 6)) * 1e6);
    const lng = Math.round((31.3465 + 0.0006 * Math.cos(s / 6)) * 1e6);
    ws.send(JSON.stringify({ t: 'loc', s, ts: Date.now(), st: 'free', p: [[0, lat, lng, 90, 50, 8]] }));
  };
  report();
  const timer = setInterval(report, 2_500);
  return () => {
    clearInterval(timer);
    ws.close();
  };
}

async function signInOnPage(page, mobile, { wrongFirst = false } = {}) {
  const from = workerLog.length;
  await page.getByTestId('sign-in-by-phone').click();
  await page.getByTestId('sign-in-phone').fill(mobile);
  await page.getByTestId('sign-in-send').click();
  await page.getByTestId('sign-in-code').waitFor();
  const code = await until(() => /"event":"local_sms_otp","otp":"(\d{6})"/.exec(workerLog.slice(from))?.[1], 'the code');
  if (wrongFirst) {
    await page.getByTestId('sign-in-code').fill(code === '111111' ? '222222' : '111111');
    await page.getByTestId('sign-in-confirm').click();
    await until(async () => (await page.getByTestId('sign-in-problem').textContent())?.includes('الكود غلط'), 'the wrong code text');
  }
  await page.getByTestId('sign-in-code').fill(code);
  await page.getByTestId('sign-in-confirm').click();
}

/** Gives the seeded admin a fresh password, tries a wrong one first, then signs in with it. */
async function signInAsAdmin(page, sb) {
  const id = psql("SELECT id FROM app.profiles WHERE phone = '+201000000001' AND role = 'admin'");
  const email = psql(`SELECT email FROM auth.users WHERE id = '${id}'`);
  const password = randomBytes(18).toString('base64url');
  const res = await fetch(`${sb.API_URL}/auth/v1/admin/users/${id}`, {
    method: 'PUT',
    headers: { apikey: sb.SERVICE_ROLE_KEY, Authorization: `Bearer ${sb.SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, email_confirm: true }),
  });
  assert.equal(res.status, 200, `setting the admin password answered ${res.status}`);
  await page.getByTestId('sign-in-email').fill(email);
  await page.getByTestId('sign-in-password').fill('not-the-password');
  await page.getByTestId('sign-in-submit').click();
  await until(async () => (await page.getByTestId('sign-in-problem').textContent())?.includes('الباسورد غلط'), 'the wrong password text');
  await page.getByTestId('sign-in-password').fill(password);
  await page.getByTestId('sign-in-submit').click();
}

async function scenario(page, sb) {
  const shot = async (name) => {
    await sleep(900); // entrances and the camera come to rest
    await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  };
  const text = (id) => page.getByTestId(id).textContent();
  const step = (name) => console.log(`ok  ${name}`);

  await page.goto(PAGE);
  await page.getByTestId('sign-in-email').waitFor();
  await shot('1-sign-in');
  await signInOnPage(page, '01000000021', { wrongFirst: true });
  await page.getByTestId('gate-message').waitFor();
  await page.getByRole('button', { name: 'ادخل بحساب تاني' }).click();
  step('a courier account is turned away and signed out');

  await signInAsAdmin(page, sb);
  await page.getByTestId('orders-count').waitFor();
  step('wrong code is explained, the right one opens the dashboard');

  const [courier, customer, admin2] = await Promise.all(
    ['courier1', 'customer1', 'admin2'].map((n) => signInDirectly(sb, `${n}@dev.local`))
  );
  await api(courier, 'POST', '/v1/shifts/start');
  const stopRiding = await ride(courier);
  const newOrder = (name) =>
    api(customer, 'POST', '/v1/orders', {
      city_id: CITY,
      address_id: ADDRESS,
      request_text: `LIVE ${name}`,
      budget_piastres: 10_000,
      payment_method: 'cash',
    });
  const state = (id) => psql(`SELECT state || ' ' || version FROM app.orders WHERE id = '${id}'`);
  const act = (token, id, action, payload) =>
    api(token, 'POST', `/v1/orders/${id}/commands`, {
      action,
      expected_version: Number(state(id).split(' ')[1]),
      ...(payload ? { payload } : {}),
    });

  // The live link, not the 60 s repair, must bring the order.
  await until(async () => (await page.getByTestId('link-note').count()) === 0, 'the live link');
  await sleep(1_500);
  const first = await newOrder('عيش فينو وجبنة');
  const row = page.getByText('LIVE عيش فينو وجبنة').first();
  await row.waitFor({ timeout: 6_000 });
  assert.match(await page.title(), /^\(\d+\) مشوار$/);
  await row.click();
  await page.getByTestId('review-start-btn').waitFor();
  await shot('2-new-order');
  step('a new order shows up by itself');

  // Another admin is faster: the click meets a newer order.
  const commands = '**/v1/orders/*/commands';
  await page.route(commands, async (route) => {
    await act(admin2, first.id, 'start_review');
    await route.continue();
  }, { times: 1 });
  await page.getByTestId('review-start-btn').click();
  await until(async () => (await text('tray-problem'))?.includes('حد تاني'), 'the conflict text');
  await page.getByTestId('review-approve-btn').waitFor();
  step('two admins at once: the second is told and sees the newest state');

  // The server does it but the answer is lost; pressing again must not do it twice.
  const keys = [];
  page.on('request', (r) => {
    if (/\/commands$/.test(r.url()) && r.method() === 'POST') keys.push(r.headers()['idempotency-key']);
  });
  const queue = '**/v1/admin/queue';
  await page.route(queue, (route) => route.abort());
  await page.route(commands, async (route) => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await page.getByTestId('review-approve-btn').click();
  await until(async () => (await text('tray-problem'))?.includes('مش متأكدين'), 'the lost answer text');
  assert.match(state(first.id), /^approved /);
  const versionAfterLoss = state(first.id);
  await page.getByTestId('review-approve-btn').click();
  await until(() => keys.length === 2, 'the second try');
  await page.unroute(queue);
  assert.equal(keys[0], keys[1], 'the retry must keep its key');
  await page.getByTestId('assign-tray').waitFor({ timeout: 30_000 });
  assert.equal(state(first.id), versionAfterLoss);
  step('a lost answer can be sent again without doing it twice');

  const send = page.getByTestId('primary-assign-btn');
  await until(() => send.isEnabled(), 'a free courier');
  assert.equal(await page.locator('[data-courier-id]').first().getAttribute('data-courier-id'), COURIER);
  await sleep(2_000);
  await shot('3-choose-courier');
  await send.click();
  await page.getByTestId('offer-countdown').waitFor();
  assert.match(await text('offer-countdown'), /قدامه \d+ ث/);
  await shot('4-offered');
  await act(courier, first.id, 'decline_offer');
  await until(async () => (await page.getByTestId('news-note').count()) && /رفض طلب/.test(await text('news-note')), 'the refusal note');
  await page.getByTestId('assign-tray').waitFor();
  await shot('5-declined');
  step('the offer counts down and a refusal is announced');

  await until(() => send.isEnabled(), 'the courier to be free again');
  await send.click();
  await page.getByTestId('offer-countdown').waitFor();
  await act(courier, first.id, 'accept_offer');
  await until(async () => (await page.getByTestId('news-note').count()) && /وافق على طلب/.test(await text('news-note')), 'the acceptance note');
  await page.getByTestId('reason-cancel').waitFor();
  await sleep(2_500);
  await shot('6-accepted');
  step('an accepted order moves on by itself');

  await page.context().setOffline(true);
  await page.getByTestId('link-note').waitFor();
  await shot('7-offline');
  await page.context().setOffline(false);
  await until(async () => (await page.getByTestId('link-note').count()) === 0, 'the link to come back', 15_000);
  const second = await newOrder('دواء من الصيدلية');
  await page.getByText('LIVE دواء من الصيدلية').first().waitFor({ timeout: 8_000 });
  step('the live link returns after the network does');

  await page.getByText('LIVE دواء من الصيدلية').first().click();
  await page.getByTestId('review-refuse-btn').click();
  await page.getByTestId('review-subform-input').fill('مش متوفر النهاردة');
  await page.getByTestId('review-subform-submit').first().click();
  await until(() => /^(cancelled|unavailable) /.test(state(second.id)), 'the refusal to be saved');
  await until(async () => (await page.getByText('LIVE دواء من الصيدلية').count()) === 0, 'the refused order to leave');
  step('refusing needs a reason and removes the order');

  await page.getByTestId('sign-out').click();
  await page.getByTestId('sign-in-email').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('mishwar.session')), null);
  step('signing out leaves no session');
  stopRiding();
}

async function main() {
  const sb = localStack();
  closeOldWork();
  fs.rmSync(SHOTS, { recursive: true, force: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  const bridge = await startServers(sb);
  const browser = await chromium.launch({ channel: 'chrome', args: ['--use-gl=angle', '--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const crashes = [];
  page.on('pageerror', (e) => crashes.push(e.message));
  try {
    await scenario(page, sb);
    assert.deepEqual(crashes, []);
    console.log('LIVE TEST PASSED');
  } catch (err) {
    await page.screenshot({ path: path.join(SHOTS, 'failure.png') }).catch(() => {});
    throw err;
  } finally {
    await browser.close();
    bridge.close();
    bridge.closeAllConnections();
    closeOldWork();
  }
}

const limit = setTimeout(() => {
  console.error('LIVE TEST took too long');
  killAll();
  process.exit(1);
}, 240_000);
try {
  await main();
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  clearTimeout(limit);
  killAll();
  // The Worker's file holds local keys.
  await sleep(500);
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
