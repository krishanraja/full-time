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
  proof_ids: [],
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
    request
      .mockResolvedValueOnce(Response.json([sample]))
      .mockResolvedValueOnce(Response.json([sample]))
      .mockResolvedValueOnce(Response.json([]));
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
    expect(url.searchParams.get("select")).not.toMatch(/thesis|review_pack_id/);
    expect(new Headers(request.mock.calls[0][1]?.headers).get("apikey")).toBe("local-test");
    const pointer = new URL(String(request.mock.calls[1][0]));
    expect(pointer.searchParams.get("select")).toContain("proof_ids:thesis->selectedClaimIds");
    expect(pointer.searchParams.get("select")).not.toMatch(/audio_url|display_script|transcript/);
    expect(pointer.searchParams.get("daily_drops.status")).toBe("eq.published");
    expect(new Headers(request.mock.calls[1][1]?.headers).get("apikey")).toBe("local-service");
    expect(request.mock.calls[2][0]).toContain("evidence_packs?");
  });
  it("keeps the approved reading script without shipping worker text or extra columns", async () => {
    const marker = "Private fixture detail";
    const exposed = {
      ...sample,
      daily_drops: { ...sample.daily_drops, generation_cost_usd: marker },
      display_script: "The checked script.",
      thesis: { selectedClaimIds: [], rejectedClaimIds: [marker] },
      transcript: marker,
      performance_plan: [{ direction: marker }],
      spoken_script: marker,
      audio_storage_path: marker,
      proof_ids: [],
      review_pack_id: marker,
    };
    request
      .mockResolvedValueOnce(Response.json([exposed]))
      .mockResolvedValueOnce(Response.json([sample]))
      .mockResolvedValueOnce(Response.json([]));
    const edition = await getPublicVariant(dropId, "zen");
    expect.soft(edition?.variant).toMatchObject({
      display_script: "The checked script.",
      performance_plan: [],
      transcript: null,
      thesis: {},
    });
    expect.soft(JSON.stringify(edition)).not.toContain(marker);
    expect.soft(edition?.variant).not.toHaveProperty("proof_ids");
    const url = new URL(String(request.mock.calls[0][0]));
    const projection = url.searchParams.get("select");
    expect.soft(projection).not.toMatch(/transcript|performance_plan|spoken_script|,thesis,/);
    expect.soft(projection).not.toMatch(/thesis|review_pack_id/);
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
  it.each([
    { id: dropId },
    { drop_id: sample.id },
    { pundit_id: "gaffer" },
    { published_at: "2026-11-21T04:31:00Z" },
    { daily_drops: null },
    { daily_drops: { ...sample.daily_drops, id: sample.id } },
    { daily_drops: { ...sample.daily_drops, coverage_date: "2026-11-19" } },
    { daily_drops: { ...sample.daily_drops, published_at: "2026-11-21T04:31:00Z" } },
  ])("never attaches a different release's evidence to an edition (%#)", async (change) => {
    request
      .mockResolvedValueOnce(Response.json([sample]))
      .mockResolvedValueOnce(Response.json([{ ...sample, ...change }]));
    expect(await getPublicVariant(dropId, "zen")).toBeNull();
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("can degrade a new release on a proof outage but cannot use a privately readable recording", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      request
        .mockResolvedValueOnce(Response.json([sample]))
        .mockResolvedValueOnce(new Response("private detail", { status: 503 }));
      expect(await getPublicVariant(dropId, "zen")).toMatchObject({
        variant: { id: sample.id },
        proofCards: [],
        fixture: null,
      });
      expect(log).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(log.mock.calls)).not.toContain("private detail");
      request.mockClear().mockResolvedValueOnce(new Response(null, { status: 403 }));
      await expect(getPublicVariant(dropId, "zen")).rejects.toThrow(/403/);
      expect(request).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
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
    request.mockResolvedValueOnce(Response.json([sample]));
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
    const old = { ...sample, daily_drops: { ...sample.daily_drops, coverage_date: "2026-08-18" } };
    request
      .mockResolvedValueOnce(Response.json([old]))
      .mockResolvedValueOnce(Response.json([old]))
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
  const listing = {
    ...sample.daily_drops,
    canonical_pundit: "zen",
    voices: [{ ...sample, status: "published" }],
  };
  const evidence = { id: dropId, packs: [pack] };
  const isEvidence = (url: URL) => url.searchParams.get("select")?.includes("packs:");

  it("starts both scoped reads together, then checks the selected public release", async () => {
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    const began: string[] = [];
    request.mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      const key = new Headers(init?.headers).get("apikey");
      if (url.pathname.endsWith("/daily_drops")) {
        const privateData = isEvidence(url);
        began.push(privateData ? "evidence" : "public");
        expect(key).toBe(privateData ? "local-service" : "local-test");
        expect(Number(url.searchParams.get("limit"))).toBeLessThanOrEqual(13);
        expect(url.searchParams.get("select")).not.toMatch(/display_script|transcript|facts/);
        if (privateData) {
          expect(url.searchParams.get("status")).toBe("eq.published");
          expect(url.searchParams.get("packs.sealed_at")).toBe("not.is.null");
        } else expect(url.searchParams.get("voices.status")).toBe("eq.published");
        await ready;
        return Response.json([privateData ? evidence : listing]);
      }
      if (url.pathname.endsWith("/pundit_variants")) {
        const fields = url.searchParams.get("select");
        expect(key).toBe(fields?.includes("proof_ids:") ? "local-service" : "local-test");
        expect(fields).toContain("daily_drops!inner");
        return Response.json([sample]);
      }
      if (url.pathname.endsWith("/evidence_packs")) return Response.json([pack]);
      throw new Error("Unexpected query");
    });
    const response = getPublicToday("zen");
    await Promise.resolve();
    const first = [...began];
    release();
    const today = await response;
    expect(first.sort()).toEqual(["evidence", "public"]);
    expect(request).toHaveBeenCalledTimes(5);
    expect(today).toMatchObject({
      state: "published",
      variant: { id: sample.id },
      matches: [{ dropId }],
    });
    expect(today.drop).not.toHaveProperty("voices");
    expect(JSON.stringify(today)).not.toContain("packs");
  });

  it.each(["missing", "different", "cross-league", "held", "future", "wrong child"])(
    "requires compatible public and evidence snapshots (%s)",
    async (reason) => {
      const visible = structuredClone(listing);
      const mapped = structuredClone(evidence);
      if (reason === "different") mapped.id = sample.id;
      if (reason === "cross-league") mapped.packs[0].match.league_id = "af_140";
      if (reason === "held") visible.status = "quarantined";
      if (reason === "future") visible.voices[0].published_at = "2026-11-21T05:30:00Z";
      if (reason === "wrong child") visible.voices[0].drop_id = sample.id;
      request.mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (!url.pathname.endsWith("/daily_drops")) throw new Error("Unexpected read");
        return Response.json(isEvidence(url) ? (reason === "missing" ? [] : [mapped]) : [visible]);
      });
      const today = await getPublicToday("zen");
      expect(today).toMatchObject({ matches: [], variant: null, latest: null });
      expect(request).toHaveBeenCalledTimes(2);
    },
  );

  it("allows one fresh selection if the listing keeps disagreeing with the take", async () => {
    request.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/daily_drops"))
        return Response.json([isEvidence(url) ? evidence : listing]);
      if (url.pathname.endsWith("/pundit_variants")) return Response.json([]);
      throw new Error("Unexpected proof read");
    });
    await expect(getPublicToday("zen")).rejects.toThrow(/release changed/);
    expect(request).toHaveBeenCalledTimes(8);
  });

  it("a private proof response can never rescue a failed public release read", async () => {
    const visited = new Set<string>();
    request.mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/daily_drops"))
        return Response.json([isEvidence(url) ? evidence : listing]);
      if (url.pathname.endsWith("/pundit_variants")) {
        const key = new Headers(init?.headers).get("apikey")!;
        visited.add(key);
        return key === "local-service"
          ? Response.json([sample])
          : new Response(null, { status: 403 });
      }
      throw new Error("Unexpected lookup after denial");
    });
    await expect(getPublicToday("zen")).rejects.toThrow(/403/);
    expect([...visited].sort()).toEqual(["local-service", "local-test"]);
    expect(request).toHaveBeenCalledTimes(4);
  });

  it.each(["sibling", "prior", "shared", "empty"])(
    "discards a listing withdrawn during selection (%s)",
    async (next) => {
      const earlier = "66100000-0000-4000-8000-100000000005";
      const after = next === "sibling" ? dropId : earlier;
      const voice = next === "sibling" ? "gaffer" : "zen";
      const parent = {
        ...sample.daily_drops,
        coverage_date: next === "sibling" ? "2026-11-20" : "2026-11-19",
        id: after,
      };
      const replacement = {
        ...sample,
        daily_drops: parent,
        id: earlier,
        drop_id: after,
        pundit_id: voice,
        status: "published",
      };
      const repaired = { ...pack, drop_id: after };
      let held = false;
      request.mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith("/daily_drops")) {
          if (!held) return Response.json([isEvidence(url) ? evidence : listing]);
          if (next === "empty" || url.searchParams.has("id")) return Response.json([]);
          return Response.json([
            isEvidence(url)
              ? { id: after, packs: [repaired] }
              : { ...parent, voices: [replacement] },
          ]);
        }
        if (url.pathname.endsWith("/pundit_variants")) {
          if (held) return Response.json([replacement]);
          if (url.searchParams.get("select")?.includes("proof_ids:"))
            return Response.json([sample]);
          held = true;
          return Response.json([]);
        }
        if (url.pathname.endsWith("/evidence_packs")) return Response.json([repaired]);
        throw new Error("Unexpected query");
      });
      const today = await getPublicToday("zen", next === "shared" ? dropId : undefined);
      expect(held).toBe(true);
      expect(today.matches).toMatchObject(
        next === "empty" ? [] : [{ dropId: after, pundits: [voice] }],
      );
      expect(JSON.stringify(today)).not.toContain(sample.id);
      if (next === "sibling") expect(today.latest?.variant.pundit_id).toBe("gaffer");
      if (next === "prior") expect(today.latest?.variant.drop_id).toBe(earlier);
      if (next === "shared" || next === "empty")
        expect(today).toMatchObject({ variant: null, latest: null, drop: null, fixture: null });
      expect(request.mock.calls.length).toBeLessThanOrEqual(10);
    },
  );

  it("starts a targeted read in time when a shared list is unusually slow", async () => {
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const seen: string[] = [];
    request.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/daily_drops")) {
        const target = url.searchParams.has("id");
        seen.push(target ? "target" : "recent");
        if (!target) {
          await waiting;
          return Response.json([]);
        }
        return Response.json([isEvidence(url) ? evidence : listing]);
      }
      if (url.pathname.endsWith("/pundit_variants")) return Response.json([sample]);
      if (url.pathname.endsWith("/evidence_packs")) return Response.json([pack]);
      throw new Error("Unexpected query");
    });
    const read = getPublicToday("zen", dropId);
    await vi.advanceTimersByTimeAsync(1100);
    const concurrent = [...seen];
    release();
    expect((await read).latest?.variant.id).toBe(sample.id);
    expect(concurrent).toEqual(["recent", "recent", "target", "target"]);
    expect(request).toHaveBeenCalledTimes(7);
  });

  it("keeps an explicit off day and never includes that day's child or evidence", async () => {
    const previous = { ...listing, coverage_date: "2026-11-19" };
    const day = { ...listing, status: "off_day", id: sample.id };
    request.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/daily_drops"))
        return Response.json(isEvidence(url) ? [evidence] : [day, previous]);
      if (url.pathname.endsWith("/pundit_variants"))
        return Response.json([{ ...sample, daily_drops: previous }]);
      if (url.pathname.endsWith("/evidence_packs")) return Response.json([pack]);
      throw new Error("Unexpected query");
    });
    expect(await getPublicToday("zen")).toMatchObject({
      state: "off_day",
      drop: { id: sample.id },
      matches: [{ dropId }],
      latest: { coverageDate: "2026-11-19", variant: { id: sample.id } },
    });
  });

  it.each([0, 7, 8, 11, 12, 13])(
    "opens a deep link across the first page boundary (%i)",
    async (position) => {
      const days = Array.from({ length: 14 }, (_, index) => {
        const id = `66100000-0000-4000-8000-${String(index + 101).padStart(12, "0")}`;
        return {
          ...listing,
          id,
          coverage_date: `2026-11-${String(20 - index).padStart(2, "0")}`,
          voices: [{ ...listing.voices[0], drop_id: id }],
        };
      });
      const selected = days[position];
      const linked = (id: string) => ({
        ...pack,
        drop_id: id,
        match_id: id,
        match: { ...pack.match, id },
      });
      request.mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith("/daily_drops")) {
          const wanted = url.searchParams.get("id");
          const range = wanted
            ? days.filter((day) => "eq." + day.id === wanted)
            : days.slice(0, Number(url.searchParams.get("limit")));
          return Response.json(
            isEvidence(url) ? range.map((day) => ({ id: day.id, packs: [linked(day.id)] })) : range,
          );
        }
        if (url.pathname.endsWith("/pundit_variants"))
          return Response.json([{ ...sample, drop_id: selected.id, daily_drops: selected }]);
        if (url.pathname.endsWith("/evidence_packs")) return Response.json([linked(selected.id)]);
        throw new Error("Unexpected query");
      });
      const today = await getPublicToday("zen", selected.id);
      expect(today.matches).toHaveLength(position < 8 ? 8 : 9);
      expect(today.matches.slice(0, 8).map((m) => m.dropId)).toEqual(
        days.slice(0, 8).map((day) => day.id),
      );
      expect((today.variant ?? today.latest?.variant)?.drop_id).toBe(selected.id);
    },
  );

  it("cannot use evidence as release authority when the public listing fails", async () => {
    request.mockImplementation(async (input) =>
      isEvidence(new URL(String(input)))
        ? Response.json([evidence])
        : new Response(null, { status: 403 }),
    );
    await expect(getPublicToday("zen")).rejects.toThrow(/Editorial API 403/);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each(["2026-08-31", "2026-09-01"])(
    "keeps the historical league cutoff when evidence fails (%s)",
    async (coverage_date) => {
      const published = { ...listing, coverage_date };
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      request.mockImplementation(async (input) => {
        const url = new URL(String(input));
        if (isEvidence(url) || url.pathname.endsWith("/evidence_packs"))
          return new Response(null, { status: 503 });
        if (url.pathname.endsWith("/daily_drops")) return Response.json([published]);
        if (url.pathname.endsWith("/pundit_variants"))
          return Response.json([{ ...sample, daily_drops: published }]);
        throw new Error("Unexpected query");
      });
      try {
        const response = await getPublicToday("zen");
        expect(response.matches.length).toBe(coverage_date === "2026-09-01" ? 1 : 0);
        expect(response.latest?.variant.id).toBe(
          coverage_date === "2026-09-01" ? sample.id : undefined,
        );
        expect(response.fixture).toBeNull();
        expect(response.proofCards).toEqual([]);
      } finally {
        log.mockRestore();
      }
    },
  );

  it("does not send a substitute edition when a valid shared match is missing", async () => {
    const absent = "aaaa0000-0000-4000-8000-100000000003";
    request.mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/daily_drops")) {
        return Response.json(
          url.searchParams.has("id") ? [] : [isEvidence(url) ? evidence : listing],
        );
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
      if (url.pathname.endsWith("/daily_drops"))
        return Response.json([isEvidence(url) ? evidence : listing]);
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
      .mockResolvedValueOnce(Response.json([sample]))
      .mockResolvedValueOnce(Response.json([{ ...sample, proof_ids: [dropId] }]))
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
      proof_ids: [dropId],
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
        .mockResolvedValueOnce(Response.json([sample]))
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
      expect(request.mock.calls[2][0]).toContain(`&id=eq.${reviewed}&`);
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
