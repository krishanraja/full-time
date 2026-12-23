import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { publicClient } from "./public-client.server";
import { z } from "zod";
import { archivedEpisode } from "@/lib/legacy-recap";
import {
  currentCoverageDate,
  londonDate,
  londonDayBounds,
  londonTimeLabel,
} from "@/lib/london-date";
import {
  PREMIER_LEAGUE_CLUBS,
  PREMIER_LEAGUE_ID,
  clubDisplayName,
  crestUrl,
  clubSeason,
  leagueSeasonFor,
  tableClubIds,
  currentSeasonClubs,
} from "@/lib/premier-league";
export type { FeedEpisode } from "@/lib/legacy-recap";
export type TonightMatch = { id: string; label: string; kickoff: string };

const episodeFields =
  "id, match_id, status, title, hook, script, duration_sec, badge, audio_url, og_image_url, published_at, matches!inner(status, home_score, away_score, kickoff_at, league_id, home_team_id, away_team_id, leagues:league_id(name), home:home_team_id(name), away:away_team_id(name), context:match_context(feeds_agree))" as const;

export const getTodayFeed = createServerFn({ method: "GET" }).handler(async () => {
  const sb = publicClient();
  const now = new Date();
  const coverageDate = currentCoverageDate(now);
  const coverage = londonDayBounds(coverageDate);
  const upcoming = londonDayBounds(londonDate());

  const [episodesRes, tonightRes, codaRes, coverageRes] = await Promise.all([
    sb
      .from("episodes")
      .select(episodeFields)
      .eq("status", "published")
      .eq("matches.league_id", PREMIER_LEAGUE_ID)
      .eq("matches.status", "finished")
      .lte("published_at", now.toISOString())
      .gte("matches.kickoff_at", coverage.start.toISOString())
      .lt("matches.kickoff_at", coverage.end.toISOString())
      .order("published_at", { ascending: false })
      .limit(20),
    sb
      .from("matches")
      .select("id, kickoff_at, home:home_team_id(name), away:away_team_id(name)")
      .eq("status", "scheduled")
      .eq("league_id", PREMIER_LEAGUE_ID)
      .gte("kickoff_at", upcoming.start.toISOString())
      .lt("kickoff_at", upcoming.end.toISOString())
      .order("kickoff_at")
      .limit(6),
    sb
      .from("synthesis_insights")
      .select("text")
      .eq("status", "shipped")
      .eq("drop_date", coverageDate)
      .limit(1),
    sb
      .from("matches")
      .select("id", { count: "exact", head: true })
      .eq("status", "finished")
      .eq("league_id", PREMIER_LEAGUE_ID)
      .gte("kickoff_at", coverage.start.toISOString())
      .lt("kickoff_at", coverage.end.toISOString()),
  ]);

  if (episodesRes.error) throw new Error(episodesRes.error.message);
  if (tonightRes.error) throw new Error(tonightRes.error.message);
  const coda: string | null = (codaRes.data as { text: string }[] | null)?.[0]?.text ?? null;

  if (coverageRes.error) throw new Error("Match coverage unavailable.");
  const episodes = (episodesRes.data ?? []).flatMap((row) => {
    const ep = archivedEpisode(row, row.matches, now);
    return ep?.audioUrl ? [ep] : [];
  });
  // Legacy episode rows predate the world-class harness. They remain available
  // as archive/demo material, but cannot appear as a current drop in pre-launch.
  const currentEpisodes = process.env.PRELAUNCH_MODE === "false" ? episodes : [];
  const tonight: TonightMatch[] = (tonightRes.data ?? []).map((m) => {
    const home = (m.home as { name?: string } | null)?.name ?? "Unknown home team";
    const away = (m.away as { name?: string } | null)?.name ?? "Unknown away team";
    return { id: m.id, label: `${home} vs ${away}`, kickoff: londonTimeLabel(m.kickoff_at) };
  });

  const state =
    currentEpisodes.length > 0 ? "published" : (coverageRes.count ?? 0) > 0 ? "pending" : "off_day";
  return { episodes: currentEpisodes, tonight, coda, coverageDate, state };
});

export const getEpisode = createServerFn({ method: "GET" })
  .validator(z.object({ id: z.string().uuid() }))
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const sb = publicClient();
    const now = new Date();
    const { data: row, error } = await sb
      .from("episodes")
      .select(episodeFields)
      .eq("id", data.id)
      .eq("status", "published")
      .eq("matches.league_id", PREMIER_LEAGUE_ID)
      .eq("matches.status", "finished")
      .lte("published_at", now.toISOString())
      .abortSignal(AbortSignal.timeout(6000))
      .maybeSingle();
    if (error) throw new Error("The archive is unavailable.");
    return { id: data.id, episode: row ? archivedEpisode(row, row.matches, now) : null };
  });

/** Current-season standings name all twenty clubs on matchday one. If
 * unavailable, prefer a complete stored season and identify the fallback. */
export const getPremierLeagueClubs = createServerFn({ method: "GET" }).handler(async () => {
  const sb = publicClient();
  const now = new Date();
  const current = leagueSeasonFor(londonDate(now));
  let season: number | null = current;
  let ids: string[] = [];
  try {
    // Standings have no public policy. Only return public club records.
    const { serviceRest } = await import("@/lib/pundit/service-rest.server");
    const snapshots = await serviceRest<Array<{ rows: unknown }>>(
      `standings_snapshots?league_id=eq.${PREMIER_LEAGUE_ID}&season=eq.${current}&captured_at=lte.${encodeURIComponent(now.toISOString())}&select=rows&order=captured_at.desc&limit=1`,
      { timeoutMs: 1_500 },
    );
    ids = tableClubIds(snapshots[0]?.rows);
  } catch {
    console.warn(JSON.stringify({ level: "warn", message: "teams_standings_unavailable" }));
  }
  if (!ids.length) {
    const matches = await sb
      .from("matches")
      .select("season, home_team_id, away_team_id")
      .eq("league_id", PREMIER_LEAGUE_ID)
      .in("season", [current, current - 1])
      .limit(1000)
      .abortSignal(AbortSignal.timeout(2_500));
    if (matches.error) throw new Error("The league list is unavailable.");
    ({ ids, season } = clubSeason(matches.data ?? []));
  }
  if (!ids.length) return { clubs: [], season: null, previous: false };
  const teams = await sb
    .from("teams")
    .select("id, name, crest_url")
    .in("id", ids)
    .abortSignal(AbortSignal.timeout(2_500));
  if (teams.error) throw new Error("The team names are unavailable.");
  const clubs = currentSeasonClubs(
    teams.data.filter((team) => team.name.trim()),
    ids.map((id) => ({ home_team_id: id, away_team_id: id })),
  ).map((team) => ({
    id: team.id,
    name: clubDisplayName(team.name),
    crestUrl: crestUrl(team.crest_url),
  }));
  return { clubs, season, previous: season !== current };
});
