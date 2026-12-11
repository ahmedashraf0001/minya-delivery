import type {
  OrderPhotoKind,
  OrderPhotoRef,
  OrderPhotoStorage,
  SignedPhotoUrl,
  SignedUploadUrl,
} from "../application/ports.js";

const ORDER_PHOTOS_BUCKET = "order-photos";
const STORAGE_TIMEOUT_MS = 5_000;
const UPLOAD_SIGN_TTL_SECONDS = 7_200;
const DOWNLOAD_SIGN_TTL_SECONDS = 300;

function encodeObjectPath(objectPath: string): string {
  return objectPath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function resolveStorageUrl(storageBase: string, returnedPath: string): string {
  if (/^https?:\/\//i.test(returnedPath)) {
    return returnedPath;
  }
  const normalized = returnedPath.startsWith("/")
    ? returnedPath
    : `/${returnedPath}`;
  return `${storageBase}${normalized}`;
}

export class SupabaseOrderPhotoStorage implements OrderPhotoStorage {
  private readonly storageBase: string;

  constructor(
    supabaseUrl: string,
    private readonly serviceRoleKey: string,
  ) {
    this.storageBase = `${supabaseUrl.replace(/\/+$/, "")}/storage/v1`;
  }

  async createSignedUploadUrl(path: string): Promise<SignedUploadUrl> {
    const resp = await fetch(
      `${this.storageBase}/object/upload/sign/${ORDER_PHOTOS_BUCKET}/${encodeObjectPath(path)}`,
      {
        method: "POST",
        headers: this.authHeaders(),
        signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      },
    );

    if (!resp.ok) {
      throw new Error(`storage_sign_upload_failed:${resp.status}`);
    }

    const body = (await resp.json()) as { url?: unknown };
    if (typeof body.url !== "string" || body.url.length === 0) {
      throw new Error("storage_sign_upload_invalid_response");
    }

    return {
      uploadUrl: resolveStorageUrl(this.storageBase, body.url),
      expiresAt: new Date(
        Date.now() + UPLOAD_SIGN_TTL_SECONDS * 1000,
      ).toISOString(),
    };
  }

  async createSignedDownloadUrls(
    photos: OrderPhotoRef[],
  ): Promise<SignedPhotoUrl[]> {
    if (photos.length === 0) {
      return [];
    }

    const paths = photos.map((p) => p.path);
    const kindByPath = new Map<string, OrderPhotoKind>(
      photos.map((p) => [p.path, p.kind]),
    );

    const resp = await fetch(
      `${this.storageBase}/object/sign/${ORDER_PHOTOS_BUCKET}`,
      {
        method: "POST",
        headers: {
          ...this.authHeaders(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          expiresIn: DOWNLOAD_SIGN_TTL_SECONDS,
          paths,
        }),
        signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      },
    );

    if (!resp.ok) {
      throw new Error(`storage_sign_download_failed:${resp.status}`);
    }

    const items = (await resp.json()) as Array<{
      error?: unknown;
      path?: unknown;
      signedURL?: unknown;
    }>;
    if (!Array.isArray(items)) {
      throw new Error("storage_sign_download_invalid_response");
    }

    const expiresAt = new Date(
      Date.now() + DOWNLOAD_SIGN_TTL_SECONDS * 1000,
    ).toISOString();

    const signed: SignedPhotoUrl[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (
        item &&
        item.error == null &&
        typeof item.signedURL === "string" &&
        item.signedURL.length > 0
      ) {
        const kind =
          (typeof item.path === "string" ? kindByPath.get(item.path) : undefined) ??
          photos[i]?.kind ??
          "request";
        signed.push({
          kind,
          url: resolveStorageUrl(this.storageBase, item.signedURL),
          expires_at: expiresAt,
        });
      }
    }
    return signed;
  }

  async objectExists(path: string): Promise<boolean> {
    const resp = await fetch(
      `${this.storageBase}/object/info/${ORDER_PHOTOS_BUCKET}/${encodeObjectPath(path)}`,
      {
        method: "GET",
        headers: this.authHeaders(),
        signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      },
    );

    if (resp.status === 200) {
      return true;
    }
    if (resp.status === 400 || resp.status === 404) {
      return false;
    }
    throw new Error(`storage_object_info_failed:${resp.status}`);
  }

  async deleteObjects(paths: string[]): Promise<number> {
    if (paths.length === 0) {
      return 0;
    }

    const resp = await fetch(
      `${this.storageBase}/object/${ORDER_PHOTOS_BUCKET}`,
      {
        method: "DELETE",
        headers: {
          ...this.authHeaders(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prefixes: paths }),
        signal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      },
    );

    if (!resp.ok) {
      throw new Error(`storage_delete_failed:${resp.status}`);
    }

    const deleted = (await resp.json()) as unknown;
    return Array.isArray(deleted) ? deleted.length : paths.length;
  }

  private authHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.serviceRoleKey}`,
      apikey: this.serviceRoleKey,
      Accept: "application/json",
    };
  }
}
