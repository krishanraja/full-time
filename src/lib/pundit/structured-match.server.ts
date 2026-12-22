import { addCalendarDays, londonLocalTime, londonDate } from "@/lib/london-date";
import { previousResults, validResult } from "./dated-results";
import { EditorialInputError, showBlocker } from "./show-eligibility";
import {
  outgoingPlayer,
  type PriorMatch,
  type PriorMeeting,
  type StructuredMatchInput,
} from "./evidence";
import { loadIntakeEvidence } from "./evidence-intake.server";

function nullableNumber(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

type EstimateRow = {
  source_id: string;
  rights_basis: string;
  model: string;
  home_xg: number | string | null;
  away_xg: number | string | null;
};

type PriorRow = {
  context: { feeds_agree: boolean | null } | null;
  kickoff_at: string;
  home_team_id: string;
  away_team_id: string;
  home_score: number | null;
  away_score: number | null;
  home: { name: string } | null;
  away: { name: string } | null;
};

/** A sample of confirmed results before the game.
 *
 *  Read from matches we have already ingested and verified, never from a live
 *  call, so the pack stays closed-world and reproducible. A side with two
 *  matches behind it gets two; the pundit is told how many it is looking at. */
function priorMatches(rows: PriorRow[], teamId: string, kickoff: string): PriorMatch[] {
  const form: PriorMatch[] = [];
  // Stop at a known dispute. Missing rows still prevent inferring a streak.
  for (const row of rows) {
    const atHome = row.home_team_id === teamId;
    const opponent = atHome ? row.away?.name : row.home?.name;
    if (
      row.context?.feeds_agree !== true ||
      row.home_team_id === row.away_team_id ||
      !opponent ||
      row.home_score == null ||
      row.away_score == null ||
      row.home_score < 0 ||
      row.away_score < 0
    )
      break;
    form.push({
      date: row.kickoff_at,
      opponent,
      venue: atHome ? "home" : "away",
      goalsFor: atHome ? row.home_score : row.away_score,
      goalsAgainst: atHome ? row.away_score : row.home_score,
    });
  }
  return previousResults(form, kickoff).slice(0, FORM_MATCHES);
}

/** Three, not five.
 *
 *  Every judge call carries the whole evidence pack, so each extra prior result
 *  is paid for fourteen times per attempt per pundit. Five apiece plus five
 *  meetings nearly doubled the pack and took a single pundit's step from 32
 *  cents to 71, over its ceiling, and the run died. Three is enough to say what
 *  a side arrived carrying. */
const FORM_MATCHES = 3;

/** How far back a result can be and still be form.
 *
 *  The lookup used to take the three most recent finished matches with no lower
 *  bound, which is only the same thing as form when the database holds a
 *  continuous season. It does not. On 2026-09-04 Liverpool's third most recent
 *  away result was a draw at Leeds dated 2025-12-06, nine months earlier, and
 *  the pack presented it beside two August results as though the three were a
 *  run. The claim laboratory licensed "three consecutive draws" from it, all six
 *  writers built on that, and the factual judge caught it: "the gap between the
 *  Leeds draw and the Newcastle draw spans more than eight months".
 *
 *  Sixty days covers a normal run of fixtures including an international break,
 *  and excludes anything on the far side of a summer. A side with fewer results
 *  inside the window simply has less form, which is the honest answer. */
const FORM_WINDOW_DAYS = 60;

export async function loadStructuredMatch(
  matchId: string,
  options: { evidenceEnd?: string; forShow?: boolean; requireConfirmation?: boolean } = {},
) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // The result and the evidence for it must be the same revision, even if
  // a correction commits while we read. PostgREST embeds these relations in
  // one SQL statement. A read error cannot masquerade as an empty timeline.
  const { data: match, error: matchError } = await supabaseAdmin
    .from("matches")
    .select(
      `
      id,status,kickoff_at,home_team_id,away_team_id,home_score,away_score,league_id,season,
      leagues:league_id(name),home:home_team_id(name),away:away_team_id(name),
      events:match_events(id,type,minute,added_time,team_id,player_name,detail,source,
        teams:team_id(name),assist:players!match_events_assist_player_id_fkey(name)),
      stats:match_stats(*),
      context:match_context(feeds_agree,matchday,home_gk_name,away_gk_name,home_gk_subbed,away_gk_subbed)
    `,
    )
    .eq("id", matchId)
    .order("minute", { referencedTable: "events" })
    .order("added_time", { referencedTable: "events", nullsFirst: true })
    .order("id", { referencedTable: "events" })
    .maybeSingle();
  if (matchError) throw new EditorialInputError("Could not load the requested match.");
  if (!match) throw new EditorialInputError("Requested match was not found.");
  const { events, stats, context } = match;
  if (
    match.status !== "finished" ||
    match.home_score == null ||
    match.away_score == null ||
    !match.home?.name ||
    !match.away?.name ||
    !match.leagues?.name
  ) {
    throw new EditorialInputError("Missing final score or fixture identity.");
  }
  if (options.forShow) {
    const blocker = showBlocker(match, undefined, options.requireConfirmation);
    if (blocker) throw new EditorialInputError(blocker);
  }
  const row = match;
  const playedOn = londonDate(new Date(row.kickoff_at));

  // Form and head-to-head, both already in the database and until now read by
  // nobody. Fetched after the match itself because both queries need its
  // kickoff time and its two teams.
  const teamIds = [row.home_team_id, row.away_team_id].filter(Boolean);
  const [{ data: priorRows }, { data: h2hRows }, { data: standingsRows }, { data: estimateRows }] =
    await Promise.all([
      teamIds.length && row.season !== null
        ? supabaseAdmin
            .from("matches")
            .select(
              "kickoff_at, home_team_id, away_team_id, home_score, away_score, context:match_context(feeds_agree), home:home_team_id(name), away:away_team_id(name)",
            )
            .eq("status", "finished")
            .eq("league_id", row.league_id)
            .eq("season", row.season)
            .not("home_score", "is", null)
            .not("away_score", "is", null)
            .lt("kickoff_at", row.kickoff_at)
            // The lower bound is the fix: without it the query happily returns a
            // result from the previous calendar year and calls it form.
            .gte(
              "kickoff_at",
              new Date(
                new Date(row.kickoff_at).getTime() - FORM_WINDOW_DAYS * 24 * 60 * 60 * 1000,
              ).toISOString(),
            )
            .or(teamIds.map((id) => `home_team_id.eq.${id},away_team_id.eq.${id}`).join(","))
            .order("kickoff_at", { ascending: false })
            .limit(FORM_MATCHES * 4)
        : Promise.resolve({ data: [] }),
      teamIds.length === 2 && row.season != null
        ? supabaseAdmin
            .from("h2h_cache")
            .select("meetings")
            .eq("league_id", row.league_id)
            .eq("season", row.season)
            // The pairing is stored in whichever order the ingest saw it, and a
            // row cannot have the same team on both sides, so asking for both
            // columns to be one of these two teams matches it either way round.
            // A nested and-inside-or would do the same and would return nothing
            // at all if a bracket were wrong, which is the shape of failure that
            // has already cost this project five days of expected goals.
            .in("team_a_id", teamIds)
            .in("team_b_id", teamIds)
            .limit(1)
        : Promise.resolve({ data: [] }),
      // The league table as it stood after this match was played.
      //
      // At or after kickoff, ascending, one row: the first snapshot taken once
      // this result was in it. A table captured before the match cannot license
      // a statement about the position after it, and the most recent snapshot
      // would fold in later rounds when a backfill reaches an old fixture.
      row.league_id && row.season != null
        ? supabaseAdmin
            .from("standings_snapshots")
            .select("rows, captured_at")
            .eq("league_id", row.league_id)
            .eq("season", row.season)
            .gte("captured_at", row.kickoff_at)
            // A recovery long after the match has only today's table. Leave it
            // out, even if it is the first snapshot since kickoff.
            .lt("captured_at", londonLocalTime(addCalendarDays(playedOn, 1), 12).toISOString())
            .order("captured_at", { ascending: true })
            .limit(1)
        : Promise.resolve({ data: [] }),
      // Second opinions on the numbers, from whatever answered when this match
      // was ingested. Read from the database like everything else, so the pack
      // stays closed-world and a run is reproducible.
      //
      // Through the untyped reader because the generated Supabase types cannot
      // carry a table whose migration has not been applied, and those types are
      // regenerated from the live schema rather than hand-edited. An absent
      // table reads as no estimates, which is what no source answering looks
      // like anyway.
      (async () => {
        try {
          const { serviceRest } = await import("./service-rest.server");
          return {
            data: await serviceRest<EstimateRow[]>(
              `source_match_estimates?match_id=eq.${encodeURIComponent(matchId)}` +
                "&select=source_id,model,rights_basis,home_xg,away_xg&order=source_id.asc",
            ),
          };
        } catch {
          return { data: [] as EstimateRow[] };
        }
      })(),
    ]);
  const prior = (priorRows ?? []) as unknown as PriorRow[];
  const teamName = new Map([
    [row.home_team_id, row.home?.name],
    [row.away_team_id, row.away?.name],
  ]);

  // Two clubs, not twenty. A full table is about three thousand characters per
  // league, and a step reads the pack roughly a hundred and seventy times.
  const snapshot = (standingsRows ?? [])[0] as { rows: unknown; captured_at: string } | undefined;
  const standingFor = (teamId: string) => {
    const rows = Array.isArray(snapshot?.rows)
      ? (snapshot.rows as Array<Record<string, unknown>>)
      : [];
    const entry = rows.find((candidate) => candidate.team_id === teamId);
    if (!entry) return undefined;
    return {
      rank: nullableNumber(entry.rank as number | null),
      points: nullableNumber(entry.points as number | null),
      played: nullableNumber(entry.played as number | null),
    };
  };
  const table = snapshot
    ? {
        capturedAt: snapshot.captured_at,
        home: standingFor(row.home_team_id),
        away: standingFor(row.away_team_id),
      }
    : undefined;
  const rawMeetings = (h2hRows ?? [])[0]?.meetings;
  const past: PriorMeeting[] = [];
  if (Array.isArray(rawMeetings)) {
    for (const row of rawMeetings) {
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      const { date, home_id, away_id, home_goals, away_goals } = row;
      const home = typeof home_id === "string" && teamName.get(home_id);
      const away = typeof away_id === "string" && teamName.get(away_id);
      if (
        !home ||
        !away ||
        home_id === away_id ||
        typeof date !== "string" ||
        typeof home_goals !== "number" ||
        typeof away_goals !== "number" ||
        !validResult(home_goals, away_goals)
      )
        continue;
      past.push({
        date,
        homeTeam: home,
        awayTeam: away,
        homeGoals: home_goals,
        awayGoals: away_goals,
      });
    }
  }
  const meetings = previousResults(past, row.kickoff_at).slice(0, FORM_MATCHES);
  const stat = stats as Record<string, number | string | null> | null;
  const input: StructuredMatchInput = {
    match: {
      id: row.id,
      homeTeam: match.home.name,
      awayTeam: match.away.name,
      homeScore: match.home_score,
      awayScore: match.away_score,
      kickoffAt: row.kickoff_at,
      competition: match.leagues.name,
      source: "database-verified",
    },
    events: (events ?? []).map((event) => ({
      id: event.id,
      type: event.type as StructuredMatchInput["events"][number]["type"],
      minute: event.minute,
      addedTime: event.added_time,
      team: (event.teams as { name?: string } | null)?.name ?? event.team_id,
      player: event.player_name,
      detail: (event as { detail?: string | null }).detail ?? null,
      // Goals only. The provider keeps the incoming player of a substitution in
      // the same column, which the ingest de-inverts into player_name with the
      // outgoing man in detail. Reading it for a substitution would present the
      // player who went off as the assister, and no gate could catch that: he
      // is a real player who really was on the pitch, so the entity licence
      // would pass him and a judge would have no reason to doubt it.
      //
      // Penalties are excluded for a different reason. Whatever the provider
      // records there, it is not an assist in the sense a pundit means, and
      // this product does not make a claim stronger than its evidence.
      assist:
        event.type === "goal" ? ((event.assist as { name?: string } | null)?.name ?? null) : null,
      source: event.source ?? "database-verified",
    })),
    stats: stat
      ? {
          homeXg: nullableNumber(stat.home_xg),
          awayXg: nullableNumber(stat.away_xg),
          homeShots: nullableNumber(stat.home_shots),
          awayShots: nullableNumber(stat.away_shots),
          homeShotsOnTarget: nullableNumber(stat.home_sot),
          awayShotsOnTarget: nullableNumber(stat.away_sot),
          homeShotsInsideBox: nullableNumber(stat.home_shots_inside_box),
          awayShotsInsideBox: nullableNumber(stat.away_shots_inside_box),
          homeShotsOutsideBox: nullableNumber(stat.home_shots_outside_box),
          awayShotsOutsideBox: nullableNumber(stat.away_shots_outside_box),
          homePossession: nullableNumber(stat.home_possession),
          awayPossession: nullableNumber(stat.away_possession),
          homeCorners: nullableNumber(stat.home_corners),
          awayCorners: nullableNumber(stat.away_corners),
          homeSaves: nullableNumber(stat.home_saves),
          awaySaves: nullableNumber(stat.away_saves),
          homeBlocked: nullableNumber(stat.home_blocked),
          awayBlocked: nullableNumber(stat.away_blocked),
          source: String(stat.source ?? "database-verified"),
        }
      : undefined,
    goalkeepers: {
      home: {
        name: context?.home_gk_name ?? null,
        subbed: context?.home_gk_name ? context.home_gk_subbed : null,
      },
      away: {
        name: context?.away_gk_name ?? null,
        subbed: context?.away_gk_name ? context.away_gk_subbed : null,
      },
    },
    form: {
      home: priorMatches(
        prior.filter(
          (item) =>
            item.home_team_id === row.home_team_id || item.away_team_id === row.home_team_id,
        ),
        row.home_team_id,
        row.kickoff_at,
      ),
      away: priorMatches(
        prior.filter(
          (item) =>
            item.home_team_id === row.away_team_id || item.away_team_id === row.away_team_id,
        ),
        row.away_team_id,
        row.kickoff_at,
      ),
    },
    headToHead: meetings,
    feedsAgree: context?.feeds_agree ?? null,
    matchday: context?.matchday ?? null,
    table,
    estimates: (estimateRows ?? []).map((estimate) => ({
      sourceId: estimate.source_id,
      model: estimate.model,
      rightsBasis: estimate.rights_basis,
      homeXg: nullableNumber(estimate.home_xg),
      awayXg: nullableNumber(estimate.away_xg),
    })),
  };
  input.intakeEvidence = await loadIntakeEvidence(input.match, { end: options.evidenceEnd });
  const entities = [
    row.home?.name,
    row.away?.name,
    row.leagues?.name,
    ...input.events.flatMap((event) => [
      event.player,
      event.assist,
      event.type === "sub" ? outgoingPlayer(event.detail) : null,
    ]),
    input.goalkeepers?.home?.name,
    input.goalkeepers?.away?.name,
    // Opponents from the form and head-to-head facts. A name the pack licences
    // is a name the script may speak, and every spoken name is measured for
    // pronunciation, so the two lists have to agree.
    ...(input.form?.home ?? []).map((prior) => prior.opponent),
    ...(input.form?.away ?? []).map((prior) => prior.opponent),
    ...meetings.flatMap((meeting) => [meeting.homeTeam, meeting.awayTeam]),
  ].filter((value): value is string => Boolean(value));
  return {
    input,
    entities,
    coverageDate: playedOn,
  };
}
