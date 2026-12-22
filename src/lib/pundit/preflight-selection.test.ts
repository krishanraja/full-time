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
    if (path.startsWith("matches")) return [{ id: "row", status: "finished" }];
    if (path.startsWith("match_events")) return [{ count: 12 }];
    if (path.startsWith("match_stats")) return [{ match_id: "row" }];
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
