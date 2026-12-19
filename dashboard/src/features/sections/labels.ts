// Arabic words of the sections. Unknown values from the server are shown as they came.

export type Period = 'today' | 'week' | 'month' | 'quarter';
export type NumbersPeriod = 'week' | 'month' | 'quarter';

export const PERIOD_LABEL: Record<Period, string> = {
  today: 'النهارده',
  week: 'الأسبوع',
  month: 'الشهر',
  quarter: '3 شهور',
};

const STATE_LABEL: Record<string, string> = {
  submitted: 'جديد',
  in_review: 'بيتراجع',
  approved: 'مستني مندوب',
  offered: 'معروض على مندوب',
  accepted: 'المندوب وافق',
  at_source: 'عند المحل',
  price_pending: 'مستني السعر',
  purchased: 'اتشرى',
  on_the_way: 'في الطريق',
  arrived: 'وصل للزبون',
  delivered: 'اتسلّم',
  cancelled: 'اتلغى',
  unavailable: 'مش موجود',
  refused: 'اترفض',
  failed: 'فشل',
};

const ENDED_BAD = new Set(['cancelled', 'unavailable', 'refused', 'failed']);

export type StateTone = 'done' | 'bad' | 'active';

export function stateTone(state: string): StateTone {
  if (state === 'delivered') return 'done';
  return ENDED_BAD.has(state) ? 'bad' : 'active';
}

export function stateLabel(state: string): string {
  return STATE_LABEL[state] ?? state;
}

/** Why an order did not complete: the long phrase (numbers page) and the short one (order row). */
const REASON: Record<string, { long: string; short: string }> = {
  customer_cancelled: { long: 'الزبون لغى قبل ما المندوب يقبل', short: 'الزبون' },
  over_budget: { long: 'السعر كان أعلى من الميزانية', short: 'السعر' },
  office_cancelled: { long: 'الإدارة لغت الطلب', short: 'الإدارة' },
  unavailable: { long: 'الحاجة مش موجودة', short: 'مش موجودة' },
  refused: { long: 'الزبون رفض يستلم', short: 'الزبون رفض' },
  failed: { long: 'التوصيل فشل', short: 'التوصيل' },
  price_refused: { long: 'العميل رفض السعر', short: 'رفض السعر' },
  no_courier: { long: 'مفيش مندوب فاضي', short: 'مفيش مندوب' },
};

export function reasonLabel(reason: string): string {
  return REASON[reason]?.long ?? reason;
}

export function reasonShort(reason: string | null): string | null {
  if (reason === null) return null;
  const text = reason.trim();
  if (text === '') return null;
  return REASON[text]?.short ?? text;
}

/** «اتلغى · الزبون»: the state and, when the order ended badly, why. */
export function orderPillText(state: string, endReason: string | null): string {
  const base = stateLabel(state);
  if (stateTone(state) !== 'bad') return base;
  const why = reasonShort(endReason);
  return why ? `${base} · ${why}` : base;
}

export type CourierState = 'busy' | 'free' | 'off';

export const COURIER_STATE_LABEL: Record<CourierState, string> = {
  busy: 'مشغول',
  free: 'فاضي',
  off: 'مش في وردية',
};

export const STAGE_LABEL: Record<string, string> = {
  review: 'مراجعة',
  to_accept: 'لحد ما مندوب يقبل',
  to_shop: 'للمحل',
  buying: 'الشراء والسعر',
  to_customer: 'للزبون',
};

/** 0 is Sunday, as the server counts. */
export const WEEKDAY_LABEL = ['حد', 'اتنين', 'تلات', 'أربع', 'خميس', 'جمعة', 'سبت'] as const;

const EVENT_LABEL: Record<string, string> = {
  create_order: 'الطلب اتبعت',
  start_review: 'بدأت المراجعة',
  ask_clarification: 'سؤال للزبون',
  answer_clarification: 'الزبون جاوب',
  approve: 'الإدارة وافقت',
  offer: 'اتعرض على مندوب',
  accept_offer: 'المندوب قبل',
  decline_offer: 'المندوب رفض العرض',
  expire_offer: 'العرض خلص من غير رد',
  reassign: 'اتسحب من المندوب',
  arrive_at_source: 'وصل المحل',
  enter_price: 'المندوب سجّل السعر',
  mark_purchased: 'اتشرى',
  approve_price: 'الزبون وافق على السعر',
  start_delivery: 'خرج للزبون',
  arrive_at_customer: 'وصل للزبون',
  mark_delivered: 'اتسلّم',
  cancel: 'اتلغى',
  mark_unavailable: 'الحاجة مش موجودة',
  mark_refused: 'الزبون رفض يستلم',
  mark_failed: 'التوصيل فشل',
  auto_approve: 'اتقبل تلقائي',
  give_up: 'مفيش مندوب',
  reject_price: 'العميل رفض السعر',
  report_problem: 'المندوب بلّغ عن مشكلة',
  close_unavailable: 'المندوب قفل الطلب',
  move_drop: 'المندوب غيّر مكان التسليم',
  set_purchase_shop: 'المندوب حدد المحل',
  report_not_received: 'الزبون قال إنه مستلمش',
};

export function eventLabel(action: string): string {
  return EVENT_LABEL[action] ?? action;
}

/** The courier records the customer's answer on the price with {"by":"phone"} or {"by":"whatsapp"}. */
const RECORDED_ANSWERS = new Set(['approve_price', 'reject_price']);

const ANSWER_CHANNEL: Record<string, string> = {
  phone: '(بالتليفون)',
  whatsapp: '(واتساب)',
};

/** The step's words, with where the customer answered when the courier recorded it for them. */
export function eventText(action: string, payload?: Readonly<Record<string, unknown>> | null): string {
  const base = eventLabel(action);
  const by = payload?.['by'];
  const channel = RECORDED_ANSWERS.has(action) && typeof by === 'string' ? ANSWER_CHANNEL[by] : undefined;
  return channel ? `${base} ${channel}` : base;
}

export const FINE_STATUS_LABEL: Record<'due' | 'paid' | 'forgiven', string> = {
  due: 'لسه ما اتدفعتش',
  paid: 'اتدفعت',
  forgiven: 'اتسامح فيها',
};

export const PHOTO_LABEL: Record<string, string> = {
  request: 'صورة الطلب',
  price: 'صورة السعر',
  receipt: 'الفاتورة',
};

export const ROLE_LABEL: Record<string, string> = {
  admin: 'الإدارة',
  courier: 'المندوب',
  customer: 'الزبون',
  system: 'النظام',
};

/** The kinds the server accepts for a shop (app.is_shop_category). */
export const SHOP_CATEGORY_LABEL: Record<string, string> = {
  bakery: 'فرن',
  pharmacy: 'صيدلية',
  grocery: 'بقالة',
  produce: 'خضار وفاكهة',
  butcher: 'جزارة',
  poultry: 'فراخ',
  fish: 'سمك',
  restaurant: 'مطعم',
  sweets: 'حلويات',
  cafe: 'كافيه',
  phones: 'موبايلات',
  hardware: 'أدوات',
  auto_parts: 'قطع غيار',
  stationery: 'مكتبة',
  clothes: 'ملابس',
  home: 'أدوات منزل',
  other: 'تاني',
};

export function categoryLabel(category: string | null): string {
  if (category === null) return 'من غير نوع';
  return SHOP_CATEGORY_LABEL[category] ?? category;
}
