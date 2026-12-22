// Archive + name-a-game (docs/15-access-and-waitlist-plan.md Phase 2).
// Browse up to 200 recent finished Premier League matches. Publishing a daily
// show does not enable the old on-demand recording pipeline.

import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { publicClient } from "./public-client.server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  archivedAudio,
  archivedEpisode,
  archivedFixture,
  eligibleArchiveMatch,
  type ArchiveFixture,
  type ArchivedRecording,
  type FeedEpisode,
} from "@/lib/legacy-recap";
import { PREMIER_LEAGUE_ID } from "@/lib/premier-league";
import { legacyGenerationEnabled, FREE_DAILY_GENERATION_LIMIT } from "@/lib/entitlement";

// Kept as an alias so existing imports (and the signed-out archive copy, which
// can only ever be quoting the free allowance) keep working.
export const DAILY_GENERATION_LIMIT = FREE_DAILY_GENERATION_LIMIT;
export type ArchiveMatch = ReturnType<typeof archivedFixture> & {
  matchId: string;
  kickoffAt: string;
  episode: Omit<FeedEpisode, "script"> | null;
  generatable: boolean;
};

export type ArchiveData = {
  matches: ArchiveMatch[];
  remainingToday: number;
  /** The caller's own daily allowance, so the UI never quotes the free number
   *  at a Pro subscriber ("20 of 3 left" was the bug waiting to happen). */
  dailyLimit: number;
  /** Whether on-demand narration is actually available.
   *
   *  It used to be inferred from prelaunch mode, which meant turning prelaunch
   *  off to publish the first show silently opened a button that spends real
   *  model and narration money on the superseded episode pipeline. The server
   *  decides and says so, rather than the client guessing from a flag that
   *  means something else. */
  generationEnabled: boolean;
  allowanceUnavailable: boolean;
};

type ArchiveRow = ArchiveFixture & {
  id: string;
  episodes: ArchivedRecording[];
  match_events: { count: number }[];
};

function shapeArchive(row: ArchiveRow, now: Date) {
  const info = archivedFixture(row);
  const published = row.episodes
    .flatMap((ep) => {
      const item = archivedEpisode(ep, row, now);
      return item ? [item] : [];
    })
    .sort(
      (a, b) =>
        Number(!!b.audioUrl) - Number(!!a.audioUrl) ||
        Date.parse(b.publishedAt) - Date.parse(a.publishedAt),
    );
  return {
    ...info,
    matchId: row.id,
    kickoffAt: row.kickoff_at,
    episode: published[0] ?? null,
    generatable: !row.episodes.length && info.scoreKnown && (row.match_events?.[0]?.count ?? 0) > 0,
  };
}

const ARCHIVE_SELECT =
  "id, status, kickoff_at, home_score, away_score, league_id, home_team_id, away_team_id, leagues:league_id(name), home:home_team_id(name), away:away_team_id(name), context:match_context(feeds_agree), episodes(id, match_id, status, title, hook, script, duration_sec, badge, audio_url, og_image_url, published_at), match_events(count)";
const archiveLimit = 200;

// Apply the same eligibility and size limit as the signed-in list. This
// request never needs the text of a script or the caller's profile.
export const getArchiveOverview = createServerFn({ method: "GET" }).handler(async () => {
  setResponseHeader("Cache-Control", "private, no-store");
  const now = new Date();
  const { data, error } = await publicClient()
    .from("matches")
    .select(
      "id,status,league_id,kickoff_at,context:match_context(feeds_agree),episodes(status,published_at,duration_sec,audio_url)",
    )
    .eq("league_id", PREMIER_LEAGUE_ID)
    .eq("status", "finished")
    .lte("kickoff_at", now.toISOString())
    .eq("episodes.status", "published")
    .lte("episodes.published_at", now.toISOString())
    .order("kickoff_at", { ascending: false })
    .order("id")
    .limit(archiveLimit)
    .abortSignal(AbortSignal.timeout(6000));
  if (error) throw new Error("Archive unavailable.");
  const visible = data.filter((match) => eligibleArchiveMatch(match, now));
  return {
    finishedMatches: visible.length,
    narrated: visible.filter((match) => match.episodes.some((ep) => archivedAudio(ep, match, now)))
      .length,
  };
});

export const getArchive = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ArchiveData> => {
    setResponseHeader("Cache-Control", "private, no-store");
    if (context.claims.is_anonymous !== false) throw new Error("Sign in to browse the archive.");
    const now = new Date();
    const { readAllowance } = await import("./archive-allowance.server");
    const enabled = legacyGenerationEnabled(process.env);
    const allowance = enabled ? await readAllowance(context.userId) : null;
    const generationEnabled = allowance !== null;
    const query = publicClient().from("matches").select(ARCHIVE_SELECT);
    // An existing hold must prevent legacy regeneration. For read-only
    // browsing, skip non-public content at the database boundary as well.
    if (!generationEnabled) {
      query.eq("episodes.status", "published").lte("episodes.published_at", now.toISOString());
    }
    const { data, error } = await query
      .eq("league_id", PREMIER_LEAGUE_ID)
      .eq("status", "finished")
      .lte("kickoff_at", now.toISOString())
      .order("kickoff_at", { ascending: false })
      .order("id")
      .limit(archiveLimit)
      .abortSignal(AbortSignal.timeout(6000));
    if (error) throw new Error("Archive unavailable.");
    return {
      matches: data
        .filter((match) => eligibleArchiveMatch(match, now))
        .map((row) => {
          const match = shapeArchive(row, now);
          const { episode, ...fixture } = match;
          // Transcripts travel with the single requested episode only.
          if (!episode)
            return {
              ...fixture,
              episode: null,
              generatable: generationEnabled && match.generatable,
            };
          const { script: _script, ...summary } = episode;
          return { ...fixture, episode: summary };
        }),
      remainingToday: allowance?.remainingToday ?? 0,
      dailyLimit: allowance?.dailyLimit ?? 0,
      generationEnabled,
      allowanceUnavailable: enabled && !allowance,
    };
  });

type GenerationResult = { episode: FeedEpisode; remainingToday: number | null };

// Narrate a named game on demand. Signed-in only, DAILY_GENERATION_LIMIT per
// UTC day. A reservation remains in place if the outcome is uncertain.
export const requestEpisode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ matchId: z.string().min(1) }))
  .handler(async ({ data, context }): Promise<GenerationResult> => {
    // Recheck before touching a match, even if a stale tab still offers it.
    if (!legacyGenerationEnabled(process.env)) {
      throw new Error(
        "On-demand narration is off. You can still play released archive recordings.",
      );
    }
    if (context.claims.is_anonymous !== false) throw new Error("Sign in to use the archive.");
    const { readAllowance, requestRecording } = await import("./archive-allowance.server");

    const sb = publicClient();
    const fetchShaped = async () => {
      const { data: row, error } = await sb
        .from("matches")
        .select(ARCHIVE_SELECT)
        .eq("id", data.matchId)
        .eq("league_id", PREMIER_LEAGUE_ID)
        .eq("status", "finished")
        .abortSignal(AbortSignal.timeout(6000))
        .single();
      const now = new Date();
      if (error || !row || !eligibleArchiveMatch(row, now))
        throw new Error("This match is unavailable.");
      return shapeArchive(row, now);
    };

    const allowance = await readAllowance(context.userId);
    if (!allowance) throw new Error("We couldn’t check your narration allowance. Try again.");
    const { dailyLimit: limit, remainingToday: remaining } = allowance;
    const existing = await fetchShaped();
    if (existing.episode) {
      return { episode: existing.episode, remainingToday: remaining };
    }
    if (!existing.generatable) {
      throw new Error("We do not hold the minute-by-minute data for this one yet.");
    }

    if (remaining <= 0) {
      throw new Error(`That is ${limit} narrations today. The counter resets at midnight UTC.`);
    }

    await requestRecording(context.userId, data.matchId);
    const after = await fetchShaped();
    if (!after.episode)
      throw new Error(
        "This recording is not available. Check the archive before requesting it again.",
      );
    return {
      episode: after.episode,
      remainingToday: (await readAllowance(context.userId))?.remainingToday ?? null,
    };
  });
