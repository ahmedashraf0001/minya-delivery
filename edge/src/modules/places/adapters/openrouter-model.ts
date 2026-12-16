import type { ShopModel } from "../application/places.js";

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
/** The free router picks any free model that is up; OPENROUTER_MODEL can name one instead. */
export const DEFAULT_OPENROUTER_MODEL = "openrouter/free";
const TIMEOUT_MS = 12_000;

/**
 * Free models on OpenRouter (50 requests a day per account, 1,000 after buying $10 of credit once).
 * Any failure gives null and the keyword picks answer instead.
 */
export class OpenRouterShopModel implements ShopModel {
  constructor(
    private readonly apiKey: string,
    private readonly model: string = DEFAULT_OPENROUTER_MODEL,
  ) {}

  async answer(system: string, user: string): Promise<string | null> {
    let resp: Response;
    try {
      resp = await fetch(ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          "X-Title": "Minya Delivery",
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.1,
          max_tokens: 400,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return null;
    }
    if (!resp.ok) {
      console.warn(JSON.stringify({ level: "warn", event: "shop_model_failed", status: resp.status }));
      return null;
    }
    try {
      const body = (await resp.json()) as { choices?: { message?: { content?: unknown } }[] };
      const content = body.choices?.[0]?.message?.content;
      return typeof content === "string" ? content : null;
    } catch {
      return null;
    }
  }
}
