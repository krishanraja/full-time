import { archivedAudio, archivedFixture } from "@/lib/legacy-recap";
import { londonDate } from "@/lib/london-date";
import { PREMIER_LEAGUE_ID } from "@/lib/premier-league";
import { publicClient } from "./public-client.server";

/** The sitemap and text index share the archive's release criteria. Neither
 * needs a transcript. Keep static pages usable on an outage and distinguish
 * an unavailable catalogue from a confirmed empty one. */
export async function legacyIndex(limit: number) {
  const now = new Date();
  try {
    const { data, error } = await publicClient()
      .from("episodes")
      .select(
        "id, status, hook, published_at, duration_sec, audio_url, matches!inner(status,league_id,kickoff_at,context:match_context(feeds_agree),home_score,away_score,home_team_id,away_team_id,leagues:league_id(name),home:home_team_id(name),away:away_team_id(name))",
      )
      .eq("matches.status", "finished")
      .eq("matches.league_id", PREMIER_LEAGUE_ID)
      .eq("status", "published")
      .lte("published_at", now.toISOString())
      .lte("matches.kickoff_at", now.toISOString())
      .not("audio_url", "is", null)
      .order("published_at", { ascending: false })
      .order("id")
      .limit(limit)
      .abortSignal(AbortSignal.timeout(6000));
    if (error) throw error;
    return data.flatMap((row) => {
      if (!archivedAudio(row, row.matches, now)) return [];
      return [
        {
          id: row.id,
          label: archivedFixture(row.matches).matchLabel,
          day: londonDate(new Date(row.matches.kickoff_at)),
          publishedAt: row.published_at,
          hook: row.hook.replace(/\s+/g, " ").trim(),
        },
      ];
    });
  } catch {
    console.error("[archive] public episode index unavailable");
    return null;
  }
}
