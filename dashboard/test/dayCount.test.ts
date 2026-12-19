import { describe, expect, it } from 'vitest';
import {
  cairoClock,
  cairoToday,
  csvFileName,
  dayCsv,
  dayLabel,
  formatEgp,
  leftCount,
  parseShareInput,
  ruleText,
  shareOf,
  shiftDay,
} from '../src/features/sections/dayCount';
import { dayCountSchema, type DayCount, type DayCourier } from '../src/features/sections/sectionsApi';

const ID = '3f8a7c1e-5b2d-4e9a-8c6f-1a2b3c4d5e6f';
const ID2 = '4f8a7c1e-5b2d-4e9a-8c6f-1a2b3c4d5e6f';
const AT = '2026-12-18T10:00:00.000000Z';

function courier(name: string | null, over: Partial<DayCourier> = {}): DayCourier {
  return {
    courier_id: ID,
    name,
    rule: { mode: 'percent', value: 20, own: false },
    delivered: 2,
    bought_piastres: 15000,
    collected_piastres: 18500,
    fees_piastres: 3500,
    office_share_piastres: 700,
    fines_collected_piastres: 0,
    owed_piastres: 700,
    orders: [],
    ...over,
  };
}

const totals = {
  orders: 8,
  delivered: 3,
  cancelled: 3,
  no_courier: 1,
  open: 1,
  bought_piastres: 18000,
  collected_piastres: 23000,
  fees_piastres: 5000,
  office_share_piastres: 1200,
  fines_paid_piastres: 1500,
  fines_due_piastres: 1500,
  fines_collected_piastres: 1500,
  owed_piastres: 2700,
};

describe('the office share, as the server counts it', () => {
  it('percent rounds to whole piastres, half up', () => {
    expect(shareOf({ mode: 'percent', value: 20 }, 1500)).toBe(300);
    expect(shareOf({ mode: 'percent', value: 12.5 }, 1500)).toBe(188);
    expect(shareOf({ mode: 'percent', value: 33.33 }, 1500)).toBe(500);
    expect(shareOf({ mode: 'percent', value: 0.01 }, 1500)).toBe(0);
    expect(shareOf({ mode: 'percent', value: 100 }, 2500)).toBe(2500);
  });

  it('fixed never takes more than the fee; none and an empty fee give nothing', () => {
    expect(shareOf({ mode: 'fixed', value: 500 }, 1500)).toBe(500);
    expect(shareOf({ mode: 'fixed', value: 2000 }, 1500)).toBe(1500);
    expect(shareOf({ mode: 'none', value: 0 }, 1500)).toBe(0);
    expect(shareOf({ mode: 'percent', value: 20 }, 0)).toBe(0);
  });

  it('the courier keeps the rest of the fee', () => {
    for (const fee of [1, 999, 1500, 2050, 12345]) {
      const office = shareOf({ mode: 'percent', value: 17.5 }, fee);
      expect(office).toBeGreaterThanOrEqual(0);
      expect(office).toBeLessThanOrEqual(fee);
    }
  });

  it('reads what the office types: a percent 0 to 100, pounds into piastres', () => {
    expect(parseShareInput('percent', '20')).toBe(20);
    expect(parseShareInput('percent', ' 12.5 ')).toBe(12.5);
    expect(parseShareInput('percent', '٢٠')).toBe(20);
    expect(parseShareInput('percent', '100.01')).toBeNull();
    expect(parseShareInput('percent', '12.345')).toBeNull();
    expect(parseShareInput('percent', '-1')).toBeNull();
    expect(parseShareInput('percent', '')).toBeNull();
    expect(parseShareInput('fixed', '5')).toBe(500);
    expect(parseShareInput('fixed', '2.75')).toBe(275);
    expect(parseShareInput('fixed', 'خمسة')).toBeNull();
  });

  it('says the rule in words', () => {
    expect(ruleText({ mode: 'percent', value: 20 })).toBe('20% من التوصيل');
    expect(ruleText({ mode: 'fixed', value: 500 })).toBe('5 ج.م على الطلب');
    expect(ruleText({ mode: 'fixed', value: 500 }, true)).toBe('5 ج.م على كل طلب');
    expect(ruleText({ mode: 'none', value: 0 })).toBe('مفيش');
  });

  it('writes pounds with grouping and at most two decimals', () => {
    expect(formatEgp(123456)).toBe('1,234.56 ج.م');
    expect(formatEgp(1500)).toBe('15 ج.م');
    expect(formatEgp(18750)).toBe('187.5 ج.م');
    expect(formatEgp(0)).toBe('0 ج.م');
  });

  it('counts what still waits for review', () => {
    const item = { done: false } as Parameters<typeof leftCount>[0][number];
    expect(leftCount([item, { ...item, done: true }, item])).toBe(2);
  });
});

describe('the CSV for Excel', () => {
  const doc = {
    couriers: [
      courier('كريم'),
      courier('=HYPERLINK("x")', { courier_id: ID2, fines_collected_piastres: 1500, owed_piastres: 2000 }),
      courier(null, { owed_piastres: 12345 }),
    ],
    totals,
  };
  const text = dayCsv(doc);
  const lines = text.slice(1).split('\r\n');

  it('starts with a byte order mark and ends lines with CRLF', () => {
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text.endsWith('\r\n')).toBe(true);
    expect(text.slice(1)).not.toMatch(/[^\r]\n/);
  });

  it('has the header, one row a courier and the total', () => {
    expect(lines[0]).toBe('المندوب,طلبات اتسلمت,اشترى بـ,حصل من العملا,التوصيل,نصيب المكتب,غرامات حصلها,الإجمالي المطلوب منه');
    expect(lines[1]).toBe('كريم,2,150,185,35,7,0,7');
    expect(lines[3]).toBe('مندوب من غير اسم,2,150,185,35,7,0,123.45');
    expect(lines[4]).toBe('الإجمالي,3,180,230,50,12,15,27');
    expect(lines).toHaveLength(6);
    expect(lines[5]).toBe('');
  });

  it('quotes a field that needs it and defuses a formula', () => {
    expect(lines[2]).toBe(`"'=HYPERLINK(""x"")",2,150,185,35,7,15,20`);
  });

  it('names the file after the day', () => {
    expect(csvFileName('2026-12-18')).toBe('جرد-2026-12-18.csv');
  });
});

describe('days', () => {
  it('today is the Cairo calendar day', () => {
    expect(cairoToday(new Date('2026-12-18T21:59:00Z'))).toBe('2026-12-18');
    expect(cairoToday(new Date('2026-12-18T22:01:00Z'))).toBe('2026-12-19');
  });

  it('moves a day at a time across months and years', () => {
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('names the day and the closing time in Arabic words with Western digits', () => {
    expect(dayLabel('2026-12-18')).toBe('الجمعة 18 ديسمبر');
    expect(cairoClock('2026-12-18T21:42:00Z')).toBe('11:42 م');
    expect(cairoClock('2026-12-18T07:05:00Z')).toBe('9:05 ص');
    expect(cairoClock('2026-12-18T22:10:00Z')).toBe('12:10 ص');
  });
});

describe('the day count answer is checked before use', () => {
  const good: DayCount = {
    day: '2026-12-18',
    today: true,
    totals,
    couriers: [
      courier('كريم', {
        orders: [
          {
            id: ID,
            code: '3F8A7C1E',
            created_at: AT,
            state: 'delivered',
            kind: 'delivered',
            customer_name: 'سلمى',
            price_piastres: 10000,
            fee_piastres: 1500,
            office_share_piastres: 300,
            price_by: 'phone',
            paid_cancel: false,
            has_receipt: true,
            fine: null,
          },
        ],
      }),
    ],
    review: [
      {
        group: 'fine_due',
        items: [
          {
            order_id: ID,
            code: '3F8A7C1E',
            created_at: AT,
            customer_name: null,
            courier_name: 'كريم',
            state: 'cancelled',
            amount_piastres: 1500,
            by: null,
            paid_cancel: true,
            end_actor: 'customer',
            fine: { id: ID2, amount_piastres: 1500, status: 'due', settled_role: null },
            done: false,
          },
        ],
      },
    ],
    share: {
      city_name: 'منيا القمح',
      city: { mode: 'percent', value: 20, updated_at: null },
      overrides: [{ courier_id: ID2, name: 'يوسف', mode: 'fixed', value: 500, updated_at: AT }],
      couriers: [{ id: ID, name: 'كريم' }],
    },
    report: { closed_at: AT, closed_by_name: 'هبة' },
  };

  it('accepts a good answer', () => {
    expect(dayCountSchema.safeParse(good).success).toBe(true);
  });

  it('rejects an unknown group, kind or share mode, and money that is not whole piastres', () => {
    expect(dayCountSchema.safeParse({ ...good, review: [{ group: 'other', items: [] }] }).success).toBe(false);
    const badKind = structuredClone(good);
    (badKind.couriers[0]!.orders[0] as { kind: string }).kind = 'lost';
    expect(dayCountSchema.safeParse(badKind).success).toBe(false);
    const badMode = structuredClone(good);
    (badMode.share.city as { mode: string }).mode = 'half';
    expect(dayCountSchema.safeParse(badMode).success).toBe(false);
    expect(dayCountSchema.safeParse({ ...good, totals: { ...totals, owed_piastres: 1.5 } }).success).toBe(false);
    expect(dayCountSchema.safeParse({ ...good, day: '18/12/2026' }).success).toBe(false);
  });
});
