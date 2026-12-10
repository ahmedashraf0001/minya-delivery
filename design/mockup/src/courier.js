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
  NODE_HOME,
  NODE_SHOP,
  HERO_ROUTE,
  PRIMARY_ORDER,
  COURIER_SHIFT,
  getOrderTotals,
  getShiftSummary,
  state,
  renderPrePurchaseNote,
  renderPurchaseReceipt,
  makePhotoThumbDataUrl,
  appHooks,
} from './state.js';

// Karim's starting point near شارع الرشيدي -> shop route
const COURIER_START_NODE = graph.snapLonLat(31.3478, 30.5112);
const ROUTE_TO_SHOP = graph.shortestPath(COURIER_START_NODE, NODE_SHOP);
const courierWaitPos = graph.nodes[COURIER_START_NODE];

export const courierWaitMap = new MapCanvas(document.getElementById('courierWaitMap'), graph, {
  theme: 'light',
  x: courierWaitPos.x,
  y: courierWaitPos.y,
  scale: 0.92,
  offsetY: -95,
});

export const courierOrderMap = new MapCanvas(document.getElementById('courierOrderMap'), graph, {
  theme: 'light',
  x: courierWaitPos.x,
  y: courierWaitPos.y,
  scale: 0.9,
  offsetY: 0,
  interactive: false,
});

const courierToShopAgent = new CourierTrackAgent(ROUTE_TO_SHOP, {
  speedMps: 9.5,
  sampleIntervalMs: 1200,
  loop: true,
  startDist: ROUTE_TO_SHOP.totalMeters * 0.35,
});

const courierToCustAgent = new CourierTrackAgent(HERO_ROUTE, {
  speedMps: 10.5,
  sampleIntervalMs: 1200,
  loop: true,
  startDist: HERO_ROUTE.totalMeters * 0.42,
});

const STEP_META = [
  { key: 'accepted', idx: 1, label: 'رايح للمحل', stateCode: 'accepted', primaryLabel: 'وصلت المحل' },
  { key: 'at_source', idx: 2, label: 'في المحل', stateCode: 'at_source', primaryLabel: 'اكتب السعر الفعلي' },
  { key: 'enter_price', idx: 3, label: 'السعر والتسعيرة', stateCode: 'at_source', primaryLabel: 'ابعت السعر لموافقة العميل' },
  { key: 'price_pending', idx: 4, label: 'انتظار الموافقة', stateCode: 'price_pending', primaryLabel: 'وصلت الموافقة — صوّر الفاتورة' },
  { key: 'bought', idx: 5, label: 'تم الشراء', stateCode: 'purchased', primaryLabel: 'اشتريت — طالع للعميل' },
  { key: 'on_the_way', idx: 6, label: 'في الطريق للعميل', stateCode: 'on_the_way', primaryLabel: 'وصلت عند العميل' },
  { key: 'arrived', idx: 7, label: 'عند العميل', stateCode: 'arrived', primaryLabel: 'تحصيل وتسليم الطلب' },
  { key: 'collect', idx: 8, label: 'التحصيل والإغلاق', stateCode: 'delivered', primaryLabel: 'تأكيد التحصيل وإغلاق الطلب' },
];

function formatMeters(m) {
  const rounded = Math.round(m);
  return rounded >= 1000 ? `${(rounded / 1000).toFixed(1)} كم` : `${rounded} م`;
}

// ============================================================
// RENDER COURIER SCREENS
// ============================================================

export function syncCourierUI() {
  const o = PRIMARY_ORDER;
  const totals = getOrderTotals(o);
  const shift = getShiftSummary();

  // 6. Off shift & Waiting
  document.getElementById('cOffFloat').innerHTML = `<bdi dir="ltr">${shift.startFloat}</bdi> ج.م`;
  document.getElementById('cWaitFloat').innerHTML = `<bdi dir="ltr">${shift.handover}</bdi> ج.م`;
  document.getElementById('cWaitDeliveries').textContent = String(shift.deliveriesCount);
  document.getElementById('cWaitEarnings').innerHTML = `<bdi dir="ltr">${shift.earnings}</bdi> ج.م`;

  // 7. Incoming Offer
  const sec = Math.max(0, state.courierOfferSec);
  document.getElementById('offerCountdown').textContent = `00:${String(sec).padStart(2, '0')}`;
  const pct = Math.max(0, Math.min(100, (sec / 45) * 100));
  document.getElementById('offerCountdownFill').style.width = `${pct}%`;
  document.getElementById('offerDistShop').textContent = formatMeters(ROUTE_TO_SHOP.totalMeters);
  document.getElementById('offerDistCust').textContent = formatMeters(HERO_ROUTE.totalMeters);
  document.getElementById('offerItems').textContent = o.requestText;
  document.getElementById('offerShop').textContent = `${o.shopName} — ${o.shopStreet}`;
  document.getElementById('offerDest').textContent = `${o.street} (${o.customer})`;
  document.getElementById('offerBudget').innerHTML = `<bdi dir="ltr">${totals.budget}</bdi> ج.م`;
  document.getElementById('offerEarning').innerHTML = `<bdi dir="ltr">${o.courierEarning}</bdi> ج.م`;

  document.getElementById('offerDeclineBox').classList.toggle('show', state.courierOfferDeclining);
  document.getElementById('offerFooterMain').style.display = state.courierOfferDeclining ? 'none' : 'flex';
  document.querySelectorAll('.decline-reason-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.reason === state.courierDeclineReason);
  });

  // 8, 9, 10. Active order step
  renderCourierOrderStep();

  // 11. End of shift
  renderEndShiftUI(shift);
}

export function renderCourierOrderStep() {
  const o = PRIMARY_ORDER;
  const totals = getOrderTotals(o);
  const meta = STEP_META.find((s) => s.key === state.courierStep) || STEP_META[0];

  document.getElementById('cOrderStepNum').innerHTML = `الخطوة <bdi dir="ltr">${meta.idx}</bdi> من <bdi dir="ltr">8</bdi>`;
  document.getElementById('cOrderStepTag').textContent = meta.label;
  document.getElementById('cOrderCode').textContent = o.code;

  // Progress bar segments
  document.querySelectorAll('#cStepBar .c-step-seg').forEach((seg, i) => {
    seg.classList.toggle('done', i + 1 < meta.idx);
    seg.classList.toggle('current', i + 1 === meta.idx);
  });

  // Show/hide offline banner and pending-send box (Item 10)
  document.getElementById('cOfflineBanner').classList.toggle('show', state.courierOffline);
  document.getElementById('cPendingSendBox').classList.toggle('show', state.courierOffline && state.courierPendingAction);

  // Show/hide "مش لاقي الطلب" button ONLY in at_source / enter_price / price_pending (per ORDER_STATES)
  const canNotFound =
    state.courierStep === 'at_source' ||
    state.courierStep === 'enter_price' ||
    state.courierStep === 'price_pending';
  document.getElementById('btnCourierNotFound').style.display = canNotFound ? 'inline-flex' : 'none';
  document.getElementById('cNotFoundBanner').classList.toggle('show', state.courierNotFoundSent && canNotFound);

  // Show/hide map box (used in accepted & on_the_way)
  const showMap = state.courierStep === 'accepted' || state.courierStep === 'on_the_way';
  document.getElementById('cOrderMapWrap').classList.toggle('show', showMap);

  // Toggle step panes
  document.querySelectorAll('.c-step-pane').forEach((p) => {
    p.classList.toggle('show', p.dataset.stepPane === state.courierStep);
  });

  // Populate step-specific figures from shared PRIMARY_ORDER
  // accepted
  document.getElementById('cGoShopName').textContent = o.shopName;
  document.getElementById('cGoShopStreet').textContent = `${o.shopStreet} • ${formatMeters(ROUTE_TO_SHOP.totalMeters)}`;
  document.getElementById('cGoItems').textContent = o.shortItems;
  document.getElementById('cGoBudget').innerHTML = `<bdi dir="ltr">${totals.budget}</bdi> ج.م`;

  // at_source
  document.getElementById('cAtShopName').textContent = `${o.shopName} — ${o.shopStreet}`;
  document.getElementById('cAtShopItems').textContent = o.requestText;
  document.getElementById('cAtShopBudget').innerHTML = `<bdi dir="ltr">${totals.budget}</bdi> ج.م`;
  const refImg = document.getElementById('cCustomerPhotoImg');
  if (refImg && !refImg.dataset.rendered) {
    refImg.src = makePhotoThumbDataUrl('parts-box');
    refImg.dataset.rendered = '1';
  }

  // enter_price
  const priceInput = document.getElementById('cActualPriceInput');
  if (document.activeElement !== priceInput) priceInput.value = String(totals.actualPrice);
  const aboveBudget = totals.actualPrice > totals.budget;
  const priceHint = document.getElementById('cPriceBudgetHint');
  if (aboveBudget) {
    priceHint.className = 'c-price-hint is-over';
    priceHint.innerHTML = `أعلى من الميزانية (<bdi dir="ltr">${totals.budget}</bdi> ج.م) بـ <bdi dir="ltr">+${totals.priceDiff}</bdi> ج.م — هيحتاج موافقة العميل قبل الشراء`;
  } else {
    priceHint.className = 'c-price-hint is-ok';
    priceHint.innerHTML = `ضمن الميزانية (<bdi dir="ltr">${totals.budget}</bdi> ج.م) — تقدر تشتري مباشرة بعد تصوير التسعيرة`;
  }
  renderPrePurchaseNote(document.getElementById('cPriceNoteCanvas'), totals.actualPrice);
  document.getElementById('cPricePhotoPreview').classList.toggle('show', state.courierPricePhotoAttached);

  // price_pending
  document.getElementById('cWaitBudget').innerHTML = `<bdi dir="ltr">${totals.budget}</bdi> ج.م`;
  document.getElementById('cWaitActual').innerHTML = `<bdi dir="ltr">${totals.actualPrice}</bdi> ج.م`;
  document.getElementById('cWaitDiff').innerHTML = `<bdi dir="ltr">+${totals.priceDiff}</bdi> ج.م`;

  // bought
  document.getElementById('cBoughtPaid').innerHTML = `<bdi dir="ltr">${totals.actualPrice}</bdi> ج.م`;
  renderPurchaseReceipt(document.getElementById('cReceiptCanvas'), totals.actualPrice);
  document.getElementById('cReceiptPreview').classList.toggle('show', state.courierReceiptAttached);

  // on_the_way
  document.getElementById('cOnWayDest').textContent = `${o.customer} — ${o.street}`;
  document.getElementById('cOnWayLandmark').textContent = o.landmark;
  document.getElementById('cOnWayDist').textContent = formatMeters(HERO_ROUTE.totalMeters);

  // arrived
  document.getElementById('cArrivedCustomer').textContent = o.customer;
  document.getElementById('cArrivedAddress').textContent = `${o.street} • ${o.landmark}`;
  document.getElementById('cArrivedDue').innerHTML = `<bdi dir="ltr">${totals.finalTotal}</bdi> ج.م`;

  // collect (Item 9)
  renderCollectStep(totals);

  // Primary bottom button (always >= 56px, one primary action per step)
  const primaryBtn = document.getElementById('btnCourierPrimary');
  let btnLabel = meta.primaryLabel;
  if (state.courierStep === 'enter_price') {
    btnLabel = aboveBudget ? 'ابعت السعر لموافقة العميل' : 'تأكيد السعر والانتقال للفاتورة';
  } else if (state.courierStep === 'collect') {
    btnLabel =
      state.courierCollectMode === 'cash' || state.courierCollectMode === 'prepaid-extra'
        ? 'تأكيد التحصيل وإغلاق الطلب'
        : 'تأكيد التسليم وإغلاق الطلب';
  }

  let canSubmit = true;
  if (state.courierStep === 'collect') {
    const due = getCollectDueAmount(totals);
    if (due > 0 && state.courierCashReceived < due) {
      canSubmit = false;
    }
  }

  if (state.courierOffline && state.courierPendingAction) {
    primaryBtn.textContent = 'في انتظار الإرسال — إعادة المحاولة';
    primaryBtn.classList.add('is-pending');
    primaryBtn.disabled = false;
  } else {
    primaryBtn.textContent = btnLabel;
    primaryBtn.classList.remove('is-pending');
    primaryBtn.disabled = !canSubmit;
  }
}

function getCollectDueAmount(totals) {
  if (state.courierCollectMode === 'cash') return totals.finalTotal;
  if (state.courierCollectMode === 'prepaid-extra') return Math.max(0, totals.finalTotal - totals.prepayAmount);
  return 0;
}

function renderCollectStep(totals) {
  const mode = state.courierCollectMode;
  document.querySelectorAll('.collect-mode-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.collectMode === mode);
  });

  const dueBox = document.getElementById('cCollectDueHero');
  const dueSub = document.getElementById('cCollectDueSub');
  const cashCalc = document.getElementById('cCashCalcBox');
  const paidBadge = document.getElementById('cPrepaidZeroBox');

  if (mode === 'cash') {
    const due = totals.finalTotal;
    dueBox.innerHTML = `<span class="c-due-label">المطلوب تحصيله كاش</span><strong class="c-due-big num" id="cCollectDueVal"><bdi dir="ltr">${due}</bdi> ج.م</strong>`;
    dueSub.innerHTML = `سعر الطلب <bdi dir="ltr">${totals.actualPrice}</bdi> ج.م + التوصيل <bdi dir="ltr">${totals.deliveryFee}</bdi> ج.م`;
    cashCalc.classList.add('show');
    paidBadge.classList.remove('show');
    renderCashChangeUI(due);
  } else if (mode === 'prepaid-exact') {
    dueBox.innerHTML = `<span class="c-due-label">طلب مدفوع مسبقاً</span><strong class="c-due-big is-paid-msg" id="cCollectDueVal">مدفوع، متاخدش فلوس</strong>`;
    dueSub.innerHTML = `العميل دفع <bdi dir="ltr">${totals.prepayAmount}</bdi> ج.م مسبقاً ومفيش أي فرق سعر`;
    cashCalc.classList.remove('show');
    paidBadge.classList.add('show');
  } else if (mode === 'prepaid-extra') {
    const diff = Math.max(0, totals.finalTotal - totals.prepayAmount);
    dueBox.innerHTML = `<span class="c-due-label">فرق سعر للتحصيل من العميل</span><strong class="c-due-big num" id="cCollectDueVal"><bdi dir="ltr">${diff}</bdi> ج.م</strong>`;
    dueSub.innerHTML = `المدفوع مسبقاً <bdi dir="ltr">${totals.prepayAmount}</bdi> ج.م • الإجمالي الفعلي <bdi dir="ltr">${totals.finalTotal}</bdi> ج.م`;
    cashCalc.classList.add('show');
    paidBadge.classList.remove('show');
    renderCashChangeUI(diff);
  } else {
    // prepaid-refund: actual price was 20 less than budget
    const refund = 20;
    const actualLess = totals.prepayAmount - refund;
    dueBox.innerHTML = `<span class="c-due-label">فرق يُرد للعميل من العهدة</span><strong class="c-due-big num" id="cCollectDueVal">رجّع <bdi dir="ltr">${refund}</bdi> ج.م</strong>`;
    dueSub.innerHTML = `المدفوع مسبقاً <bdi dir="ltr">${totals.prepayAmount}</bdi> ج.م • الإجمالي الفعلي <bdi dir="ltr">${actualLess}</bdi> ج.م`;
    cashCalc.classList.remove('show');
    paidBadge.classList.remove('show');
  }
}

function renderCashChangeUI(due) {
  const receivedInput = document.getElementById('cCashReceivedInput');
  if (document.activeElement !== receivedInput) {
    receivedInput.value = String(state.courierCashReceived);
  }
  const change = state.courierCashReceived - due;
  const changeEl = document.getElementById('cCashChangeVal');
  const changeRow = document.getElementById('cCashChangeRow');
  if (change >= 0) {
    changeRow.classList.remove('is-short');
    changeEl.innerHTML = `<bdi dir="ltr">${change}</bdi> ج.م`;
    document.getElementById('cCashChangeLabel').textContent = 'الباقي للعميل';
  } else {
    changeRow.classList.add('is-short');
    changeEl.innerHTML = `ناقص <bdi dir="ltr">${Math.abs(change)}</bdi> ج.م`;
    document.getElementById('cCashChangeLabel').textContent = 'المبلغ المستلم أقل من المطلوب';
  }
  const presets = due === 190 ? [190, 200, 250] : [due, Math.ceil(due / 50) * 50, Math.ceil(due / 50) * 50 + 50];
  document.querySelectorAll('#cQuickBills .bill-btn').forEach((btn, idx) => {
    const val = presets[idx] || due;
    btn.dataset.bill = String(val);
    btn.innerHTML = `<bdi dir="ltr">${val}</bdi> ج.م`;
    btn.classList.toggle('active', state.courierCashReceived === val);
  });
}

function renderEndShiftUI(shift) {
  document.getElementById('shiftStartFloat').innerHTML = `<bdi dir="ltr">${shift.startFloat}</bdi> ج.م`;
  document.getElementById('shiftSpent').innerHTML = `<bdi dir="ltr">${shift.spent}</bdi> ج.م`;
  document.getElementById('shiftCollected').innerHTML = `<bdi dir="ltr">${shift.collected}</bdi> ج.م`;
  document.getElementById('shiftHandover').innerHTML = `<bdi dir="ltr">${shift.handover}</bdi> ج.م`;
  document.getElementById('shiftEarningsNote').innerHTML = `مستحقاتك عن <bdi dir="ltr">${shift.deliveriesCount}</bdi> توصيلات: <bdi dir="ltr">${shift.earnings}</bdi> ج.م (تُصرف في كشف الحساب)`;

  const list = document.getElementById('shiftOrdersList');
  list.innerHTML = '';
  for (const e of shift.entries) {
    const row = document.createElement('div');
    row.className = 'shift-order-row';
    row.innerHTML = `
      <div class="shift-order-top">
        <span class="shift-order-name">${e.customer} — ${e.items}</span>
        <span class="shift-order-code num"><bdi dir="ltr">${e.code}</bdi></span>
      </div>
      <div class="shift-order-nums num">
        <span>صرف: <bdi dir="ltr">${e.spent}</bdi> ج.م</span>
        <span>تحصيل: <bdi dir="ltr">${e.collected}</bdi> ج.م</span>
      </div>
    `;
    list.appendChild(row);
  }

  document.getElementById('shiftEndedBanner').classList.toggle('show', state.courierShiftEnded);
  const btnEnd = document.getElementById('btnConfirmEndShift');
  btnEnd.disabled = state.courierShiftEnded;
  btnEnd.textContent = state.courierShiftEnded ? 'تم إنهاء الوردية وتسجيل العهدة' : 'تأكيد إنهاء الوردية وتسليم العهدة';
}

// ============================================================
// INIT & EVENTS
// ============================================================

export function initCourier() {

  // Off shift -> start shift
  document.getElementById('btnStartShift').addEventListener('click', () => {
    COURIER_SHIFT.onShift = true;
    state.courierShiftEnded = false;
    appHooks.navigate('courier-waiting');
  });

  // Waiting -> end shift / open offer
  document.getElementById('btnGoEndShift').addEventListener('click', () => appHooks.navigate('courier-end-shift'));
  document.getElementById('btnPreviewOffer').addEventListener('click', () => {
    state.courierOfferSec = 38;
    state.courierOfferDeclining = false;
    appHooks.navigate('courier-offer');
  });

  // Offer accept / decline
  document.getElementById('btnAcceptOffer').addEventListener('click', () => {
    PRIMARY_ORDER.status = 'accepted';
    PRIMARY_ORDER.assignedTo = COURIER_SHIFT.courierName;
    state.courierOffline = false;
    state.courierPendingAction = false;
    appHooks.navigate('courier-step-accepted');
  });
  document.getElementById('btnOpenDecline').addEventListener('click', () => {
    state.courierOfferDeclining = true;
    syncCourierUI();
  });
  document.getElementById('btnCancelDecline').addEventListener('click', () => {
    state.courierOfferDeclining = false;
    syncCourierUI();
  });
  document.querySelectorAll('.decline-reason-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.courierDeclineReason = btn.dataset.reason;
      syncCourierUI();
    });
  });
  document.getElementById('btnConfirmDecline').addEventListener('click', () => {
    state.courierOfferDeclining = false;
    appHooks.navigate('courier-waiting');
  });

  // Active order utility buttons
  const cCallToast = document.getElementById('courierCallToast');
  let cCallT = null;
  document.getElementById('btnCourierCallCust').addEventListener('click', () => {
    cCallToast.classList.add('show');
    clearTimeout(cCallT);
    cCallT = setTimeout(() => cCallToast.classList.remove('show'), 4000);
  });
  document.getElementById('btnCourierEndCall').addEventListener('click', () => {
    cCallToast.classList.remove('show');
  });
  document.getElementById('btnCourierNotFound').addEventListener('click', () => {
    state.courierNotFoundSent = true;
    syncCourierUI();
  });

  // Price entry controls
  document.getElementById('cActualPriceInput').addEventListener('input', (e) => {
    const val = Math.max(10, Math.min(5000, parseInt(e.target.value, 10) || 0));
    PRIMARY_ORDER.actualPrice = val;
    appHooks.syncAll();
  });
  document.getElementById('btnCPriceMinus').addEventListener('click', () => {
    PRIMARY_ORDER.actualPrice = Math.max(10, PRIMARY_ORDER.actualPrice - 5);
    appHooks.syncAll();
  });
  document.getElementById('btnCPricePlus').addEventListener('click', () => {
    PRIMARY_ORDER.actualPrice = Math.min(5000, PRIMARY_ORDER.actualPrice + 5);
    appHooks.syncAll();
  });
  document.getElementById('btnCTakePricePhoto').addEventListener('click', () => {
    state.courierPricePhotoAttached = true;
    syncCourierUI();
  });
  document.getElementById('btnCTakeReceipt').addEventListener('click', () => {
    state.courierReceiptAttached = true;
    syncCourierUI();
  });

  // Collect mode controls
  document.querySelectorAll('.collect-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.courierCollectMode = btn.dataset.collectMode;
      const totals = getOrderTotals(PRIMARY_ORDER);
      if (state.courierCollectMode === 'cash') state.courierCashReceived = 200;
      else if (state.courierCollectMode === 'prepaid-extra') {
        state.courierCashReceived = Math.max(50, Math.ceil((totals.finalTotal - totals.prepayAmount) / 10) * 10);
      }
      syncCourierUI();
    });
  });
  document.getElementById('cCashReceivedInput').addEventListener('input', (e) => {
    state.courierCashReceived = Math.max(0, parseInt(e.target.value, 10) || 0);
    renderCourierOrderStep();
  });
  document.querySelectorAll('#cQuickBills .bill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.courierCashReceived = parseInt(btn.dataset.bill, 10) || 0;
      renderCourierOrderStep();
    });
  });

  // Primary step advance (respects Item 10 offline lock — NEVER advances when offline!)
  document.getElementById('btnCourierPrimary').addEventListener('click', () => {
    if (state.courierOffline) {
      state.courierPendingAction = true;
      renderCourierOrderStep();
      return;
    }
    const totals = getOrderTotals(PRIMARY_ORDER);
    const step = state.courierStep;
    if (step === 'accepted') appHooks.navigate('courier-step-at_source');
    else if (step === 'at_source') appHooks.navigate('courier-step-enter_price');
    else if (step === 'enter_price') {
      if (totals.actualPrice > totals.budget) appHooks.navigate('courier-step-price_pending');
      else appHooks.navigate('courier-step-bought');
    } else if (step === 'price_pending') appHooks.navigate('courier-step-bought');
    else if (step === 'bought') appHooks.navigate('courier-step-on_the_way');
    else if (step === 'on_the_way') appHooks.navigate('courier-step-arrived');
    else if (step === 'arrived') appHooks.navigate('courier-collect-cash');
    else if (step === 'collect') {
      PRIMARY_ORDER.status = 'delivered';
      appHooks.navigate('courier-end-shift');
    }
  });

  // End shift
  document.getElementById('btnEndShiftBack').addEventListener('click', () => appHooks.navigate('courier-waiting'));
  document.getElementById('btnConfirmEndShift').addEventListener('click', () => {
    state.courierShiftEnded = true;
    COURIER_SHIFT.onShift = false;
    syncCourierUI();
  });

  // 1-second offer countdown
  setInterval(() => {
    if (state.view === 'courier-offer' && !state.courierOfferDeclining && state.courierOfferSec > 1) {
      state.courierOfferSec -= 1;
      document.getElementById('offerCountdown').textContent = `00:${String(state.courierOfferSec).padStart(2, '0')}`;
      document.getElementById('offerCountdownFill').style.width = `${(state.courierOfferSec / 45) * 100}%`;
    }
  }, 1000);
}

export function tickCourier(dtMs, pulseTime) {
  if (state.view === 'courier-waiting') {
    courierWaitMap.stepCamera(dtMs, reducedMotion);
    courierWaitMap.render(
      (ctx, { toX, toY }) => {
        drawMotorcycleMarker(ctx, toX(courierWaitPos.x), toY(courierWaitPos.y), -0.65, {
          size: 36,
          status: 'live',
          pulse: reducedMotion ? 0 : pulseTime,
        });
      },
      { attrTop: Math.max(82, courierWaitMap.height - 256) }
    );
  } else if (state.view.startsWith('courier-step-') || state.view === 'courier-offline') {
    const fitRouteCamera = (route, agentPt, targetPt) => {
      let minX = Math.min(agentPt.x, targetPt.x);
      let maxX = Math.max(agentPt.x, targetPt.x);
      let minY = Math.min(agentPt.y, targetPt.y);
      let maxY = Math.max(agentPt.y, targetPt.y);
      for (const p of route.pts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const w = Math.max(160, courierOrderMap.width || 360);
      const h = Math.max(120, courierOrderMap.height || 180);
      const spanX = Math.max(160, maxX - minX);
      const spanY = Math.max(160, maxY - minY);
      const sc = Math.max(0.24, Math.min(0.68, Math.min((w - 110) / spanX, (h - 78) / spanY)));
      courierOrderMap.setTarget((minX + maxX) * 0.5, (minY + maxY) * 0.5 - 12 / sc, sc, true);
    };

    if (state.courierStep === 'accepted') {
      courierToShopAgent.update(dtMs, graph, reducedMotion);
      const shopPt = ROUTE_TO_SHOP.pts[ROUTE_TO_SHOP.pts.length - 1];
      fitRouteCamera(ROUTE_TO_SHOP, courierToShopAgent, shopPt);
      courierOrderMap.render(
        (ctx, { toX, toY, theme }) => {
          drawSplitRoute(ctx, ROUTE_TO_SHOP, courierToShopAgent.distance, toX, toY, theme);
          drawPlacePin(ctx, toX(shopPt.x), toY(shopPt.y), { type: 'shop', label: PRIMARY_ORDER.shopName });
          drawMotorcycleMarker(ctx, toX(courierToShopAgent.x), toY(courierToShopAgent.y), courierToShopAgent.angle, {
            size: 32,
            status: 'live',
            pulse: reducedMotion ? 0 : pulseTime,
          });
        },
        {
          hideAttribution: false,
          getObstacles: (ctx, { toX, toY }) => [
            ...getPinObstacleBox(ctx, toX(shopPt.x), toY(shopPt.y), PRIMARY_ORDER.shopName),
            { x: toX(courierToShopAgent.x), y: toY(courierToShopAgent.y), w: 48, h: 48 },
          ],
        }
      );
    } else if (state.courierStep === 'on_the_way') {
      courierToCustAgent.update(dtMs, graph, reducedMotion);
      const destPt = HERO_ROUTE.pts[HERO_ROUTE.pts.length - 1];
      const shopPt = HERO_ROUTE.pts[0];
      fitRouteCamera(HERO_ROUTE, courierToCustAgent, destPt);
      courierOrderMap.render(
        (ctx, { toX, toY, theme }) => {
          drawSplitRoute(ctx, HERO_ROUTE, courierToCustAgent.distance, toX, toY, theme);
          drawPlacePin(ctx, toX(shopPt.x), toY(shopPt.y), { type: 'shop', label: '' });
          drawPlacePin(ctx, toX(destPt.x), toY(destPt.y), { type: 'dest', label: PRIMARY_ORDER.customer });
          drawMotorcycleMarker(ctx, toX(courierToCustAgent.x), toY(courierToCustAgent.y), courierToCustAgent.angle, {
            size: 32,
            status: 'live',
            pulse: reducedMotion ? 0 : pulseTime,
          });
        },
        {
          hideAttribution: false,
          getObstacles: (ctx, { toX, toY }) => [
            ...getPinObstacleBox(ctx, toX(destPt.x), toY(destPt.y), PRIMARY_ORDER.customer),
            { x: toX(courierToCustAgent.x), y: toY(courierToCustAgent.y), w: 48, h: 48 },
          ],
        }
      );
    }
  }
}

export function resizeCourierMaps() {
  courierWaitMap.resize();
  courierOrderMap.resize();
}
