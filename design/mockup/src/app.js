import {
  MapGraph,
  MapCanvas,
  CourierTrackAgent,
  drawMotorcycleMarker,
  drawSplitRoute,
  drawPlacePin,
  getPinObstacleBox,
} from './map-engine.js';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const osmData = window.__MINYA_OSM__;
const graph = new MapGraph(osmData);

const easeOutCubic = (t) => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);
const easeInOutCubic = (t) => {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};

// Real Minya al-Qamh street coordinates from OSM
const PLACES = {
  home: { label: 'البيت', street: 'شارع سعد زغلول، منيا القمح', area: 'منيا القمح • سعد زغلول', lon: 31.34723, lat: 30.51500 },
  work: { label: 'الشغل', street: 'شارع وجيه أباظة، قرب المحطة', area: 'منيا القمح • وجيه أباظة', lon: 31.35208, lat: 30.51802 },
  shop: { label: 'محل قطع غيار الترعة', street: 'شارع الرشيدى', lon: 31.34658, lat: 30.50899 },
};

const NODE_HOME = graph.snapLonLat(PLACES.home.lon, PLACES.home.lat);
const NODE_WORK = graph.snapLonLat(PLACES.work.lon, PLACES.work.lat);
const NODE_SHOP = graph.snapLonLat(PLACES.shop.lon, PLACES.shop.lat);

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

// Pure shortest path on real Minya al-Qamh OSM road graph: محل قطع غيار الترعة -> البيت
const HERO_ROUTE = graph.shortestPath(NODE_SHOP, NODE_HOME);

// F4 + F9: Single source-of-truth order shared across phone flow AND dashboard (no medicine, no brands)
const PRIMARY_ORDER = {
  id: 'ord-1',
  customer: 'سلمى',
  requestText: 'فلتر زيت موتور + بوجيهين، ولو النوع العادي خلصان هات نفس المقاس من غير زيادة كبيرة.',
  shortItems: 'فلتر زيت موتور + بوجيهين',
  summary: 'فلتر زيت موتور + بوجيهين من محل قطع غيار الترعة',
  shopName: 'محل قطع غيار الترعة',
  shopStreet: 'شارع الرشيدى',
  shopLon: 31.34658,
  shopLat: 30.50899,
  street: 'شارع سعد زغلول',
  lon: 31.34723,
  lat: 30.51500,
  waitMin: 14,
  budget: 120,
  actualPrice: 165,
  deliveryFee: 25,
  payment: 'cash',
  payLabel: 'كاش',
  assignedTo: null,
};

const PAY_LABELS = {
  cash: { short: 'كاش', full: 'كاش عند الاستلام' },
  vodafone: { short: 'فودافون كاش', full: 'فودافون كاش' },
  instapay: { short: 'إنستاباي', full: 'إنستاباي' },
};

const state = {
  view: 'home',
  selectedAddress: 'home',
  anywhere: false,
  photos: ['parts-box'],
  trackMode: 'live',
  sheetExpanded: false,
  selectedOrderId: PRIMARY_ORDER.id,
  chosenCourierId: null,
  // F12 motion timelines
  trackOpenElapsedMs: 750,
  trackOpenDurationMs: 750,
  trackFrozen: false,
  trackFrozenDrawFrac: 1,
  lastEtaMin: 4,
  sendAnimActive: false,
  sendAnimProgress: 0,
  sendAnimFrozen: false,
};

// ============================================================
// F2 & F9: HANDWRITTEN PRE-PURCHASE PRICE NOTE & PARTS PHOTO THUMBNAILS (ZERO NETWORK)
// ============================================================

function renderPrePurchaseNote(canvas, actualPrice = PRIMARY_ORDER.actualPrice) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const scale = w / 260;

  ctx.save();
  // Warm cream notepad paper photo (handwritten shop price note — BEFORE purchase, NO paid wording)
  ctx.fillStyle = '#FBF9F2';
  ctx.fillRect(0, 0, w, h);

  // Subtle horizontal notebook lines
  ctx.strokeStyle = '#E5E1D5';
  ctx.lineWidth = 1;
  for (let y = 38 * scale; y < h - 12 * scale; y += 22 * scale) {
    ctx.beginPath();
    ctx.moveTo(14 * scale, y);
    ctx.lineTo(w - 14 * scale, y);
    ctx.stroke();
  }

  // Top amber/ink stamp: "السعر قبل الشراء"
  ctx.fillStyle = '#14171C';
  ctx.fillRect(14 * scale, 10 * scale, 106 * scale, 20 * scale);
  ctx.fillStyle = '#FFC629';
  ctx.font = `700 ${9.5 * scale}px Alexandria, sans-serif`;
  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  ctx.fillText('السعر قبل الشراء', 67 * scale, 23 * scale);

  // Shop name on top-right
  ctx.fillStyle = '#14171C';
  ctx.textAlign = 'right';
  ctx.font = `700 ${11.5 * scale}px Alexandria, sans-serif`;
  ctx.fillText(PRIMARY_ORDER.shopName, w - 14 * scale, 24 * scale);

  ctx.fillStyle = '#4A5260';
  ctx.font = `500 ${9.5 * scale}px Alexandria, sans-serif`;
  ctx.fillText(`${PRIMARY_ORDER.shopStreet} — منيا القمح`, w - 14 * scale, 48 * scale);

  const filterPrice = actualPrice - 70;
  const lines = [
    ['فلتر زيت موتور (قطعة 1)', `${filterPrice} ج.م`],
    ['بوجيهات موتور (2 قطعة)', '70 ج.م'],
  ];

  let y = 78 * scale;
  ctx.fillStyle = '#14171C';
  ctx.font = `600 ${10.5 * scale}px Alexandria, sans-serif`;
  for (const [label, val] of lines) {
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    ctx.fillText(label, w - 14 * scale, y);
    ctx.textAlign = 'left';
    ctx.direction = 'rtl';
    ctx.fillText(val, 14 * scale, y);
    y += 26 * scale;
  }

  // Divider pen stroke
  ctx.strokeStyle = '#14171C';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(14 * scale, y - 6 * scale);
  ctx.lineTo(w - 14 * scale, y - 6 * scale);
  ctx.stroke();

  y += 16 * scale;
  ctx.font = `700 ${12.5 * scale}px Alexandria, sans-serif`;
  ctx.textAlign = 'right';
  ctx.direction = 'rtl';
  ctx.fillText('السعر المطلوب للشراء', w - 14 * scale, y);
  ctx.textAlign = 'left';
  ctx.direction = 'rtl';
  ctx.fillText(`${actualPrice} ج.م`, 14 * scale, y);

  y += 24 * scale;
  ctx.fillStyle = '#4A5260';
  ctx.font = `500 ${9 * scale}px Alexandria, sans-serif`;
  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  ctx.fillText('تسعيرة من البائع — لم يتم الشراء بعد', w / 2, y);

  ctx.restore();
}

function makePhotoThumbDataUrl(kind) {
  const c = document.createElement('canvas');
  c.width = 136;
  c.height = 136;
  const ctx = c.getContext('2d');
  if (kind === 'parts-box') {
    // Clean spare-parts box & spark plug photo stub (F9: everyday errand, zero medicine, zero brands)
    ctx.fillStyle = '#E6E9EF';
    ctx.fillRect(0, 0, 136, 136);
    // Oil filter canister silhouette
    ctx.fillStyle = '#232933';
    ctx.fillRect(20, 28, 44, 66);
    ctx.fillStyle = '#D5DBE3';
    ctx.fillRect(24, 22, 36, 8);
    ctx.fillStyle = '#FFC629';
    ctx.fillRect(20, 50, 44, 14);
    // Two spark plug silhouettes beside it
    for (const px of [82, 104]) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(px, 34, 12, 34);
      ctx.strokeStyle = '#9AA5B5';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px, 34, 12, 34);
      ctx.fillStyle = '#5A6372';
      ctx.fillRect(px - 2, 68, 16, 12);
      ctx.fillStyle = '#8C95A3';
      ctx.fillRect(px + 2, 80, 8, 14);
    }
    ctx.fillStyle = '#14171C';
    ctx.font = '700 10.5px Alexandria, sans-serif';
    ctx.textAlign = 'center';
    ctx.direction = 'rtl';
    ctx.fillText('فلتر زيت + 2 بوجيه', 68, 118);
  } else {
    // Handwritten spare-parts list photo stub
    ctx.fillStyle = '#F7F5EE';
    ctx.fillRect(0, 0, 136, 136);
    ctx.strokeStyle = '#D5DBE3';
    ctx.lineWidth = 1;
    for (let y = 26; y < 120; y += 22) {
      ctx.beginPath();
      ctx.moveTo(14, y);
      ctx.lineTo(122, y);
      ctx.stroke();
    }
    ctx.fillStyle = '#14171C';
    ctx.font = '600 11px Alexandria, sans-serif';
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    ctx.fillText('قطع الغيار:', 118, 22);
    ctx.fillText('- فلتر زيت موتور', 118, 44);
    ctx.fillText('- 2 بوجيه عادي', 118, 66);
    ctx.fillText('- مقاس قياسي', 118, 88);
  }
  return c.toDataURL('image/png');
}

// ============================================================
// MAPS: HOME (F1: NO OTHER COURIERS), SEND MOTION, TRACKING (HERO), DASHBOARD
// ============================================================

const homeNodePos = graph.nodes[NODE_HOME];
const homeMap = new MapCanvas(document.getElementById('homeMap'), graph, {
  theme: 'light',
  x: homeNodePos.x,
  y: homeNodePos.y,
  scale: 0.92,
  offsetY: -125,
});

// Send request map (F12: live map revealed beneath the request card as it becomes an order on the map)
const midHeroPt = {
  x: (graph.nodes[NODE_SHOP].x + graph.nodes[NODE_HOME].x) * 0.5,
  y: (graph.nodes[NODE_SHOP].y + graph.nodes[NODE_HOME].y) * 0.5,
};
const sendMap = new MapCanvas(document.getElementById('sendMap'), graph, {
  theme: 'light',
  x: midHeroPt.x,
  y: midHeroPt.y,
  scale: 0.78,
  offsetY: -10,
  interactive: false,
});

// Screen 4 Hero Tracking Map + Courier Agent
const heroCourier = new CourierTrackAgent(HERO_ROUTE, {
  speedMps: 12.5,
  sampleIntervalMs: 1200,
  loop: false,
  startDist: HERO_ROUTE.totalMeters * 0.2,
});

const trackMap = new MapCanvas(document.getElementById('trackMap'), graph, {
  theme: 'light',
  x: heroCourier.x,
  y: heroCourier.y,
  scale: 1.05,
  offsetY: -95,
});

// Screen 5 Admin Dashboard Map + 12 Couriers + 6 Queued Orders
const centerPos = graph.nodes[graph.snapLonLat(31.34654, 30.51193)];
const dashMap = new MapCanvas(document.getElementById('dashMap'), graph, {
  theme: 'dark',
  x: centerPos.x,
  y: centerPos.y,
  scale: 0.62,
  offsetY: 0,
});

// 12 couriers — includes 2 free couriers with float < 120 ج.م to visibly demonstrate F6 ("العهدة لا تكفي")
const COURIER_SEEDS = [
  { id: 'c1', name: 'كريم', status: 'free', cashFloat: 450, lon: 31.3474, lat: 30.5102, dstLon: 31.3450, dstLat: 30.5128 },
  { id: 'c2', name: 'مصطفى', status: 'free', cashFloat: 320, lon: 31.3452, lat: 30.5112, dstLon: 31.3490, dstLat: 30.5130 },
  { id: 'c3', name: 'محمود', status: 'free', cashFloat: 90, lon: 31.3462, lat: 30.5094, dstLon: 31.3492, dstLat: 30.5116 },
  { id: 'c4', name: 'إسلام', status: 'free', cashFloat: 500, lon: 31.3422, lat: 30.5148, dstLon: 31.3460, dstLat: 30.5165 },
  { id: 'c5', name: 'أحمد', status: 'free', cashFloat: 260, lon: 31.3515, lat: 30.5162, dstLon: 31.3478, dstLat: 30.5145 },
  { id: 'c6', name: 'عمرو', status: 'free', cashFloat: 100, lon: 31.3484, lat: 30.5088, dstLon: 31.3508, dstLat: 30.5110 },
  { id: 'c7', name: 'طارق', status: 'busy', cashFloat: 210, lon: 31.3440, lat: 30.5136, dstLon: 31.3505, dstLat: 30.5174 },
  { id: 'c8', name: 'حسام', status: 'busy', cashFloat: 190, lon: 31.3484, lat: 30.5104, dstLon: 31.3418, dstLat: 30.5144 },
  { id: 'c9', name: 'زياد', status: 'busy', cashFloat: 340, lon: 31.3522, lat: 30.5140, dstLon: 31.3466, dstLat: 30.5154 },
  { id: 'c10', name: 'باسم', status: 'busy', cashFloat: 120, lon: 31.3414, lat: 30.5186, dstLon: 31.3472, dstLat: 30.5142 },
  { id: 'c11', name: 'يوسف', status: 'lost', cashFloat: 280, lon: 31.3435, lat: 30.5105, dstLon: 31.3435, dstLat: 30.5105, lastSeenMin: 4 },
  { id: 'c12', name: 'وليد', status: 'lost', cashFloat: 400, lon: 31.3532, lat: 30.5118, dstLon: 31.3532, dstLat: 30.5118, lastSeenMin: 7 },
];

const dashCouriers = COURIER_SEEDS.map((seed, idx) => {
  const nA = graph.snapLonLat(seed.lon, seed.lat);
  const nB = graph.snapLonLat(seed.dstLon, seed.dstLat);
  const p1 = graph.shortestPath(nA, nB);
  const p2 = graph.shortestPath(nB, nA);
  const loopPath = p1.totalMeters > 10 ? concatPaths(p1, p2) : p1;
  const agent = new CourierTrackAgent(loopPath, {
    speedMps: 7.2 + (idx % 4) * 1.1,
    sampleIntervalMs: 1200,
    loop: true,
    startDist: loopPath.totalMeters * ((idx * 0.19) % 0.8),
  });
  return {
    ...seed,
    agent,
    assignedRoute: null,
  };
});

// F4 + F5 + F9: Orders each carry BOTH purchase place (shop) AND customer destination; ord-1 is PRIMARY_ORDER
const dashOrders = [
  PRIMARY_ORDER,
  {
    id: 'ord-2',
    customer: 'هشام',
    summary: '2 كيلو فاكهة + لبن من سوبر ماركت النور',
    shopName: 'سوبر ماركت النور',
    shopStreet: 'شارع المنشية',
    shopLon: 31.34938,
    shopLat: 30.51386,
    street: 'شارع وجيه أباظة',
    waitMin: 11,
    budget: 310,
    payLabel: 'فودافون كاش',
    lon: 31.3518,
    lat: 30.5172,
    assignedTo: null,
  },
  {
    id: 'ord-3',
    customer: 'ندى',
    summary: 'كشاكيل وأقلام رسم من مكتبة المحطة',
    shopName: 'مكتبة المحطة',
    shopStreet: 'شارع الفلكي',
    shopLon: 31.34054,
    shopLat: 30.51408,
    street: 'قرب محطة منيا القمح',
    waitMin: 8,
    budget: 140,
    payLabel: 'إنستاباي',
    lon: 31.3432,
    lat: 30.5160,
    assignedTo: null,
  },
  {
    id: 'ord-4',
    customer: 'تامر',
    summary: 'مفتاح كهرباء + لمبتين من محل أدوات الكهرباء',
    shopName: 'محل أدوات الكهرباء',
    shopStreet: 'شارع الثورة',
    shopLon: 31.34382,
    shopLat: 30.51394,
    street: 'شارع الرشاح',
    waitMin: 5,
    budget: 180,
    payLabel: 'كاش',
    lon: 31.3508,
    lat: 30.5116,
    assignedTo: null,
  },
  {
    id: 'ord-5',
    customer: 'مريم',
    summary: 'عيش بلدي وجبنة قديمة من فرن البلد',
    shopName: 'فرن البلد',
    shopStreet: 'شارع سوق الاثنين',
    shopLon: 31.34677,
    shopLat: 30.51111,
    street: 'شارع المنشية',
    waitMin: 3,
    budget: 95,
    payLabel: 'كاش',
    lon: 31.3493,
    lat: 30.5138,
    assignedTo: null,
  },
  {
    id: 'ord-6',
    customer: 'خالد',
    summary: 'توابل وعسل من عطارة السوق',
    shopName: 'عطارة السوق',
    shopStreet: 'شارع سوق الاثنين',
    shopLon: 31.34677,
    shopLat: 30.51111,
    street: 'شارع سامى أباظة',
    waitMin: 1,
    budget: 260,
    payLabel: 'كاش',
    lon: 31.3418,
    lat: 30.5194,
    assignedTo: null,
  },
].map((o) => {
  const shopNodeId = graph.snapLonLat(o.shopLon, o.shopLat);
  const custNodeId = graph.snapLonLat(o.lon, o.lat);
  o.shopNodeId = shopNodeId;
  o.shopXY = graph.nodes[shopNodeId];
  o.custNodeId = custNodeId;
  o.custXY = graph.nodes[custNodeId];
  o.shopToCustRoute = graph.shortestPath(shopNodeId, custNodeId);
  return o;
});

let previewLegToShop = null;
let previewLegToCust = null;

// ============================================================
// SPRING PHYSICS BOTTOM SHEET (JETPACK COMPOSE REPRODUCIBLE)
// ============================================================

const sheetEl = document.getElementById('trackSheet');
const sheetHandle = document.getElementById('sheetHandle');
const SHEET_HEIGHT = 496;
const SHEET_PEEK_Y = 266; // collapsed live: 230px visible
const SHEET_LOST_Y = 196; // signal lost: 300px visible
const SHEET_ARRIVED_Y = 200; // F3 unboxed arrival: 296px visible (cleanly ends after courier row)
const SHEET_EXPANDED_Y = 0; // expanded: 496px visible

const sheetSpring = {
  y: SHEET_PEEK_Y,
  targetY: SHEET_PEEK_Y,
  vy: 0,
  dragging: false,
  dragStartPointerY: 0,
  dragStartSheetY: SHEET_PEEK_Y,
  lastPointerY: 0,
  lastPointerT: 0,
  flickVy: 0,
};

function getPeekY() {
  if (state.trackMode === 'arrived') return SHEET_ARRIVED_Y;
  if (state.trackMode === 'lost') return SHEET_LOST_Y;
  return SHEET_PEEK_Y;
}

function setSheetExpanded(expanded, customPeek = null) {
  state.sheetExpanded = expanded;
  sheetEl.classList.toggle('is-expanded', expanded);
  const peek = customPeek !== null ? customPeek : getPeekY();
  sheetSpring.targetY = expanded ? SHEET_EXPANDED_Y : peek;
  if (reducedMotion) {
    sheetSpring.y = sheetSpring.targetY;
    sheetSpring.vy = 0;
    sheetEl.style.transform = `translate3d(0, ${sheetSpring.y}px, 0)`;
  }
}

sheetHandle.addEventListener('pointerdown', (e) => {
  sheetSpring.dragging = true;
  sheetSpring.dragStartPointerY = e.clientY;
  sheetSpring.dragStartSheetY = sheetSpring.y;
  sheetSpring.lastPointerY = e.clientY;
  sheetSpring.lastPointerT = performance.now();
  sheetSpring.flickVy = 0;
  sheetHandle.setPointerCapture(e.pointerId);
});

sheetHandle.addEventListener('pointermove', (e) => {
  if (!sheetSpring.dragging) return;
  const dy = e.clientY - sheetSpring.dragStartPointerY;
  const now = performance.now();
  const dt = Math.max(1, now - sheetSpring.lastPointerT);
  sheetSpring.flickVy = ((e.clientY - sheetSpring.lastPointerY) / dt) * 1000;
  sheetSpring.lastPointerY = e.clientY;
  sheetSpring.lastPointerT = now;

  const peek = getPeekY();
  let nextY = sheetSpring.dragStartSheetY + dy;
  if (nextY < SHEET_EXPANDED_Y) nextY = nextY * 0.25;
  if (nextY > peek) nextY = peek + (nextY - peek) * 0.25;
  sheetSpring.y = nextY;
  sheetSpring.targetY = nextY;
  sheetEl.style.transform = `translate3d(0, ${sheetSpring.y.toFixed(1)}px, 0)`;
});

function endSheetDrag(e) {
  if (!sheetSpring.dragging) return;
  sheetSpring.dragging = false;
  const moved = Math.abs(e.clientY - sheetSpring.dragStartPointerY);
  const peek = getPeekY();
  if (moved < 8) {
    setSheetExpanded(!state.sheetExpanded);
  } else if (sheetSpring.flickVy < -320) {
    setSheetExpanded(true);
  } else if (sheetSpring.flickVy > 320) {
    setSheetExpanded(false);
  } else {
    setSheetExpanded(sheetSpring.y < peek * 0.52);
  }
}

sheetHandle.addEventListener('pointerup', endSheetDrag);
sheetHandle.addEventListener('pointercancel', endSheetDrag);
sheetHandle.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    setSheetExpanded(!state.sheetExpanded);
  }
});

function stepSheetSpring(dtSec) {
  if (sheetSpring.dragging) return;
  if (reducedMotion) {
    sheetSpring.y = sheetSpring.targetY;
    sheetSpring.vy = 0;
  } else {
    const stiffness = 320;
    const damping = 28;
    const force = -stiffness * (sheetSpring.y - sheetSpring.targetY) - damping * sheetSpring.vy;
    sheetSpring.vy += force * dtSec;
    sheetSpring.y += sheetSpring.vy * dtSec;
    if (Math.abs(sheetSpring.y - sheetSpring.targetY) < 0.3 && Math.abs(sheetSpring.vy) < 1) {
      sheetSpring.y = sheetSpring.targetY;
      sheetSpring.vy = 0;
    }
  }
  sheetEl.style.transform = `translate3d(0, ${sheetSpring.y.toFixed(1)}px, 0)`;
  const visibleHeight = SHEET_HEIGHT - sheetSpring.y;
  trackMap.cam.offsetY = -visibleHeight * 0.42;
}

// ============================================================
// F12: ROLLING ETA DIGITS
// ============================================================

function setEtaDisplay(valueStr, unitStr = 'د', animateRoll = true) {
  const roller = document.getElementById('etaRoller');
  const unit = document.getElementById('etaUnit');
  clearTimeout(roller._cleanTimer);
  unit.textContent = unitStr;
  unit.style.display = unitStr ? 'inline' : 'none';

  const prev = roller.dataset.val;
  if (prev === valueStr && roller.children.length === 1) return;
  roller.dataset.val = valueStr;

  if (!animateRoll || reducedMotion || !prev) {
    roller.innerHTML = `<span class="eta-digit">${valueStr}</span>`;
    return;
  }

  roller.innerHTML = `<span class="eta-digit roll-out">${prev}</span><span class="eta-digit roll-in">${valueStr}</span>`;
  roller._cleanTimer = setTimeout(() => {
    roller.innerHTML = `<span class="eta-digit">${valueStr}</span>`;
  }, 270);
}

// ============================================================
// F4: SYNC SHARED ORDER FACTS ACROSS ALL SCREENS
// ============================================================

function syncSharedOrderUI() {
  const o = PRIMARY_ORDER;
  const actual = Math.max(o.budget + 45, 165);
  o.actualPrice = actual;
  const diff = actual - o.budget;
  const total = actual + o.deliveryFee;
  const pay = PAY_LABELS[o.payment] || PAY_LABELS.cash;
  o.payLabel = pay.short;

  // Screen 2 budget
  document.getElementById('budgetVal').innerHTML = `<bdi dir="ltr">${o.budget}</bdi> ج.م`;

  // Screen 3 price approval (F2: before purchase)
  document.getElementById('priceShopWho').textContent = `كريم في ${o.shopName}`;
  document.getElementById('prBudget').innerHTML = `<bdi dir="ltr">${o.budget}</bdi> ج.م`;
  document.getElementById('prActual').innerHTML = `<bdi dir="ltr">${actual}</bdi> ج.م`;
  document.getElementById('prDiff').innerHTML = `<bdi dir="ltr">+${diff}</bdi> ج.م`;
  document.getElementById('prTotal').innerHTML = `<bdi dir="ltr">${total}</bdi> ج.م`;

  renderPrePurchaseNote(document.getElementById('receiptThumb'), actual);
  renderPrePurchaseNote(document.getElementById('receiptFull'), actual);

  // Screen 4 tracking & F3 arrival payment text
  document.getElementById('arrivalTotal').innerHTML = `ادفع لكريم <bdi dir="ltr">${total}</bdi> ج.م ${pay.short}`;
  document.getElementById('trackOrderText').textContent = o.shortItems;
  document.getElementById('trackShopText').textContent = `${o.shopName} — ${o.shopStreet}`;
  document.getElementById('trackExpandedTotal').innerHTML = `<bdi dir="ltr">${total}</bdi> ج.م • ${pay.full}`;

  document.getElementById('refusedBanner').classList.remove('show');
  document.getElementById('priceActions').style.display = 'flex';
}

// ============================================================
// SCREEN NAVIGATION
// ============================================================

const stageEl = document.getElementById('stage');

function navigate(view) {
  state.view = view;
  const isDash = view === 'dashboard';
  stageEl.classList.toggle('is-dashboard', isDash);

  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nav === view);
  });

  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  if (!isDash) {
    const screenId = view.startsWith('tracking') ? 'screen-tracking' : `screen-${view}`;
    const el = document.getElementById(screenId);
    if (el) el.classList.add('active');
  }

  // Stop send choreography if leaving request
  if (view !== 'request') {
    state.sendAnimActive = false;
    state.sendAnimFrozen = false;
    document.getElementById('sendStage').classList.remove('active');
  }

  if (view === 'home') {
    homeMap.resize();
    focusSavedAddress(state.selectedAddress, true);
  } else if (view === 'price') {
    syncSharedOrderUI();
  } else if (view === 'tracking') {
    syncSharedOrderUI();
    setTrackingMode('live', true);
    trackMap.resize();
  } else if (view === 'tracking-lost') {
    syncSharedOrderUI();
    setTrackingMode('lost', true);
    trackMap.resize();
  } else if (view === 'tracking-arrived') {
    syncSharedOrderUI();
    setTrackingMode('arrived', true);
    trackMap.resize();
  } else if (view === 'dashboard') {
    dashMap.resize();
    renderDashboardPanels(true);
  }

  try {
    const url = new URL(window.location.href);
    url.searchParams.set('view', view);
    window.history.replaceState(null, '', url.toString());
  } catch (_) {}
}

// ============================================================
// SCREEN 1: HOME (F1: CUSTOMER POSITION ONLY, NO OTHER COURIERS)
// ============================================================

function focusSavedAddress(key, instant = false) {
  state.selectedAddress = key;
  const p = PLACES[key];
  const node = graph.nodes[key === 'home' ? NODE_HOME : NODE_WORK];
  homeMap.setTarget(node.x, node.y, 0.94, instant);
  document.getElementById('homeAreaLabel').textContent = p.area;
  document.querySelectorAll('#savedAddresses .saved-row').forEach((row) => {
    row.classList.toggle('selected', row.dataset.addr === key);
  });
}

document.querySelectorAll('#savedAddresses .saved-row').forEach((row) => {
  row.addEventListener('click', () => focusSavedAddress(row.dataset.addr, false));
});

document.getElementById('btnHomeRecenter').addEventListener('click', () => {
  focusSavedAddress(state.selectedAddress, false);
});

document.getElementById('btnStartRequest').addEventListener('click', () => navigate('request'));

document.getElementById('btnReorder').addEventListener('click', () => {
  document.getElementById('reqText').value = 'عيش بلدي (10 أرغفة) + نصف كيلو جبنة قديمة';
  document.getElementById('reqShop').value = 'فرن البلد — شارع المنشية';
  PRIMARY_ORDER.budget = 60;
  PRIMARY_ORDER.shortItems = 'عيش بلدي + جبنة قديمة';
  PRIMARY_ORDER.summary = 'عيش بلدي وجبنة قديمة من فرن البلد';
  syncSharedOrderUI();
  navigate('request');
});

// ============================================================
// SCREEN 2: WRITE REQUEST + F12 SEND-TO-MAP MOTION (< 900ms, NO CONFETTI)
// ============================================================

function renderPhotoStrip() {
  const strip = document.getElementById('photoStrip');
  const addBtn = document.getElementById('btnAddPhoto');
  strip.querySelectorAll('.photo-thumb').forEach((n) => n.remove());
  for (const kind of state.photos) {
    const div = document.createElement('div');
    div.className = 'photo-thumb';
    const img = document.createElement('img');
    img.src = makePhotoThumbDataUrl(kind);
    img.alt = kind === 'parts-box' ? 'صورة قطع الغيار' : 'ورقة الطلبات';
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'photo-remove';
    rm.setAttribute('aria-label', 'حذف الصورة');
    rm.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 6L6 18M6 6l12 12"/></svg>';
    rm.addEventListener('click', () => {
      state.photos = state.photos.filter((k) => k !== kind);
      renderPhotoStrip();
    });
    div.appendChild(img);
    div.appendChild(rm);
    strip.insertBefore(div, addBtn);
  }
  addBtn.style.display = state.photos.length >= 2 ? 'none' : 'flex';
}

document.getElementById('btnAddPhoto').addEventListener('click', () => {
  const next = state.photos.includes('parts-box') ? 'note' : 'parts-box';
  if (state.photos.length < 2) {
    state.photos.push(next);
    renderPhotoStrip();
  }
});

const reqShopInput = document.getElementById('reqShop');
const btnAnywhere = document.getElementById('btnAnywhere');
btnAnywhere.addEventListener('click', () => {
  state.anywhere = !state.anywhere;
  btnAnywhere.classList.toggle('active', state.anywhere);
  reqShopInput.disabled = state.anywhere;
  if (state.anywhere) {
    reqShopInput.dataset.prev = reqShopInput.value;
    reqShopInput.value = 'أي مكان مناسب في منيا القمح';
  } else {
    reqShopInput.value = reqShopInput.dataset.prev || `${PRIMARY_ORDER.shopName} — ${PRIMARY_ORDER.shopStreet}`;
  }
});

document.getElementById('btnBudgetMinus').addEventListener('click', () => {
  PRIMARY_ORDER.budget = Math.max(20, PRIMARY_ORDER.budget - 10);
  syncSharedOrderUI();
});
document.getElementById('btnBudgetPlus').addEventListener('click', () => {
  PRIMARY_ORDER.budget = Math.min(2000, PRIMARY_ORDER.budget + 10);
  syncSharedOrderUI();
});

document.querySelectorAll('.pay-option').forEach((opt) => {
  opt.addEventListener('click', () => {
    PRIMARY_ORDER.payment = opt.dataset.pay;
    document.querySelectorAll('.pay-option').forEach((o) => {
      const active = o.dataset.pay === PRIMARY_ORDER.payment;
      o.classList.toggle('active', active);
      o.setAttribute('aria-checked', String(active));
    });
    syncSharedOrderUI();
  });
});

document.getElementById('btnReqBack').addEventListener('click', () => navigate('home'));

// Renders the exact send-to-map choreography at progress p in [0, 1] (duration = 840 ms)
function applySendMotionVisuals(p) {
  const stage = document.getElementById('sendStage');
  const veil = document.getElementById('sendVeil');
  const ticket = document.getElementById('sendTicket');
  const statusBar = document.getElementById('sendStatusBar');
  const ticketTag = document.getElementById('sendTicketTag');

  stage.classList.add('active');
  sendMap.resize();

  const shopPt = HERO_ROUTE.pts[0];
  const destPt = HERO_ROUTE.pts[HERO_ROUTE.pts.length - 1];
  const midX = (shopPt.x + destPt.x) * 0.5;
  const midY = (shopPt.y + destPt.y) * 0.5;

  // Gentle map zoom-in as the request lands onto the street
  const mapZoom = 0.64 + easeOutCubic(p) * 0.14;
  sendMap.setTarget(midX, midY, mapZoom, true);

  const shopScreen = sendMap.worldToScreen(shopPt.x, shopPt.y);

  // Phase 1 (0..0.32): Form veil lifts to expose the live map; ticket lifts & locks dark/yellow
  const veilOpacity = Math.max(0, 1 - easeOutCubic(p / 0.34));
  veil.style.opacity = veilOpacity.toFixed(3);
  ticket.classList.toggle('locked', p >= 0.22);
  ticketTag.textContent = p >= 0.22 ? 'جاري تسجيل الطلب على الخريطة' : 'طلبك الجديد';

  // Phase 2 (0.20..0.68): Written request card shrinks and moves directly to the shop pin on the map
  const moveT = easeInOutCubic((p - 0.18) / 0.48);
  const startCenterX = sendMap.width * 0.5;
  const startCenterY = 148;
  const dx = (shopScreen.x - startCenterX) * moveT;
  const dy = (shopScreen.y - startCenterY) * moveT;
  const cardScale = 1 - moveT * 0.72;
  const cardOpacity = p < 0.60 ? 1 : Math.max(0, 1 - (p - 0.60) / 0.14);

  ticket.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${cardScale.toFixed(3)})`;
  ticket.style.opacity = cardOpacity.toFixed(3);

  // Phase 3 (0.58..1.0): Order pin lands with yellow pulse + route draws from shop to customer
  const pinLanded = p >= 0.56;
  const pinPulse = pinLanded ? Math.min(1, (p - 0.56) / 0.44) : 0;
  const routeDraw = p >= 0.60 ? easeOutCubic((p - 0.60) / 0.36) : 0;

  // Bottom bar slides up cleanly as route completes
  const barT = easeOutCubic((p - 0.58) / 0.30);
  statusBar.style.opacity = barT.toFixed(3);
  statusBar.style.transform = `translate3d(0, ${((1 - barT) * 24).toFixed(1)}px, 0)`;

  sendMap.render(
    (ctx, { toX, toY, theme }) => {
      if (routeDraw > 0.01) {
        drawSplitRoute(ctx, HERO_ROUTE, 0, toX, toY, theme, {
          drawFraction: routeDraw,
          hidePast: true,
        });
      }
      if (pinLanded) {
        drawPlacePin(ctx, toX(shopPt.x), toY(shopPt.y), {
          type: 'shop',
          label: PRIMARY_ORDER.shopName,
        });
        // Yellow landing ring at purchase spot
        ctx.save();
        ctx.beginPath();
        ctx.arc(toX(shopPt.x), toY(shopPt.y), 10 + pinPulse * 24, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255, 198, 41, ${((1 - pinPulse) * 0.9).toFixed(2)})`;
        ctx.lineWidth = 2.6;
        ctx.stroke();
        ctx.restore();
      }
      drawPlacePin(ctx, toX(destPt.x), toY(destPt.y), {
        type: 'dest',
        label: 'البيت',
        pulse: routeDraw > 0.85 ? (routeDraw - 0.85) / 0.15 : 0,
      });
    },
    {
      attrTop: sendMap.height - 92,
      getObstacles: (ctx, { toX, toY }) => {
        const obs = [...getPinObstacleBox(ctx, toX(destPt.x), toY(destPt.y), 'البيت')];
        if (pinLanded) obs.push(...getPinObstacleBox(ctx, toX(shopPt.x), toY(shopPt.y), PRIMARY_ORDER.shopName));
        return obs;
      },
    }
  );
}

const SEND_DURATION_MS = 840;
let sendStartTs = 0;

document.getElementById('btnSendOrder').addEventListener('click', () => {
  const txt = document.getElementById('reqText').value.trim();
  if (txt) {
    PRIMARY_ORDER.shortItems = txt.split('،')[0].slice(0, 38);
  }
  syncSharedOrderUI();
  document.getElementById('sendTicketBudget').innerHTML = `<bdi dir="ltr">${PRIMARY_ORDER.budget}</bdi> ج.م`;
  document.getElementById('sendTicketText').textContent = PRIMARY_ORDER.shortItems;
  document.getElementById('sendTicketShop').textContent = `${PRIMARY_ORDER.shopName} ← البيت (${PRIMARY_ORDER.street})`;

  if (reducedMotion) {
    navigate('price');
    return;
  }

  state.sendAnimActive = true;
  state.sendAnimFrozen = false;
  state.sendAnimProgress = 0;
  sendStartTs = performance.now();
  applySendMotionVisuals(0);
});

// ============================================================
// SCREEN 3: PRICE APPROVAL (F2: BEFORE PURCHASE)
// ============================================================

document.getElementById('btnPriceBack').addEventListener('click', () => navigate('request'));
document.getElementById('btnApprovePrice').addEventListener('click', () => navigate('tracking'));
document.getElementById('btnRefusePrice').addEventListener('click', () => {
  document.getElementById('refusedBanner').classList.add('show');
  document.getElementById('priceActions').style.display = 'none';
});
document.getElementById('btnRefuseHome').addEventListener('click', () => navigate('home'));

const receiptModal = document.getElementById('receiptModal');
document.getElementById('btnZoomReceipt').addEventListener('click', () => receiptModal.classList.add('open'));
document.getElementById('btnCloseReceipt').addEventListener('click', () => receiptModal.classList.remove('open'));

// ============================================================
// SCREEN 4: LIVE TRACKING (HERO)
// ============================================================

function computeDirectionalLookAhead(courier) {
  // F12: Camera looks ahead of the motorcycle in its direction of travel (blended with road ahead)
  const lookMeters = 68;
  const headingX = courier.x + Math.cos(courier.angle) * lookMeters;
  const headingY = courier.y + Math.sin(courier.angle) * lookMeters;
  const roadAhead = graph.samplePath(HERO_ROUTE, Math.min(HERO_ROUTE.totalMeters, courier.distance + lookMeters));
  return {
    x: headingX * 0.55 + roadAhead.x * 0.45,
    y: headingY * 0.55 + roadAhead.y * 0.45,
  };
}

function setTrackingMode(mode, resetPosition = false) {
  state.trackMode = mode;
  state.trackFrozen = false;
  trackMap.userPanned = false;
  document.getElementById('btnTrackRecenter').classList.remove('show');

  const hud = document.getElementById('etaHud');
  const headline = document.getElementById('trackHeadline');
  const sub = document.getElementById('trackSub');
  const liveTag = document.getElementById('trackLiveTag');
  const lostBar = document.getElementById('signalLostBar');
  const arrivalBar = document.getElementById('arrivalBar');
  const steps = document.querySelectorAll('#stepTrack .step-seg');

  hud.classList.toggle('is-lost', mode === 'lost');
  lostBar.classList.toggle('show', mode === 'lost');
  arrivalBar.classList.toggle('show', mode === 'arrived');

  steps.forEach((s) => s.classList.remove('done', 'current'));

  if (mode === 'live') {
    if (resetPosition) {
      heroCourier.setProgress(HERO_ROUTE.totalMeters * 0.18, graph);
      state.trackOpenElapsedMs = reducedMotion ? state.trackOpenDurationMs : 0;
    }
    headline.textContent = 'كريم في الطريق إليك';
    sub.textContent = `جاي من ${PRIMARY_ORDER.shopName} — ${PRIMARY_ORDER.shopStreet}`;
    liveTag.textContent = 'مباشر';
    liveTag.style.display = 'inline-flex';
    steps[0].classList.add('done');
    steps[1].classList.add('current');
    setSheetExpanded(false, SHEET_PEEK_Y);
    const remM = Math.max(0, Math.round(HERO_ROUTE.totalMeters - heroCourier.distance));
    const remMin = Math.max(1, Math.ceil(remM / 200));
    state.lastEtaMin = remMin;
    setEtaDisplay(String(remMin), 'د', false);
    document.getElementById('distText').textContent = `${remM} م`;
    const la = computeDirectionalLookAhead(heroCourier);
    trackMap.setTarget(la.x, la.y, 1.05, resetPosition);
  } else if (mode === 'lost') {
    if (resetPosition) heroCourier.setProgress(HERO_ROUTE.totalMeters * 0.52, graph);
    state.trackOpenElapsedMs = state.trackOpenDurationMs;
    headline.textContent = 'انقطعت الإشارة';
    sub.textContent = 'آخر موقع معروف عند شارع سوق الاثنين';
    liveTag.style.display = 'none';
    steps[0].classList.add('done');
    steps[1].classList.add('current');
    setEtaDisplay('آخر ظهور منذ 2 د', '', false);
    document.getElementById('distText').textContent = 'سوق الاثنين';
    setSheetExpanded(false, SHEET_LOST_Y);
    trackMap.setTarget(heroCourier.x, heroCourier.y, 1.12, resetPosition);
  } else if (mode === 'arrived') {
    heroCourier.setProgress(HERO_ROUTE.totalMeters, graph);
    state.trackOpenElapsedMs = state.trackOpenDurationMs;
    headline.textContent = 'كريم وصل عند الباب';
    sub.textContent = 'شارع سعد زغلول — البيت';
    liveTag.textContent = 'وصل الآن';
    liveTag.style.display = 'inline-flex';
    steps[0].classList.add('done');
    steps[1].classList.add('done');
    steps[2].classList.add('current');
    setEtaDisplay('وصل', '', false);
    document.getElementById('distText').textContent = '0 م';
    setSheetExpanded(false, SHEET_ARRIVED_Y);
    trackMap.setTarget(heroCourier.x, heroCourier.y, 1.25, resetPosition);
  }
}

document.getElementById('btnTrackBack').addEventListener('click', () => navigate('home'));
document.getElementById('btnTrackRecenter').addEventListener('click', () => {
  trackMap.userPanned = false;
  document.getElementById('btnTrackRecenter').classList.remove('show');
  const la = state.trackMode === 'live' ? computeDirectionalLookAhead(heroCourier) : heroCourier;
  trackMap.setTarget(la.x, la.y, state.trackMode === 'arrived' ? 1.25 : 1.05, false);
});

const callToast = document.getElementById('callToast');
let callTimer = null;
document.getElementById('btnCallCourier').addEventListener('click', () => {
  callToast.classList.add('show');
  clearTimeout(callTimer);
  callTimer = setTimeout(() => callToast.classList.remove('show'), 4500);
});
document.getElementById('btnCloseCall').addEventListener('click', () => {
  callToast.classList.remove('show');
});

document.getElementById('btnToggleSheet').addEventListener('click', () => {
  if (!state.view.startsWith('tracking')) navigate('tracking');
  setSheetExpanded(!state.sheetExpanded);
});

// ============================================================
// SCREEN 5: ADMIN DASHBOARD (F5: ROAD DISTANCE TO SHOP + 2-LEG ROUTE, F6: FLOAT & BUSY RULES)
// ============================================================

function rankCouriersForOrder(order) {
  return dashCouriers
    .map((c) => {
      // F5: Exact road distance along real OSM roads to the PLACE OF PURCHASE (shopNodeId)
      const cNode = graph.snapXY(c.agent.x, c.agent.y);
      const pathToShop = graph.shortestPath(cNode, order.shopNodeId);
      const roadDistM = Math.round(pathToShop.totalMeters);
      const coversCash = c.cashFloat >= order.budget;

      // F6 tiering:
      // 0: free + sufficient cash float (assignable)
      // 1: free + insufficient float ("العهدة لا تكفي", NOT assignable)
      // 2: signal lost (NOT assignable)
      // 3: busy (COMES LAST, NOT assignable)
      let tier = 0;
      if (c.status === 'free' && coversCash) tier = 0;
      else if (c.status === 'free' && !coversCash) tier = 1;
      else if (c.status === 'lost') tier = 2;
      else tier = 3; // busy last

      return {
        courier: c,
        pathToShop,
        roadDistM,
        coversCash,
        tier,
        assignable: tier === 0,
      };
    })
    .sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.roadDistM !== b.roadDistM) return a.roadDistM - b.roadDistM;
      return b.courier.cashFloat - a.courier.cashFloat;
    });
}

function updatePreviewRoute(ranked = null) {
  const order = dashOrders.find((o) => o.id === state.selectedOrderId);
  const chosen = dashCouriers.find((c) => c.id === state.chosenCourierId);
  if (!order) {
    previewLegToShop = null;
    previewLegToCust = null;
    return;
  }
  previewLegToCust = order.shopToCustRoute;
  if (!chosen) {
    previewLegToShop = null;
    return;
  }
  const hit = ranked?.find((r) => r.courier.id === chosen.id);
  if (hit) {
    previewLegToShop = hit.pathToShop;
  } else {
    const cNode = graph.snapXY(chosen.agent.x, chosen.agent.y);
    previewLegToShop = graph.shortestPath(cNode, order.shopNodeId);
  }
}

function focusDashboardOrder(order, instant = false) {
  const mx = (order.shopXY.x + order.custXY.x) * 0.5;
  const my = (order.shopXY.y + order.custXY.y) * 0.5;
  dashMap.setTarget(mx, my, 0.64, instant);
}

function renderDashboardPanels(reframeMap = false) {
  const freeCount = dashCouriers.filter((c) => c.status === 'free').length;
  const busyCount = dashCouriers.filter((c) => c.status === 'busy').length;
  const lostCount = dashCouriers.filter((c) => c.status === 'lost').length;
  const waitingCount = dashOrders.filter((o) => !o.assignedTo).length;

  document.getElementById('statFree').textContent = String(freeCount);
  document.getElementById('statBusy').textContent = String(busyCount);
  document.getElementById('statLost').textContent = String(lostCount);
  document.getElementById('statQueue').textContent = String(waitingCount);

  const sortedOrders = [...dashOrders].sort((a, b) => {
    if (!!a.assignedTo !== !!b.assignedTo) return a.assignedTo ? 1 : -1;
    return b.waitMin - a.waitMin;
  });

  const queueEl = document.getElementById('dashQueueList');
  queueEl.innerHTML = '';
  for (const o of sortedOrders) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'queue-item' + (o.id === state.selectedOrderId ? ' selected' : '');
    const waitHtml = o.assignedTo
      ? `<span class="queue-wait assigned">معروض على ${o.assignedTo}</span>`
      : `<span class="queue-wait num">انتظار ${o.waitMin} د</span>`;
    btn.innerHTML = `
      <div class="queue-top">
        <span class="queue-cust">${o.customer} — ${o.street}</span>
        ${waitHtml}
      </div>
      <div class="queue-desc">${o.summary}</div>
      <div class="queue-meta">
        <span class="num">ميزانية <bdi dir="ltr">${o.budget}</bdi> ج.م</span>
        <span>${o.payLabel}</span>
      </div>
    `;
    btn.addEventListener('click', () => {
      state.selectedOrderId = o.id;
      const r = rankCouriersForOrder(o);
      state.chosenCourierId = r[0]?.courier.id || null;
      document.getElementById('assignFeedback').textContent = '';
      focusDashboardOrder(o, false);
      updatePreviewRoute(r);
      renderDashboardPanels(false);
    });
    queueEl.appendChild(btn);
  }

  const selectedOrder = dashOrders.find((o) => o.id === state.selectedOrderId) || sortedOrders[0];
  if (!selectedOrder) return;
  if (reframeMap) focusDashboardOrder(selectedOrder, true);

  const ranked = rankCouriersForOrder(selectedOrder);
  if (!state.chosenCourierId || !dashCouriers.some((c) => c.id === state.chosenCourierId)) {
    state.chosenCourierId = ranked[0]?.courier.id || null;
  }
  updatePreviewRoute(ranked);

  document.getElementById('assignSummary').innerHTML = `
    <div class="assign-order-title">${selectedOrder.customer} • الشراء من ${selectedOrder.shopName}</div>
    <div class="assign-order-sub">${selectedOrder.summary} • <span class="num" style="white-space:nowrap"><bdi dir="ltr">${selectedOrder.budget}</bdi> ج.م (${selectedOrder.payLabel})</span></div>
  `;

  const statusMeta = {
    free: { label: 'متاح', cls: 'free', icon: '<svg width="10" height="10" viewBox="0 0 10 10"><circle cx="5" cy="5" r="3.5" fill="currentColor"/></svg>' },
    lowFloat: { label: 'العهدة لا تكفي', cls: 'low-float', icon: '<svg width="10" height="10" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" stroke-width="1.4"/><line x1="5" y1="2.6" x2="5" y2="5.8" stroke="currentColor" stroke-width="1.4"/></svg>' },
    busy: { label: 'مشغول', cls: 'busy', icon: '<svg width="10" height="10" viewBox="0 0 10 10"><line x1="2" y1="2" x2="8" y2="8" stroke="currentColor" stroke-width="1.8"/></svg>' },
    lost: { label: 'إشارة مقطوعة', cls: 'lost', icon: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" stroke-width="1.6"/></svg>' },
  };

  const cListEl = document.getElementById('dashCourierList');
  cListEl.innerHTML = '';
  for (const item of ranked) {
    const c = item.courier;
    const isChosen = c.id === state.chosenCourierId;
    const sm = item.tier === 1 ? statusMeta.lowFloat : statusMeta[c.status];
    const distLabel = item.roadDistM >= 1000 ? `${(item.roadDistM / 1000).toFixed(1)} كم` : `${item.roadDistM} م`;
    const floatClass = item.coversCash ? 'cr-float-ok' : 'cr-float-low';

    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'courier-rank-row' + (isChosen ? ' chosen' : '') + (!item.assignable ? ' unsuitable' : '');
    row.innerHTML = `
      <div class="cr-top">
        <span class="cr-name">${c.name}</span>
        <span class="state-tag ${sm.cls}">${sm.icon}<span>${sm.label}</span></span>
      </div>
      <div class="cr-metrics">
        <span class="num">للمحل: ${distLabel}</span>
        <span class="num ${floatClass}">عهدة: <bdi dir="ltr">${c.cashFloat}</bdi> ج.م</span>
      </div>
    `;
    row.addEventListener('click', () => {
      state.chosenCourierId = c.id;
      document.getElementById('assignFeedback').textContent = '';
      updatePreviewRoute(ranked);
      renderDashboardPanels(false);
    });
    cListEl.appendChild(row);
  }

  const chosenItem = ranked.find((r) => r.courier.id === state.chosenCourierId);
  const assignBtn = document.getElementById('btnAssignCourier');
  // F6: Only free couriers with float >= order.budget can be assigned
  const canAssign = Boolean(chosenItem && chosenItem.assignable && !selectedOrder.assignedTo);
  assignBtn.disabled = !canAssign;
  if (selectedOrder.assignedTo) {
    assignBtn.textContent = `تم التعيين: ${selectedOrder.assignedTo}`;
  } else if (!chosenItem) {
    assignBtn.textContent = 'اختر مندوب متاح';
  } else if (chosenItem.tier === 1) {
    assignBtn.textContent = `لا يمكن التعيين — العهدة لا تكفي`;
  } else if (!chosenItem.assignable) {
    assignBtn.textContent = `لا يمكن التعيين — المندوب غير متاح`;
  } else {
    assignBtn.textContent = `تعيين ${chosenItem.courier.name} للطلب`;
  }
}

document.getElementById('btnAssignCourier').addEventListener('click', () => {
  const order = dashOrders.find((o) => o.id === state.selectedOrderId);
  if (!order || order.assignedTo) return;
  const ranked = rankCouriersForOrder(order);
  const chosenItem = ranked.find((r) => r.courier.id === state.chosenCourierId);
  if (!chosenItem || !chosenItem.assignable) return;

  const courier = chosenItem.courier;
  // F5: Courier rides the full 2-leg real road route: courier -> shop -> customer
  const fullRoute = concatPaths(chosenItem.pathToShop, order.shopToCustRoute);

  courier.status = 'busy';
  courier.assignedRoute = fullRoute;
  courier.agent = new CourierTrackAgent(fullRoute, {
    speedMps: 10.5,
    sampleIntervalMs: 1200,
    loop: false,
    startDist: 0,
  });
  order.assignedTo = courier.name;

  document.getElementById('assignFeedback').textContent = `تم إرسال العرض إلى ${courier.name} — متجه إلى ${order.shopName}`;
  renderDashboardPanels(false);
});

document.querySelectorAll('[data-nav]').forEach((btn) => {
  btn.addEventListener('click', () => navigate(btn.dataset.nav));
});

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

  if (state.view === 'home') {
    // F1: Customer sees ONLY their own location pin, zero other couriers
    homeMap.stepCamera(dtMs, reducedMotion);
    const homeAttrTop = homeMap.height - 356;
    const addrNode = graph.nodes[state.selectedAddress === 'home' ? NODE_HOME : NODE_WORK];
    const addrLabel = PLACES[state.selectedAddress].label;
    homeMap.render(
      (ctx, { toX, toY }) => {
        drawPlacePin(ctx, toX(addrNode.x), toY(addrNode.y), {
          type: 'user',
          label: addrLabel,
        });
      },
      {
        attrTop: homeAttrTop,
        getObstacles: (ctx, { toX, toY }) => getPinObstacleBox(ctx, toX(addrNode.x), toY(addrNode.y), addrLabel),
      }
    );
  } else if (state.view === 'request' && state.sendAnimActive) {
    if (!state.sendAnimFrozen) {
      const elapsed = now - sendStartTs;
      const p = Math.min(1, elapsed / SEND_DURATION_MS);
      state.sendAnimProgress = p;
      applySendMotionVisuals(p);
      if (p >= 1) {
        state.sendAnimActive = false;
        setTimeout(() => {
          document.getElementById('sendStage').classList.remove('active');
          navigate('price');
        }, 60);
      }
    }
  } else if (state.view.startsWith('tracking')) {
    const isLive = state.trackMode === 'live';
    if (isLive && !state.trackFrozen) {
      state.trackOpenElapsedMs = Math.min(state.trackOpenDurationMs, state.trackOpenElapsedMs + dtMs);
      heroCourier.update(dtMs, graph, false);
      if (heroCourier.arrived) {
        setTrackingMode('arrived', false);
      } else {
        const remM = Math.max(0, Math.round(HERO_ROUTE.totalMeters - heroCourier.distance));
        const remMin = Math.max(1, Math.ceil(remM / 200));
        if (remMin !== state.lastEtaMin) {
          state.lastEtaMin = remMin;
          setEtaDisplay(String(remMin), 'د', true);
        }
        document.getElementById('distText').textContent = remM >= 1000 ? `${(remM / 1000).toFixed(1)} كم` : `${remM} م`;
      }
    }

    stepSheetSpring(dtSec);

    if (!trackMap.userPanned && !state.trackFrozen) {
      const target = isLive ? computeDirectionalLookAhead(heroCourier) : heroCourier;
      trackMap.setTarget(target.x, target.y, state.trackMode === 'arrived' ? 1.25 : 1.05, false);
    } else if (trackMap.userPanned) {
      document.getElementById('btnTrackRecenter').classList.add('show');
    }

    trackMap.stepCamera(dtMs, reducedMotion);
    const sheetVisible = SHEET_HEIGHT - sheetSpring.y;
    const trackAttrTop = Math.max(82, trackMap.height - sheetVisible - 10);

    const shopPt = HERO_ROUTE.pts[0];
    const destPt = HERO_ROUTE.pts[HERO_ROUTE.pts.length - 1];
    const drawFrac = state.trackFrozen
      ? state.trackFrozenDrawFrac
      : isLive
        ? easeOutCubic(state.trackOpenElapsedMs / state.trackOpenDurationMs)
        : 1;

    trackMap.render(
      (ctx, { toX, toY, theme }) => {
        drawSplitRoute(ctx, HERO_ROUTE, heroCourier.distance, toX, toY, theme, { drawFraction: drawFrac });
        drawPlacePin(ctx, toX(shopPt.x), toY(shopPt.y), { type: 'shop', label: PRIMARY_ORDER.shopName });
        drawPlacePin(ctx, toX(destPt.x), toY(destPt.y), {
          type: 'dest',
          label: 'البيت',
          pulse: state.trackMode === 'arrived' ? pulseTime : 0,
        });

        drawMotorcycleMarker(ctx, toX(heroCourier.x), toY(heroCourier.y), heroCourier.angle, {
          size: 36,
          status: state.trackMode === 'lost' ? 'lost' : 'live',
          pulse: reducedMotion ? 0 : pulseTime,
        });
      },
      {
        attrTop: trackAttrTop,
        // F11: Markers & callouts always win — colliding street labels are hidden
        getObstacles: (ctx, { toX, toY }) => [
          ...getPinObstacleBox(ctx, toX(shopPt.x), toY(shopPt.y), PRIMARY_ORDER.shopName),
          ...getPinObstacleBox(ctx, toX(destPt.x), toY(destPt.y), 'البيت'),
          { x: toX(heroCourier.x), y: toY(heroCourier.y), w: 54, h: 54 },
        ],
      }
    );
  } else if (state.view === 'dashboard') {
    for (const c of dashCouriers) {
      if (c.status !== 'lost') {
        c.agent.update(dtMs, graph, reducedMotion);
      }
    }
    dashMap.stepCamera(dtMs, reducedMotion);
    const selOrder = dashOrders.find((o) => o.id === state.selectedOrderId);

    dashMap.render(
      (ctx, { toX, toY, theme }) => {
        // Active assigned routes
        for (const c of dashCouriers) {
          if (c.assignedRoute && c.id !== state.chosenCourierId) {
            drawSplitRoute(ctx, c.assignedRoute, c.agent.distance, toX, toY, theme, { width: 3.0 });
          }
        }
        // F5: 2-leg route: Courier -> Shop (dashed yellow) AND Shop -> Customer (solid yellow)
        if (previewLegToCust) {
          drawSplitRoute(ctx, previewLegToCust, 0, toX, toY, theme, {
            dashed: false,
            width: 4.4,
            hidePast: true,
          });
        }
        if (previewLegToShop) {
          drawSplitRoute(ctx, previewLegToShop, 0, toX, toY, theme, {
            dashed: true,
            width: 4.0,
            hidePast: true,
          });
        }
        // Unselected queued orders (subtle dots)
        for (const o of dashOrders) {
          if (o.id === state.selectedOrderId) continue;
          drawPlacePin(ctx, toX(o.custXY.x), toY(o.custXY.y), { type: 'dest', dark: true, label: '' });
        }
        // F5: Selected order marks BOTH place of purchase (diamond) AND customer (circle)
        if (selOrder) {
          drawPlacePin(ctx, toX(selOrder.shopXY.x), toY(selOrder.shopXY.y), {
            type: 'shop',
            dark: true,
            label: `الشراء: ${selOrder.shopName}`,
          });
          drawPlacePin(ctx, toX(selOrder.custXY.x), toY(selOrder.custXY.y), {
            type: 'dest',
            dark: true,
            label: `العميل: ${selOrder.customer}`,
            pulse: !reducedMotion ? pulseTime : 0,
          });
        }
        // F7: All 12 couriers with crisp dark-theme outline & shape distinction
        for (const c of dashCouriers) {
          const isChosen = c.id === state.chosenCourierId;
          drawMotorcycleMarker(ctx, toX(c.agent.x), toY(c.agent.y), c.agent.angle, {
            size: isChosen ? 38 : 34,
            status: c.status,
            selected: isChosen,
            dark: true,
            pulse: reducedMotion ? 0 : pulseTime,
          });
        }
      },
      {
        attrRight: true,
        getObstacles: (ctx, { toX, toY }) => {
          const obs = [];
          if (selOrder) {
            obs.push(...getPinObstacleBox(ctx, toX(selOrder.shopXY.x), toY(selOrder.shopXY.y), `الشراء: ${selOrder.shopName}`));
            obs.push(...getPinObstacleBox(ctx, toX(selOrder.custXY.x), toY(selOrder.custXY.y), `العميل: ${selOrder.customer}`));
          }
          for (const c of dashCouriers) {
            obs.push({ x: toX(c.agent.x), y: toY(c.agent.y), w: 46, h: 46 });
          }
          return obs;
        },
      }
    );
  }

  requestAnimationFrame(tick);
}

window.addEventListener('resize', () => {
  homeMap.resize();
  sendMap.resize();
  trackMap.resize();
  dashMap.resize();
});

// Verification hooks for shots.mjs (F8, F12)
window.__meshwar = {
  navigate,
  setSheetExpanded,
  getStats: () => osmData.stats,
  getPrimaryOrder: () => ({ ...PRIMARY_ORDER }),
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
  // Deterministic frame capture for the 6 send-to-map frames (F12)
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
  // Deterministic frame capture for the 6 tracking craft frames (route draw-in, look-ahead, rolling ETA)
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
  // Select a courier row by index for dashboard ranking/float verification
  selectDashboardCourierIndex: (idx) => {
    const rows = document.querySelectorAll('#dashCourierList .courier-rank-row');
    if (rows[idx]) rows[idx].click();
  },
};

renderPhotoStrip();
syncSharedOrderUI();

const params = new URLSearchParams(window.location.search);
const initialView = params.get('view') || 'home';
const validViews = new Set([
  'home',
  'request',
  'price',
  'tracking',
  'tracking-lost',
  'tracking-arrived',
  'dashboard',
  'empty',
  'loading',
  'error',
  'offline',
]);
navigate(validViews.has(initialView) ? initialView : 'home');
requestAnimationFrame(tick);
