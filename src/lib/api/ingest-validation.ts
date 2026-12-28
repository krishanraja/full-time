import { z } from "zod";
import { londonDate } from "@/lib/london-date";
import { statKey } from "./provider-stats";
import { PREMIER_LEAGUE, PREMIER_LEAGUE_CLUBS } from "@/lib/premier-league";

const id = z.number().int().positive();
const name = z.string().trim().min(1).max(250);
const team = z.object({ id, name, logo: z.string().nullish() });
const score = z.number().int().nonnegative();
const fixtureStatus = z.enum([
  "TBD",
  "NS",
  "1H",
  "HT",
  "2H",
  "ET",
  "BT",
  "P",
  "SUSP",
  "INT",
  "FT",
  "AET",
  "PEN",
  "PST",
  "CANC",
  "ABD",
  "AWD",
  "WO",
  "LIVE",
]);

// A malformed non-final must not make a refused day look like a rest day.
const fixture = z.object({
  fixture: z.object({
    id,
    date: z.iso.datetime({ offset: true }),
    status: z.object({ short: fixtureStatus }),
  }),
  league: z.object({
    id: z.literal(PREMIER_LEAGUE.providerId),
    season: z.number().int(),
    round: z.string().nullish(),
  }),
  teams: z.object({ home: team, away: team }),
  goals: z.object({ home: score.nullable(), away: score.nullable() }),
});

/** Validate the whole London schedule before any fixture is written. A
 * missing kickoff or a mixed-season page must never reuse yesterday's list. */
export function upcomingFixtures(
  input: unknown,
  from: string,
  to: string,
  season: number,
  now: Date,
) {
  const rows = z.array(fixture).parse(input);
  const seen = new Set<number>();
  return rows.filter((item) => {
    const kickoff = new Date(item.fixture.date);
    const day = londonDate(kickoff);
    const pending = item.fixture.status.short === "NS";
    if (
      item.league.season !== season ||
      day < from ||
      day > to ||
      item.teams.home.id === item.teams.away.id ||
      seen.has(item.fixture.id) ||
      (pending && (item.goals.home !== null || item.goals.away !== null))
    ) {
      throw new Error("Invalid upcoming Premier League fixture.");
    }
    seen.add(item.fixture.id);
    return pending && kickoff > now;
  });
}

// A bad score or missing name must not conceal a second row for the
// same game. Read identifiers independently, even on rejected rows. A
// partial identity can rule out a candidate, never establish one.
const reference = z.object({ id: z.coerce.number().int().positive() }).catch({ id: 0 });
const references = z.object({
  fixture: reference,
  teams: z.object({ home: reference, away: reference }).catch({ home: { id: 0 }, away: { id: 0 } }),
});

export function finishedFixtures(input: unknown, date: string, season: number) {
  if (!Array.isArray(input)) return { valid: false, finished: [] };
  const ids = new Map<number, number>();
  const teams = new Map<number, number>();
  const count = (counts: Map<number, number>, id: number) => {
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  };
  const candidates = [];
  let valid = true;
  for (const row of input) {
    const parsed = fixture.safeParse(row);
    const identity = references.safeParse(row);
    if (identity.success) {
      const item = identity.data;
      count(ids, item.fixture.id);
      if (!parsed.success || parsed.data.fixture.status.short === "FT") {
        count(teams, item.teams.home.id);
        count(teams, item.teams.away.id);
      }
    }
    if (!parsed.success) {
      valid = false;
      continue;
    }
    const f = parsed.data;
    if (
      f.league.season !== season ||
      londonDate(new Date(f.fixture.date)) !== date ||
      f.teams.home.id === f.teams.away.id
    ) {
      valid = false;
      continue;
    }
    if (f.fixture.status.short !== "FT") continue;
    if (f.goals.home == null || f.goals.away == null) {
      valid = false;
      continue;
    }
    candidates.push({ ...f, goals: { home: f.goals.home, away: f.goals.away } });
  }
  // Exclude both sides of an ambiguity, regardless of provider order.
  const finished = candidates.filter(
    (f) =>
      ids.get(f.fixture.id) === 1 &&
      teams.get(f.teams.home.id) === 1 &&
      teams.get(f.teams.away.id) === 1,
  );
  if ([...ids.values(), ...teams.values()].some((n) => n > 1)) valid = false;
  return { valid, finished };
}

/** Every final of one season as stored match ids, by London day. Null when the
 *  list cannot be trusted whole: one bad row could hide a missed day, and a
 *  season with no fixture at all is not a season without matches. */
export function seasonFinals(input: unknown, season: number): Map<string, string[]> | null {
  const rows = z.array(fixture).min(1).safeParse(input);
  if (!rows.success) return null;
  const seen = new Set<number>();
  const days = new Map<string, string[]>();
  for (const row of rows.data) {
    if (row.league.season !== season || seen.has(row.fixture.id)) return null;
    seen.add(row.fixture.id);
    if (row.fixture.status.short !== "FT") continue;
    const day = londonDate(new Date(row.fixture.date));
    days.set(day, [...(days.get(day) ?? []), `af_${row.fixture.id}`]);
  }
  return days;
}

export type FinishedFixture = ReturnType<typeof finishedFixtures>["finished"][number];

const participant = z.object({ id: id.nullish(), name: name.nullish() });
const events = z.array(
  z.object({
    type: z.enum(["Goal", "Card", "subst", "Var"]),
    detail: z.string().max(250).nullish(),
    team: z.object({ id }),
    player: participant.nullish(),
    assist: participant.nullish(),
    time: z.object({
      elapsed: z.number().int().min(0).max(130),
      extra: z.number().int().nonnegative().nullish(),
    }),
  }),
);

function eventType(e: z.infer<typeof events>[number]) {
  const detail = e.detail ?? "";
  switch (e.type) {
    case "Goal":
      if (/Own/i.test(detail)) return "own_goal";
      if (/Missed/i.test(detail)) return "penalty_miss";
      if (/Penalty/i.test(detail)) return "penalty_goal";
      return "goal";
    case "Card":
      if (/Second/i.test(detail)) return "second_yellow";
      if (/Red/i.test(detail)) return "red";
      return "yellow";
    case "subst":
      return "sub";
    case "Var":
      return "var";
  }
}

/** The score and event timeline are one factual statement. Refuse a partial
 *  list before it can replace a better one. Normalise substitutions as in the
 *  evidence pack: the entrant is the actor (the provider calls them assist). */
export function checkedEvents(input: unknown, f: FinishedFixture) {
  const parsed = events.safeParse(input);
  if (!parsed.success) return null;
  const players = new Map<string, { id: string; name: string; team_id: string }>();
  const rows = [];
  const seen = new Set<string>();
  let home = 0;
  let away = 0;
  for (const e of parsed.data) {
    if (e.team.id !== f.teams.home.id && e.team.id !== f.teams.away.id) return null;
    const teamId = `af_${e.team.id}`;
    const type = eventType(e);
    const otherSide = e.team.id === f.teams.home.id ? f.teams.away.id : f.teams.home.id;
    // An own goal counts for the team in the event. The scorer belongs to
    // the conceding side, including when they also appear in a substitution.
    for (const p of [e.player, e.assist]) {
      if (!p?.id) continue;
      if (!p.name) return null;
      const playerId = `af_${p.id}`;
      const club = type === "own_goal" && p === e.player ? `af_${otherSide}` : teamId;
      const prior = players.get(playerId);
      if (prior && prior.team_id !== club) return null;
      players.set(playerId, { id: playerId, name: p.name, team_id: club });
    }
    const actor = type === "sub" ? e.assist : e.player;
    const counterpart = type === "sub" ? e.player : e.assist;
    const row = {
      match_id: `af_${f.fixture.id}`,
      minute: e.time.elapsed,
      added_time: e.time.extra ?? null,
      type,
      team_id: teamId,
      player_id: actor?.id ? `af_${actor.id}` : null,
      player_name: actor?.name ?? null,
      assist_player_id: counterpart?.id ? `af_${counterpart.id}` : null,
      detail: type === "sub" ? `off:${e.player?.name ?? ""}` : (e.detail ?? null),
      source: "api-football",
    };
    const identity = JSON.stringify(row);
    if (seen.has(identity)) return null;
    seen.add(identity);
    rows.push(row);
    if (["goal", "penalty_goal", "own_goal"].includes(type)) {
      if (e.team.id === f.teams.home.id) home++;
      else away++;
    }
  }
  if (home !== f.goals.home || away !== f.goals.away) return null;
  return { players: [...players.values()], events: rows };
}

// Statistics and line-ups are optional. Wrong-team or duplicate responses
// cannot safely be attached to a fixture, even if their values look plausible.
function sides<T extends { team: { id: number } }>(rows: T[], f: FinishedFixture) {
  const allowed = new Set([f.teams.home.id, f.teams.away.id]);
  return rows.every((row) => allowed.delete(row.team.id));
}
const statistics = z
  .array(
    z.object({
      team: z.object({ id }),
      statistics: z
        .array(z.object({ type: name, value: z.union([z.string(), z.number()]).nullish() }))
        .min(1),
    }),
  )
  .min(1)
  .max(2);
export function checkedStats(input: unknown, f: FinishedFixture) {
  const parsed = statistics.safeParse(input);
  if (!parsed.success || !sides(parsed.data, f)) return [];
  for (const side of parsed.data) {
    const keys = side.statistics.map((stat) => statKey(stat.type));
    if (keys.includes("") || new Set(keys).size !== keys.length) return [];
  }
  return parsed.data;
}

const lineups = z
  .array(
    z.object({
      team: z.object({ id }),
      startXI: z
        .array(z.object({ player: z.object({ id, name, pos: z.string().nullish() }) }))
        .max(11),
    }),
  )
  .min(1)
  .max(2);
export function startingKeeper(input: unknown, f: FinishedFixture, teamId: number) {
  const parsed = lineups.safeParse(input);
  if (!parsed.success || !sides(parsed.data, f)) return null;
  const lineup = parsed.data.find((row) => row.team.id === teamId);
  const keepers = lineup?.startXI.filter(({ player }) => player.pos === "G");
  if (keepers?.length !== 1) return null;
  const { player } = keepers[0];
  return { id: `af_${player.id}`, name: player.name };
}

const meeting = z.object({
  fixture: z.object({
    id,
    date: z.iso.datetime({ offset: true }),
    status: z.object({ short: z.string() }),
  }),
  league: z.object({ id }),
  teams: z.object({ home: z.object({ id }), away: z.object({ id }) }),
  goals: z.object({ home: score.nullable(), away: score.nullable() }),
});

export function checkedMeetings(input: unknown, f: FinishedFixture) {
  const parsed = z.array(meeting).safeParse(input);
  if (!parsed.success) return null;
  const teams = new Set([f.teams.home.id, f.teams.away.id]);
  const seen = new Set<number>();
  const meetings = [];
  for (const r of parsed.data) {
    if (
      r.fixture.status.short !== "FT" ||
      r.league.id !== f.league.id ||
      r.fixture.id === f.fixture.id ||
      Date.parse(r.fixture.date) >= Date.parse(f.fixture.date)
    )
      continue;
    const { home, away } = r.teams;
    if (
      !teams.has(home.id) ||
      !teams.has(away.id) ||
      home.id === away.id ||
      seen.has(r.fixture.id) ||
      r.goals.home == null ||
      r.goals.away == null
    )
      return null;
    seen.add(r.fixture.id);
    meetings.push({
      date: r.fixture.date,
      home_id: `af_${home.id}`,
      away_id: `af_${away.id}`,
      home_goals: r.goals.home,
      away_goals: r.goals.away,
    });
  }
  return meetings.sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
}

const standing = z.object({
  team,
  rank: id.max(PREMIER_LEAGUE_CLUBS),
  points: z.number().int(),
  goalsDiff: z.number().int().nullish(),
  all: z.object({
    played: score.max((PREMIER_LEAGUE_CLUBS - 1) * 2),
    win: score.max((PREMIER_LEAGUE_CLUBS - 1) * 2).nullish(),
    draw: score.max((PREMIER_LEAGUE_CLUBS - 1) * 2).nullish(),
    lose: score.max((PREMIER_LEAGUE_CLUBS - 1) * 2).nullish(),
  }),
  description: z.string().nullish(),
});

// An incomplete or cross-season table would change the next match ranking.
// Keep the previous eligible snapshot instead.
export function checkedStandings(input: unknown, season: number) {
  const schema = z
    .array(
      z.object({
        league: z.object({
          id: z.literal(PREMIER_LEAGUE.providerId),
          season: z.literal(season),
          standings: z.array(z.array(standing).length(PREMIER_LEAGUE_CLUBS)).length(1),
        }),
      }),
    )
    .length(1);
  const data = schema.safeParse(input);
  if (!data.success) return null;
  const rows = data.data[0].league.standings[0];
  if (
    new Set(rows.map((row) => row.rank)).size !== rows.length ||
    new Set(rows.map((row) => row.team.id)).size !== rows.length
  )
    return null;
  return rows;
}

// Match identity is the competition, London date and both named sides.
// Do not use partial token overlap. "Manchester" is not a club identity.
const clubAliases = new Map([
  ["brighton", "brighton and hove albion"],
  ["coventry", "coventry city"],
  ["hull", "hull city"],
  ["ipswich", "ipswich town"],
  ["leeds", "leeds united"],
  ["man city", "manchester city"],
  ["man united", "manchester united"],
  ["man utd", "manchester united"],
  ["newcastle", "newcastle united"],
  ["nottm forest", "nottingham forest"],
  ["nott m forest", "nottingham forest"],
  ["nottingham", "nottingham forest"],
  ["spurs", "tottenham hotspur"],
  ["tottenham", "tottenham hotspur"],
  ["west ham", "west ham united"],
  ["wolves", "wolverhampton wanderers"],
  ["wolverhampton", "wolverhampton wanderers"],
]);

function clubKey(value: string) {
  const key = value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^(?:afc|fc) /, "")
    .replace(/ (?:afc|fc)$/, "");
  return clubAliases.get(key) ?? key;
}

const confirmedScore = z.object({
  status: z.literal("FINISHED"),
  competition: z.object({ code: z.literal(PREMIER_LEAGUE.footballDataCode) }),
  utcDate: z.iso.datetime({ offset: true }),
  homeTeam: z.object({ name }),
  awayTeam: z.object({ name }),
  score: z.object({ fullTime: z.object({ home: score, away: score }) }),
});

/** The feed names the competition once for the whole list. A row that carries
 *  its own label keeps it, so a match from elsewhere is still refused. */
export function listedScores(answer: unknown): unknown[] | null {
  const list = z
    .object({ matches: z.array(z.unknown()), competition: z.unknown().optional() })
    .safeParse(answer).data;
  if (!list) return null;
  return list.matches.map((row) =>
    row && typeof row === "object" && !("competition" in row)
      ? { ...row, competition: list.competition }
      : row,
  );
}

/** Which fields stopped the finished rows being read. Names only, no values. */
export function unreadableScoreFields(rows: unknown[]): string[] {
  return [
    ...new Set(
      rows.flatMap(
        (row) => confirmedScore.safeParse(row).error?.issues.map((i) => i.path.join(".")) ?? [],
      ),
    ),
  ];
}

export function scoreAgreement(rows: unknown[], f: FinishedFixture): boolean | null {
  const day = londonDate(new Date(f.fixture.date));
  const home = clubKey(f.teams.home.name);
  const away = clubKey(f.teams.away.name);
  if (!home || !away || home === away) return null;
  const results = rows.flatMap((row) => {
    const { data } = confirmedScore.safeParse(row);
    if (
      !data ||
      londonDate(new Date(data.utcDate)) !== day ||
      clubKey(data.homeTeam.name) !== home ||
      clubKey(data.awayTeam.name) !== away
    )
      return [];
    return [data.score.fullTime];
  });
  if (results.length !== 1) return null;
  return results[0].home === f.goals.home && results[0].away === f.goals.away;
}

export function keeperMinutes(
  gk: { id: string; name: string } | null,
  teamId: number,
  events: NonNullable<ReturnType<typeof checkedEvents>>["events"],
) {
  if (!gk) return { name: null, subbed: false };
  const side = `af_${teamId}`;
  for (const e of events) {
    if (e.team_id !== side) continue;
    if (e.type === "sub") {
      if (!e.assist_player_id) return { name: null, subbed: false };
      if (e.assist_player_id === gk.id) return { name: gk.name, subbed: true };
    }
    if ((e.type === "red" || e.type === "second_yellow") && (!e.player_id || e.player_id === gk.id))
      return { name: null, subbed: false };
  }
  return { name: gk.name, subbed: false };
}
