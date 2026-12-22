import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPublicVariant, getReporterFeed } from "./editorial-public.server";

const dropId = "66100000-0000-4000-8000-100000000001";
const sample = {
  id: "66100000-0000-4000-8000-100000000002",
  drop_id: dropId,
  pundit_id: "zen",
  published_at: "2026-11-21T04:30:00Z",
  audio_url: "https://example.invalid/show.mp3",
  audio_bytes: 92000,
  audio_duration_sec: 180,
  thesis: { selectedClaimIds: [] },
  daily_drops: {
    id: dropId,
    coverage_date: "2026-11-20",
    status: "published",
    published_at: "2026-11-21T04:30:00Z",
  },
};
const request = vi.fn<typeof fetch>();
describe("edition links and podcast feed require their released parent", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-21T05:00:00Z"));
    vi.stubGlobal("fetch", request.mockReset());
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:3413");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "local-test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "local-service");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it("joins availability in one public query before reading any private evidence", async () => {
    request.mockResolvedValueOnce(Response.json([sample])).mockResolvedValueOnce(Response.json([]));
    const edition = await getPublicVariant(dropId, "zen");
    expect(edition).toMatchObject({
      coverageDate: "2026-11-20",
      variant: { id: sample.id },
      proofCards: [],
    });
    expect(edition?.variant).not.toHaveProperty("daily_drops");
    const url = new URL(String(request.mock.calls[0][0]));
    expect(url.searchParams.get("select")).toContain("daily_drops!inner(");
    expect(url.searchParams.get("daily_drops.status")).toBe("eq.published");
    expect(url.searchParams.get("daily_drops.coverage_date")).toBe("lte.2026-11-20");
    expect(url.searchParams.get("daily_drops.published_at")).toBe("lte.2026-11-21T05:00:00.000Z");
    expect(request.mock.calls[1][0]).toContain("evidence_packs?");
  });
  it.each([
    { daily_drops: null },
    { daily_drops: { ...sample.daily_drops, published_at: "2026-11-19T00:00:00Z" } },
    { published_at: "2026-11-19T23:59:59Z" },
    { daily_drops: { ...sample.daily_drops, status: "off_day" } },
    { daily_drops: { ...sample.daily_drops, status: "building" } },
    { daily_drops: { ...sample.daily_drops, coverage_date: "2026-11-21" } },
    { daily_drops: { ...sample.daily_drops, published_at: "2026-12-01T00:00:00Z" } },
    { daily_drops: { ...sample.daily_drops, id: "another" } },
    { drop_id: "another" },
    { pundit_id: "romantic" },
    { audio_url: "__fixture_audio__" },
    { published_at: "2026-12-22T08:00:01Z" },
  ])("refuses an incomplete or mismatched parent and child %j", async (change) => {
    request.mockResolvedValueOnce(Response.json([{ ...sample, ...change }]));
    expect(await getPublicVariant(dropId, "zen")).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("never derives the coverage day from the release time", async () => {
    request.mockResolvedValueOnce(Response.json([]));
    expect(await getPublicVariant(dropId, "zen")).toBeNull();
  });
  it("applies parent eligibility to RSS and rejects unplayable enclosures", async () => {
    request.mockResolvedValueOnce(
      Response.json([
        sample,
        { ...sample, published_at: "2030-04-21T04:22:00Z" },
        { ...sample, audio_bytes: 0 },
        { ...sample, published_at: "2026-11-19T23:59:59Z" },
        { ...sample, daily_drops: { ...sample.daily_drops, published_at: "2026-11-19T23:59:59Z" } },
        { ...sample, daily_drops: null },
      ]),
    );
    expect(await getReporterFeed(120)).toEqual([sample]);
    const url = new URL(String(request.mock.calls[0][0]));
    expect(url.searchParams.get("limit")).toBe("100");
    expect(url.searchParams.get("daily_drops.status")).toBe("eq.published");
    expect(url.searchParams.get("daily_drops.coverage_date")).toBe("lte.2026-11-20");
  });
});

it("distinguishes a valid empty podcast feed from a failed read", async () => {
  const { Route } = await import("@/routes/api/public/feed[.]rss");
  const route = Route.options as unknown as {
    server: { handlers: { GET: () => Promise<Response> } };
  };
  vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:3413");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "local-test");
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(new Response("backend detail", { status: 503 })),
  );
  const warn = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const empty = await route.server.handlers.GET();
    expect(empty.status).toBe(200);
    expect(await empty.text()).toContain("<channel>");
    const failed = await route.server.handlers.GET();
    expect(failed.status).toBe(503);
    expect(failed.headers.get("Cache-Control")).toContain("no-store");
    expect(failed.headers.get("Retry-After")).toBe("60");
    expect(await failed.text()).not.toContain("backend detail");
    expect(warn).toHaveBeenCalledTimes(1);
  } finally {
    warn.mockRestore();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
