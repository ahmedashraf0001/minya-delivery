import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCKUP_DIR = path.resolve(__dirname, '..');
const HTML_PATH = path.join(MOCKUP_DIR, 'index.html');
const SHOTS_DIR = path.join(MOCKUP_DIR, 'shots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseNum(text) {
  const m = String(text || '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : NaN;
}

async function launchBrowser() {
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (_) {}
  }
  return chromium.launch({ headless: true });
}

async function assertScreenHealth(page, label, opts = {}) {
  const res = await page.evaluate((checkCourierPrimary) => {
    const docOverflow = document.documentElement.scrollWidth > window.innerWidth;
    const bodyOverflow = document.body.scrollWidth > window.innerWidth;
    const phone = document.getElementById('phoneApp');
    const phoneOverflow = phone && getComputedStyle(phone.parentElement).display !== 'none'
      ? phone.scrollWidth > phone.clientWidth
      : false;

    const isVisible = (el) => {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    // Text vertical clipping check
    const clipped = [];
    const scrollAllow = new Set([
      'page-scroll',
      'dash-list',
      'dash-center-scroll',
      'd-controls-scroll',
      'switcher',
      'sheet-body',
      'eta-roller',
    ]);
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
      if (!isVisible(el)) continue;
      const isInput = el.tagName === 'INPUT';
      const hasDirectText =
        isInput ||
        [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim().length > 0);
      if (!hasDirectText || el.clientHeight === 0) continue;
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

    // Every visible button at least 48px high
    const smallButtons = [];
    for (const btn of document.querySelectorAll('button')) {
      if (!isVisible(btn)) continue;
      const rect = btn.getBoundingClientRect();
      if (rect.height < 47.9) {
        smallButtons.push({
          id: btn.id,
          cls: btn.className,
          text: btn.textContent.trim().slice(0, 32),
          height: Number(rect.height.toFixed(1)),
        });
      }
    }

    // Courier primary actions at least 56px high
    const smallCourierPrimary = [];
    if (checkCourierPrimary) {
      for (const btn of document.querySelectorAll('.btn-courier-primary')) {
        if (!isVisible(btn)) continue;
        const rect = btn.getBoundingClientRect();
        if (rect.height < 55.9) {
          smallCourierPrimary.push({
            id: btn.id,
            text: btn.textContent.trim().slice(0, 32),
            height: Number(rect.height.toFixed(1)),
          });
        }
      }
    }

    return {
      docOverflow,
      bodyOverflow,
      phoneOverflow,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      clipped,
      smallButtons,
      smallCourierPrimary,
    };
  }, Boolean(opts.courierPrimary));

  if (res.docOverflow || res.bodyOverflow || res.phoneOverflow) {
    throw new Error(`Horizontal overflow on "${label}": ${JSON.stringify(res)}`);
  }
  if (res.clipped.length > 0) {
    throw new Error(`Text vertical clipping on "${label}": ${JSON.stringify(res.clipped, null, 2)}`);
  }
  if (res.smallButtons.length > 0) {
    throw new Error(`Buttons < 48px high on "${label}": ${JSON.stringify(res.smallButtons, null, 2)}`);
  }
  if (res.smallCourierPrimary.length > 0) {
    throw new Error(`Courier primary buttons < 56px high on "${label}": ${JSON.stringify(res.smallCourierPrimary, null, 2)}`);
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
    // ============================================================
    // 1. PHONE VIEWPORT 390x844 (ALL CUSTOMER & COURIER SCREENS)
    // ============================================================
    const phoneCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const page = await phoneCtx.newPage();
    attachGuards(page);

    const shot = async (view, filename, settleMs = 380, opts = {}) => {
      await page.evaluate((v) => window.__meshwar.navigate(v), view);
      await sleep(settleMs);
      await assertScreenHealth(page, filename, opts);
      const out = path.join(SHOTS_DIR, filename);
      await page.screenshot({ path: out });
      console.log(`Captured ${filename}`);
      return out;
    };

    await page.goto(`${fileUrl}?view=home`, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await sleep(400);

    // Existing Customer screens
    await shot('home', '01-home.png');
    const reorderText = (await page.textContent('#btnReorder')).trim();
    if (reorderText !== 'اطلب تاني') throw new Error(`Spelling mismatch: expected "اطلب تاني", got "${reorderText}"`);

    await shot('request', '02-request.png');
    const reqBudgetText = (await page.textContent('#budgetVal')).trim();

    // Send motion frames + verify FIXED text ("بنراجع طلبك", NOT nearest courier)
    const sendSteps = [0.06, 0.24, 0.44, 0.62, 0.80, 0.98];
    for (let i = 0; i < sendSteps.length; i++) {
      await page.evaluate((p) => window.__meshwar.renderSendMotionFrame(p), sendSteps[i]);
      await sleep(70);
      const fn = `motion-send-${i + 1}.png`;
      await page.screenshot({ path: path.join(SHOTS_DIR, fn) });
    }
    const sendStatusText = (await page.textContent('#sendStatusBar')).replace(/\s+/g, ' ').trim();
    if (!sendStatusText.includes('بنراجع طلبك') || sendStatusText.includes('أقرب مندوب')) {
      throw new Error(`Post-send copy fix failed: "${sendStatusText}"`);
    }
    console.log(`Verified post-send copy: "${sendStatusText}"`);

    // Price approval
    await shot('price', '03-price.png');
    const priceBudgetText = (await page.textContent('#prBudget')).trim();
    if (reqBudgetText !== priceBudgetText) {
      throw new Error(`Budget mismatch between request (${reqBudgetText}) and price (${priceBudgetText})`);
    }

    // Tracking motion frames
    const trackSteps = [
      { rf: 0.14, df: 0.18, e0: '4', e1: '4' },
      { rf: 0.42, df: 0.20, e0: '4', e1: '4' },
      { rf: 1.00, df: 0.24, e0: '4', e1: '4' },
      { rf: 1.00, df: 0.34, e0: '4', e1: '3' },
      { rf: 1.00, df: 0.44, e0: '3', e1: '3' },
      { rf: 1.00, df: 0.58, e0: '3', e1: '3' },
    ];
    for (let i = 0; i < trackSteps.length; i++) {
      const s = trackSteps[i];
      await page.evaluate(({ rf, df, e0, e1 }) => window.__meshwar.renderTrackingMotionFrame(rf, df, e0, e1), s);
      await sleep(70);
      await page.screenshot({ path: path.join(SHOTS_DIR, `motion-track-${i + 1}.png`) });
    }

    // Live tracking 3 frames 2s apart
    await page.evaluate(() => window.__meshwar.navigate('tracking'));
    await sleep(750);
    await assertScreenHealth(page, '04-tracking-t0.png');
    const t0 = await page.evaluate(() => window.__meshwar.getTrackingTelemetry());
    await page.screenshot({ path: path.join(SHOTS_DIR, '04-tracking-t0.png') });
    await sleep(2000);
    const t2 = await page.evaluate(() => window.__meshwar.getTrackingTelemetry());
    await page.screenshot({ path: path.join(SHOTS_DIR, '04-tracking-t2.png') });
    await sleep(2000);
    const t4 = await page.evaluate(() => window.__meshwar.getTrackingTelemetry());
    await page.screenshot({ path: path.join(SHOTS_DIR, '04-tracking-t4.png') });
    const moved1 = t2.distanceMeters - t0.distanceMeters;
    const moved2 = t4.distanceMeters - t2.distanceMeters;
    if (moved1 <= 5 || moved2 <= 5) throw new Error(`Insufficient tracking movement: d1=${moved1}, d2=${moved2}`);
    console.log(`Tracking movement verified: +${moved1.toFixed(1)}m, +${moved2.toFixed(1)}m`);

    // 10s average frame timing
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
              const avg = deltas.reduce((a, b) => a + b, 0) / deltas.length;
              resolve({ frames: deltas.length, avgFrameMs: Number(avg.toFixed(2)), fps: Number((1000 / avg).toFixed(1)) });
              return;
            }
            requestAnimationFrame(step);
          }
          requestAnimationFrame(step);
        })
    );
    console.log('Tracking 10s frame timing:', perf);

    await page.evaluate(() => window.__meshwar.setSheetExpanded(true));
    await sleep(450);
    await assertScreenHealth(page, '04b-tracking-expanded.png');
    await page.screenshot({ path: path.join(SHOTS_DIR, '04b-tracking-expanded.png') });

    await shot('tracking-lost', '04c-tracking-lost.png');
    await shot('tracking-arrived', '04d-tracking-arrived.png');
    await shot('empty', '06-empty.png');
    await shot('loading', '07-loading.png');
    await shot('error', '08-error.png');
    await shot('offline', '09-offline.png');

    // NEW CUSTOMER SCREENS (Items 1 - 5)
    await shot('auth', '10-auth-phone.png');
    await shot('auth-otp', '11-auth-otp.png');
    await shot('auth-otp-error', '11b-auth-otp-error.png');

    await shot('address', '12-address-inside.png');
    // Verify pin lift while moving map
    await page.evaluate(() => window.__meshwar.setAddressPinLifted(true));
    await sleep(220);
    const pinLifted = await page.evaluate(() => document.getElementById('addrCenterPin').classList.contains('is-lifted'));
    if (!pinLifted) throw new Error('Center pin did not lift while moving map');
    await page.evaluate(() => window.__meshwar.setAddressPinLifted(false));

    await shot('address-outside', '12b-address-outside.png');
    const outsideBlocked = await page.isDisabled('#btnSaveAddress');
    if (!outsideBlocked) throw new Error('Outside service area did NOT block continuing');
    console.log('Verified Item 2: center pin lifts on drag, outside service area blocks continuing');

    await shot('review', '13-review-waiting.png');
    await shot('review-question', '13b-review-question.png');

    await shot('prepay', '14-prepay.png');
    // Verify prepay math: budget + deliveryFee === prepayTotal
    const pBudget = parseNum(await page.textContent('#prepayBudgetVal'));
    const pFee = parseNum(await page.textContent('#prepayFeeVal'));
    const pTotal = parseNum(await page.textContent('#prepayTotalVal'));
    if (pBudget + pFee !== pTotal) {
      throw new Error(`Prepay sum mismatch: ${pBudget} + ${pFee} !== ${pTotal}`);
    }
    console.log(`Verified Item 4 prepay math: ${pBudget} + ${pFee} = ${pTotal} ج.م`);

    await shot('prepay-pending', '14b-prepay-pending.png');
    await shot('prepay-rejected', '14c-prepay-rejected.png');
    await shot('prepay-expired', '14d-prepay-expired.png');

    await shot('rating', '15-rating.png');
    await shot('history', '16-history.png');

    // NEW COURIER APP SCREENS (Items 6 - 11) — check >= 56px primary actions
    const cOpts = { courierPrimary: true };
    await shot('courier-off', '17-courier-off.png', 360, cOpts);
    await shot('courier-waiting', '18-courier-waiting.png', 400, cOpts);
    await shot('courier-offer', '19-courier-offer.png', 360, cOpts);
    await shot('courier-offer-decline', '19b-courier-offer-decline.png', 360, cOpts);

    await shot('courier-step-accepted', '20a-courier-go-shop.png', 400, cOpts);
    await shot('courier-step-at_source', '20b-courier-at-shop.png', 360, cOpts);
    await shot('courier-step-enter_price', '20c-courier-enter-price.png', 360, cOpts);
    await shot('courier-step-price_pending', '20d-courier-wait-approval.png', 360, cOpts);
    await shot('courier-step-bought', '20e-courier-bought-receipt.png', 360, cOpts);
    await shot('courier-step-on_the_way', '20f-courier-on-way.png', 400, cOpts);
    await shot('courier-step-arrived', '20g-courier-arrived.png', 360, cOpts);

    await shot('courier-collect-cash', '21a-courier-collect-cash.png', 360, cOpts);
    const collectDue = parseNum(await page.textContent('#cCollectDueVal'));
    const collectReceived = Number(await page.inputValue('#cCashReceivedInput'));
    const collectChange = parseNum(await page.textContent('#cCashChangeVal'));
    if (collectReceived - collectDue !== collectChange) {
      throw new Error(`Collect cash change mismatch: ${collectReceived} - ${collectDue} !== ${collectChange}`);
    }
    console.log(`Verified Item 9 cash collection math: ${collectReceived} - ${collectDue} = ${collectChange} ج.م`);

    await shot('courier-collect-prepaid', '21b-courier-collect-prepaid-paid.png', 360, cOpts);
    const prepaidPaidMsg = (await page.textContent('#cCollectDueVal')).trim();
    if (!prepaidPaidMsg.includes('مدفوع، متاخدش فلوس')) {
      throw new Error(`Prepaid exact message mismatch: "${prepaidPaidMsg}"`);
    }

    await shot('courier-collect-prepaid-diff', '21c-courier-collect-prepaid-diff.png', 360, cOpts);
    const prepaidDiffDue = parseNum(await page.textContent('#cCollectDueVal'));
    if (prepaidDiffDue !== collectDue - pTotal) {
      throw new Error(`Prepaid diff mismatch: ${prepaidDiffDue} !== ${collectDue} - ${pTotal}`);
    }

    // Item 10: Offline during step -> shows "في انتظار الإرسال" and never advances
    await shot('courier-offline', '22-courier-offline-pending.png', 360, cOpts);
    await page.evaluate(() => window.__meshwar.triggerCourierOfflineAction());
    await sleep(120);
    const pendingBoxText = (await page.textContent('#cPendingSendBox')).trim();
    const stillStepTag = (await page.textContent('#cOrderStepTag')).trim();
    if (!pendingBoxText.includes('في انتظار الإرسال') || stillStepTag !== 'في المحل') {
      throw new Error(`Item 10 offline failed: box="${pendingBoxText}", tag="${stillStepTag}"`);
    }
    console.log('Verified Item 10: offline action stays "في انتظار الإرسال" and never advances to done');

    // Item 11: End of shift math check (startFloat - spent + collected === handover)
    await shot('courier-end-shift', '23-courier-end-shift.png', 360, cOpts);
    const sStart = parseNum(await page.textContent('#shiftStartFloat'));
    const sSpent = parseNum(await page.textContent('#shiftSpent'));
    const sCollected = parseNum(await page.textContent('#shiftCollected'));
    const sHandover = parseNum(await page.textContent('#shiftHandover'));
    if (sStart - sSpent + sCollected !== sHandover) {
      throw new Error(`Item 11 shift math mismatch: ${sStart} - ${sSpent} + ${sCollected} !== ${sHandover}`);
    }
    console.log(`Verified Item 11 shift math: ${sStart} - ${sSpent} + ${sCollected} = ${sHandover} ج.م`);

    await phoneCtx.close();

    // ============================================================
    // 2. COURIER ORDER SCREEN AT 360x740 (REQUIRED SMALL VIEWPORT)
    // ============================================================
    const smallCtx = await browser.newContext({
      viewport: { width: 360, height: 740 },
      deviceScaleFactor: 2,
    });
    const smallPage = await smallCtx.newPage();
    attachGuards(smallPage);
    await smallPage.goto(`${fileUrl}?view=courier-step-accepted`, { waitUntil: 'load' });
    await smallPage.evaluate(() => document.fonts.ready);
    await sleep(400);

    const smallShot = async (view, filename) => {
      await smallPage.evaluate((v) => window.__meshwar.navigate(v), view);
      await sleep(360);
      await assertScreenHealth(smallPage, filename, { courierPrimary: true });
      await smallPage.screenshot({ path: path.join(SHOTS_DIR, filename) });
      console.log(`Captured ${filename} (360x740)`);
    };

    await smallShot('courier-step-accepted', '20a-courier-go-shop-360.png');
    await smallShot('courier-step-enter_price', '20c-courier-enter-price-360.png');
    await smallShot('courier-collect-cash', '21a-courier-collect-cash-360.png');
    await smallCtx.close();

    // ============================================================
    // 3. WIDE DESKTOP SWITCHER (1280x900)
    // ============================================================
    const wideCtx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1,
    });
    const widePage = await wideCtx.newPage();
    attachGuards(widePage);
    await widePage.goto(`${fileUrl}?view=tracking`, { waitUntil: 'load' });
    await widePage.evaluate(() => document.fonts.ready);
    await sleep(750);
    await assertScreenHealth(widePage, '00-desktop-switcher.png');
    await widePage.screenshot({ path: path.join(SHOTS_DIR, '00-desktop-switcher.png') });
    console.log('Captured 00-desktop-switcher.png');
    await wideCtx.close();

    // ============================================================
    // 4. ADMIN DASHBOARD AT 1440x900 (DISPATCH, REVIEW, TRANSFERS)
    // ============================================================
    const dashCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const dashPage = await dashCtx.newPage();
    attachGuards(dashPage);
    await dashPage.goto(`${fileUrl}?view=dashboard`, { waitUntil: 'load' });
    await dashPage.evaluate(() => document.fonts.ready);
    await sleep(700);
    await assertScreenHealth(dashPage, '05-dashboard.png');

    const dashOrderSummary = await dashPage.textContent('#assignSummary');
    if (!dashOrderSummary.includes('120')) {
      throw new Error(`Dashboard order budget mismatch: "${dashOrderSummary}"`);
    }

    // Ranking & float rules
    const rankingCheck = await dashPage.evaluate(() =>
      [...document.querySelectorAll('#dashCourierList .courier-rank-row')].map((r) => ({
        name: r.querySelector('.cr-name')?.textContent.trim(),
        tag: r.querySelector('.state-tag')?.textContent.trim(),
      }))
    );
    const lowFloatIdx = rankingCheck.findIndex((r) => r.tag === 'العهدة لا تكفي');
    const firstBusyIdx = rankingCheck.findIndex((r) => r.tag === 'مشغول');
    const lastFreeOkIdx = rankingCheck.map((r) => r.tag).lastIndexOf('متاح');
    if (lowFloatIdx === -1 || lowFloatIdx < lastFreeOkIdx || firstBusyIdx < lowFloatIdx) {
      throw new Error(`Dashboard ranking violation: ${JSON.stringify(rankingCheck)}`);
    }
    await dashPage.evaluate((idx) => window.__meshwar.selectDashboardCourierIndex(idx), lowFloatIdx);
    if (!(await dashPage.isDisabled('#btnAssignCourier'))) throw new Error('Low-float courier must NOT be assignable');
    await dashPage.evaluate((idx) => window.__meshwar.selectDashboardCourierIndex(idx), firstBusyIdx);
    if (!(await dashPage.isDisabled('#btnAssignCourier'))) throw new Error('Busy courier must NOT be assignable');
    await dashPage.evaluate(() => window.__meshwar.selectDashboardCourierIndex(0));
    await sleep(260);
    await dashPage.screenshot({ path: path.join(SHOTS_DIR, '05-dashboard.png') });
    console.log('Captured 05-dashboard.png');

    await dashPage.click('#btnAssignCourier');
    await sleep(400);
    await assertScreenHealth(dashPage, '05b-dashboard-assigned.png');
    await dashPage.screenshot({ path: path.join(SHOTS_DIR, '05b-dashboard-assigned.png') });
    console.log('Captured 05b-dashboard-assigned.png');

    // Item 12: Dashboard Review Request
    await dashPage.evaluate(() => window.__meshwar.navigate('dashboard-review'));
    await sleep(450);
    await assertScreenHealth(dashPage, '24-dashboard-review.png');
    const revBudget = parseNum(await dashPage.textContent('#dRevBudgetVal'));
    const revFee = parseNum(await dashPage.textContent('#dRevFeeVal'));
    const revExpected = parseNum(await dashPage.textContent('#dRevTotalExpected'));
    if (revBudget !== pBudget || revFee !== pFee || revBudget + revFee !== revExpected) {
      throw new Error(`Dashboard review math/sync mismatch: ${revBudget}+${revFee}=${revExpected} vs ${pBudget}+${pFee}`);
    }
    await dashPage.screenshot({ path: path.join(SHOTS_DIR, '24-dashboard-review.png') });
    console.log('Captured 24-dashboard-review.png');

    // Item 13: Dashboard Confirm Transfer (normal + duplicate flagged)
    await dashPage.evaluate(() => window.__meshwar.navigate('dashboard-transfers'));
    await sleep(400);
    await assertScreenHealth(dashPage, '25-dashboard-transfers.png');
    const trExpected = parseNum(await dashPage.textContent('#dTrExpected'));
    if (trExpected !== pTotal) {
      throw new Error(`Dashboard transfer expected (${trExpected}) !== customer prepay (${pTotal})`);
    }
    await dashPage.screenshot({ path: path.join(SHOTS_DIR, '25-dashboard-transfers.png') });
    console.log('Captured 25-dashboard-transfers.png');

    await dashPage.evaluate(() => window.__meshwar.navigate('dashboard-transfers-dup'));
    await sleep(400);
    await assertScreenHealth(dashPage, '25b-dashboard-transfers-dup.png');
    const dupShown = await dashPage.evaluate(() => document.getElementById('dTrDupBanner').classList.contains('show'));
    const dupConfirmBlocked = await dashPage.isDisabled('#btnConfirmTransfer');
    if (!dupShown || !dupConfirmBlocked) {
      throw new Error(`Item 13 duplicate reference check failed: dupShown=${dupShown}, blocked=${dupConfirmBlocked}`);
    }
    await dashPage.screenshot({ path: path.join(SHOTS_DIR, '25b-dashboard-transfers-dup.png') });
    console.log('Captured 25b-dashboard-transfers-dup.png');

    await dashCtx.close();

    if (consoleErrors.length > 0) throw new Error(`Console errors:\n${consoleErrors.join('\n')}`);
    if (pageErrors.length > 0) throw new Error(`Page errors:\n${pageErrors.join('\n')}`);
    if (networkRequests.length > 0) throw new Error(`Unexpected network requests:\n${networkRequests.join('\n')}`);

    console.log(
      'ALL CHECKS PASSED: 0 console errors, 0 page errors, 0 network requests, 0 overflow, 0 clipped text, all buttons >= 48px, courier primary >= 56px, shift & payment math verified.'
    );
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('VERIFY FAILED:', err);
  process.exit(1);
});
