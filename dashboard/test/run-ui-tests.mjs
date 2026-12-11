// Playwright verification suite for dashboard/test/index.html (v2):
// - Starts and stops Vite dev server cleanly on 127.0.0.1.
// - Deletes old screenshots, captures fresh v2 shots:
//   1440x900: none, pick, review, refuse, loading, empty, error, offline
//   1180x720: pick
//   1920x1080: pick
// - Verifies:
//   1. Attribution "© OpenStreetMap contributors" visible and never covered by tray.
//   2. Camera: north up (bearing=0), flat (pitch=0), no rotation or tilt by mouse or keyboard.
//   3. Zero React re-renders and zero camera movement on incoming location delta frames.
//   4. Free-area fit using LIVE store positions after movement (trip + 3 couriers inside free area above tray),
//      and re-fit cleanly when tray height changes ("باقي المناديب").
//   5. Tags: customer and shop tags pick a free side when couriers are placed under their preferred sides.
//   6. Choosing a courier from card, map, keyboard, other couriers and orders on their way; switching in flight,
//      drag and wheel stop following; Enter on a card never sends; lost signal freezes the map.
//   7. List rows (ellipsis on long requests, full text once with proper role, late limit prop), groups & closed row.
//   8. Review tray (full request title, 4 facts, budget/delivery inputs, approve/ask/refuse, sub-forms).
//   9. Layout at 1180x720, 1440x900, 1920x1080: rail=372px, no wrap/overlap/overflow, no text < 14px except credit.
//  10. Drawing time with 100 moving couriers while flying and following (1x and 4x slower processor).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DASH_DIR = path.resolve(__dirname, '..');
const SHOTS_DIR = path.join(__dirname, 'shots');
const TMP_PROFILE = 'E:\\minya-delivery\\.agents\\runs\\tmp-dash\\chrome-profile-ui';
const PORT = 4179;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const TEST_URL = `${BASE_URL}/test/index.html`;
const RUN_TIMEOUT_MS = 180_000;
const STEP_TIMEOUT_MS = 25_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function withTimeout(promise, ms, label) {
  let timerId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => reject(new Error(`Timed out after ${ms}ms waiting for ${label}`)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timerId !== null) clearTimeout(timerId);
  });
}

function startViteServer() {
  const viteBin = path.join(DASH_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
    cwd: DASH_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (chunk) => {
    logs += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk.toString();
  });
  return { child, getLogs: () => logs };
}

async function waitForServer(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for Vite server at ${url}`);
}

async function launchBrowser() {
  fs.mkdirSync(TMP_PROFILE, { recursive: true });
  const args = [
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--no-first-run',
  ];
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launchPersistentContext(TMP_PROFILE, {
        channel,
        headless: true,
        args,
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 2,
      });
    } catch {
      // try next channel
    }
  }
  return chromium.launchPersistentContext(TMP_PROFILE, {
    headless: true,
    args,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
}

function isExternalUrl(rawUrl) {
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:') || rawUrl.startsWith('about:')) {
    return false;
  }
  try {
    const u = new URL(rawUrl);
    return u.hostname !== '127.0.0.1' && u.hostname !== 'localhost';
  } catch {
    return true;
  }
}

function clearOldShots() {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  for (const entry of fs.readdirSync(SHOTS_DIR)) {
    if (entry.endsWith('.png')) {
      fs.unlinkSync(path.join(SHOTS_DIR, entry));
    }
  }
}

async function assertFreeAreaFit(page, label) {
  const result = await page.evaluate(() => {
    const mapEl = document.querySelector('[data-testid="live-map"]');
    const trayEl = document.querySelector('[data-testid="order-tray"]');
    const attrEl = document.querySelector('[data-testid="osm-attribution"]');
    if (!mapEl || !trayEl || !attrEl) {
      return { ok: false, reason: 'Missing map, tray, or attribution element' };
    }
    const mapRect = mapEl.getBoundingClientRect();
    const trayRect = trayEl.getBoundingClientRect();
    const attrRect = attrEl.getBoundingClientRect();
    const freeTop = mapRect.top + 8;
    const freeBottom = trayRect.top - 4;
    const freeLeft = mapRect.left + 8;
    const freeRight = mapRect.right - 8;

    const attrOverlap =
      attrRect.left < trayRect.right &&
      attrRect.right > trayRect.left &&
      attrRect.top < trayRect.bottom &&
      attrRect.bottom > trayRect.top;

    const pts = window.__DASH_TEST__.getFitPointsClient();
    const outside = pts
      .map((p, idx) => ({ idx, x: Math.round(p.x), y: Math.round(p.y) }))
      .filter((p) => p.x < freeLeft || p.x > freeRight || p.y < freeTop || p.y > freeBottom);

    return {
      ok: pts.length >= 2 && outside.length === 0 && !attrOverlap,
      count: pts.length,
      outside,
      attrOverlap,
      freeRect: {
        top: Math.round(freeTop),
        bottom: Math.round(freeBottom),
        left: Math.round(freeLeft),
        right: Math.round(freeRight),
      },
    };
  });
  if (!result.ok) {
    throw new Error(`Free-area fit failed (${label}): ${JSON.stringify(result)}`);
  }
  return result;
}

/** Resolves once `check` holds in the page; a slow machine only makes this later, never wrong. */
async function until(page, check, arg, label) {
  try {
    await page.waitForFunction(check, arg, { polling: 'raf', timeout: STEP_TIMEOUT_MS });
  } catch {
    throw new Error(`Never happened: ${label}`);
  }
}

/** Waits until the camera and the tray hold still: the same values in 12 frames after one another. */
async function settled(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        let last = '';
        let same = 0;
        const look = () => {
          const tray = document.querySelector('[data-testid="order-tray"]')?.getBoundingClientRect();
          const now = JSON.stringify([window.__DASH_TEST__.getCamera(), tray]);
          same = now === last ? same + 1 : 0;
          last = now;
          if (same >= 12) resolve();
          else requestAnimationFrame(look);
        };
        look();
      })
  );
}

const selectedCourier = (page, id, label) =>
  until(page, (want) => window.__DASH_TEST__.getSelectedCourierId() === want, id, label);
const follows = (page, id, label) =>
  until(
    page,
    (want) => {
      const f = window.__DASH_TEST__.getFollow();
      return f.mode === 'following' && f.courierId === want;
    },
    id,
    label
  );
const followMode = (page, mode, label) =>
  until(page, (want) => window.__DASH_TEST__.getFollow().mode === want, mode, label);

function summary(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q) => Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0).toFixed(2));
  return { count: sorted.length, p50: at(0.5), p95: at(0.95) };
}

function camerasEqual(a, b) {
  if (!a || !b) return false;
  return (
    Math.abs(a.lng - b.lng) < 1e-6 &&
    Math.abs(a.lat - b.lat) < 1e-6 &&
    Math.abs(a.zoom - b.zoom) < 1e-4 &&
    Math.abs(a.pitch - b.pitch) < 1e-3 &&
    Math.abs(a.bearing - b.bearing) < 1e-3
  );
}

async function assertNoLayoutIssues(page, vpLabel) {
  const check = await page.evaluate(() => {
    const docOverflow = document.documentElement.scrollWidth > window.innerWidth;
    const rail = document.querySelector('.orders-col');
    const railWidth = rail ? Math.round(rail.getBoundingClientRect().width) : 0;
    const btn = document.querySelector('[data-testid="primary-assign-btn"]');
    let btnOk = true;
    let btnInfo = null;
    if (btn) {
      const label = btn.querySelector('.primary-btn__label');
      const r = label ? label.getBoundingClientRect() : btn.getBoundingClientRect();
      btnOk = r.height <= 36 && (!label || label.scrollWidth <= label.clientWidth + 1);
      btnInfo = { h: Math.round(r.height), sw: label?.scrollWidth, cw: label?.clientWidth };
    }
    const cards = Array.from(document.querySelectorAll('.order-tray__assign-grid .courier-card'));
    let overlap = false;
    let noteTruncated = false;
    const rects = cards.map((c) => c.getBoundingClientRect());
    for (let i = 0; i < rects.length; i++) {
      const note = cards[i]?.querySelector('.courier-card__note');
      if (note && note.scrollWidth > note.clientWidth + 1) {
        noteTruncated = true;
      }
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) {
          overlap = true;
        }
      }
    }

    // Verify no visible text under 14 px except the map credit
    const tinyTexts = [];
    const all = document.querySelectorAll('#root *');
    for (const el of all) {
      if (el.getAttribute('data-testid') === 'osm-attribution') continue;
      let hasDirectText = false;
      for (const n of el.childNodes) {
        if (n.nodeType === 3 && n.textContent && n.textContent.trim().length > 0) {
          hasDirectText = true;
          break;
        }
      }
      if (!hasDirectText) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < 13.9) {
        tinyTexts.push({ tag: el.tagName, cls: el.className, fs, text: el.textContent?.trim().slice(0, 24) });
      }
    }

    return {
      ok: !docOverflow && railWidth === 372 && btnOk && !overlap && !noteTruncated && tinyTexts.length === 0,
      docOverflow,
      railWidth,
      btnOk,
      btnInfo,
      overlap,
      noteTruncated,
      tinyTexts,
    };
  });
  if (!check.ok) {
    throw new Error(`Layout check failed at ${vpLabel}: ${JSON.stringify(check)}`);
  }
}

async function main() {
  clearOldShots();
  const { child: server, getLogs } = startViteServer();
  let context = null;

  const consoleErrors = [];
  const pageErrors = [];
  const externalRequests = [];
  const failedLocalRequests = [];
  const requestFailures = [];

  const cleanup = async () => {
    const ctx = context;
    context = null;
    if (ctx) {
      try {
        await withTimeout(ctx.close(), 5_000, 'browser close');
      } catch {
        // force-proceed to server teardown
      }
    }
    if (!server.killed) {
      server.kill();
    }
  };

  const printDiagnostics = () => {
    if (consoleErrors.length > 0) console.error('Console errors:\n  ' + consoleErrors.join('\n  '));
    if (pageErrors.length > 0) console.error('Page errors:\n  ' + pageErrors.join('\n  '));
    if (failedLocalRequests.length > 0) console.error('Failed local requests:\n  ' + failedLocalRequests.join('\n  '));
    if (requestFailures.length > 0) console.error('Failed network requests:\n  ' + requestFailures.join('\n  '));
    if (externalRequests.length > 0) console.error('External requests:\n  ' + externalRequests.join('\n  '));
    const logs = getLogs().trim();
    if (logs) console.error('Vite logs:\n', logs);
  };

  const runWatchdog = setTimeout(() => {
    console.error(`UI tests FAILED: exceeded ${RUN_TIMEOUT_MS / 1000}s run time limit`);
    printDiagnostics();
    void cleanup().finally(() => process.exit(1));
  }, RUN_TIMEOUT_MS);
  runWatchdog.unref();

  try {
    await waitForServer(TEST_URL, 60_000);
    context = await withTimeout(launchBrowser(), STEP_TIMEOUT_MS, 'browser launch');
    const page = context.pages()[0] || (await withTimeout(context.newPage(), STEP_TIMEOUT_MS, 'newPage'));
    page.setDefaultTimeout(STEP_TIMEOUT_MS);
    page.setDefaultNavigationTimeout(STEP_TIMEOUT_MS);

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('request', (req) => {
      const url = req.url();
      if (isExternalUrl(url)) externalRequests.push(url);
    });
    page.on('requestfailed', (req) => {
      requestFailures.push(`${req.url()} (${req.failure()?.errorText ?? 'unknown'})`);
    });
    page.on('response', (res) => {
      if (res.status() >= 400 && !isExternalUrl(res.url())) {
        failedLocalRequests.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto(TEST_URL, { waitUntil: 'domcontentloaded', timeout: STEP_TIMEOUT_MS });
    await page.waitForFunction(() => Boolean(window.__DASH_TEST__), { timeout: STEP_TIMEOUT_MS });
    await withTimeout(
      page.evaluate(async (limitMs) => {
        await Promise.race([
          (async () => {
            await document.fonts.ready;
            await window.__DASH_TEST__.waitReady();
          })(),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`Map/fonts did not become ready within ${limitMs}ms`)), limitMs)
          ),
        ]);
      }, STEP_TIMEOUT_MS),
      STEP_TIMEOUT_MS + 2_000,
      'map and fonts ready'
    );
    await settled(page);

    // 1. Attribution text & visibility
    const attrText = (await page.locator('[data-testid="osm-attribution"]').textContent())?.trim();
    if (attrText !== '© OpenStreetMap contributors') {
      throw new Error(`Unexpected attribution text: "${attrText}"`);
    }

    // 2. Flat north-up camera: pitch=0, bearing=0, immune to mouse right-drag and keyboard Shift+Arrow
    const camInit = await page.evaluate(() => window.__DASH_TEST__.getCamera());
    if (!camInit || Math.abs(camInit.pitch) > 1e-3 || Math.abs(camInit.bearing) > 1e-3) {
      throw new Error(`Camera not flat north-up initially: ${JSON.stringify(camInit)}`);
    }
    await page.mouse.move(500, 320);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(620, 240, { steps: 6 });
    await page.mouse.up({ button: 'right' });
    await page.locator('.maplibregl-canvas').focus();
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowUp');
    await settled(page);
    const camAfterRotateAttempt = await page.evaluate(() => window.__DASH_TEST__.getCamera());
    if (!camAfterRotateAttempt || Math.abs(camAfterRotateAttempt.pitch) > 1e-3 || Math.abs(camAfterRotateAttempt.bearing) > 1e-3) {
      throw new Error(`Camera rotated or tilted after mouse/keyboard attempt: ${JSON.stringify(camAfterRotateAttempt)}`);
    }

    // 3. List rows: ellipsis on long request, full text once on button, late limit prop applied
    const listCheck = await page.evaluate(() => {
      const ord1 = document.querySelector('[data-order-id="ord-1"]');
      const ord2 = document.querySelector('[data-order-id="ord-2"]');
      const ord3 = document.querySelector('[data-order-id="ord-3"]');
      const reqEl = ord1?.querySelector('.order-row__request');
      const ord2Wait = ord2?.querySelector('.order-row__wait');
      const fullReq = 'فلتر زيت موتور + بوجيهين أصلي للسيارة مع فاتورة المحل';
      const occurrences = (document.body.innerText.split(fullReq).length - 1);
      return {
        ord1Tag: ord1?.tagName,
        ord1Ellipsis: Boolean(reqEl && reqEl.scrollWidth > reqEl.clientWidth),
        ord1Late: ord1?.getAttribute('data-late'),
        ord2Late: ord2?.getAttribute('data-late'),
        ord3Late: ord3?.getAttribute('data-late'),
        ord2WaitColor: ord2Wait ? getComputedStyle(ord2Wait).color : '',
        fullTextCount: occurrences,
      };
    });
    if (
      listCheck.ord1Tag !== 'BUTTON' ||
      !listCheck.ord1Ellipsis ||
      listCheck.ord1Late !== 'true' ||
      listCheck.ord2Late !== 'true' ||
      listCheck.ord3Late !== null ||
      listCheck.ord2WaitColor !== 'rgb(185, 28, 28)' ||
      listCheck.fullTextCount !== 1
    ) {
      throw new Error(`List row verification failed: ${JSON.stringify(listCheck)}`);
    }

    // 4. Capture 1440x900, 1180x720, and 1920x1080 pick screenshots & verify layout + free-area fit
    await assertNoLayoutIssues(page, '1440x900-pick');
    const fit1440 = await assertFreeAreaFit(page, '1440x900-pick');
    await page.screenshot({ path: path.join(SHOTS_DIR, '1440x900-pick.png'), animations: 'allow' });

    await page.setViewportSize({ width: 1180, height: 720 });
    await settled(page);
    await assertNoLayoutIssues(page, '1180x720-pick');
    await assertFreeAreaFit(page, '1180x720-pick');
    await page.screenshot({ path: path.join(SHOTS_DIR, '1180x720-pick.png'), animations: 'allow' });

    await page.setViewportSize({ width: 1920, height: 1080 });
    await settled(page);
    await assertNoLayoutIssues(page, '1920x1080-pick');
    await assertFreeAreaFit(page, '1920x1080-pick');
    await page.screenshot({ path: path.join(SHOTS_DIR, '1920x1080-pick.png'), animations: 'allow' });

    await page.setViewportSize({ width: 1440, height: 900 });
    await settled(page);

    // 5. Zero React re-renders AND zero camera movement across 10 incoming location delta frames,
    //    followed by free-area fit check using LIVE positions in MapStore after movement
    const camBeforeDeltas = await page.evaluate(() => window.__DASH_TEST__.getCamera());
    const rendersBefore = await page.evaluate(() => window.__DASH_TEST__.getReactRenderCount());
    const posBeforeMove = await page.evaluate(() => window.__DASH_TEST__.getCourierClientPos('c-1'));
    await page.evaluate(() => {
      for (let i = 0; i < 10; i++) window.__DASH_TEST__.pushDeltaNow();
    });
    await settled(page);
    const rendersAfter = await page.evaluate(() => window.__DASH_TEST__.getReactRenderCount());
    const camAfterDeltas = await page.evaluate(() => window.__DASH_TEST__.getCamera());
    const posAfterMove = await page.evaluate(() => window.__DASH_TEST__.getCourierClientPos('c-1'));
    if (rendersAfter !== rendersBefore) {
      throw new Error(`Delta frames caused React re-renders: before=${rendersBefore}, after=${rendersAfter}`);
    }
    if (!camerasEqual(camBeforeDeltas, camAfterDeltas)) {
      throw new Error(`Camera moved on courier location frames: before=${JSON.stringify(camBeforeDeltas)} after=${JSON.stringify(camAfterDeltas)}`);
    }
    if (!posBeforeMove || !posAfterMove || Math.hypot(posAfterMove.x - posBeforeMove.x, posAfterMove.y - posBeforeMove.y) < 0.5) {
      throw new Error(`Courier did not move in store after deltas: before=${JSON.stringify(posBeforeMove)} after=${JSON.stringify(posAfterMove)}`);
    }

    // Re-select ord-1 after movement so fitPoints uses live store positions, and verify free-area fit
    await page.evaluate(() => window.__DASH_TEST__.selectOrder('ord-1'));
    await settled(page);
    await assertFreeAreaFit(page, '1440x900-after-movement');

    // 6. Verify "باقي المناديب" expands in the same tray and map re-fits all pins above taller tray
    await page.locator('[data-testid="others-toggle"]').click();
    await settled(page);
    const othersVisible = await page.locator('[data-testid="others-list"]').isVisible();
    if (!othersVisible) throw new Error('Expanding "باقي المناديب" did not show additional couriers');
    await assertFreeAreaFit(page, '1440x900-others-open');
    await page.locator('[data-testid="others-toggle"]').click();
    await settled(page);

    // 7. Tag free-side test: place couriers directly under the preferred side of customer (above) & shop (right)
    const tagCheck = await page.evaluate(async () => {
      const custPin = window.__DASH_TEST__.getPinClientPos('customer');
      const shopPin = window.__DASH_TEST__.getPinClientPos('shop');
      if (!custPin || !shopPin) return { ok: false, reason: 'Missing pins' };

      // Place courier c-4 slightly north (above) customer pin, and c-5 slightly east (right) of shop pin
      window.__DASH_TEST__.placeCourierAt('c-4', [custPin.lngLat[0], custPin.lngLat[1] + 0.00022]);
      window.__DASH_TEST__.placeCourierAt('c-5', [shopPin.lngLat[0] + 0.00045, shopPin.lngLat[1]]);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));

      const mapRect = document.querySelector('[data-testid="live-map"]').getBoundingClientRect();
      const c4Client = window.__DASH_TEST__.getCourierClientPos('c-4');
      const c5Client = window.__DASH_TEST__.getCourierClientPos('c-5');
      const tags = window.__DASH_TEST__.getPinTagRects();
      const custTag = tags.find((t) => t.kind === 'customer');
      const shopTag = tags.find((t) => t.kind === 'shop');
      if (!c4Client || !c5Client || !custTag || !shopTag) {
        return { ok: false, reason: 'Missing tag or courier rects', tags };
      }

      const c4Box = { x: c4Client.x - mapRect.left - 14, y: c4Client.y - mapRect.top - 14, w: 28, h: 28 };
      const c5Box = { x: c5Client.x - mapRect.left - 14, y: c5Client.y - mapRect.top - 14, w: 28, h: 28 };
      const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
      return {
        ok: !overlaps(custTag, c4Box) && !overlaps(shopTag, c5Box),
        custTag,
        c4Box,
        shopTag,
        c5Box,
      };
    });
    if (!tagCheck.ok) {
      throw new Error(`Tag free-side avoidance failed: ${JSON.stringify(tagCheck)}`);
    }

    // 8. Choosing a courier: card, map and keyboard fly to them; only the send button or a free Enter sends
    const rankIds = await page.evaluate(() =>
      [1, 2, 3].map((n) => document.querySelector(`[data-courier-rank="${n}"]`)?.getAttribute('data-courier-id'))
    );
    if (rankIds.some((id) => !id)) throw new Error(`Missing ranked courier cards: ${JSON.stringify(rankIds)}`);
    const [r1, r2, r3] = rankIds;
    const tripCamera = await page.evaluate(() => window.__DASH_TEST__.getCamera());
    const noAction = async (label) => {
      if ((await page.evaluate(() => window.__DASH_TEST__.getLastAction())) !== null) throw new Error(label);
    };
    const blur = () => page.evaluate(() => document.activeElement?.blur?.());

    if ((await page.evaluate(() => window.__DASH_TEST__.getFollow().courierId)) !== null) {
      throw new Error('The courier chosen by the system moved the camera');
    }

    // 8a. A card under the keyboard: Enter chooses, never sends
    await page.locator(`[data-courier-id="${r2}"]`).focus();
    await page.keyboard.press('Enter');
    await selectedCourier(page, r2, 'Enter on card 2 chooses it');
    await follows(page, r2, 'camera follows card 2');
    await noAction('Enter on a courier card sent the order');

    // 8b. Map click picks the rider under the pointer; Escape goes back to the whole trip
    await page.keyboard.press('Escape');
    await followMode(page, 'idle', 'Escape returns to the trip');
    await settled(page);
    const backCamera = await page.evaluate(() => window.__DASH_TEST__.getCamera());
    if (Math.abs(backCamera.zoom - tripCamera.zoom) > 0.05) {
      throw new Error(`Escape did not return to the trip: ${JSON.stringify({ tripCamera, backCamera })}`);
    }
    if ((await page.evaluate(() => window.__DASH_TEST__.getSelectedOrderId())) !== 'ord-1') {
      throw new Error('The first Escape closed the order instead of leaving the courier');
    }
    const r3Pos = await page.evaluate((id) => window.__DASH_TEST__.getCourierClientPos(id), r3);
    await page.mouse.click(r3Pos.x, r3Pos.y);
    await selectedCourier(page, r3, 'map click chooses rank 3');

    // 8c. Switching in mid flight ends at the last one chosen
    await blur();
    await page.keyboard.press('2');
    await page.keyboard.press('1');
    await selectedCourier(page, r1, 'digit 1 chooses rank 1');
    await follows(page, r1, 'camera ends at the last courier chosen');

    // 8d. Dragging the map stops following, the button brings it back, the wheel stops it too
    await page.evaluate(() => window.__DASH_TEST__.startCouriers(12));
    const beforeDrag = await page.evaluate(() => window.__DASH_TEST__.getCamera());
    await page.mouse.move(420, 300);
    await page.mouse.down();
    await page.mouse.move(560, 380, { steps: 12 });
    await page.mouse.up();
    await followMode(page, 'detached', 'dragging stops following');
    const afterDrag = await page.evaluate(() => window.__DASH_TEST__.getCamera());
    if (Math.abs(afterDrag.lng - beforeDrag.lng) < 2e-4) throw new Error('The drag itself did not move the map');
    await page.locator('[data-testid="follow-btn"]').click();
    await follows(page, r1, 'the button follows again');
    await page.mouse.move(420, 300);
    await page.mouse.wheel(0, 240);
    await followMode(page, 'detached', 'the wheel stops following');
    await page.locator('[data-testid="whole-map-btn"]').click();
    await followMode(page, 'idle', '"الخريطة كلها" returns');
    await page.evaluate(() => window.__DASH_TEST__.stopCouriers());

    // 8e. A courier from "باقي المناديب"
    await page.locator('[data-testid="others-toggle"]').click();
    const other = page.locator('[data-testid="others-list"] [data-courier-id]:not([disabled])').first();
    const otherId = await other.getAttribute('data-courier-id');
    await other.focus();
    await page.keyboard.press('Enter');
    await selectedCourier(page, otherId, 'Enter on a row of the other couriers chooses it');
    await follows(page, otherId, 'camera follows the other courier');
    await noAction('Enter on a row of the other couriers sent the order');
    await page.locator('[data-testid="others-toggle"]').click();

    // 8f. Sending: blocked while sending, then the button sends the courier chosen last
    await blur();
    await page.keyboard.press('1');
    await selectedCourier(page, r1, 'digit 1 again');
    const sendButton = page.locator('[data-testid="primary-assign-btn"]');
    await page.evaluate(() => window.__DASH_TEST__.setSubmitting(true));
    await until(page, () => document.querySelector('[data-testid="primary-assign-btn"]').disabled, null, 'button off while sending');
    await page.keyboard.press('Enter');
    await noAction('Enter sent the order while another send was running');
    await page.evaluate(() => window.__DASH_TEST__.setSubmitting(false));
    await until(page, () => !document.querySelector('[data-testid="primary-assign-btn"]').disabled, null, 'button on again');
    await page.locator(`[data-courier-id="${r2}"]`).focus();
    await page.keyboard.press('Enter');
    await selectedCourier(page, r2, 'card 2 again');
    await sendButton.focus();
    await page.keyboard.press('Enter');
    await until(page, () => window.__DASH_TEST__.getLastAction()?.action === 'offer', null, 'Enter on the button sends');
    const sent = await page.evaluate(() => window.__DASH_TEST__.getLastAction());
    if (sent.courierId !== r2) throw new Error(`Sent to ${sent.courierId} instead of ${r2}`);

    // 9. Switching orders keeps tray DOM node mounted & transitions to review tray
    await page.evaluate(() => {
      window.__TRAY_NODE_BEFORE__ = document.querySelector('[data-testid="order-tray"]');
    });
    await page.locator('[data-order-id="ord-2"]').click();
    await settled(page);
    const sameTrayNode = await page.evaluate(
      () => window.__TRAY_NODE_BEFORE__ === document.querySelector('[data-testid="order-tray"]')
    );
    if (!sameTrayNode) {
      throw new Error('Switching orders unmounted/remounted tray instead of keeping it open');
    }
    await assertNoLayoutIssues(page, '1440x900-review');
    await assertFreeAreaFit(page, '1440x900-review');
    await page.screenshot({ path: path.join(SHOTS_DIR, '1440x900-review.png'), animations: 'allow' });

    // 10. Review tray: keys ignored while typing, allowedActions gating, ask & refuse sub-forms
    const feeInput = page.locator('[data-testid="review-fee-input"]');
    await feeInput.focus();
    await page.keyboard.press('Escape');
    await settled(page);
    if ((await page.evaluate(() => window.__DASH_TEST__.getSelectedOrderId())) !== 'ord-2') {
      throw new Error('Pressing Escape while typing in fee input closed the tray');
    }
    // ord-5 omits ask_clarification
    await page.locator('[data-order-id="ord-5"]').click();
    await settled(page);
    if ((await page.locator('[data-testid="review-ask-btn"]').count()) !== 0) {
      throw new Error('ord-5 showed ask button despite allowedActions omitting it');
    }
    await page.locator('[data-order-id="ord-2"]').click();
    await settled(page);
    await page.locator('[data-testid="review-ask-btn"]').click();
    await settled(page);
    await page.locator('[data-testid="review-subform-input"]').fill('عايز أي نوع زيت بالظبط؟');
    await page.locator('[data-testid="review-subform-submit"]').click();
    await settled(page);
    const askAct = await page.evaluate(() => window.__DASH_TEST__.getLastAction());
    if (!askAct || askAct.action !== 'ask_clarification') {
      throw new Error(`Ask clarification subform failed: ${JSON.stringify(askAct)}`);
    }
    await page.locator('[data-testid="review-refuse-btn"]').click();
    await settled(page);
    await page.locator('[data-testid="review-subform-input"]').fill('المحل قافل دلوقتي');
    await page.screenshot({ path: path.join(SHOTS_DIR, '1440x900-refuse.png'), animations: 'allow' });
    await page.locator('[data-testid="review-subform-submit"]').click();
    await settled(page);
    const refAct = await page.evaluate(() => window.__DASH_TEST__.getLastAction());
    if (!refAct || refAct.action !== 'mark_unavailable') {
      throw new Error(`Refuse subform failed: ${JSON.stringify(refAct)}`);
    }

    // 11. "في الطريق" opens in the same list
    await page.locator('[data-testid="in-transit-toggle"]').click();
    await page.locator('[data-testid="group-in-transit"]').waitFor();
    await page.locator('[data-order-id="ord-t1"]').click();
    await follows(page, 'c-7', 'an order on its way opens on its courier');
    await blur();
    await page.keyboard.press('Escape');
    await followMode(page, 'idle', 'Escape leaves the order on its way');
    if ((await page.locator('[data-testid="order-tray"]').count()) !== 0) throw new Error('Tray stayed open');

    // 11b. No order open: a click on a courier shows the card, and a lost signal freezes everything
    await settled(page);
    await page.evaluate(() => window.__DASH_TEST__.startCouriers(12));
    const c7 = await page.evaluate(() => window.__DASH_TEST__.getCourierClientPos('c-7'));
    await page.mouse.click(c7.x, c7.y);
    await follows(page, 'c-7', 'map click follows with no order open');
    const card = (await page.locator('[data-testid="courier-card"]').innerText()).replace(/\s+/g, ' ');
    if (!/رايح لسارة/.test(card) || !/باقي \d+ م/.test(card) || !/حوالي \d+ د/.test(card)) {
      throw new Error(`Courier card is incomplete: ${card}`);
    }
    await page.screenshot({ path: path.join(SHOTS_DIR, '1440x900-follow.png'), animations: 'allow' });
    await page.evaluate(() => window.__DASH_TEST__.stopCouriers());
    await page.evaluate(() => window.__DASH_TEST__.loseSignal('c-7'));
    // The other couriers finish their last movement, then nothing may be drawn for a full second.
    const quiet = await page.evaluate(async () => {
      const end = performance.now() + 12_000;
      while (performance.now() < end) {
        window.__DASH_TEST__.takeFrames();
        await new Promise((r) => setTimeout(r, 1000));
        if (window.__DASH_TEST__.takeFrames().drawMs.length === 0) return true;
      }
      return false;
    });
    if (!quiet) throw new Error('Map kept drawing with nothing moving');
    await page.locator('[data-testid="card-all-map"]').click();
    await followMode(page, 'idle', 'the card button returns to the town');
    await page.locator('[data-order-id="ord-2"]').click();
    await page.locator('[data-testid="order-tray"]').waitFor();
    await page.locator('[data-testid="in-transit-toggle"]').click();

    // 12. Escape closes tray -> "none" screenshot
    await page.evaluate(() => {
      const active = document.activeElement;
      if (active && typeof active.blur === 'function') active.blur();
    });
    await page.keyboard.press('Escape');
    await settled(page);
    if ((await page.locator('[data-testid="order-tray"]').count()) !== 0) {
      throw new Error('Pressing Escape outside inputs did not close the tray');
    }
    await page.screenshot({ path: path.join(SHOTS_DIR, '1440x900-none.png'), animations: 'allow' });

    // 13. States: loading, empty (one sentence in tray), error, offline
    await page.evaluate(() => {
      window.__DASH_TEST__.selectOrder('ord-1');
    });
    await settled(page);

    for (const st of ['loading', 'empty', 'error', 'offline']) {
      await page.evaluate((s) => window.__DASH_TEST__.setState(s, s), st);
      await settled(page);
      if (st === 'empty') {
        await page.evaluate(() => window.__DASH_TEST__.setState('ready', 'empty'));
        await settled(page);
        const emptyText = (await page.locator('[data-testid="tray-empty"]').textContent())?.trim();
        if (emptyText !== 'مفيش مناديب متاحين دلوقتي.') {
          throw new Error(`Tray empty sentence mismatch: "${emptyText}"`);
        }
      }
      await page.screenshot({ path: path.join(SHOTS_DIR, `1440x900-${st}.png`), animations: 'allow' });
    }

    // 14. 100 moving couriers while flying and following, normal and with a 4x slower processor.
    //     Asserts the time spent drawing, not the frame interval: that one depends on what else the PC does.
    const cdp = await context.newCDPSession(page);
    const bench = async (rate) => {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate });
      await page.evaluate(() => window.__DASH_TEST__.startCouriers(100));
      await page.evaluate(() => window.__DASH_TEST__.takeFrames());
      for (const key of ['1', '2', '3']) {
        await page.keyboard.press(key);
        await until(page, () => window.__DASH_TEST__.getFollow().mode === 'following', null, `flight ${key} at ${rate}x`);
      }
      const got = await page.evaluate(() => window.__DASH_TEST__.takeFrames());
      await page.evaluate(() => window.__DASH_TEST__.stopCouriers());
      await page.keyboard.press('Escape');
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      return { draw: summary(got.drawMs), frame: summary(got.frameMs) };
    };
    await page.evaluate(() => {
      window.__DASH_TEST__.setState('ready', 'ready');
      window.__DASH_TEST__.selectOrder('ord-1');
    });
    await page.locator('[data-courier-rank="3"]').waitFor();
    await blur();
    const results = { normal: await bench(1), slow: await bench(4) };
    console.log(`Free-area fit (1440x900): ${fit1440.count} points inside ${JSON.stringify(fit1440.freeRect)}`);
    for (const [name, r] of Object.entries(results)) {
      console.log(`100 couriers, ${name}: draw p50=${r.draw.p50}ms p95=${r.draw.p95}ms (${r.draw.count}), frame p50=${r.frame.p50}ms p95=${r.frame.p95}ms`);
      if (r.draw.count < 30) throw new Error(`Too few frames measured (${name}): ${r.draw.count}`);
      if (r.draw.p50 > 12) throw new Error(`Drawing leaves no room for 60 fps (${name}): ${JSON.stringify(r.draw)}`);
    }
    console.log(`React renders across 10 delta frames: before=${rendersBefore} after=${rendersAfter} (delta=0)`);

    if (externalRequests.length > 0) throw new Error(`External requests: ${externalRequests.join(', ')}`);
    if (failedLocalRequests.length > 0) throw new Error(`Failed local requests: ${failedLocalRequests.join(', ')}`);
    if (consoleErrors.length > 0) throw new Error(`Console errors: ${consoleErrors.join(' | ')}`);
    if (pageErrors.length > 0) throw new Error(`Page errors: ${pageErrors.join(' | ')}`);
    if (requestFailures.length > 0) throw new Error(`Request failures: ${requestFailures.join(', ')}`);

    console.log(`UI tests PASSED. Screenshots saved in ${SHOTS_DIR}`);
  } catch (err) {
    console.error('UI tests FAILED:', err);
    printDiagnostics();
    process.exitCode = 1;
  } finally {
    clearTimeout(runWatchdog);
    await cleanup();
  }
}

main();
