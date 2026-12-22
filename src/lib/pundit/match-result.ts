import { isPremierLeague } from "@/lib/premier-league";

// A single join gives the result, cross-check and observations from the
// same database snapshot. Both settlement and public receipts use it.
export const resultFields =
  "league_id,status,kickoff_at,home_score,away_score,home:home_team_id(name),away:away_team_id(name),context:match_context(feeds_agree),stats:match_stats(*)";

export type ResultMatch = {
  league_id: string;
  status: string;
  kickoff_at: string;
  home_score: number | null;
  away_score: number | null;
  home: { name: string } | null;
  away: { name: string } | null;
  context: { feeds_agree: boolean | null } | null;
  stats: Record<string, number | string | null> | null;
};

function margin(a: unknown, b: unknown) {
  return typeof a === "number" && typeof b === "number" && Number.isFinite(a) && Number.isFinite(b)
    ? a - b
    : null;
}

function goalCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function confirmedResult(match: ResultMatch | null, kickoff: string, now: number) {
  if (
    !match ||
    !isPremierLeague(match.league_id) ||
    match.status !== "finished" ||
    match.context?.feeds_agree !== true ||
    !(Date.parse(kickoff) < now) ||
    Date.parse(kickoff) !== Date.parse(match.kickoff_at) ||
    !goalCount(match.home_score) ||
    !goalCount(match.away_score)
  )
    return null;
  const { home_score: home, away_score: away, stats } = match;
  const outcome: "home" | "away" | "draw" = home > away ? "home" : home < away ? "away" : "draw";
  const metrics: Record<string, number | string | null | undefined> = {
    ...stats,
    result: outcome,
    home_score: home,
    away_score: away,
    total_goals: home + away,
    goal_difference: home - away,
    home_xg_margin: margin(stats?.home_xg, stats?.away_xg),
    away_xg_margin: margin(stats?.away_xg, stats?.home_xg),
    home_shot_margin: margin(stats?.home_shots, stats?.away_shots),
    away_shot_margin: margin(stats?.away_shots, stats?.home_shots),
  };
  return { outcome, metrics, home, away };
}
