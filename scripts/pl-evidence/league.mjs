import { leagueSeasonFor } from "../../src/lib/premier-league.ts";
import { canonicalTeam, ledgerItem, toLondonDate } from "./core.mjs";

export const leagueBase = "https://sdp-prem-prod.premier-league-prod.pulselive.com/api/v2/matches";
export const leagueDomain = "premierleague.com";

export function finalResult(row) {
  if (
    row?.period !== "FullTime" ||
    row.resultType !== "NormalResult" ||
    row.competitionId !== "8" ||
    !/^\d+$/.test(row.matchId) ||
    row.kickoffTimezoneString !== "Europe/London" ||
    !["GMT", "BST"].includes(row.kickoffTimezone) ||
    !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(row.kickoff) ||
    (row.season ?? row.seasonId) !== String(leagueSeasonFor(row.kickoff))
  )
    throw Error("Invalid official Premier League final");
  const home = canonicalTeam(row.homeTeam?.name),
    away = canonicalTeam(row.awayTeam?.name);
  const h = row.homeTeam?.score,
    a = row.awayTeam?.score;
  const date = row.kickoff.slice(0, 10);
  const kickoffAt = new Date(
    row.kickoff.replace(" ", "T") + (row.kickoffTimezone === "BST" ? "+01:00" : "Z"),
  ).toISOString();
  if (
    !home ||
    !away ||
    home === away ||
    ![h, a].every((n) => Number.isInteger(n) && n >= 0) ||
    !row.homeTeam.id ||
    !row.awayTeam.id ||
    row.homeTeam.id === row.awayTeam.id ||
    toLondonDate(kickoffAt) !== date
  )
    throw Error("Invalid official teams, score or date");
  const url = leagueBase + "/" + row.matchId;
  return {
    date,
    home,
    away,
    score: h + "-" + a,
    kickoffAt,
    provider_id: String(row.matchId),
    source_domain: leagueDomain,
    homeId: row.homeTeam.id,
    awayId: row.awayTeam.id,
    fixture_source_url: url,
    provider_url: url,
  };
}

/** Every final on these London dates. A range over the summer reads two
 *  seasons, one whole official calendar for each. */
export async function leagueWindow(dates, req) {
  const seasons = [...new Set(dates.map(leagueSeasonFor))].sort();
  const matches = [];
  for (const season of seasons) matches.push(...(await seasonWindow(String(season), dates, req)));
  return matches;
}

async function seasonWindow(season, dates, req) {
  const matches = [],
    seen = new Set();
  let cursor = "";
  for (let page = 0; page < 5; page++) {
    const url =
      leagueBase +
      `?competition=8&season=${season}&_limit=100` +
      (cursor ? "&_next=" + encodeURIComponent(cursor) : "");
    const data = await req(url);
    if (
      !Array.isArray(data?.data) ||
      !data.data.length ||
      !Object.hasOwn(data.pagination ?? {}, "_next")
    )
      throw Error("Incomplete official calendar");
    for (const row of data.data) {
      if (
        !row.matchId ||
        seen.has(row.matchId) ||
        row.competitionId !== "8" ||
        row.season !== season
      )
        throw Error("Invalid official calendar");
      seen.add(row.matchId);
      if (row.period === "FullTime" && dates.includes(row.kickoff?.slice(0, 10)))
        matches.push(finalResult(row));
    }
    cursor = data.pagination._next;
    if (cursor === null && seen.size === 380) return matches;
    if (!cursor) break;
  }
  throw Error("Incomplete official season");
}

export function leagueStats(rows, m) {
  const raw = [];
  if (!Array.isArray(rows) || rows.length !== 2) throw Error("Incomplete official stats");
  for (const [index, side] of ["home", "away"].entries()) {
    const row = rows.find((r) => r.side === (index ? "Away" : "Home"));
    if (
      !row ||
      row.teamId !== m[side + "Id"] ||
      row.stats?.goals !== Number(m.score.split("-")[index])
    )
      throw Error("Official stats disagree with match");
    for (const [key, field] of Object.entries({
      totalScoringAtt: "shots",
      ontargetScoringAtt: "shots_on_target",
      wonCorners: "corners",
      saves: "saves",
      blockedScoringAtt: "blocked_shots",
      possessionPercentage: "possession",
    })) {
      const value = row.stats[key];
      if (
        !Number.isFinite(value) ||
        value < 0 ||
        (field === "possession" ? value > 100 : !Number.isInteger(value))
      )
        continue;
      raw.push(
        ledgerItem(m, leagueDomain, raw.length + 1, {
          kind: "counted",
          field,
          value,
          side,
          text: key + ": " + value,
          source_url: m.provider_url + "/stats",
          provenance: "match_center",
        }),
      );
    }
  }
  if (!raw.length) throw Error("No verified league measurements");
  return raw;
}
