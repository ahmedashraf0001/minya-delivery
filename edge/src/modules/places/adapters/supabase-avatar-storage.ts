import type { AvatarStorage } from "../application/places.js";

const BUCKET = "avatars";
const TIMEOUT_MS = 5_000;
const UPLOAD_SIGN_TTL_SECONDS = 600;
/** Long enough for the map to keep showing the photo through an order. */
const DOWNLOAD_SIGN_TTL_SECONDS = 6 * 3600;

function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

/** The private `avatars` bucket, reached with the service key. Paths include the bucket's own prefix folder. */
export class SupabaseAvatarStorage implements AvatarStorage {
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

  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.serviceRoleKey}`, apikey: this.serviceRoleKey };
  }

  async createSignedUploadUrl(path: string) {
    const resp = await fetch(`${this.base}/object/upload/sign/${BUCKET}/${encodePath(path)}`, {
      method: "POST",
      headers: this.headers(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`avatar_sign_upload_failed:${resp.status}`);
    const body = (await resp.json()) as { url?: unknown };
    if (typeof body.url !== "string" || !body.url) throw new Error("avatar_sign_upload_invalid_response");
    return {
      uploadUrl: this.absolute(body.url),
      expiresAt: new Date(Date.now() + UPLOAD_SIGN_TTL_SECONDS * 1000).toISOString(),
    };
  }

  async createSignedDownloadUrls(paths: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const unique = [...new Set(paths)];
    if (unique.length === 0) return out;
    const resp = await fetch(`${this.base}/object/sign/${BUCKET}`, {
      method: "POST",
      headers: { ...this.headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ expiresIn: DOWNLOAD_SIGN_TTL_SECONDS, paths: unique }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`avatar_sign_download_failed:${resp.status}`);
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

  async remove(path: string): Promise<void> {
    const resp = await fetch(`${this.base}/object/${BUCKET}`, {
      method: "DELETE",
      headers: { ...this.headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ prefixes: [path] }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`avatar_remove_failed:${resp.status}`);
  }
}
