import { describe, expect, it } from "vitest";
import {
  PREMIER_LEAGUE_ID,
  clubDisplayName,
  crestUrl,
  currentSeasonClubIds,
  currentSeasonClubs,
  clubSeason,
  configuredSeason,
  leagueSeasonFor,
  tableClubIds,
  isPremierLeague,
} from "./premier-league";

describe("isPremierLeague", () => {
  it("accepts only the stored Premier League id", () => {
    expect(isPremierLeague(PREMIER_LEAGUE_ID)).toBe(true);
    // The first migration seeded 'epl'; nothing live references it.
    expect(isPremierLeague("epl")).toBe(false);
    expect(isPremierLeague("af_140")).toBe(false);
    expect(isPremierLeague(null)).toBe(false);
  });
});

describe("clubDisplayName", () => {
  it("shortens the names fans shorten and leaves the rest alone", () => {
    expect(clubDisplayName("Manchester City")).toBe("Man City");
    expect(clubDisplayName("Manchester United")).toBe("Man Utd");
    expect(clubDisplayName("Nottingham Forest")).toBe("Nott'm Forest");
    expect(clubDisplayName("Sunderland")).toBe("Sunderland");
    expect(clubDisplayName(" Aston Villa ")).toBe("Aston Villa");
  });
});

describe("currentSeasonClubs", () => {
  // Live shape on 2026-09-27: 25 clubs carry the league id, 20 play in the
  // current season. Wolves is team af_39, the same string as the league id.
  const teams = [
    { id: "af_50", name: "Manchester City" },
    { id: "af_746", name: "Sunderland" },
    { id: "af_42", name: "Arsenal" },
    { id: "af_39", name: "Wolves" },
    { id: "af_48", name: "West Ham" },
  ];
  const seasonMatches = [
    { home_team_id: "af_50", away_team_id: "af_746" },
    { home_team_id: "af_42", away_team_id: "af_50" },
  ];

  it("keeps only clubs that play in the current season", () => {
    const clubs = currentSeasonClubs(teams, seasonMatches).map((club) => club.id);
    expect(clubs).toEqual(["af_42", "af_50", "af_746"]);
    expect(clubs).not.toContain("af_39");
    expect(clubs).not.toContain("af_48");
  });

  it("sorts by the name a listener sees", () => {
    const names = currentSeasonClubs(teams, seasonMatches).map((club) =>
      clubDisplayName(club.name),
    );
    expect(names).toEqual(["Arsenal", "Man City", "Sunderland"]);
  });

  it("returns nothing when no season has been stored", () => {
    expect(currentSeasonClubs(teams, [])).toEqual([]);
  });
});

describe("crestUrl", () => {
  it("passes the provider's https imagery through", () => {
    expect(crestUrl("https://media.api-sports.io/football/teams/50.png")).toBe(
      "https://media.api-sports.io/football/teams/50.png",
    );
  });

  it("refuses anything that is not an https URL", () => {
    expect(crestUrl("http://media.api-sports.io/football/teams/50.png")).toBeNull();
    expect(crestUrl("javascript:alert(1)")).toBeNull();
    expect(crestUrl("not a url")).toBeNull();
    expect(crestUrl(null)).toBeNull();
    expect(crestUrl("")).toBeNull();
  });
});

describe("currentSeasonClubIds", () => {
  const season = (year: number, clubs: number, offset = 0) =>
    Array.from({ length: clubs / 2 }, (_, index) => ({
      season: year,
      home_team_id: `c${offset + index * 2}`,
      away_team_id: `c${offset + index * 2 + 1}`,
    }));

  it("uses the newest season once all twenty clubs have played", () => {
    expect(currentSeasonClubIds([...season(2026, 20), ...season(2025, 20, 100)])).toHaveLength(20);
    expect(currentSeasonClubIds([...season(2026, 20), ...season(2025, 20, 100)])).toContain("c0");
  });

  it("keeps last season while the new one has only its opening fixtures", () => {
    const ids = currentSeasonClubIds([...season(2027, 2, 200), ...season(2026, 20)]);
    expect(ids).toHaveLength(20);
    expect(ids).not.toContain("c200");
  });

  it("falls back to the fullest season when none has twenty", () => {
    expect(currentSeasonClubIds([...season(2027, 4, 200), ...season(2026, 10)])).toHaveLength(10);
    expect(currentSeasonClubIds([])).toEqual([]);
  });
});

describe("Teams roster reliability", () => {
  const rows = Array.from({ length: 20 }, (_, index) => ({ team_id: "af_" + (index + 1) }));
  it("uses the intake boundary for the London day", () => {
    expect(leagueSeasonFor("2026-06-30")).toBe(2025);
    expect(leagueSeasonFor("2026-07-01")).toBe(2026);
    expect(leagueSeasonFor("2027-02-02")).toBe(2026);
  });
  it("follows the date over 1 July 2027 even when last season's setting is still there", () => {
    expect(configuredSeason("2027-06-30", undefined)).toEqual({ season: 2026, ignored: null });
    expect(configuredSeason("2027-07-01", undefined)).toEqual({ season: 2027, ignored: null });
    expect(configuredSeason("2027-06-30", "2026")).toEqual({ season: 2026, ignored: null });
    expect(configuredSeason("2027-07-01", "2026")).toEqual({ season: 2027, ignored: "2026" });
    expect(configuredSeason("2027-07-01", "")).toEqual({ season: 2027, ignored: null });
  });
  it("requires exactly twenty unique provider ids in the standings", () => {
    expect(tableClubIds(rows)).toHaveLength(20);
    for (const value of [
      null,
      rows.slice(1),
      [...rows, rows[0]],
      [...rows.slice(1), rows[1]],
      [...rows.slice(1), { team_id: "a,b" }],
    ]) {
      expect(tableClubIds(value)).toEqual([]);
    }
  });
  it("names the chosen season and skips a corrupt roster with extra teams", () => {
    const full = Array.from({ length: 10 }, (_, i) => ({
      season: 2025,
      home_team_id: "h" + i,
      away_team_id: "a" + i,
    }));
    const extra = [
      ...full.map((m) => ({ ...m, season: 2026 })),
      { season: 2026, home_team_id: "new", away_team_id: "a0" },
    ];
    expect(clubSeason([...extra, ...full])).toMatchObject({ season: 2025 });
    expect(clubSeason(extra)).toEqual({ season: null, ids: [] });
  });
});
