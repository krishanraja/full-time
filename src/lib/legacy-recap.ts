import type { Episode } from "@/data/mockEpisodes";
import { londonDate } from "./london-date";
import { isPremierLeague } from "./premier-league";
import { hasReleasedAt, safePublishedUrl } from "./published-show";

export type ArchiveFixture = {
  status: string;
  home_score: number | null;
  away_score: number | null;
  kickoff_at: string;
  league_id: string | null;
  home_team_id: string | null;
  away_team_id: string | null;
  leagues: { name: string } | null;
  home: { name: string } | null;
  away: { name: string } | null;
  context: { feeds_agree: boolean | null } | null;
};
export type ArchivedRecording = {
  id: string;
  match_id: string;
  status: string;
  title: string;
  hook: string;
  script: string;
  duration_sec: number;
  badge: string | null;
  audio_url: string | null;
  og_image_url: string | null;
  published_at: string;
};
export type FeedEpisode = Episode & {
  format: "match";
  matchId: string;
  matchLabel: string;
  coverageDate: string;
  script: string;
  audioUrl: string | null;
  ogImageUrl: string | null;
  publishedAt: string;
};

type DatedFixture = Pick<ArchiveFixture, "status" | "kickoff_at" | "league_id" | "context">;
type Listing = Pick<ArchivedRecording, "status" | "published_at" | "duration_sec" | "audio_url">;

export function eligibleArchiveMatch(match: DatedFixture | null, now: Date) {
  return (
    !!match &&
    isPremierLeague(match.league_id) &&
    match.status === "finished" &&
    hasReleasedAt(match.kickoff_at, now) &&
    match.context?.feeds_agree !== false
  );
}

export function archivedAudio(row: Listing, match: DatedFixture | null, now: Date) {
  return match &&
    eligibleArchiveMatch(match, now) &&
    row.status === "published" &&
    hasReleasedAt(row.published_at, now) &&
    Date.parse(row.published_at) >= Date.parse(match.kickoff_at) &&
    Number.isSafeInteger(row.duration_sec) &&
    row.duration_sec > 0 &&
    safePublishedUrl(row.audio_url)
    ? row.audio_url
    : null;
}

export function archivedFixture(match: ArchiveFixture) {
  const homeTeam = match.home?.name?.trim() || "Unknown home team";
  const awayTeam = match.away?.name?.trim() || "Unknown away team";
  const known = (value: number | null) =>
    value !== null && Number.isSafeInteger(value) && value >= 0;
  const scoreKnown = known(match.home_score) && known(match.away_score);
  return {
    homeTeam,
    awayTeam,
    scoreKnown,
    homeScore: scoreKnown ? match.home_score : null,
    awayScore: scoreKnown ? match.away_score : null,
    competition: match.leagues?.name ?? "Premier League",
    leagueId: match.league_id,
    homeTeamId: match.home_team_id,
    awayTeamId: match.away_team_id,
    matchLabel: scoreKnown
      ? `${homeTeam} ${match.home_score}-${match.away_score} ${awayTeam}`
      : `${homeTeam} v ${awayTeam}`,
  };
}

/** Legacy rows can have a published transcript without a recording. The
 * player and sitemap require audio. A held row cannot supply either. */
export function archivedEpisode(
  row: ArchivedRecording,
  match: ArchiveFixture | null,
  now: Date,
): FeedEpisode | null {
  if (
    !match ||
    !eligibleArchiveMatch(match, now) ||
    row.status !== "published" ||
    !hasReleasedAt(row.published_at, now) ||
    Date.parse(row.published_at) < Date.parse(match.kickoff_at)
  )
    return null;
  const audioUrl = archivedAudio(row, match, now);
  if (!audioUrl && !row.script?.trim()) return null;
  return {
    ...archivedFixture(match),
    format: "match",
    id: row.id,
    matchId: row.match_id,
    title: row.title,
    hook: row.hook,
    script: row.script,
    coverageDate: londonDate(new Date(match.kickoff_at)),
    durationSec: audioUrl ? row.duration_sec : 0,
    badge: (row.badge as FeedEpisode["badge"]) ?? undefined,
    audioUrl,
    ogImageUrl: safePublishedUrl(row.og_image_url) ? row.og_image_url : null,
    publishedAt: row.published_at,
  };
}
