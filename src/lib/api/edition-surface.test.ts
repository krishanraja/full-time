import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPublicToday, getPublicVariant, getReporterFeed } from "./editorial-public.server";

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
  const pack = {
    id: "verified",
    drop_id: dropId,
    match_id: "home",
    match: { id: "home", league_id: "af_39" },
    facts: [],
    derivations: [],
  };
  it.each([
    [{ ...pack, match: null }],
    [{ ...pack, match: { id: "home", league_id: "af_140" } }],
    [pack, { ...pack, id: "other", match_id: "other", match: { ...pack.match, id: "other" } }],
  ])("omits an ambiguous or out-of-scope edition on both surfaces (%#)", async (...records) => {
    const respond = () =>
      request
        .mockResolvedValueOnce(Response.json([sample]))
        .mockResolvedValueOnce(Response.json(records));
    respond();
    expect(await getPublicVariant(dropId, "zen")).toBeNull();
    respond();
    expect(await getReporterFeed()).toEqual([]);
  });
  it("does not rely on a calendar fallback for an older share when proof is unavailable", async () => {
    request
      .mockResolvedValueOnce(
        Response.json([
          { ...sample, daily_drops: { ...sample.daily_drops, coverage_date: "2026-08-31" } },
        ]),
      )
      .mockResolvedValueOnce(Response.json([]));
    expect(await getPublicVariant(dropId, "zen")).toBeNull();
  });
  it("reports a failed historical league check as unavailable, never as a withdrawal", async () => {
    request
      .mockResolvedValueOnce(
        Response.json([
          { ...sample, daily_drops: { ...sample.daily_drops, coverage_date: "2026-08-18" } },
        ]),
      )
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(getPublicVariant(dropId, "zen")).rejects.toThrow();
  });
  it("keeps a verified historical match after repairs to the same fixture", async () => {
    request
      .mockResolvedValueOnce(
        Response.json([
          { ...sample, daily_drops: { ...sample.daily_drops, coverage_date: "2026-08-18" } },
        ]),
      )
      .mockResolvedValueOnce(Response.json([pack, { ...pack, id: "earlier" }]));
    expect(await getPublicVariant(dropId, "zen")).toMatchObject({
      matchId: "home",
      coverageDate: "2026-08-18",
    });
  });
  it("does not silently replace the last good feed with an empty catalogue on a league outage", async () => {
    request
      .mockResolvedValueOnce(Response.json([sample]))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(getReporterFeed()).rejects.toThrow();
  });
  it("does not send a substitute edition when a valid shared match is missing", async () => {
    const absent = "aaaa0000-0000-4000-8000-100000000003";
    request.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/daily_drops")) {
        return Response.json(url.searchParams.has("id") ? [] : [sample.daily_drops]);
      }
      if (url.pathname.endsWith("/pundit_variants")) return Response.json([sample]);
      if (url.pathname.endsWith("/evidence_packs")) return Response.json([pack]);
      throw new Error("Unexpected query");
    });
    expect(await getPublicToday("zen", absent)).toMatchObject({
      matches: [{ dropId }],
      variant: null,
      latest: null,
      fixture: null,
      proofCards: [],
    });
    expect(request.mock.calls.some(([url]) => String(url).includes("daily_drops!inner"))).toBe(
      false,
    );
  });

  it("rejects a different match returned between the list and the selected show", async () => {
    request.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/daily_drops")) return Response.json([sample.daily_drops]);
      if (url.pathname.endsWith("/pundit_variants")) return Response.json([sample]);
      if (url.pathname.endsWith("/evidence_packs")) {
        const row = url.searchParams.get("drop_id")?.startsWith("in.")
          ? pack
          : { ...pack, match_id: "second", match: { ...pack.match, id: "second" } };
        return Response.json([row]);
      }
      throw new Error("Unexpected query");
    });
    await expect(getPublicToday("zen")).rejects.toThrow(/published match changed/);
  });
  it("withholds the match even when the separate claim lookup fails", async () => {
    request
      .mockResolvedValueOnce(Response.json([{ ...sample, thesis: { selectedClaimIds: [dropId] } }]))
      .mockResolvedValueOnce(
        Response.json([{ ...pack, match: { ...pack.match, league_id: "af_2" } }]),
      )
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await getPublicVariant(dropId, "zen")).toBeNull();
      expect(log).toHaveBeenCalledWith(expect.stringContaining("public_claims_unavailable"));
    } finally {
      log.mockRestore();
    }
  });
  it("keeps the exact recorded score during a claim outage and omits the internal pack ID", async () => {
    const reviewed = "77200000-0000-4000-8000-100000000003";
    const edition = {
      ...sample,
      daily_drops: { ...sample.daily_drops, review_pack_id: reviewed },
      thesis: { selectedClaimIds: [dropId] },
    };
    const facts = (value: number) => [
      { id: "match.home_team", value: "North Town" },
      { id: "match.away_team", value: "South City" },
      { id: "match.home_score", value },
      { id: "match.away_score", value: 0 },
    ];
    const repair = { ...pack, facts: facts(7) };
    const read = (packs: unknown[]) =>
      request
        .mockResolvedValueOnce(Response.json([edition]))
        .mockResolvedValueOnce(Response.json(packs))
        .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      read([repair, { ...pack, id: reviewed, facts: facts(1) }]);
      const result = await getPublicVariant(dropId, "zen");
      expect(result?.fixture?.homeScore).toBe(1);
      expect(result?.proofCards).toEqual([]);
      expect(JSON.stringify(result)).not.toContain(reviewed);
      expect(request.mock.calls[1][0]).toContain(`&id=eq.${reviewed}&`);
      read([repair]);
      expect(await getPublicVariant(dropId, "zen")).toBeNull();
    } finally {
      log.mockRestore();
    }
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
    request.mockResolvedValueOnce(Response.json([pack]));
    expect(await getReporterFeed(120)).toEqual([sample]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0]).toContain("match:matches(");
    const url = new URL(String(request.mock.calls[0][0]));
    expect(url.searchParams.get("limit")).toBe("100");
    expect(url.searchParams.get("order")).toBe(
      "daily_drops(coverage_date).desc,published_at.desc,id.desc",
    );
    expect(url.searchParams.get("select")).not.toMatch(
      /display_script|transcript|performance_plan|thesis/,
    );
    expect(url.searchParams.get("daily_drops.status")).toBe("eq.published");
    expect(url.searchParams.get("daily_drops.coverage_date")).toBe("lte.2026-11-20");
  });
});

it("distinguishes a valid empty podcast feed from a failed read", async () => {
  const { Route } = await import("@/routes/api/public/feed[.]rss");
  const route = Route.options as unknown as {
    server: { handlers: { GET: (args: { request: Request }) => Promise<Response> } };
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
    const args = { request: new Request("http://127.0.0.1:3414/api/public/feed.rss") };
    const empty = await route.server.handlers.GET(args);
    expect(empty.status).toBe(200);
    expect(await empty.text()).toContain("<channel>");
    const failed = await route.server.handlers.GET(args);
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
