import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syncUpcomingFixtures } from "./prediction-orchestrator.server";

const { read, rest, legacyUpsert } = vi.hoisted(() => ({
  read: vi.fn(),
  rest: vi.fn(),
  legacyUpsert: vi.fn(async () => ({ error: null })),
}));
vi.mock("@/lib/api/api-football.server", () => ({ apiFootballClient: () => ({ get: read }) }));
vi.mock("./service-rest.server", () => ({ serviceRest: rest }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: () => ({ upsert: legacyUpsert }) },
}));

const now = new Date("2027-01-01T10:00:00Z");
const row = {
  fixture: { id: 432, date: "2027-01-02T12:30:00Z", status: { short: "NS" } },
  league: { id: 39, season: 2026 },
  teams: { home: { id: 12, name: "One" }, away: { id: 34, name: "Two" } },
  goals: { home: null, away: null },
};
const stored = {
  id: "af_432",
  status: "scheduled",
  league_id: "af_39",
  home_team_id: "af_12",
  away_team_id: "af_34",
  kickoff_at: row.fixture.date,
  season: 2026,
};
describe("fixture registration cannot undo a result or use a stale schedule", () => {
  beforeEach(() => {
    vi.stubEnv("FT_SEASON", undefined);
    read.mockResolvedValue([row]);
    rest.mockImplementation(async (_path, options) => (options?.method ? null : [stored]));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("keeps the season starting year after New Year", async () => {
    const result = await syncUpcomingFixtures(now);
    expect(read.mock.calls[0][0]).toContain("season=2026&");
    expect(result.synced).toBe(1);
    const insert = rest.mock.calls.find(
      ([path, options]) => path.startsWith("matches?") && options?.method === "POST",
    );
    expect(insert?.[1].prefer).toContain("resolution=ignore-duplicates");
  });

  it("asks for the new season from 1 July 2027 although FT_SEASON still says 2026", async () => {
    vi.stubEnv("FT_SEASON", "2026");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    read.mockResolvedValue([]);
    await syncUpcomingFixtures(new Date("2027-07-01T10:00:00Z"));
    expect(read.mock.calls[0][0]).toContain("season=2027&");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("FT_SEASON"));
    warn.mockRestore();
  });

  it.each([
    ["wrong season", { ...row, league: { id: 39, season: 2027 } }],
    ["other competition", { ...row, league: { id: 40, season: 2026 } }],
    ["one team twice", { ...row, teams: { home: row.teams.home, away: row.teams.home } }],
    ["outside request", { ...row, fixture: { ...row.fixture, date: "2027-02-01T12:30:00Z" } }],
    ["missing kickoff", { ...row, fixture: { ...row.fixture, date: null } }],
    ["unexpected goals", { ...row, goals: { home: 0, away: 1 } }],
  ])("rejects %s before writing", async (_, bad) => {
    read.mockResolvedValue([bad]);
    await expect(syncUpcomingFixtures(now)).rejects.toThrow();
    expect(rest).not.toHaveBeenCalled();
    expect(legacyUpsert).not.toHaveBeenCalled();
  });

  it.each(["TBD", "PST", "FT"])("does not register a %s match", async (status) => {
    read.mockResolvedValue([{ ...row, fixture: { ...row.fixture, status: { short: status } } }]);
    expect((await syncUpcomingFixtures(now)).synced).toBe(0);
    expect(rest).not.toHaveBeenCalled();
  });

  it.each([
    { status: "finished" },
    { away_team_id: "af_999" },
    { kickoff_at: "2027-01-03T12:30:00Z" },
  ])("refuses a conflicting stored match %o", async (changes) => {
    rest.mockImplementation(async (_path, options) =>
      options?.method ? null : [{ ...stored, ...changes }],
    );
    await expect(syncUpcomingFixtures(now)).rejects.toThrow(/schedule/);
  });

  it("rejects a duplicate fixture before write", async () => {
    read.mockResolvedValue([row, row]);
    await expect(syncUpcomingFixtures(now)).rejects.toThrow();
    expect(rest).not.toHaveBeenCalled();
  });
});
