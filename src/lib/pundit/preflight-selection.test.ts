import { afterEach, describe, expect, it, vi } from "vitest";

const select = vi.hoisted(() => ({ calls: [] as string[], result: async () => "af_9" }));
vi.mock("./daily-orchestrator.server", () => ({
  selectFeatureMatch: (date: string) => {
    select.calls.push(date);
    return select.result();
  },
}));
vi.mock("./service-rest.server", () => ({
  serviceRest: async (path: string) => {
    if (path.startsWith("matches"))
      return [
        {
          id: "row",
          status: "finished",
          league_id: "af_39",
          kickoff_at: "2026-12-20T14:00:00Z",
          home_team_id: "a",
          away_team_id: "b",
          home_score: 0,
          away_score: 0,
          events: Array.from({ length: 12 }, () => ({ type: "sub", team_id: "a" })),
          context: { feeds_agree: !path.includes("eq.disputed") },
          stats: { match_id: "row" },
        },
      ];
    return [];
  },
}));

const evaluate = async (matchId?: string) => {
  const { evaluatePreflight } = await import("./preflight.server");
  return evaluatePreflight({ coverageDate: "2026-12-20", matchId });
};

afterEach(() => {
  select.calls.length = 0;
  select.result = async () => "af_9";
});

describe("the match a preflight checks", () => {
  it("is the one the daily run would pick when none is named", async () => {
    const report = await evaluate();
    expect(select.calls).toEqual(["2026-12-20"]);
    expect(report.match).toMatchObject({ id: "af_9", finished: true, events: 12 });
  });

  it("is a blocker when the daily run would find none", async () => {
    select.result = async () => {
      throw new Error("No finished Premier League match is available for 2026-12-20.");
    };
    const report = await evaluate();
    expect(report.ready).toBe(false);
    expect(report.blockers).toContain(
      "No finished Premier League match is available for 2026-12-20.",
    );
  });

  it("is the named one when a match is named", async () => {
    const report = await evaluate("af_5");
    expect(select.calls).toEqual([]);
    expect(report.match?.id).toBe("af_5");
  });
});

it("does not clear a disputed match through an explicit override", async () => {
  const report = await evaluate("disputed");
  expect(report.ready).toBe(false);
  expect(report.blockers).toContainEqual(expect.stringMatching(/score agreement/));
});
