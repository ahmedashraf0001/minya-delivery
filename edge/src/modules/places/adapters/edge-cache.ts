import type { SuggestionCache } from "../application/places.js";
import type { ShopSuggestions } from "../domain/suggest.js";

const TTL_SECONDS = 6 * 3600;

/** The Worker's own cache: one model answer per request text and shop list, for six hours. */
export class EdgeSuggestionCache implements SuggestionCache {
  constructor(private readonly cache: Cache) {}

  private keyUrl(key: string): string {
    return `https://cache.minya.internal/shop-suggestions/${key}`;
  }

  async get(key: string): Promise<ShopSuggestions | null> {
    const hit = await this.cache.match(this.keyUrl(key));
    return hit ? ((await hit.json()) as ShopSuggestions) : null;
  }

  async put(key: string, value: ShopSuggestions): Promise<void> {
    await this.cache.put(
      this.keyUrl(key),
      new Response(JSON.stringify(value), {
        headers: { "Content-Type": "application/json", "Cache-Control": `max-age=${TTL_SECONDS}` },
      }),
    );
  }
}
