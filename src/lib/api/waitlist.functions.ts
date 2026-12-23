import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";

export type WaitlistStatus = {
  userId: string;
  joined: boolean;
  position: number | null;
};

// The caller can read their own row. A service count is optional and never
// decides whether someone is on the list. Don't return anyone else's data.
async function statusFor(userId: string, db: SupabaseClient<Database>): Promise<WaitlistStatus> {
  const { data: row, error } = await db
    .from("waitlist")
    .select("joined_at")
    .eq("user_id", userId)
    .abortSignal(AbortSignal.timeout(2_500))
    .maybeSingle();
  if (error) throw new Error("Could not check your waitlist status.");
  if (!row) return { userId, joined: false, position: null };
  let position: number | null = null;
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const result = await supabaseAdmin
      .from("waitlist")
      .select("user_id", { count: "exact", head: true })
      .lte("joined_at", row.joined_at)
      .abortSignal(AbortSignal.timeout(1_500));
    if (!result.error && result.count && result.count > 0) position = result.count;
  } catch {
    // The position can be unavailable even with a confirmed membership.
  }
  return { userId, joined: true, position };
}

export const getWaitlistStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<WaitlistStatus> => {
    setResponseHeader("Cache-Control", "private, no-store");
    if (context.claims.is_anonymous === true) throw new Error("An account is required.");
    return statusFor(context.userId, context.supabase);
  });

export const joinWaitlist = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      owner: z.string().uuid(),
      source: z.enum(["waitlist_page", "auth_redirect"]),
    }),
  )
  .handler(async ({ data, context }): Promise<WaitlistStatus> => {
    setResponseHeader("Cache-Control", "private, no-store");
    if (context.claims.is_anonymous === true || context.userId !== data.owner)
      throw new Error("The active account changed.");
    // A retry after a lost response preserves the original place in line.
    const { error } = await context.supabase
      .from("waitlist")
      .upsert(
        { user_id: context.userId, source: data.source },
        { onConflict: "user_id", ignoreDuplicates: true },
      )
      .abortSignal(AbortSignal.timeout(2_500));
    if (error) throw new Error("Could not confirm your place.");
    return statusFor(context.userId, context.supabase);
  });
