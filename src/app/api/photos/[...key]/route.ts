import { CONTENT_TYPES, getPhotoStorage, isValidStorageKey, type ImageExt } from "@/server/integrations/storage";

/** Serves vehicle photos from local storage (development). Photos are public listing images. */
export async function GET(_req: Request, ctx: RouteContext<"/api/photos/[...key]">) {
  const key = (await ctx.params).key.join("/");
  if (!isValidStorageKey(key)) return new Response("Not found", { status: 404 });
  const bytes = await getPhotoStorage().get(key);
  if (!bytes) return new Response("Not found", { status: 404 });
  const ext = key.slice(key.lastIndexOf(".") + 1) as ImageExt;
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": CONTENT_TYPES[ext],
      // Keys are random and never reused, so the file behind a URL never changes.
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
