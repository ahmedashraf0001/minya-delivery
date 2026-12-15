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
  start_review: { title: "بنراجع طلبك", body: "هنكلمك لو في حاجة مش واضحة." },
  ask_clarification: { title: "الإدارة محتاجة توضيح بسيط", body: "رد على السؤال عشان نعتمد طلبك ونكمله." },
  approve: { title: "طلبك اتقبل", body: "بندور على مندوب قريب منك." },
  mark_unavailable: { title: "الطلب مش متاح دلوقتي", body: "مفيش أي مبلغ اتخصم منك. افتح الطلب تشوف السبب." },
  accept_offer: { title: "مندوب قبل طلبك", body: "رايح يشتريه دلوقتي." },
  arrive_at_source: { title: "المندوب وصل المحل", body: "لو السعر أعلى من ميزانيتك هيستنى موافقتك." },
  enter_price: { title: "السعر محتاج موافقتك", body: "المندوب مستني ردك في المحل. افتح الطلب ووافق أو الغي." },
  mark_purchased: { title: "اشترينا طلبك", body: "المندوب جاي لك دلوقتي." },
  start_delivery: { title: "المندوب في الطريق ليك", body: "خليك قريب من العنوان." },
  arrive_at_customer: { title: "المندوب وصل", body: "انزل استلم طلبك." },
  mark_delivered: { title: "تم تسليم طلبك", body: "قولنا رأيك في المشوار." },
  mark_refused: { title: "الطلب اترفض عند الاستلام", body: "لو عندك سؤال كلم الإدارة." },
  mark_failed: { title: "مقدرناش نكمل الطلب", body: "الإدارة هتكلمك. لو دفعت حاجة هترجعلك." },
  reassign: { title: "بندور على مندوب تاني", body: "طلبك لسه شغال، هنبلغك أول ما حد يقبله." },
};

const CUSTOMER_OWN_ACTIONS = new Set(["create_order", "approve_price", "answer_clarification"]);

export function customerNotice(action: string, actorRole: string | undefined): NoticeCopy | null {
  if (CUSTOMER_OWN_ACTIONS.has(action)) return null;
  if (action === "cancel") {
    return actorRole === "customer" ? null : { title: "الإدارة لغت طلبك", body: "افتح الطلب تشوف السبب." };
  }
  return CUSTOMER_COPY[action] ?? null;
}

/** The courier's words: only what is about them and not their own doing. Offers have their own alert. */
export function courierNotice(action: string, actorRole: string | undefined, isCurrentCourier: boolean): NoticeCopy | null {
  if (actorRole === "courier") return null;
  switch (action) {
    case "approve_price":
      return isCurrentCourier ? { title: "الزبون وافق على السعر", body: "كمّل الشراء." } : null;
    case "cancel":
      return { title: "الطلب اتلغى", body: "متشتريش حاجة تانية للطلب ده." };
    case "reassign":
      return isCurrentCourier ? null : { title: "الطلب اتنقل لمندوب تاني", body: "مش محتاج تكمل فيه." };
    default:
      return null;
  }
}
