import { SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JwkKey } from "../src/modules/identity/index.js";
import {
  buildModelPrompt,
  keywordNeeds,
  normalizeArabic,
  parseModelAnswer,
  suggestByKeywords,
  timesArabic,
  type ShopCategory,
} from "../src/modules/places/index.js";

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const b64urlJson = (obj: unknown) => b64url(enc.encode(JSON.stringify(obj)));

let keyPair: { privateKey: CryptoKey; jwk: JwkKey } | null = null;

async function identity(sub: string) {
  if (!keyPair) {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const pub = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JwkKey;
    keyPair = {
      privateKey: pair.privateKey,
      jwk: { kty: "EC", crv: "P-256", x: pub.x, y: pub.y, kid: "kid-places", alg: "ES256", use: "sig" },
    };
  }
  const now = Math.floor(Date.now() / 1000);
  const input = `${b64urlJson({ alg: "ES256", typ: "JWT", kid: "kid-places" })}.${b64urlJson({
    sub,
    iss: "https://supabase.test/auth/v1",
    aud: "authenticated",
    role: "authenticated",
    exp: now + 600,
  })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keyPair.privateKey, enc.encode(input));
  return { jwk: keyPair.jwk, token: `${input}.${b64url(new Uint8Array(sig))}` };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.restoreAllMocks();
});

const ORDER_ID = "50000000-0000-4000-8000-000000000077";
const SHOPS = [
  { id: "s-bakery-near", name: "فرن الأمل", category: "bakery", lat: 30.5086, lng: 31.348, note: null, confirmed: true, purchases: 0, alsoSells: [] as ShopCategory[] },
  { id: "s-bakery-far", name: "فرن النور", category: "bakery", lat: 30.52, lng: 31.36, note: null, confirmed: true, purchases: 0, alsoSells: [] as ShopCategory[] },
  { id: "s-pharmacy", name: "صيدلية الشفاء", category: "pharmacy", lat: 30.5088, lng: 31.3482, note: null, confirmed: true, purchases: 0, alsoSells: [] as ShopCategory[] },
  { id: "s-grocery", name: "سوبر ماركت الحمد", category: "grocery", lat: 30.509, lng: 31.349, note: null, confirmed: true, purchases: 0, alsoSells: [] as ShopCategory[] },
] as const;

function brief(requestText: string, purchasePlaceText: string | null = null) {
  return {
    orderId: ORDER_ID,
    state: "offered",
    requestText,
    purchasePlaceText,
    purchasePoint: null,
    customerPoint: { lat: 30.5085, lng: 31.348 },
    updatedAt: "2026-12-16T10:00:00Z",
  };
}

describe("shop kinds from Egyptian Arabic requests", () => {
  it("normalizes the ways people type a word", () => {
    expect(normalizeArabic("الأدوية، والعيشْ")).toBe("الادويه والعيش");
    expect(normalizeArabic("٣ أرغفة")).toBe("3 ارغفه");
  });

  it("finds the kinds a request needs, the most mentioned first", () => {
    expect(keywordNeeds("هات ١٠ أرغفة عيش بلدي")).toEqual(["bakery"]);
    expect(keywordNeeds("عايز علبة بنادول وشريط كونجستال")[0]).toBe("pharmacy");
    expect(keywordNeeds("كيلو طماطم وكيلو بطاطس وعيش")).toEqual(["produce", "bakery"]);
    expect(keywordNeeds("شاحن تايب سي للموبايل")).toEqual(["phones"]);
    expect(keywordNeeds("")).toEqual([]);
  });

  it("keyword picks: a named shop first, then the nearest of each kind", () => {
    const shops = SHOPS.map((s) => ({ ...s }));
    const picks = suggestByKeywords(brief("عيش ودوا للبرد", "فرن النور"), shops);
    expect(picks.source).toBe("keywords");
    expect(picks.shops[0]?.id).toBe("s-bakery-far");
    expect(picks.shops[0]?.reason).toContain("اسم المحل");
    expect(picks.shops.map((s) => s.id)).toContain("s-pharmacy");
    expect(picks.needs.map((n) => n.category)).toEqual(["bakery", "pharmacy"]);
    expect(picks.shops.every((s) => typeof s.distance_m === "number")).toBe(true);
  });

  it("reads a model answer and drops what is not on the list", () => {
    const shops = SHOPS.map((s) => ({ ...s }));
    const raw = 'Sure! {"needs":["pharmacy","nonsense"],"picks":[{"n":3,"why":"صيدلية جنب العميل"},{"n":99,"why":"x"}]}';
    expect(parseModelAnswer(raw, shops)).toEqual({
      needs: ["pharmacy"],
      picks: [{ id: "s-pharmacy", reason: "صيدلية جنب العميل" }],
    });
    expect(parseModelAnswer("not json", shops)).toBeNull();
    const prompt = buildModelPrompt(brief("بنادول"), shops);
    expect(prompt.user).toContain("3|صيدلية الشفاء|pharmacy|");
    expect(prompt.system).toContain("غير مؤكد");
  });
});

describe("what the couriers taught", () => {
  const base = SHOPS.map((s) => ({ ...s }));

  it("a shop couriers keep buying from beats a slightly nearer one", () => {
    // 55 m away against 53 m, but bought from six times.
    const shops = base.map((s) =>
      s.id === "s-bakery-near" ? { ...s, lat: 30.509, lng: 31.348 } : s.id === "s-bakery-far" ? { ...s, lat: 30.5089, lng: 31.3483, purchases: 6 } : s,
    );
    const picks = suggestByKeywords(brief("عيش"), shops);
    expect(picks.shops[0]?.id).toBe("s-bakery-far");
    expect(picks.shops[0]?.reason).toBe("فرن قريب، المناديب اشتروا منه 6 مرات");
  });

  it("a grocery that sold bread again and again is suggested for bread", () => {
    const shops = base.map((s) => (s.id === "s-grocery" ? { ...s, alsoSells: ["bakery" as const], purchases: 3 } : s));
    expect(suggestByKeywords(brief("عيش"), shops).shops.map((s) => s.id)).toContain("s-grocery");
  });

  it("a shop nobody confirmed ranks below a confirmed one at the same distance and says so", () => {
    const shops = base.map((s) =>
      s.id === "s-bakery-near" ? { ...s, confirmed: false } : s.id === "s-bakery-far" ? { ...s, lat: 30.5086, lng: 31.3481 } : s,
    );
    const picks = suggestByKeywords(brief("عيش"), shops);
    expect(picks.shops[0]?.id).toBe("s-bakery-far");
    expect(picks.shops.find((s) => s.id === "s-bakery-near")?.reason).toContain("لسه محدش اشترى منه");
  });

  it("a favourite far away does not beat a near shop of the right kind", () => {
    const shops = base.map((s) => (s.id === "s-bakery-far" ? { ...s, purchases: 500 } : s));
    expect(suggestByKeywords(brief("عيش"), shops).shops[0]?.id).toBe("s-bakery-near");
  });

  it("says how many times in Arabic", () => {
    expect([1, 2, 3, 10, 11].map(timesArabic)).toEqual(["مرة", "مرتين", "3 مرات", "10 مرات", "11 مرة"]);
  });
});

describe("courier shop routes", () => {
  it("GET /v1/courier/orders/:id/shops answers with keyword picks when no model key is set", async () => {
    const { jwk, token } = await identity(crypto.randomUUID());
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) return json({ keys: [jwk] });
      if (url.endsWith("/rpc/courier_order_brief")) {
        return json({
          order_id: ORDER_ID,
          state: "offered",
          request_text: "عايز ٥ أرغفة عيش",
          purchase_place_text: null,
          purchase_point: null,
          customer_point: { lat: 30.5085, lng: 31.348 },
          updated_at: "2026-12-16T10:00:00Z",
        });
      }
      if (url.endsWith("/rpc/courier_shops")) return json(SHOPS);
      if (url.includes("openrouter.ai")) throw new Error("no model without a key");
      throw new Error(`unexpected ${url}`);
    });

    const res = await SELF.fetch(`https://example.com/v1/courier/orders/${ORDER_ID}/shops`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { source: string; shops: { id: string; rank: number }[] };
    expect(body.source).toBe("keywords");
    expect(body.shops[0]).toMatchObject({ id: "s-bakery-near", rank: 1 });
  });

  it("another courier's order is 404, and a bad id never reaches the database", async () => {
    const { jwk, token } = await identity(crypto.randomUUID());
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) return json({ keys: [jwk] });
      if (url.endsWith("/rpc/courier_order_brief")) return json({ code: "PT404", message: "not_found" }, 404);
      return json([]);
    });
    const missing = await SELF.fetch(`https://example.com/v1/courier/orders/${ORDER_ID}/shops`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(missing.status).toBe(404);

    fetchSpy.mockClear();
    const bad = await SELF.fetch("https://example.com/v1/courier/orders/not-a-uuid/shops", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(bad.status).toBe(404);
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes("/rpc/"))).toBe(false);
  });

  it("POST /v1/courier/shops checks the body and passes it to api.add_shop", async () => {
    const { jwk, token } = await identity(crypto.randomUUID());
    let sent: unknown = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) return json({ keys: [jwk] });
      if (url.endsWith("/rpc/add_shop")) {
        sent = JSON.parse(String(init?.body));
        return json({ id: "new-shop", created: true });
      }
      throw new Error(`unexpected ${url}`);
    });
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    const ok = await SELF.fetch("https://example.com/v1/courier/shops", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: " فرن الأمل ", category: "bakery", lat: 30.5, lng: 31.34 }),
    });
    expect(ok.status).toBe(201);
    expect(sent).toEqual({ p_name: "فرن الأمل", p_category: "bakery", p_lat: 30.5, p_lng: 31.34, p_note: null });

    const bad = await SELF.fetch("https://example.com/v1/courier/shops", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "x", category: "casino", lat: 30.5, lng: 31.34 }),
    });
    expect(bad.status).toBe(400);
  });

  it("POST /v1/courier/orders/:id/shop reads what was bought from the request and records the shop", async () => {
    const { jwk, token } = await identity(crypto.randomUUID());
    let sent: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) return json({ keys: [jwk] });
      if (url.endsWith("/rpc/courier_order_brief")) {
        return json({ order_id: ORDER_ID, state: "price_pending", request_text: "٥ أرغفة عيش", purchase_place_text: null });
      }
      if (url.endsWith("/rpc/record_purchase_shop")) {
        sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return json({ id: "shop-new", name: "مخبز الأمانة", created: true });
      }
      throw new Error(`unexpected ${url}`);
    });
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    const created = await SELF.fetch(`https://example.com/v1/courier/orders/${ORDER_ID}/shop`, {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "مخبز الأمانة", lat: 30.52, lng: 31.34 }),
    });
    expect(created.status).toBe(201);
    expect(sent).toEqual({
      p_order_id: ORDER_ID, p_shop_id: null, p_name: "مخبز الأمانة", p_category: "bakery", p_kind: "bakery", p_lat: 30.52, p_lng: 31.34,
    });

    const both = await SELF.fetch(`https://example.com/v1/courier/orders/${ORDER_ID}/shop`, {
      method: "POST",
      headers,
      body: JSON.stringify({ shop_id: ORDER_ID, name: "x", lat: 30.52, lng: 31.34 }),
    });
    expect(both.status).toBe(400);
  });

  it("GET /v1/courier/current swaps the raw face for a signed photo link and a first name", async () => {
    const { jwk, token } = await identity(crypto.randomUUID());
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) return json({ keys: [jwk] });
      if (url.includes("/rest/v1/courier_current_offer")) {
        return json([
          {
            id: ORDER_ID,
            customer_face: { avatar_path: "avatars/u/a.jpg", picture_url: "https://lh3.googleusercontent.com/x", first_name: "أحمد" },
          },
        ]);
      }
      if (url.includes("/rest/v1/courier_current_order")) return json([]);
      if (url.endsWith("/storage/v1/object/sign/avatars")) {
        return json([{ path: "avatars/u/a.jpg", signedURL: "/object/sign/avatars/avatars/u/a.jpg?token=t", error: null }]);
      }
      throw new Error(`unexpected ${url}`);
    });
    const res = await SELF.fetch("https://example.com/v1/courier/current", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { offer: Record<string, unknown>; order: unknown };
    expect(body.offer.customer_face).toBeUndefined();
    expect(body.offer.customer_photo_url).toBe(
      "https://supabase.test/storage/v1/object/sign/avatars/avatars/u/a.jpg?token=t",
    );
    expect(body.offer.customer_first_name).toBe("أحمد");
    expect(body.order).toBeNull();
  });

  it("POST /v1/me/avatar/upload hands out avatars/<user>/<uuid>.jpg and refuses big or odd files", async () => {
    const user = crypto.randomUUID();
    const { jwk, token } = await identity(user);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) return json({ keys: [jwk] });
      if (url.includes("/storage/v1/object/upload/sign/avatars/")) return json({ url: "/object/upload/sign/avatars/x?token=u" });
      throw new Error(`unexpected ${url}`);
    });
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    const ok = await SELF.fetch("https://example.com/v1/me/avatar/upload", {
      method: "POST",
      headers,
      body: JSON.stringify({ content_type: "image/jpeg", size_bytes: 60_000 }),
    });
    expect(ok.status).toBe(200);
    const slot = (await ok.json()) as { path: string; upload_url: string };
    expect(slot.path).toMatch(new RegExp(`^avatars/${user}/[0-9a-f-]{36}\\.jpg$`));
    expect(slot.upload_url).toContain("https://supabase.test/storage/v1/object/upload/sign/");

    for (const body of [
      { content_type: "image/jpeg", size_bytes: 5_000_000 },
      { content_type: "image/gif", size_bytes: 1000 },
    ]) {
      const bad = await SELF.fetch("https://example.com/v1/me/avatar/upload", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
      expect(bad.status).toBe(400);
    }
  });

  it("GET /v1/me/avatar shows the person what couriers see: their upload, else their Google picture, else none", async () => {
    const { jwk, token } = await identity(crypto.randomUUID());
    let face: Record<string, unknown> = { avatar_path: "avatars/u/a.jpg", picture_url: "https://lh3.googleusercontent.com/x" };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/.well-known/jwks.json")) return json({ keys: [jwk] });
      if (url.endsWith("/rest/v1/rpc/my_face")) return json(face);
      if (url.endsWith("/storage/v1/object/sign/avatars")) {
        return json([{ path: "avatars/u/a.jpg", signedURL: "/object/sign/avatars/avatars/u/a.jpg?token=t", error: null }]);
      }
      throw new Error(`unexpected ${url}`);
    });
    const read = async () => {
      const res = await SELF.fetch("https://example.com/v1/me/avatar", { headers: { Authorization: `Bearer ${token}` } });
      expect(res.status).toBe(200);
      return (await res.json()) as { avatar_url: string | null; source: string };
    };
    expect(await read()).toEqual({
      avatar_url: "https://supabase.test/storage/v1/object/sign/avatars/avatars/u/a.jpg?token=t",
      source: "uploaded",
    });
    face = { avatar_path: null, picture_url: "https://lh3.googleusercontent.com/x" };
    expect(await read()).toEqual({ avatar_url: "https://lh3.googleusercontent.com/x", source: "google" });
    face = { avatar_path: null, picture_url: null };
    expect(await read()).toEqual({ avatar_url: null, source: "none" });
  });
});
