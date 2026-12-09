import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCKUP_DIR = path.resolve(__dirname, '..');
const HTML_PATH = path.join(MOCKUP_DIR, 'index.html');
const SHOTS_DIR = path.join(MOCKUP_DIR, 'shots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launchBrowser() {
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (_) {}
  }
  return chromium.launch({ headless: true });
}

async function assertNoOverflowAndNoTextClipping(page, label) {
  const res = await page.evaluate(() => {
    const docOverflow = document.documentElement.scrollWidth > window.innerWidth;
    const bodyOverflow = document.body.scrollWidth > window.innerWidth;
    const phone = document.getElementById('phoneApp');
    const phoneOverflow = phone ? phone.scrollWidth > phone.clientWidth : false;

    // F8: Check every visible text element for vertical clipping (scrollHeight > clientHeight)
    const clipped = [];
    const scrollAllow = new Set(['page-scroll', 'dash-list', 'switcher', 'sheet-body', 'eta-roller']);
    const nodes = document.querySelectorAll('h1, h2, p, span, div, label, button, input');
    for (const el of nodes) {
      if (el.tagName === 'TEXTAREA') continue;
      let skip = false;
      for (const cls of el.classList) {
        if (scrollAllow.has(cls)) {
          skip = true;
          break;
        }
      }
      if (skip) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      // Only inspect elements that directly hold text or are <input>
      const isInput = el.tagName === 'INPUT';
      const hasDirectText =
        isInput ||
        [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim().length > 0);
      if (!hasDirectText) continue;
      if (el.clientHeight === 0) continue;
      // Check if clipped vertically
      if (el.scrollHeight > el.clientHeight + 1) {
        clipped.push({
          tag: el.tagName.toLowerCase(),
          cls: el.className,
          id: el.id,
          text: (isInput ? el.value : el.textContent).trim().slice(0, 48),
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
        });
      }
    }

    return {
      docOverflow,
      bodyOverflow,
      phoneOverflow,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      clipped,
    };
  });

  if (res.docOverflow || res.bodyOverflow || res.phoneOverflow) {
    throw new Error(`Horizontal overflow on "${label}": ${JSON.stringify(res)}`);
  }
  if (res.clipped.length > 0) {
    throw new Error(`Text vertical clipping (F8) on "${label}": ${JSON.stringify(res.clipped, null, 2)}`);
  }
}

async function main() {
  if (!fs.existsSync(HTML_PATH)) {
    throw new Error(`Missing ${HTML_PATH}. Run "pnpm run build" first.`);
  }
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  const fileUrl = pathToFileURL(HTML_PATH).href;
  const browser = await launchBrowser();

  const consoleErrors = [];
  const pageErrors = [];
  const networkRequests = [];

  const attachGuards = (page) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('request', (req) => {
      const u = req.url();
      if (u.startsWith('data:')) return;
      const cleanUrl = u.split('?')[0].split('#')[0];
      if (cleanUrl === fileUrl && req.resourceType() === 'document') return;
      networkRequests.push(`${req.resourceType()}: ${u}`);
    });
  };

  try {
    // 1. Phone viewport 390x844
    const phoneCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const page = await phoneCtx.newPage();
    attachGuards(page);

    const shot = async (view, filename, settleMs = 450) => {
      await page.evaluate((v) => window.__meshwar.navigate(v), view);
      await sleep(settleMs);
      await assertNoOverflowAndNoTextClipping(page, filename);
      const out = path.join(SHOTS_DIR, filename);
      await page.screenshot({ path: out });
      console.log(`Captured ${filename}`);
      return out;
    };

    await page.goto(`${fileUrl}?view=home`, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await sleep(450);

    // F1 + F8 + F10: Home
    await shot('home', '01-home.png');
    const reorderText = await page.textContent('#btnReorder');
    if (reorderText.trim() !== 'اطلب تاني') {
      throw new Error(`F10 spelling mismatch: expected "اطلب تاني", got "${reorderText}"`);
    }

    // F4 + F8 + F9: Write Request
    await shot('request', '02-request.png');
    const reqBudgetText = (await page.textContent('#budgetVal')).trim();

    // F12: 6 frames of Sending a Request choreography (< 900ms, written request becomes order on map)
    const sendSteps = [0.06, 0.24, 0.44, 0.62, 0.80, 0.98];
    for (let i = 0; i < sendSteps.length; i++) {
      await page.evaluate((p) => window.__meshwar.renderSendMotionFrame(p), sendSteps[i]);
      await sleep(80);
      const fn = `motion-send-${i + 1}.png`;
      await page.screenshot({ path: path.join(SHOTS_DIR, fn) });
      console.log(`Captured ${fn} (p=${sendSteps[i]})`);
    }

    // F2 + F4 + F8: Price approval
    await shot('price', '03-price.png');
    const priceBudgetText = (await page.textContent('#prBudget')).trim();
    if (reqBudgetText !== priceBudgetText) {
      throw new Error(`F4 budget mismatch between request (${reqBudgetText}) and price (${priceBudgetText})`);
    }

    // F12: 6 frames of Live Tracking craft pass (route draw-in, rounded corners, look-ahead camera, rolling ETA)
    const trackSteps = [
      { rf: 0.14, df: 0.18, e0: '4', e1: '4' },
      { rf: 0.42, df: 0.20, e0: '4', e1: '4' },
      { rf: 1.00, df: 0.24, e0: '4', e1: '4' },
      { rf: 1.00, df: 0.34, e0: '4', e1: '3' }, // mid-roll ETA 4 -> 3
      { rf: 1.00, df: 0.44, e0: '3', e1: '3' },
      { rf: 1.00, df: 0.58, e0: '3', e1: '3' },
    ];
    for (let i = 0; i < trackSteps.length; i++) {
      const s = trackSteps[i];
      await page.evaluate(
        ({ rf, df, e0, e1 }) => window.__meshwar.renderTrackingMotionFrame(rf, df, e0, e1),
        s
      );
      await sleep(80);
      const fn = `motion-track-${i + 1}.png`;
      await page.screenshot({ path: path.join(SHOTS_DIR, fn) });
      console.log(`Captured ${fn} (draw=${s.rf}, dist=${s.df}, eta=${s.e0}->${s.e1})`);
    }

    // Screen 4: Live tracking — 3 frames 2 seconds apart + prove real movement
    await page.evaluate(() => window.__meshwar.navigate('tracking'));
    await sleep(750); // let 650ms route draw-in finish
    await assertNoOverflowAndNoTextClipping(page, '04-tracking-t0.png');
    const t0 = await page.evaluate(() => window.__meshwar.getTrackingTelemetry());
    await page.screenshot({ path: path.join(SHOTS_DIR, '04-tracking-t0.png') });
    console.log('Captured 04-tracking-t0.png', t0);

    await sleep(2000);
    const t2 = await page.evaluate(() => window.__meshwar.getTrackingTelemetry());
    await page.screenshot({ path: path.join(SHOTS_DIR, '04-tracking-t2.png') });
    console.log('Captured 04-tracking-t2.png', t2);

    await sleep(2000);
    const t4 = await page.evaluate(() => window.__meshwar.getTrackingTelemetry());
    await page.screenshot({ path: path.join(SHOTS_DIR, '04-tracking-t4.png') });
    console.log('Captured 04-tracking-t4.png', t4);

    const moved1 = t2.distanceMeters - t0.distanceMeters;
    const moved2 = t4.distanceMeters - t2.distanceMeters;
    if (moved1 <= 5 || moved2 <= 5) {
      throw new Error(`Courier did not move enough between 2s tracking frames: d1=${moved1}m, d2=${moved2}m`);
    }
    console.log(`Tracking movement verified: +${moved1.toFixed(1)}m (0->2s), +${moved2.toFixed(1)}m (2->4s)`);

    // Measure average frame time on tracking screen over 10 seconds
    console.log('Measuring tracking screen average frame time over 10 s...');
    const perf = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const deltas = [];
          let last = performance.now();
          const start = last;
          function step(now) {
            deltas.push(now - last);
            last = now;
            if (now - start >= 10000) {
              const sum = deltas.reduce((a, b) => a + b, 0);
              const avg = sum / deltas.length;
              const sorted = [...deltas].sort((a, b) => a - b);
              const p95 = sorted[Math.floor(sorted.length * 0.95)];
              resolve({
                frames: deltas.length,
                durationMs: Math.round(now - start),
                avgFrameMs: Number(avg.toFixed(2)),
                p95FrameMs: Number(p95.toFixed(2)),
                fps: Number((1000 / avg).toFixed(1)),
              });
              return;
            }
            requestAnimationFrame(step);
          }
          requestAnimationFrame(step);
        })
    );
    console.log('Tracking 10s frame timing:', perf);

    // Expanded sheet shot
    await page.evaluate(() => window.__meshwar.setSheetExpanded(true));
    await sleep(500);
    await assertNoOverflowAndNoTextClipping(page, '04b-tracking-expanded.png');
    await page.screenshot({ path: path.join(SHOTS_DIR, '04b-tracking-expanded.png') });
    console.log('Captured 04b-tracking-expanded.png');

    // Signal lost & F3 Arrival states
    await shot('tracking-lost', '04c-tracking-lost.png');
    await shot('tracking-arrived', '04d-tracking-arrived.png');
    const arrivalBtnCount = await page.locator('#btnConfirmDelivered').count();
    if (arrivalBtnCount !== 0) throw new Error('F3 failed: #btnConfirmDelivered must not exist');
    const arrivalText = (await page.textContent('#arrivalTotal')).replace(/\s+/g, ' ').trim();
    if (!arrivalText.includes('ادفع لكريم') || !arrivalText.includes('190')) {
      throw new Error(`F3 arrival text mismatch: "${arrivalText}"`);
    }

    // Four system states
    await shot('empty', '06-empty.png');
    await shot('loading', '07-loading.png');
    await shot('error', '08-error.png');
    await shot('offline', '09-offline.png');

    await phoneCtx.close();

    // 2. Wide Desktop view (1280x900)
    const wideCtx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1,
    });
    const widePage = await wideCtx.newPage();
    attachGuards(widePage);
    await widePage.goto(`${fileUrl}?view=tracking`, { waitUntil: 'load' });
    await widePage.evaluate(() => document.fonts.ready);
    await sleep(750);
    await assertNoOverflowAndNoTextClipping(widePage, '00-desktop-switcher.png');
    await widePage.screenshot({ path: path.join(SHOTS_DIR, '00-desktop-switcher.png') });
    console.log('Captured 00-desktop-switcher.png');
    await wideCtx.close();

    // 3. Admin Dashboard at 1440x900 (F4, F5, F6, F7, F8)
    const dashCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const dashPage = await dashCtx.newPage();
    attachGuards(dashPage);
    await dashPage.goto(`${fileUrl}?view=dashboard`, { waitUntil: 'load' });
    await dashPage.evaluate(() => document.fonts.ready);
    await sleep(700);
    await assertNoOverflowAndNoTextClipping(dashPage, '05-dashboard.png');

    // F4: Verify dashboard ord-1 budget matches phone budget (120 ج.م)
    const dashOrderSummary = await dashPage.textContent('#assignSummary');
    if (!dashOrderSummary.includes('120')) {
      throw new Error(`F4 dashboard order budget mismatch: "${dashOrderSummary}"`);
    }

    // F6: Verify ranking order (free ok -> العهدة لا تكفي -> إشارة مقطوعة -> مشغول last) and assign disable rules
    const rankingCheck = await dashPage.evaluate(() => {
      const rows = [...document.querySelectorAll('#dashCourierList .courier-rank-row')];
      return rows.map((r) => ({
        name: r.querySelector('.cr-name')?.textContent.trim(),
        tag: r.querySelector('.state-tag')?.textContent.trim(),
      }));
    });
    console.log('Dashboard courier ranking:', rankingCheck);
    const lowFloatIdx = rankingCheck.findIndex((r) => r.tag === 'العهدة لا تكفي');
    const firstBusyIdx = rankingCheck.findIndex((r) => r.tag === 'مشغول');
    const lastFreeOkIdx = rankingCheck.map((r) => r.tag).lastIndexOf('متاح');
    if (lowFloatIdx === -1 || lowFloatIdx < lastFreeOkIdx) {
      throw new Error(`F6 ranking violation: lowFloatIdx=${lowFloatIdx}, lastFreeOkIdx=${lastFreeOkIdx}`);
    }
    if (firstBusyIdx === -1 || firstBusyIdx < lowFloatIdx) {
      throw new Error(`F6 busy-last violation: firstBusyIdx=${firstBusyIdx}, lowFloatIdx=${lowFloatIdx}`);
    }
    // Verify low-float courier cannot be assigned
    await dashPage.evaluate((idx) => window.__meshwar.selectDashboardCourierIndex(idx), lowFloatIdx);
    const lowFloatDisabled = await dashPage.isDisabled('#btnAssignCourier');
    if (!lowFloatDisabled) throw new Error('F6 failed: low-float courier must NOT be assignable');
    // Verify busy courier cannot be assigned
    await dashPage.evaluate((idx) => window.__meshwar.selectDashboardCourierIndex(idx), firstBusyIdx);
    const busyDisabled = await dashPage.isDisabled('#btnAssignCourier');
    if (!busyDisabled) throw new Error('F6 failed: busy courier must NOT be assignable');
    // Re-select top suitable courier and capture 05-dashboard.png
    await dashPage.evaluate(() => window.__meshwar.selectDashboardCourierIndex(0));
    await sleep(300);
    await dashPage.screenshot({ path: path.join(SHOTS_DIR, '05-dashboard.png') });
    console.log('Captured 05-dashboard.png');

    // Assign top suitable courier and capture 05b-dashboard-assigned.png
    await dashPage.click('#btnAssignCourier');
    await sleep(450);
    await assertNoOverflowAndNoTextClipping(dashPage, '05b-dashboard-assigned.png');
    await dashPage.screenshot({ path: path.join(SHOTS_DIR, '05b-dashboard-assigned.png') });
    console.log('Captured 05b-dashboard-assigned.png');
    await dashCtx.close();

    if (consoleErrors.length > 0) throw new Error(`Console errors:\n${consoleErrors.join('\n')}`);
    if (pageErrors.length > 0) throw new Error(`Page errors:\n${pageErrors.join('\n')}`);
    if (networkRequests.length > 0) throw new Error(`Unexpected network requests:\n${networkRequests.join('\n')}`);

    console.log('ALL CHECKS PASSED: 0 console errors, 0 page errors, 0 network requests, 0 overflow, 0 clipped text.');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('VERIFY FAILED:', err);
  process.exit(1);
});
