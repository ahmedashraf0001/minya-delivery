/** What a person reads in a notification and in the app's notifications list. Egyptian Arabic, short. */
export interface NoticeCopy {
  title: string;
  body: string;
}

/**
 * The customer's words for each order step, by the action that caused it. Actions the customer took
 * themselves (create_order, approve_price, answer_clarification, their own cancel) are not announced.
 */
const CUSTOMER_COPY: Record<string, NoticeCopy> = {
  start_review: { title: "بنجهّز طلبك", body: "هنكلمك لو في حاجة مش واضحة." },
  ask_clarification: { title: "المكتب محتاج توضيح بسيط", body: "رد على السؤال عشان نكمّل طلبك." },
  approve: { title: "طلبك اتبعت", body: "بندور على أقرب مندوب ليك." },
  mark_unavailable: { title: "الطلب مش متاح دلوقتي", body: "مفيش أي مبلغ اتخصم منك. افتح الطلب تشوف السبب." },
  accept_offer: { title: "مندوب قبل طلبك", body: "رايح يشتريه دلوقتي." },
  arrive_at_source: { title: "المندوب وصل مكان الشراء", body: "هيقولك السعر، ومش هيشتري غير لما توافق." },
  enter_price: { title: "السعر محتاج موافقتك", body: "المندوب مستني ردك في المحل. افتح الطلب ووافق أو الغي." },
  close_unavailable: { title: "الطلب مش متاح دلوقتي", body: "مفيش أي مبلغ اتخصم منك. افتح الطلب تشوف السبب." },
  move_drop: { title: "المندوب عدّل مكان التسليم", body: "افتح الطلب تشوف المكان الجديد." },
  mark_purchased: { title: "اشترينا طلبك", body: "المندوب جاي لك دلوقتي." },
  start_delivery: { title: "المندوب في الطريق ليك", body: "خليك قريب من العنوان." },
  arrive_at_customer: { title: "المندوب وصل", body: "انزل استلم طلبك." },
  mark_delivered: { title: "طلبك اتسلّم", body: "لو مستلمتش بلّغنا." },
  mark_refused: { title: "الطلب اترفض عند الاستلام", body: "لو عندك سؤال كلّم المكتب." },
  mark_failed: { title: "مقدرناش نكمل الطلب", body: "المكتب هيكلمك. لو دفعت حاجة هترجعلك." },
  reassign: { title: "بندور على مندوب تاني", body: "طلبك لسه شغال، هنبلغك أول ما حد يقبله." },
  give_up: { title: "مفيش مندوب فاضي دلوقتي", body: "ملقيناش حد يقبل طلبك. جرب تطلب تاني كمان شوية، ومفيش أي مبلغ اتخصم منك." },
};

/** What the courier recorded from a phone call with the customer. */
const CUSTOMER_COPY_BY_PHONE: Record<string, NoticeCopy> = {
  approve_price: { title: "المندوب سجّل موافقتك على السعر", body: "هيكمل شراء طلبك دلوقتي." },
  reject_price: { title: "الطلب اتلغى", body: "المندوب سجّل إنك رفضت السعر." },
};

/** What the customer reads when the courier closes the price as unanswered. */
const NO_ANSWER_COPY: NoticeCopy = { title: "الطلب اتلغى", body: "المندوب حاول يكلمك ومردّتش على السعر." };

const CUSTOMER_OWN_ACTIONS = new Set(["create_order", "approve_price", "answer_clarification", "reject_price"]);

/** Egyptian pounds from piastres, without a trailing .00. */
function pounds(piastres: number): string {
  const value = piastres / 100;
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** The customer's notice when a cancel or a refused price made them owe the trip. */
export function fineNotice(finePiastres: number): NoticeCopy {
  return {
    title: "عليك غرامة إلغاء",
    body: `${pounds(finePiastres)} جنيه غرامة إلغاء، ادفعها للمندوب أو كلّم المكتب.`,
  };
}

/** The price the courier entered and the delivery fee, so the customer reads the whole amount at once. */
export interface PriceAmounts {
  quotedPiastres: number;
  deliveryFeePiastres: number;
}

export function priceNotice(amounts: PriceAmounts): NoticeCopy {
  const total = amounts.quotedPiastres + amounts.deliveryFeePiastres;
  return {
    title: `السعر ${pounds(amounts.quotedPiastres)} ج + ${pounds(amounts.deliveryFeePiastres)} توصيل = ${pounds(total)} ج`,
    body: "المندوب مستني ردك في المحل. افتح الطلب ووافق أو الغي.",
  };
}

export interface CustomerNoticeExtra {
  /** How the courier recorded a price answer: phone, whatsapp or no_answer. */
  by?: string;
  amounts?: PriceAmounts;
}

export function customerNotice(
  action: string,
  actorRole: string | undefined,
  finePiastres?: number,
  extra: CustomerNoticeExtra = {},
): NoticeCopy | null {
  if (finePiastres) return fineNotice(finePiastres);
  if (action === "enter_price" && extra.amounts) return priceNotice(extra.amounts);
  if (actorRole === "courier" && action === "reject_price" && extra.by === "no_answer") return NO_ANSWER_COPY;
  if (actorRole === "courier" && CUSTOMER_COPY_BY_PHONE[action]) return CUSTOMER_COPY_BY_PHONE[action];
  if (CUSTOMER_OWN_ACTIONS.has(action)) return null;
  if (action === "cancel") {
    return actorRole === "customer" ? null : { title: "المكتب لغى طلبك", body: "افتح الطلب تشوف السبب." };
  }
  return CUSTOMER_COPY[action] ?? null;
}

/** The courier's words: only what is about them and not their own doing. Offers have their own alert. */
export function courierNotice(
  action: string,
  actorRole: string | undefined,
  isCurrentCourier: boolean,
  finePiastres?: number,
): NoticeCopy | null {
  if (actorRole === "courier") return null;
  const collect = finePiastres ? ` حصّل ${pounds(finePiastres)} جنيه غرامة من الزبون.` : "";
  switch (action) {
    case "approve_price":
      return isCurrentCourier ? { title: "الزبون وافق على السعر", body: "كمّل الشراء." } : null;
    case "reject_price":
      return { title: "الزبون رفض السعر", body: `الطلب اتلغى، متشتريش حاجة.${collect}` };
    case "cancel":
      return { title: "الطلب اتلغى", body: `متشتريش حاجة تانية للطلب ده.${collect}` };
    case "reassign":
      return isCurrentCourier ? null : { title: "الطلب اتنقل لمندوب تاني", body: "مش محتاج تكمل فيه." };
    default:
      return null;
  }
}
