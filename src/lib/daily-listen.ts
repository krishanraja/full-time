import type { Episode } from "@/data/mockEpisodes";
import { emailReturn } from "./email-return";
import { mightHaveSession } from "./watch-session";
import { isPreviewAudio } from "./playback-evidence";
import { hasClientSupabaseConfig } from "./supabase-availability";

type Client = typeof import("@/integrations/supabase/client").supabase;

// Reserve the receipt before awaiting the schema probe. A busy stream can
// fire several playing events before the first insert returns.
const receipts = new Set<string>();
let receiptDay = "";
let variantColumnReady = false;
// A long-lived tab should notice a repaired schema on the next listening day.
let missingColumnDay = "";

// All work for this play shares one deadline. A token refresh may block
// before PostgREST can even start the fetch. Release the local reservation
// on timeout as well as aborting the underlying database request.
async function bounded<T>(request: PromiseLike<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let cancel: () => void;
  const timeout = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([request, timeout]);
  } finally {
    signal.removeEventListener("abort", cancel!);
  }
}

// The first play checks the schema and the signed-in account's existing
// start in one request. Self-read RLS scopes the count, so the URL needs
// no user ID. Return zero rows even when a receipt already exists.
async function probeEdition(supabase: Client, variantId: string, day: string, signal: AbortSignal) {
  if (variantColumnReady) return "write";
  if (missingColumnDay === day) return "missing";
  const { error, count } = await bounded(
    supabase
      .from("listens")
      .select("variant_id,started_on", { count: "exact" })
      .eq("variant_id", variantId)
      .eq("started_on", day)
      .limit(0)
      .abortSignal(signal),
    signal,
  );
  if (!error) {
    variantColumnReady = true;
    return count === 1 ? "recorded" : "write";
  }
  if (error.code === "42703" || error.code === "PGRST204") {
    console.warn("[listens] Daily edition storage is not available yet.");
    missingColumnDay = day;
    return "missing";
  }
  throw error;
}

// A published edition is not an archive episode. Supabase RLS checks the
// account and publication state, and the index deduplicates across tabs.
export async function recordDailyListen(ep: Episode) {
  if (
    ep.format !== "daily" ||
    !hasClientSupabaseConfig() ||
    !mightHaveSession() ||
    !ep.audioUrl ||
    isPreviewAudio(ep.audioUrl)
  )
    return;
  const utcDay = () => new Date().toISOString().slice(0, 10);
  const day = utcDay();
  try {
    const signal = AbortSignal.timeout(8000);
    const signingIn = emailReturn();
    if (signingIn && !(await bounded(signingIn, signal))) return;
    const { supabase } = await bounded(import("@/integrations/supabase/client"), signal);
    const { data, error } = await bounded(supabase.auth.getSession(), signal);
    if (error) throw error;
    const user = data.session?.user;
    if (!user || user.is_anonymous || utcDay() !== day) return;
    if (day !== receiptDay) {
      receipts.clear();
      receiptDay = day;
    }
    const receipt = [user.id, ep.id, day].join(":");
    if (receipts.has(receipt)) return;
    receipts.add(receipt);
    try {
      const result = await probeEdition(supabase, ep.id, day, signal);
      if (result === "recorded") return;
      if (result === "missing" || utcDay() !== day) {
        receipts.delete(receipt);
        return;
      }
      const { error: writeError } = await bounded(
        supabase
          .from("listens")
          .insert({
            variant_id: ep.id,
            user_id: user.id,
            started_on: day,
          })
          .abortSignal(signal),
        signal,
      );
      if (writeError && writeError.code !== "23505") throw writeError;
    } catch (error) {
      receipts.delete(receipt);
      throw error;
    }
  } catch {
    // Keep user IDs and backend errors out of client logs.
    console.warn("[listens] Could not save the daily listen.");
  }
}
