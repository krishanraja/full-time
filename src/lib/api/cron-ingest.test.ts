import { Route } from "@/routes/api/public/cron.ingest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The ingest's answer has to be true. A refused fixtures request once came
 *  back as `ok: true, finished: 0` with no ledger row, and a database that
 *  refused every write came back as `ok: true, enriched: 1`. */

type Call = { table: string; op: string; args: unknown[] };
type DbResult = { data?: unknown; error: { message: string } | null };

const db = vi.hoisted(() => ({
  calls: [] as Call[],
  answer: (_call: Call): DbResult | undefined => undefined,
}));
const rest = vi.hoisted(() => ({
  calls: [] as Array<{ path: string; init?: { method?: string; body?: unknown } }>,
  rpc: vi.fn(),
  observe: vi.fn(),
  estimate: vi.fn(),
  fetchEstimate: vi.fn(),
  fail: (_path: string) => false as boolean,
  /** Matches already stored whole, and earlier tries at a missed day. */
  stored: [] as string[],
  published: [] as string[],
  attempts: [] as Array<{ coverage_date: string; started_at: string }>,
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const chain = (call: Call) => {
    const settle = () => db.answer(call) ?? { data: [], error: null };
    const link: Record<string, unknown> = {
      then: (resolve: (value: DbResult) => unknown) => resolve(settle()),
    };
    for (const name of ["select", "eq", "in", "not", "abortSignal"]) {
      link[name] = (...args: unknown[]) => {
        call.args.push([name, ...args]);
        return link;
      };
    }
    return link;
  };
  const start =
    (table: string, op: string) =>
    (...args: unknown[]) => {
      const call = { table, op, args };
      db.calls.push(call);
      return chain(call);
    };
  return {
    supabaseAdmin: {
      from: (table: string) => ({
        upsert: start(table, "upsert"),
        insert: start(table, "insert"),
        delete: start(table, "delete"),
        select: start(table, "select"),
      }),
    },
  };
});
vi.mock("@/lib/pundit/service-rest.server", () => ({
  serviceRpc: (name: string, ...args: unknown[]) =>
    name === "observe_finished_scores"
      ? rest.observe(name, ...args)
      : name === "store_match_estimate"
        ? rest.estimate(name, ...args)
        : rest.rpc(name, ...args),
  serviceRestAll: async (path: string) => {
    rest.calls.push({ path });
    if (rest.fail(path)) throw new Error(`refused ${path}`);
    return rest.stored.map((id) => ({ id }));
  },
  serviceRest: async (path: string, init?: { method?: string; body?: unknown }) => {
    rest.calls.push({ path, init });
    if (rest.fail(path)) throw new Error(`refused ${path}`);
    if (path.startsWith("daily_drops?"))
      return rest.published.map((day) => ({ coverage_date: day }));
    return path.startsWith("ingest_runs?") ? rest.attempts : [];
  },
}));
vi.mock("@/lib/pundit/prediction-settlement.server", () => ({
  settleOpenPredictionsForMatches: async () => ({ settled: 0, unjudgeable: 0, matches: 1 }),
}));
vi.mock("@/lib/sources/fotmob.server", () => ({
  fotmobAdapter: () => ({
    id: "localmodel",
    rights: { basis: "unlicensed" },
    fetchMatchStats: rest.fetchEstimate,
  }),
}));

// Anything that writes, voices, publishes or announces a show. The intake
// must never reach one of these, whatever day it reads.
const showWork = vi.hoisted(() => vi.fn());
vi.mock("workflow/api", () => ({ start: showWork }));
vi.mock("@/lib/api/push-fanout.server", () => ({ fanoutMorningPush: showWork }));
vi.mock("@/lib/api/episode-pipeline.functions", () => ({ runEpisodePipeline: showWork }));
vi.mock("@/lib/api/narration.server", () => ({ narrate: showWork }));
vi.mock("@/lib/pundit/pundit-generator.server", () => ({ generatePundit: showWork }));

const fixture = {
  fixture: { id: 7, date: "2026-12-20T15:00:00Z", status: { short: "FT" } },
  league: { id: 39, season: 2026, round: "Regular Season - 17" },
  teams: { home: { id: 1, name: "Home Town" }, away: { id: 2, name: "Away City" } },
  goals: { home: 1, away: 0 },
};
const goal = {
  type: "Goal",
  detail: "Normal Goal",
  time: { elapsed: 10 },
  team: { id: 1 },
  player: { id: 11, name: "Scorer" },
};
const REFUSED = { errors: { plan: "Free plans do not have access to this season" } };

let provider: Record<string, unknown>;

async function ingest(query = "date=2026-12-20", method: "GET" | "POST" = "POST", body?: string) {
  const handler = (
    Route.options as unknown as {
      server: {
        handlers: Record<"GET" | "POST", (input: { request: Request }) => Promise<Response>>;
      };
    }
  ).server.handlers[method];
  const pending = handler({
    request: new Request(`https://x.test/api/public/cron/ingest?${query}`, {
      method,
      body,
      headers: { Authorization: "Bearer secret" },
    }),
  });
  await vi.runAllTimersAsync();
  const response = await pending;
  return { status: response.status, body: await response.json() };
}
/** Refuses every write to one table and lets the others through. */
const refuse = (table: string) => {
  const usual = db.answer;
  db.answer = (call) => (call.table === table ? { error: { message: "refused" } } : usual(call));
};
const ledger = () =>
  rest.calls
    .filter((call) => call.path === "ingest_runs")
    .map((call) => (call.init?.body as Array<Record<string, unknown>>)[0]);
const completions = () =>
  [...vi.mocked(console.log).mock.calls, ...vi.mocked(console.error).mock.calls]
    .map(([line]) => String(line))
    .filter((line) => line.includes('"ingest_completed"'))
    .map((line) => JSON.parse(line));
const eventCalls = () => db.calls.filter((call) => call.table === "match_events");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-21T00:15:00Z"));
  vi.stubEnv("CRON_SECRET", "secret");
  vi.stubEnv("API_FOOTBALL_KEY", "key");
  vi.stubEnv("FOOTBALL_DATA_KEY", "");
  vi.stubEnv("FT_SEASON", "2026");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  db.calls.length = 0;
  rest.calls.length = 0;
  rest.fail = () => false;
  rest.stored = [];
  rest.published = [];
  rest.attempts = [];
  db.answer = () => undefined;
  rest.fetchEstimate.mockReset().mockResolvedValue(null);
  rest.estimate.mockReset();
  rest.observe.mockReset().mockImplementation(async (_name, args) => ({
    count: args.p_results.length,
    alerts: [],
    superseded: [],
    held: 0,
  }));
  rest.rpc.mockReset().mockImplementation(async (_name, args) => ({
    events: args.p_events.length,
    withheld: [],
    held: 0,
  }));
  provider = {
    "/leagues": {
      response: [
        { league: { id: 39 }, seasons: [{ year: 2026, coverage: { fixtures: { events: true } } }] },
      ],
    },
    "/fixtures": { response: [fixture] },
    "/fixtures/events": { response: [goal] },
  };
  vi.stubGlobal("fetch", async (input: string) => {
    const path = new URL(input).pathname;
    if (path === "/fixtures/events" && new URL(input).searchParams.get("fixture") === "8")
      return Response.json({
        response: [{ ...goal, team: { id: 3 }, player: { id: 12, name: "Other scorer" } }],
      });
    return new Response(JSON.stringify(provider[path] ?? { response: [] }));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("what the ingest says about a day", () => {
  it.each([
    "date=2026-12-22",
    "date=2026-11-31",
    "date=2026-12-20&season=20xx",
    "date=2026-12-20%26foo",
    "date=2026-12-20&season=2025",
    "date=2026-12-20&date=2026-12-19",
    "season=2026&season=2025",
    "date=2026-12-20&skipCoverage=1",
    "date=2026-12-20&dryRun=true",
    "data=2026-12-19",
    "date=2026-12-20&seas0n=2025",
    "season=2026",
    "",
  ])(
    "rejects invalid recovery parameters before contacting the feed or database (%s)",
    async (query) => {
      const { status, body } = await ingest(query);
      expect(status).toBe(400);
      expect(body).toMatchObject({ ok: false, calls: 0 });
      expect(db.calls).toEqual([]);
      expect(rest.calls).toEqual([]);
    },
  );

  it.each(['{"date":"2026-12-19"}', '{"dryRun":true}', "bad", " ".repeat(129)])(
    "rejects ignored or oversized manual input before contacting the feed or database",
    async (input) => {
      const reply = await ingest("date=2026-12-20", "POST", input);
      expect(reply.status).toBe(400);
      expect(reply.body.calls).toBe(0);
      expect(db.calls).toEqual([]);
      expect(rest.calls).toEqual([]);
    },
  );

  it("keeps the scheduled default and accepts an explicit recovery with an empty object", async () => {
    for (const request of [
      () => ingest("", "GET"),
      () => ingest("date=2026-12-20&season=2026", "POST", "{}"),
    ]) {
      const { status, body } = await request();
      expect(status).toBe(200);
      expect(body.date).toBe("2026-12-20");
      expect(body.enriched).toBe(1);
    }
  });

  it.each([
    {},
    { response: null },
    { response: {} },
    { response: [{}] },
    { response: [fixture, fixture] },
    { response: [fixture, { ...fixture, fixture: { ...fixture.fixture, id: 8 } }] },
    { response: [{ ...fixture, league: { id: 39 } }] },
    { response: [{ ...fixture, fixture: { ...fixture.fixture, status: { short: "STALE" } } }] },
    { response: [{ ...fixture, fixture: { ...fixture.fixture, date: "2026-12-20" } }] },
    { response: [{ ...fixture, teams: { home: fixture.teams.home, away: fixture.teams.home } }] },
    { response: [{ ...fixture, goals: { home: 1.1, away: 0 } }] },
    { response: [{ ...fixture, goals: { home: -1, away: 0 } }] },
    { response: [{ ...fixture, goals: { home: null, away: 2 } }] },
    { response: [{ ...fixture, league: { id: 39, season: 2025 } }] },
    { response: [{ ...fixture, fixture: { ...fixture.fixture, date: "2026-12-19T15:00:00Z" } }] },
  ])("rejects a malformed fixtures answer instead of claiming a rest day (%j)", async (payload) => {
    provider["/fixtures"] = payload;
    const { status, body } = await ingest();
    expect(status).toBe(502);
    expect(body.ok).toBe(false);
    expect(ledger()[0].warnings).toEqual([expect.stringMatching(/fixture/i)]);
    expect(db.calls).toEqual([]);
  });

  it.each(["before", "after"])(
    "preserves a confirmed correction %s a malformed final",
    async (order) => {
      const bad = {
        ...fixture,
        fixture: { ...fixture.fixture, id: 8 },
        teams: { home: { id: 3, name: "East" }, away: { id: 4, name: "West" } },
        goals: { home: null, away: 0 },
      };
      provider["/fixtures"] = { response: order === "before" ? [fixture, bad] : [bad, fixture] };
      rest.observe.mockResolvedValueOnce({ count: 1, alerts: ["af_7"], superseded: [], held: 2 });
      const { status, body } = await ingest();
      expect(status).toBe(502);
      expect(body).toMatchObject({ ok: false, enriched: 0, finished: 1, heldContent: 2, calls: 2 });
      expect(rest.observe).toHaveBeenCalledTimes(1);
      expect(rest.observe.mock.calls[0][1].p_results).toEqual([
        expect.objectContaining({ id: "af_7" }),
      ]);
      expect(ledger()[0].warnings).toContainEqual(expect.stringMatching(/Conflicting final score/));
      expect(db.calls).toEqual([]);
      expect(rest.rpc).not.toHaveBeenCalled();
    },
  );

  it.each([
    { ...fixture, goals: null },
    { ...fixture, fixture: { ...fixture.fixture, id: 8 } },
    { ...fixture, fixture: { ...fixture.fixture, id: 8 }, goals: { home: null, away: 1 } },
    { ...fixture, fixture: { ...fixture.fixture, id: 8 }, teams: { home: fixture.teams.away } },
  ])("refuses to infer a correction from an ambiguous fixture or team", async (other) => {
    provider["/fixtures"] = { response: [fixture, other] };
    const { status, body } = await ingest();
    expect(status).toBe(502);
    expect(body).toMatchObject({ ok: false, finished: 0, enriched: 0, calls: 2 });
    expect(rest.observe).not.toHaveBeenCalled();
    expect(db.calls).toEqual([]);
  });

  it.each([
    null,
    { count: 0, alerts: [], superseded: [], held: 0 },
    { count: 1, alerts: ["unknown"], superseded: [], held: 0 },
    { count: 1, alerts: [], superseded: ["af_7"], held: 0 },
  ])("does not replace a match without the correct score receipt %#", async (response) => {
    rest.observe.mockResolvedValueOnce(response);
    const { body, status } = await ingest();
    expect(status).toBe(500);
    expect(body).toMatchObject({ ok: false, enriched: 0 });
    expect(rest.rpc).not.toHaveBeenCalled();
    expect(db.calls).toEqual([]);
    expect(ledger()[0].http_status).toBe(500);
  });

  it("reports a content incident even if every correction committed", async () => {
    rest.observe.mockResolvedValueOnce({ count: 1, alerts: ["af_7"], superseded: [], held: 1 });
    const { body, status } = await ingest();
    expect(status).toBe(409);
    expect(body).toMatchObject({ ok: false, heldContent: 1, finished: 1, enriched: 1 });
    expect(ledger()[0]).toMatchObject({
      http_status: 409,
      receipt: { outcome: "held", heldContent: 1 },
    });
    expect(completions()[0]).toMatchObject({ level: "error", ok: false, heldContent: 1 });
  });

  it("records the result before a refused timeline and accounts for held shows", async () => {
    provider["/fixtures/events"] = REFUSED;
    rest.observe.mockResolvedValueOnce({ count: 1, alerts: ["af_7"], superseded: [], held: 2 });
    const { body, status } = await ingest();
    expect(status).toBe(502);
    expect(rest.observe).toHaveBeenCalledWith(
      "observe_finished_scores",
      {
        p_results: [
          expect.objectContaining({
            id: "af_7",
            home_score: 1,
            away_score: 0,
            season: 2026,
            league_id: "af_39",
          }),
        ],
        p_started_at: "2026-12-21T00:15:00.000Z",
        p_secondary_dispute: false,
      },
      30_000,
    );
    expect(body).toMatchObject({ ok: false, heldContent: 2 });
    expect(body.warnings).toContainEqual(expect.stringMatching(/Held 2 published/));
    expect(ledger()[0].warnings).toEqual(body.warnings);
    expect(ledger()[0].receipt).toMatchObject({
      outcome: "incomplete",
      rejected: 1,
      heldContent: 2,
    });
    expect(rest.rpc).not.toHaveBeenCalled();
  });

  it("submits the same single goal on recovery and two replays after a refused scheduled run", async () => {
    provider["/fixtures"] = REFUSED;
    expect((await ingest("", "GET")).status).toBe(502);
    expect(db.calls).toHaveLength(0);
    provider["/fixtures"] = { response: [fixture] };
    for (let attempt = 0; attempt < 3; attempt++) {
      expect((await ingest()).body).toMatchObject({ ok: true, finished: 1, enriched: 1 });
      expect(rest.rpc).toHaveBeenLastCalledWith(
        "store_finished_match",
        expect.objectContaining({
          p_match: expect.objectContaining({
            id: "af_7",
            season: 2026,
            home_score: 1,
            away_score: 0,
          }),
          p_events: [expect.objectContaining({ match_id: "af_7", type: "goal" })],
          p_players: [{ id: "af_11", name: "Scorer", team_id: "af_1" }],
          p_context: expect.objectContaining({ match_id: "af_7" }),
        }),
        30_000,
      );
    }
    expect(rest.rpc).toHaveBeenCalledTimes(3);
    expect(ledger().map((r) => r.http_status)).toEqual([502, 200, 200, 200]);
    expect(ledger().map((run) => run.coverage_date)).toEqual(Array(4).fill("2026-12-20"));
    expect(completions().filter((entry) => !entry.ok)).toHaveLength(1);
    expect(completions().filter((entry) => entry.ok)).toHaveLength(3);
  });

  it("answers 502 and records the run when the fixtures request is refused", async () => {
    provider["/fixtures"] = REFUSED;
    const { status, body } = await ingest();
    expect(status).toBe(502);
    expect(body).toMatchObject({ ok: false, finished: 0, date: "2026-12-20", season: 2026 });
    expect(body.warnings.join(" ")).toContain("Free plans do not have access");
    expect(ledger()).toHaveLength(1);
    expect(ledger()[0]).toMatchObject({ coverage_date: "2026-12-20", finished: 0, calls: 2 });
    expect(JSON.stringify(ledger()[0].warnings)).toContain("Free plans");
    expect(completions()).toEqual([expect.objectContaining({ ok: false, level: "error" })]);
  });

  it("answers 200 and still records the run on a day with no match", async () => {
    provider["/fixtures"] = { response: [] };
    const { status, body } = await ingest();
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, result: "no_fixtures", finished: 0, warnings: [] });
    expect(ledger()).toEqual([expect.objectContaining({ finished: 0, enriched: 0, warnings: [] })]);
    expect(completions()).toEqual([expect.objectContaining({ ok: true, finished: 0 })]);
  });

  it("distinguishes two successful zero-match mornings after the HTTP reply has gone", async () => {
    provider["/fixtures"] = { response: [] };
    await ingest("", "GET");
    provider["/fixtures"] = {
      response: [
        {
          ...fixture,
          fixture: { ...fixture.fixture, status: { short: "PST" } },
          goals: { home: null, away: null },
        },
      ],
    };
    await ingest();
    expect(ledger().map((row) => row.receipt)).toEqual([
      expect.objectContaining({ method: "GET", outcome: "no_fixtures", crosscheck: null }),
      expect.objectContaining({ method: "POST", outcome: "no_finals", crosscheck: null }),
    ]);
    expect(completions().map((log) => log.receipt)).toEqual(ledger().map((row) => row.receipt));
  });

  it("keeps unconfirmed scores and warnings separate from the intake result", async () => {
    await ingest();
    expect(ledger()[0].receipt).toEqual({
      method: "POST",
      season: 2026,
      outcome: "stored",
      crosscheck: { agreed: 0, disagreed: 0, unmatched: 1 },
      heldContent: 0,
      rejected: 0,
      lostWrites: 0,
    });
    expect(completions()[0].receipt).toEqual(ledger()[0].receipt);
  });

  it("keeps a structured refusal even when the database ledger fails", async () => {
    provider["/leagues"] = REFUSED;
    rest.fail = (path) => path === "ingest_runs";
    const { status, body } = await ingest("", "GET");
    expect(status).toBe(503);
    expect(body.ledgerConfirmed).toBe(false);
    expect(completions()[0]).toMatchObject({
      receipt: { method: "GET", outcome: "coverage_unconfirmed", crosscheck: null },
      ledgerConfirmed: false,
    });
  });

  it("records the run when the provider has no event coverage", async () => {
    provider["/leagues"] = REFUSED;
    const { status, body } = await ingest();
    expect(status).toBe(503);
    expect(body.ok).toBe(false);
    expect(ledger()).toHaveLength(1);
  });

  it("records a preflight transport refusal without echoing socket errors", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("socket closed");
    });
    const { status, body } = await ingest();
    expect(status).toBe(503);
    expect(body).toMatchObject({ ok: false, calls: 3 });
    expect(body.warnings.join(" ")).toContain("unreachable");
    expect(ledger()).toHaveLength(1);
  });

  it("stores a finished match and says so", async () => {
    const { status, body } = await ingest();
    expect(body).toMatchObject({ ok: true, finished: 1, enriched: 1, ledgerConfirmed: true });
    expect(status).toBe(200);
    expect(ledger()[0]).toMatchObject({ finished: 1, enriched: 1 });
  });

  it("does not fail a good run because its ledger could not be written", async () => {
    rest.fail = (path) => path === "ingest_runs";
    const { status, body } = await ingest();
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, finished: 1, enriched: 1, ledgerConfirmed: false });
    expect(body.warnings.join(" ")).toContain("Ingest ledger unavailable");
  });
});

describe("a refused database write", () => {
  it.each(["leagues", "teams"])("on %s ends the run as a failure", async (table) => {
    refuse(table);
    const { status, body } = await ingest();
    expect(status).toBe(500);
    expect(body.ok).toBe(false);
    expect(body.error).toContain(table);
    expect(eventCalls()).toEqual([]);
  });

  it.each(["matches", "players", "match_events", "match_context", "match_stats"])(
    "reports no committed enrichment when the transaction fails on %s",
    async (table) => {
      rest.rpc.mockRejectedValueOnce(new Error("refused " + table));
      const { status, body } = await ingest();
      expect(status).toBe(500);
      expect(body).toMatchObject({ ok: false, finished: 1, enriched: 0, lostWrites: ["af_7"] });
      expect(ledger()[0]).toMatchObject({ http_status: 500, enriched: 0 });
      expect(body.warnings.join(" ")).toContain(table);
      expect(eventCalls()).toEqual([]);
      expect(rest.rpc).toHaveBeenCalledOnce();
    },
  );

  it("refuses to claim a committed match without the database count", async () => {
    rest.rpc.mockResolvedValueOnce(null);
    const { status, body } = await ingest();
    expect(status).toBe(500);
    expect(body).toMatchObject({ ok: false, enriched: 0 });
    expect(eventCalls()).toEqual([]);
  });

  it("commits the other match if one snapshot cannot be stored", async () => {
    provider["/fixtures"] = {
      response: [
        fixture,
        {
          ...fixture,
          fixture: { ...fixture.fixture, id: 8 },
          teams: { home: { id: 3, name: "New Town" }, away: { id: 4, name: "New City" } },
        },
      ],
    };
    rest.rpc.mockRejectedValueOnce(new Error("transaction aborted"));
    const { status, body } = await ingest();
    expect(status).toBe(500);
    expect(body).toMatchObject({ ok: false, finished: 2, enriched: 1, lostWrites: ["af_7"] });
    expect(rest.rpc).toHaveBeenCalledTimes(2);
  });

  it.each([
    REFUSED,
    { response: [] },
    { response: [null] },
    { response: [goal, goal] },
    { response: [{ ...goal, team: { id: 2 } }] },
    { response: [{ ...goal, team: { id: 3 } }] },
    { response: [{ ...goal, time: { elapsed: -1 } }] },
    { response: [{ ...goal, type: "unknown" }] },
  ])("withholds the entire snapshot for incomplete events (%j)", async (payload) => {
    provider["/fixtures/events"] = payload;
    const { status, body } = await ingest();
    expect(status).toBe(502);
    expect(body).toMatchObject({ ok: false, finished: 1, enriched: 0, rejected: ["af_7"] });
    expect(rest.rpc).not.toHaveBeenCalled();
  });

  it("accepts a legitimate nil-nil but keeps a denied events request distinct", async () => {
    provider["/fixtures"] = { response: [{ ...fixture, goals: { home: 0, away: 0 } }] };
    provider["/fixtures/events"] = { response: [] };
    expect((await ingest()).body).toMatchObject({ ok: true, finished: 1, enriched: 1 });
    provider["/fixtures/events"] = REFUSED;
    expect((await ingest()).status).toBe(502);
    expect(rest.rpc).toHaveBeenCalledOnce();
  });

  it("keeps the entrant as actor and maps the withdrawn keeper to the assist ID", async () => {
    const sub = {
      ...goal,
      type: "subst",
      player: { id: 12, name: "Keeper" },
      assist: { id: 13, name: "Entrant" },
    };
    provider["/fixtures/events"] = { response: [goal, sub] };
    provider["/fixtures/lineups"] = {
      response: [{ team: { id: 1 }, startXI: [{ player: { id: 12, name: "Keeper", pos: "G" } }] }],
    };
    await ingest();
    expect(rest.rpc.mock.calls[0][1].p_events[1]).toMatchObject({
      type: "sub",
      player_id: "af_13",
      assist_player_id: "af_12",
    });
    expect(rest.rpc.mock.calls[0][1].p_context.home_gk_subbed).toBe(true);
  });

  it("excludes post-match and stale tables from the ranking on replay", async () => {
    await ingest();
    const path = rest.calls.find((c) => c.path.startsWith("standings_snapshots?"))?.path;
    expect(path).toContain("captured_at=lt.2026-12-20T00:00:00.000Z");
    expect(path).toContain("captured_at=gte.2026-12-13T00:00:00.000Z");
  });

  it("distinguishes postponed fixtures from an empty calendar", async () => {
    provider["/fixtures"] = {
      response: [
        {
          ...fixture,
          fixture: { ...fixture.fixture, status: { short: "PST" } },
          goals: { home: null, away: null },
        },
      ],
    };
    expect((await ingest()).body).toMatchObject({ ok: true, result: "no_finals", enriched: 0 });
    expect(rest.rpc).not.toHaveBeenCalled();
  });

  it("saves a disagreement with the match so selection can withhold it", async () => {
    vi.stubEnv("FOOTBALL_DATA_KEY", "fixture");
    provider["/v4/competitions/PL/matches"] = {
      matches: [
        {
          status: "FINISHED",
          competition: { code: "PL" },
          utcDate: fixture.fixture.date,
          homeTeam: fixture.teams.home,
          awayTeam: fixture.teams.away,
          score: { fullTime: { home: 0, away: 2 } },
        },
      ],
    };
    const { body } = await ingest();
    expect(body.crosscheck).toEqual({ agreed: 0, disagreed: 1, unmatched: 0 });
    expect(rest.rpc.mock.calls[0][1].p_context.feeds_agree).toBe(false);
  });

  it.each(["incomplete", "mixed", "teams write failed"])(
    "records a contrary score before the rest of the match can fail (%s)",
    async (issue) => {
      vi.stubEnv("FOOTBALL_DATA_KEY", "fixture");
      const other = {
        ...fixture,
        fixture: { ...fixture.fixture, id: 8 },
        teams: { home: { id: 3, name: "East FC" }, away: { id: 4, name: "West County" } },
      };
      const finals = issue === "mixed" ? [fixture, other] : [fixture];
      provider["/fixtures"] = { response: finals };
      provider["/fixtures/events"] = { response: [] };
      if (issue === "teams write failed") refuse("teams");
      provider["/v4/competitions/PL/matches"] = {
        matches: finals.map((f) => ({
          status: "FINISHED",
          competition: { code: "PL" },
          utcDate: f.fixture.date,
          homeTeam: f.teams.home,
          awayTeam: f.teams.away,
          score: { fullTime: { home: 1, away: f === fixture ? 1 : 0 } },
        })),
      };
      for (const _fixture of finals)
        rest.observe.mockResolvedValueOnce({ count: 1, alerts: [], superseded: [], held: 0 });
      rest.observe.mockResolvedValueOnce({ count: 1, alerts: ["af_7"], superseded: [], held: 1 });
      const { status, body } = await ingest();
      expect(status).toBe(issue === "teams write failed" ? 500 : 502);
      expect(rest.observe).toHaveBeenNthCalledWith(
        finals.length + 1,
        "observe_finished_scores",
        expect.objectContaining({
          p_secondary_dispute: true,
          p_results: [expect.objectContaining({ id: "af_7" })],
        }),
        expect.any(Number),
      );
      expect(body).toMatchObject({ ok: false, heldContent: 1, enriched: finals.length - 1 });
      expect(ledger()[0].warnings).toContainEqual(
        expect.stringMatching(/CROSS-CHECK DISAGREEMENT/),
      );
      if (issue !== "teams write failed")
        expect(body.crosscheck).toEqual({ agreed: finals.length - 1, disagreed: 1, unmatched: 0 });
      if (issue === "mixed")
        expect(rest.rpc.mock.calls[0][1].p_context).toMatchObject({
          match_id: "af_8",
          feeds_agree: true,
        });
    },
  );

  it("returns a content incident for a revised estimate, including the affected releases", async () => {
    rest.fetchEstimate.mockResolvedValue({ model: "Local", homeXg: 1.7, awayXg: 0.2 });
    rest.estimate.mockResolvedValue({ match: "af_7", source: "localmodel", held: 2 });
    const { status, body } = await ingest();
    expect(status).toBe(409);
    expect(body).toMatchObject({ ok: false, heldContent: 2, estimates: 1, enriched: 1 });
    expect(body.warnings.join(" ")).toMatch(/revised estimate.*af_7/i);
    expect(rest.estimate).toHaveBeenCalledWith(
      "store_match_estimate",
      {
        p_estimate: {
          match_id: "af_7",
          source_id: "localmodel",
          model: "Local",
          rights_basis: "unlicensed",
          home_xg: 1.7,
          away_xg: 0.2,
        },
        p_started_at: expect.any(String),
      },
      expect.any(Number),
    );
    expect(ledger()[0].http_status).toBe(409);
  });
  it("reports an unconfirmed estimate write for the correct fixture", async () => {
    rest.fetchEstimate.mockResolvedValue({ model: "Local", homeXg: 1.7, awayXg: 0.2 });
    rest.estimate.mockResolvedValue({ match: "af_8", source: "localmodel", held: 0 });
    const { status, body } = await ingest();
    expect(status).toBe(500);
    expect(body).toMatchObject({ ok: false, estimates: 0, enriched: 1, lostWrites: ["af_7"] });
    expect(body.warnings.join(" ")).toContain("Unconfirmed estimate");
  });
  it("skips an empty source response instead of erasing a reviewed estimate", async () => {
    rest.fetchEstimate.mockResolvedValue({ model: "Local", homeXg: null, awayXg: null });
    const { body } = await ingest();
    expect(body.estimates).toBe(0);
    expect(rest.estimate).not.toHaveBeenCalled();
    expect(
      rest.calls.find(
        (r) => r.path.startsWith("source_match_estimates") && r.init?.method === "POST",
      ),
    ).toBeUndefined();
  });

  it("does not cache an unanswered head to head request as a pair that never met", async () => {
    provider["/fixtures/headtohead"] = REFUSED;
    const { body } = await ingest();
    expect(body.ok).toBe(true);
    expect(db.calls.some((call) => call.table === "h2h_cache" && call.op === "upsert")).toBe(false);
  });
});

describe("optional evidence and receipts", () => {
  it.each([
    [null],
    [{ team: { id: 3 }, statistics: [{ type: "Total Shots", value: 20 }] }],
    [{ team: { id: 1 }, statistics: [null] }],
    [
      {
        team: { id: 1 },
        statistics: [
          { type: "Total Shots", value: 6 },
          { type: "total_shots", value: 2 },
        ],
      },
    ],
  ])("does not attach a malformed optional row to an otherwise valid match (%j)", async (row) => {
    provider["/fixtures/statistics"] = { response: [row] };
    provider["/fixtures/lineups"] = { response: [null] };
    provider["/fixtures/headtohead"] = { response: [{ fixture, league: fixture.league }] };
    const { body } = await ingest();
    expect(body).toMatchObject({ ok: true, enriched: 1, crosscheck: { unmatched: 1 } });
    expect(body.warnings.join(" ")).toContain("Missing or malformed");
    expect(body.warnings.join(" ")).toContain("Invalid past meetings");
    expect(rest.rpc.mock.calls[0][1].p_stats).toBeNull();
    expect(ledger()[0].request_id).toBe(body.requestId);
    expect(body.requestId).toBeTruthy();
  });
  it("fails intake without credit for a contradictory partial timeline that put content on hold", async () => {
    rest.rpc.mockResolvedValueOnce({ rejected: "partial_events", held: 2 });
    const { status, body } = await ingest();
    expect(status).toBe(502);
    expect(body).toMatchObject({
      ok: false,
      finished: 1,
      enriched: 0,
      heldContent: 2,
      rejected: ["af_7"],
      lostWrites: [],
    });
    expect(ledger()[0]).toMatchObject({ http_status: 502, enriched: 0 });
    expect(body.warnings.join(" ")).toMatch(/partial timeline.*af_7/i);
  });
  it.each([
    { rejected: "partial_events", held: -1 },
    { rejected: "partial_events", held: 1, events: 1, withheld: [] },
  ] as const)("does not count a malformed timeline refusal %j", async (reply) => {
    rest.rpc.mockResolvedValueOnce(reply);
    const { status, body } = await ingest();
    expect(status).toBe(500);
    expect(body).toMatchObject({ ok: false, enriched: 0, lostWrites: ["af_7"] });
  });

  it("reports a content hold when match details change without a new final score", async () => {
    rest.rpc.mockResolvedValueOnce({ events: 1, withheld: [], held: 2 });
    const { status, body } = await ingest();
    expect(status).toBe(409);
    expect(body).toMatchObject({ ok: false, finished: 1, enriched: 1, heldContent: 2 });
    expect(body.warnings).toContainEqual(expect.stringMatching(/content incident.*match details/i));
    expect(ledger()[0]).toMatchObject({ http_status: 409, warnings: body.warnings });
    expect(completions()[0]).toMatchObject({ level: "error", heldContent: 2 });
  });
  it.each([undefined, -1, 2.5, "1"])(
    "rejects an unconfirmed detail hold count %s",
    async (held) => {
      rest.rpc.mockResolvedValueOnce({ events: 1, withheld: [], held });
      const { status, body } = await ingest();
      expect(status).toBe(500);
      expect(body).toMatchObject({ ok: false, enriched: 0 });
      expect(ledger()[0].http_status).toBe(500);
    },
  );

  it("preserves the match and reports a withheld measurement to the operator", async () => {
    rest.rpc.mockResolvedValueOnce({ events: 1, withheld: ["home_shots", "possession"], held: 0 });
    const { status, body } = await ingest();
    expect(status).toBe(200);
    expect(body).toMatchObject({ enriched: 1, finished: 1 });
    expect(body.warnings).toContainEqual(
      expect.stringMatching(/withheld.*home_shots, possession/i),
    );
    expect(ledger()[0].warnings).toEqual(body.warnings);
  });

  it("keeps genuine zeroes, omits unreadable fields and records partial coverage", async () => {
    provider["/fixtures/statistics"] = {
      response: [
        {
          team: { id: 1 },
          statistics: [
            { type: "Total Shots", value: 0 },
            { type: "Expected Goals", value: " " },
            { type: "Ball Possession", value: "94%" },
          ],
        },
      ],
    };
    const { body } = await ingest();
    expect(rest.rpc.mock.calls[0][1].p_stats).toEqual({
      match_id: "af_7",
      home_shots: 0,
      home_possession: 94,
      source: "api-football",
    });
    expect(body.warnings.join(" ")).toContain("Unreadable statistics");
  });
  it("reports contradictory independent matches as unconfirmed", async () => {
    vi.stubEnv("FOOTBALL_DATA_KEY", "fixture");
    provider["/v4/competitions/PL/matches"] = {
      matches: [1, 2].map((home) => ({
        status: "FINISHED",
        competition: { code: "PL" },
        utcDate: fixture.fixture.date,
        homeTeam: fixture.teams.home,
        awayTeam: fixture.teams.away,
        score: { fullTime: { home, away: 0 } },
      })),
    };
    const { body } = await ingest();
    expect(body.crosscheck).toEqual({ agreed: 0, disagreed: 0, unmatched: 1 });
    expect(rest.rpc.mock.calls[0][1].p_context.feeds_agree).toBeNull();
  });
});

it("records the scorer for the conceding side on an own goal", async () => {
  provider["/fixtures/events"] = { response: [{ ...goal, detail: "Own Goal" }] };
  await ingest();
  expect(rest.rpc.mock.calls[0][1]).toMatchObject({
    p_events: [{ type: "own_goal", team_id: "af_1" }],
    p_players: [{ team_id: "af_2" }],
  });
});

it("never writes a partial or cross-season table", async () => {
  provider["/standings"] = {
    response: [
      { league: { id: 39, season: 2025, standings: [[{ team: fixture.teams.home, rank: 1 }]] } },
    ],
  };
  const { body } = await ingest();
  expect(body).toMatchObject({ ok: true, standings: 0 });
  expect(body.warnings.join(" ")).toContain("invalid table");
  expect(
    rest.calls.some(
      (call) => call.path.startsWith("standings_snapshots") && call.init?.method === "POST",
    ),
  ).toBe(false);
});

it.each([
  ["no key", "", undefined, "FOOTBALL_DATA_KEY is not set"],
  ["no list", "fixture", {}, "sent no match list"],
  ["an empty list", "fixture", { matches: [] }, "listed no matches"],
])("says why the second score is missing: %s", async (_case, key, answer, reason) => {
  vi.stubEnv("FOOTBALL_DATA_KEY", key);
  if (answer) provider["/v4/competitions/PL/matches"] = answer;
  const { body } = await ingest();
  expect(body.crosscheck).toMatchObject({ agreed: 0, unmatched: 1 });
  expect(body.warnings.join(" ")).toContain(reason);
});

describe("which result was independently confirmed", () => {
  const second = {
    status: "FINISHED",
    competition: { code: "PL" },
    utcDate: fixture.fixture.date,
    homeTeam: fixture.teams.home,
    awayTeam: fixture.teams.away,
    score: { fullTime: { home: 1, away: 0 } },
  };
  it.each([
    { utcDate: "2025-09-20T15:00:00Z" },
    { utcDate: "2026-12-20" },
    { utcDate: undefined },
    { competition: { code: "EL" } },
    { competition: undefined },
    { homeTeam: { name: "Home" } },
    { awayTeam: { name: "Away City Reserves" } },
  ])("keeps the second score unknown for a different or uncertain fixture %j", async (patch) => {
    vi.stubEnv("FOOTBALL_DATA_KEY", "fixture");
    provider["/v4/competitions/PL/matches"] = { matches: [{ ...second, ...patch }] };
    const { body } = await ingest();
    expect(body.crosscheck).toEqual({ agreed: 0, disagreed: 0, unmatched: 1 });
    expect(rest.rpc.mock.calls[0][1].p_context.feeds_agree).toBeNull();
  });
  it.each([
    ["PL", { agreed: 1, disagreed: 0, unmatched: 0 }],
    ["EL", { agreed: 0, disagreed: 0, unmatched: 1 }],
  ])("reads the competition from the list when a row omits it (%s)", async (code, expected) => {
    vi.stubEnv("FOOTBALL_DATA_KEY", "fixture");
    const { competition: _omitted, ...row } = second;
    provider["/v4/competitions/PL/matches"] = { competition: { code }, matches: [row] };
    const { body } = await ingest();
    expect(body.crosscheck).toEqual(expected);
    if (code === "EL") expect(body.warnings.join(" ")).toContain("competition.code");
  });
  it("matches only the unambiguous competition and date after normalising club suffixes", async () => {
    vi.stubEnv("FOOTBALL_DATA_KEY", "fixture");
    provider["/v4/competitions/PL/matches"] = {
      matches: [
        { ...second, utcDate: "2025-12-20T15:00:00Z" },
        { ...second, homeTeam: { name: "Home Town FC" } },
      ],
    };
    expect((await ingest()).body.crosscheck).toEqual({ agreed: 1, disagreed: 0, unmatched: 0 });
    expect(rest.rpc.mock.calls[0][1].p_context.feeds_agree).toBe(true);
  });
  it.each([
    { type: "subst", player: null, assist: { id: 14, name: "Entrant" } },
    { type: "subst", player: { name: "Unnamed" }, assist: { id: 14, name: "Entrant" } },
    { type: "Card", detail: "Red Card", player: { id: 12, name: "Starter" } },
    { type: "Card", detail: "Second Yellow card", player: { id: 12, name: "Starter" } },
  ])("withholds individual keeper credit for uncertain or incomplete minutes %j", async (event) => {
    provider["/fixtures/events"] = {
      response: [goal, { ...goal, time: { elapsed: 72 }, ...event }],
    };
    provider["/fixtures/lineups"] = {
      response: [{ team: { id: 1 }, startXI: [{ player: { id: 12, name: "Starter", pos: "G" } }] }],
    };
    await ingest();
    const ctx = rest.rpc.mock.calls[0][1].p_context;
    expect(ctx.home_gk_name && ctx.home_gk_subbed === false).toBeFalsy();
  });
});

describe("the run ends before the 800 second platform limit", () => {
  it("leaves a terminal receipt on an overrun, never a false rest day", async () => {
    const paths: string[] = [];
    vi.stubGlobal("fetch", async (input: string) => {
      const path = new URL(input).pathname;
      paths.push(path);
      if (path === "/fixtures") {
        vi.setSystemTime(Date.now() + 736_000);
        return Response.json({ response: [] });
      }
      return Response.json(provider[path] ?? { response: [] });
    });
    const { status, body } = await ingest();
    expect(status).toBe(504);
    expect(body).toMatchObject({
      ok: false,
      calls: 2,
      enriched: 0,
      error: expect.stringMatching(/deadline/i),
    });
    expect(paths).toEqual(["/leagues", "/fixtures"]);
    expect(ledger()).toEqual([
      expect.objectContaining({ http_status: 504, calls: 2, enriched: 0 }),
    ]);
    expect(rest.calls.at(-1)?.init).toMatchObject({ timeoutMs: 15_000 });
    expect(db.calls).toHaveLength(0);
    expect(completions()).toHaveLength(1);
  });

  it("preserves confirmed progress and starts no optional work after the deadline", async () => {
    rest.rpc.mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 736_000);
      return { events: 1, withheld: [], held: 0 };
    });
    const { status, body } = await ingest();
    expect(status).toBe(504);
    expect(body).toMatchObject({ ok: false, calls: 5, enriched: 1, finished: 1 });
    expect(rest.rpc).toHaveBeenCalledOnce();
    expect(db.calls.filter((c) => c.table === "h2h_cache")).toHaveLength(0);
    expect(ledger()).toEqual([expect.objectContaining({ http_status: 504, enriched: 1 })]);
  });
});

describe("missed days are read again behind tonight's", () => {
  const TONIGHT = "2026-12-20";
  type Game = { id: number; day: string; status?: string };
  const row = ({ id, day, status = "FT" }: Game) => ({
    ...fixture,
    fixture: { id, date: `${day}T15:00:00Z`, status: { short: status } },
    goals: status === "FT" ? fixture.goals : { home: null, away: null },
  });
  let season: Game[];
  let asked: string[];
  let hosts: Set<string>;
  let answerFor: (path: string, params: URLSearchParams) => unknown;
  let headers: Record<string, string>;

  beforeEach(() => {
    showWork.mockClear();
    asked = [];
    hosts = new Set();
    headers = {};
    answerFor = () => undefined;
    season = [{ id: 7, day: TONIGHT }];
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      hosts.add(url.hostname);
      asked.push(url.pathname + url.search);
      const special = answerFor(url.pathname, url.searchParams);
      const day = url.searchParams.get("date");
      const usual =
        url.pathname === "/fixtures"
          ? { response: season.filter((game) => !day || game.day === day).map(row) }
          : (provider[url.pathname] ?? { response: [] });
      return new Response(JSON.stringify(special ?? usual), { headers });
    });
  });

  const days = (...list: string[]) => list.map((day, n) => ({ id: 100 + n, day }));
  const readDays = () =>
    asked.flatMap((path) => /^\/fixtures\?.*date=(\S+)$/.exec(path)?.[1] ?? []);
  const nightly = () => ingest("", "GET");

  it("reads missed match days oldest first and says what came of the run", async () => {
    season.push(...days("2026-10-26", "2026-10-25", "2026-12-14"));
    // A postponed game and one still to come are not missed days.
    season.push({ id: 201, day: "2026-11-02", status: "PST" });
    season.push({ id: 202, day: "2026-12-27", status: "NS" });
    const { status, body } = await nightly();
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, date: TONIGHT, finished: 1, enriched: 1 });
    expect(readDays()).toEqual([TONIGHT, "2026-10-25", "2026-10-26", "2026-12-14"]);
    expect(body.days).toEqual({
      expected: 4,
      read: 4,
      refused: 0,
      empty: 0,
      waiting: 0,
      stuck: [],
      kept: [],
      stopped: null,
    });
    // Each day leaves its own receipt, marked as catch-up, with its own count.
    expect(ledger().map((entry) => [entry.coverage_date, entry.receipt])).toEqual([
      [TONIGHT, expect.not.objectContaining({ catchUp: true })],
      ["2026-10-25", expect.objectContaining({ catchUp: true, outcome: "stored" })],
      ["2026-10-26", expect.objectContaining({ catchUp: true, outcome: "stored" })],
      ["2026-12-14", expect.objectContaining({ catchUp: true, outcome: "stored" })],
    ]);
    expect(ledger()[1].calls).toBe(4);
    expect(rest.rpc.mock.calls.map(([, args]) => args.p_match.id)).toEqual([
      "af_7",
      "af_101",
      "af_100",
      "af_102",
    ]);
  });

  it("asks for nothing once every match is stored", async () => {
    season.push(...days("2026-10-25", "2026-10-26"));
    rest.stored = ["af_100", "af_101"];
    const { body } = await nightly();
    expect(readDays()).toEqual([TONIGHT]);
    expect(body.days).toMatchObject({ expected: 1, read: 1, waiting: 0, stopped: null });
  });

  it("reads a day again when only some of its matches are stored", async () => {
    season.push(...days("2026-10-25", "2026-10-25"));
    season[2] = { ...season[2], id: 101 };
    rest.stored = ["af_100"];
    await nightly();
    expect(readDays()).toEqual([TONIGHT, "2026-10-25"]);
  });

  it("never reads a day again while its show is out", async () => {
    season.push(...days("2026-10-25", "2026-10-26"));
    rest.published = ["2026-10-25"];
    const { status, body } = await nightly();
    expect(status).toBe(200);
    expect(readDays()).toEqual([TONIGHT, "2026-10-26"]);
    expect(body.days).toMatchObject({ read: 2, waiting: 0, kept: ["2026-10-25"], stopped: null });
  });

  it("reads no old day when it cannot tell which shows are out", async () => {
    season.push(...days("2026-10-25"));
    rest.fail = (path) => path.startsWith("daily_drops?");
    const { body } = await nightly();
    expect(readDays()).toEqual([TONIGHT]);
    expect(body.days.stopped).toBe("records_unreadable");
  });

  it("reads at most five a night and says how many wait", async () => {
    season.push(...days(...Array.from({ length: 9 }, (_, n) => `2026-11-0${n + 1}`)));
    const { body } = await nightly();
    expect(readDays()).toHaveLength(6);
    expect(readDays()[1]).toBe("2026-11-01");
    expect(body.days).toMatchObject({ expected: 6, read: 6, waiting: 4, stopped: null });
  });

  it("stops at the first plan refusal", async () => {
    season.push(...days("2026-10-25", "2026-10-26", "2026-10-27"));
    answerFor = (path, params) =>
      path === "/fixtures" && params.get("date") === "2026-10-26" ? REFUSED : undefined;
    const { status, body } = await nightly();
    expect(status).toBe(200);
    expect(readDays()).toEqual([TONIGHT, "2026-10-25", "2026-10-26"]);
    expect(body.days).toMatchObject({
      expected: 3,
      read: 2,
      refused: 1,
      waiting: 2,
      stopped: "plan_refused",
    });
  });

  it("stops when the day's requests are spent", async () => {
    season.push(...days("2026-10-25", "2026-10-26"));
    answerFor = (path, params) =>
      path === "/fixtures/statistics" && params.get("fixture") === "100"
        ? { errors: { requests: "You have reached the request limit for the day" } }
        : undefined;
    const { body } = await nightly();
    expect(readDays()).toEqual([TONIGHT, "2026-10-25"]);
    expect(body.days.stopped).toBe("daily_limit");
  });

  it("leaves the day's last requests alone", async () => {
    season.push(...days("2026-10-25"));
    headers = { "x-ratelimit-requests-remaining": "499" };
    const { body } = await nightly();
    expect(readDays()).toEqual([TONIGHT]);
    expect(body.days.stopped).toBe("daily_reserve");
  });

  it("does not start behind a failed night, and names a plan refusal", async () => {
    season.push(...days("2026-10-25"));
    provider["/leagues"] = REFUSED;
    const { status, body } = await nightly();
    expect(status).toBe(503);
    expect(asked).toHaveLength(1);
    expect(body.days).toMatchObject({
      expected: 1,
      read: 0,
      refused: 1,
      waiting: null,
      stopped: "plan_refused",
    });
  });

  it("leaves old days alone when tonight's own match could not be stored", async () => {
    season.push(...days("2026-10-25"));
    provider["/fixtures/events"] = { response: [{ type: "unknown" }] };
    const { status, body } = await nightly();
    expect(status).toBe(502);
    expect(readDays()).toEqual([TONIGHT]);
    expect(body.days).toMatchObject({ expected: 1, read: 0, refused: 1, stopped: null });
  });

  it("does not catch up from a manual recovery", async () => {
    season.push(...days("2026-10-25"));
    const { body } = await ingest(`date=${TONIGHT}`);
    expect(readDays()).toEqual([TONIGHT]);
    expect(body.days).toMatchObject({ expected: 1, read: 1, waiting: null });
  });

  it("carries on past one bad day, and later puts it behind the others", async () => {
    season.push(...days("2026-10-25", "2026-10-26"));
    answerFor = (path, params) =>
      path === "/fixtures/events" && params.get("fixture") === "100"
        ? { response: [{ type: "unknown" }] }
        : undefined;
    const first = await nightly();
    expect(first.body.days).toMatchObject({ read: 2, refused: 1, waiting: 1, stuck: [] });

    asked = [];
    rest.attempts = [1, 2, 3].map((n) => ({
      coverage_date: "2026-10-25",
      started_at: `2026-12-1${n}T00:16:00Z`,
    }));
    const later = await nightly();
    expect(readDays()).toEqual([TONIGHT, "2026-10-26", "2026-10-25"]);
    expect(later.body.days.stuck).toEqual(["2026-10-25"]);
  });

  it.each([
    ["an empty season", { response: [] }],
    ["one unreadable row", { response: [{ fixture: { id: 1 } }] }],
  ])("guesses nothing from %s", async (_, calendar) => {
    answerFor = (path, params) =>
      path === "/fixtures" && !params.has("date") ? calendar : undefined;
    const { status, body } = await nightly();
    expect(status).toBe(200);
    expect(readDays()).toEqual([TONIGHT]);
    expect(body.days).toMatchObject({ waiting: null, stopped: "calendar_unreadable" });
  });

  it("turns the run red and stops when an old correction withdraws a show", async () => {
    season.push(...days("2026-10-25", "2026-10-26"));
    rest.observe.mockImplementation(async (_name, args) => ({
      count: 1,
      alerts: [],
      superseded: [],
      held: args.p_results[0].id === "af_100" ? 1 : 0,
    }));
    const { status, body } = await nightly();
    expect(status).toBe(409);
    expect(body).toMatchObject({ ok: false, heldContent: 1 });
    expect(body.days.stopped).toBe("content_held");
    expect(readDays()).toEqual([TONIGHT, "2026-10-25"]);
  });

  it("stores old match facts and starts no show, model, voice or push", async () => {
    season.push(...days("2026-10-25", "2026-10-26"));
    const { body } = await nightly();
    expect(body.days.read).toBe(3);
    // Only the match-data provider was contacted.
    expect([...hosts]).toEqual(["v3.football.api-sports.io"]);
    // Only match facts and receipts were written.
    const written = rest.calls.filter((call) => call.init?.method === "POST").map((c) => c.path);
    expect(new Set(written.map((path) => path.split("?")[0]))).toEqual(
      new Set(["ingest_runs", "provider_stat_presence"]),
    );
    expect(new Set(db.calls.map((call) => call.table))).toEqual(
      new Set(["leagues", "teams", "h2h_cache"]),
    );
    expect(new Set(rest.rpc.mock.calls.map(([name]) => name))).toEqual(
      new Set(["store_finished_match"]),
    );
    expect(showWork).not.toHaveBeenCalled();
    // The estimates source and the table are tonight's alone.
    expect(rest.fetchEstimate).toHaveBeenCalledTimes(1);
    expect(asked.filter((path) => path.startsWith("/standings"))).toHaveLength(1);

    // The show run that follows at 04:45 UTC asks for yesterday, never for a
    // day because it is new in the database.
    const { editorialRequest } = await import("@/lib/api/editorial-request");
    expect(editorialRequest(new URLSearchParams(), new Date("2026-12-21T04:45:00Z"))).toMatchObject(
      { coverageDate: TONIGHT, matchId: undefined },
    );
  });

  it("needs no edit on 1 July 2027", async () => {
    vi.setSystemTime(new Date("2027-08-16T00:15:00Z"));
    const game = { ...row({ id: 7, day: "2027-08-15" }), league: { id: 39, season: 2027 } };
    provider["/leagues"] = {
      response: [
        { league: { id: 39 }, seasons: [{ year: 2027, coverage: { fixtures: { events: true } } }] },
      ],
    };
    answerFor = (path) => (path === "/fixtures" ? { response: [game] } : undefined);
    const { status, body } = await nightly();
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, season: 2027, date: "2027-08-15", enriched: 1 });
    expect(body.warnings.join(" ")).toContain("FT_SEASON does not cover 2027-08-15");
  });
});
