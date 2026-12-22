import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mediaAddress } from "@/lib/pundit/asset-storage.server";
import { sha256Hex } from "@/lib/pundit/hash";
import { releasedMedia } from "./released-media.server";

const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/lib/pundit/service-rest.server", () => ({ serviceRest: read }));
const id = "2ff64db6-1f3e-4624-b6cd-e2484ab382ed";
const bytes = new Uint8Array([73, 68, 51, 1, 2, 3, 4, 5, 6, 7]);
const file = (await sha256Hex(bytes)) + ".mp3";
const address = mediaAddress(id, "zen", file);
const request = (range?: string, method = "GET", name = file) =>
  releasedMedia(
    new Request(address.url, {
      method,
      headers: { authorization: "Bearer visitor", ...(range ? { range } : {}) },
    }),
    { id, pundit: "zen", file: name },
  );
const day = {
  published_at: "2026-01-02T06:00:00Z",
  coverage_date: "2026-01-01",
  editorial_revision: "test",
};
const record = {
  audio_url: address.url,
  audio_storage_path: address.path,
  audio_bytes: bytes.length,
  audio_duration_sec: 150,
  published_at: day.published_at,
  editorial_revision: "test",
  daily_drops: day,
  audio_quality: { passed: true, revision: "test" },
};
const store = vi.fn();
beforeEach(() => {
  vi.stubEnv("FT_REVIEW_BUCKET", "ft-review");
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:3428");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-03T06:00:00Z"));
  vi.stubGlobal("fetch", store);
  read.mockReset().mockResolvedValue([record]);
  store
    .mockReset()
    .mockImplementation(
      async () =>
        new Response(bytes, {
          headers: { "content-length": "10", "content-type": "audio/mpeg", "x-private": "secret" },
        }),
    );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(
  [
    [],
    [{ ...record, daily_drops: null }],
    [{ ...record, daily_drops: { ...day, published_at: "2099-03-10T12:00:00Z" } }],
    [{ ...record, daily_drops: { ...day, coverage_date: "2026-01-03" } }],
    [{ ...record, published_at: "2099-01-01T00:00:00Z" }],
    [{ ...record, editorial_revision: "another" }],
    [{ ...record, audio_quality: { passed: false } }],
    [{ ...record, audio_storage_path: "unrelated" }],
    [{ ...record, audio_url: "https://example.invalid/file.mp3" }],
  ].map((rows) => ({ rows })),
)("withholds an unavailable or mismatched edition %#", async ({ rows }) => {
  read.mockResolvedValueOnce(rows);
  const result = await request("bytes=0-3");
  expect(result.status).toBe(404);
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(read.mock.calls[0][0]).toContain("status=eq.published&daily_drops.status=eq.published");
  expect(store).not.toHaveBeenCalled();
});
it.each([
  ["0-1", 0, 2],
  ["2-4", 2, 5],
  ["5-", 5, 10],
  ["-3", 7, 10],
  ["8-52", 8, 10],
] as const)("serves range %s even when storage ignores it", async (raw, start, end) => {
  const response = await request("bytes=" + raw);
  expect(response.status).toBe(206);
  expect(response.headers.get("content-range")).toBe(`bytes ${start}-${end - 1}/10`);
  expect(response.headers.has("x-private")).toBe(false);
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes.slice(start, end));
  const [url, init] = store.mock.calls[0];
  expect(String(url)).toBe("http://127.0.0.1:3428/storage/v1/object/ft-review/" + address.path);
  expect(new Headers(init.headers).get("authorization")).toBe("Bearer fixture");
  expect(init.redirect).toBe("error");
});
it.each(["1-2,5-9", "10-", "-0", "4-1", "--", "-", "0-9007199254740992"])(
  "rejects range %s",
  async (raw) => {
    const response = await request("bytes=" + raw);
    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe("bytes */10");
    expect(store).not.toHaveBeenCalled();
  },
);
it("answers HEAD without an object request and rejects wrong bytes or a wrong partial response", async () => {
  const head = await request(undefined, "HEAD");
  expect(head.status).toBe(200);
  expect(head.headers.get("content-length")).toBe("10");
  expect(store).not.toHaveBeenCalled();
  store.mockResolvedValueOnce(
    new Response(new Uint8Array(10), {
      headers: { "content-length": "10", "content-type": "audio/mpeg" },
    }),
  );
  expect((await request()).status).toBe(502);
  store.mockResolvedValueOnce(
    new Response(bytes.slice(1, 5), {
      status: 206,
      headers: {
        "content-range": "bytes 1-4/10",
        "content-length": "4",
        "content-type": "audio/mpeg",
      },
    }),
  );
  expect((await request("bytes=0-3")).status).toBe(502);
  expect((await request()).status).toBe(200);
});
