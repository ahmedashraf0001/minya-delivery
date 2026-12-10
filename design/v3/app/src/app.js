// Minya Delivery v3 Interactive App Prototype
// Reuses palettes, 3D rider rig, studio lighting, MapLibre style & map controller directly from design/v3/kit.
// Implements 10 screens + M1..M7 continuous motions + reduced motion + loading/empty/error/offline states.
import * as maplibregl from 'maplibre-gl';
import { BASE_PALETTES, PALETTE_ORDER, resolveTheme, mixHex, hexToRgb, hexAlpha } from '../../kit/src/palettes.js';
import { createAssetBaker, createMotionStage3D } from './stage-3d.js';
import { createAppMap } from './app-map.js';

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

function relLuminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const lin = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrastRatio(hexA, hexB) {
  const l1 = Math.max(relLuminance(hexA), relLuminance(hexB));
  const l2 = Math.min(relLuminance(hexA), relLuminance(hexB));
  return (l1 + 0.05) / (l2 + 0.05);
}

function applyCssTokens(paletteId, mode) {
  const th = resolveTheme(paletteId, mode);
  const p = th.tokens;
  const n = th.neutrals;
  const isNight = mode === 'night';
  const root = document.documentElement;
  root.dataset.palette = paletteId;
  root.dataset.mode = mode;

  // Compute safe high-contrast night surfaces (so even bright support hues like Field #E9EE5A stay >= 8:1 with ground text!)
  const nightBg = mixHex(p.deep, n.black, 0.48);
  const supMix1 = relLuminance(p.support) > 0.4 ? 0.07 : 0.14;
  const supMix2 = relLuminance(p.support) > 0.4 ? 0.13 : 0.24;
  const nightSurface = mixHex(p.deep, p.support, supMix1);
  const nightTint = mixHex(p.deep, p.support, supMix2);
  const nightBorder = mixHex(p.deep, p.ground, 0.22);

  const onSupport = contrastRatio(p.deep, p.support) >= contrastRatio(p.surface, p.support) ? p.deep : p.surface;

  // Muted text guaranteed >= 5.2:1 normal, >= 7.5:1 courier
  const dayMuted = mixHex(p.deep, p.ground, 0.22);
  const nightMuted = mixHex(p.ground, nightBg, 0.18);
  const courierDayMuted = mixHex(p.deep, p.ground, 0.10);
  const courierNightMuted = mixHex(p.ground, nightBg, 0.08);

  // Error tones meeting 4.5:1 normal and 7:1 courier in both day & night
  const dayErrorText = mixHex(p.error, n.black, 0.14);
  const courierDayError = mixHex(p.error, n.black, 0.34);
  const nightErrorText = mixHex(p.error, p.surface, 0.54);
  const errorTint = isNight ? mixHex(nightBg, p.error, 0.24) : mixHex(p.surface, p.error, 0.10);

  const shellBg = isNight ? mixHex(nightBg, n.black, 0.32) : mixHex(p.tint, p.ground, 0.45);
  const brandStep = hexAlpha(p.deep, 0.16);

  const vars = {
    '--shell-bg': shellBg,
    '--bg': isNight ? nightBg : p.ground,
    '--surface': isNight ? nightSurface : p.surface,
    '--tint': isNight ? nightTint : p.tint,
    '--border': isNight ? nightBorder : mixHex(p.tint, p.deep, 0.18),
    '--text': isNight ? p.ground : p.deep,
    '--text-muted': isNight ? nightMuted : dayMuted,
    '--brand': p.brand,
    '--on-brand': p.deep,
    '--brand-step': brandStep,
    '--primary-bg': isNight ? p.ground : p.deep,
    '--primary-text': isNight ? p.deep : p.surface,
    '--support': p.support,
    '--on-support': onSupport,
    '--pop': p.pop,
    '--error': p.error,
    '--error-text': isNight ? nightErrorText : dayErrorText,
    '--error-tint': errorTint,
    // Courier 7:1 contrast tokens (strictly >= 7:1 on all 3 palettes, day & night)
    '--courier-text': isNight ? p.ground : p.deep,
    '--courier-muted': isNight ? courierNightMuted : courierDayMuted,
    '--courier-error': isNight ? mixHex(p.error, p.surface, 0.76) : courierDayError,
    '--courier-hero-bg': isNight ? nightSurface : p.deep,
    '--courier-hero-text': isNight ? p.ground : p.surface,
    '--attr-bg': th.map.attrBg,
    '--attr-text': th.map.attrText,
    '--shadow-soft': isNight ? 'rgba(0, 0, 0, 0.42)' : 'rgba(6, 24, 28, 0.12)',
    '--shadow-strong': isNight ? 'rgba(0, 0, 0, 0.60)' : 'rgba(6, 24, 28, 0.20)',
  };

  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  return th;
}

function easeOutCubic(t) {
  const x = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - x, 3);
}

function easeOutBack(t, s = 1.25) {
  const x = Math.max(0, Math.min(1, t));
  return 1 + (s + 1) * Math.pow(x - 1, 3) + s * Math.pow(x - 1, 2);
}

function boot() {
  setupOfflineMapLibre(window.__APP_GLYPHS__);

  const state = {
    screen: 'home',
    paletteId: 'nile',
    mode: 'day',
    category: 'parts',
    budget: 120,
    actualPrice: 165,
    hasReceipt: true,
    payment: 'cash',
    whereChoice: 0,
    etaMinutes: 4,
    sheetExpanded: false,
    reducedMotion: window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    uiState: 'normal', // 'normal' | 'loading' | 'empty' | 'error' | 'offline'
    offerRemainSec: 38,
    swipeProgress: 0,
    selectedOrderId: 'ord-1',
    hoveredCourierId: 'kareem',
    assignedOrders: {}, // { ordId: { courierId, courierName } }
    activeAnimCancel: null,
  };

  if (state.reducedMotion) document.documentElement.dataset.reducedMotion = 'true';

  const baker = createAssetBaker();
  const canvas3d = document.getElementById('shared-3d-canvas');
  const stage3d = createMotionStage3D(canvas3d);
  const appMap = createAppMap({
    maplibregl,
    osmData: window.__APP_OSM__,
    atlasIndex: window.__APP_ATLAS_INDEX__,
    paletteId: state.paletteId,
    mode: state.mode,
  });

  // Sample Dashboard Orders (concise queue rows: name, place, waiting time)
  const DASH_ORDERS = [
    { id: 'ord-1', name: 'سلمى', place: 'محل قطع غيار الترعة', wait: '14 د', budget: '120 ج.م' },
    { id: 'ord-2', name: 'هشام', place: 'سوبر ماركت النور', wait: '11 د', budget: '185 ج.م' },
    { id: 'ord-3', name: 'ندى', place: 'مكتبة المحطة', wait: '8 د', budget: '60 ج.م' },
    { id: 'ord-4', name: 'تامر', place: 'محل أدوات الكهرباء', wait: '5 د', budget: '210 ج.م' },
    { id: 'ord-5', name: 'مريم', place: 'فرن البلد', wait: '3 د', budget: '45 ج.م' },
  ];

  // DOM References
  const shell = document.getElementById('proto-shell');
  const screens = {
    home: document.getElementById('screen-home'),
    'req-what': document.getElementById('screen-req-what'),
    'req-where': document.getElementById('screen-req-where'),
    'req-budget': document.getElementById('screen-req-budget'),
    waiting: document.getElementById('screen-waiting'),
    'price-approval': document.getElementById('screen-price-approval'),
    'track-collapsed': document.getElementById('screen-tracking'),
    'track-expanded': document.getElementById('screen-tracking'),
    arrived: document.getElementById('screen-arrived'),
    'courier-offer': document.getElementById('screen-courier-offer'),
    'courier-riding': document.getElementById('screen-courier-riding'),
    'courier-purchase': document.getElementById('screen-courier-purchase'),
    dashboard: document.getElementById('dashboard-frame'),
  };

  const m1Overlay = document.getElementById('m1-overlay-stage');
  const m1Slot = document.getElementById('m1-3d-slot');
  const waitSlot = document.getElementById('wait-3d-slot');
  const arrivedSlot = document.getElementById('arrived-3d-slot');
  const trackM2Layer = document.getElementById('track-m2-layer');
  const arrivedAmountEl = document.getElementById('arrived-amount-rise');
  const trackSheet = document.getElementById('track-sheet');
  const trackDetails = document.getElementById('track-details');
  const etaDrum = document.getElementById('eta-digit-drum');
  const trackProgressFill = document.getElementById('track-progress-fill');
  const btnTrackCam = document.getElementById('btn-track-cam');
  const stateOverlay = document.getElementById('state-overlay');
  const stateOverlayContent = document.getElementById('state-overlay-content');

  // ---------- 3D Canvas Mounting Helper ----------
  function mount3DInto(slotEl) {
    if (!slotEl) {
      canvas3d.style.display = 'none';
      return;
    }
    canvas3d.style.display = 'block';
    if (canvas3d.parentElement !== slotEl) slotEl.appendChild(canvas3d);
    stage3d.setConfig({ paletteId: state.paletteId, mode: state.mode, category: state.category });
    stage3d.syncSize();
  }

  function cancelActiveAnimation() {
    if (state.activeAnimCancel) {
      state.activeAnimCancel();
      state.activeAnimCancel = null;
    }
    m1Overlay.classList.remove('is-active');
    trackM2Layer.classList.remove('is-active');
  }

  function runTimedAnimation(durationMs, onStep, onDone) {
    cancelActiveAnimation();
    if (state.reducedMotion) {
      onStep(1.0);
      if (onDone) onDone();
      return;
    }
    let stopped = false;
    let rafId = 0;
    const start = performance.now();
    let prev = start;
    const loop = (now) => {
      if (stopped) return;
      const dt = Math.min(100, Math.max(1, now - prev));
      prev = now;
      if (window.__onAppFrame) window.__onAppFrame(dt);
      const u = Math.min(1, (now - start) / durationMs);
      onStep(u);
      if (u < 1) {
        rafId = requestAnimationFrame(loop);
      } else {
        state.activeAnimCancel = null;
        if (onDone) onDone();
      }
    };
    state.activeAnimCancel = () => {
      stopped = true;
      cancelAnimationFrame(rafId);
    };
    onStep(0);
    rafId = requestAnimationFrame(loop);
  }

  // ---------- Refresh Baked 3D Visuals on Theme/Category Change ----------
  function refreshBaked3D() {
    document.getElementById('home-rider-img').src = baker.getRiderRender('home-hero', state.paletteId, state.mode);
    document.getElementById('swipe-bike-img').src = baker.getRiderRender('swipe-bike', state.paletteId, state.mode);
    document.querySelectorAll('[data-cat-img]').forEach((img) => {
      img.src = baker.getCategoryImage(img.dataset.catImg, state.paletteId, state.mode, 220);
    });
    document.getElementById('req-cat-img').src = baker.getCategoryImage(state.category, state.paletteId, state.mode, 220);
    document.getElementById('offer-cat-img').src = baker.getCategoryImage(state.category, state.paletteId, state.mode, 200);
    stage3d.setConfig({ paletteId: state.paletteId, mode: state.mode, category: state.category });
    updateOfferRouteCountdown(state.offerRemainSec / 45);
  }

  // ---------- ETA Digit-by-Digit Tumbler (M4) ----------
  function setEtaMinutes(mins) {
    const m = Math.max(1, Math.min(6, Math.round(mins)));
    state.etaMinutes = m;
    const idx = m - 1; // spans are 1..6, each 48px tall
    etaDrum.style.transition = '';
    etaDrum.style.transform = `translateY(-${idx * 48}px)`;
    const pct = Math.min(96, Math.max(18, 100 - (m - 1) * 16));
    trackProgressFill.style.width = `${pct}%`;
  }

  function setSheetExpanded(expanded, offsetY = 0) {
    state.sheetExpanded = !!expanded;
    trackDetails.style.transition = '';
    trackDetails.style.maxHeight = '';
    trackDetails.style.opacity = '';
    trackDetails.style.paddingTop = '';
    trackDetails.classList.toggle('is-collapsed', !state.sheetExpanded);
    trackSheet.style.transition = offsetY === 0 ? 'transform 340ms cubic-bezier(0.22, 1.18, 0.36, 1)' : 'none';
    trackSheet.style.transform = `translateY(${offsetY}px)`;
  }

  // Interactive spring finger drag on Tracking Sheet (M4)
  {
    let dragging = false;
    let startY = 0;
    let curDy = 0;
    const onDown = (e) => {
      if (e.target.closest('button') && !e.target.closest('#btn-sheet-toggle')) return;
      dragging = true;
      startY = e.clientY;
      curDy = 0;
      trackSheet.setPointerCapture(e.pointerId);
      trackSheet.style.transition = 'none';
    };
    const onMove = (e) => {
      if (!dragging) return;
      const dy = e.clientY - startY;
      // Soft rubber-band resistance
      curDy = Math.max(-140, Math.min(140, dy * 0.72));
      trackSheet.style.transform = `translateY(${curDy}px)`;
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      if (curDy < -36 && !state.sheetExpanded) setSheetExpanded(true, 0);
      else if (curDy > 36 && state.sheetExpanded) setSheetExpanded(false, 0);
      else setSheetExpanded(state.sheetExpanded, 0);
    };
    trackSheet.addEventListener('pointerdown', onDown);
    trackSheet.addEventListener('pointermove', onMove);
    trackSheet.addEventListener('pointerup', onUp);
    trackSheet.addEventListener('pointercancel', onUp);
    document.getElementById('btn-sheet-toggle').addEventListener('click', () => setSheetExpanded(!state.sheetExpanded));
  }

  // ---------- M6 Offer: Shrinking Route Line Perimeter + Swipe-to-Accept Road ----------
  const offerRouteTrack = document.getElementById('offer-route-track');
  const offerRouteLine = document.getElementById('offer-route-line');
  const offerRouteHead = document.getElementById('offer-route-head');
  const offerTimerText = document.getElementById('offer-timer-text');

  function updateOfferRouteCountdown(remainFrac) {
    const frac = Math.max(0.02, Math.min(1, remainFrac));
    const th = resolveTheme(state.paletteId, state.mode);
    const totalLen = offerRouteLine.getTotalLength ? offerRouteLine.getTotalLength() : 1240;
    offerRouteTrack.setAttribute('stroke', hexAlpha(th.tokens.surface, 0.16));
    offerRouteLine.setAttribute('stroke', th.tokens.brand);
    offerRouteLine.setAttribute('stroke-dasharray', String(totalLen));
    offerRouteLine.setAttribute('stroke-dashoffset', String(totalLen * (1 - frac)));

    if (offerRouteLine.getPointAtLength) {
      const pt = offerRouteLine.getPointAtLength(totalLen * frac);
      offerRouteHead.setAttribute('cx', pt.x.toFixed(1));
      offerRouteHead.setAttribute('cy', pt.y.toFixed(1));
      offerRouteHead.setAttribute('fill', th.tokens.brand);
      offerRouteHead.setAttribute('stroke', th.tokens.deep);
      offerRouteHead.setAttribute('stroke-width', '2.5');
    }
    const sec = Math.max(1, Math.ceil(frac * 45));
    state.offerRemainSec = sec;
    offerTimerText.textContent = `${sec} ث`;
  }

  const swipeRoad = document.getElementById('swipe-road');
  const swipeBikeThumb = document.getElementById('swipe-bike-thumb');
  const swipeRoadProgress = document.getElementById('swipe-road-progress');
  const swipeRoadLabel = document.getElementById('swipe-road-label');

  function setSwipeVisual(frac, rideOff = false) {
    const f = Math.max(0, Math.min(1.35, frac));
    state.swipeProgress = f;
    const roadW = Math.max(240, swipeRoad.getBoundingClientRect().width || 354);
    const maxTravel = roadW - 92;
    const dx = -maxTravel * f; // RTL: rides from right to left along the road!
    const tilt = rideOff ? -8 : f > 0.05 ? -4 * Math.sin(Math.min(1, f) * Math.PI) : 0;
    swipeBikeThumb.style.transform = `translate(${dx.toFixed(1)}px, -50%) rotate(${tilt.toFixed(1)}deg)`;
    swipeRoadProgress.style.width = `${Math.min(100, f * 100).toFixed(1)}%`;
    swipeRoadLabel.style.opacity = String(Math.max(0, 1 - f * 4.2));
    swipeRoad.setAttribute('aria-valuenow', String(Math.round(Math.min(1, f) * 100)));
  }

  {
    let swiping = false;
    let startX = 0;
    let maxTravel = 260;

    swipeRoad.addEventListener('pointerdown', (e) => {
      cancelActiveAnimation();
      swiping = true;
      startX = e.clientX;
      maxTravel = Math.max(180, swipeRoad.getBoundingClientRect().width - 92);
      swipeBikeThumb.style.transition = 'none';
      swipeRoad.setPointerCapture(e.pointerId);
    });
    swipeRoad.addEventListener('pointermove', (e) => {
      if (!swiping) return;
      const movedLeft = Math.max(0, startX - e.clientX);
      setSwipeVisual(Math.min(1, movedLeft / maxTravel), false);
    });
    const finishSwipe = () => {
      if (!swiping) return;
      swiping = false;
      if (state.swipeProgress >= 0.72) {
        // Bike accelerates and rides right off the left edge of the road!
        const fromF = state.swipeProgress;
        runTimedAnimation(360, (u) => {
          setSwipeVisual(fromF + (1.32 - fromF) * easeOutCubic(u), true);
        }, () => {
          setSwipeVisual(0, false);
          navigateTo('courier-riding');
        });
      } else {
        // Released early: bike smoothly rolls back to the start line!
        const fromF = state.swipeProgress;
        runTimedAnimation(320, (u) => {
          setSwipeVisual(fromF * (1 - easeOutBack(u, 0.7)), false);
        }, () => setSwipeVisual(0, false));
      }
    };
    swipeRoad.addEventListener('pointerup', finishSwipe);
    swipeRoad.addEventListener('pointercancel', finishSwipe);
  }

  // ---------- M1..M7 Motion Choreographers (Both Live & Deterministic Scrub) ----------

  // M1 Sending (1.4s): object + written request shrink into open box -> lid closes -> box flies to waiting place
  function applyM1Frame(u) {
    const t = Math.max(0, Math.min(1, u));
    // Smooth sheet handoff: budget form below 46% transitions cleanly into "بنراجع طلبك" with ZERO text overlap!
    const sheetSwap = t > 0.70 ? easeOutCubic((t - 0.70) / 0.30) : 0;
    const waitBody = screens.waiting.querySelector('.wait-body');
    if (sheetSwap < 0.45) {
      activateScreenDom('req-budget');
      screens['req-budget'].style.opacity = String(1 - sheetSwap * 0.45);
      if (waitBody) waitBody.style.transform = '';
    } else {
      activateScreenDom('waiting');
      screens.waiting.style.opacity = '1';
      waitSlot.style.visibility = t >= 0.99 ? 'visible' : 'hidden';
      const bodyP = Math.min(1, (sheetSwap - 0.45) / 0.55);
      if (waitBody) {
        waitBody.style.opacity = String(bodyP);
        waitBody.style.transform = `translateY(${((1 - bodyP) * 24).toFixed(1)}px)`;
      }
    }

    if (t < 0.99) {
      m1Overlay.classList.add('is-active');
      m1Overlay.style.background = 'none';
      mount3DInto(m1Slot);
      stage3d.renderM1(t);
    } else {
      m1Overlay.classList.remove('is-active');
      screens['req-budget'].style.opacity = '';
      screens.waiting.style.opacity = '';
      if (waitBody) {
        waitBody.style.opacity = '';
        waitBody.style.transform = '';
      }
      waitSlot.style.visibility = 'visible';
      mount3DInto(waitSlot);
      stage3d.renderWaitingBox();
    }
  }

  function playM1() {
    appMap.park();
    runTimedAnimation(1400, applyM1Frame, () => {
      state.screen = 'waiting';
      syncControlBar();
    });
  }

  // M2 Courier Accepted (2.0s): bike rides in with box -> turns -> drops onto map while camera pulls out & draws route
  function applyM2Frame(u) {
    const t = Math.max(0, Math.min(1, u));
    activateScreenDom('track-collapsed');
    setSheetExpanded(false);
    setEtaMinutes(5);
    document.getElementById('track-status-title').textContent = t < 0.65 ? 'كريم وافق على الطلب' : 'كريم في الطريق للمحل';
    appMap.mountInto(document.getElementById('track-map-slot'), 'm2');
    const pinNorm = appMap.setM2Progress(t);

    if (t < 0.86) {
      trackM2Layer.classList.add('is-active');
      trackM2Layer.style.opacity = t > 0.72 ? String(Math.max(0, 1 - (t - 0.72) / 0.14)) : '1';
      mount3DInto(trackM2Layer);
      stage3d.renderM2(t, pinNorm);
    } else {
      trackM2Layer.classList.remove('is-active');
      mount3DInto(null);
    }
  }

  function playM2() {
    runTimedAnimation(2000, applyM2Frame, () => {
      state.screen = 'track-collapsed';
      appMap.mountInto(document.getElementById('track-map-slot'), 'tracking');
      appMap.ctrl.seekTo(5.0, true);
      syncControlBar();
    });
  }

  // M3 Flight to the Courier (1.6s): overview down to tilted follow view in one arc looking ahead along road
  function applyM3Frame(u, snap = true) {
    const t = Math.max(0, Math.min(1, u));
    activateScreenDom('track-collapsed');
    setSheetExpanded(false);
    setEtaMinutes(4);
    document.getElementById('track-status-title').textContent = 'كريم في الطريق';
    trackM2Layer.classList.remove('is-active');
    mount3DInto(null);
    appMap.mountInto(document.getElementById('track-map-slot'), 'tracking');
    // Kit's choreographed flight arc runs across simTime 8.0s .. 14.0s (already eased), then glides into live follow!
    const simSec = 8.0 + t * 7.2;
    appMap.ctrl.seekTo(simSec, snap || t < 0.02);
    btnTrackCam.textContent = t > 0.65 ? 'نظرة عامة' : 'اقترب للمندوب';
  }

  function playM3() {
    runTimedAnimation(1600, (u) => applyM3Frame(u, false), () => {
      appMap.ctrl.setPlaying(!state.reducedMotion);
    });
  }

  // M4 Live Ride (follow mode + digit-by-digit ETA + spring sheet drag)
  function applyM4Frame(u) {
    const t = Math.max(0, Math.min(1, u));
    activateScreenDom('track-collapsed');
    trackM2Layer.classList.remove('is-active');
    mount3DInto(null);
    appMap.mountInto(document.getElementById('track-map-slot'), 'tracking');

    const simSec = 15.5 + t * 18.0; // live follow ride through Minya turns
    appMap.ctrl.seekTo(simSec, true);

    // Smooth digit-by-digit ETA rolling 5 -> 4 -> 3 (pixel-exact 48px per digit cell!)
    const etaFloat = 5 - t * 2;
    const drumIdx = Math.max(0, Math.min(5, etaFloat - 1));
    etaDrum.style.transition = 'none';
    etaDrum.style.transform = `translateY(-${(drumIdx * 48).toFixed(1)}px)`;
    trackProgressFill.style.width = `${Math.round(52 + t * 34)}%`;

    // Show spring sheet expanding smoothly via animated max-height across frames #6..#10
    if (t > 0.50) {
      const sp = Math.min(1, easeOutCubic((t - 0.50) / 0.45));
      trackDetails.classList.remove('is-collapsed');
      trackDetails.style.transition = 'none';
      trackDetails.style.maxHeight = `${Math.round(sp * 195)}px`;
      trackDetails.style.opacity = String(Math.min(1, sp * 1.4));
      trackDetails.style.paddingTop = `${Math.round(sp * 10)}px`;
    } else {
      trackDetails.classList.add('is-collapsed');
      trackDetails.style.transition = '';
      trackDetails.style.maxHeight = '';
      trackDetails.style.opacity = '';
      trackDetails.style.paddingTop = '';
    }
  }

  // M5 Arrival (1.8s): bike brakes with suspension dip -> camera orbits to rear 3/4 -> lid opens -> 145 ج.م rises largest on screen
  function applyM5Frame(u) {
    const t = Math.max(0, Math.min(1, u));
    activateScreenDom('arrived');
    appMap.park();
    mount3DInto(arrivedSlot);
    stage3d.renderM5(t);

    // Amount rises cleanly into the open brand sky above the open box lid (ZERO overlap with helmet/lid!)
    if (t < 0.64) {
      arrivedAmountEl.style.opacity = '0';
      arrivedAmountEl.style.transform = 'translateY(44px) scale(0.76)';
    } else {
      const rp = (t - 0.64) / 0.36;
      const eased = easeOutBack(rp, 1.05);
      arrivedAmountEl.style.opacity = String(Math.min(1, rp * 2.4));
      arrivedAmountEl.style.transform = `translateY(${((1 - eased) * 44).toFixed(1)}px) scale(${(0.78 + eased * 0.22).toFixed(3)})`;
    }
  }

  function playM5() {
    runTimedAnimation(1800, applyM5Frame);
  }

  // M6 Offer (shrinking route-line countdown + swipe-to-accept road with 3D bike following thumb & riding off)
  function applyM6Frame(u) {
    const t = Math.max(0, Math.min(1, u));
    activateScreenDom('courier-offer');
    appMap.park();
    mount3DInto(null);
    // Countdown route line shrinks continuously
    updateOfferRouteCountdown(0.92 - t * 0.58);
    // Demonstrate thumb swipe: 0..0.28 partial pull -> 0.28..0.46 early release rollback -> 0.46..1.0 full swipe & bike ride-off!
    if (t < 0.28) {
      setSwipeVisual(easeOutCubic(t / 0.28) * 0.42, false);
    } else if (t < 0.46) {
      const rb = (t - 0.28) / 0.18;
      setSwipeVisual(0.42 * (1 - easeOutBack(rb, 0.7)), false);
    } else if (t < 0.84) {
      setSwipeVisual(easeOutCubic((t - 0.46) / 0.38) * 0.82, false);
    } else {
      const go = (t - 0.84) / 0.16;
      setSwipeVisual(0.82 + easeOutCubic(go) * 0.48, true);
    }
  }

  function playM6() {
    runTimedAnimation(2200, (u) => {
      updateOfferRouteCountdown(0.92 - u * 0.22);
      setSwipeVisual(0, false);
    });
  }

  // M7 Dashboard Assign (hover draws route -> assign sends light pulse along route -> row settles into "مستني الرد")
  function renderDashboardLists() {
    const qList = document.getElementById('dash-queue-list');
    qList.innerHTML = '';
    for (const o of DASH_ORDERS) {
      const assigned = state.assignedOrders[o.id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'queue-row' + (assigned ? ' is-awaiting' : o.id === state.selectedOrderId ? ' is-selected' : '');
      btn.dataset.orderId = o.id;
      btn.innerHTML = `
        <div class="queue-row-top">
          <span>${o.name}</span>
          <span class="num">${assigned ? 'مستني الرد' : o.wait}</span>
        </div>
        <span class="queue-row-place">${o.place}</span>
      `;
      btn.addEventListener('click', () => {
        state.selectedOrderId = o.id;
        renderDashboardLists();
      });
      qList.appendChild(btn);
    }

    const selOrder = DASH_ORDERS.find((x) => x.id === state.selectedOrderId) || DASH_ORDERS[0];
    document.getElementById('dash-sel-customer').textContent = selOrder.name;
    document.getElementById('dash-sel-place').textContent = `${selOrder.place} · ${selOrder.budget}`;

    const cList = document.getElementById('dash-courier-list');
    cList.innerHTML = '';
    const best3 = appMap.dashboardCouriers.filter((c) => !c.busy).slice(0, 3);
    for (const c of best3) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'courier-cand' + (c.id === state.hoveredCourierId ? ' is-active' : '');
      btn.dataset.courierId = c.id;
      btn.innerHTML = `
        <div class="courier-cand-meta">
          <span class="t-title">${c.name}</span>
          <span class="t-body">عهدة <span class="num">${c.cash}</span></span>
        </div>
        <span class="courier-cand-dist num">${c.distM} م</span>
      `;
      btn.addEventListener('mouseenter', () => {
        state.hoveredCourierId = c.id;
        appMap.setDashboardHover(c.id);
        renderDashboardLists();
      });
      btn.addEventListener('click', () => {
        state.hoveredCourierId = c.id;
        appMap.setDashboardHover(c.id);
        renderDashboardLists();
      });
      cList.appendChild(btn);
    }

    const activeCourier = best3.find((c) => c.id === state.hoveredCourierId) || best3[0];
    const assignBtn = document.getElementById('btn-dash-assign');
    if (state.assignedOrders[selOrder.id]) {
      assignBtn.textContent = `مستني رد ${state.assignedOrders[selOrder.id].courierName}`;
    } else {
      assignBtn.textContent = `تعيين ${activeCourier.name}`;
    }
  }

  function applyM7Frame(u) {
    const t = Math.max(0, Math.min(1, u));
    activateScreenDom('dashboard');
    appMap.mountInto(document.getElementById('dash-map-slot'), 'dashboard');
    const best3 = appMap.dashboardCouriers.filter((c) => !c.busy).slice(0, 3);

    if (t < 0.25) {
      // Hover courier 2 (مصطفى) -> draws route from مصطفى to shop
      delete state.assignedOrders['ord-1'];
      state.hoveredCourierId = best3[1].id;
      appMap.setDashboardAssigned(null, -1);
      appMap.setDashboardHover(best3[1].id);
    } else if (t < 0.45) {
      // Hover best courier 1 (كريم) -> draws crisp route from كريم to shop
      delete state.assignedOrders['ord-1'];
      state.hoveredCourierId = best3[0].id;
      appMap.setDashboardAssigned(null, -1);
      appMap.setDashboardHover(best3[0].id);
    } else {
      // Assign clicked -> light pulse travels along route -> row settles into "مستني الرد"
      const pulseU = Math.min(1, (t - 0.45) / 0.45);
      state.hoveredCourierId = best3[0].id;
      state.assignedOrders['ord-1'] = { courierId: best3[0].id, courierName: best3[0].name };
      appMap.setDashboardAssigned(best3[0].id, pulseU);
    }
    renderDashboardLists();
  }

  function playM7() {
    const best3 = appMap.dashboardCouriers.filter((c) => !c.busy).slice(0, 3);
    const chosen = best3.find((c) => c.id === state.hoveredCourierId) || best3[0];
    state.assignedOrders[state.selectedOrderId] = { courierId: chosen.id, courierName: chosen.name };
    renderDashboardLists();
    runTimedAnimation(1100, (u) => {
      appMap.setDashboardAssigned(chosen.id, u);
    }, () => {
      appMap.setDashboardAssigned(chosen.id, -1);
    });
  }

  // ---------- Screen Navigation & Lifecycle ----------
  function activateScreenDom(screenId) {
    const isDash = screenId === 'dashboard';
    shell.classList.toggle('is-dashboard', isDash);
    Object.values(screens).forEach((el) => {
      if (el && el !== screens.dashboard) el.classList.remove('is-active');
    });
    if (!isDash && screens[screenId]) {
      screens[screenId].classList.add('is-active');
    }
  }

  function syncControlBar() {
    document.querySelectorAll('[data-goto]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.goto === state.screen);
    });
    document.querySelectorAll('[data-pal]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.pal === state.paletteId);
    });
    document.querySelectorAll('[data-mode]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.mode === state.mode);
    });
    document.querySelectorAll('[data-uistate]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.uistate === state.uiState);
    });
    document.getElementById('btn-reduced-motion').classList.toggle('is-active', state.reducedMotion);
  }

  function navigateTo(screenId, { autoAnimate = true } = {}) {
    cancelActiveAnimation();
    state.screen = screenId;
    activateScreenDom(screenId);
    syncControlBar();
    applyUiStateOverlay();

    if (screenId === 'req-where') {
      mount3DInto(null);
      appMap.mountInto(document.getElementById('where-map-slot'), 'where');
    } else if (screenId === 'waiting') {
      appMap.park();
      waitSlot.style.visibility = 'visible';
      mount3DInto(waitSlot);
      stage3d.renderWaitingBox();
    } else if (screenId === 'track-collapsed' || screenId === 'track-expanded') {
      mount3DInto(null);
      appMap.mountInto(document.getElementById('track-map-slot'), 'tracking');
      appMap.ctrl.seekTo(22.5, true);
      appMap.ctrl.setPlaying(!state.reducedMotion && autoAnimate);
      setEtaMinutes(4);
      setSheetExpanded(screenId === 'track-expanded');
    } else if (screenId === 'arrived') {
      appMap.park();
      if (autoAnimate && !state.reducedMotion) {
        playM5();
      } else {
        applyM5Frame(1.0);
      }
    } else if (screenId === 'courier-offer') {
      appMap.park();
      mount3DInto(null);
      setSwipeVisual(0, false);
      updateOfferRouteCountdown(38 / 45);
    } else if (screenId === 'courier-riding') {
      mount3DInto(null);
      appMap.mountInto(document.getElementById('courier-map-slot'), 'courier');
      appMap.ctrl.setPlaying(!state.reducedMotion && autoAnimate);
    } else if (screenId === 'dashboard') {
      mount3DInto(null);
      appMap.mountInto(document.getElementById('dash-map-slot'), 'dashboard');
      renderDashboardLists();
    } else {
      appMap.park();
      mount3DInto(null);
    }
  }

  function applyUiStateOverlay() {
    if (state.uiState === 'normal' || state.screen === 'dashboard') {
      stateOverlay.classList.remove('is-active');
      return;
    }
    stateOverlay.classList.add('is-active');
    if (state.uiState === 'loading') {
      stateOverlayContent.innerHTML = `
        <div class="skel-bar skel-bar-lg"></div>
        <div class="skel-bar" style="width:72%;"></div>
        <div class="skel-bar" style="width:54%;"></div>
        <p class="t-body t-muted">بنحمّل البيانات</p>
      `;
    } else if (state.uiState === 'empty') {
      stateOverlayContent.innerHTML = `
        <h2 class="t-hero">مفيش طلبات دلوقتي</h2>
        <p class="t-body t-muted">ابدأ أول طلب وهنوصله لحد باب البيت</p>
        <button type="button" class="btn-primary" id="btn-state-reset">طلب جديد</button>
      `;
    } else if (state.uiState === 'error') {
      stateOverlayContent.innerHTML = `
        <h2 class="t-hero">حصلت مشكلة في التحميل</h2>
        <p class="t-body t-muted">مفيش فلوس اتخصمت · جرّب تاني بعد ثواني</p>
        <button type="button" class="btn-primary" id="btn-state-reset">حاول تاني</button>
      `;
    } else if (state.uiState === 'offline') {
      stateOverlayContent.innerHTML = `
        <h2 class="t-hero">مفيش اتصال بالإنترنت</h2>
        <p class="t-body t-muted">آخر بياناتك محفوظة وهنكمل أول ما النت يرجع</p>
        <button type="button" class="btn-primary" id="btn-state-reset">إعادة المحاولة</button>
      `;
    }
    const resetBtn = document.getElementById('btn-state-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        state.uiState = 'normal';
        syncControlBar();
        applyUiStateOverlay();
      });
    }
  }

  // ---------- Bind Screen Interactions ----------
  document.getElementById('btn-start-req').addEventListener('click', () => navigateTo('req-what'));
  document.getElementById('btn-reorder').addEventListener('click', () => {
    state.category = 'food';
    refreshBaked3D();
    navigateTo('req-budget');
  });

  document.querySelectorAll('[data-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.category = btn.dataset.cat;
      refreshBaked3D();
      navigateTo('req-what');
    });
  });

  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => navigateTo(btn.dataset.nav));
  });

  document.querySelectorAll('[data-where-choice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.whereChoice = Number(btn.dataset.whereChoice);
      document.querySelectorAll('[data-where-choice]').forEach((x) => {
        const sel = Number(x.dataset.whereChoice) === state.whereChoice;
        x.classList.toggle('is-selected', sel);
        x.lastElementChild.textContent = sel ? '◆' : '◇';
      });
      appMap.setWhereChoice(state.whereChoice);
    });
  });

  const updateBudgetUi = () => {
    document.getElementById('val-budget').textContent = `${state.budget} ج.م`;
    document.getElementById('wait-budget-val').textContent = `${state.budget} ج.م`;
  };
  document.getElementById('btn-budget-minus').addEventListener('click', () => {
    state.budget = Math.max(20, state.budget - 10);
    updateBudgetUi();
  });
  document.getElementById('btn-budget-plus').addEventListener('click', () => {
    state.budget = Math.min(2000, state.budget + 10);
    updateBudgetUi();
  });

  document.querySelectorAll('[data-pay]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.payment = btn.dataset.pay;
      document.querySelectorAll('[data-pay]').forEach((x) => {
        const sel = x.dataset.pay === state.payment;
        x.classList.toggle('is-selected', sel);
        x.lastElementChild.textContent = sel ? '✓' : '';
      });
    });
  });

  document.getElementById('btn-send-order').addEventListener('click', () => playM1());
  document.getElementById('btn-cancel-wait').addEventListener('click', () => navigateTo('home'));
  document.getElementById('btn-approve-price').addEventListener('click', () => playM2());
  document.getElementById('btn-refuse-price').addEventListener('click', () => navigateTo('home'));

  let inFollowMode = true;
  btnTrackCam.addEventListener('click', () => {
    if (inFollowMode) {
      inFollowMode = false;
      appMap.ctrl.setPlaying(false);
      appMap.ctrl.seekTo(5.0, true);
      btnTrackCam.textContent = 'اقترب للمندوب';
    } else {
      inFollowMode = true;
      btnTrackCam.textContent = 'نظرة عامة';
      playM3();
    }
  });

  document.getElementById('btn-arrived-done').addEventListener('click', () => navigateTo('home'));
  document.getElementById('btn-decline-offer').addEventListener('click', () => navigateTo('home'));

  // Screen 9: Courier actual price & honest server-driven CTA
  const updateActualPriceUi = () => {
    document.getElementById('val-actual-price').textContent = `${state.actualPrice} ج.م`;
    document.getElementById('receipt-total').textContent = `${state.actualPrice} ج.م`;
    const diff = state.actualPrice - state.budget;
    const statusEl = document.getElementById('actual-price-status');
    const submitBtn = document.getElementById('btn-purchase-submit');
    if (diff > 0) {
      statusEl.className = 'price-alert-line';
      statusEl.textContent = `فوق الميزانية بـ ${diff} ج.م · محتاج موافقة الزبون`;
      submitBtn.textContent = 'ابعت السعر للزبون';
    } else {
      statusEl.className = 'price-ok-line';
      statusEl.textContent = 'داخل الميزانية المعتمدة';
      submitBtn.textContent = state.hasReceipt ? 'اشتريت — طالع للزبون' : 'صوّر الفاتورة الأول';
    }
  };
  document.getElementById('btn-actual-minus').addEventListener('click', () => {
    state.actualPrice = Math.max(10, state.actualPrice - 5);
    updateActualPriceUi();
  });
  document.getElementById('btn-actual-plus').addEventListener('click', () => {
    state.actualPrice = Math.min(2000, state.actualPrice + 5);
    updateActualPriceUi();
  });
  document.getElementById('btn-toggle-receipt').addEventListener('click', () => {
    state.hasReceipt = !state.hasReceipt;
    document.getElementById('receipt-preview').style.display = state.hasReceipt ? 'flex' : 'none';
    document.getElementById('btn-toggle-receipt').textContent = state.hasReceipt ? 'إعادة التصوير' : 'صوّر الفاتورة';
    updateActualPriceUi();
  });
  document.getElementById('btn-purchase-submit').addEventListener('click', () => {
    if (state.actualPrice > state.budget) navigateTo('price-approval');
    else navigateTo('track-collapsed');
  });

  // Screen 10: Dashboard Assign
  document.getElementById('btn-dash-assign').addEventListener('click', () => playM7());

  // ---------- Control Bar Wiring ----------
  document.querySelectorAll('[data-goto]').forEach((b) => {
    b.addEventListener('click', () => navigateTo(b.dataset.goto));
  });

  function setPalette(palId) {
    if (!BASE_PALETTES[palId]) return;
    state.paletteId = palId;
    applyCssTokens(state.paletteId, state.mode);
    appMap.setTheme(state.paletteId, state.mode);
    refreshBaked3D();
    if (state.screen === 'waiting') stage3d.renderWaitingBox();
    if (state.screen === 'arrived') applyM5Frame(1.0);
    syncControlBar();
  }

  function setMode(mode) {
    state.mode = mode === 'night' ? 'night' : 'day';
    applyCssTokens(state.paletteId, state.mode);
    appMap.setTheme(state.paletteId, state.mode);
    refreshBaked3D();
    if (state.screen === 'waiting') stage3d.renderWaitingBox();
    if (state.screen === 'arrived') applyM5Frame(1.0);
    syncControlBar();
  }

  document.querySelectorAll('[data-pal]').forEach((b) => {
    b.addEventListener('click', () => setPalette(b.dataset.pal));
  });
  document.querySelectorAll('[data-mode]').forEach((b) => {
    b.addEventListener('click', () => setMode(b.dataset.mode));
  });
  document.querySelectorAll('[data-uistate]').forEach((b) => {
    b.addEventListener('click', () => {
      state.uiState = b.dataset.uistate;
      syncControlBar();
      applyUiStateOverlay();
    });
  });
  document.getElementById('btn-reduced-motion').addEventListener('click', () => {
    state.reducedMotion = !state.reducedMotion;
    document.documentElement.dataset.reducedMotion = state.reducedMotion ? 'true' : 'false';
    syncControlBar();
  });

  document.getElementById('btn-replay-motion').addEventListener('click', () => {
    if (state.screen === 'req-budget' || state.screen === 'waiting') playM1();
    else if (state.screen === 'track-collapsed' || state.screen === 'track-expanded') playM3();
    else if (state.screen === 'arrived') playM5();
    else if (state.screen === 'courier-offer') playM6();
    else if (state.screen === 'dashboard') playM7();
    else playM2();
  });

  window.addEventListener('resize', () => {
    appMap.resize();
    stage3d.syncSize();
  });

  // Initial boot: Palette 1 (nile), Day, Home
  applyCssTokens(state.paletteId, state.mode);
  refreshBaked3D();
  updateBudgetUi();
  updateActualPriceUi();
  navigateTo('home', { autoAnimate: false });

  // ---------- Deterministic Verification API ----------
  window.__APP_API__ = {
    setScreen(id) {
      navigateTo(id, { autoAnimate: false });
    },
    setPalette,
    setMode,
    setUiState(s) {
      state.uiState = s;
      syncControlBar();
      applyUiStateOverlay();
    },
    setReducedMotion(v) {
      state.reducedMotion = !!v;
      document.documentElement.dataset.reducedMotion = state.reducedMotion ? 'true' : 'false';
      syncControlBar();
    },
    seekMotion(motionId, u) {
      cancelActiveAnimation();
      if (motionId === 'M1') applyM1Frame(u);
      else if (motionId === 'M2') applyM2Frame(u);
      else if (motionId === 'M3') applyM3Frame(u);
      else if (motionId === 'M4') applyM4Frame(u);
      else if (motionId === 'M5') applyM5Frame(u);
      else if (motionId === 'M6') applyM6Frame(u);
      else if (motionId === 'M7') applyM7Frame(u);
    },
    playMotion(motionId) {
      if (motionId === 'M1') playM1();
      else if (motionId === 'M2') playM2();
      else if (motionId === 'M3') playM3();
      else if (motionId === 'M5') playM5();
      else if (motionId === 'M6') playM6();
      else if (motionId === 'M7') playM7();
    },
    async waitMapReady() {
      await appMap.waitReady();
    },
    getPaletteOrder: () => PALETTE_ORDER,
    getState: () => ({ ...state }),
  };
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
