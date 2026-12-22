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
import { dailyGenerationLimit, isProProfile, FREE_DAILY_GENERATION_LIMIT } from "@/lib/entitlement";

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
};

/** The legacy episode pipeline is not the six-pundit system and is off by
 *  default. Prelaunch mode is about publishing, not about this. */
export function legacyGenerationEnabled(): boolean {
  return process.env.ENABLE_LEGACY_DAILY_DROP === "true";
}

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

/** The caller's allowance for today. Pro buys a bigger one, so the limit has
 *  to be resolved from the profile rather than being a module constant. */
async function limitFor(userId: string): Promise<number> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: prof } = await supabaseAdmin
    .from("profiles")
    .select("plan, subscription_status, current_period_end")
    .eq("id", userId)
    .maybeSingle();
  return dailyGenerationLimit(isProProfile(prof));
}

async function remainingFor(userId: string, limit?: number): Promise<number> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const dayStart = new Date().toISOString().slice(0, 10) + "T00:00:00Z";
  const { count } = await supabaseAdmin
    .from("generation_requests")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .neq("status", "failed") // a failed attempt costs nothing
    .gte("created_at", dayStart);
  return Math.max(0, (limit ?? (await limitFor(userId))) - (count ?? 0));
}

export const getArchive = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ArchiveData> => {
    setResponseHeader("Cache-Control", "private, no-store");
    if (context.claims.is_anonymous !== false) throw new Error("Sign in to browse the archive.");
    const now = new Date();
    const generationEnabled = legacyGenerationEnabled();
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
    const dailyLimit = generationEnabled ? await limitFor(context.userId) : 0;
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
      remainingToday: generationEnabled ? await remainingFor(context.userId, dailyLimit) : 0,
      dailyLimit,
      generationEnabled,
    };
  });

// Narrate a named game on demand. Signed-in only, DAILY_GENERATION_LIMIT per
// UTC day. Fail-closed like everything else: if the engine cannot prove the
// recap right, the user gets an honest error and the attempt is not charged.
export const requestEpisode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ matchId: z.string().min(1) }))
  .handler(async ({ data, context }): Promise<{ episode: FeedEpisode; remainingToday: number }> => {
    // Prelaunch mode is about whether shows publish. It was standing in for
    // this too, so turning it off to publish the first show quietly opened a
    // button that spends model and narration money on the superseded episode
    // pipeline. This gate is its own flag, and it is off unless someone says
    // otherwise.
    if (!legacyGenerationEnabled()) {
      throw new Error(
        "On-demand narration is off. Full Time publishes the daily six-pundit show instead.",
      );
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    if (context.claims.is_anonymous !== false) throw new Error("Sign in to use the archive.");
    const { runEpisodePipeline } = await import("@/lib/api/episode-pipeline.functions");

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

    const existing = await fetchShaped();
    if (existing.episode) {
      return { episode: existing.episode, remainingToday: await remainingFor(context.userId) };
    }
    if (!existing.generatable) {
      throw new Error("We do not hold the minute-by-minute data for this one yet.");
    }

    const limit = await limitFor(context.userId);
    const remaining = await remainingFor(context.userId, limit);
    if (remaining <= 0) {
      throw new Error(`That is ${limit} narrations today. The counter resets at midnight UTC.`);
    }

    const { data: req, error: reqErr } = await supabaseAdmin
      .from("generation_requests")
      .insert({ user_id: context.userId, match_id: data.matchId, status: "running" })
      .select("id")
      .single();
    if (reqErr) throw new Error(reqErr.message);

    try {
      const result = await runEpisodePipeline(data.matchId);
      await supabaseAdmin
        .from("generation_requests")
        .update({ status: "done", episode_id: result.episodeId ?? null })
        .eq("id", req.id);
    } catch (e) {
      await supabaseAdmin
        .from("generation_requests")
        .update({
          status: "failed",
          error: e instanceof Error ? e.message.slice(0, 300) : "unknown",
        })
        .eq("id", req.id);
      throw new Error(
        "We could not verify this recap against the match facts, so we did not publish it. Nothing was counted against your day.",
      );
    }

    const after = await fetchShaped();
    if (!after.episode)
      throw new Error("Generation finished but the episode did not land. Try again.");
    return { episode: after.episode, remainingToday: await remainingFor(context.userId) };
  });
