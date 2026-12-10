import {
  osmData,
  graph,
  HERO_ROUTE,
  PRIMARY_ORDER,
  getOrderTotals,
  getShiftSummary,
  state,
  appHooks,
} from './state.js';
import {
  homeMap,
  addressMap,
  trackMap,
  heroCourier,
  setSheetExpanded,
  renderAuthUI,
  setAddressOutsideMode,
  setAddressPinLifted,
  syncAddressUI,
  syncReviewUI,
  syncPrepayUI,
  syncRatingUI,
  renderHistoryUI,
  focusSavedAddress,
  applySendMotionVisuals,
  computeDirectionalLookAhead,
  setTrackingMode,
  syncCustomerOrderUI,
  initCustomer,
  tickCustomer,
  resizeCustomerMaps,
} from './customer.js';
import {
  courierWaitMap,
  courierOrderMap,
  syncCourierUI,
  renderCourierOrderStep,
  initCourier,
  tickCourier,
  resizeCourierMaps,
} from './courier.js';
import {
  setDashboardTab,
  syncDashboardUI,
  initDashboard,
  tickDashboard,
  resizeDashboardMaps,
} from './dashboard.js';

const stageEl = document.getElementById('stage');

function syncAll() {
  syncCustomerOrderUI();
  syncCourierUI();
  syncDashboardUI();
}

const VALID_VIEWS = new Set([
  // Customer
  'auth',
  'auth-otp',
  'auth-otp-error',
  'address',
  'address-outside',
  'home',
  'request',
  'review',
  'review-question',
  'prepay',
  'prepay-pending',
  'prepay-rejected',
  'prepay-expired',
  'price',
  'tracking',
  'tracking-lost',
  'tracking-arrived',
  'rating',
  'history',
  'empty',
  'loading',
  'error',
  'offline',
  // Courier
  'courier-off',
  'courier-waiting',
  'courier-offer',
  'courier-offer-decline',
  'courier-step-accepted',
  'courier-step-at_source',
  'courier-step-enter_price',
  'courier-step-price_pending',
  'courier-step-bought',
  'courier-step-on_the_way',
  'courier-step-arrived',
  'courier-collect-cash',
  'courier-collect-prepaid',
  'courier-collect-prepaid-diff',
  'courier-collect-prepaid-refund',
  'courier-offline',
  'courier-end-shift',
  // Dashboard
  'dashboard',
  'dashboard-review',
  'dashboard-transfers',
  'dashboard-transfers-dup',
]);

function resolveScreenId(view) {
  if (view.startsWith('auth')) return 'screen-auth';
  if (view.startsWith('address')) return 'screen-address';
  if (view.startsWith('review')) return 'screen-review';
  if (view.startsWith('prepay')) return 'screen-prepay';
  if (view.startsWith('tracking')) return 'screen-tracking';
  if (view.startsWith('courier-offer')) return 'screen-courier-offer';
  if (view.startsWith('courier-step-') || view.startsWith('courier-collect-') || view === 'courier-offline') {
    return 'screen-courier-order';
  }
  return `screen-${view}`;
}

function navigate(view) {
  if (!VALID_VIEWS.has(view)) view = 'home';
  state.view = view;
  const isDash = view.startsWith('dashboard');
  stageEl.classList.toggle('is-dashboard', isDash);

  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nav === view);
  });

  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  if (!isDash) {
    const el = document.getElementById(resolveScreenId(view));
    if (el) el.classList.add('active');
  }

  if (view !== 'request') {
    state.sendAnimActive = false;
    state.sendAnimFrozen = false;
    document.getElementById('sendStage').classList.remove('active');
  }

  // Activate view-specific states
  if (view === 'auth') {
    renderAuthUI('phone');
  } else if (view === 'auth-otp') {
    renderAuthUI('otp');
  } else if (view === 'auth-otp-error') {
    renderAuthUI('otp-error');
  } else if (view === 'address') {
    addressMap.resize();
    setAddressPinLifted(false);
    setAddressOutsideMode(false, true);
  } else if (view === 'address-outside') {
    addressMap.resize();
    setAddressPinLifted(false);
    setAddressOutsideMode(true, true);
  } else if (view === 'home') {
    homeMap.resize();
    focusSavedAddress(state.selectedAddress, true);
  } else if (view === 'review') {
    PRIMARY_ORDER.needsClarification = false;
    syncReviewUI();
  } else if (view === 'review-question') {
    PRIMARY_ORDER.needsClarification = true;
    PRIMARY_ORDER.clarificationAnswer = '';
    syncReviewUI();
  } else if (view === 'prepay') {
    state.prepayMode = 'unpaid';
    syncPrepayUI();
  } else if (view === 'prepay-pending') {
    state.prepayMode = 'pending';
    syncPrepayUI();
  } else if (view === 'prepay-rejected') {
    state.prepayMode = 'rejected';
    syncPrepayUI();
  } else if (view === 'prepay-expired') {
    state.prepayMode = 'expired';
    syncPrepayUI();
  } else if (view === 'price') {
    syncCustomerOrderUI();
  } else if (view === 'tracking') {
    syncCustomerOrderUI();
    setTrackingMode('live', true);
    trackMap.resize();
  } else if (view === 'tracking-lost') {
    syncCustomerOrderUI();
    setTrackingMode('lost', true);
    trackMap.resize();
  } else if (view === 'tracking-arrived') {
    syncCustomerOrderUI();
    setTrackingMode('arrived', true);
    trackMap.resize();
  } else if (view === 'rating') {
    document.getElementById('ratingDoneBanner').classList.remove('show');
    syncRatingUI();
  } else if (view === 'history') {
    if (!state.historyOpenId) state.historyOpenId = 'hist-1';
    renderHistoryUI();
  } else if (view === 'courier-off') {
    syncCourierUI();
  } else if (view === 'courier-waiting') {
    courierWaitMap.resize();
    syncCourierUI();
  } else if (view === 'courier-offer') {
    state.courierOfferDeclining = false;
    state.courierOfferSec = 38;
    syncCourierUI();
  } else if (view === 'courier-offer-decline') {
    state.courierOfferDeclining = true;
    state.courierOfferSec = 34;
    syncCourierUI();
  } else if (view.startsWith('courier-step-')) {
    state.courierOffline = false;
    state.courierPendingAction = false;
    state.courierStep = view.replace('courier-step-', '');
    courierOrderMap.resize();
    syncCourierUI();
  } else if (view === 'courier-collect-cash') {
    state.courierOffline = false;
    state.courierPendingAction = false;
    state.courierStep = 'collect';
    state.courierCollectMode = 'cash';
    state.courierCashReceived = 200;
    syncCourierUI();
  } else if (view === 'courier-collect-prepaid') {
    state.courierOffline = false;
    state.courierPendingAction = false;
    state.courierStep = 'collect';
    state.courierCollectMode = 'prepaid-exact';
    syncCourierUI();
  } else if (view === 'courier-collect-prepaid-diff') {
    state.courierOffline = false;
    state.courierPendingAction = false;
    state.courierStep = 'collect';
    state.courierCollectMode = 'prepaid-extra';
    state.courierCashReceived = 50;
    syncCourierUI();
  } else if (view === 'courier-collect-prepaid-refund') {
    state.courierOffline = false;
    state.courierPendingAction = false;
    state.courierStep = 'collect';
    state.courierCollectMode = 'prepaid-refund';
    syncCourierUI();
  } else if (view === 'courier-offline') {
    state.courierStep = 'at_source';
    state.courierOffline = true;
    state.courierPendingAction = true;
    syncCourierUI();
  } else if (view === 'courier-end-shift') {
    state.courierShiftEnded = false;
    syncCourierUI();
  } else if (view === 'dashboard') {
    setDashboardTab('dispatch');
  } else if (view === 'dashboard-review') {
    state.reviewOrderId = PRIMARY_ORDER.id;
    state.reviewRejecting = false;
    setDashboardTab('review');
  } else if (view === 'dashboard-transfers') {
    state.selectedTransferId = 'tr-1';
    state.transferRejecting = false;
    setDashboardTab('transfers');
  } else if (view === 'dashboard-transfers-dup') {
    state.selectedTransferId = 'tr-2';
    state.transferRejecting = false;
    setDashboardTab('transfers');
  }

  try {
    const url = new URL(window.location.href);
    url.searchParams.set('view', view);
    window.history.replaceState(null, '', url.toString());
  } catch (_) {}
}

document.querySelectorAll('[data-nav]').forEach((btn) => {
  btn.addEventListener('click', () => navigate(btn.dataset.nav));
});

appHooks.navigate = navigate;
appHooks.syncAll = syncAll;

initCustomer();
initCourier();
initDashboard();
syncAll();

// ============================================================
// MAIN 60FPS ANIMATION LOOP
// ============================================================

let lastFrameTs = performance.now();
let pulseTime = 0;

function tick(now) {
  const dtMs = Math.min(50, Math.max(1, now - lastFrameTs));
  lastFrameTs = now;
  const dtSec = dtMs / 1000;
  pulseTime = (pulseTime + dtSec * 0.55) % 1;

  if (state.view.startsWith('dashboard')) {
    tickDashboard(dtMs, pulseTime);
  } else if (state.view.startsWith('courier-')) {
    tickCourier(dtMs, pulseTime);
  } else {
    tickCustomer(now, dtMs, dtSec, pulseTime);
  }

  requestAnimationFrame(tick);
}

window.addEventListener('resize', () => {
  resizeCustomerMaps();
  resizeCourierMaps();
  resizeDashboardMaps();
});

// ============================================================
// VERIFICATION HOOKS FOR shots.mjs
// ============================================================

window.__meshwar = {
  navigate,
  setSheetExpanded,
  setAddressPinLifted: (lifted) => {
    setAddressPinLifted(lifted);
    syncAddressUI();
  },
  getStats: () => osmData.stats,
  getPrimaryOrder: () => ({ ...PRIMARY_ORDER, totals: getOrderTotals(PRIMARY_ORDER) }),
  getShiftSummary: () => getShiftSummary(),
  getTrackingTelemetry: () => {
    const sc = trackMap.worldToScreen(heroCourier.x, heroCourier.y);
    return {
      mode: state.trackMode,
      distanceMeters: Math.round(heroCourier.distance * 10) / 10,
      totalMeters: Math.round(HERO_ROUTE.totalMeters * 10) / 10,
      worldX: Math.round(heroCourier.x * 10) / 10,
      worldY: Math.round(heroCourier.y * 10) / 10,
      screenX: Math.round(sc.x * 10) / 10,
      screenY: Math.round(sc.y * 10) / 10,
      angleDeg: Math.round((heroCourier.angle * 180) / Math.PI),
    };
  },
  renderSendMotionFrame: (p) => {
    navigate('request');
    document.getElementById('sendTicketBudget').innerHTML = `<bdi dir="ltr">${PRIMARY_ORDER.budget}</bdi> ج.م`;
    document.getElementById('sendTicketText').textContent = PRIMARY_ORDER.shortItems;
    document.getElementById('sendTicketShop').textContent = `${PRIMARY_ORDER.shopName} ← البيت (${PRIMARY_ORDER.street})`;
    state.sendAnimActive = true;
    state.sendAnimFrozen = true;
    state.sendAnimProgress = p;
    applySendMotionVisuals(p);
  },
  renderTrackingMotionFrame: (routeFrac, distFrac, etaFrom, etaTo) => {
    if (state.view !== 'tracking') navigate('tracking');
    state.trackMode = 'live';
    state.trackFrozen = true;
    state.trackFrozenDrawFrac = routeFrac;
    heroCourier.setProgress(HERO_ROUTE.totalMeters * distFrac, graph);
    const la = computeDirectionalLookAhead(heroCourier);
    trackMap.setTarget(la.x, la.y, 1.05, true);
    const remM = Math.max(0, Math.round(HERO_ROUTE.totalMeters - heroCourier.distance));
    document.getElementById('distText').textContent = `${remM} م`;
    const roller = document.getElementById('etaRoller');
    clearTimeout(roller._cleanTimer);
    document.getElementById('etaUnit').textContent = 'د';
    if (etaFrom !== etaTo) {
      roller.innerHTML = `<span class="eta-digit" style="position:absolute;inset:0;transform:translateY(-48%);opacity:0.45;">${etaFrom}</span><span class="eta-digit" style="transform:translateY(42%);opacity:0.9;">${etaTo}</span>`;
    } else {
      roller.innerHTML = `<span class="eta-digit">${etaTo}</span>`;
    }
    roller.dataset.val = String(etaTo);
    state.lastEtaMin = Number(etaTo);
  },
  selectDashboardCourierIndex: (idx) => {
    const rows = document.querySelectorAll('#dashCourierList .courier-rank-row');
    if (rows[idx]) rows[idx].click();
  },
  triggerCourierOfflineAction: () => {
    state.courierOffline = true;
    state.courierPendingAction = false;
    renderCourierOrderStep();
    document.getElementById('btnCourierPrimary').click();
  },
};

const params = new URLSearchParams(window.location.search);
const initialView = params.get('view') || 'home';
navigate(VALID_VIEWS.has(initialView) ? initialView : 'home');
requestAnimationFrame(tick);
