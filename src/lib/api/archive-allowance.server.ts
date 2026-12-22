import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { dailyGenerationLimit, isProProfile } from "@/lib/entitlement";

// Refused reads can look like a successful count of zero if only the
// count field is used. Keep the archive readable without offering a spend.
export async function readAllowance(userId: string) {
  try {
    const dayStart = new Date().toISOString().slice(0, 10) + "T00:00:00Z";
    const signal = AbortSignal.timeout(4000);
    const [account, used] = await Promise.all([
      supabaseAdmin
        .from("profiles")
        .select("plan, subscription_status, current_period_end")
        .eq("id", userId)
        .abortSignal(signal)
        .maybeSingle(),
      supabaseAdmin
        .from("generation_requests")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .neq("status", "failed")
        .gte("created_at", dayStart)
        .abortSignal(signal),
    ]);
    if (
      account.error ||
      !account.data ||
      used.error ||
      used.count === null ||
      !Number.isSafeInteger(used.count) ||
      used.count < 0
    )
      return null;
    const dailyLimit = dailyGenerationLimit(isProProfile(account.data));
    return { dailyLimit, remainingToday: Math.max(0, dailyLimit - used.count) };
  } catch {
    return null;
  }
}

const uncertain = "We couldn’t confirm the request. Check the archive before trying again.";

// The database serialises reservations by account and match. Never start
// narration without the receipt, or turn a lost reply into a free retry.
export async function requestRecording(userId: string, matchId: string) {
  const { runEpisodePipeline } = await import("./episode-pipeline.functions");
  const { data: receipt, error } = await supabaseAdmin
    .from("generation_requests")
    .insert({ user_id: userId, match_id: matchId, status: "running" })
    .select("id")
    .abortSignal(AbortSignal.timeout(4000))
    .single();
  if (error || !receipt?.id) {
    if (error?.code === "23514")
      throw new Error("No narrations left today. The limit resets at midnight UTC.");
    if (error?.code === "23505")
      throw new Error("This match already has a request. Check the archive.");
    throw new Error(uncertain);
  }

  let episodeId: string | null;
  try {
    episodeId = (await runEpisodePipeline(matchId)).episodeId;
  } catch {
    // Episode creation could have committed before the reply was lost.
    // Only a confirmed absence can return this place to the listener.
    const existing = await supabaseAdmin
      .from("episodes")
      .select("id")
      .eq("match_id", matchId)
      .abortSignal(AbortSignal.timeout(4000))
      .maybeSingle();
    if (existing.error) throw new Error(uncertain);
    episodeId = existing.data?.id ?? null;
  }

  const status = episodeId ? "done" : "failed";
  const { data: saved, error: saveError } = await supabaseAdmin
    .from("generation_requests")
    .update({ status, episode_id: episodeId, error: episodeId ? null : "No episode recorded" })
    .eq("id", receipt.id)
    .eq("status", "running")
    .select("id, status, episode_id")
    .abortSignal(AbortSignal.timeout(4000))
    .single();
  if (
    saveError ||
    saved?.id !== receipt.id ||
    saved.status !== status ||
    saved.episode_id !== episodeId
  )
    throw new Error(uncertain);
  if (!episodeId)
    throw new Error("We couldn’t create this recap. Nothing was counted against your day.");
}
