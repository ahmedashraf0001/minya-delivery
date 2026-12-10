import {
  MapCanvas,
  CourierTrackAgent,
  drawMotorcycleMarker,
  drawSplitRoute,
  drawPlacePin,
  getPinObstacleBox,
} from './map-engine.js';
import {
  reducedMotion,
  graph,
  concatPaths,
  PRIMARY_ORDER,
  PENDING_TRANSFERS,
  getOrderTotals,
  state,
  makePhotoThumbDataUrl,
  renderTransferScreenshot,
  appHooks,
} from './state.js';

// ============================================================
// DASHBOARD MAP + 12 COURIERS + 6 QUEUED ORDERS
// ============================================================

const centerPos = graph.nodes[graph.snapLonLat(31.34654, 30.51193)];
export const dashMap = new MapCanvas(document.getElementById('dashMap'), graph, {
  theme: 'dark',
  x: centerPos.x,
  y: centerPos.y,
  scale: 0.62,
  offsetY: 0,
});

export const dashReviewMap = new MapCanvas(document.getElementById('dashReviewMap'), graph, {
  theme: 'dark',
  x: centerPos.x,
  y: centerPos.y,
  scale: 0.68,
  offsetY: 0,
  interactive: false,
});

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

export const dashCouriers = COURIER_SEEDS.map((seed, idx) => {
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
  return { ...seed, agent, assignedRoute: null };
});

export const dashOrders = [
  PRIMARY_ORDER,
  {
    id: 'ord-2',
    code: 'MSH-4085',
    customer: 'هشام',
    customerPhone: '010•••••712',
    requestText: '2 كيلو فاكهة موسمية (موز وتفاح) + 2 علبة لبن كامل الدسم من سوبر ماركت النور.',
    summary: '2 كيلو فاكهة + لبن من سوبر ماركت النور',
    shopName: 'سوبر ماركت النور',
    shopStreet: 'شارع المنشية',
    shopLon: 31.34938,
    shopLat: 30.51386,
    street: 'شارع وجيه أباظة',
    landmark: 'بجوار مكتبة الأندلس، الدور الأول',
    waitMin: 11,
    budget: 310,
    deliveryFee: 25,
    payLabel: 'فودافون كاش',
    status: 'submitted',
    needsClarification: false,
    photos: ['note'],
    lon: 31.3518,
    lat: 30.5172,
    assignedTo: null,
  },
  {
    id: 'ord-3',
    code: 'MSH-4086',
    customer: 'ندى',
    customerPhone: '011•••••209',
    requestText: 'كشاكيل سلك 100 ورقة (3 قطع) وأقلام رسم فحم من مكتبة المحطة.',
    summary: 'كشاكيل وأقلام رسم من مكتبة المحطة',
    shopName: 'مكتبة المحطة',
    shopStreet: 'شارع الفلكي',
    shopLon: 31.34054,
    shopLat: 30.51408,
    street: 'قرب محطة منيا القمح',
    landmark: 'قدام موقف المحطة، عمارة النيل',
    waitMin: 8,
    budget: 140,
    deliveryFee: 25,
    payLabel: 'إنستاباي',
    status: 'submitted',
    needsClarification: false,
    photos: [],
    lon: 31.3432,
    lat: 30.5160,
    assignedTo: null,
  },
  {
    id: 'ord-4',
    code: 'MSH-4087',
    customer: 'تامر',
    customerPhone: '012•••••553',
    requestText: 'مفتاح كهرباء ثنائي + لمبتين ليد 12 وات إضاءة بيضاء.',
    summary: 'مفتاح كهرباء + لمبتين من محل أدوات الكهرباء',
    shopName: 'محل أدوات الكهرباء',
    shopStreet: 'شارع الثورة',
    shopLon: 31.34382,
    shopLat: 30.51394,
    street: 'شارع الرشاح',
    landmark: 'قرب مسجد الفتح',
    waitMin: 5,
    budget: 180,
    deliveryFee: 25,
    payLabel: 'كاش',
    status: 'approved',
    needsClarification: false,
    photos: [],
    lon: 31.3508,
    lat: 30.5116,
    assignedTo: null,
  },
  {
    id: 'ord-5',
    code: 'MSH-4088',
    customer: 'مريم',
    customerPhone: '010•••••904',
    requestText: 'عيش بلدي وجبنة قديمة من فرن البلد.',
    summary: 'عيش بلدي وجبنة قديمة من فرن البلد',
    shopName: 'فرن البلد',
    shopStreet: 'شارع سوق الاثنين',
    shopLon: 31.34677,
    shopLat: 30.51111,
    street: 'شارع المنشية',
    landmark: 'عمارة 7 خلف السنترال',
    waitMin: 3,
    budget: 95,
    deliveryFee: 25,
    payLabel: 'كاش',
    status: 'approved',
    needsClarification: false,
    photos: [],
    lon: 31.3493,
    lat: 30.5138,
    assignedTo: null,
  },
  {
    id: 'ord-6',
    code: 'MSH-4089',
    customer: 'خالد',
    customerPhone: '015•••••330',
    requestText: 'توابل وعسل أبيض نصف كيلو من عطارة السوق.',
    summary: 'توابل وعسل من عطارة السوق',
    shopName: 'عطارة السوق',
    shopStreet: 'شارع سوق الاثنين',
    shopLon: 31.34677,
    shopLat: 30.51111,
    street: 'شارع سامى أباظة',
    landmark: 'أول شارع سامي أباظة يمين',
    waitMin: 1,
    budget: 260,
    deliveryFee: 25,
    payLabel: 'كاش',
    status: 'approved',
    needsClarification: false,
    photos: [],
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
// TAB SWITCHING & HEADER METRICS
// ============================================================

export function setDashboardTab(tab) {
  state.dashTab = tab;
  document.querySelectorAll('.dash-tab-btn').forEach((btn) => {
    const active = btn.dataset.dashTab === tab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.getElementById('dashPaneDispatch').classList.toggle('show', tab === 'dispatch');
  document.getElementById('dashPaneReview').classList.toggle('show', tab === 'review');
  document.getElementById('dashPaneTransfers').classList.toggle('show', tab === 'transfers');

  if (tab === 'dispatch') {
    dashMap.resize();
    renderDashboardPanels(true);
  } else if (tab === 'review') {
    dashReviewMap.resize();
    renderReviewTab();
  } else if (tab === 'transfers') {
    renderTransfersTab();
  }
}

// ============================================================
// TAB 1: DISPATCH & LIVE MAP (EXISTING)
// ============================================================

function rankCouriersForOrder(order) {
  return dashCouriers
    .map((c) => {
      const cNode = graph.snapXY(c.agent.x, c.agent.y);
      const pathToShop = graph.shortestPath(cNode, order.shopNodeId);
      const roadDistM = Math.round(pathToShop.totalMeters);
      const coversCash = c.cashFloat >= order.budget;

      let tier = 0;
      if (c.status === 'free' && coversCash) tier = 0;
      else if (c.status === 'free' && !coversCash) tier = 1;
      else if (c.status === 'lost') tier = 2;
      else tier = 3;

      return { courier: c, pathToShop, roadDistM, coversCash, tier, assignable: tier === 0 };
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
  if (hit) previewLegToShop = hit.pathToShop;
  else {
    const cNode = graph.snapXY(chosen.agent.x, chosen.agent.y);
    previewLegToShop = graph.shortestPath(cNode, order.shopNodeId);
  }
}

function focusDashboardOrder(order, instant = false) {
  const mx = (order.shopXY.x + order.custXY.x) * 0.5;
  const my = (order.shopXY.y + order.custXY.y) * 0.5;
  dashMap.setTarget(mx, my, 0.64, instant);
}

export function renderDashboardPanels(reframeMap = false) {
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
  const canAssign = Boolean(chosenItem && chosenItem.assignable && !selectedOrder.assignedTo);
  assignBtn.disabled = !canAssign;
  if (selectedOrder.assignedTo) assignBtn.textContent = `تم التعيين: ${selectedOrder.assignedTo}`;
  else if (!chosenItem) assignBtn.textContent = 'اختر مندوب متاح';
  else if (chosenItem.tier === 1) assignBtn.textContent = 'لا يمكن التعيين — العهدة لا تكفي';
  else if (!chosenItem.assignable) assignBtn.textContent = 'لا يمكن التعيين — المندوب غير متاح';
  else assignBtn.textContent = `تعيين ${chosenItem.courier.name} للطلب`;
}

// ============================================================
// TAB 2: REVIEWING A REQUEST (ITEM 12)
// ============================================================

export function renderReviewTab() {
  const reviewable = dashOrders.slice(0, 3);
  const listEl = document.getElementById('dashReviewList');
  listEl.innerHTML = '';

  for (const o of reviewable) {
    const isSel = o.id === state.reviewOrderId;
    const statusMap = {
      submitted: 'جديد',
      in_review: o.needsClarification ? 'بانتظار رد العميل' : 'قيد المراجعة',
      approved: 'تمت الموافقة',
      unavailable: 'مرفوض',
    };
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'queue-item' + (isSel ? ' selected' : '');
    btn.innerHTML = `
      <div class="queue-top">
        <span class="queue-cust">${o.customer} — <span class="num"><bdi dir="ltr">${o.code}</bdi></span></span>
        <span class="queue-wait ${o.status === 'approved' ? 'assigned' : ''}">${statusMap[o.status] || 'قيد المراجعة'}</span>
      </div>
      <div class="queue-desc">${o.summary}</div>
      <div class="queue-meta">
        <span class="num">ميزانية <bdi dir="ltr">${o.budget}</bdi> ج.م • توصيل <bdi dir="ltr">${o.deliveryFee}</bdi> ج.م</span>
        <span>${o.payLabel}</span>
      </div>
    `;
    btn.addEventListener('click', () => {
      state.reviewOrderId = o.id;
      state.reviewRejecting = false;
      renderReviewTab();
    });
    listEl.appendChild(btn);
  }

  const order = reviewable.find((o) => o.id === state.reviewOrderId) || reviewable[0];
  if (!order) return;

  document.getElementById('dRevCode').textContent = order.code;
  document.getElementById('dRevCustomer').textContent = `${order.customer} (${order.customerPhone})`;
  document.getElementById('dRevAddress').textContent = `${order.street} — ${order.landmark}`;
  document.getElementById('dRevShop').textContent = `${order.shopName} — ${order.shopStreet}`;
  document.getElementById('dRevText').textContent = order.requestText;
  document.getElementById('dRevPay').textContent = order.payLabel;

  // Render customer attached photos
  const photosWrap = document.getElementById('dRevPhotos');
  photosWrap.innerHTML = '';
  const photos = order.photos && order.photos.length > 0 ? order.photos : [];
  if (photos.length === 0) {
    photosWrap.innerHTML = '<span class="d-muted-note">لا توجد صور مرفقة من العميل</span>';
  } else {
    for (const kind of photos) {
      const box = document.createElement('div');
      box.className = 'd-photo-item';
      const img = document.createElement('img');
      img.src = makePhotoThumbDataUrl(kind);
      img.alt = kind === 'parts-box' ? 'صورة مرفقة للطلب' : 'ورقة الطلبات';
      box.appendChild(img);
      photosWrap.appendChild(box);
    }
  }

  // Frame review mini-map to fit both shop and customer pins cleanly
  let minX = Math.min(order.shopXY.x, order.custXY.x);
  let maxX = Math.max(order.shopXY.x, order.custXY.x);
  let minY = Math.min(order.shopXY.y, order.custXY.y);
  let maxY = Math.max(order.shopXY.y, order.custXY.y);
  for (const p of order.shopToCustRoute.pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const mapW = Math.max(400, dashReviewMap.width || 660);
  const mapH = Math.max(160, dashReviewMap.height || 220);
  const fitSc = Math.max(0.18, Math.min(0.55, Math.min((mapW - 140) / Math.max(180, maxX - minX), (mapH - 86) / Math.max(180, maxY - minY))));
  dashReviewMap.setTarget((minX + maxX) * 0.5, (minY + maxY) * 0.5 - 10 / fitSc, fitSc, true);

  // Zone fee & budget controls
  document.getElementById('dRevFeeVal').innerHTML = `<bdi dir="ltr">${order.deliveryFee}</bdi> ج.م`;
  document.getElementById('dRevBudgetVal').innerHTML = `<bdi dir="ltr">${order.budget}</bdi> ج.م`;
  document.getElementById('dRevTotalExpected').innerHTML = `<bdi dir="ltr">${order.budget + order.deliveryFee}</bdi> ج.م`;

  const askInput = document.getElementById('dRevAskInput');
  if (document.activeElement !== askInput && !askInput.value) {
    askInput.value = order.clarificationQuestion || PRIMARY_ORDER.clarificationQuestion;
  }

  const clarPending = document.getElementById('dRevClarPending');
  clarPending.classList.toggle('show', Boolean(order.needsClarification));
  document.getElementById('dRevRejectBox').classList.toggle('show', state.reviewRejecting);

  const approveBtn = document.getElementById('btnDashApproveReq');
  approveBtn.disabled = Boolean(order.needsClarification || order.status === 'approved' || order.status === 'unavailable');
  if (order.needsClarification) approveBtn.textContent = 'الاعتماد متوقف حتى يرد العميل';
  else if (order.status === 'approved') approveBtn.textContent = 'تمت الموافقة على الطلب';
  else if (order.status === 'unavailable') approveBtn.textContent = 'تم رفض الطلب';
  else approveBtn.textContent = 'اعتماد الطلب وتحديد الميزانية';
}

// ============================================================
// TAB 3: CONFIRMING A TRANSFER (ITEM 13)
// ============================================================

export function renderTransfersTab() {
  const listEl = document.getElementById('dashTransferList');
  listEl.innerHTML = '';

  const getExpected = (tr) => (tr.usePrimaryOrder ? getOrderTotals(PRIMARY_ORDER).prepayAmount : tr.expectedAmount);
  const getRef = (tr) => (tr.usePrimaryOrder ? PRIMARY_ORDER.transferRef : tr.txRef);

  for (const tr of PENDING_TRANSFERS) {
    const isSel = tr.id === state.selectedTransferId;
    const expected = getExpected(tr);
    const ref = getRef(tr);
    const statusLabel =
      tr.status === 'confirmed'
        ? 'تم التأكيد'
        : tr.status === 'rejected'
          ? 'مرفوض'
          : tr.duplicateOf
            ? 'مرجع مكرر'
            : 'بانتظار التأكيد';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'queue-item' + (isSel ? ' selected' : '');
    btn.innerHTML = `
      <div class="queue-top">
        <span class="queue-cust">${tr.customer} — <span class="num"><bdi dir="ltr">${tr.orderCode}</bdi></span></span>
        <span class="state-tag ${tr.duplicateOf ? 'low-float' : tr.status === 'confirmed' ? 'free' : 'busy'}">${statusLabel}</span>
      </div>
      <div class="queue-desc num">${tr.methodLabel} • مرجع <bdi dir="ltr">${ref}</bdi></div>
      <div class="queue-meta">
        <span class="num">المتوقع: <bdi dir="ltr">${expected}</bdi> ج.م</span>
        <span>${tr.submittedAt}</span>
      </div>
    `;
    btn.addEventListener('click', () => {
      state.selectedTransferId = tr.id;
      state.transferRejecting = false;
      renderTransfersTab();
    });
    listEl.appendChild(btn);
  }

  const tr = PENDING_TRANSFERS.find((t) => t.id === state.selectedTransferId) || PENDING_TRANSFERS[0];
  if (!tr) return;

  const expected = getExpected(tr);
  const ref = getRef(tr);

  document.getElementById('dTrOrderCode').textContent = tr.orderCode;
  document.getElementById('dTrCustomer').textContent = tr.customer;
  document.getElementById('dTrMethod').textContent = tr.methodLabel;
  document.getElementById('dTrAccount').textContent = tr.account;
  document.getElementById('dTrExpected').innerHTML = `<bdi dir="ltr">${expected}</bdi> ج.م`;
  document.getElementById('dTrRef').textContent = ref;

  // Duplicate reference warning flag (unique per payment method per ORDER_STATES.md)
  const dupBanner = document.getElementById('dTrDupBanner');
  dupBanner.classList.toggle('show', Boolean(tr.duplicateOf));
  if (tr.duplicateOf) {
    document.getElementById('dTrDupText').innerHTML =
      `رقم العملية <bdi dir="ltr">${ref}</bdi> مستخدم من قبل في الطلب <bdi dir="ltr">${tr.duplicateOf.orderCode}</bdi> (${tr.duplicateOf.customer} — ${tr.duplicateOf.confirmedAt} بمبلغ <bdi dir="ltr">${tr.duplicateOf.amount}</bdi> ج.م). لا يمكن تأكيد نفس المرجع مرتين.`;
  }

  renderTransferScreenshot(document.getElementById('dashTransferCanvas'), {
    methodLabel: tr.methodLabel,
    amount: expected,
    account: tr.account,
    txRef: ref,
    dark: true,
  });

  document.getElementById('dTrRejectBox').classList.toggle('show', state.transferRejecting);
  const feedbackEl = document.getElementById('dTrFeedback');
  if (tr.status === 'confirmed') {
    feedbackEl.textContent = `تم تأكيد التحويل للطلب ${tr.orderCode} — الطلب جاهز لتعيين مندوب`;
  } else if (tr.status === 'rejected') {
    feedbackEl.textContent = `تم رفض التحويل: ${tr.rejectReason}`;
  } else {
    feedbackEl.textContent = '';
  }

  const confirmBtn = document.getElementById('btnConfirmTransfer');
  const blockedByDup = Boolean(tr.duplicateOf);
  confirmBtn.disabled = blockedByDup || tr.status === 'confirmed' || tr.status === 'rejected';
  if (blockedByDup) confirmBtn.textContent = 'لا يمكن التأكيد — رقم العملية مكرر';
  else if (tr.status === 'confirmed') confirmBtn.textContent = 'تم تأكيد التحويل';
  else if (tr.status === 'rejected') confirmBtn.textContent = 'تم رفض التحويل';
  else confirmBtn.textContent = 'تأكيد وصول المبلغ في حساب الشركة';
}

// ============================================================
// INIT & TICK
// ============================================================

export function initDashboard() {

  document.querySelectorAll('.dash-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.dashTab;
      if (tab === 'dispatch') appHooks.navigate('dashboard');
      else if (tab === 'review') appHooks.navigate('dashboard-review');
      else if (tab === 'transfers') appHooks.navigate('dashboard-transfers');
    });
  });

  // Tab 1 assign
  document.getElementById('btnAssignCourier').addEventListener('click', () => {
    const order = dashOrders.find((o) => o.id === state.selectedOrderId);
    if (!order || order.assignedTo) return;
    const ranked = rankCouriersForOrder(order);
    const chosenItem = ranked.find((r) => r.courier.id === state.chosenCourierId);
    if (!chosenItem || !chosenItem.assignable) return;

    const courier = chosenItem.courier;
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

  // Tab 2 Review controls
  const getReviewOrder = () => dashOrders.find((o) => o.id === state.reviewOrderId) || dashOrders[0];
  document.getElementById('btnDRevFeeMinus').addEventListener('click', () => {
    const o = getReviewOrder();
    o.deliveryFee = Math.max(10, o.deliveryFee - 5);
    appHooks.syncAll();
  });
  document.getElementById('btnDRevFeePlus').addEventListener('click', () => {
    const o = getReviewOrder();
    o.deliveryFee = Math.min(100, o.deliveryFee + 5);
    appHooks.syncAll();
  });
  document.getElementById('btnDRevBudgetMinus').addEventListener('click', () => {
    const o = getReviewOrder();
    o.budget = Math.max(20, o.budget - 10);
    if (o.id === PRIMARY_ORDER.id) o.actualPrice = Math.max(o.budget + 45, 165);
    appHooks.syncAll();
  });
  document.getElementById('btnDRevBudgetPlus').addEventListener('click', () => {
    const o = getReviewOrder();
    o.budget = Math.min(2000, o.budget + 10);
    if (o.id === PRIMARY_ORDER.id) o.actualPrice = Math.max(o.budget + 45, 165);
    appHooks.syncAll();
  });
  document.getElementById('btnDashAskCust').addEventListener('click', () => {
    const o = getReviewOrder();
    const q = document.getElementById('dRevAskInput').value.trim();
    if (!q) return;
    o.clarificationQuestion = q;
    o.needsClarification = true;
    o.status = 'in_review';
    document.getElementById('dRevFeedback').textContent = 'تم إرسال السؤال للعميل — الاعتماد متوقف حتى الرد';
    appHooks.syncAll();
  });
  document.getElementById('btnDashApproveReq').addEventListener('click', () => {
    const o = getReviewOrder();
    if (o.needsClarification) return;
    o.status = 'approved';
    state.reviewRejecting = false;
    document.getElementById('dRevFeedback').textContent = `تم اعتماد الطلب ${o.code} بميزانية ${o.budget} ج.م وتوصيل ${o.deliveryFee} ج.م`;
    appHooks.syncAll();
  });
  document.getElementById('btnDashOpenRejectReq').addEventListener('click', () => {
    state.reviewRejecting = !state.reviewRejecting;
    renderReviewTab();
  });
  document.getElementById('btnDashConfirmRejectReq').addEventListener('click', () => {
    const o = getReviewOrder();
    const reason = document.getElementById('dRevRejectReason').value.trim();
    if (!reason) return;
    o.status = 'unavailable';
    o.adminRejectReason = reason;
    state.reviewRejecting = false;
    document.getElementById('dRevFeedback').textContent = `تم رفض الطلب: ${reason}`;
    appHooks.syncAll();
  });

  // Tab 3 Transfer controls
  const getTransfer = () => PENDING_TRANSFERS.find((t) => t.id === state.selectedTransferId) || PENDING_TRANSFERS[0];
  document.getElementById('btnConfirmTransfer').addEventListener('click', () => {
    const tr = getTransfer();
    if (!tr || tr.duplicateOf) return;
    tr.status = 'confirmed';
    if (tr.usePrimaryOrder) PRIMARY_ORDER.paymentStatus = 'confirmed';
    state.transferRejecting = false;
    appHooks.syncAll();
  });
  document.getElementById('btnOpenRejectTransfer').addEventListener('click', () => {
    state.transferRejecting = !state.transferRejecting;
    renderTransfersTab();
  });
  document.getElementById('btnConfirmRejectTransfer').addEventListener('click', () => {
    const tr = getTransfer();
    const reason = document.getElementById('dTrRejectReason').value.trim();
    if (!tr || !reason) return;
    tr.status = 'rejected';
    tr.rejectReason = reason;
    if (tr.usePrimaryOrder) {
      PRIMARY_ORDER.paymentStatus = 'rejected';
      PRIMARY_ORDER.transferRejectReason = reason;
    }
    state.transferRejecting = false;
    appHooks.syncAll();
  });
}

export function syncDashboardUI() {
  if (state.dashTab === 'dispatch') renderDashboardPanels(false);
  else if (state.dashTab === 'review') renderReviewTab();
  else if (state.dashTab === 'transfers') renderTransfersTab();
}

export function tickDashboard(dtMs, pulseTime) {
  if (state.dashTab === 'dispatch') {
    for (const c of dashCouriers) {
      if (c.status !== 'lost') c.agent.update(dtMs, graph, reducedMotion);
    }
    dashMap.stepCamera(dtMs, reducedMotion);
    const selOrder = dashOrders.find((o) => o.id === state.selectedOrderId);

    dashMap.render(
      (ctx, { toX, toY, theme }) => {
        for (const c of dashCouriers) {
          if (c.assignedRoute && c.id !== state.chosenCourierId) {
            drawSplitRoute(ctx, c.assignedRoute, c.agent.distance, toX, toY, theme, { width: 3.0 });
          }
        }
        if (previewLegToCust) {
          drawSplitRoute(ctx, previewLegToCust, 0, toX, toY, theme, { dashed: false, width: 4.4, hidePast: true });
        }
        if (previewLegToShop) {
          drawSplitRoute(ctx, previewLegToShop, 0, toX, toY, theme, { dashed: true, width: 4.0, hidePast: true });
        }
        for (const o of dashOrders) {
          if (o.id === state.selectedOrderId) continue;
          drawPlacePin(ctx, toX(o.custXY.x), toY(o.custXY.y), { type: 'dest', dark: true, label: '' });
        }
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
          for (const c of dashCouriers) obs.push({ x: toX(c.agent.x), y: toY(c.agent.y), w: 46, h: 46 });
          return obs;
        },
      }
    );
  } else if (state.dashTab === 'review') {
    const order = dashOrders.find((o) => o.id === state.reviewOrderId) || dashOrders[0];
    dashReviewMap.stepCamera(dtMs, reducedMotion);
    dashReviewMap.render(
      (ctx, { toX, toY, theme }) => {
        if (!order) return;
        drawSplitRoute(ctx, order.shopToCustRoute, 0, toX, toY, theme, { width: 4.0, hidePast: true });
        drawPlacePin(ctx, toX(order.shopXY.x), toY(order.shopXY.y), {
          type: 'shop',
          dark: true,
          label: order.shopName,
        });
        drawPlacePin(ctx, toX(order.custXY.x), toY(order.custXY.y), {
          type: 'dest',
          dark: true,
          label: order.customer,
        });
      },
      {
        attrRight: true,
        getObstacles: (ctx, { toX, toY }) =>
          order
            ? [
                ...getPinObstacleBox(ctx, toX(order.shopXY.x), toY(order.shopXY.y), order.shopName),
                ...getPinObstacleBox(ctx, toX(order.custXY.x), toY(order.custXY.y), order.customer),
              ]
            : [],
      }
    );
  }
}

export function resizeDashboardMaps() {
  dashMap.resize();
  dashReviewMap.resize();
}
