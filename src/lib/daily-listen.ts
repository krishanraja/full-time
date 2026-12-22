import type { Episode } from "@/data/mockEpisodes";
import { supabase } from "@/integrations/supabase/client";
import { hasClientSupabaseConfig } from "./supabase-availability";

// Reserve the receipt before awaiting the schema probe. A busy stream can
// fire several playing events before the first insert returns.
const receipts = new Set<string>();
let receiptDay = "";
let variantColumn: boolean | undefined;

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

// Releases can reach the player before the database migration. Probe only
// metadata, once per page, and leave the legacy table completely untouched.
async function canRecordEdition(signal: AbortSignal) {
  if (variantColumn !== undefined) return variantColumn;
  const { error } = await bounded(
    supabase.from("listens").select("variant_id,started_on").limit(0).abortSignal(signal),
    signal,
  );
  if (!error) {
    variantColumn = true;
    return true;
  }
  if (error.code === "42703" || error.code === "PGRST204") {
    console.warn("[listens] Daily edition storage is not available yet.");
    variantColumn = false;
    return false;
  }
  throw error;
}

// A published edition is not an archive episode. Supabase RLS checks the
// account and publication state, and the index deduplicates across tabs.
export async function recordDailyListen(ep: Episode) {
  if (
    ep.format !== "daily" ||
    !hasClientSupabaseConfig() ||
    !ep.audioUrl ||
    /^(data:|blob:|__fixture_audio__)/i.test(ep.audioUrl.trim())
  )
    return;
  const utcDay = () => new Date().toISOString().slice(0, 10);
  const day = utcDay();
  try {
    const signal = AbortSignal.timeout(8000);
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
      if (!(await canRecordEdition(signal)) || utcDay() !== day) {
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
