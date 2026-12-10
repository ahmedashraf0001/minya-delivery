// Minya Delivery v4 — Calm Minimalist Prototype
// 4 screens: Home, Live Tracking (collapsed/expanded), Courier Offer, Dashboard (single swapping column).
import * as maplibregl from 'maplibre-gl';
import { resolveTheme, mixHex, hexAlpha } from '../../v3/kit/src/palettes.js';
import { createCalmMap } from './v4-map.js';

function decodeBase64ToUint8Array(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function setupOfflineMapLibre(glyphsJson) {
  const workerEl = document.getElementById('maplibre-worker-src');
  if (workerEl && workerEl.textContent) {
    const blob = new Blob([workerEl.textContent], { type: 'application/javascript' });
    maplibregl.setWorkerUrl(URL.createObjectURL(blob));
  }
  const emptyPbf = new Uint8Array(0);
  maplibregl.addProtocol('localglyphs', async (params) => {
    const raw = params.url.replace(/^localglyphs:\/\//, '');
    const slash = raw.lastIndexOf('/');
    const stackName = decodeURIComponent(raw.slice(0, slash));
    const rangeName = raw.slice(slash + 1).replace(/\.pbf$/, '');
    const stack = glyphsJson[stackName] || glyphsJson['Alexandria Regular'];
    const b64 = stack && stack[rangeName];
    if (!b64) return { data: emptyPbf.buffer };
    return { data: decodeBase64ToUint8Array(b64).buffer };
  });
}

function applyCalmTokens(mode) {
  const th = resolveTheme('nile', mode);
  const p = th.tokens;
  const n = th.neutrals;
  const isNight = mode === 'night';
  const root = document.documentElement;
  root.dataset.mode = mode;

  const nightSurface = mixHex(p.deep, n.black, 0.44);
  const nightField = mixHex(p.deep, p.support, 0.14);

  const vars = {
    '--shell-bg': isNight ? mixHex(p.deep, n.black, 0.68) : mixHex(p.surface, p.ground, 0.72),
    '--surface': isNight ? nightSurface : p.surface,
    '--field-bg': isNight ? nightField : mixHex(p.surface, p.ground, 0.55),
    '--map-bg': isNight ? mixHex(p.deep, n.black, 0.56) : mixHex(p.surface, p.ground, 0.42),
    '--text': isNight ? p.ground : p.deep,
    '--text-muted': isNight ? mixHex(p.ground, p.deep, 0.24) : mixHex(p.deep, p.surface, 0.26),
    '--courier-muted': isNight ? mixHex(p.ground, p.deep, 0.12) : mixHex(p.deep, p.surface, 0.14),
    '--primary-bg': isNight ? p.ground : p.deep,
    '--primary-text': isNight ? p.deep : p.surface,
    '--live': p.brand, // #FFC21A
    '--hairline': isNight ? hexAlpha(p.ground, 0.14) : hexAlpha(p.deep, 0.12),
    '--hairline-strong': isNight ? hexAlpha(p.ground, 0.28) : hexAlpha(p.deep, 0.24),
    '--courier-error': isNight ? mixHex(p.error, p.surface, 0.66) : mixHex(p.error, n.black, 0.28),
    '--hold-sheen': isNight ? hexAlpha(p.deep, 0.16) : hexAlpha(p.surface, 0.20),
    '--countdown-edge': isNight ? hexAlpha(p.deep, 0.25) : hexAlpha(p.deep, 0.0),
    '--sheet-shadow': isNight ? `0 -8px 28px ${hexAlpha(n.black, 0.46)}` : `0 -8px 24px ${hexAlpha(p.deep, 0.08)}`,
    '--attr-bg': th.map.attrBg,
    '--attr-text': th.map.attrText,
  };

  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
}

function boot() {
  setupOfflineMapLibre(window.__APP_GLYPHS__);

  const state = {
    screen: 'home', // 'home' | 'tracking' | 'offer' | 'dashboard'
    mode: 'day', // 'day' | 'night'
    trackExpanded: false,
    trackView: 'follow', // 'follow' | 'overview'
    offerSec: 38,
    offerAccepted: false,
    offerDeclined: false,
    dashView: 'assign', // 'orders' | 'assign'
    dashOrderId: 'ord-1',
    dashCourierId: 'kareem',
    assignedOrders: {},
    uiState: 'normal', // 'normal' | 'loading' | 'empty' | 'error' | 'offline'
  };

  applyCalmTokens(state.mode);

  const calmMap = createCalmMap({
    maplibregl,
    osmData: window.__APP_OSM__,
    atlasIndex: window.__APP_ATLAS_INDEX__,
    mode: state.mode,
  });

  // DOM refs
  const shell = document.getElementById('proto-shell');
  const screens = {
    home: document.getElementById('screen-home'),
    tracking: document.getElementById('screen-tracking'),
    offer: document.getElementById('screen-offer'),
  };

  const homeInput = document.getElementById('home-input');
  const homeFeedback = document.getElementById('home-feedback');
  const btnHomeSend = document.getElementById('btn-home-send');
  const btnHomeReorder = document.getElementById('btn-home-reorder');
  const homeCatBtns = [...document.querySelectorAll('.home-cat-word')];

  const trackMapSlot = document.getElementById('track-map-slot');
  const btnTrackCam = document.getElementById('btn-track-cam');
  const btnSheetToggle = document.getElementById('btn-sheet-toggle');
  const trackDetails = document.getElementById('track-details');
  const btnTrackCall = document.getElementById('btn-track-call');

  const offerMapSlot = document.getElementById('offer-map-slot');
  const btnOfferAccept = document.getElementById('btn-offer-accept');
  const btnOfferDecline = document.getElementById('btn-offer-decline');
  const offerCountdownLine = document.getElementById('offer-countdown-line');
  const offerHoldFill = document.getElementById('offer-hold-fill');
  const offerAcceptLabel = document.getElementById('offer-accept-label');
  const offerSecEl = document.getElementById('offer-sec');

  const dashMapSlot = document.getElementById('dash-map-slot');
  const dashViewOrders = document.getElementById('dash-view-orders');
  const dashViewAssign = document.getElementById('dash-view-assign');
  const dashOrdersList = document.getElementById('dash-orders-list');
  const dashCouriersList = document.getElementById('dash-couriers-list');
  const dashSelName = document.getElementById('dash-sel-name');
  const dashSelWait = document.getElementById('dash-sel-wait');
  const dashSelPlace = document.getElementById('dash-sel-place');
  const btnDashBack = document.getElementById('btn-dash-back');
  const btnDashAssign = document.getElementById('btn-dash-assign');

  const stateOverlay = document.getElementById('state-overlay');
  const dashStateOverlay = document.getElementById('dash-state-overlay');

  // ---------- 1. HOME ----------
  homeCatBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const wasActive = btn.classList.contains('is-active');
      homeCatBtns.forEach((b) => b.classList.remove('is-active'));
      if (!wasActive) {
        btn.classList.add('is-active');
        homeInput.value = btn.dataset.sample || '';
      }
      homeFeedback.classList.remove('is-visible');
    });
  });

  btnHomeReorder.addEventListener('click', () => {
    homeCatBtns.forEach((b) => b.classList.remove('is-active'));
    homeInput.value = 'عيش بلدي وجبنة قديمة';
    homeInput.focus();
    homeFeedback.classList.remove('is-visible');
  });

  btnHomeSend.addEventListener('click', () => {
    const val = homeInput.value.trim();
    if (!val) {
      homeFeedback.textContent = 'اكتب طلبك الأول عشان نراجعه';
      homeFeedback.classList.add('is-visible');
      homeInput.focus();
      return;
    }
    homeFeedback.textContent = 'بنراجع طلبك، وهنكلمك لو في حاجة مش واضحة';
    homeFeedback.classList.add('is-visible');
  });

  // ---------- 2. TRACKING ----------
  function getTrackingSafePad(expanded) {
    return { top: 64, bottom: expanded ? 430 : 216, left: 24, right: 24 };
  }

  function setTrackExpanded(expanded, easeMs = 240) {
    state.trackExpanded = !!expanded;
    trackDetails.classList.toggle('is-collapsed', !state.trackExpanded);
    btnSheetToggle.setAttribute('aria-expanded', String(state.trackExpanded));
    if (state.screen === 'tracking') {
      calmMap.setTrackingSafePad(getTrackingSafePad(state.trackExpanded), easeMs);
    }
  }

  function setTrackView(view, easeMs = 260) {
    state.trackView = view === 'overview' ? 'overview' : 'follow';
    btnTrackCam.textContent = state.trackView === 'overview' ? 'متابعة' : 'نظرة عامة';
    if (state.screen === 'tracking') {
      calmMap.setTrackingView(state.trackView, easeMs);
    }
  }

  btnSheetToggle.addEventListener('click', () => setTrackExpanded(!state.trackExpanded, 240));
  btnTrackCam.addEventListener('click', () => setTrackView(state.trackView === 'follow' ? 'overview' : 'follow', 260));
  btnTrackCall.addEventListener('click', () => {
    btnTrackCall.textContent = 'جاري الاتصال بكريم...';
    setTimeout(() => {
      btnTrackCall.textContent = 'اتصل بكريم';
    }, 1400);
  });

  // ---------- 3. COURIER OFFER (thin countdown line + tap-with-short-hold accept) ----------
  const OFFER_TOTAL_SEC = 40;
  const HOLD_DURATION_MS = 520;
  let holdRaf = 0;
  let holdStart = 0;
  let offerInterval = 0;

  function renderOfferTimer() {
    const frac = Math.max(0, Math.min(1, state.offerSec / OFFER_TOTAL_SEC));
    offerCountdownLine.style.width = `${(frac * 100).toFixed(1)}%`;
    offerSecEl.textContent = state.offerAccepted ? 'تم' : `${state.offerSec} ث`;
  }

  function startOfferTimer() {
    clearInterval(offerInterval);
    offerInterval = setInterval(() => {
      if (state.screen !== 'offer' || state.offerAccepted || state.offerDeclined) return;
      state.offerSec = state.offerSec > 1 ? state.offerSec - 1 : OFFER_TOTAL_SEC;
      renderOfferTimer();
    }, 1000);
  }

  function cancelHold() {
    if (holdRaf) cancelAnimationFrame(holdRaf);
    holdRaf = 0;
    if (!state.offerAccepted) {
      offerHoldFill.style.transition = 'transform 180ms var(--ease)';
      offerHoldFill.style.transform = 'scaleX(0)';
    }
  }

  function beginHold() {
    if (state.offerAccepted || state.offerDeclined) return;
    holdStart = performance.now();
    offerHoldFill.style.transition = 'none';
    const step = (now) => {
      const p = Math.min(1, (now - holdStart) / HOLD_DURATION_MS);
      offerHoldFill.style.transform = `scaleX(${p.toFixed(3)})`;
      if (p >= 1) {
        state.offerAccepted = true;
        offerAcceptLabel.textContent = 'تم قبول المشوار';
        offerCountdownLine.style.width = '100%';
        offerSecEl.textContent = 'تم';
        holdRaf = 0;
        return;
      }
      holdRaf = requestAnimationFrame(step);
    };
    holdRaf = requestAnimationFrame(step);
  }

  btnOfferAccept.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    beginHold();
  });
  window.addEventListener('pointerup', cancelHold);
  window.addEventListener('pointercancel', cancelHold);
  btnOfferAccept.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault();
      beginHold();
    }
  });
  btnOfferAccept.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'Enter') cancelHold();
  });

  btnOfferDecline.addEventListener('click', () => {
    state.offerDeclined = true;
    state.offerAccepted = false;
    cancelHold();
    offerAcceptLabel.textContent = 'تم رفض المشوار';
    offerSecEl.textContent = '';
    offerCountdownLine.style.width = '0%';
  });

  renderOfferTimer();
  startOfferTimer();

  // ---------- 4. DASHBOARD (Single column: orders <-> 3 best couriers) ----------
  function renderDashOrders() {
    dashOrdersList.innerHTML = '';
    for (const ord of calmMap.orders) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dash-row';
      if (ord.id === state.dashOrderId) btn.classList.add('is-selected');

      const assigned = state.assignedOrders[ord.id];
      const subText = assigned
        ? `${ord.place} · تم الإرسال ل${assigned}`
        : `${ord.place} · ${ord.budget}`;

      btn.innerHTML =
        `<span class="dash-row-main">` +
          `<span class="dash-row-name">${ord.name}</span>` +
          `<span class="dash-row-sub num">${subText}</span>` +
        `</span>` +
        `<span class="dash-row-metric num">${ord.wait}</span>`;

      btn.addEventListener('mouseenter', () => {
        const best = calmMap.getCouriersForOrder(ord.id)[0];
        calmMap.setDashboardSelection(ord.id, best.id, 240);
      });
      btn.addEventListener('click', () => {
        state.dashOrderId = ord.id;
        const best = calmMap.getCouriersForOrder(ord.id)[0];
        state.dashCourierId = best.id;
        setDashView('assign');
      });
      dashOrdersList.appendChild(btn);
    }
  }

  function renderDashAssign() {
    const ord = calmMap.orders.find((o) => o.id === state.dashOrderId) || calmMap.orders[0];
    const couriers = calmMap.getCouriersForOrder(ord.id);
    if (!couriers.some((c) => c.id === state.dashCourierId)) {
      state.dashCourierId = couriers[0].id;
    }

    dashSelName.textContent = ord.name;
    dashSelWait.textContent = ord.wait;
    dashSelPlace.textContent = `${ord.place} · ${ord.budget}`;

    dashCouriersList.innerHTML = '';
    for (const c of couriers) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dash-row';
      const selected = c.id === state.dashCourierId;
      if (selected) btn.classList.add('is-selected');

      btn.innerHTML =
        `<span class="dash-row-main">` +
          `<span class="dash-row-name">${c.name}</span>` +
          `<span class="dash-row-sub num">عهدة ${c.cash}</span>` +
        `</span>` +
        `<span class="dash-row-metric ${selected ? 'dash-row-metric-hero' : ''} num">${c.distM} م</span>`;

      btn.addEventListener('mouseenter', () => {
        calmMap.setDashboardSelection(ord.id, c.id, 220);
      });
      btn.addEventListener('click', () => {
        state.dashCourierId = c.id;
        renderDashAssign();
        calmMap.setDashboardSelection(ord.id, c.id, 220);
      });
      dashCouriersList.appendChild(btn);
    }

    const active = couriers.find((c) => c.id === state.dashCourierId) || couriers[0];
    const already = state.assignedOrders[ord.id];
    btnDashAssign.textContent = already === active.name
      ? `تم الإرسال ل${active.name}`
      : `ابعت الطلب ل${active.name}`;
  }

  function setDashView(view) {
    state.dashView = view === 'orders' ? 'orders' : 'assign';
    dashViewOrders.classList.toggle('is-active', state.dashView === 'orders');
    dashViewAssign.classList.toggle('is-active', state.dashView === 'assign');
    renderDashOrders();
    renderDashAssign();
    if (state.screen === 'dashboard') {
      calmMap.setDashboardSelection(state.dashOrderId, state.dashCourierId, 240);
    }
  }

  btnDashBack.addEventListener('click', () => setDashView('orders'));
  btnDashAssign.addEventListener('click', () => {
    const ord = calmMap.orders.find((o) => o.id === state.dashOrderId) || calmMap.orders[0];
    const couriers = calmMap.getCouriersForOrder(ord.id);
    const active = couriers.find((c) => c.id === state.dashCourierId) || couriers[0];
    state.assignedOrders[ord.id] = active.name;
    renderDashOrders();
    renderDashAssign();
  });

  // ---------- Programmatic Screen States (Loading / Empty / Error / Offline) ----------
  function setUiState(nextState) {
    state.uiState = nextState || 'normal';
    const target = state.screen === 'dashboard' ? dashStateOverlay : stateOverlay;
    stateOverlay.classList.remove('is-visible');
    dashStateOverlay.classList.remove('is-visible');
    if (state.uiState === 'normal') return;

    const copy = {
      loading: `<div class="state-skel w-60"></div><div class="state-skel w-100"></div><div class="state-skel w-60"></div>`,
      empty: `<h2 class="state-title">مفيش طلبات دلوقتي</h2><p class="state-msg">أول ما يوصل طلب جديد هيظهر هنا على طول.</p>`,
      error: `<h2 class="state-title">حصلت مشكلة في تحميل البيانات</h2><p class="state-msg">مفيش أي فلوس اتخصمت. جرّب تاني كمان لحظة.</p><button type="button" class="btn-primary" id="btn-retry-state">حاول تاني</button>`,
      offline: `<h2 class="state-title">مفيش اتصال بالإنترنت</h2><p class="state-msg">أول ما الشبكة ترجع، البيانات هتتحدث لوحدها.</p>`,
    };
    target.innerHTML = copy[state.uiState] || '';
    target.classList.add('is-visible');
    const retry = target.querySelector('#btn-retry-state');
    if (retry) retry.addEventListener('click', () => setUiState('normal'));
  }

  // ---------- Screen & Mode Switching ----------
  function setScreen(nextScreen) {
    const id = ['home', 'tracking', 'offer', 'dashboard'].includes(nextScreen) ? nextScreen : 'home';
    state.screen = id;
    const isDash = id === 'dashboard';
    shell.classList.toggle('is-dashboard', isDash);

    for (const [k, el] of Object.entries(screens)) {
      el.classList.toggle('is-active', k === id);
    }

    document.querySelectorAll('[data-goto]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.goto === id);
    });

    if (id === 'home') {
      calmMap.park();
    } else if (id === 'tracking') {
      calmMap.mountInto(trackMapSlot, 'tracking', { safePad: getTrackingSafePad(state.trackExpanded), play: true });
      calmMap.setTrackingView(state.trackView, 0);
    } else if (id === 'offer') {
      calmMap.mountInto(offerMapSlot, 'offer');
    } else if (id === 'dashboard') {
      renderDashOrders();
      renderDashAssign();
      calmMap.mountInto(dashMapSlot, 'dashboard');
      calmMap.setDashboardSelection(state.dashOrderId, state.dashCourierId, 0);
    }

    setUiState(state.uiState);
  }

  function setMode(nextMode) {
    state.mode = nextMode === 'night' ? 'night' : 'day';
    applyCalmTokens(state.mode);
    calmMap.setMode(state.mode);
    document.querySelectorAll('[data-mode]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.mode === state.mode);
    });
  }

  document.querySelectorAll('[data-goto]').forEach((b) => {
    b.addEventListener('click', () => setScreen(b.dataset.goto));
  });
  document.querySelectorAll('[data-mode]').forEach((b) => {
    b.addEventListener('click', () => setMode(b.dataset.mode));
  });

  window.addEventListener('resize', () => calmMap.resize());

  // Initial state
  renderDashOrders();
  renderDashAssign();
  setScreen('home');

  // Verification API (zero visible demo chrome)
  window.__V4_API__ = {
    setScreen,
    setMode,
    setTrackExpanded: (v) => setTrackExpanded(v, 0),
    setTrackView: (v) => setTrackView(v, 0),
    setTrackPlaying: (v) => calmMap.setTrackingPlaying(v),
    seekTrack: (frac) => calmMap.seekTrackingFraction(frac),
    setDashView,
    setUiState,
    waitMapReady: () => calmMap.waitReady(),
    getMapMetrics: () => calmMap.getMetrics(),
  };
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
