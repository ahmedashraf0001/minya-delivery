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
  easeOutCubic,
  easeInOutCubic,
  SERVICE_ZONE_CENTER,
  SERVICE_ZONE_RADIUS_M,
  PLACES,
  NODE_HOME,
  NODE_WORK,
  HERO_ROUTE,
  PAY_LABELS,
  PREPAY_ACCOUNTS,
  PRIMARY_ORDER,
  HISTORY_ORDERS,
  getOrderTotals,
  state,
  renderPrePurchaseNote,
  renderTransferScreenshot,
  makePhotoThumbDataUrl,
  findNearestStreetName,
  appHooks,
} from './state.js';

// ============================================================
// CUSTOMER MAPS & HERO TRACKING AGENT
// ============================================================

const homeNodePos = graph.nodes[NODE_HOME];

export const homeMap = new MapCanvas(document.getElementById('homeMap'), graph, {
  theme: 'light',
  x: homeNodePos.x,
  y: homeNodePos.y,
  scale: 0.92,
  offsetY: -125,
});

export const addressMap = new MapCanvas(document.getElementById('addressMap'), graph, {
  theme: 'light',
  x: homeNodePos.x,
  y: homeNodePos.y,
  scale: 0.94,
  offsetY: -135,
});

const midHeroPt = {
  x: (HERO_ROUTE.pts[0].x + HERO_ROUTE.pts[HERO_ROUTE.pts.length - 1].x) * 0.5,
  y: (HERO_ROUTE.pts[0].y + HERO_ROUTE.pts[HERO_ROUTE.pts.length - 1].y) * 0.5,
};

export const sendMap = new MapCanvas(document.getElementById('sendMap'), graph, {
  theme: 'light',
  x: midHeroPt.x,
  y: midHeroPt.y,
  scale: 0.78,
  offsetY: -10,
  interactive: false,
});

export const heroCourier = new CourierTrackAgent(HERO_ROUTE, {
  speedMps: 12.5,
  sampleIntervalMs: 1200,
  loop: false,
  startDist: HERO_ROUTE.totalMeters * 0.2,
});

export const trackMap = new MapCanvas(document.getElementById('trackMap'), graph, {
  theme: 'light',
  x: heroCourier.x,
  y: heroCourier.y,
  scale: 1.05,
  offsetY: -95,
});

// ============================================================
// SPRING PHYSICS BOTTOM SHEET (TRACKING)
// ============================================================

const sheetEl = document.getElementById('trackSheet');
const sheetHandle = document.getElementById('sheetHandle');
const SHEET_HEIGHT = 496;
const SHEET_PEEK_Y = 266;
const SHEET_LOST_Y = 196;
const SHEET_ARRIVED_Y = 200;
const SHEET_EXPANDED_Y = 0;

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

export function setSheetExpanded(expanded, customPeek = null) {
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
// AUTH (PHONE + 6-DIGIT OTP + TIMER + WRONG CODE)
// ============================================================

export function renderAuthUI(mode = 'phone') {
  const phonePane = document.getElementById('authPhonePane');
  const otpPane = document.getElementById('authOtpPane');
  const isOtp = mode === 'otp' || mode === 'otp-error';
  phonePane.classList.toggle('show', !isOtp);
  otpPane.classList.toggle('show', isOtp);

  document.getElementById('authPhoneDisplay').textContent = state.authPhone;
  state.otpError = mode === 'otp-error';

  const boxes = document.querySelectorAll('#otpGrid .otp-box');
  boxes.forEach((box, idx) => {
    box.value = state.otpError ? ['4', '8', '2', '0', '0', '9'][idx] : state.otpDigits[idx] || '';
    box.classList.toggle('is-error', state.otpError);
  });

  document.getElementById('otpErrorBanner').classList.toggle('show', state.otpError);
  updateOtpTimerUI();
}

function updateOtpTimerUI() {
  const sec = Math.max(0, state.otpTimerSec);
  const mm = Math.floor(sec / 60);
  const ss = String(sec % 60).padStart(2, '0');
  const btnResend = document.getElementById('btnResendOtp');
  const timerTxt = document.getElementById('otpTimerText');
  if (sec > 0) {
    timerTxt.innerHTML = `إعادة إرسال الكود بعد <span class="num"><bdi dir="ltr">${mm}:${ss}</bdi></span>`;
    btnResend.disabled = true;
  } else {
    timerTxt.textContent = 'تقدر تطلب كود جديد دلوقتي';
    btnResend.disabled = false;
  }
}

// ============================================================
// FIRST ADDRESS (CENTER PIN LIFTS ON DRAG, LANDMARK, ZONE BLOCK)
// ============================================================

export function setAddressOutsideMode(outside, instant = true) {
  state.addressOutside = outside;
  if (outside) {
    const outX = SERVICE_ZONE_CENTER.x + 1780;
    const outY = SERVICE_ZONE_CENTER.y - 420;
    addressMap.setTarget(outX, outY, 0.72, instant);
    state.addressStreet = 'طريق الزقازيق — خارج منيا القمح';
  } else {
    addressMap.setTarget(homeNodePos.x, homeNodePos.y, 0.94, instant);
    state.addressStreet = PLACES.home.street;
  }
  syncAddressUI();
}

export function setAddressPinLifted(lifted) {
  state.addressPinLifted = lifted;
  const pin = document.getElementById('addrCenterPin');
  if (pin) pin.classList.toggle('is-lifted', lifted);
}

function resolveAddressFromMapCenter() {
  const cx = addressMap.cam.x;
  const cy = addressMap.cam.y;
  const distFromCenter = Math.hypot(cx - SERVICE_ZONE_CENTER.x, cy - SERVICE_ZONE_CENTER.y);
  state.addressOutside = distFromCenter > SERVICE_ZONE_RADIUS_M;
  if (state.addressOutside) {
    state.addressStreet = 'منطقة خارج نطاق منيا القمح';
  } else {
    const nearest = findNearestStreetName(cx, cy);
    state.addressStreet = `${nearest}، منيا القمح`;
  }
  syncAddressUI();
}

export function syncAddressUI() {
  const badge = document.getElementById('addrZoneBadge');
  const streetEl = document.getElementById('addrStreetName');
  const warnEl = document.getElementById('addrOutsideBanner');
  const saveBtn = document.getElementById('btnSaveAddress');
  const pin = document.getElementById('addrCenterPin');

  streetEl.textContent = state.addressStreet;
  pin.classList.toggle('is-outside', state.addressOutside);
  pin.classList.toggle('is-lifted', state.addressPinLifted);

  if (state.addressOutside) {
    badge.className = 'zone-pill is-outside';
    badge.textContent = 'خارج نطاق التغطية';
    warnEl.classList.add('show');
    saveBtn.disabled = true;
    saveBtn.textContent = 'العنوان خارج نطاق الخدمة';
  } else {
    badge.className = 'zone-pill is-inside';
    badge.textContent = 'داخل نطاق منيا القمح';
    warnEl.classList.remove('show');
    saveBtn.disabled = false;
    saveBtn.textContent = 'تأكيد العنوان والمتابعة';
  }

  document.querySelectorAll('.addr-tag-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.addrTag === state.addressTag);
  });
}

// ============================================================
// REQUEST UNDER REVIEW + CLARIFICATION
// ============================================================

export function syncReviewUI() {
  const o = PRIMARY_ORDER;
  const totals = getOrderTotals(o);
  const pay = PAY_LABELS[o.payment] || PAY_LABELS.cash;

  document.getElementById('revOrderCode').textContent = o.code;
  document.getElementById('revItems').textContent = o.requestText;
  document.getElementById('revShop').textContent = `${o.shopName} — ${o.shopStreet}`;
  document.getElementById('revAddress').textContent = `${o.street} • ${o.landmark}`;
  document.getElementById('revBudget').innerHTML = `<bdi dir="ltr">${totals.budget}</bdi> ج.م`;
  document.getElementById('revFee').innerHTML = `<bdi dir="ltr">${totals.deliveryFee}</bdi> ج.م`;
  document.getElementById('revPay').textContent = pay.full;

  const badge = document.getElementById('revStatusBadge');
  const headline = document.getElementById('revHeadline');
  const sub = document.getElementById('revSub');
  const clarBox = document.getElementById('reviewClarificationBox');
  const clarSent = document.getElementById('clarificationSentBanner');
  const cancelBanner = document.getElementById('revCancelledBanner');

  cancelBanner.classList.toggle('show', o.status === 'cancelled');

  if (o.needsClarification) {
    badge.textContent = 'مطلوب توضيح';
    badge.className = 'live-tag';
    headline.textContent = 'الإدارة محتاجة توضيح بسيط';
    sub.textContent = 'رد على السؤال عشان نعتمد طلبك ونكمله فوراً';
    document.getElementById('clarificationQuestionText').textContent = o.clarificationQuestion;
    clarBox.classList.add('show');
    clarSent.classList.remove('show');
  } else {
    badge.textContent = 'قيد المراجعة';
    badge.className = 'live-tag';
    headline.textContent = 'بنراجع طلبك';
    sub.textContent = 'هنكلمك لو في حاجة مش واضحة';
    clarBox.classList.remove('show');
    clarSent.classList.toggle('show', Boolean(o.clarificationAnswer));
    if (o.clarificationAnswer) {
      document.getElementById('clarificationReplyEcho').textContent = o.clarificationAnswer;
    }
  }
}

// ============================================================
// PAY IN ADVANCE (VODAFONE CASH & INSTAPAY)
// ============================================================

export function syncPrepayUI() {
  const o = PRIMARY_ORDER;
  const totals = getOrderTotals(o);
  const acc = PREPAY_ACCOUNTS[o.prepayMethod] || PREPAY_ACCOUNTS.vodafone;

  document.querySelectorAll('.prepay-method-btn').forEach((b) => {
    const active = b.dataset.prepayMethod === o.prepayMethod;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });

  document.getElementById('prepayBudgetVal').innerHTML = `<bdi dir="ltr">${totals.budget}</bdi> ج.م`;
  document.getElementById('prepayFeeVal').innerHTML = `<bdi dir="ltr">${totals.deliveryFee}</bdi> ج.م`;
  document.getElementById('prepayTotalVal').innerHTML = `<bdi dir="ltr">${totals.prepayAmount}</bdi> ج.م`;
  document.getElementById('prepayAccountVal').textContent = acc.account;
  document.getElementById('prepayAccountHolder').textContent = acc.holder;
  document.getElementById('prepayAmountCopyLabel').innerHTML = `<bdi dir="ltr">${totals.prepayAmount}</bdi> ج.م`;

  const txInput = document.getElementById('prepayTxInput');
  if (document.activeElement !== txInput) txInput.value = o.transferRef;

  const shotCanvas = document.getElementById('prepayShotCanvas');
  renderTransferScreenshot(shotCanvas, {
    methodLabel: acc.name,
    amount: totals.prepayAmount,
    account: acc.account,
    txRef: o.transferRef || 'VF-8841209',
  });
  document.getElementById('prepayShotWrap').classList.toggle('has-shot', state.prepayHasScreenshot);

  const mode = state.prepayMode;
  const mm = String(Math.floor(Math.max(0, state.prepayTimerSec) / 60)).padStart(2, '0');
  const ss = String(Math.max(0, state.prepayTimerSec) % 60).padStart(2, '0');
  const timerLabel = document.getElementById('prepayTimerLabel');
  const timerVal = document.getElementById('prepayCountdown');
  if (mode === 'expired') {
    timerLabel.textContent = 'انتهت مهلة الدفع المسبق';
    timerVal.textContent = '00:00';
  } else if (mode === 'pending') {
    timerLabel.textContent = 'تم استلام الإثبات — بانتظار التأكيد';
    timerVal.textContent = 'قيد المراجعة';
  } else {
    timerLabel.textContent = 'تمت الموافقة — مهلة التحويل';
    timerVal.textContent = `${mm}:${ss}`;
  }
  document.getElementById('prepayFormPane').classList.toggle('show', mode === 'unpaid' || mode === 'rejected');
  document.getElementById('prepayPendingPane').classList.toggle('show', mode === 'pending');
  document.getElementById('prepayRejectedBanner').classList.toggle('show', mode === 'rejected');
  document.getElementById('prepayExpiredPane').classList.toggle('show', mode === 'expired');
  document.getElementById('prepayFooterForm').style.display =
    mode === 'unpaid' || mode === 'rejected' ? 'block' : 'none';

  document.getElementById('prepayRejectReasonText').textContent = o.transferRejectReason;
  document.getElementById('prepayPendingRef').textContent = o.transferRef;
  document.getElementById('prepayPendingAmount').innerHTML = `<bdi dir="ltr">${totals.prepayAmount}</bdi> ج.م`;
  document.getElementById('prepayPendingMethod').textContent = acc.name;
}

// ============================================================
// RATING & ORDER HISTORY
// ============================================================

const RATING_LABELS = {
  1: 'سيئ جداً',
  2: 'مش كويس',
  3: 'مقبول',
  4: 'كويس',
  5: 'ممتاز',
};

export function syncRatingUI() {
  const o = PRIMARY_ORDER;
  const totals = getOrderTotals(o);
  document.getElementById('rateSummaryText').textContent = `${o.courierName} وصّل ${o.shortItems}`;
  document.getElementById('rateSummaryMeta').innerHTML = `${o.shopName} • الإجمالي <bdi dir="ltr">${totals.finalTotal}</bdi> ج.م`;
  document.getElementById('ratingWordLabel').textContent = RATING_LABELS[o.rating] || 'ممتاز';

  document.querySelectorAll('#ratingStars .star-btn').forEach((btn) => {
    const v = Number(btn.dataset.star);
    btn.classList.toggle('active', v <= o.rating);
    btn.setAttribute('aria-pressed', String(v <= o.rating));
  });

  document.querySelectorAll('#ratingTags .rate-tag-btn').forEach((btn) => {
    const active = o.ratingTags.includes(btn.dataset.tag);
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

export function renderHistoryUI() {
  const listEl = document.getElementById('historyList');
  const totals = getOrderTotals(PRIMARY_ORDER);
  listEl.innerHTML = '';

  for (const item of HISTORY_ORDERS) {
    const isOpen = item.id === state.historyOpenId;
    const shopName = item.isPrimary ? PRIMARY_ORDER.shopName : item.shopName;
    const shopStreet = item.isPrimary ? PRIMARY_ORDER.shopStreet : item.shopStreet;
    const shortItems = item.isPrimary ? PRIMARY_ORDER.shortItems : item.shortItems;
    const actualPrice = item.isPrimary ? totals.actualPrice : item.actualPrice;
    const deliveryFee = item.isPrimary ? totals.deliveryFee : item.deliveryFee;
    const total = actualPrice + deliveryFee;
    const payFull = item.isPrimary ? (PAY_LABELS[PRIMARY_ORDER.payment] || PAY_LABELS.cash).full : item.payment;
    const rating = item.isPrimary ? PRIMARY_ORDER.rating : item.rating;

    const wrap = document.createElement('div');
    wrap.className = 'hist-item' + (isOpen ? ' is-open' : '');

    const headBtn = document.createElement('button');
    headBtn.type = 'button';
    headBtn.className = 'hist-row-btn';
    headBtn.setAttribute('aria-expanded', String(isOpen));
    headBtn.innerHTML = `
      <div class="hist-row-main">
        <div class="hist-row-top">
          <span class="hist-title">${shortItems}</span>
          <span class="hist-status ${item.status === 'unavailable' ? 'is-unavail' : ''}">
            <span class="hist-dot" aria-hidden="true"></span>
            <span>${item.statusLabel}</span>
          </span>
        </div>
        <div class="hist-row-sub">
          <span>${shopName} • ${item.date}</span>
          <span class="num hist-total">${total > 0 ? `<bdi dir="ltr">${total}</bdi> ج.م` : '0 ج.م'}</span>
        </div>
      </div>
    `;
    headBtn.addEventListener('click', () => {
      state.historyOpenId = isOpen ? null : item.id;
      renderHistoryUI();
    });
    wrap.appendChild(headBtn);

    if (isOpen) {
      const detail = document.createElement('div');
      detail.className = 'hist-detail';
      detail.innerHTML = `
        <div class="detail-line"><span class="k">رقم الطلب</span><span class="v num"><bdi dir="ltr">${item.code}</bdi></span></div>
        <div class="detail-line"><span class="k">مكان الشراء</span><span class="v">${shopName} — ${shopStreet}</span></div>
        <div class="detail-line"><span class="k">سعر الطلب</span><span class="v num"><bdi dir="ltr">${actualPrice}</bdi> ج.م</span></div>
        <div class="detail-line"><span class="k">رسوم التوصيل</span><span class="v num"><bdi dir="ltr">${deliveryFee}</bdi> ج.م</span></div>
        <div class="detail-line"><span class="k">طريقة الدفع</span><span class="v">${payFull}</span></div>
        <div class="detail-line"><span class="k">المندوب</span><span class="v">${item.courier}${rating ? ` • <span class="num">${rating}/5</span>` : ''}</span></div>
        ${item.note ? `<div class="hist-note">${item.note}</div>` : ''}
        <div class="hist-actions">
          <button type="button" class="btn-secondary hist-reorder-btn">اطلب تاني</button>
        </div>
      `;
      detail.querySelector('.hist-reorder-btn').addEventListener('click', () => {
        document.getElementById('reqText').value = shortItems;
        document.getElementById('reqShop').value = `${shopName} — ${shopStreet}`;
        appHooks.navigate('request');
      });
      wrap.appendChild(detail);
    }

    listEl.appendChild(wrap);
  }
}

// ============================================================
// EXISTING CUSTOMER SCREENS (HOME, REQUEST, PRICE, TRACKING)
// ============================================================

export function focusSavedAddress(key, instant = false) {
  state.selectedAddress = key;
  const p = PLACES[key];
  const node = graph.nodes[key === 'home' ? NODE_HOME : NODE_WORK];
  homeMap.setTarget(node.x, node.y, 0.94, instant);
  document.getElementById('homeAreaLabel').textContent = p.area;
  document.querySelectorAll('#savedAddresses .saved-row').forEach((row) => {
    row.classList.toggle('selected', row.dataset.addr === key);
  });
}

export function renderPhotoStrip() {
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
    rm.innerHTML =
      '<span class="photo-remove-badge" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 6L6 18M6 6l12 12"/></svg></span>';
    rm.addEventListener('click', () => {
      state.photos = state.photos.filter((k) => k !== kind);
      PRIMARY_ORDER.photos = [...state.photos];
      renderPhotoStrip();
      appHooks.syncAll();
    });
    div.appendChild(img);
    div.appendChild(rm);
    strip.insertBefore(div, addBtn);
  }
  addBtn.style.display = state.photos.length >= 2 ? 'none' : 'flex';
}

export function applySendMotionVisuals(p) {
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

  const mapZoom = 0.64 + easeOutCubic(p) * 0.14;
  sendMap.setTarget(midX, midY, mapZoom, true);

  const shopScreen = sendMap.worldToScreen(shopPt.x, shopPt.y);

  const veilOpacity = Math.max(0, 1 - easeOutCubic(p / 0.34));
  veil.style.opacity = veilOpacity.toFixed(3);
  ticket.classList.toggle('locked', p >= 0.22);
  ticketTag.textContent = p >= 0.22 ? 'تم استلام طلبك للمراجعة' : 'طلبك الجديد';

  const moveT = easeInOutCubic((p - 0.18) / 0.48);
  const startCenterX = sendMap.width * 0.5;
  const startCenterY = 148;
  const dx = (shopScreen.x - startCenterX) * moveT;
  const dy = (shopScreen.y - startCenterY) * moveT;
  const cardScale = 1 - moveT * 0.72;
  const cardOpacity = p < 0.60 ? 1 : Math.max(0, 1 - (p - 0.60) / 0.14);

  ticket.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${cardScale.toFixed(3)})`;
  ticket.style.opacity = cardOpacity.toFixed(3);

  const pinLanded = p >= 0.56;
  const pinPulse = pinLanded ? Math.min(1, (p - 0.56) / 0.44) : 0;
  const routeDraw = p >= 0.60 ? easeOutCubic((p - 0.60) / 0.36) : 0;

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
      attrTop: sendMap.height - 104,
      getObstacles: (ctx, { toX, toY }) => {
        const obs = [...getPinObstacleBox(ctx, toX(destPt.x), toY(destPt.y), 'البيت')];
        if (pinLanded) obs.push(...getPinObstacleBox(ctx, toX(shopPt.x), toY(shopPt.y), PRIMARY_ORDER.shopName));
        return obs;
      },
    }
  );
}

export function computeDirectionalLookAhead(courier) {
  const lookMeters = 68;
  const headingX = courier.x + Math.cos(courier.angle) * lookMeters;
  const headingY = courier.y + Math.sin(courier.angle) * lookMeters;
  const roadAhead = graph.samplePath(HERO_ROUTE, Math.min(HERO_ROUTE.totalMeters, courier.distance + lookMeters));
  return {
    x: headingX * 0.55 + roadAhead.x * 0.45,
    y: headingY * 0.55 + roadAhead.y * 0.45,
  };
}

export function setTrackingMode(mode, resetPosition = false) {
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

export function syncCustomerOrderUI() {
  const o = PRIMARY_ORDER;
  const totals = getOrderTotals(o);
  const pay = PAY_LABELS[o.payment] || PAY_LABELS.cash;
  o.payLabel = pay.short;

  document.getElementById('budgetVal').innerHTML = `<bdi dir="ltr">${totals.budget}</bdi> ج.م`;
  document.getElementById('reqFeeOpt').innerHTML = `التوصيل <span class="num"><bdi dir="ltr">${totals.deliveryFee}</bdi> ج.م</span>`;

  document.getElementById('priceShopWho').textContent = `${o.courierName} في ${o.shopName}`;
  document.getElementById('prBudget').innerHTML = `<bdi dir="ltr">${totals.budget}</bdi> ج.م`;
  document.getElementById('prActual').innerHTML = `<bdi dir="ltr">${totals.actualPrice}</bdi> ج.م`;
  document.getElementById('prDiff').innerHTML = `<bdi dir="ltr">${totals.priceDiff >= 0 ? '+' : ''}${totals.priceDiff}</bdi> ج.م`;
  document.getElementById('prFee').innerHTML = `<bdi dir="ltr">${totals.deliveryFee}</bdi> ج.م`;
  document.getElementById('prTotal').innerHTML = `<bdi dir="ltr">${totals.finalTotal}</bdi> ج.م`;

  renderPrePurchaseNote(document.getElementById('receiptThumb'), totals.actualPrice);
  renderPrePurchaseNote(document.getElementById('receiptFull'), totals.actualPrice);

  document.getElementById('arrivalTotal').innerHTML = `ادفع لكريم <bdi dir="ltr">${totals.finalTotal}</bdi> ج.م ${pay.short}`;
  document.getElementById('trackOrderText').textContent = o.shortItems;
  document.getElementById('trackShopText').textContent = `${o.shopName} — ${o.shopStreet}`;
  document.getElementById('trackExpandedTotal').innerHTML = `<bdi dir="ltr">${totals.finalTotal}</bdi> ج.م • ${pay.full}`;

  document.getElementById('refusedBanner').classList.remove('show');
  document.getElementById('priceActions').style.display = 'flex';

  syncReviewUI();
  syncPrepayUI();
  syncRatingUI();
  renderHistoryUI();
}

// ============================================================
// INIT & TICK
// ============================================================

const SEND_DURATION_MS = 840;
let sendStartTs = 0;

export function initCustomer() {

  // Sheet dragging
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
  const endSheetDrag = (e) => {
    if (!sheetSpring.dragging) return;
    sheetSpring.dragging = false;
    const moved = Math.abs(e.clientY - sheetSpring.dragStartPointerY);
    const peek = getPeekY();
    if (moved < 8) setSheetExpanded(!state.sheetExpanded);
    else if (sheetSpring.flickVy < -320) setSheetExpanded(true);
    else if (sheetSpring.flickVy > 320) setSheetExpanded(false);
    else setSheetExpanded(sheetSpring.y < peek * 0.52);
  };
  sheetHandle.addEventListener('pointerup', endSheetDrag);
  sheetHandle.addEventListener('pointercancel', endSheetDrag);
  sheetHandle.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSheetExpanded(!state.sheetExpanded);
    }
  });

  // Auth events
  document.getElementById('btnSendOtp').addEventListener('click', () => {
    const val = document.getElementById('authPhoneInput').value.trim();
    if (val.replace(/\D/g, '').length < 10) {
      document.getElementById('authPhoneErr').classList.add('show');
      return;
    }
    document.getElementById('authPhoneErr').classList.remove('show');
    state.authPhone = val;
    state.otpTimerSec = 45;
    appHooks.navigate('auth-otp');
  });
  document.getElementById('btnChangePhone').addEventListener('click', () => appHooks.navigate('auth'));
  document.getElementById('btnResendOtp').addEventListener('click', () => {
    state.otpTimerSec = 45;
    state.otpError = false;
    renderAuthUI('otp');
  });
  document.getElementById('btnVerifyOtp').addEventListener('click', () => {
    const code = [...document.querySelectorAll('#otpGrid .otp-box')].map((b) => b.value.trim()).join('');
    if (code === '482009' || code.length < 6) {
      appHooks.navigate('auth-otp-error');
    } else {
      appHooks.navigate('address');
    }
  });
  const otpBoxes = [...document.querySelectorAll('#otpGrid .otp-box')];
  otpBoxes.forEach((box, idx) => {
    box.addEventListener('input', () => {
      box.value = box.value.replace(/\D/g, '').slice(-1);
      state.otpDigits[idx] = box.value;
      if (box.value && idx < otpBoxes.length - 1) otpBoxes[idx + 1].focus();
    });
  });

  // Address map drag lifts center pin
  addressMap.canvas.addEventListener('pointerdown', () => setAddressPinLifted(true));
  const dropAddressPin = () => {
    if (!state.addressPinLifted) return;
    setAddressPinLifted(false);
    resolveAddressFromMapCenter();
  };
  addressMap.canvas.addEventListener('pointerup', dropAddressPin);
  addressMap.canvas.addEventListener('pointercancel', dropAddressPin);

  document.getElementById('btnAddrRecenter').addEventListener('click', () => {
    setAddressOutsideMode(false, false);
  });
  document.querySelectorAll('.addr-tag-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.addressTag = btn.dataset.addrTag;
      syncAddressUI();
    });
  });
  document.getElementById('addrLandmarkInput').addEventListener('input', (e) => {
    state.addressLandmark = e.target.value;
    PRIMARY_ORDER.landmark = e.target.value;
  });
  document.getElementById('btnSaveAddress').addEventListener('click', () => {
    if (state.addressOutside) return;
    appHooks.navigate('home');
  });

  // Home events
  document.querySelectorAll('#savedAddresses .saved-row').forEach((row) => {
    row.addEventListener('click', () => focusSavedAddress(row.dataset.addr, false));
  });
  document.getElementById('btnHomeRecenter').addEventListener('click', () => {
    focusSavedAddress(state.selectedAddress, false);
  });
  document.getElementById('btnStartRequest').addEventListener('click', () => appHooks.navigate('request'));
  document.getElementById('btnReorder').addEventListener('click', () => {
    document.getElementById('reqText').value = 'عيش بلدي (10 أرغفة) + نصف كيلو جبنة قديمة';
    document.getElementById('reqShop').value = 'فرن البلد — شارع المنشية';
    PRIMARY_ORDER.budget = 60;
    PRIMARY_ORDER.actualPrice = 105;
    PRIMARY_ORDER.shortItems = 'عيش بلدي + جبنة قديمة';
    PRIMARY_ORDER.summary = 'عيش بلدي وجبنة قديمة من فرن البلد';
    appHooks.syncAll();
    appHooks.navigate('request');
  });

  // Request events
  document.getElementById('btnAddPhoto').addEventListener('click', () => {
    const next = state.photos.includes('parts-box') ? 'note' : 'parts-box';
    if (state.photos.length < 2) {
      state.photos.push(next);
      PRIMARY_ORDER.photos = [...state.photos];
      renderPhotoStrip();
      appHooks.syncAll();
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
    PRIMARY_ORDER.actualPrice = Math.max(PRIMARY_ORDER.budget + 45, 165);
    appHooks.syncAll();
  });
  document.getElementById('btnBudgetPlus').addEventListener('click', () => {
    PRIMARY_ORDER.budget = Math.min(2000, PRIMARY_ORDER.budget + 10);
    PRIMARY_ORDER.actualPrice = Math.max(PRIMARY_ORDER.budget + 45, 165);
    appHooks.syncAll();
  });
  document.querySelectorAll('.pay-option').forEach((opt) => {
    opt.addEventListener('click', () => {
      PRIMARY_ORDER.payment = opt.dataset.pay;
      if (opt.dataset.pay === 'vodafone' || opt.dataset.pay === 'instapay') {
        PRIMARY_ORDER.prepayMethod = opt.dataset.pay;
      }
      document.querySelectorAll('.pay-option').forEach((o) => {
        const active = o.dataset.pay === PRIMARY_ORDER.payment;
        o.classList.toggle('active', active);
        o.setAttribute('aria-checked', String(active));
      });
      appHooks.syncAll();
    });
  });
  document.getElementById('btnReqBack').addEventListener('click', () => appHooks.navigate('home'));
  document.getElementById('btnSendOrder').addEventListener('click', () => {
    const txt = document.getElementById('reqText').value.trim();
    if (txt) {
      PRIMARY_ORDER.requestText = txt;
      PRIMARY_ORDER.shortItems = txt.split('،')[0].slice(0, 38);
    }
    appHooks.syncAll();
    document.getElementById('sendTicketBudget').innerHTML = `<bdi dir="ltr">${PRIMARY_ORDER.budget}</bdi> ج.م`;
    document.getElementById('sendTicketText').textContent = PRIMARY_ORDER.shortItems;
    document.getElementById('sendTicketShop').textContent = `${PRIMARY_ORDER.shopName} ← البيت (${PRIMARY_ORDER.street})`;

    if (reducedMotion) {
      appHooks.navigate('review');
      return;
    }
    state.sendAnimActive = true;
    state.sendAnimFrozen = false;
    state.sendAnimProgress = 0;
    sendStartTs = performance.now();
    applySendMotionVisuals(0);
  });

  // Review & clarification events
  document.getElementById('btnReviewBack').addEventListener('click', () => appHooks.navigate('home'));
  document.getElementById('btnSendClarification').addEventListener('click', () => {
    const reply = document.getElementById('clarificationReplyInput').value.trim();
    if (!reply) return;
    PRIMARY_ORDER.clarificationAnswer = reply;
    PRIMARY_ORDER.needsClarification = false;
    appHooks.syncAll();
  });
  document.getElementById('btnCancelReviewOrder').addEventListener('click', () => {
    PRIMARY_ORDER.status = 'cancelled';
    appHooks.syncAll();
  });

  // Prepay events
  document.getElementById('btnPrepayBack').addEventListener('click', () => appHooks.navigate('review'));
  document.querySelectorAll('.prepay-method-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      PRIMARY_ORDER.prepayMethod = btn.dataset.prepayMethod;
      PRIMARY_ORDER.payment = btn.dataset.prepayMethod;
      appHooks.syncAll();
    });
  });
  const copyFeedback = (btn, text) => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    const prev = btn.dataset.origLabel || btn.textContent;
    btn.dataset.origLabel = prev;
    btn.textContent = 'تم النسخ';
    clearTimeout(btn._copyT);
    btn._copyT = setTimeout(() => {
      btn.textContent = prev;
    }, 1500);
  };
  document.getElementById('btnCopyAccount').addEventListener('click', (e) => {
    const acc = PREPAY_ACCOUNTS[PRIMARY_ORDER.prepayMethod] || PREPAY_ACCOUNTS.vodafone;
    copyFeedback(e.currentTarget, acc.copyValue);
  });
  document.getElementById('btnCopyAmount').addEventListener('click', (e) => {
    const { prepayAmount } = getOrderTotals(PRIMARY_ORDER);
    copyFeedback(e.currentTarget, String(prepayAmount));
  });
  document.getElementById('prepayTxInput').addEventListener('input', (e) => {
    PRIMARY_ORDER.transferRef = e.target.value.trim();
    syncPrepayUI();
  });
  document.getElementById('btnPrepayAttach').addEventListener('click', () => {
    state.prepayHasScreenshot = true;
    syncPrepayUI();
  });
  document.getElementById('btnSubmitTransfer').addEventListener('click', () => {
    const ref = document.getElementById('prepayTxInput').value.trim();
    if (!ref) return;
    PRIMARY_ORDER.transferRef = ref;
    PRIMARY_ORDER.paymentStatus = 'awaiting_confirmation';
    appHooks.navigate('prepay-pending');
  });
  document.getElementById('btnPrepaySwitchCash').addEventListener('click', () => {
    PRIMARY_ORDER.payment = 'cash';
    PRIMARY_ORDER.paymentStatus = 'unpaid';
    appHooks.syncAll();
    appHooks.navigate('tracking');
  });
  document.getElementById('btnPrepayCancelOrder').addEventListener('click', () => {
    PRIMARY_ORDER.status = 'cancelled';
    appHooks.syncAll();
    appHooks.navigate('home');
  });

  // Price approval events
  document.getElementById('btnPriceBack').addEventListener('click', () => appHooks.navigate('request'));
  document.getElementById('btnApprovePrice').addEventListener('click', () => {
    state.courierPriceApproved = true;
    appHooks.navigate('tracking');
  });
  document.getElementById('btnRefusePrice').addEventListener('click', () => {
    document.getElementById('refusedBanner').classList.add('show');
    document.getElementById('priceActions').style.display = 'none';
  });
  document.getElementById('btnRefuseHome').addEventListener('click', () => appHooks.navigate('home'));
  const receiptModal = document.getElementById('receiptModal');
  document.getElementById('btnZoomReceipt').addEventListener('click', () => receiptModal.classList.add('open'));
  document.getElementById('btnCloseReceipt').addEventListener('click', () => receiptModal.classList.remove('open'));

  // Tracking events
  document.getElementById('btnTrackBack').addEventListener('click', () => appHooks.navigate('home'));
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
    if (!state.view.startsWith('tracking')) appHooks.navigate('tracking');
    setSheetExpanded(!state.sheetExpanded);
  });

  // Rating events
  document.getElementById('btnRatingBack').addEventListener('click', () => appHooks.navigate('home'));
  document.querySelectorAll('#ratingStars .star-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      PRIMARY_ORDER.rating = Number(btn.dataset.star);
      syncRatingUI();
    });
  });
  document.querySelectorAll('#ratingTags .rate-tag-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.tag;
      if (PRIMARY_ORDER.ratingTags.includes(t)) {
        PRIMARY_ORDER.ratingTags = PRIMARY_ORDER.ratingTags.filter((x) => x !== t);
      } else {
        PRIMARY_ORDER.ratingTags.push(t);
      }
      syncRatingUI();
    });
  });
  document.getElementById('btnSubmitRating').addEventListener('click', () => {
    PRIMARY_ORDER.ratingComment = document.getElementById('ratingComment').value.trim();
    document.getElementById('ratingDoneBanner').classList.add('show');
    renderHistoryUI();
  });
  document.getElementById('btnSkipRating').addEventListener('click', () => appHooks.navigate('home'));

  // History back
  document.getElementById('btnHistoryBack').addEventListener('click', () => appHooks.navigate('home'));

  // 1-second timers for OTP and Prepay countdown
  setInterval(() => {
    if (state.view === 'auth-otp' && state.otpTimerSec > 0) {
      state.otpTimerSec -= 1;
      updateOtpTimerUI();
    }
    if (state.view === 'prepay' && state.prepayMode === 'unpaid' && state.prepayTimerSec > 0) {
      state.prepayTimerSec -= 1;
      const mm = String(Math.floor(state.prepayTimerSec / 60)).padStart(2, '0');
      const ss = String(state.prepayTimerSec % 60).padStart(2, '0');
      document.getElementById('prepayCountdown').textContent = `${mm}:${ss}`;
    }
  }, 1000);

  renderPhotoStrip();
  syncAddressUI();
}

export function tickCustomer(now, dtMs, dtSec, pulseTime) {
  if (state.view === 'home') {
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
  } else if (state.view === 'address' || state.view === 'address-outside') {
    addressMap.stepCamera(dtMs, reducedMotion);
    const attrTop = Math.max(82, addressMap.height - 344);
    addressMap.render(
      (ctx, { toX, toY, scale }) => {
        // Draw subtle Minya al-Qamh service zone boundary circle
        ctx.save();
        ctx.beginPath();
        ctx.arc(
          toX(SERVICE_ZONE_CENTER.x),
          toY(SERVICE_ZONE_CENTER.y),
          SERVICE_ZONE_RADIUS_M * scale,
          0,
          Math.PI * 2
        );
        ctx.setLineDash([7, 5]);
        ctx.strokeStyle = state.addressOutside ? '#C62828' : '#14171C';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      },
      { attrTop }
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
          appHooks.navigate('review');
        }, 120);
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
        document.getElementById('distText').textContent =
          remM >= 1000 ? `${(remM / 1000).toFixed(1)} كم` : `${remM} م`;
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
        getObstacles: (ctx, { toX, toY }) => [
          ...getPinObstacleBox(ctx, toX(shopPt.x), toY(shopPt.y), PRIMARY_ORDER.shopName),
          ...getPinObstacleBox(ctx, toX(destPt.x), toY(destPt.y), 'البيت'),
          { x: toX(heroCourier.x), y: toY(heroCourier.y), w: 54, h: 54 },
        ],
      }
    );
  }
}

export function resizeCustomerMaps() {
  homeMap.resize();
  addressMap.resize();
  sendMap.resize();
  trackMap.resize();
}
