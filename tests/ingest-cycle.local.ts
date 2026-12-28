// Synthetic upstream answers only. The route, auth check, Supabase client,
// PostgREST, storage, editorial selection and deterministic evidence are real.
// Use a disposable migrated database. No writing or narration steps run.
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { Route } from "@/routes/api/public/cron.ingest";
import { selectFeatureMatch } from "@/lib/pundit/daily-orchestrator.server";
import { loadStructuredMatch } from "@/lib/pundit/structured-match.server";
import { evaluatePreflight } from "@/lib/pundit/preflight.server";
import { projectProofCards } from "@/lib/api/editorial-public.server";
import { licenseClaim } from "@/lib/pundit/claim-lab";
import { buildEvidencePack } from "@/lib/pundit/evidence";
import { serviceRest, serviceRpc } from "@/lib/pundit/service-rest.server";
import { config } from "../vercel";

vi.mock("@/lib/sources/fotmob.server", () => ({
  fotmobAdapter: () => ({
    id: "local",
    rights: { basis: "unlicensed" },
    fetchMatchStats: async () => ({ model: "Local estimate", homeXg: 1.2, awayXg: 0.1 }),
  }),
}));
const clubs = Array.from({ length: 20 }, (_, i) => ({
  id: 800000 + i,
  name: "Fixture Team " + String(i + 1),
}));
const [home, away] = clubs;
const stats = [
  ["expected_goals", 1.1],
  ["Ball Possession", "50%"],
  ["Total Shots", 9],
  ["Shots on Goal", 4],
  ["Shots insidebox", 5],
  ["Shots outsidebox", 4],
  ["Corner Kicks", 3],
  ["Blocked Shots", 1],
  ["Goalkeeper Saves", 3],
  ["Fouls", 9],
  ["Offsides", 0],
].map(([type, value]) => ({ type, value }));
const roleKey = process.env.FT_TEST_SERVICE_KEY;
const root = process.env.FT_TEST_URL;
const trace = randomUUID();
const handlers = (
  Route.options as unknown as {
    server: {
      handlers: Record<"GET" | "POST", (input: { request: Request }) => Promise<Response>>;
    };
  }
).server.handlers;
type Mode =
  | "expired"
  | "throttled"
  | "refused"
  | "empty"
  | "postponed"
  | "disagree"
  | "complete"
  | "incomplete"
  | "malformed_neighbor"
  | "changed_neighbor"
  | "secondary_partial"
  | "changed_partial"
  | "changed_empty"
  | "rich_stats"
  | "partial_stats"
  | "invalid_stats"
  | "stale"
  | "cup";
type Cycle = { date: string; fixture: number; mode: Mode; sequence: number };
function provider(url: URL, { date, fixture: id, mode }: Cycle) {
  const conflict = mode === "malformed_neighbor" || mode === "changed_neighbor";
  const score = conflict || mode === "changed_partial" ? 2 : mode === "changed_empty" ? 0 : 1;
  const fixture = {
    fixture: { id, date: date + "T15:00:00Z", status: { short: "FT" } },
    teams: { home, away },
    goals: { home: score, away: 0 },
    league: { id: 39, season: 2026, round: "Regular Season - 16" },
  };
  const answer = (response: unknown[]) =>
    Response.json({ results: response.length, response, errors: [] });
  if (url.hostname === "api.football-data.org")
    return Response.json({
      matches: [
        {
          status: "FINISHED",
          competition: { code: mode === "cup" ? "FAC" : "PL" },
          homeTeam: home,
          awayTeam: away,
          utcDate: mode === "stale" ? "2025-09-08T12:00:00Z" : fixture.fixture.date,
          score: {
            fullTime: {
              home: mode === "disagree" || mode === "secondary_partial" ? 2 : score,
              away: 0,
            },
          },
        },
      ],
    });
  if (url.hostname !== "v3.football.api-sports.io") throw Error("Unexpected egress");
  switch (url.pathname) {
    case "/leagues":
      return mode === "refused"
        ? Response.json({ errors: { plan: "Season access refused" } })
        : answer([
            {
              league: { id: 39 },
              seasons: [{ year: 2026, coverage: { fixtures: { events: true } } }],
            },
          ]);
    case "/fixtures":
      // Catch-up asks for the whole season. This rehearsal covers one day at a
      // time, so it gets a list catch-up cannot use and stops there.
      if (!url.searchParams.has("date")) return answer([]);
      expect(url.searchParams.get("date")).toBe(date);
      if (mode === "expired") {
        vi.setSystemTime(Date.now() + 736_000);
        return answer([]);
      }
      if (mode === "postponed")
        return answer([
          {
            ...fixture,
            fixture: { ...fixture.fixture, status: { short: "PST" } },
            goals: { home: null, away: null },
          },
        ]);
      if (conflict) {
        const other = {
          ...fixture,
          fixture: { ...fixture.fixture, id: 810026 },
          teams: { home: clubs[2], away: clubs[3] },
          goals: { home: mode === "malformed_neighbor" ? null : 1, away: 0 },
        };
        return answer(mode === "malformed_neighbor" ? [fixture, other] : [other, fixture]);
      }
      return answer(mode === "empty" ? [] : [fixture]);
    case "/fixtures/events":
      return answer(
        mode === "incomplete" || mode === "changed_empty" || mode === "secondary_partial"
          ? []
          : [
              {
                time: { elapsed: 45, extra: 1 },
                type: "Goal",
                detail: "Normal Goal",
                player: { id: 812345, name: "Fixture Forward" },
                team: home,
              },
            ],
      );
    case "/fixtures/statistics":
      if (mode === "throttled")
        return new Response(null, { status: 429, headers: { "Retry-After": "120" } });
      if (mode === "partial_stats")
        return answer([{ team: home, statistics: [{ type: "Total Shots", value: 6 }] }]);
      return answer(
        [home, away].map((team) => ({
          team,
          statistics:
            team === home && (mode === "rich_stats" || mode === "invalid_stats")
              ? stats.map((stat) => ({
                  ...stat,
                  value:
                    (
                      {
                        "Total Shots": mode === "rich_stats" ? 10 : 6,
                        "Shots on Goal": 8,
                        "Shots insidebox": 7,
                        "Shots outsidebox": 3,
                      } as Record<string, number>
                    )[String(stat.type)] ?? stat.value,
                }))
              : stats,
        })),
      );
    case "/fixtures/lineups":
      return answer(
        [home, away].map((team) => ({
          team,
          startXI: [{ player: { id: team.id + 100, name: "Test Keeper", pos: "G" } }],
        })),
      );
    case "/fixtures/headtohead":
      return answer([
        { ...fixture, fixture: { ...fixture.fixture, id: 810010, date: "2025-09-02T13:30:00Z" } },
        { ...fixture, fixture: { ...fixture.fixture, id: 810011, date: "2026-12-30T15:00:00Z" } },
      ]);
    case "/standings":
      return answer([
        {
          league: {
            id: 39,
            season: 2026,
            standings: [
              clubs.map((team, i) => ({ team, rank: i + 1, points: 34 - i, all: { played: 16 } })),
            ],
          },
        },
      ]);
    default:
      throw Error("Unexpected provider route");
  }
}
it("runs the scheduled intake, a refused date, a recovery, repeated and concurrent replays, and the next match day", async () => {
  expect(root).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  expect(roleKey).toBeTruthy();
  expect(config.crons).toContainEqual({ path: "/api/public/cron/ingest", schedule: "15 0 * * *" });
  const secret = randomUUID();
  vi.stubEnv("SUPABASE_URL", root);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", roleKey);
  vi.stubEnv("API_FOOTBALL_KEY", "test-only");
  vi.stubEnv("FOOTBALL_DATA_KEY", "test-only");
  vi.stubEnv("FT_SEASON", "2026");
  vi.stubEnv("CRON_SECRET", secret);
  vi.stubEnv("FT_EVIDENCE_INTAKE_ENABLED", "false");
  vi.useFakeTimers({ toFake: ["Date"] });
  const transport = globalThis.fetch;
  const unexpected: string[] = [];
  let upstream = 0;
  let receiptFault: "missing_column" | "lost_reply" | null = null;
  const ledgerReplies: number[] = [];
  const cycle: Cycle = { date: "2026-12-16", fixture: 810012, mode: "refused", sequence: 0 };
  const useDay = (day: number, fixture: number) => {
    cycle.date = "2026-12-" + day;
    cycle.fixture = fixture;
    vi.setSystemTime(new Date("2026-12-" + (day + 1) + "T00:15:00Z"));
  };
  useDay(16, 810012);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin === root && url.pathname.startsWith("/rest/v1/")) {
      if (receiptFault && url.pathname === "/rest/v1/ingest_runs" && init?.method === "POST") {
        // A missing migration refuses the insert. A lost response to a
        // committed insert looks similar until the operator checks by ID.
        const body = String(init.body);
        const reply = await transport(input, {
          ...init,
          redirect: "error",
          body:
            receiptFault === "missing_column"
              ? body.replace('"receipt":', '"unmigrated_receipt":')
              : body,
        });
        ledgerReplies.push(reply.status);
        if (receiptFault === "missing_column") return reply;
        await reply.text();
        throw new Error("Connection lost after the insert");
      }
      return transport(input, { ...init, redirect: "error" });
    }
    try {
      upstream++;
      return provider(url, cycle);
    } catch (err) {
      unexpected.push(url.hostname + url.pathname);
      throw err;
    }
  });
  const outcomes: Partial<Record<Mode, string>> = {
    expired: "deadline",
    refused: "coverage_unconfirmed",
    empty: "no_fixtures",
    postponed: "no_finals",
    malformed_neighbor: "invalid_fixture_list",
    changed_neighbor: "failed",
  };
  const dispatch = async (method: "GET" | "POST", expected: number) => {
    const reqId = trace + "-" + ++cycle.sequence;
    const query = method === "GET" ? "" : "?date=" + cycle.date + "&season=2026";
    const request = new Request("http://127.0.0.1/api/public/cron/ingest" + query, {
      method,
      headers: { Authorization: "Bearer " + secret, "x-vercel-id": reqId },
    });
    const response = await handlers[method]({ request });
    const result = await response.json();
    expect(response.status, JSON.stringify(result)).toBe(expected);
    expect(result.date).toBe(cycle.date);
    const records = await serviceRest(
      "ingest_runs?request_id=eq." +
        reqId +
        "&select=coverage_date,http_status,finished,enriched,calls,warnings,receipt",
    );
    expect.soft(result.ledgerConfirmed).toBe(receiptFault === null);
    if (receiptFault) {
      expect(result.warnings).toEqual([expect.stringMatching(/Ingest ledger unavailable/)]);
      if (receiptFault === "missing_column") {
        expect(records).toEqual([]);
        return result;
      }
    }
    expect(records).toEqual([
      {
        coverage_date: cycle.date,
        http_status: expected,
        receipt: {
          method,
          season: 2026,
          outcome: outcomes[cycle.mode] ?? (expected === 200 ? "stored" : "incomplete"),
          crosscheck: result.crosscheck ?? null,
          rejected: result.rejected?.length ?? 0,
          lostWrites: result.lostWrites?.length ?? 0,
          heldContent: result.heldContent ?? 0,
        },
        finished: result.finished,
        enriched: result.enriched,
        calls: result.calls,
        warnings: receiptFault ? [] : result.warnings,
      },
    ]);
    return result;
  };
  try {
    const unauthorised = await handlers.GET({
      request: new Request("http://127.0.0.1/api/public/cron/ingest"),
    });
    expect(unauthorised.status).toBe(401);
    const rejectedId = trace + "-rejected";
    for (const [query, body] of [
      ["", "{}"],
      ["?data=" + cycle.date, "{}"],
      ["?date=" + cycle.date, '{"date":"2026-12-19"}'],
      ["?date=" + cycle.date + "&dryRun=1", ""],
    ]) {
      const request = new Request("http://127.0.0.1/api/public/cron/ingest" + query, {
        method: "POST",
        headers: { Authorization: "Bearer " + secret, "x-vercel-id": rejectedId },
        body,
      });
      expect((await handlers.POST({ request })).status).toBe(400);
    }
    expect(upstream).toBe(0);
    expect(await serviceRest("ingest_runs?select=request_id&request_id=eq." + rejectedId)).toEqual(
      [],
    );

    expect(await dispatch("GET", 503)).toMatchObject({ ok: false, enriched: 0, calls: 1 });
    cycle.mode = "expired";
    expect(await dispatch("POST", 504)).toMatchObject({
      ok: false,
      calls: 2,
      enriched: 0,
      error: expect.stringMatching(/deadline/i),
    });
    cycle.mode = "empty";
    expect(await dispatch("POST", 200)).toMatchObject({
      ok: true,
      result: "no_fixtures",
      finished: 0,
    });
    cycle.mode = "postponed";
    expect(await dispatch("GET", 200)).toMatchObject({
      ok: true,
      result: "no_finals",
      finished: 0,
    });
    useDay(17, 810012);
    // Keep the synthetic run ordering monotonic across repeat rehearsals.
    const [previousRun] = await serviceRest<{ observed_at: string }[]>(
      "match_score_observations?match_id=eq.af_810012&select=observed_at&order=observed_at.desc&limit=1",
    );
    if (previousRun)
      vi.setSystemTime(Math.max(Date.now(), Date.parse(previousRun.observed_at) + 1_000));
    cycle.mode = "disagree";
    expect((await dispatch("GET", 200)).crosscheck.disagreed).toBe(1);
    await expect(selectFeatureMatch(cycle.date)).rejects.toThrow(/cross-check/);
    await expect(loadStructuredMatch("af_810012", { forShow: true })).rejects.toThrow(/ineligible/);
    const refused = await evaluatePreflight({ coverageDate: cycle.date, matchId: "af_810012" });
    expect(refused.ready).toBe(false);
    expect(refused.selectionFailure).toContain("ineligible");
    for (const uncertain of ["stale", "cup"] as const) {
      vi.setSystemTime(Date.now() + 1_000);
      cycle.mode = uncertain;
      expect(await dispatch("POST", 500)).toMatchObject({
        ok: false,
        enriched: 0,
        lostWrites: ["af_810012"],
      });
      await expect(selectFeatureMatch(cycle.date)).rejects.toThrow(/cross-check/);
      const previous = await serviceRest("match_context?select=feeds_agree&match_id=eq.af_810012");
      expect(previous).toEqual([{ feeds_agree: false }]);
    }
    cycle.mode = "complete";
    vi.setSystemTime(Date.now() + 1_000);
    expect(await dispatch("POST", 200)).toMatchObject({
      ok: true,
      enriched: 1,
      warnings: [],
      standings: 1,
    });
    for (const fault of ["missing_column", "lost_reply"] as const) {
      vi.setSystemTime(Date.now() + 1_000);
      receiptFault = fault;
      const result = await dispatch("POST", 200);
      expect(result).toMatchObject({ ok: true, finished: 1, enriched: 1 });
      expect(await selectFeatureMatch(cycle.date)).toBe("af_810012");
    }
    expect(ledgerReplies).toEqual([400, 201]);
    receiptFault = null;
    vi.setSystemTime(Date.now() + 1_000);
    expect(await dispatch("GET", 200)).toMatchObject({ ok: true, warnings: [] });
    const mid = await selectFeatureMatch(cycle.date);
    expect(mid).toBe("af_810012");
    const recovered = await evaluatePreflight({ coverageDate: cycle.date });
    expect(recovered.selectionFailure).toBeNull();
    expect(recovered.match).toMatchObject({ id: mid, events: 1, hasStats: true });
    // Local fixtures do not clear voice, provider or release gates.
    expect(recovered.ready).toBe(false);
    const evidence = async () => {
      const { input, coverageDate } = await loadStructuredMatch(mid, { forShow: true });
      expect(coverageDate).toBe(cycle.date);
      expect(input.events).toHaveLength(1);
      expect(input.feedsAgree).toBe(true);
      expect(input.stats?.homeXg).toBe(1.1);
      expect(input.headToHead).toHaveLength(1);
      // The table stamped by a later recovery must not become historical
      // context. This assertion remains deterministic on other system dates.
      if (input.table)
        expect(Date.parse(input.table.capturedAt)).toBeLessThan(Date.parse("2026-12-18T12:00:00Z"));
      expect(input.headToHead?.[0].date).toContain("2025-09-02");
      const pack = buildEvidencePack(input);
      expect(pack.facts.find((item) => item.id === "match.home_score")?.value).toBe(1);
      return input.events[0].id;
    };
    const goal = await evidence();
    cycle.mode = "throttled";
    const held = await dispatch("POST", 200);
    expect(held).toMatchObject({ enriched: 1, calls: 4 });
    expect(held.warnings).toContainEqual(expect.stringMatching(/429/));
    expect(held.warnings).toContainEqual(expect.stringMatching(/cooldown.*lineups/));
    cycle.mode = "incomplete";
    expect(await dispatch("POST", 502)).toMatchObject({ ok: false, enriched: 0 });
    expect(await evidence()).toBe(goal);
    await serviceRpc("observe_finished_scores", {
      p_started_at: new Date().toISOString(),
      p_results: [
        {
          id: "af_810026",
          league_id: "af_39",
          season: 2026,
          home_team_id: "af_800004",
          away_team_id: "af_800003",
          home_score: 1,
          away_score: 0,
          kickoff_at: cycle.date + "T15:00:00Z",
        },
      ],
    });
    for (const change of [
      "changed_partial",
      "changed_empty",
      "secondary_partial",
      "malformed_neighbor",
      "changed_neighbor",
    ] as const) {
      cycle.mode = change;
      vi.setSystemTime(Date.now() + 1_000);
      const neighbor = change === "malformed_neighbor" || change === "changed_neighbor";
      const clips = neighbor
        ? await serviceRest<{ id: string }[]>("episodes", {
            method: "POST",
            prefer: "return=representation",
            body: {
              match_id: mid,
              title: "Old score",
              hook: "Prior result",
              script: "One nil.",
              status: "published",
            },
          })
        : [];
      const attempt = await dispatch(
        "POST",
        change === "changed_empty" || change === "changed_neighbor" ? 500 : 502,
      );
      if (neighbor) {
        expect.soft(attempt).toMatchObject({ heldContent: 1, calls: 2 });
        const path = "episodes?id=eq." + clips[0].id;
        expect.soft(await serviceRest(path + "&select=status")).toEqual([{ status: "held" }]);
        await serviceRest(path, { method: "DELETE" });
      }
      expect(attempt).toMatchObject({ ok: false, enriched: 0 });
      expect
        .soft(attempt.warnings)
        .toContainEqual(expect.stringMatching(/Conflicting final score/));
      if (change === "secondary_partial") {
        expect.soft(attempt.crosscheck).toEqual({ agreed: 0, disagreed: 1, unmatched: 0 });
        const [receipt] = await serviceRest<Array<{ secondary_dispute: boolean }>>(
          "match_score_observations?match_id=eq." +
            mid +
            "&observed_at=eq." +
            encodeURIComponent(new Date().toISOString()) +
            "&secondary_dispute=is.true&select=secondary_dispute",
        );
        expect.soft(receipt?.secondary_dispute).toBe(true);
      }
      const last = await serviceRest(
        "matches?id=eq." +
          mid +
          "&select=home_score,away_score,events:match_events(id),context:match_context(feeds_agree)",
      );
      expect
        .soft(last)
        .toEqual([
          { home_score: 1, away_score: 0, events: [{ id: goal }], context: { feeds_agree: false } },
        ]);
      await expect.soft(selectFeatureMatch(cycle.date)).rejects.toThrow(/cross-check/);
      await expect.soft(loadStructuredMatch(mid, { forShow: true })).rejects.toThrow(/ineligible/);
      const held = await evaluatePreflight({ coverageDate: cycle.date, matchId: mid });
      expect.soft(held.selectionFailure).toContain("ineligible");
      cycle.mode = "complete";
      vi.setSystemTime(Date.now() + 1_000);
      expect(await dispatch("POST", 200)).toMatchObject({ ok: true, enriched: 1 });
      expect(await evidence()).toBe(goal);
    }
    cycle.mode = "complete";
    const readStats = async () =>
      serviceRest(
        "match_stats?match_id=eq." +
          mid +
          "&select=home_shots,home_sot,home_shots_inside_box,home_shots_outside_box,away_shots,home_xg",
      );
    cycle.mode = "rich_stats";
    vi.setSystemTime(Date.now() + 1_000);
    await dispatch("POST", 200);
    expect(await readStats()).toEqual([
      {
        home_shots: 10,
        home_sot: 8,
        home_shots_inside_box: 7,
        home_shots_outside_box: 3,
        away_shots: 9,
        home_xg: 1.1,
      },
    ]);
    for (const mode of ["partial_stats", "invalid_stats"] as const) {
      cycle.mode = mode;
      vi.setSystemTime(Date.now() + 1_000);
      const result = await dispatch("POST", 200);
      expect.soft(result.warnings).toContainEqual(expect.stringMatching(/withheld.*home_shots/i));
      expect.soft(await readStats()).toEqual([
        {
          home_shots: mode === "partial_stats" ? 6 : null,
          home_sot: null,
          home_shots_inside_box: null,
          home_shots_outside_box: null,
          away_shots: 9,
          home_xg: 1.1,
        },
      ]);
      const pack = buildEvidencePack((await loadStructuredMatch(mid, { forShow: true })).input);
      expect
        .soft(pack.derivations.find((x) => x.id === "derived.home_inside_box_percent"))
        .toBeUndefined();
      expect.soft(pack.facts.find((x) => x.id === "stats.home_sot")).toBeUndefined();
      expect.soft(await evidence()).toBe(goal);
    }
    cycle.mode = "complete";
    vi.setSystemTime(Date.now() + 1_000);
    const burst = await Promise.all([
      dispatch("POST", 200),
      dispatch("POST", 200),
      dispatch("GET", 200),
    ]);
    for (const replay of burst)
      expect(replay).toMatchObject({ ok: true, enriched: 1, estimates: 1, warnings: [] });
    expect(
      await serviceRest(
        "source_match_estimates?match_id=eq." +
          mid +
          "&source_id=eq.local&select=home_xg,away_xg,model,rights_basis",
      ),
    ).toEqual([
      { home_xg: 1.2, away_xg: 0.1, model: "Local estimate", rights_basis: "unlicensed" },
    ]);
    expect(await evidence()).toBe(goal);
    useDay(18, 810013);
    expect(await dispatch("GET", 200)).toMatchObject({ ok: true, enriched: 1, warnings: [] });
    expect(await selectFeatureMatch(cycle.date)).toBe("af_810013");
    const latest = await loadStructuredMatch("af_810013", { forShow: true });
    expect(latest.input.form?.home).toHaveLength(1);
    // Store deliberately incompatible alternatives under unique test IDs.
    // Rank only an actual playable match. Never skip over a gap in form.
    const emptyId = "empty_" + trace;
    const disputedId = "held_" + trace;
    const earlier = ["2026-12-03", "2026-11-25"].map((date, i) => ({
      id: `past_${i}_${trace}`,
      kickoff_at: date + "T14:00:00Z",
    }));
    const candidate = {
      status: "finished",
      season: 2026,
      home_team_id: "af_800000",
      away_team_id: "af_800001",
      league_id: "af_39",
      away_score: 0,
      home_score: 0,
      importance_score: 95,
    };
    try {
      await serviceRest("matches", {
        method: "POST",
        body: [
          { ...candidate, id: emptyId, kickoff_at: "2026-12-18T19:00:00Z" },
          ...earlier.map((row) => ({ ...candidate, ...row })),
        ],
      });
      await serviceRest("match_context", {
        method: "POST",
        body: [
          { match_id: emptyId, feeds_agree: true, source: "api-football" },
          ...earlier.map(({ id }) => ({ match_id: id, feeds_agree: true, source: "api-football" })),
        ],
      });
      const sample = buildEvidencePack(
        (await loadStructuredMatch("af_810013", { forShow: true })).input,
      );
      expect(sample.facts.find((row) => row.id === "form.home_span")?.value).toEqual([
        3,
        "2026-11-25",
        "2026-12-17",
      ]);
      const points = sample.derivations.find((row) => row.id === "derived.home_sample_points");
      expect(points?.value).toBe(5);
      const refs = ["form.home_span", "derived.home_sample_points"];
      const unsafe = licenseClaim(
        {
          id: "gap",
          matchId: sample.matchId,
          type: "fact",
          thesis: "Five points from their last three matches.",
          evidenceRefs: refs,
          confidence: 1,
        },
        sample,
      );
      expect(unsafe.failures.join(" ")).toContain("complete fixture");
      const [card] = projectProofCards(
        [
          {
            id: "past",
            thesis: "Five points in these three games.",
            evidence_refs: refs,
            type: "fact",
            alternative_explanation: null,
            missing_evidence: [],
          },
        ],
        [...sample.facts, ...sample.derivations],
      );
      expect(card.evidence.join(" ")).toMatch(
        /5 points in 3 recorded matches.*25 Nov 2026.*17 Dec 2026/,
      );
      console.log("Dated results", card.evidence, unsafe.failures);
      await serviceRest("matches", {
        method: "POST",
        body: { ...candidate, id: disputedId, kickoff_at: "2026-12-17T19:00:00Z", home_score: 8 },
      });
      await serviceRest("match_context", {
        method: "POST",
        body: { match_id: disputedId, feeds_agree: false, source: "api-football" },
      });
      expect.soft(await selectFeatureMatch(cycle.date)).toBe("af_810013");
      const clean = await loadStructuredMatch("af_810013", { forShow: true });
      expect.soft(clean.input.form?.home).toHaveLength(0);
      await serviceRest("match_context?match_id=eq." + disputedId, { method: "DELETE" });
      const missing = await loadStructuredMatch("af_810013", { forShow: true });
      expect.soft(missing.input.form?.home).toHaveLength(0);
    } finally {
      const ids = "in.(" + [emptyId, disputedId, ...earlier.map(({ id }) => id)].join(",") + ")";
      await serviceRest("match_context?match_id=" + ids, { method: "DELETE" });
      await serviceRest("matches?id=" + ids, { method: "DELETE" });
    }
    expect(unexpected).toEqual([]);
    console.log("Local intake cycle passed", { attempts: cycle.sequence, trace, goal });
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
