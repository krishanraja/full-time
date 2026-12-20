import type { Episode } from "@/data/mockEpisodes";
import { supabase } from "@/integrations/supabase/client";
import { hasClientSupabaseConfig } from "./supabase-availability";

let lastReceipt = "";

// A published edition is not an archive episode. Supabase RLS checks the
// account and publication state, and the index deduplicates across tabs.
export async function recordDailyListen(ep: Episode) {
  if (
    ep.format !== "daily" ||
    !hasClientSupabaseConfig() ||
    !ep.audioUrl ||
    /^(data|blob):/.test(ep.audioUrl)
  )
    return;
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    const user = data.session?.user;
    if (!user || user.is_anonymous) return;
    const receipt = [user.id, ep.id, new Date().toISOString().slice(0, 10)].join(":");
    if (receipt === lastReceipt) return;
    const { error: writeError } = await supabase.from("listens").insert({
      variant_id: ep.id,
      user_id: user.id,
    });
    if (writeError && writeError.code !== "23505") throw writeError;
    lastReceipt = receipt;
  } catch {
    // Keep user IDs and backend errors out of client logs.
    console.warn("[listens] Could not save the daily listen.");
  }
}
