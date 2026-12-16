import { describe, expect, it } from "vitest";
import { cloudinarySignature, cloudinaryStorage, cloudinaryUrl, publicIdFor } from "@/server/integrations/storage/cloudinary";

const KEY = "vehicles/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222.jpg";
const cfg = { cloudName: "demo-cloud", apiKey: "123", apiSecret: "test-secret" };

describe("Cloudinary photo storage (D-74)", () => {
  it("signs exactly like Cloudinary's own documented example", () => {
    // From Cloudinary's "Generating authentication signatures" guide.
    expect(
      cloudinarySignature({ eager: "w_400,h_300,c_pad|w_260,h_200,c_crop", public_id: "sample_image", timestamp: 1315060510 }, "abcd"),
    ).toBe("bfd09f95f331f558cbd1320e67aa8d488770583e");
  });

  it("keeps RYDER's keys, without the extension, under ryder/; lists get small copies, the vehicle page bigger ones", () => {
    expect(publicIdFor(KEY)).toBe("ryder/vehicles/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222");
    expect(cloudinaryUrl("demo-cloud", KEY, "card")).toBe(
      "https://res.cloudinary.com/demo-cloud/image/upload/f_auto,q_auto,c_limit,w_480/ryder/vehicles/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222",
    );
    expect(cloudinaryUrl("demo-cloud", KEY, "full")).toContain(",w_1200/");
  });

  it("uploads and deletes with a signed request; the secret itself is never sent", async () => {
    const calls: { url: string; form: FormData }[] = [];
    const fakeFetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url, form: init?.body as FormData });
      return new Response(JSON.stringify({ result: "ok" }), { status: 200 });
    }) as typeof fetch;
    const s = cloudinaryStorage(cfg, fakeFetch);
    await s.put(KEY, new Uint8Array([0xff, 0xd8, 0xff]));
    await s.delete(KEY);

    expect(calls.map((c) => c.url)).toEqual([
      "https://api.cloudinary.com/v1_1/demo-cloud/image/upload",
      "https://api.cloudinary.com/v1_1/demo-cloud/image/destroy",
    ]);
    const up = calls[0].form;
    expect(up.get("public_id")).toBe(publicIdFor(KEY));
    expect(up.get("api_key")).toBe("123");
    expect(up.get("file")).toBeInstanceOf(Blob);
    const signed = { overwrite: "true", public_id: publicIdFor(KEY), timestamp: Number(up.get("timestamp")) };
    expect(up.get("signature")).toBe(cloudinarySignature(signed, "test-secret"));
    expect(calls[1].form.get("invalidate")).toBe("true");
    for (const c of calls) for (const [, v] of c.form) expect(String(v)).not.toContain("test-secret");
  });

  it("a failed upload throws a short error without Cloudinary's reply; a missing photo reads as null", async () => {
    const failing = (async () => new Response("secret details here", { status: 401 })) as unknown as typeof fetch;
    await expect(cloudinaryStorage(cfg, failing).put(KEY, new Uint8Array([1]))).rejects.toThrow(/^Cloudinary upload failed \(HTTP 401\)$/);
    const missing = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
    expect(await cloudinaryStorage(cfg, missing).get(KEY)).toBeNull();
  });
});
