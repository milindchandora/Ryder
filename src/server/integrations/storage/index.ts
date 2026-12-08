/**
 * Photo storage behind one small interface (§15: Cloudflare R2 / S3 in production).
 * Development uses a local folder (.data/uploads, git-ignored).
 * TODO(Phase 8): add the R2 provider before going live; the local provider refuses to run in production.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export interface PhotoStorage {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}

/** Keys look like vehicles/<uuid>/<uuid>.jpg — anything else is refused (no path tricks). */
const KEY_RE = /^vehicles\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/;

export function isValidStorageKey(key: string): boolean {
  return KEY_RE.test(key);
}

export const CONTENT_TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;
export type ImageExt = keyof typeof CONTENT_TYPES;

/** Detect the image type from the file's first bytes (never trust the file name or browser type). */
export function detectImageExt(bytes: Uint8Array): ImageExt | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  return null;
}

function localStorage(root: string): PhotoStorage {
  const fileFor = (key: string) => {
    if (!isValidStorageKey(key)) throw new Error("Invalid storage key");
    return path.join(root, ...key.split("/"));
  };
  return {
    async put(key, bytes) {
      const file = fileFor(key);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, bytes);
    },
    async get(key) {
      try {
        return new Uint8Array(await readFile(fileFor(key)));
      } catch {
        return null;
      }
    },
    async delete(key) {
      await rm(fileFor(key), { force: true });
    },
  };
}

let instance: PhotoStorage | undefined;

export function getPhotoStorage(): PhotoStorage {
  if (instance) return instance;
  const provider = process.env.STORAGE_PROVIDER ?? "local";
  if (provider !== "local") throw new Error(`Unknown STORAGE_PROVIDER: ${provider}`);
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_LOCAL_STORAGE !== "1") {
    throw new Error("Local photo storage is for development only. Configure R2 before going live.");
  }
  instance = localStorage(path.join(process.cwd(), ".data", "uploads"));
  return instance;
}

export function photoUrl(storageKey: string): string {
  return `/api/photos/${storageKey}`;
}
