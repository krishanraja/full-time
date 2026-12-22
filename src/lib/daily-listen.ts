import type { Episode } from "@/data/mockEpisodes";
import { supabase } from "@/integrations/supabase/client";
import { hasClientSupabaseConfig } from "./supabase-availability";

// Reserve the receipt before awaiting the schema probe. A busy stream can
// fire several playing events before the first insert returns.
const receipts = new Set<string>();
let receiptDay = "";
let variantColumn: boolean | undefined;

// Releases can reach the player before the database migration. Probe only
// metadata, once per page, and leave the legacy table completely untouched.
async function canRecordEdition() {
  if (variantColumn !== undefined) return variantColumn;
  const { error } = await supabase.from("listens").select("variant_id").limit(0);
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
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    const user = data.session?.user;
    if (!user || user.is_anonymous) return;
    const day = new Date().toISOString().slice(0, 10);
    if (day !== receiptDay) {
      receipts.clear();
      receiptDay = day;
    }
    const receipt = [user.id, ep.id, day].join(":");
    if (receipts.has(receipt)) return;
    receipts.add(receipt);
    try {
      if (!(await canRecordEdition())) return;
      const { error: writeError } = await supabase.from("listens").insert({
        variant_id: ep.id,
        user_id: user.id,
      });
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
