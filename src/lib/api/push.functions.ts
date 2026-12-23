import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { recapKey } from "@/lib/push-availability";

const endpoint = z.string().url().max(4096).startsWith("https://");
const device = z.object({ owner: z.string().uuid(), endpoint });

function checkOwner(userId: string, anonymous: unknown, owner: string) {
  setResponseHeader("Cache-Control", "private, no-store");
  if (anonymous === true || userId !== owner) throw new Error("The active account changed.");
}

async function registered(db: SupabaseClient<Database>, user_id: string, endpoint: string) {
  const { data, error } = await db
    .from("push_subscriptions")
    .select("id")
    .match({ user_id, endpoint })
    .abortSignal(AbortSignal.timeout(2_500))
    .maybeSingle();
  if (error) throw new Error("Could not check the morning recap.");
  return Boolean(data);
}

// Keep device endpoints out of query strings. A browser subscription may
// belong to a previous account on a shared device.
export const getRecapStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(device.extend({ endpoint: endpoint.nullable() }))
  .handler(async ({ context, data }) => {
    checkOwner(context.userId, context.claims.is_anonymous, data.owner);
    const subscribed =
      !!data.endpoint && (await registered(context.supabase, context.userId, data.endpoint));
    return { subscribed, key: recapKey(process.env) };
  });

export const savePushSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    device.extend({
      p256dh: z.string().min(1).max(256),
      auth: z.string().min(1).max(128),
    }),
  )
  .handler(async ({ data, context }) => {
    checkOwner(context.userId, context.claims.is_anonymous, data.owner);
    if (!recapKey(process.env)) throw new Error("Morning recaps are paused.");
    const { error } = await context.supabase
      .from("push_subscriptions")
      .upsert(
        {
          user_id: context.userId,
          endpoint: data.endpoint,
          p256dh: data.p256dh,
          auth: data.auth,
        },
        { onConflict: "endpoint" },
      )
      .abortSignal(AbortSignal.timeout(2_500));
    if (error || !(await registered(context.supabase, context.userId, data.endpoint)))
      throw new Error("Could not confirm the morning recap.");
    return { ok: true };
  });

export const deletePushSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(device)
  .handler(async ({ data, context }) => {
    checkOwner(context.userId, context.claims.is_anonymous, data.owner);
    const { error } = await context.supabase
      .from("push_subscriptions")
      .delete()
      .match({ user_id: context.userId, endpoint: data.endpoint })
      .abortSignal(AbortSignal.timeout(2_500));
    if (error || (await registered(context.supabase, context.userId, data.endpoint)))
      throw new Error("Could not confirm removal of the morning recap.");
    return { ok: true };
  });
