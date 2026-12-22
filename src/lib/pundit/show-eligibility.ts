import { londonDate } from "@/lib/london-date";
import { PREMIER_LEAGUE_ID } from "@/lib/premier-league";

/** Only deliberately written, operator-safe details may be carried out of
 * a free input check. Provider and database response bodies stay private. */
export class EditorialInputError extends Error {}

export type ShowMatch = {
  id: string;
  status: string;
  league_id: string;
  kickoff_at: string;
  home_team_id: string;
  away_team_id: string;
  home_score: number | null;
  away_score: number | null;
  context: { feeds_agree: boolean | null } | null;
  events: Array<{ type: string; team_id: string | null }>;
};

// A manually named match needs the same checks as the scheduled pick.
// Run again on the snapshot the writer will actually use.
export function showBlocker(
  match: ShowMatch,
  coverageDate?: string,
  requireConfirmation = false,
): string | null {
  if (
    match.league_id !== PREMIER_LEAGUE_ID ||
    !match.context ||
    match.context.feeds_agree === false ||
    (requireConfirmation && match.context.feeds_agree !== true)
  )
    return "Match is ineligible for a Premier League show. Check league, context and score agreement.";
  if (
    !Number.isFinite(Date.parse(match.kickoff_at)) ||
    (coverageDate && londonDate(new Date(match.kickoff_at)) !== coverageDate)
  )
    return "The selected match does not belong to the requested coverage date.";
  if (match.status !== "finished" || match.home_score == null || match.away_score == null)
    return "A show needs a finished match with a final score.";
  if (
    !match.home_team_id ||
    !match.away_team_id ||
    match.home_team_id === match.away_team_id ||
    !Number.isSafeInteger(match.home_score) ||
    !Number.isSafeInteger(match.away_score) ||
    match.home_score < 0 ||
    match.away_score < 0
  )
    return "Invalid result or club identity.";
  if (!Array.isArray(match.events) || !match.events.length)
    return "The match has no recorded timeline.";
  if (
    match.events.some((e) => e.team_id !== match.home_team_id && e.team_id !== match.away_team_id)
  )
    return "An event belongs to a different club.";
  const goals = match.events.filter((e) => ["goal", "own_goal", "penalty_goal"].includes(e.type));
  if (
    goals.filter((e) => e.team_id === match.home_team_id).length !== match.home_score ||
    goals.filter((e) => e.team_id === match.away_team_id).length !== match.away_score
  )
    return "Stored events do not support the final score.";
  return null;
}
