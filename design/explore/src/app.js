import {
  MapGraph,
  MapCanvas,
  CourierTrackAgent,
  drawMotorcycleMarker,
  drawSplitRoute,
  drawPlacePin,
  getPinObstacleBox,
} from './map-engine.js';
import { ILLUSTRATIONS } from './illustrations.js';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const osmData = window.__MINYA_OSM__;
const graph = new MapGraph(osmData);

const PLACES = {
  home: {
    label: 'البيت • سعد زغلول',
    short: 'البيت',
    street: 'شارع سعد زغلول',
    lon: 31.34723,
    lat: 30.51500,
  },
  work: {
    label: 'الشغل • وجيه أباظة',
    short: 'الشغل',
    street: 'شارع وجيه أباظة',
    lon: 31.35208,
    lat: 30.51802,
  },
  shop: {
    label: 'محل قطع غيار الترعة',
    street: 'شارع الرشيدى',
    lon: 31.34658,
    lat: 30.50899,
  },
};

const STARTER_PRESETS = {
  food: {
    text: '10 أرغفة عيش بلدي سخن + نص كيلو جبنة قديمة',
    shop: 'فرن البلد – شارع سوق الاثنين',
    budget: 85,
  },
  grocery: {
    text: '2 كيلو فاكهة موسمية + 2 علبة لبن كامل الدسم',
    shop: 'سوبر ماركت النور – شارع المنشية',
    budget: 180,
  },
  parts: {
    text: 'فلتر زيت موتور + بوجيهين، ولو النوع العادي خلصان هات نفس المقاس من غير زيادة كبيرة.',
    shop: 'محل قطع غيار الترعة – شارع الرشيدى',
    budget: 120,
  },
  papers: {
    text: 'كشاكيل سلك 100 ورقة + أقلام رسم فحم',
    shop: 'مكتبة المحطة – شارع الفلكي',
    budget: 90,
  },
  other: {
    text: 'مفتاح كهرباء ثنائي + لمبتين ليد 12 وات',
    shop: 'محل أدوات الكهرباء – شارع الثورة',
    budget: 140,
  },
};

const PAY_LABELS = {
  cash: 'كاش عند الاستلام',
  vodafone: 'فودافون كاش',
  instapay: 'إنستاباي',
};

const DASH_ORDERS = [
  {
    id: 'ord-1',
    customer: 'سلمى',
    place: 'محل قطع غيار الترعة',
    street: 'شارع سعد زغلول',
    waitMin: 14,
    budget: 120,
    payLabel: 'كاش',
    shopLon: 31.34658,
    shopLat: 30.50899,
    lon: 31.34723,
    lat: 30.51500,
    assignedTo: null,
  },
  {
    id: 'ord-2',
    customer: 'هشام',
    place: 'سوبر ماركت النور',
    street: 'شارع وجيه أباظة',
    waitMin: 11,
    budget: 310,
    payLabel: 'فودافون كاش',
    shopLon: 31.34938,
    shopLat: 30.51386,
    lon: 31.3518,
    lat: 30.5172,
    assignedTo: null,
  },
  {
    id: 'ord-3',
    customer: 'ندى',
    place: 'مكتبة المحطة',
    street: 'قرب محطة منيا القمح',
    waitMin: 8,
    budget: 140,
    payLabel: 'إنستاباي',
    shopLon: 31.34054,
    shopLat: 30.51408,
    lon: 31.3432,
    lat: 30.5160,
    assignedTo: null,
  },
  {
    id: 'ord-4',
    customer: 'تامر',
    place: 'محل أدوات الكهرباء',
    street: 'شارع الرشاح',
    waitMin: 5,
    budget: 180,
    payLabel: 'كاش',
    shopLon: 31.34382,
    shopLat: 30.51394,
    lon: 31.3446,
    lat: 30.5162,
    assignedTo: null,
  },
  {
    id: 'ord-5',
    customer: 'مريم',
    place: 'فرن البلد',
    street: 'شارع المنشية',
    waitMin: 3,
    budget: 95,
    payLabel: 'كاش',
    shopLon: 31.3479,
    shopLat: 30.5122,
    lon: 31.3492,
    lat: 30.5146,
    assignedTo: null,
  },
  {
    id: 'ord-6',
    customer: 'خالد',
    place: 'عطارة السوق',
    street: 'شارع سامى أباظة',
    waitMin: 1,
    budget: 260,
    payLabel: 'كاش',
    shopLon: 31.3452,
    shopLat: 30.5112,
    lon: 31.3478,
    lat: 30.5101,
    assignedTo: null,
  },
];

const COURIER_SEEDS = [
  { id: 'c1', name: 'كريم', status: 'free', cashFloat: 450, lon: 31.3474, lat: 30.5102, dstLon: 31.3450, dstLat: 30.5128 },
  { id: 'c2', name: 'مصطفى', status: 'free', cashFloat: 320, lon: 31.3452, lat: 30.5112, dstLon: 31.3490, dstLat: 30.5130 },
  { id: 'c3', name: 'إسلام', status: 'free', cashFloat: 500, lon: 31.3422, lat: 30.5148, dstLon: 31.3460, dstLat: 30.5165 },
  { id: 'c4', name: 'أحمد', status: 'free', cashFloat: 260, lon: 31.3515, lat: 30.5162, dstLon: 31.3478, dstLat: 30.5145 },
  { id: 'c5', name: 'عمرو', status: 'free', cashFloat: 100, lon: 31.3484, lat: 30.5088, dstLon: 31.3508, dstLat: 30.5110 },
  { id: 'c6', name: 'محمود', status: 'free', cashFloat: 90, lon: 31.3462, lat: 30.5094, dstLon: 31.3492, dstLat: 30.5116 },
  { id: 'c7', name: 'طارق', status: 'busy', cashFloat: 210, lon: 31.3440, lat: 30.5136, dstLon: 31.3505, dstLat: 30.5174 },
  { id: 'c8', name: 'حسام', status: 'busy', cashFloat: 190, lon: 31.3484, lat: 30.5104, dstLon: 31.3418, dstLat: 30.5144 },
  { id: 'c9', name: 'زياد', status: 'busy', cashFloat: 340, lon: 31.3522, lat: 30.5140, dstLon: 31.3466, dstLat: 30.5154 },
  { id: 'c10', name: 'باسم', status: 'busy', cashFloat: 120, lon: 31.3414, lat: 30.5186, dstLon: 31.3472, dstLat: 30.5142 },
  { id: 'c11', name: 'يوسف', status: 'lost', cashFloat: 280, lon: 31.3435, lat: 30.5105, dstLon: 31.3435, dstLat: 30.5105, lastSeenMin: 4 },
  { id: 'c12', name: 'وليد', status: 'lost', cashFloat: 400, lon: 31.3532, lat: 30.5118, dstLon: 31.3532, dstLat: 30.5118, lastSeenMin: 7 },
];

function concatPaths(p1, p2) {
  const pts = p1.pts.concat(p2.pts.slice(1));
  const cumDist = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    cumDist.push(total);
  }
  return { pts, cumDist, totalMeters: total };
}

const NODE_HOME = graph.snapLonLat(PLACES.home.lon, PLACES.home.lat);
const NODE_SHOP = graph.snapLonLat(PLACES.shop.lon, PLACES.shop.lat);
const HERO_ROUTE = graph.shortestPath(NODE_SHOP, NODE_HOME);

const state = {
  dir: 'a', // 'a' (سوق الصبح) | 'b' (طريق بالليل)
  screen: 'home', // home | request | tracking | offer | dashboard
  appState: 'normal', // normal | loading | empty | error | offline
  locKey: 'home',
  reqStep: 1, // 1 | 2 | 3
  reqText: STARTER_PRESETS.parts.text,
  reqShop: STARTER_PRESETS.parts.shop,
  reqAnywhere: false,
  reqBudget: 120,
  reqPay: 'cash',
  reqPhotoAttached: true,
  voiceRecording: false,
  voiceSec: 0,
  sendConfirmed: false,
  trackMode: 'live', // live | arrived | lost
  sheetExpanded: false,
  lastEtaMin: 4,
  offerSec: 38,
  offerExpanded: false,
  offerStatus: 'pending', // pending | accepted | declined
  selectedOrderId: 'ord-1',
  chosenCourierId: 'c1',
  dashOthersOpen: false,
};

// Inject Custom SVG Illustrations
function mountIllustrations() {
  const homeArt = document.getElementById('homeHeroArt');
  if (homeArt) homeArt.innerHTML = ILLUSTRATIONS.riderMotoSide;

  const offerArt = document.getElementById('offerHeroArt');
  if (offerArt) offerArt.innerHTML = ILLUSTRATIONS.riderMotoSide;

  const arrivalArt = document.getElementById('arrivalArt');
  if (arrivalArt) arrivalArt.innerHTML = ILLUSTRATIONS.riderMotoSide;

  const sendArt = document.getElementById('sendConfirmArt');
  if (sendArt) sendArt.innerHTML = ILLUSTRATIONS.riderMotoSide;

  document.querySelectorAll('[data-il]').forEach((el) => {
    const key = el.dataset.il;
    if (ILLUSTRATIONS[key]) el.innerHTML = ILLUSTRATIONS[key];
  });

  // Render crisp inline dataURL thumbnail for attached parts photo (zero network)
  const thumbEl = document.getElementById('photoPreviewThumb');
  if (thumbEl) {
    const c = document.createElement('canvas');
    c.width = 56;
    c.height = 56;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#E6DFCE';
    ctx.fillRect(0, 0, 56, 56);
    ctx.fillStyle = '#14171C';
    ctx.fillRect(10, 12, 18, 32);
    ctx.fillStyle = '#FFC629';
    ctx.fillRect(10, 22, 18, 9);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(34, 14, 10, 20);
    ctx.fillStyle = '#545F69';
    ctx.fillRect(33, 34, 12, 10);
    thumbEl.style.backgroundImage = `url(${c.toDataURL('image/png')})`;
  }
}

// ==========================================================================
// MAPS & MOTION AGENTS
// ==========================================================================
const homeNodePos = graph.nodes[NODE_HOME];
const shopNodePos = graph.nodes[NODE_SHOP];
const centerPos = graph.nodes[graph.snapLonLat(31.34654, 30.51193)];

const homeMap = new MapCanvas(document.getElementById('homeMap'), graph, {
  theme: 'night',
  x: homeNodePos.x,
  y: homeNodePos.y + 40,
  scale: 0.72,
  offsetY: 16,
  tiltDeg: 44,
  bearingDeg: -14,
  interactive: false,
});

const reqMiniMap = new MapCanvas(document.getElementById('reqMiniMap'), graph, {
  theme: 'morning',
  x: shopNodePos.x,
  y: shopNodePos.y,
  scale: 0.74,
  offsetY: 0,
  interactive: false,
});

const trackMap = new MapCanvas(document.getElementById('trackMap'), graph, {
  theme: 'morning',
  x: shopNodePos.x,
  y: shopNodePos.y,
  scale: 0.84,
  offsetY: -96,
});

const dashMap = new MapCanvas(document.getElementById('dashMap'), graph, {
  theme: 'morning',
  x: centerPos.x - 40,
  y: centerPos.y - 30,
  scale: 0.62,
  offsetY: 0,
});

const homeCruiser = new CourierTrackAgent(HERO_ROUTE, {
  speedMps: 9.2,
  sampleIntervalMs: 1100,
  loop: true,
  startDist: HERO_ROUTE.totalMeters * 0.25,
});

const trackAgent = new CourierTrackAgent(HERO_ROUTE, {
  speedMps: 9.5,
  sampleIntervalMs: 1200,
  loop: false,
  startDist: HERO_ROUTE.totalMeters * 0.28,
});

const dashCouriers = COURIER_SEEDS.map((seed, idx) => {
  const nA = graph.snapLonLat(seed.lon, seed.lat);
  const nB = graph.snapLonLat(seed.dstLon, seed.dstLat);
  const p1 = graph.shortestPath(nA, nB);
  const p2 = graph.shortestPath(nB, nA);
  const loopPath = p1.totalMeters > 10 ? concatPaths(p1, p2) : p1;
  const agent = new CourierTrackAgent(loopPath, {
    speedMps: 7.4 + (idx % 4) * 1.1,
    sampleIntervalMs: 1200,
    loop: true,
    startDist: loopPath.totalMeters * ((idx * 0.21) % 0.8),
  });
  return { ...seed, agent };
});

function syncMapThemes() {
  const isNight = state.dir === 'b';
  const theme = isNight ? 'night' : 'morning';
  homeMap.setTheme('night', 44, -14);
  reqMiniMap.setTheme(theme, isNight ? 34 : 0, isNight ? -10 : 0);
  trackMap.setTheme(theme, isNight ? 46 : 0, isNight ? -16 : 0);
  dashMap.setTheme(theme, isNight ? 34 : 0, isNight ? -12 : 0);
}

// ==========================================================================
// DIRECTION & SCREEN NAVIGATION
// ==========================================================================
function setDirection(dir) {
  state.dir = dir === 'b' ? 'b' : 'a';
  document.documentElement.setAttribute('data-dir', state.dir);
  document.body.setAttribute('data-dir', state.dir);

  document.querySelectorAll('[data-set-dir]').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.setDir === state.dir);
  });

  const dashToggle = document.getElementById('btnDashToggleDir');
  if (dashToggle) {
    dashToggle.textContent = state.dir === 'a' ? 'الاتجاه ب: طريق بالليل' : 'الاتجاه أ: سوق الصبح';
  }

  syncMapThemes();
  resizeVisibleMaps();
  renderAllMaps(0);
}

function navigate(screen) {
  state.screen = screen;
  document.body.setAttribute('data-screen', screen);

  const isDash = screen === 'dashboard';
  document.getElementById('screenDashboard').hidden = !isDash;
  document.getElementById('studioShell').hidden = isDash;

  if (!isDash) {
    document.querySelectorAll('.screen').forEach((s) => {
      s.classList.toggle('is-active', s.dataset.screenId === screen);
    });
  }

  document.querySelectorAll('[data-nav]').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.nav === screen);
  });

  if (screen === 'tracking') {
    trackMap.userPanned = false;
    updateTrackingUI();
  }
  if (screen === 'dashboard') {
    renderDashboardPanels();
  }
  renderStudioSubControls();
  renderStateOverlay();
  resizeVisibleMaps();
  renderAllMaps(0);
}

function resizeVisibleMaps() {
  if (state.screen === 'home') homeMap.resize();
  if (state.screen === 'request' && state.reqStep === 2) reqMiniMap.resize();
  if (state.screen === 'tracking') trackMap.resize();
  if (state.screen === 'dashboard') dashMap.resize();
}

// ==========================================================================
// SCREEN 1: HOME LOGIC
// ==========================================================================
function renderHome() {
  const loc = PLACES[state.locKey] || PLACES.home;
  document.getElementById('homeLocLabel').textContent = loc.label;
}

document.getElementById('btnHomeLoc').addEventListener('click', () => {
  state.locKey = state.locKey === 'home' ? 'work' : 'home';
  renderHome();
});

document.getElementById('btnStartRequest').addEventListener('click', () => {
  state.sendConfirmed = false;
  setRequestStep(1);
  navigate('request');
});

document.getElementById('btnRepeatOrder').addEventListener('click', () => {
  applyStarter('food');
  state.sendConfirmed = false;
  setRequestStep(3);
  navigate('request');
});

function applyStarter(key) {
  const preset = STARTER_PRESETS[key] || STARTER_PRESETS.parts;
  state.reqText = preset.text;
  state.reqShop = preset.shop;
  state.reqAnywhere = false;
  state.reqBudget = preset.budget;
  document.getElementById('reqText').value = state.reqText;
  document.getElementById('reqShopInput').value = state.reqShop;
  syncRequestUI();
}

document.querySelectorAll('.errand-tile').forEach((tile) => {
  tile.addEventListener('click', () => {
    applyStarter(tile.dataset.starter);
    state.sendConfirmed = false;
    setRequestStep(1);
    navigate('request');
  });
});

// ==========================================================================
// SCREEN 2: 3-STEP REQUEST LOGIC
// ==========================================================================
function shortSummary(text, max = 30) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return 'طلب جديد';
  return clean.length > max ? clean.slice(0, max - 1) + '…' : clean;
}

function syncRequestUI() {
  document.getElementById('reqStepNum').textContent = `${state.reqStep} / 3`;
  document.querySelectorAll('.req-seg').forEach((seg) => {
    seg.classList.toggle('is-done', Number(seg.dataset.seg) <= state.reqStep);
  });

  document.querySelectorAll('.req-step').forEach((el) => {
    el.classList.toggle('is-active', Number(el.dataset.step) === state.reqStep);
  });

  // Previous step stays visible as ONE concise line
  const prevLine = document.getElementById('reqPrevLine');
  if (state.reqStep === 1) {
    prevLine.hidden = true;
  } else if (state.reqStep === 2) {
    prevLine.hidden = false;
    prevLine.textContent = `الطلب: ${shortSummary(state.reqText, 34)}`;
  } else {
    prevLine.hidden = false;
    const where = state.reqAnywhere ? 'أي مكان قريب' : shortSummary(state.reqShop, 22);
    prevLine.textContent = `${shortSummary(state.reqText, 20)} • ${where}`;
  }

  // Anywhere toggle
  const anyBtn = document.getElementById('btnAnywhere');
  anyBtn.classList.toggle('is-selected', state.reqAnywhere);
  document.getElementById('reqShopInput').disabled = state.reqAnywhere;

  // Budget & Payment
  document.getElementById('budgetNum').textContent = `${state.reqBudget} ج.م`;
  document.querySelectorAll('.pay-opt').forEach((btn) => {
    const sel = btn.dataset.pay === state.reqPay;
    btn.classList.toggle('is-selected', sel);
    btn.setAttribute('aria-checked', sel ? 'true' : 'false');
  });

  // Photo state
  const photoBtn = document.getElementById('btnPhotoAttach');
  photoBtn.classList.toggle('is-attached', state.reqPhotoAttached);
  document.getElementById('photoAttachLabel').textContent = state.reqPhotoAttached ? 'صورة مرفقة' : 'أضف صورة';
  document.getElementById('photoPreviewThumb').style.display = state.reqPhotoAttached ? 'block' : 'none';

  // Voice note state
  const voiceBtn = document.getElementById('btnVoiceNote');
  voiceBtn.classList.toggle('is-recording', state.voiceRecording);
  document.getElementById('voiceNoteLabel').textContent = state.voiceRecording
    ? `جاري التسجيل 0:${String(state.voiceSec).padStart(2, '0')}`
    : state.voiceSec > 0
      ? `صوت (0:${String(state.voiceSec).padStart(2, '0')})`
      : 'رسالة صوتية';

  // Confirmation overlay
  document.getElementById('sendConfirm').hidden = !state.sendConfirmed;

  if (state.screen === 'request' && state.reqStep === 2) {
    requestAnimationFrame(() => {
      reqMiniMap.resize();
      renderReqMiniMap();
    });
  }
  renderStudioSubControls();
}

function setRequestStep(step) {
  state.reqStep = Math.max(1, Math.min(3, step));
  state.sendConfirmed = false;
  syncRequestUI();
}

document.getElementById('reqText').addEventListener('input', (e) => {
  state.reqText = e.target.value;
});

document.getElementById('reqShopInput').addEventListener('input', (e) => {
  state.reqShop = e.target.value;
});

document.getElementById('btnReqBack').addEventListener('click', () => {
  if (state.sendConfirmed) {
    state.sendConfirmed = false;
    syncRequestUI();
  } else if (state.reqStep > 1) {
    setRequestStep(state.reqStep - 1);
  } else {
    navigate('home');
  }
});

document.getElementById('reqPrevLine').addEventListener('click', () => {
  if (state.reqStep > 1) setRequestStep(state.reqStep - 1);
});

document.getElementById('btnVoiceNote').addEventListener('click', () => {
  state.voiceRecording = !state.voiceRecording;
  if (state.voiceRecording) state.voiceSec = 1;
  syncRequestUI();
});

document.getElementById('btnPhotoAttach').addEventListener('click', () => {
  state.reqPhotoAttached = !state.reqPhotoAttached;
  syncRequestUI();
});

document.getElementById('btnStep1Next').addEventListener('click', () => setRequestStep(2));
document.getElementById('btnStep2Next').addEventListener('click', () => setRequestStep(3));

document.getElementById('btnAnywhere').addEventListener('click', () => {
  state.reqAnywhere = !state.reqAnywhere;
  syncRequestUI();
});

document.getElementById('btnBudgetMinus').addEventListener('click', () => {
  state.reqBudget = Math.max(20, state.reqBudget - 10);
  syncRequestUI();
});

document.getElementById('btnBudgetPlus').addEventListener('click', () => {
  state.reqBudget = Math.min(2000, state.reqBudget + 10);
  syncRequestUI();
});

document.querySelectorAll('.pay-opt').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.reqPay = btn.dataset.pay;
    syncRequestUI();
  });
});

document.getElementById('btnSendRequest').addEventListener('click', () => {
  state.sendConfirmed = true;
  syncRequestUI();
});

document.getElementById('btnGoTrackFromSend').addEventListener('click', () => {
  state.sendConfirmed = false;
  state.trackMode = 'live';
  state.sheetExpanded = false;
  trackAgent.setProgress(HERO_ROUTE.totalMeters * 0.28, graph);
  navigate('tracking');
});

// ==========================================================================
// SCREEN 3: LIVE TRACKING LOGIC
// ==========================================================================
function setEtaValue(newText, unitText) {
  const digitEl = document.getElementById('etaDigit');
  const unitEl = document.getElementById('etaUnit');
  if (digitEl.textContent !== String(newText)) {
    digitEl.textContent = String(newText);
    digitEl.classList.remove('is-rolling');
    void digitEl.offsetWidth;
    digitEl.classList.add('is-rolling');
  }
  unitEl.textContent = unitText;
}

function updateTrackingUI() {
  const sheet = document.getElementById('trackSheet');
  const details = document.getElementById('trackDetails');
  const arrivalHero = document.getElementById('arrivalHero');
  const whoEl = document.getElementById('trackWho');
  const fillEl = document.getElementById('trackProgressFill');
  const barEl = document.getElementById('trackProgressBar');
  const toggleBtn = document.getElementById('btnToggleSheet');

  sheet.dataset.expanded = state.sheetExpanded ? 'true' : 'false';
  sheet.dataset.mode = state.trackMode;
  details.hidden = !state.sheetExpanded;
  toggleBtn.setAttribute('aria-expanded', state.sheetExpanded ? 'true' : 'false');

  if (state.trackMode === 'arrived') {
    arrivalHero.hidden = false;
    setEtaValue('وصل', '');
    whoEl.textContent = 'كريم وصل عند الباب';
    fillEl.style.width = '100%';
    barEl.setAttribute('aria-valuenow', '100');
  } else if (state.trackMode === 'lost') {
    arrivalHero.hidden = true;
    setEtaValue('—', 'آخر ظهور منذ 2 د');
    whoEl.textContent = 'إشارة كريم مقطوعة';
    fillEl.style.width = '54%';
    barEl.setAttribute('aria-valuenow', '54');
  } else {
    arrivalHero.hidden = true;
    const remM = Math.max(0, HERO_ROUTE.totalMeters - trackAgent.distance);
    const etaMin = Math.max(1, Math.ceil(remM / 180));
    const pct = Math.max(12, Math.min(98, Math.round((trackAgent.distance / Math.max(1, HERO_ROUTE.totalMeters)) * 100)));
    setEtaValue(etaMin, 'د');
    whoEl.textContent = 'كريم في الطريق';
    fillEl.style.width = `${pct}%`;
    barEl.setAttribute('aria-valuenow', String(pct));
  }

  document.getElementById('trOrderText').textContent = state.reqText.includes('فلتر زيت')
    ? 'فلتر زيت موتور + بوجيهين'
    : shortSummary(state.reqText, 30);
  document.getElementById('trShopText').textContent = state.reqAnywhere ? 'أي مكان قريب' : state.reqShop;
  document.getElementById('trTotalText').textContent = `${state.reqBudget + 25} ج.م • ${PAY_LABELS[state.reqPay]}`;

  trackMap.cam.offsetY = state.sheetExpanded ? -160 : state.trackMode === 'arrived' ? -150 : -100;
}

document.getElementById('btnTrackBack').addEventListener('click', () => navigate('home'));

document.getElementById('btnToggleSheet').addEventListener('click', () => {
  state.sheetExpanded = !state.sheetExpanded;
  updateTrackingUI();
  renderStudioSubControls();
});

document.getElementById('btnCallCourier').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  btn.textContent = 'جاري الاتصال بكريم...';
  setTimeout(() => {
    btn.textContent = 'اتصل بكريم';
  }, 1500);
});

// ==========================================================================
// SCREEN 4: COURIER OFFER LOGIC
// ==========================================================================
function syncOfferUI() {
  const sec = Math.max(0, state.offerSec);
  document.getElementById('offerTimerSec').textContent = `${sec} ث`;
  document.getElementById('offerTimerFill').style.width = `${Math.round((sec / 45) * 100)}%`;

  const drawer = document.getElementById('offerDrawer');
  const moreBtn = document.getElementById('btnOfferDetails');
  const moreIcon = document.getElementById('offerMoreIcon');
  drawer.hidden = !state.offerExpanded;
  moreBtn.setAttribute('aria-expanded', state.offerExpanded ? 'true' : 'false');
  moreIcon.textContent = state.offerExpanded ? '−' : '+';

  const accBtn = document.getElementById('btnOfferAccept');
  const decBtn = document.getElementById('btnOfferDecline');
  if (state.offerStatus === 'accepted') {
    accBtn.textContent = 'تم قبول الطلب';
    decBtn.hidden = true;
  } else if (state.offerStatus === 'declined') {
    accBtn.textContent = 'عرض طلب تاني';
    decBtn.hidden = true;
  } else {
    accBtn.textContent = 'قبول الطلب';
    decBtn.hidden = false;
  }
}

document.getElementById('btnOfferDetails').addEventListener('click', () => {
  state.offerExpanded = !state.offerExpanded;
  syncOfferUI();
  renderStudioSubControls();
});

document.getElementById('btnOfferAccept').addEventListener('click', () => {
  state.offerStatus = state.offerStatus === 'pending' ? 'accepted' : 'pending';
  if (state.offerStatus === 'pending') state.offerSec = 38;
  syncOfferUI();
});

document.getElementById('btnOfferDecline').addEventListener('click', () => {
  state.offerStatus = 'declined';
  syncOfferUI();
});

// ==========================================================================
// SCREEN 5: DASHBOARD LOGIC
// ==========================================================================
function getSelectedOrder() {
  return DASH_ORDERS.find((o) => o.id === state.selectedOrderId) || DASH_ORDERS[0];
}

function rankCouriersForOrder(order) {
  const shopNode = graph.snapLonLat(order.shopLon, order.shopLat);
  const shopPos = graph.nodes[shopNode];

  return dashCouriers
    .map((c) => {
      const distM = Math.round(Math.hypot(c.agent.x - shopPos.x, c.agent.y - shopPos.y));
      const floatOk = order.payLabel !== 'كاش' || c.cashFloat >= order.budget;
      let rankTier = 0;
      let statusWord = 'متاح';
      let canAssign = true;
      if (c.status === 'free' && floatOk) {
        rankTier = 0;
        statusWord = `عهدة ${c.cashFloat} ج.م`;
      } else if (c.status === 'free' && !floatOk) {
        rankTier = 1;
        statusWord = `العهدة لا تكفي (${c.cashFloat} ج.م)`;
        canAssign = false;
      } else if (c.status === 'busy') {
        rankTier = 2;
        statusWord = 'مشغول في طلب';
        canAssign = false;
      } else {
        rankTier = 3;
        statusWord = `إشارة مقطوعة منذ ${c.lastSeenMin} د`;
        canAssign = false;
      }
      return { ...c, distM, rankTier, statusWord, canAssign };
    })
    .sort((a, b) => a.rankTier - b.rankTier || a.distM - b.distM);
}

function fmtDist(m) {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} كم` : `${m} م`;
}

function renderDashboardPanels() {
  const order = getSelectedOrder();
  const ranked = rankCouriersForOrder(order);
  const top3 = ranked.slice(0, 3);
  const others = ranked.slice(3);

  // Ensure a valid default courier is selected
  if (!ranked.some((c) => c.id === state.chosenCourierId)) {
    state.chosenCourierId = top3[0].id;
  }
  const chosen = ranked.find((c) => c.id === state.chosenCourierId) || top3[0];

  // Queue column: strictly name, place, waiting time ONLY
  document.getElementById('dashQueueCount').textContent = `${DASH_ORDERS.length} طلبات`;
  const qList = document.getElementById('dashQueueList');
  qList.innerHTML = DASH_ORDERS.map(
    (o) => `
    <button type="button" class="q-row ${o.id === order.id ? 'is-selected' : ''}" data-order-id="${o.id}" role="option" aria-selected="${o.id === order.id}">
      <div class="q-top">
        <span class="q-name">${o.customer}</span>
        <span class="q-wait">${o.waitMin} د</span>
      </div>
      <div class="q-place">${o.place}</div>
    </button>
  `
  ).join('');

  qList.querySelectorAll('.q-row').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedOrderId = btn.dataset.orderId;
      const nextRanked = rankCouriersForOrder(getSelectedOrder());
      state.chosenCourierId = nextRanked[0].id;
      renderDashboardPanels();
      renderDashMap();
    });
  });

  // Selected order header + Top 3 best couriers next to it
  document.getElementById('dashSelName').textContent = order.customer;
  document.getElementById('dashSelMeta').textContent = `${order.place} • ${order.budget} ج.م`;

  const makeCourierRow = (c) => `
    <button type="button" class="c-row ${c.id === chosen.id ? 'is-selected' : ''}" data-courier-id="${c.id}">
      <div class="c-info">
        <span class="c-name">${c.name}</span>
        <span class="c-meta">${c.statusWord}</span>
      </div>
      <span class="c-dist">${fmtDist(c.distM)}</span>
    </button>
  `;

  const top3List = document.getElementById('dashTop3List');
  top3List.innerHTML = top3.map(makeCourierRow).join('');

  const othersList = document.getElementById('dashOthersList');
  othersList.innerHTML = others.map(makeCourierRow).join('');
  othersList.hidden = !state.dashOthersOpen;

  const othersToggle = document.getElementById('btnDashOthers');
  document.getElementById('dashOthersLabel').textContent = `باقي المناديب (${others.length})`;
  othersToggle.setAttribute('aria-expanded', state.dashOthersOpen ? 'true' : 'false');

  document.querySelectorAll('#dashAssignCol .c-row').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.chosenCourierId = btn.dataset.courierId;
      renderDashboardPanels();
      renderDashMap();
    });
  });

  const assignBtn = document.getElementById('btnDashAssign');
  const statusEl = document.getElementById('dashAssignStatus');
  if (order.assignedTo) {
    statusEl.hidden = false;
    statusEl.textContent = `تم إرسال العرض إلى ${order.assignedTo}`;
    assignBtn.textContent = 'تغيير المندوب';
    assignBtn.disabled = !chosen.canAssign;
  } else {
    statusEl.hidden = true;
    assignBtn.textContent = chosen.canAssign ? `تعيين ${chosen.name}` : `لا يمكن تعيين ${chosen.name}`;
    assignBtn.disabled = !chosen.canAssign;
  }
}

document.getElementById('btnDashOthers').addEventListener('click', () => {
  state.dashOthersOpen = !state.dashOthersOpen;
  renderDashboardPanels();
});

document.getElementById('btnDashAssign').addEventListener('click', () => {
  const order = getSelectedOrder();
  const ranked = rankCouriersForOrder(order);
  const chosen = ranked.find((c) => c.id === state.chosenCourierId);
  if (!chosen || !chosen.canAssign) return;
  order.assignedTo = chosen.name;
  renderDashboardPanels();
  renderDashMap();
});

document.getElementById('btnDashToggleDir').addEventListener('click', () => {
  setDirection(state.dir === 'a' ? 'b' : 'a');
});

document.getElementById('btnDashBackPhone').addEventListener('click', () => {
  navigate('home');
});

// ==========================================================================
// EVERY SCREEN HAS: LOADING / EMPTY / ERROR / OFFLINE
// ==========================================================================
function renderStateOverlay() {
  const el = document.getElementById('phoneStateOverlay');
  if (!el || state.appState === 'normal' || state.screen === 'dashboard') {
    if (el) {
      el.hidden = true;
      el.classList.remove('is-banner');
    }
    return;
  }

  el.hidden = false;
  el.classList.remove('is-banner');

  if (state.appState === 'loading') {
    el.innerHTML = `
      <div class="skel-stack">
        <div class="skel-block" style="height:180px"></div>
        <div class="skel-block" style="height:56px"></div>
        <div class="skel-block" style="height:120px"></div>
        <div class="skel-block" style="height:54px"></div>
      </div>
    `;
  } else if (state.appState === 'empty') {
    el.innerHTML = `
      <div class="state-art">${ILLUSTRATIONS.other}</div>
      <div class="state-title">مفيش طلبات دلوقتي</div>
      <div class="state-msg">أول ما تبعت طلب هتلاقي كل تفاصيله وحركة المندوب هنا.</div>
      <button type="button" class="btn-primary" id="btnStateReset">ابدأ طلب جديد</button>
    `;
  } else if (state.appState === 'error') {
    el.innerHTML = `
      <div class="state-title">معرفناش نحمّل البيانات</div>
      <div class="state-msg">حصل عطل مؤقت في الاتصال. مفيش أي مبلغ اتخصم منك، جرب تاني دلوقتي.</div>
      <button type="button" class="btn-primary" id="btnStateReset">حاول تاني</button>
    `;
  } else if (state.appState === 'offline') {
    el.classList.add('is-banner');
    el.innerHTML = `
      <div class="state-msg" style="max-width:none; color:var(--ink); font-weight:700;">مفيش اتصال بالإنترنت — بنحاول نرجع تلقائي</div>
      <button type="button" class="btn-inline" id="btnStateReset">تحديث</button>
    `;
  }

  const resetBtn = document.getElementById('btnStateReset');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => setAppState('normal'));
  }
}

function setAppState(next) {
  state.appState = next;
  document.querySelectorAll('[data-app-state]').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.appState === next);
  });
  renderStateOverlay();
}

// ==========================================================================
// STUDIO CONTROLS (Desktop helper)
// ==========================================================================
function renderStudioSubControls() {
  const wrap = document.getElementById('studioSubControls');
  const group = document.getElementById('studioSubGroup');
  if (!wrap || !group) return;

  if (state.screen === 'request') {
    group.hidden = false;
    wrap.innerHTML = `
      <button type="button" class="studio-chip ${state.reqStep === 1 && !state.sendConfirmed ? 'is-active' : ''}" data-sub="req-1">1. إيه</button>
      <button type="button" class="studio-chip ${state.reqStep === 2 && !state.sendConfirmed ? 'is-active' : ''}" data-sub="req-2">2. منين</button>
      <button type="button" class="studio-chip ${state.reqStep === 3 && !state.sendConfirmed ? 'is-active' : ''}" data-sub="req-3">3. الميزانية</button>
    `;
  } else if (state.screen === 'tracking') {
    group.hidden = false;
    wrap.innerHTML = `
      <button type="button" class="studio-chip ${state.trackMode === 'live' && !state.sheetExpanded ? 'is-active' : ''}" data-sub="tr-collapsed">مطوي</button>
      <button type="button" class="studio-chip ${state.trackMode === 'live' && state.sheetExpanded ? 'is-active' : ''}" data-sub="tr-expanded">مفتوح</button>
      <button type="button" class="studio-chip ${state.trackMode === 'arrived' ? 'is-active' : ''}" data-sub="tr-arrived">وصل</button>
      <button type="button" class="studio-chip ${state.trackMode === 'lost' ? 'is-active' : ''}" data-sub="tr-lost">إشارة مقطوعة</button>
    `;
  } else if (state.screen === 'offer') {
    group.hidden = false;
    wrap.innerHTML = `
      <button type="button" class="studio-chip ${!state.offerExpanded ? 'is-active' : ''}" data-sub="of-glance">نظرة سريعة</button>
      <button type="button" class="studio-chip ${state.offerExpanded ? 'is-active' : ''}" data-sub="of-details">التفاصيل</button>
    `;
  } else {
    group.hidden = true;
    wrap.innerHTML = '';
    return;
  }

  wrap.querySelectorAll('[data-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const k = btn.dataset.sub;
      if (k === 'req-1') setRequestStep(1);
      if (k === 'req-2') setRequestStep(2);
      if (k === 'req-3') setRequestStep(3);
      if (k === 'tr-collapsed') {
        state.trackMode = 'live';
        state.sheetExpanded = false;
        updateTrackingUI();
        renderStudioSubControls();
      }
      if (k === 'tr-expanded') {
        state.trackMode = 'live';
        state.sheetExpanded = true;
        updateTrackingUI();
        renderStudioSubControls();
      }
      if (k === 'tr-arrived') {
        state.trackMode = 'arrived';
        state.sheetExpanded = false;
        trackAgent.setProgress(HERO_ROUTE.totalMeters, graph);
        updateTrackingUI();
        renderStudioSubControls();
      }
      if (k === 'tr-lost') {
        state.trackMode = 'lost';
        state.sheetExpanded = false;
        updateTrackingUI();
        renderStudioSubControls();
      }
      if (k === 'of-glance') {
        state.offerExpanded = false;
        syncOfferUI();
        renderStudioSubControls();
      }
      if (k === 'of-details') {
        state.offerExpanded = true;
        syncOfferUI();
        renderStudioSubControls();
      }
    });
  });
}

document.querySelectorAll('[data-set-dir]').forEach((btn) => {
  btn.addEventListener('click', () => setDirection(btn.dataset.setDir));
});

document.querySelectorAll('[data-nav]').forEach((btn) => {
  btn.addEventListener('click', () => navigate(btn.dataset.nav));
});

document.querySelectorAll('[data-app-state]').forEach((btn) => {
  btn.addEventListener('click', () => setAppState(btn.dataset.appState));
});

// ==========================================================================
// MAP RENDERERS + 60FPS ANIMATION LOOP
// ==========================================================================
let pulsePhase = 0;

function renderHomeMap() {
  if (state.dir !== 'b') return;
  homeMap.setTarget(homeCruiser.x - 10, homeCruiser.y + 55, 0.72, false);
  homeMap.render(
    (ctx, { projectPt, projectAngle, theme }) => {
      drawSplitRoute(ctx, HERO_ROUTE, homeCruiser.distance, projectPt, theme, {
        nightGlow: true,
        width: 5,
      });
      const sp = projectPt(homeCruiser.x, homeCruiser.y);
      const ang = projectAngle(homeCruiser.x, homeCruiser.y, homeCruiser.angle);
      drawMotorcycleMarker(ctx, sp.x, sp.y, ang, {
        size: 46,
        status: 'live',
        dark: true,
        headlight: true,
        pulse: pulsePhase,
      });
    },
    {
      hideAttribution: true,
      maxLabels: 3,
      labelMinY: 62,
      getObstacles: (_ctx, { projectPt }) => {
        const b = projectPt(homeCruiser.x, homeCruiser.y);
        return [{ x: b.x, y: b.y, w: 72, h: 72 }];
      },
    }
  );
}

function renderReqMiniMap() {
  const isNight = state.dir === 'b';
  const label = state.reqAnywhere ? 'أي مكان قريب' : 'محل قطع غيار الترعة';
  reqMiniMap.setTarget(shopNodePos.x, shopNodePos.y, 0.78, true);
  reqMiniMap.render(
    (ctx, { projectPt, width }) => {
      const sp = projectPt(shopNodePos.x, shopNodePos.y);
      drawPlacePin(ctx, sp.x, sp.y, {
        label,
        type: 'shop',
        dark: isNight,
        canvasWidth: width,
      });
    },
    {
      maxLabels: 3,
      labelMinY: 22,
      getObstacles: (ctx, { projectPt }) => {
        const sp = projectPt(shopNodePos.x, shopNodePos.y);
        return getPinObstacleBox(ctx, sp.x, sp.y, label);
      },
    }
  );
}

function renderTrackMap() {
  const isNight = state.dir === 'b';
  const isLost = state.trackMode === 'lost';
  const isArrived = state.trackMode === 'arrived';

  // Camera looks slightly ahead in direction of travel (binding VISUAL_RULES)
  if (!trackMap.userPanned) {
    const lookAhead = isArrived ? 0 : 70;
    const tx = trackAgent.x + Math.cos(trackAgent.angle) * lookAhead;
    const ty = trackAgent.y + Math.sin(trackAgent.angle) * lookAhead;
    trackMap.setTarget(tx, ty, isArrived ? 0.96 : 0.84, false);
  }

  trackMap.render(
    (ctx, { projectPt, projectAngle, theme, width }) => {
      drawSplitRoute(ctx, HERO_ROUTE, trackAgent.distance, projectPt, theme, {
        nightGlow: isNight,
        width: 5.5,
      });

      const shopSp = projectPt(shopNodePos.x, shopNodePos.y);
      const homeSp = projectPt(homeNodePos.x, homeNodePos.y);
      drawPlacePin(ctx, shopSp.x, shopSp.y, { label: 'محل قطع غيار الترعة', type: 'shop', dark: isNight, canvasWidth: width });
      drawPlacePin(ctx, homeSp.x, homeSp.y, {
        label: 'البيت',
        type: 'dest',
        dark: isNight,
        pulse: isArrived ? pulsePhase : 0,
        canvasWidth: width,
      });

      const bikeSp = projectPt(trackAgent.x, trackAgent.y);
      const bikeAng = projectAngle(trackAgent.x, trackAgent.y, trackAgent.angle);
      drawMotorcycleMarker(ctx, bikeSp.x, bikeSp.y, bikeAng, {
        size: 48,
        status: isLost ? 'lost' : 'live',
        dark: isNight,
        headlight: isNight && !isLost,
        pulse: pulsePhase,
      });
    },
    {
      attrTop: state.sheetExpanded ? 340 : 540,
      getObstacles: (ctx, { projectPt }) => {
        const s = projectPt(shopNodePos.x, shopNodePos.y);
        const h = projectPt(homeNodePos.x, homeNodePos.y);
        const b = projectPt(trackAgent.x, trackAgent.y);
        return [
          ...getPinObstacleBox(ctx, s.x, s.y, 'محل قطع غيار الترعة'),
          ...getPinObstacleBox(ctx, h.x, h.y, 'البيت'),
          { x: b.x, y: b.y, w: 68, h: 68 },
        ];
      },
    }
  );
}

function renderDashMap() {
  const isNight = state.dir === 'b';
  const order = getSelectedOrder();
  const shopNode = graph.snapLonLat(order.shopLon, order.shopLat);
  const destNode = graph.snapLonLat(order.lon, order.lat);
  const orderRoute = graph.shortestPath(shopNode, destNode);
  const chosen = dashCouriers.find((c) => c.id === state.chosenCourierId);

  let approachRoute = null;
  if (chosen && chosen.status !== 'lost') {
    const cNode = graph.snapXY(chosen.agent.x, chosen.agent.y);
    approachRoute = graph.shortestPath(cNode, shopNode);
  }

  const shopPt = graph.nodes[shopNode];
  const destPt = graph.nodes[destNode];

  dashMap.render(
    (ctx, { projectPt, projectAngle, theme, width }) => {
      if (approachRoute) {
        drawSplitRoute(ctx, approachRoute, 0, projectPt, theme, {
          dashed: true,
          hidePast: true,
          width: 4,
          nightGlow: isNight,
        });
      }
      drawSplitRoute(ctx, orderRoute, 0, projectPt, theme, {
        hidePast: true,
        width: 5.5,
        nightGlow: isNight,
      });

      const sSp = projectPt(shopPt.x, shopPt.y);
      const dSp = projectPt(destPt.x, destPt.y);
      drawPlacePin(ctx, sSp.x, sSp.y, { label: order.place, type: 'shop', dark: isNight, canvasWidth: width });
      drawPlacePin(ctx, dSp.x, dSp.y, { label: order.customer, type: 'dest', dark: isNight, pulse: pulsePhase, canvasWidth: width });

      for (const c of dashCouriers) {
        const sp = projectPt(c.agent.x, c.agent.y);
        const ang = projectAngle(c.agent.x, c.agent.y, c.agent.angle);
        drawMotorcycleMarker(ctx, sp.x, sp.y, ang, {
          size: c.id === state.chosenCourierId ? 44 : 38,
          status: c.status,
          selected: c.id === state.chosenCourierId,
          dark: isNight,
          headlight: isNight && c.status !== 'lost',
          pulse: pulsePhase,
        });
      }
    },
    {
      maxLabels: 8,
      getObstacles: (ctx, { projectPt }) => {
        const s = projectPt(shopPt.x, shopPt.y);
        const d = projectPt(destPt.x, destPt.y);
        const obs = [
          ...getPinObstacleBox(ctx, s.x, s.y, order.place),
          ...getPinObstacleBox(ctx, d.x, d.y, order.customer),
        ];
        for (const c of dashCouriers) {
          const cp = projectPt(c.agent.x, c.agent.y);
          obs.push({ x: cp.x, y: cp.y, w: 54, h: 54 });
        }
        return obs;
      },
    }
  );
}

function renderAllMaps(dtMs) {
  if (state.screen === 'home' && state.dir === 'b') {
    homeMap.stepCamera(dtMs, reducedMotion);
    renderHomeMap();
  } else if (state.screen === 'request' && state.reqStep === 2) {
    renderReqMiniMap();
  } else if (state.screen === 'tracking') {
    trackMap.stepCamera(dtMs, reducedMotion);
    renderTrackMap();
  } else if (state.screen === 'dashboard') {
    dashMap.stepCamera(dtMs, reducedMotion);
    renderDashMap();
  }
}

let lastTs = performance.now();
let offerAccum = 0;
let voiceAccum = 0;

function tick(now) {
  const dt = Math.min(64, Math.max(0, now - lastTs));
  lastTs = now;
  pulsePhase = (pulsePhase + dt / 1800) % 1;

  if (state.screen === 'home' && state.dir === 'b') {
    homeCruiser.update(dt, graph, false);
  }

  if (state.screen === 'tracking' && state.trackMode === 'live') {
    trackAgent.update(dt, graph, false);
    if (trackAgent.arrived) {
      state.trackMode = 'arrived';
    }
    updateTrackingUI();
  }

  if (state.screen === 'dashboard') {
    for (const c of dashCouriers) {
      if (c.status !== 'lost') c.agent.update(dt, graph, false);
    }
  }

  if (state.screen === 'offer' && state.offerStatus === 'pending') {
    offerAccum += dt;
    if (offerAccum >= 1000) {
      offerAccum -= 1000;
      state.offerSec = state.offerSec > 1 ? state.offerSec - 1 : 45;
      syncOfferUI();
    }
  }

  if (state.voiceRecording) {
    voiceAccum += dt;
    if (voiceAccum >= 1000) {
      voiceAccum -= 1000;
      state.voiceSec = Math.min(59, state.voiceSec + 1);
      syncRequestUI();
    }
  }

  renderAllMaps(dt);
  requestAnimationFrame(tick);
}

// ==========================================================================
// BOOT & VERIFICATION HOOKS
// ==========================================================================
function init() {
  mountIllustrations();
  renderHome();
  syncRequestUI();
  syncOfferUI();
  renderDashboardPanels();

  const params = new URLSearchParams(window.location.search);
  const initDir = params.get('dir') === 'b' ? 'b' : 'a';
  const initView = params.get('view') || 'home';
  setDirection(initDir);
  navigate(initView);

  window.addEventListener('resize', () => {
    resizeVisibleMaps();
    renderAllMaps(0);
  });

  requestAnimationFrame(tick);
}

window.__explore = {
  setDirection,
  navigate,
  setRequestStep,
  setAppState,
  setSheetExpanded: (v) => {
    state.sheetExpanded = !!v;
    updateTrackingUI();
    renderAllMaps(0);
  },
  setTrackMode: (mode) => {
    state.trackMode = mode;
    if (mode === 'arrived') {
      trackAgent.setProgress(HERO_ROUTE.totalMeters, graph);
    } else if (mode === 'live') {
      trackAgent.setProgress(HERO_ROUTE.totalMeters * 0.28, graph);
    }
    updateTrackingUI();
    renderAllMaps(0);
  },
  setOfferExpanded: (v) => {
    state.offerExpanded = !!v;
    syncOfferUI();
  },
  setDashOthersOpen: (v) => {
    state.dashOthersOpen = !!v;
    renderDashboardPanels();
  },
  getTrackingTelemetry: () => ({
    distanceMeters: trackAgent.distance,
    totalMeters: HERO_ROUTE.totalMeters,
    etaText: document.getElementById('etaDigit').textContent,
  }),
};

init();
