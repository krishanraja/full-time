import { beforeEach, afterEach, it, expect, vi } from "vitest";
import { assertPrivateStaging, storeVariantAssets } from "./asset-storage.server";
const legacy = vi.hoisted(() => vi.fn(async () => ({ error: null })));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    storage: {
      from: (bucket: string) => ({
        upload: legacy,
        getPublicUrl: (path: string) => ({
          data: { publicUrl: "https://example.invalid/" + bucket + "/" + path },
        }),
      }),
    },
  },
}));
const asset = {
  dropId: "acd81ce7-c540-4a46-b42b-e042a58efa12",
  punditId: "zen" as const,
  audio: new Uint8Array([73, 68, 51, 1]),
  shareImage: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 3]),
};
const bucket = "ft-review";
beforeEach(() => {
  legacy.mockClear();
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:3428");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service");
  vi.stubEnv("FT_REVIEW_BUCKET", bucket);
  vi.stubEnv("APP_URL", "https://fulltime.fm");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ id: bucket, name: bucket, public: true })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each(["", "episodes", "share", "bad/path", bucket])(
  "never writes to missing, public or unverified storage (%s)",
  async (name) => {
    vi.stubEnv("FT_REVIEW_BUCKET", name);
    await expect(storeVariantAssets(asset)).rejects.toThrow(/bucket|storage/i);
    expect(legacy).not.toHaveBeenCalled();
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(
      true,
    );
  },
);

it("uses the approved private bucket when no other is named", async () => {
  vi.stubEnv("FT_REVIEW_BUCKET", "");
  privateBucket();
  await expect(assertPrivateStaging()).resolves.toBeUndefined();
});

function privateBucket(tamper?: "corrupt" | "missing" | "type" | "size") {
  const objects = new Map<string, { bytes: Uint8Array; type: string }>();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit) => {
      expect(init.redirect).toBe("error");
      const url = new URL(input);
      expect(url.origin).toBe("http://127.0.0.1:3428");
      const headers = new Headers(init.headers);
      expect(headers.get("authorization")).toBe("Bearer test-service");
      if (url.pathname === "/storage/v1/bucket/" + bucket)
        return Response.json({ id: bucket, name: bucket, public: false });
      expect(url.pathname).toMatch(/^\/storage\/v1\/object\/ft-review\/pundits\//);
      const key = url.pathname;
      if (init.method === "POST") {
        expect(headers.get("x-upsert")).toBe("false");
        if (objects.has(key)) return new Response(null, { status: 409 });
        objects.set(key, {
          bytes: new Uint8Array(init.body as Uint8Array),
          type: headers.get("content-type")!,
        });
        return Response.json({});
      }
      const stored = objects.get(key);
      if (!stored || tamper === "missing") return new Response(null, { status: 404 });
      const copy = new Uint8Array(stored.bytes);
      if (tamper === "corrupt") copy[copy.length - 1]++;
      return new Response(copy, {
        headers: {
          "content-type": tamper === "type" ? "text/html" : stored.type,
          "content-length": String(tamper === "size" ? copy.length + 1 : copy.length),
        },
      });
    }),
  );
  return objects;
}

it("checks both private objects and retry conflicts without publishing or exposing the bucket", async () => {
  const files = privateBucket();
  const saved = await storeVariantAssets(asset);
  expect(await storeVariantAssets(asset)).toEqual(saved);
  expect(files.size).toBe(2);
  expect(saved.audioUrl).toMatch(
    /^https:\/\/fulltime\.fm\/api\/public\/media\/[a-f0-9-]{36}\/zen\/[a-f0-9]{64}\.mp3$/,
  );
  expect(saved.shareImageUrl).toMatch(/\/zen\/[a-f0-9]{64}\.png$/);
  expect(JSON.stringify(saved)).not.toContain(bucket);
  expect(vi.mocked(fetch)).toHaveBeenCalledTimes(10);
});
it.each(["corrupt", "missing", "type", "size"] as const)(
  "refuses a %s readback",
  async (reason) => {
    privateBucket(reason);
    await expect(storeVariantAssets(asset)).rejects.toThrow(/media/);
  },
);
it("rejects invalid identity or file types before any upload", async () => {
  await expect(storeVariantAssets({ ...asset, dropId: "../path" })).rejects.toThrow(/Invalid/);
  await expect(storeVariantAssets({ ...asset, shareImage: asset.audio })).rejects.toThrow(
    /Invalid/,
  );
  expect(fetch).not.toHaveBeenCalled();
});
