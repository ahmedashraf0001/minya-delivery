import type { AdminDeltaFrame, AdminSnapFrame, CourierAvailability, CourierStateTuple } from '../src/features/map/protocol';
import { nextStopOf } from '../src/features/map/tripPlanner';
import type { StreetGraphData, StreetRouter } from '../src/features/map/streetRouter';
import { getOrderGroup } from '../src/features/orders/grouping';
import type { OrderItem } from '../src/features/orders/types';

export interface GeneratedCourierSeed {
  readonly id: string;
  readonly name: string;
  readonly status: CourierAvailability;
  readonly online: boolean;
  readonly cashFloatPiastres?: number;
  readonly path: [number, number][];
  readonly cumDist: number[];
  readonly totalM: number;
  readonly speedMps: number;
  readonly startDist: number;
  readonly lastSeenOffsetMs: number;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function distM(a: readonly [number, number], b: readonly [number, number]): number {
  const mLat = 111_132;
  const mLon = 111_320 * Math.cos(((a[1] + b[1]) * 0.5) * DEG2RAD);
  return Math.hypot((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat);
}

function bearingDeg(a: readonly [number, number], b: readonly [number, number]): number {
  const mLat = 111_132;
  const mLon = 111_320 * Math.cos(((a[1] + b[1]) * 0.5) * DEG2RAD);
  const dx = (b[0] - a[0]) * mLon;
  const dy = (b[1] - a[1]) * mLat;
  return (((Math.atan2(dx, dy) * RAD2DEG) % 360) + 360) % 360;
}

function buildCumDist(pts: readonly [number, number][]): { cumDist: number[]; totalM: number } {
  const cumDist = [0];
  let totalM = 0;
  for (let i = 1; i < pts.length; i++) {
    totalM += distM(pts[i - 1]!, pts[i]!);
    cumDist.push(totalM);
  }
  return { cumDist, totalM };
}

export function samplePathAt(
  pts: readonly [number, number][],
  cumDist: readonly number[],
  totalM: number,
  distance: number
): { lng: number; lat: number; bearing: number } {
  if (pts.length < 2 || totalM <= 0.1) {
    const p = pts[0] ?? [31.34654, 30.51193];
    return { lng: p[0], lat: p[1], bearing: 0 };
  }
  const wrapped = ((distance % (totalM * 2)) + totalM * 2) % (totalM * 2);
  const reverse = wrapped > totalM;
  const d = reverse ? totalM * 2 - wrapped : wrapped;

  let lo = 0;
  let hi = cumDist.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cumDist[mid]! <= d) lo = mid;
    else hi = mid - 1;
  }
  const seg = Math.max(0.01, cumDist[lo + 1]! - cumDist[lo]!);
  const f = (d - cumDist[lo]!) / seg;
  const a = pts[lo]!;
  const b = pts[lo + 1]!;
  const lng = a[0] + (b[0] - a[0]) * f;
  const lat = a[1] + (b[1] - a[1]) * f;
  const rawBearing = bearingDeg(a, b);
  return {
    lng,
    lat,
    bearing: reverse ? (rawBearing + 180) % 360 : rawBearing,
  };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const GENERATED_ORDER_SEEDS: readonly OrderItem[] = [
  // Group: محتاج مندوب (approved)
  {
    id: 'ord-1',
    status: 'approved',
    customerName: 'سلمى',
    placeName: 'محل قطع غيار الترعة',
    waitingMinutes: 14,
    requestSummary: 'فلتر زيت موتور + بوجيهين أصلي للسيارة مع فاتورة المحل',
    deliveryAddress: 'شارع وجيه أباظة، بجوار الصيدلية',
    paymentMethod: 'cash',
    budgetPiastres: 12_000,
    deliveryFeePiastres: 1_500,
    pickupLngLat: [31.3469, 30.5076],
    customerLngLat: [31.3497, 30.5152],
    allowedActions: ['cancel', 'offer'],
  },
  {
    id: 'ord-3',
    status: 'approved',
    customerName: 'ندى',
    placeName: 'مكتبة المحطة',
    waitingMinutes: 8,
    requestSummary: 'كراسة رسم كبيرة + ألوان خشب 24 لون + مسطرة هندسة',
    deliveryAddress: 'شارع سعد زغلول، عمارة 7',
    paymentMethod: 'cash',
    budgetPiastres: 6_500,
    deliveryFeePiastres: 1_200,
    pickupLngLat: [31.3422, 30.5144],
    customerLngLat: [31.3471, 30.5129],
    allowedActions: ['cancel', 'offer'],
  },
  // Group: محتاج مراجعة (submitted / in_review)
  {
    id: 'ord-2',
    status: 'in_review',
    customerName: 'هشام',
    placeName: 'سوبر ماركت النور',
    waitingMinutes: 11,
    requestSummary: '2 كيلو سكر + زيت عافية 1 لتر + شاي العروسة + كيسين مكرونة',
    deliveryAddress: 'شارع سعد زغلول، عمارة 14 الدور الثالث',
    paymentMethod: 'cash',
    budgetPiastres: 18_500,
    deliveryFeePiastres: 1_500,
    pickupLngLat: [31.3446, 30.5112],
    customerLngLat: [31.3512, 30.5145],
    allowedActions: ['approve', 'ask_clarification', 'mark_unavailable'],
  },
  {
    id: 'ord-4',
    status: 'in_review',
    customerName: 'تامر',
    placeName: 'محل أدوات الكهرباء',
    waitingMinutes: 5,
    requestSummary: 'مشترك كهرباء 4 عيون سلك 3 متر + لمبتين ليد 12 وات',
    deliveryAddress: 'شارع الرشاح، أمام المدرسة',
    paymentMethod: 'instapay',
    budgetPiastres: 24_000,
    deliveryFeePiastres: 2_000,
    pickupLngLat: [31.3498, 30.5101],
    customerLngLat: [31.3452, 30.5155],
    allowedActions: ['approve', 'ask_clarification', 'mark_unavailable'],
  },
  {
    id: 'ord-5',
    status: 'submitted',
    customerName: 'مريم',
    placeName: 'فرن البلد',
    waitingMinutes: 3,
    requestSummary: '3 كيلو عيش بلدي سخن + فطيرتين مشلتت',
    deliveryAddress: 'شارع الجمهورية، الدور الثاني',
    paymentMethod: 'vodafone_cash',
    budgetPiastres: 4_500,
    deliveryFeePiastres: 1_000,
    pickupLngLat: [31.3458, 30.5131],
    customerLngLat: [31.3495, 30.5173],
    allowedActions: ['approve', 'mark_unavailable'],
  },
  {
    id: 'ord-6',
    status: 'in_review',
    customerName: 'خالد',
    placeName: 'عطارة السوق',
    waitingMinutes: 1,
    requestSummary: 'ربع كيلو كمون بلدي + فلفل أسود + كركم + حبهان',
    deliveryAddress: 'شارع المحطة، بجوار البنك',
    paymentMethod: 'cash',
    budgetPiastres: 9_000,
    deliveryFeePiastres: 1_500,
    pickupLngLat: [31.3435, 30.5094],
    customerLngLat: [31.3478, 30.5118],
    allowedActions: ['approve', 'ask_clarification', 'mark_unavailable'],
  },
  // Group: في الطريق (7 active orders)
  {
    id: 'ord-t1',
    courierId: 'c-7',
    status: 'on_the_way',
    customerName: 'سارة',
    placeName: 'صيدلية الشفاء',
    waitingMinutes: 19,
    requestSummary: 'بانادول إكسترا + فيتامين سي',
    paymentMethod: 'cash',
    budgetPiastres: 8_500,
    pickupLngLat: [31.3461, 30.5119],
    customerLngLat: [31.3490, 30.5142],
  },
  {
    id: 'ord-t2',
    courierId: 'c-8',
    status: 'purchased',
    customerName: 'علي',
    placeName: 'مطعم الشام',
    waitingMinutes: 16,
    requestSummary: 'وجبتين شاورما فراخ + تومية',
    paymentMethod: 'cash',
    budgetPiastres: 16_000,
    pickupLngLat: [31.3452, 30.5108],
    customerLngLat: [31.3479, 30.5149],
  },
  {
    id: 'ord-t3',
    courierId: 'c-9',
    status: 'at_source',
    customerName: 'نور',
    placeName: 'خضار وفاكهة الأمل',
    waitingMinutes: 13,
    requestSummary: '2 كيلو طماطم + خيار + موز',
    paymentMethod: 'cash',
    budgetPiastres: 7_000,
    pickupLngLat: [31.3441, 30.5122],
    customerLngLat: [31.3485, 30.5131],
  },
  {
    id: 'ord-t4',
    courierId: 'c-10',
    status: 'accepted',
    customerName: 'ماجد',
    placeName: 'محل موبايلات النيل',
    waitingMinutes: 10,
    requestSummary: 'شاحن تايب سي أصلي',
    paymentMethod: 'instapay',
    budgetPiastres: 14_000,
    pickupLngLat: [31.3468, 30.5127],
    customerLngLat: [31.3435, 30.5105],
  },
  {
    id: 'ord-t5',
    courierId: 'c-5',
    status: 'offered',
    customerName: 'دينا',
    placeName: 'حلواني الشرق',
    waitingMinutes: 7,
    requestSummary: 'علبة بسبوسة بالمكسرات كيلو',
    paymentMethod: 'cash',
    budgetPiastres: 15_000,
    pickupLngLat: [31.3474, 30.5114],
    customerLngLat: [31.3449, 30.5150],
  },
  {
    id: 'ord-t6',
    status: 'arrived',
    customerName: 'أشرف',
    placeName: 'مغسلة النور',
    waitingMinutes: 23,
    requestSummary: 'استلام بدلة وقميصين',
    paymentMethod: 'cash',
    budgetPiastres: 5_500,
    pickupLngLat: [31.3439, 30.5136],
    customerLngLat: [31.3492, 30.5115],
  },
  {
    id: 'ord-t7',
    status: 'price_pending',
    customerName: 'رنا',
    placeName: 'محل مستلزمات منزلية',
    waitingMinutes: 12,
    requestSummary: 'طقم كوبايات شاي 6 قطع',
    paymentMethod: 'vodafone_cash',
    budgetPiastres: 11_000,
    pickupLngLat: [31.3482, 30.5102],
    customerLngLat: [31.3456, 30.5144],
  },
];

const FIRST_NAMES = [
  'كريم',
  'محمود',
  'مصطفى',
  'أحمد',
  'يوسف',
  'طارق',
  'عمر',
  'حسن',
  'رامي',
  'بلال',
  'سعيد',
  'وليد',
  'إسلام',
  'زياد',
  'شريف',
  'عمرو',
  'أيمن',
  'مازن',
  'نادر',
  'هاني',
];

export function generateOrders(): readonly OrderItem[] {
  return GENERATED_ORDER_SEEDS;
}

export function generateCouriers(
  graph: StreetGraphData,
  router: StreetRouter,
  count: number
): GeneratedCourierSeed[] {
  const rand = mulberry32(count * 997 + 42);
  const out: GeneratedCourierSeed[] = [];

  // Curated anchors near central Minya al-Qamh matching the overview layout
  const curatedAnchors: ReadonlyArray<{
    lng: number;
    lat: number;
    status: CourierAvailability;
    online: boolean;
    floatPiastres?: number;
  }> = [
    { lng: 31.3464, lat: 30.5101, status: 'free', online: true, floatPiastres: 45_000 }, // كريم (#1)
    { lng: 31.3496, lat: 30.5118, status: 'free', online: true, floatPiastres: 18_000 }, // محمود (#2)
    { lng: 31.3418, lat: 30.5096, status: 'free', online: true, floatPiastres: 32_000 }, // مصطفى (#3)
    { lng: 31.3448, lat: 30.5131, status: 'free', online: true, floatPiastres: 26_000 },
    { lng: 31.3489, lat: 30.5162, status: 'free', online: true, floatPiastres: 8_000 },
    { lng: 31.3446, lat: 30.5174, status: 'free', online: true },
    { lng: 31.3453, lat: 30.5150, status: 'busy', online: true, floatPiastres: 35_000 },
    { lng: 31.3510, lat: 30.5148, status: 'busy', online: true, floatPiastres: 22_000 },
    { lng: 31.3526, lat: 30.5194, status: 'busy', online: true, floatPiastres: 40_000 },
    { lng: 31.3432, lat: 30.5176, status: 'busy', online: true, floatPiastres: 19_000 },
    { lng: 31.3430, lat: 30.5082, status: 'free', online: false, floatPiastres: 30_000 },
    { lng: 31.3532, lat: 30.5114, status: 'free', online: false, floatPiastres: 15_000 },
  ];

  const pool = graph.nodes.filter(
    ([lng, lat]) => lng >= 31.335 && lng <= 31.36 && lat >= 30.502 && lat <= 30.522
  );
  const randomPath = (from?: readonly [number, number]): [number, number][] => {
    for (;;) {
      const a = from ?? pool[Math.floor(rand() * pool.length)]!;
      const path = router.route(a, pool[Math.floor(rand() * pool.length)]!)?.streetPath;
      if (path && path.length > 1) return path.map((pt) => [pt[0], pt[1]]);
    }
  };
  /** A courier who carries an order drives to its next stop by the streets the dashboard would draw. */
  const pathToStop = (courierId: string, from: readonly [number, number]): [number, number][] | null => {
    const order = GENERATED_ORDER_SEEDS.find(
      (o) => o.courierId === courierId && getOrderGroup(o.status) === 'in_transit'
    );
    const stop = order ? nextStopOf(order) : null;
    const path = stop ? router.route(from, stop.lngLat)?.streetPath : null;
    return path && path.length > 1 ? path.map((pt) => [pt[0], pt[1]]) : null;
  };

  for (let i = 0; i < count; i++) {
    const baseName = FIRST_NAMES[i % FIRST_NAMES.length]!;
    const name = i < FIRST_NAMES.length ? baseName : `${baseName} ${Math.floor(i / FIRST_NAMES.length) + 1}`;
    const anchor = curatedAnchors[i];

    const start = anchor ? ([anchor.lng, anchor.lat] as const) : undefined;
    const path = (start && pathToStop(`c-${i + 1}`, start)) ?? randomPath(start);
    const { cumDist, totalM } = buildCumDist(path);

    const status: CourierAvailability = anchor
      ? anchor.status
      : i % 3 === 0
        ? 'busy'
        : 'free';
    const online = anchor ? anchor.online : i % 11 !== 10;
    const cashFloatPiastres = anchor
      ? anchor.floatPiastres
      : i % 5 === 0
        ? undefined
        : (10 + (i % 9) * 5) * 1_000;

    out.push({
      id: `c-${i + 1}`,
      name,
      status,
      online,
      ...(cashFloatPiastres !== undefined ? { cashFloatPiastres } : {}),
      path,
      cumDist,
      totalM,
      speedMps: 6.5 + (i % 6) * 1.1,
      startDist: 0,
      lastSeenOffsetMs: online ? 0 : (3 + (i % 7)) * 60_000,
    });
  }

  return out;
}

export function buildSnapFrame(
  seeds: readonly GeneratedCourierSeed[],
  nowMs: number,
  elapsedSec: number
): AdminSnapFrame {
  const c: CourierStateTuple[] = seeds.map((seed) => {
    const dist = seed.online ? seed.startDist + elapsedSec * seed.speedMps : seed.startDist;
    const sample = samplePathAt(seed.path, seed.cumDist, seed.totalM, dist);
    const ts = seed.online ? nowMs : nowMs - seed.lastSeenOffsetMs;
    return [
      seed.id,
      seed.status,
      ts,
      Math.round(sample.lat * 1e6),
      Math.round(sample.lng * 1e6),
      Math.round(sample.bearing) % 360,
      seed.online ? Math.round(seed.speedMps * 10) : 0,
      8,
      seed.online ? 1 : 0,
    ];
  });
  return { t: 'snap', now: nowMs, c };
}

export function buildDeltaFrame(
  seeds: readonly GeneratedCourierSeed[],
  nowMs: number,
  elapsedSec: number
): AdminDeltaFrame {
  const c: CourierStateTuple[] = seeds
    .filter((seed) => seed.online)
    .map((seed) => {
      const dist = seed.startDist + elapsedSec * seed.speedMps;
      const sample = samplePathAt(seed.path, seed.cumDist, seed.totalM, dist);
      return [
        seed.id,
        seed.status,
        nowMs,
        Math.round(sample.lat * 1e6),
        Math.round(sample.lng * 1e6),
        Math.round(sample.bearing) % 360,
        Math.round(seed.speedMps * 10),
        8,
        1,
      ];
    });
  return { t: 'delta', now: nowMs, c, gone: [] };
}
