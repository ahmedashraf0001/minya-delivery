import { SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";

async function sign(body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("test-app-secret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  return "sha256=" + Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

function message(from: string, text: string): string {
  return JSON.stringify({ entry: [{ changes: [{ value: { messages: [{ from, type: "text", text: { body: text } }] } }] }] });
}

describe("WhatsApp phone check", () => {
  afterEach(() => vi.restoreAllMocks());

  it("answers Meta's subscription check only with the right token", async () => {
    const ok = await SELF.fetch("https://example.com/v1/hooks/whatsapp?hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=42");
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("42");
    const privacy = await SELF.fetch("https://example.com/privacy");
    expect(privacy.status).toBe(200);
    const bad = await SELF.fetch("https://example.com/v1/hooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42");
    expect(bad.status).toBe(403);
  });

  it("refuses unsigned messages and confirms signed ones through the service key", async () => {
    const calls: { fn: string; auth: string | null; body: unknown }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const m = /\/rest\/v1\/rpc\/(\w+)/.exec(String(input));
      if (m) {
        calls.push({ fn: m[1] ?? "", auth: new Headers(init?.headers).get("Authorization"), body: JSON.parse(String(init?.body)) });
        return new Response(JSON.stringify({ matched: true }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("not found", { status: 404 });
    });

    const body = message("201099998888", "كود التأكيد 123456");
    const unsigned = await SELF.fetch("https://example.com/v1/hooks/whatsapp", { method: "POST", body });
    expect(unsigned.status).toBe(401);
    const forged = await SELF.fetch("https://example.com/v1/hooks/whatsapp", {
      method: "POST",
      body,
      headers: { "X-Hub-Signature-256": await sign(body + "x") },
    });
    expect(forged.status).toBe(401);
    expect(calls).toHaveLength(0);

    const ok = await SELF.fetch("https://example.com/v1/hooks/whatsapp", {
      method: "POST",
      body,
      headers: { "X-Hub-Signature-256": await sign(body) },
    });
    expect(ok.status).toBe(200);
    expect(calls).toEqual([
      { fn: "confirm_phone_check", auth: "Bearer test-service-role-key", body: { p_from: "201099998888", p_text: "كود التأكيد 123456" } },
    ]);

    const arabicDigitsBody = message("201099998888", "كود التأكيد ١٢٣٤٥٦");
    const okArabic = await SELF.fetch("https://example.com/v1/hooks/whatsapp", {
      method: "POST",
      body: arabicDigitsBody,
      headers: { "X-Hub-Signature-256": await sign(arabicDigitsBody) },
    });
    expect(okArabic.status).toBe(200);
    expect(calls[1]).toEqual({
      fn: "confirm_phone_check",
      auth: "Bearer test-service-role-key",
      body: { p_from: "201099998888", p_text: "كود التأكيد 123456" },
    });
  });
});
