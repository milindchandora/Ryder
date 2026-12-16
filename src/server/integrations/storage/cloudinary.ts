/**
 * Cloudinary photo storage (D-74). Photos keep RYDER's own keys (vehicles/<uuid>/<uuid>.jpg); on Cloudinary each is
 * stored under the public id "ryder/vehicles/<uuid>/<uuid>". Uploads and deletes are signed with the API secret
 * (server only); viewing is public, from Cloudinary's servers, in the size each screen needs.
 * Plain web requests, no SDK: only upload, destroy and the delivery URL are used.
 */
import { createHash } from "node:crypto";
import type { PhotoStorage } from "./index";

export type CloudinaryConfig = { cloudName: string; apiKey: string; apiSecret: string };

/** RYDER key → Cloudinary public id (no extension; Cloudinary keeps the format itself). */
export function publicIdFor(key: string): string {
  return `ryder/${key.replace(/\.(jpg|png|webp)$/, "")}`;
}

/**
 * Cloudinary's signature: the parameters sorted by name as a=b&c=d, the API secret appended, SHA-1 in hex.
 * (file, api_key, resource_type and cloud_name are never signed.)
 */
export function cloudinarySignature(params: Record<string, string | number>, apiSecret: string): string {
  const toSign = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return createHash("sha1").update(toSign + apiSecret).digest("hex");
}

/** Sizes RYDER shows: cards in lists, and the vehicle page's own photos. Format and quality chosen per phone. */
export const PHOTO_WIDTH = { card: 480, full: 1200 } as const;
export type PhotoSize = keyof typeof PHOTO_WIDTH;

export function cloudinaryUrl(cloudName: string, key: string, size: PhotoSize): string {
  return `https://res.cloudinary.com/${cloudName}/image/upload/f_auto,q_auto,c_limit,w_${PHOTO_WIDTH[size]}/${publicIdFor(key)}`;
}

export function cloudinaryStorage(cfg: CloudinaryConfig, fetchImpl: typeof fetch = fetch): PhotoStorage {
  const api = (action: "upload" | "destroy") => `https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/${action}`;
  async function signedPost(action: "upload" | "destroy", params: Record<string, string | number>, file?: Uint8Array) {
    const form = new FormData();
    for (const [k, v] of Object.entries(params)) form.set(k, String(v));
    form.set("api_key", cfg.apiKey);
    form.set("signature", cloudinarySignature(params, cfg.apiSecret));
    if (file) form.set("file", new Blob([file.slice()]));
    const res = await fetchImpl(api(action), { method: "POST", body: form });
    // Never put the response body in the error: keep it short and free of anything secret.
    if (!res.ok) throw new Error(`Cloudinary ${action} failed (HTTP ${res.status})`);
    return (await res.json()) as { result?: string };
  }
  const now = () => Math.floor(Date.now() / 1000);
  return {
    async put(key, bytes) {
      await signedPost("upload", { public_id: publicIdFor(key), timestamp: now(), overwrite: "true" }, bytes);
    },
    async get(key) {
      // The original as uploaded (used when "Add another like this" copies a vehicle's photos).
      const res = await fetchImpl(`https://res.cloudinary.com/${cfg.cloudName}/image/upload/${publicIdFor(key)}.${key.slice(key.lastIndexOf(".") + 1)}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Cloudinary read failed (HTTP ${res.status})`);
      return new Uint8Array(await res.arrayBuffer());
    },
    async delete(key) {
      // "invalidate" also clears the cached copies, so a removed photo stops showing.
      await signedPost("destroy", { public_id: publicIdFor(key), timestamp: now(), invalidate: "true" });
    },
  };
}
