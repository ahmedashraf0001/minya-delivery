import type { OrderPhotoSigner } from "../application/reports.js";

const BUCKET = "order-photos";
const TIMEOUT_MS = 5_000;
const SIGN_TTL_SECONDS = 3600;

/** The private `order-photos` bucket, reached with the service key. Links last one hour. */
export class SupabaseOrderPhotoSigner implements OrderPhotoSigner {
  private readonly base: string;

  constructor(
    supabaseUrl: string,
    private readonly serviceRoleKey: string,
  ) {
    this.base = `${supabaseUrl.replace(/\/+$/, "")}/storage/v1`;
  }

  private absolute(returned: string): string {
    if (/^https?:\/\//i.test(returned)) return returned;
    return `${this.base}${returned.startsWith("/") ? returned : `/${returned}`}`;
  }

  async signedUrls(paths: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const unique = [...new Set(paths)];
    if (unique.length === 0) return out;
    const resp = await fetch(`${this.base}/object/sign/${BUCKET}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.serviceRoleKey}`,
        apikey: this.serviceRoleKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ expiresIn: SIGN_TTL_SECONDS, paths: unique }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`order_photo_sign_failed:${resp.status}`);
    const items = (await resp.json()) as { path?: unknown; signedURL?: unknown; error?: unknown }[];
    if (!Array.isArray(items)) return out;
    items.forEach((item, i) => {
      const path = typeof item?.path === "string" ? item.path : unique[i];
      if (path && item?.error == null && typeof item?.signedURL === "string" && item.signedURL) {
        out.set(path, this.absolute(item.signedURL));
      }
    });
    return out;
  }
}
