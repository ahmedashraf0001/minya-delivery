// The money words and sums of «الجرد», kept apart from the page so they can be tested.
import type { DayCount, DayOrder, ReviewGroupId, ReviewItem, ShareRule } from './sectionsApi';

/** 1,234.5 ج.م: pounds from piastres, thousands grouped, at most two decimals. */
export function formatEgp(piastres: number): string {
  return `${egpNumber(piastres)} ج.م`;
}

export function egpNumber(piastres: number): string {
  return (Math.round(piastres) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

/**
 * The office's share of one fee, as the server counts it: percent rounds to whole piastres, half up; fixed never
 * takes more than the fee. Exact for percents with two decimals.
 */
export function shareOf(rule: ShareRule, feePiastres: number): number {
  if (feePiastres <= 0) return 0;
  if (rule.mode === 'percent') {
    const hundredths = Math.round(rule.value * 100);
    return Math.floor((feePiastres * hundredths + 5000) / 10000);
  }
  if (rule.mode === 'fixed') return Math.min(Math.round(rule.value), feePiastres);
  return 0;
}

/** «20% من التوصيل», «5 ج.م على الطلب» (or «على كل طلب» in the sheet), «مفيش». */
export function ruleText(rule: ShareRule, long = false): string {
  if (rule.mode === 'percent') return `${rule.value.toLocaleString('en-US', { maximumFractionDigits: 2 })}% من التوصيل`;
  if (rule.mode === 'fixed') return `${formatEgp(rule.value)} ${long ? 'على كل طلب' : 'على الطلب'}`;
  return 'مفيش';
}

/** What the office may type: a percent 0 to 100 with two decimals, or pounds that become whole piastres. */
export function parseShareInput(mode: 'percent' | 'fixed', text: string): number | null {
  const clean = text.trim().replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace('٫', '.');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(clean)) return null;
  const n = Number(clean);
  if (mode === 'percent') return n <= 100 ? n : null;
  const piastres = Math.round(n * 100);
  return piastres <= 100_000_000 ? piastres : null;
}

// ---- days --------------------------------------------------------------------------------------------

const CAIRO_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const CAIRO_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Today in Cairo, YYYY-MM-DD. */
export function cairoToday(now: Date = new Date()): string {
  return CAIRO_DAY.format(now);
}

/** The day n days after (or before, negative) the given one. */
export function shiftDay(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const WEEKDAYS = ['الحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'] as const;
const MONTHS = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
] as const;

/** «الجمعة 18 ديسمبر». */
export function dayLabel(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** 16:05, Cairo time. */
export function cairoTime(iso: string): string {
  return CAIRO_TIME.format(new Date(iso));
}

/** 11:42 م, Cairo time on a twelve-hour clock. */
export function cairoClock(iso: string): string {
  const [h = 0, m = 0] = cairoTime(iso).split(':').map(Number);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, '0')} ${h < 12 ? 'ص' : 'م'}`;
}

// ---- words -------------------------------------------------------------------------------------------

export const KIND_PILL: Record<DayOrder['kind'], { text: string | null; tone: 'good' | 'bad' | 'plain' }> = {
  delivered: { text: 'اتسلّم', tone: 'good' },
  price_refused: { text: 'رفض السعر', tone: 'bad' },
  cancelled_at_shop: { text: 'اتلغى عند المحل', tone: 'bad' },
  cancelled_early: { text: 'اتلغى قبل المحل', tone: 'plain' },
  no_courier: { text: 'مفيش مندوب', tone: 'bad' },
  // The state's own word.
  open: { text: null, tone: 'plain' },
  ended: { text: null, tone: 'bad' },
};

export const FINE_WORD = { due: 'لسه', paid: 'اتدفعت', forgiven: 'اتسامح فيها' } as const;

export const BY_WORD = { phone: 'بالتليفون', whatsapp: 'بالواتساب' } as const;

export interface GroupText {
  readonly title: string;
  readonly hint: string | null;
}

export const GROUP_TEXT: Record<ReviewGroupId, GroupText> = {
  price_by_phone: { title: 'سعر اتوافق عليه بالتليفون', hint: 'المندوب سجّل موافقة العميل بنفسه' },
  price_refused: { title: 'العميل رفض السعر', hint: 'اتلغى ومفيش شراء' },
  cancelled_at_shop: { title: 'اتلغى بعد ما المندوب وصل المحل', hint: null },
  fine_due: { title: 'غرامات لسه ما اتدفعتش', hint: 'الغرامة مبتوقفش طلبات العميل لوحدها: المكتب يقرر' },
  open: { title: 'طلبات لسه مفتوحة', hint: null },
  no_receipt: { title: 'طلب من غير صورة فاتورة', hint: null },
};

/** How many items of a group still wait for «اتراجع». */
export function leftCount(items: readonly ReviewItem[]): number {
  return items.filter((i) => !i.done).length;
}

// ---- CSV ---------------------------------------------------------------------------------------------

const CSV_HEAD = [
  'المندوب',
  'طلبات اتسلمت',
  'اشترى بـ',
  'حصل من العملا',
  'التوصيل',
  'نصيب المكتب',
  'غرامات حصلها',
  'الإجمالي المطلوب منه',
];

/** One CSV field: quoted when needed; a leading = + - @ is defused so a spreadsheet never runs it. */
function csvField(value: string | number): string {
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Pounds with a dot and no grouping, so a spreadsheet reads a number. */
function csvMoney(piastres: number): string {
  return String(Math.round(piastres) / 100);
}

/**
 * The day's courier rows and the total, as Excel opens it: UTF-8 with a byte order mark so the Arabic shows, CRLF
 * line ends.
 */
export function dayCsv(doc: Pick<DayCount, 'couriers' | 'totals'>): string {
  const rows: (string | number)[][] = [CSV_HEAD];
  for (const c of doc.couriers) {
    rows.push([
      c.name ?? 'مندوب من غير اسم',
      c.delivered,
      csvMoney(c.bought_piastres),
      csvMoney(c.collected_piastres),
      csvMoney(c.fees_piastres),
      csvMoney(c.office_share_piastres),
      csvMoney(c.fines_collected_piastres),
      csvMoney(c.owed_piastres),
    ]);
  }
  const t = doc.totals;
  rows.push([
    'الإجمالي',
    t.delivered,
    csvMoney(t.bought_piastres),
    csvMoney(t.collected_piastres),
    csvMoney(t.fees_piastres),
    csvMoney(t.office_share_piastres),
    csvMoney(t.fines_collected_piastres),
    csvMoney(t.owed_piastres),
  ]);
  return `\ufeff${rows.map((r) => r.map(csvField).join(',')).join('\r\n')}\r\n`;
}

export function csvFileName(day: string): string {
  return `جرد-${day}.csv`;
}
