/** Shop kinds. The same keys live in app.is_shop_category() and in the courier app. */
export const SHOP_CATEGORIES = [
  "bakery",
  "pharmacy",
  "grocery",
  "produce",
  "butcher",
  "poultry",
  "fish",
  "restaurant",
  "sweets",
  "cafe",
  "phones",
  "hardware",
  "auto_parts",
  "stationery",
  "clothes",
  "home",
  "other",
] as const;

export type ShopCategory = (typeof SHOP_CATEGORIES)[number];

export function isShopCategory(value: unknown): value is ShopCategory {
  return typeof value === "string" && (SHOP_CATEGORIES as readonly string[]).includes(value);
}

export const CATEGORY_LABELS: Record<ShopCategory, string> = {
  bakery: "فرن",
  pharmacy: "صيدلية",
  grocery: "بقالة وسوبر ماركت",
  produce: "خضار وفاكهة",
  butcher: "جزارة",
  poultry: "فراخ وطيور",
  fish: "سمك",
  restaurant: "مطعم",
  sweets: "حلويات",
  cafe: "كافيه وعصير",
  phones: "موبايلات وإلكترونيات",
  hardware: "أدوات وكهرباء وسباكة",
  auto_parts: "قطع غيار",
  stationery: "مكتبة وتصوير",
  clothes: "ملابس وأحذية",
  home: "أدوات منزلية",
  other: "محل",
};

/**
 * Words people write in a request, per shop kind. Written already normalized (see normalizeArabic):
 * no hamza on alef, ه for ة, ي for ى. A word matches as a prefix of a word in the request, so
 * "عيش" also catches "العيش" after the article is cut, and "دوا" catches "دواء".
 */
const KEYWORDS: Record<Exclude<ShopCategory, "other">, string[]> = {
  bakery: ["عيش", "خبز", "فينو", "فينوه", "بقسماط", "فرن", "رغيف", "ارغفه", "شامي", "بلدي"],
  pharmacy: [
    "دوا", "ادويه", "علاج", "صيدليه", "برشام", "اقراص", "شريط", "حقنه", "سرنجه", "بنادول", "كونجستال",
    "مسكن", "شراب كحه", "روشته", "بامبرز", "حفاض", "لبن اطفال", "سيريلاك", "قطن", "شاش", "بلاستر", "كمامه",
  ],
  grocery: [
    "سكر", "رز", "ارز", "مكرونه", "زيت", "شاي", "سمن", "جبنه", "لبن", "زبادي", "بيض", "صلصه", "عدس", "فول",
    "بقاله", "سوبر", "منظف", "صابون", "شامبو", "مسحوق", "كلور", "مياه", "ميه معدنيه", "بيبسي", "كوكا",
    "شيبسي", "بسكويت", "معلبات", "تونه", "دقيق", "ملح", "خميره", "مناديل", "كولا",
  ],
  produce: [
    "خضار", "خضروات", "طماطم", "بطاطس", "بصل", "ثوم", "خيار", "فلفل", "جزر", "كوسه", "باذنجان", "ليمون",
    "فاكهه", "موز", "تفاح", "برتقال", "يوسفي", "عنب", "بطيخ", "مانجه", "فراوله", "جوافه", "ملوخيه", "بقدونس",
    "كزبره", "شبت", "سلطه",
  ],
  butcher: ["لحمه", "لحم", "كفته", "مفروم", "كبده", "سجق", "جزاره", "ضاني", "كندوز", "عجالي"],
  poultry: ["فراخ", "فرخه", "دجاج", "وراك", "صدور", "اجنحه", "بانيه", "حمام", "بط", "رومي", "كبد فراخ"],
  fish: ["سمك", "جمبري", "بلطي", "بوري", "سردين", "كابوريا", "فيليه", "رنجه", "فسيخ", "تونه فريش"],
  restaurant: [
    "اكل", "وجبه", "سندوتش", "ساندوتش", "كشري", "فول وطعميه", "طعميه", "شاورما", "بيتزا", "برجر", "كريب",
    "فطير", "حواوشي", "مشويات", "كباب", "مطعم", "غدا", "عشا", "فطار", "كبده اسكندراني",
  ],
  sweets: ["حلويات", "حلاوه", "جاتوه", "تورته", "كيك", "بسبوسه", "كنافه", "قطايف", "جلاش", "شيكولاته", "حلواني"],
  cafe: ["قهوه", "نسكافيه", "عصير", "قصب", "كافيه", "ايس كريم", "جيلاتي", "سموذي", "موهيتو"],
  phones: [
    "موبايل", "تليفون", "شاحن", "سماعه", "كابل", "كارت شحن", "رصيد", "خط", "شريحه", "جراب", "اسكرينه",
    "باور بانك", "بطاريه موبايل", "فلاشه", "كارت ميموري",
  ],
  hardware: [
    "لمبه", "سلك", "فيشه", "مشترك", "مسمار", "مفك", "شاكوش", "حنفيه", "خرطوم", "سباكه", "كهربا", "بويه",
    "دهان", "غراء", "سليكون", "بطاريات", "قفل", "مفتاح", "عده",
  ],
  auto_parts: [
    "قطع غيار", "قطعه غيار", "موتوسيكل", "توكتوك", "تكتك", "عربيه", "كاوتش", "زيت موتور", "فلتر", "بوجيه",
    "تيل", "فرامل", "سير", "جنط", "بطاريه عربيه", "مراوح", "رادياتير",
  ],
  stationery: [
    "كشكول", "كراسه", "قلم", "اقلام", "ورق", "تصوير", "طباعه", "برنت", "مكتبه", "الوان", "ادوات مدرسيه",
    "مسطره", "استيكه", "دوسيه", "ملف", "ظرف",
  ],
  clothes: ["قميص", "بنطلون", "تيشيرت", "جزمه", "شبشب", "كوتشي", "شراب", "هدوم", "ملابس", "عبايه", "طرحه", "ترنج"],
  home: [
    "حله", "طاسه", "اطباق", "كوبايات", "معالق", "شوك", "سكينه", "صينيه", "مقشه", "جردل", "منشفه", "فوطه",
    "ملايه", "بطانيه", "مخده", "سجاده", "بلاستيك", "اكياس",
  ],
};

const DIACRITICS = /[ؐ-ًؚ-ٰٟۖ-ۭـ]/g;

/** One spelling for the ways people type the same Arabic word. */
export function normalizeArabic(text: string): string {
  return text
    .toLowerCase()
    .replace(DIACRITICS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Words of a normalized text, with the article and the joined و / ب / ل / ف cut from the front. */
function wordsOf(normalized: string): string[] {
  const out: string[] = [];
  for (const raw of normalized.split(" ")) {
    if (!raw) continue;
    out.push(raw);
    const bare = raw.replace(/^(و|ف|ب|ل|ك)?(ال)/, "");
    if (bare !== raw && bare.length >= 2) out.push(bare);
    if (/^[وفبل]/.test(raw) && raw.length > 3) out.push(raw.slice(1));
  }
  return out;
}

/**
 * The shop kinds a request needs, the most mentioned first. A keyword of two words must appear as written;
 * a keyword of one word matches the start of a word, so "دوا" catches "دواء" and "ادويه".
 */
export function keywordNeeds(text: string): ShopCategory[] {
  const normalized = normalizeArabic(text);
  if (!normalized) return [];
  const words = wordsOf(normalized);
  const padded = ` ${normalized} `;
  const scores = new Map<ShopCategory, number>();
  for (const [category, keywords] of Object.entries(KEYWORDS) as [ShopCategory, string[]][]) {
    let hits = 0;
    for (const keyword of keywords) {
      if (keyword.includes(" ")) {
        if (padded.includes(` ${keyword} `) || padded.includes(` ال${keyword} `)) hits += 2;
      } else if (keyword.length <= 2) {
        if (words.includes(keyword)) hits += 1;
      } else if (words.some((w) => w.startsWith(keyword))) {
        hits += 1;
      }
    }
    if (hits > 0) scores.set(category, hits);
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || SHOP_CATEGORIES.indexOf(a[0]) - SHOP_CATEGORIES.indexOf(b[0]))
    .map(([category]) => category);
}
