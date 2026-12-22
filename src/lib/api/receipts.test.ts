import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/api/public/pundits.$id.receipts";

const get = (
  Route.options as unknown as {
    server: {
      handlers: { GET: (input: { params: { id: string }; request: Request }) => Promise<Response> };
    };
  }
).server.handlers.GET;
const query = (suffix = "", pundit = "gaffer") =>
  get({ params: { id: pundit }, request: new Request("https://app.invalid/receipts" + suffix) });
const rule = { metric: "home_shot_margin", operator: "gte", value: 0 };
const row = {
  id: "12222222-0000-4123-8444-000000000001",
  pundit_id: "gaffer",
  match_id: "af_1",
  kickoff_at: "2026-08-18T15:00:00Z",
  locked_at: "2026-08-18T10:00:00Z",
  settled_at: "2026-08-18T17:45:00Z",
  status: "wrong",
  receipt: "Internal 55 percent",
  thesis: "Internal 55 percent",
  shared_probabilities: { home: 0.55, draw: 0.2, away: 0.25 },
  pundit_probabilities: { home: 0.55, draw: 0.2, away: 0.25 },
  evidence_refs: ["pre"],
  adjustment_evidence_refs: [],
  evaluation_rule: rule,
  settlement: { outcome: "away", rule, observed: -2 },
  match: {
    league_id: "af_39",
    kickoff_at: "2026-08-18T15:00:00Z",
    status: "finished",
    home: { name: "Brighton" },
    away: { name: "Fulham" },
    home_score: 0,
    away_score: 1,
    context: { feeds_agree: true },
    stats: { home_shots: 6, away_shots: 8, source: "api-football" },
  },
};
const read = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", read);
  vi.stubEnv("SUPABASE_URL", "https://local.invalid");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "public-fixture");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-19T08:00Z"));
  read.mockResolvedValue(Response.json([row]));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("public receipts", () => {
  it("uses an exact match and retains a wrong call without score fields or private prose", async () => {
    const response = await query("?receipt=" + row.id);
    const body = await response.json();
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(body).toMatchObject([
      { id: row.id, status: "wrong", home: "Brighton", away: "Fulham", homeScore: 0, awayScore: 1 },
    ]);
    expect(JSON.stringify(body)).not.toMatch(
      /Internal|probabilit|percent|brier|log_loss|evaluation_rule/,
    );
    const url = new URL(read.mock.calls[0][0]);
    expect(url.searchParams.get("id")).toBe("eq." + row.id);
    expect(url.searchParams.get("pundit_id")).toBe("eq.gaffer");
    expect(url.searchParams.get("status")).toBe("in.(correct,partly_correct,wrong)");
  });
  it.each([
    "?receipt=",
    "?receipt=bad",
    "?offset=-1",
    "?offset=1e3",
    "?offset=0&offset=1",
    "?receipt=" + row.id + "&offset=1",
    "?receipt=" + row.id + "&receipt=" + row.id,
  ])("rejects %s before reading", async (suffix) => {
    expect((await query(suffix)).status).toBe(400);
    expect(read).not.toHaveBeenCalled();
  });
  it.each([
    { status: "open" },
    { status: "unjudgeable" },
    { status: "correct" },
    { receipt: " " },
    { pundit_id: "zen" },
    { settled_at: "2026-08-30T00:00Z" },
    { settled_at: row.locked_at },
    { locked_at: row.kickoff_at },
    { kickoff_at: "2026-08-19T15:00Z" },
    { evaluation_rule: { ...rule, operator: "lt" } },
    { settlement: { ...row.settlement, observed: -4 } },
    { pundit_probabilities: { home: 1.1, draw: 0, away: -0.1 } },
    ...[
      { league_id: "af_56" },
      { home_score: null },
      { home_score: 2 },
      { status: "scheduled" },
      { context: { feeds_agree: false } },
      { stats: null },
    ].map((changes) => ({ match: { ...row.match, ...changes } })),
  ])("withholds inconsistent or incomplete rows (%o)", async (changes) => {
    read.mockResolvedValue(Response.json([{ ...row, ...changes }]));
    expect(await (await query()).json()).toEqual([]);
  });
  it("does not return an unrelated record for a missing link", async () => {
    expect(await (await query("?receipt=12222222-0000-4123-8444-000000000002")).json()).toEqual([]);
  });
  it("explains an estimate and attributes its source", async () => {
    const xg = { ...rule, metric: "home_xg_margin" };
    read.mockResolvedValue(
      Response.json([
        {
          ...row,
          evaluation_rule: xg,
          settlement: { ...row.settlement, rule: xg, observed: -0.5 },
          match: { ...row.match, stats: { home_xg: 0.75, away_xg: 1.25, source: "api-football" } },
        },
      ]),
    );
    const items = await (await query()).json();
    expect(items).toHaveLength(1);
    expect(JSON.stringify(items)).toMatch(/estimat/i);
    expect(JSON.stringify(items)).toMatch(/API-Football/);
  });
  it.each([new Response("secret", { status: 503 }), Response.json({ error: "malformed" })])(
    "returns a bounded outage, not an empty list",
    async (response) => {
      read.mockResolvedValue(response);
      const result = await query();
      expect(result.status).toBe(503);
      expect(await result.text()).not.toContain("secret");
    },
  );
});
