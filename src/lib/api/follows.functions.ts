import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const getMyFollows = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    setResponseHeader("Cache-Control", "private, no-store");
    const { userId, claims, supabase } = context;
    if (claims.is_anonymous === true) throw new Error("An account is required.");
    const { data, error } = await supabase
      .from("follows")
      .select("entity_type, entity_id")
      .eq("user_id", userId);
    if (error) throw new Error("Could not read your teams.");
    return { userId, ids: data.map((row) => `${row.entity_type}:${row.entity_id}`) };
  });

// A toggle is ambiguous after a missed response or another device's write.
// The expected account is an additional check. RLS and the verified bearer
// identity remain authoritative for both the write and its readback.
export const setFollow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      owner: z.string().uuid(),
      id: z.string().regex(/^team:[a-zA-Z0-9_-]{1,64}$/),
      following: z.boolean(),
    }),
  )
  .handler(async ({ data, context }) => {
    const { userId, claims, supabase } = context;
    if (claims.is_anonymous === true || data.owner !== userId)
      throw new Error("The active account changed.");
    const row = { user_id: userId, entity_type: "team", entity_id: data.id.slice(5) };
    const table = () => supabase.from("follows");
    const { error } = data.following
      ? await table().upsert(row, { ignoreDuplicates: true })
      : await table().delete().match(row);
    if (error) throw new Error("Could not save your team.");
    const result = await table().select("entity_id").match(row).maybeSingle();
    if (result.error || Boolean(result.data) !== data.following)
      throw new Error("Could not confirm your team.");
    return { id: data.id, following: data.following };
  });
