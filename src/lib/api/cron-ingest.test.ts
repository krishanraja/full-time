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
  fail: (_path: string) => false as boolean,
}));

vi.mock("@/integrations/supabase/client.server", () => {
  const chain = (call: Call) => {
    const settle = () => db.answer(call) ?? { data: [], error: null };
    const link: Record<string, unknown> = {
      then: (resolve: (value: DbResult) => unknown) => resolve(settle()),
    };
    for (const name of ["select", "eq", "in", "not"]) {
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
  serviceRest: async (path: string, init?: { method?: string; body?: unknown }) => {
    rest.calls.push({ path, init });
    if (rest.fail(path)) throw new Error(`refused ${path}`);
    return [];
  },
}));
vi.mock("@/lib/pundit/prediction-settlement.server", () => ({
  settleOpenPredictionsForMatches: async () => ({ settled: 0, unjudgeable: 0, matches: 1 }),
}));
vi.mock("@/lib/sources/fotmob.server", () => ({
  fotmobAdapter: () => ({ id: "x", rights: { basis: "x" }, fetchMatchStats: async () => null }),
}));

const fixture = {
  fixture: { id: 7, date: "2026-12-20T15:00:00Z", status: { short: "FT" } },
  league: { id: 39, round: "Regular Season - 17" },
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

async function ingest(query = "date=2026-12-20", method: "GET" | "POST" = "POST") {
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
  db.answer = (call) =>
    call.table === "match_events" && call.op === "insert"
      ? { data: [{ id: "new-1" }], error: null }
      : undefined;
  provider = {
    "/leagues": {
      response: [{ seasons: [{ year: 2026, coverage: { fixtures: { events: true } } }] }],
    },
    "/fixtures": { response: [fixture] },
    "/fixtures/events": { response: [goal] },
  };
  vi.stubGlobal("fetch", async (input: string) => {
    const path = new URL(input).pathname;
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

  it.each([
    {},
    { response: null },
    { response: {} },
    { response: [{}] },
    { response: [fixture, fixture] },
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

  it("recovers from a refused scheduled run and retains one goal across two replays", async () => {
    provider["/fixtures"] = REFUSED;
    expect((await ingest("", "GET")).status).toBe(502);
    expect(db.calls).toHaveLength(0);
    provider["/fixtures"] = { response: [fixture] };
    const rows = new Map<string, unknown>();
    let serial = 0;
    db.answer = (call) => {
      if (call.table !== "match_events") return undefined;
      if (call.op === "insert") {
        const data = (call.args[0] as unknown[]).map((row) => {
          const id = String(++serial);
          rows.set(id, row);
          return { id };
        });
        return { data, error: null };
      }
      expect(call.args).toEqual([
        ["eq", "match_id", "af_7"],
        ["not", "id", "in", `(${serial})`],
      ]);
      for (const id of rows.keys()) if (id !== String(serial)) rows.delete(id);
      return { error: null };
    };
    for (let attempt = 0; attempt < 3; attempt++) {
      expect((await ingest()).body).toMatchObject({ ok: true, finished: 1, enriched: 1 });
      expect([...rows.values()]).toEqual([
        expect.objectContaining({ match_id: "af_7", type: "goal" }),
      ]);
    }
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
    expect(body).toMatchObject({ ok: true, finished: 0, warnings: [] });
    expect(ledger()).toEqual([expect.objectContaining({ finished: 0, enriched: 0, warnings: [] })]);
    expect(completions()).toEqual([expect.objectContaining({ ok: true, finished: 0 })]);
  });

  it("records the run when the provider has no event coverage", async () => {
    provider["/leagues"] = REFUSED;
    const { status, body } = await ingest();
    expect(status).toBe(503);
    expect(body.ok).toBe(false);
    expect(ledger()).toHaveLength(1);
  });

  it("records the run when it stops on an exception", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("socket closed");
    });
    const { status, body } = await ingest();
    expect(status).toBe(500);
    expect(body).toMatchObject({ ok: false, error: "socket closed" });
    expect(ledger()).toHaveLength(1);
  });

  it("stores a finished match and says so", async () => {
    const { status, body } = await ingest();
    expect(body).toMatchObject({ ok: true, finished: 1, enriched: 1 });
    expect(status).toBe(200);
    expect(ledger()[0]).toMatchObject({ finished: 1, enriched: 1 });
  });

  it("does not fail a good run because its ledger could not be written", async () => {
    rest.fail = (path) => path === "ingest_runs";
    const { status, body } = await ingest();
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.warnings.join(" ")).toContain("Ingest ledger unavailable");
  });
});

describe("a refused database write", () => {
  it.each(["leagues", "teams", "matches"])("on %s ends the run as a failure", async (table) => {
    refuse(table);
    const { status, body } = await ingest();
    expect(status).toBe(500);
    expect(body.ok).toBe(false);
    expect(body.error).toContain(table);
    expect(eventCalls()).toEqual([]);
  });

  it.each(["players", "match_events", "match_context"])(
    "on %s fails the run after the rest of the day is stored",
    async (table) => {
      refuse(table);
      const { status, body } = await ingest();
      expect(status).toBe(500);
      expect(body).toMatchObject({ ok: false, finished: 1, enriched: 1 });
      expect(body.lostWrites).toHaveLength(1);
      expect(ledger()).toHaveLength(1);
    },
  );

  it("never deletes a match's stored events when the new ones are refused", async () => {
    refuse("match_events");
    await ingest();
    expect(eventCalls().map((call) => call.op)).toEqual(["insert"]);
  });

  it("adds the new events first and then removes only the old ones", async () => {
    await ingest();
    expect(eventCalls().map((call) => call.op)).toEqual(["insert", "delete"]);
    expect(eventCalls()[1].args).toEqual([
      ["eq", "match_id", "af_7"],
      ["not", "id", "in", "(new-1)"],
    ]);
  });

  it("takes the new events back out when the old ones cannot be removed", async () => {
    db.answer = (call) => {
      if (call.table !== "match_events") return undefined;
      if (call.op === "insert") return { data: [{ id: "new-1" }], error: null };
      const removingOld = JSON.stringify(call.args).includes('"not"');
      return removingOld ? { error: { message: "refused" } } : { error: null };
    };
    const { status, body } = await ingest();
    expect(status).toBe(500);
    expect(eventCalls()[2].args).toEqual([["in", "id", ["new-1"]]]);
    expect(body.warnings.join(" ")).toContain("The events already stored were kept.");
  });

  it("does not cache an unanswered head to head request as a pair that never met", async () => {
    provider["/fixtures/headtohead"] = REFUSED;
    const { body } = await ingest();
    expect(body.ok).toBe(true);
    expect(db.calls.some((call) => call.table === "h2h_cache" && call.op === "upsert")).toBe(false);
  });
});
