// Synthetic schedule, real local PostgREST and migrated PostgreSQL.
// No fixture provider, training, registration or editorial calls.
import { randomInt } from "node:crypto";
import { expect, it, vi } from "vitest";
import { syncUpcomingFixtures } from "@/lib/pundit/prediction-orchestrator.server";
import { serviceRest } from "@/lib/pundit/service-rest.server";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/api-football.server", () => ({ apiFootballClient: () => ({ get: request }) }));

it("cannot restore a scheduled state over the result saved by finished-match intake", async () => {
  const root = process.env.FT_TEST_URL;
  const role = process.env.FT_TEST_SERVICE_KEY;
  if (!root || !/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(root) || !role) {
    throw new Error("Use a disposable local database only.");
  }
  vi.stubEnv("SUPABASE_URL", root);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", role);
  vi.stubEnv("FT_SEASON", "2026");
  const id = randomInt(700000000, 790000000);
  const filter = `matches?id=eq.af_${id}`;
  const before = new Date("2026-12-19T15:00:00Z");
  const kickoff = "2026-12-20T16:00:00Z";
  const fixture = {
    fixture: { id, date: kickoff, status: { short: "NS" } },
    league: { id: 39, season: 2026 },
    teams: { home: { id: 901201, name: "Local one" }, away: { id: 901202, name: "Local two" } },
    goals: { home: null, away: null },
  };
  const read = async () =>
    (await serviceRest<unknown[]>(filter + "&select=status,home_score,away_score"))[0];
  try {
    request.mockResolvedValue([fixture]);
    expect((await syncUpcomingFixtures(before)).synced).toBe(1);
    expect(await read()).toMatchObject({ status: "scheduled" });
    const final = { status: "finished", home_score: 3, away_score: 1 };
    await serviceRest(filter, { method: "PATCH", body: final });
    expect(await read()).toEqual(final);
    const late = await Promise.allSettled(
      Array.from({ length: 4 }, () => syncUpcomingFixtures(before)),
    );
    const after = await read();
    console.info(
      "Late schedules refused",
      late.filter((r) => r.status === "rejected").length,
      "out of 4",
      { before: final, after },
    );
    expect(after).toEqual(final);
    for (const item of late) expect(item.status).toBe("rejected");
    request.mockResolvedValue([]);
    expect((await syncUpcomingFixtures(before)).synced).toBe(0);
    expect(await read()).toEqual(final);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("locks before a real clock boundary, holds a dispute and settles once under concurrent recovery", async () => {
  const root = process.env.FT_TEST_URL;
  const role = process.env.FT_TEST_SERVICE_KEY;
  if (!root || !/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(root) || !role) {
    throw new Error("Use a disposable local database only.");
  }
  vi.stubEnv("SUPABASE_URL", root);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", role);
  const { registerPrediction } = await import("@/lib/pundit/prediction-registration.server");
  const { settleOpenPredictionsForMatches } =
    await import("@/lib/pundit/prediction-settlement.server");
  const insert = (name: string, body: unknown) =>
    serviceRest(name + "?on_conflict=id", {
      method: "POST",
      body,
      prefer: "resolution=ignore-duplicates,return=minimal",
    });
  try {
    await insert("leagues", { id: "af_39", name: "Premier League", country: "England" });
    const teams = ["One", "Two"].map((name) => ({
      id: "clock_" + name,
      short: name,
      name,
      league_id: "af_39",
    }));
    await insert("teams", teams);
    const matchId = "clock_" + randomInt(100000000, 999999999);
    const kickoff = Date.now() + 3000;
    const kickoffAt = new Date(kickoff).toISOString();
    await insert("matches", {
      id: matchId,
      league_id: "af_39",
      kickoff_at: kickoffAt,
      status: "scheduled",
      home_team_id: teams[0].id,
      away_team_id: teams[1].id,
    });
    const lock = await registerPrediction({
      draft: {
        punditId: "stats",
        matchId,
        kickoffAt,
        shared: { home: 0.45, draw: 0.1, away: 0.45 },
        pundit: { home: 0.45, draw: 0.1, away: 0.45 },
        thesis: "One should win and match Two for shots.",
        measurableAdvantage: "Level ratings",
        indicator: "Shot count",
        expectedTurningPoint: "Full time",
        evidenceRefs: ["fixture"],
        falsifier: "Fewer shots",
        settlementRule: { metric: "home_shot_margin", operator: "gte", value: 0 },
      },
      evidencePack: {
        id: "fixture",
        matchId,
        version: 0,
        createdAt: new Date().toISOString(),
        facts: [
          {
            id: "fixture",
            kind: "fact",
            label: "Local",
            value: 1,
            source: "test",
            provenance: "test",
          },
        ],
        derivations: [],
        unavailableEvidence: [],
      },
    });
    expect(Date.parse(lock.prediction.lockedAt)).toBeLessThan(kickoff);
    await expect(settleOpenPredictionsForMatches([matchId])).rejects.toThrow(/verified/);
    await serviceRest("match_context", {
      method: "POST",
      body: { match_id: matchId, feeds_agree: false },
    });
    await serviceRest("match_stats", {
      method: "POST",
      body: { match_id: matchId, home_shots: 8, away_shots: 11 },
    });
    // Wait for this synthetic kickoff only. A fixed application clock cannot
    // exercise the database's independent pre-kickoff guard.
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, kickoff - Date.now() + 40)));
    await serviceRest("matches?id=eq." + matchId, {
      method: "PATCH",
      body: { status: "finished", home_score: 2, away_score: 0 },
    });
    await expect(settleOpenPredictionsForMatches([matchId])).rejects.toThrow(/verified/);
    await serviceRest("match_context?match_id=eq." + matchId, {
      method: "PATCH",
      body: { feeds_agree: true },
    });
    const settled = await Promise.all(
      Array.from({ length: 6 }, () => settleOpenPredictionsForMatches([matchId])),
    );
    const count = settled.reduce((sum, r) => sum + r.settled, 0);
    expect(count).toBe(1);
    const result = await serviceRest<
      { status: string; receipt: string; settlement: { observed: number; outcome: string } }[]
    >("prediction_ledger?id=eq." + lock.id + "&select=status,receipt,settlement");
    expect(result).toMatchObject([
      { status: "partly_correct", settlement: { observed: -3, outcome: "home" } },
    ]);
    expect(result[0].receipt).toContain("2-0");
    expect((await settleOpenPredictionsForMatches([matchId])).settled).toBe(0);
    console.info(
      "One call locked before kickoff. Early and disputed settlement held. Six concurrent attempts",
      { count, status: result[0].status },
    );
  } finally {
    vi.unstubAllEnvs();
  }
});
