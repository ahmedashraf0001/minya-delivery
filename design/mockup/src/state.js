import { MapGraph } from './map-engine.js';

export const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const appHooks = { navigate: () => {}, syncAll: () => {} };
export const osmData = window.__MINYA_OSM__;
export const graph = new MapGraph(osmData);

export const easeOutCubic = (t) => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);
export const easeInOutCubic = (t) => {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};

export const SERVICE_ZONE_CENTER = graph.project(31.34654, 30.51193);
export const SERVICE_ZONE_RADIUS_M = 1250;

export const PLACES = {
  home: {
    label: 'البيت',
    street: 'شارع سعد زغلول، منيا القمح',
    area: 'منيا القمح • سعد زغلول',
    landmark: 'عمارة 14، قدام مخبز الأمل، الدور التالت',
    lon: 31.34723,
    lat: 30.51500,
  },
  work: {
    label: 'الشغل',
    street: 'شارع وجيه أباظة، قرب المحطة',
    area: 'منيا القمح • وجيه أباظة',
    landmark: 'برج المحطة الإداري، الدور التاني',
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

export const NODE_HOME = graph.snapLonLat(PLACES.home.lon, PLACES.home.lat);
export const NODE_WORK = graph.snapLonLat(PLACES.work.lon, PLACES.work.lat);
export const NODE_SHOP = graph.snapLonLat(PLACES.shop.lon, PLACES.shop.lat);

export function concatPaths(p1, p2) {
  const pts = p1.pts.concat(p2.pts.slice(1));
  const cumDist = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    cumDist.push(total);
  }
  return { pts, cumDist, totalMeters: total };
}

export const HERO_ROUTE = graph.shortestPath(NODE_SHOP, NODE_HOME);

export const PAY_LABELS = {
  cash: { short: 'كاش', full: 'كاش عند الاستلام' },
  vodafone: { short: 'فودافون كاش', full: 'فودافون كاش' },
  instapay: { short: 'إنستاباي', full: 'إنستاباي' },
};

export const PREPAY_ACCOUNTS = {
  vodafone: {
    name: 'فودافون كاش',
    account: '010•••••000',
    copyValue: '01000000000',
    holder: 'شركة مشوار للتوصيل (حساب تجريبي)',
  },
  instapay: {
    name: 'إنستاباي',
    account: 'meshwar.demo@instapay',
    copyValue: 'meshwar.demo@instapay',
    holder: '010•••••000 — شركة مشوار (حساب تجريبي)',
  },
};

// Single source-of-truth order shared across Customer, Courier, and Dashboard
export const PRIMARY_ORDER = {
  id: 'ord-1',
  code: 'MSH-4082',
  customer: 'سلمى',
  customerPhone: '010•••••418',
  requestText: 'فلتر زيت موتور + بوجيهين، ولو النوع العادي خلصان هات نفس المقاس من غير زيادة كبيرة.',
  shortItems: 'فلتر زيت موتور + بوجيهين',
  summary: 'فلتر زيت موتور + بوجيهين من محل قطع غيار الترعة',
  shopName: 'محل قطع غيار الترعة',
  shopStreet: 'شارع الرشيدى',
  shopLon: 31.34658,
  shopLat: 30.50899,
  street: 'شارع سعد زغلول',
  landmark: 'عمارة 14، قدام مخبز الأمل، الدور التالت',
  lon: 31.34723,
  lat: 30.51500,
  waitMin: 14,
  budget: 120,
  actualPrice: 165,
  deliveryFee: 25,
  courierEarning: 20,
  payment: 'cash',
  payLabel: 'كاش',
  status: 'in_review',
  needsClarification: false,
  clarificationQuestion: 'هل تقصد فلتر الزيت العادي مقاس 150 سي سي ولا النوع الأصلي عشان نحدد السعر الصح؟',
  clarificationAnswer: '',
  adminReviewNote: '',
  adminRejectReason: '',
  paymentStatus: 'unpaid', // unpaid | awaiting_confirmation | confirmed | rejected | expired
  prepayMethod: 'vodafone', // vodafone | instapay
  transferRef: 'VF-8841209',
  transferRejectReason: 'رقم العملية مش ظاهر بوضوح في الصورة والمبلغ لسه موصلش في حساب الشركة. مفيش حاجة اتخصمت من مشوار، راجع الإيصال وابعته تاني.',
  assignedTo: null,
  courierName: 'كريم',
  rating: 5,
  ratingTags: ['وصل في المعاد', 'الأغراض سليمة'],
  ratingComment: '',
  photos: ['parts-box'],
};

export function getOrderTotals(order = PRIMARY_ORDER) {
  const budget = Number(order.budget) || 0;
  const deliveryFee = Number(order.deliveryFee) || 0;
  const actualPrice = Number(order.actualPrice) || 0;
  const prepayAmount = budget + deliveryFee;
  const priceDiff = actualPrice - budget;
  const finalTotal = actualPrice + deliveryFee;
  return { budget, deliveryFee, actualPrice, prepayAmount, priceDiff, finalTotal };
}

// Shift ledger shared between Courier waiting, Courier active order, and Courier End-of-Shift
// Every number adds up strictly: handover = startFloat - totalSpent + totalCollected
export const COURIER_SHIFT = {
  courierId: 'c1',
  courierName: 'كريم',
  startFloat: 500,
  onShift: false,
  previousOrders: [
    {
      id: 'ord-s1',
      code: 'MSH-4071',
      customer: 'خالد',
      items: 'توابل وعسل — عطارة السوق',
      payment: 'cash',
      spent: 95,
      collected: 120,
      fee: 25,
      earning: 20,
    },
    {
      id: 'ord-s2',
      code: 'MSH-4075',
      customer: 'مريم',
      items: 'عيش بلدي وجبنة — فرن البلد',
      payment: 'cash',
      spent: 140,
      collected: 165,
      fee: 25,
      earning: 20,
    },
    {
      id: 'ord-s3',
      code: 'MSH-4079',
      customer: 'هشام',
      items: 'فاكهة ولبن — سوبر ماركت النور',
      payment: 'vodafone',
      spent: 120,
      collected: 0, // prepaid directly to company account
      fee: 25,
      earning: 20,
    },
  ],
};

export function getShiftSummary() {
  const { actualPrice, deliveryFee, finalTotal } = getOrderTotals(PRIMARY_ORDER);
  const currentEntry = {
    id: PRIMARY_ORDER.id,
    code: PRIMARY_ORDER.code,
    customer: PRIMARY_ORDER.customer,
    items: `${PRIMARY_ORDER.shortItems} — ${PRIMARY_ORDER.shopName}`,
    payment: 'cash',
    spent: actualPrice,
    collected: finalTotal,
    fee: deliveryFee,
    earning: PRIMARY_ORDER.courierEarning,
  };
  const entries = [...COURIER_SHIFT.previousOrders, currentEntry];
  const spent = entries.reduce((sum, e) => sum + e.spent, 0);
  const collected = entries.reduce((sum, e) => sum + e.collected, 0);
  const earnings = entries.reduce((sum, e) => sum + e.earning, 0);
  const handover = COURIER_SHIFT.startFloat - spent + collected;
  return {
    startFloat: COURIER_SHIFT.startFloat,
    spent,
    collected,
    handover,
    earnings,
    deliveriesCount: entries.length,
    entries,
  };
}

export const HISTORY_ORDERS = [
  {
    id: 'hist-1',
    code: 'MSH-4082',
    isPrimary: true,
    date: 'اليوم • 1:15 م',
    status: 'delivered',
    statusLabel: 'تم التسليم',
    courier: 'كريم',
    rating: 5,
  },
  {
    id: 'hist-2',
    code: 'MSH-4019',
    date: 'أمس • 6:40 م',
    status: 'delivered',
    statusLabel: 'تم التسليم',
    shopName: 'فرن البلد',
    shopStreet: 'شارع سوق الاثنين',
    shortItems: 'عيش بلدي (10 أرغفة) + نصف كيلو جبنة قديمة',
    actualPrice: 60,
    deliveryFee: 25,
    payment: 'كاش عند الاستلام',
    courier: 'مصطفى',
    rating: 5,
  },
  {
    id: 'hist-3',
    code: 'MSH-3984',
    date: 'السبت • 2:10 م',
    status: 'unavailable',
    statusLabel: 'غير متاح',
    shopName: 'مكتبة المحطة',
    shopStreet: 'شارع الفلكي',
    shortItems: 'كشاكيل رسم A3 + ألوان خشب',
    actualPrice: 0,
    deliveryFee: 0,
    payment: 'كاش عند الاستلام',
    courier: '—',
    rating: null,
    note: 'المقاس المطلوب خلصان في المحل ومفيش أي مبلغ اتدفع.',
  },
];

// Transfers awaiting admin confirmation in Dashboard (includes one duplicate reference already used)
export const PENDING_TRANSFERS = [
  {
    id: 'tr-1',
    orderId: 'ord-1',
    orderCode: 'MSH-4082',
    customer: 'سلمى',
    method: 'vodafone',
    methodLabel: 'فودافون كاش',
    account: '010•••••000',
    usePrimaryOrder: true,
    txRef: 'VF-8841209',
    submittedAt: 'منذ 3 د',
    status: 'awaiting_confirmation',
    duplicateOf: null,
    rejectReason: '',
  },
  {
    id: 'tr-2',
    orderId: 'ord-2',
    orderCode: 'MSH-4085',
    customer: 'هشام',
    method: 'instapay',
    methodLabel: 'إنستاباي',
    account: 'meshwar.demo@instapay',
    usePrimaryOrder: false,
    budget: 310,
    deliveryFee: 25,
    expectedAmount: 335,
    txRef: 'IP-7710421',
    submittedAt: 'منذ 6 د',
    status: 'awaiting_confirmation',
    duplicateOf: {
      orderCode: 'MSH-4012',
      customer: 'أحمد سعيد',
      confirmedAt: 'أمس 4:18 م',
      amount: 335,
    },
    rejectReason: '',
  },
  {
    id: 'tr-3',
    orderId: 'ord-3',
    orderCode: 'MSH-4086',
    customer: 'ندى',
    method: 'vodafone',
    methodLabel: 'فودافون كاش',
    account: '010•••••000',
    usePrimaryOrder: false,
    budget: 140,
    deliveryFee: 25,
    expectedAmount: 165,
    txRef: 'VF-9034182',
    submittedAt: 'منذ 9 د',
    status: 'awaiting_confirmation',
    duplicateOf: null,
    rejectReason: '',
  },
];

export const state = {
  view: 'home',
  selectedAddress: 'home',
  anywhere: false,
  photos: ['parts-box'],
  trackMode: 'live',
  sheetExpanded: false,
  selectedOrderId: PRIMARY_ORDER.id,
  chosenCourierId: null,
  // Auth
  authPhone: '010 1234 5678',
  otpDigits: ['4', '8', '2', '9', '1', '5'],
  otpError: false,
  otpTimerSec: 42,
  // First address
  addressPinLifted: false,
  addressOutside: false,
  addressStreet: 'شارع سعد زغلول، منيا القمح',
  addressLandmark: PLACES.home.landmark,
  addressTag: 'البيت',
  // Review & Prepay
  prepayMode: 'unpaid', // unpaid | pending | rejected | expired
  prepayTimerSec: 14 * 60 + 32,
  prepayHasScreenshot: true,
  historyOpenId: 'hist-1',
  // Courier
  courierStep: 'accepted', // accepted | at_source | enter_price | price_pending | bought | on_the_way | arrived | collect
  courierOfferSec: 38,
  courierOfferDeclining: false,
  courierDeclineReason: 'بعيد عني',
  courierNotFoundSent: false,
  courierPricePhotoAttached: true,
  courierReceiptAttached: true,
  courierPriceApproved: false,
  courierCollectMode: 'cash', // cash | prepaid-exact | prepaid-extra | prepaid-refund
  courierCashReceived: 200,
  courierOffline: false,
  courierPendingAction: false,
  courierShiftEnded: false,
  // Dashboard
  dashTab: 'dispatch', // dispatch | review | transfers
  reviewOrderId: PRIMARY_ORDER.id,
  reviewRejecting: false,
  selectedTransferId: 'tr-1',
  transferRejecting: false,
  // Motion timelines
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
// CANVAS IMAGE GENERATORS (ZERO NETWORK REQUESTS)
// ============================================================

export function renderPrePurchaseNote(canvas, actualPrice = PRIMARY_ORDER.actualPrice) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const scale = w / 260;

  ctx.save();
  ctx.fillStyle = '#FBF9F2';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#E5E1D5';
  ctx.lineWidth = 1;
  for (let y = 38 * scale; y < h - 12 * scale; y += 22 * scale) {
    ctx.beginPath();
    ctx.moveTo(14 * scale, y);
    ctx.lineTo(w - 14 * scale, y);
    ctx.stroke();
  }

  ctx.fillStyle = '#14171C';
  ctx.fillRect(14 * scale, 10 * scale, 106 * scale, 20 * scale);
  ctx.fillStyle = '#FFC629';
  ctx.font = `700 ${9.5 * scale}px Alexandria, sans-serif`;
  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  ctx.fillText('السعر قبل الشراء', 67 * scale, 23 * scale);

  ctx.fillStyle = '#14171C';
  ctx.textAlign = 'right';
  ctx.font = `700 ${11.5 * scale}px Alexandria, sans-serif`;
  ctx.fillText(PRIMARY_ORDER.shopName, w - 14 * scale, 24 * scale);

  ctx.fillStyle = '#4A5260';
  ctx.font = `500 ${9.5 * scale}px Alexandria, sans-serif`;
  ctx.fillText(`${PRIMARY_ORDER.shopStreet} — منيا القمح`, w - 14 * scale, 48 * scale);

  const filterPrice = Math.max(20, actualPrice - 70);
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

export function renderPurchaseReceipt(canvas, actualPrice = PRIMARY_ORDER.actualPrice) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const s = w / 260;

  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#14171C';
  ctx.fillRect(0, 0, w, 34 * s);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${11 * s}px Alexandria, sans-serif`;
  ctx.textAlign = 'right';
  ctx.direction = 'rtl';
  ctx.fillText(`فاتورة شراء — ${PRIMARY_ORDER.shopName}`, w - 12 * s, 21 * s);

  ctx.fillStyle = '#48505E';
  ctx.font = `500 ${9.5 * s}px Alexandria, sans-serif`;
  ctx.fillText(`رقم الطلب: ${PRIMARY_ORDER.code} • ${PRIMARY_ORDER.shopStreet}`, w - 12 * s, 52 * s);

  const filterPrice = Math.max(20, actualPrice - 70);
  const rows = [
    ['فلتر زيت موتور', `${filterPrice} ج.م`],
    ['بوجيهات موتور × 2', '70 ج.م'],
  ];
  let y = 78 * s;
  ctx.fillStyle = '#14171C';
  ctx.font = `600 ${10.5 * s}px Alexandria, sans-serif`;
  for (const [k, v] of rows) {
    ctx.textAlign = 'right';
    ctx.fillText(k, w - 12 * s, y);
    ctx.textAlign = 'left';
    ctx.fillText(v, 12 * s, y);
    y += 24 * s;
  }

  ctx.strokeStyle = '#14171C';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4 * s, 3 * s]);
  ctx.beginPath();
  ctx.moveTo(12 * s, y - 6 * s);
  ctx.lineTo(w - 12 * s, y - 6 * s);
  ctx.stroke();
  ctx.setLineDash([]);

  y += 16 * s;
  ctx.font = `700 ${12.5 * s}px Alexandria, sans-serif`;
  ctx.textAlign = 'right';
  ctx.fillText('إجمالي الفاتورة المدفوعة', w - 12 * s, y);
  ctx.textAlign = 'left';
  ctx.fillText(`${actualPrice} ج.م`, 12 * s, y);

  ctx.fillStyle = '#EEF0F3';
  ctx.fillRect(12 * s, h - 30 * s, w - 24 * s, 20 * s);
  ctx.fillStyle = '#14171C';
  ctx.font = `600 ${9 * s}px Alexandria, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('تم الدفع نقداً بالمحل بواسطة المندوب', w / 2, h - 17 * s);
  ctx.restore();
}

export function renderTransferScreenshot(canvas, opts = {}) {
  if (!canvas) return;
  const {
    methodLabel = 'فودافون كاش',
    amount = 145,
    account = '010•••••000',
    txRef = 'VF-8841209',
    dark = false,
  } = opts;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const s = w / 280;

  ctx.save();
  ctx.fillStyle = dark ? '#181C22' : '#F3F5F8';
  ctx.fillRect(0, 0, w, h);

  // Header strip
  ctx.fillStyle = '#14171C';
  ctx.fillRect(12 * s, 12 * s, w - 24 * s, 34 * s);
  ctx.fillStyle = '#FFC629';
  ctx.font = `700 ${11 * s}px Alexandria, sans-serif`;
  ctx.textAlign = 'right';
  ctx.direction = 'rtl';
  ctx.fillText(`إيصال تحويل — ${methodLabel}`, w - 22 * s, 33 * s);

  // Body paper
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(12 * s, 46 * s, w - 24 * s, h - 58 * s);
  ctx.strokeStyle = '#D5DBE3';
  ctx.lineWidth = 1;
  ctx.strokeRect(12 * s, 46 * s, w - 24 * s, h - 58 * s);

  // Big amount
  ctx.fillStyle = '#14171C';
  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  ctx.font = `700 ${20 * s}px Alexandria, sans-serif`;
  ctx.fillText(`${amount} ج.م`, w / 2, 82 * s);

  ctx.fillStyle = '#48505E';
  ctx.font = `600 ${9.5 * s}px Alexandria, sans-serif`;
  ctx.fillText('صورة إيصال مرسلة من العميل (للمراجعة)', w / 2, 100 * s);

  const lines = [
    ['الحساب المستلم', account],
    ['رقم العملية', txRef],
    ['الحالة في الصورة', 'تم التحويل بنجاح'],
  ];
  let y = 126 * s;
  for (const [k, v] of lines) {
    ctx.strokeStyle = '#E5E9EF';
    ctx.beginPath();
    ctx.moveTo(22 * s, y - 14 * s);
    ctx.lineTo(w - 22 * s, y - 14 * s);
    ctx.stroke();

    ctx.fillStyle = '#5A6372';
    ctx.font = `500 ${9.5 * s}px Alexandria, sans-serif`;
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    ctx.fillText(k, w - 22 * s, y);

    ctx.fillStyle = '#14171C';
    ctx.font = `700 ${10 * s}px Alexandria, sans-serif`;
    ctx.textAlign = 'left';
    ctx.direction = 'ltr';
    ctx.fillText(v, 22 * s, y);
    y += 24 * s;
  }

  ctx.restore();
}

export function makePhotoThumbDataUrl(kind) {
  const c = document.createElement('canvas');
  c.width = 136;
  c.height = 136;
  const ctx = c.getContext('2d');
  if (kind === 'parts-box') {
    ctx.fillStyle = '#E6E9EF';
    ctx.fillRect(0, 0, 136, 136);
    ctx.fillStyle = '#232933';
    ctx.fillRect(20, 28, 44, 66);
    ctx.fillStyle = '#D5DBE3';
    ctx.fillRect(24, 22, 36, 8);
    ctx.fillStyle = '#FFC629';
    ctx.fillRect(20, 50, 44, 14);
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

export function findNearestStreetName(wx, wy) {
  let bestName = 'طريق منيا القمح الرئيسي';
  let bestDist2 = Infinity;
  for (const lb of graph.roadLabels) {
    const dx = lb.x - wx;
    const dy = lb.y - wy;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDist2) {
      bestDist2 = d2;
      bestName = lb.name;
    }
  }
  return bestName.length > 28 ? bestName.split(',')[0].trim() : bestName;
}
