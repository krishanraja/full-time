import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  checkedPortalUrl,
  checkoutEnabled,
  checkoutSessionBelongsToUser,
  trustedAppOrigin,
} from "@/lib/billing-security";
import { canManageBilling, isProProfile, type Entitlement } from "@/lib/entitlement";

function getOrigin(): string {
  return trustedAppOrigin(process.env.APP_URL);
}

// Distinguish a failed lookup from an account without a subscription.
export const getEntitlement = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Entitlement> => {
    setResponseHeader("Cache-Control", "private, no-store");
    if (context.claims.is_anonymous === true) throw new Error("An account is required.");
    const { data, error } = await context.supabase
      .from("profiles")
      .select(
        "plan, subscription_status, current_period_end, stripe_customer_id, stripe_subscription_id",
      )
      .eq("id", context.userId)
      .abortSignal(AbortSignal.timeout(4_000))
      .maybeSingle();
    if (error || !data) throw new Error("Could not look up your subscription.");
    return {
      userId: context.userId,
      canManage: canManageBilling(data),
      plan: data.plan === "pro" ? "pro" : "free",
      isPro: isProProfile(data),
      status: data.subscription_status,
      currentPeriodEnd: data.current_period_end,
    };
  });

// Parked during beta. No checkout screen or purchase action is offered.
export const createCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ url: string }> => {
    if (!checkoutEnabled(process.env) || context.claims.is_anonymous === true)
      throw new Error("New subscriptions are paused.");
    const { getStripe, proPriceId } = await import("@/lib/stripe.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { randomInt } = await import("node:crypto");
    const stripe = getStripe();
    const origin = getOrigin();
    const price = proPriceId();
    const userId = context.userId;
    const email = context.claims.email as string | undefined;

    const { data: prof, error } = await supabaseAdmin
      .from("profiles")
      .select(
        "stripe_customer_id, stripe_subscription_id, plan, subscription_status, current_period_end",
      )
      .eq("id", userId)
      .maybeSingle();
    if (error || !prof || isProProfile(prof) || canManageBilling(prof))
      throw new Error("Cannot start a new subscription.");

    let customerId = prof.stripe_customer_id;
    if (!customerId) {
      const customer = await stripe.customers.create(
        { email, metadata: { user_id: userId } },
        { idempotencyKey: `fulltime-customer-${userId}` },
      );
      customerId = customer.id;
      const saved = await supabaseAdmin
        .from("profiles")
        .update({ stripe_customer_id: customerId })
        .eq("id", userId)
        .is("stripe_customer_id", null)
        .select("stripe_customer_id")
        .maybeSingle();
      if (saved.error || saved.data?.stripe_customer_id !== customerId)
        throw new Error("Could not confirm the billing account.");
    }

    const suffix = Array.from({ length: 8 }, () => String.fromCharCode(97 + randomInt(26))).join(
      "",
    );
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      integration_identifier: `fulltime_pro_${suffix}`,
      customer: customerId,
      line_items: [{ price, quantity: 1 }],
      allow_promotion_codes: true,
      client_reference_id: userId,
      subscription_data: { metadata: { user_id: userId } },
      success_url: `${origin}/pro?status=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/pro?status=cancel`,
    });
    if (!session.url) throw new Error("Stripe did not return a checkout URL");
    return { url: session.url };
  });

// Existing customers retain management while new sign-ups are paused.
// Management does not grant any entitlement.
export const createPortal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ owner: z.string().uuid() }))
  .handler(async ({ context, data }): Promise<{ url: string }> => {
    setResponseHeader("Cache-Control", "private, no-store");
    if (context.claims.is_anonymous === true || data.owner !== context.userId)
      throw new Error("The active account changed.");
    const { data: prof, error } = await context.supabase
      .from("profiles")
      .select("stripe_customer_id")
      .eq("id", context.userId)
      .abortSignal(AbortSignal.timeout(4_000))
      .maybeSingle();
    if (error || !prof?.stripe_customer_id) throw new Error("No billing account is linked.");
    const { getStripe } = await import("@/lib/stripe.server");
    const session = await getStripe().billingPortal.sessions.create({
      customer: prof.stripe_customer_id,
      return_url: `${getOrigin()}/pro`,
    });
    return { url: checkedPortalUrl(session.url) };
  });

// Optional post-checkout readback uses the same ownership and price checks
// as the webhook. An open or unpaid session can never grant access.
export const syncCheckout = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ sessionId: z.string().regex(/^cs_[A-Za-z0-9_]{1,250}$/) }))
  .handler(async ({ data, context }): Promise<{ ok: boolean; isPro: boolean }> => {
    if (context.claims.is_anonymous === true) throw new Error("An account is required.");
    const { getStripe } = await import("@/lib/stripe.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { applySubscriptionToProfile, paidSession } = await import("@/lib/billing-sync.server");
    const stripe = getStripe();
    const session = await stripe.checkout.sessions.retrieve(data.sessionId);
    if (!checkoutSessionBelongsToUser(session.client_reference_id, context.userId))
      throw new Error("This checkout session does not belong to you.");
    const subId =
      typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
    const customerId =
      typeof session.customer === "string" ? session.customer : session.customer?.id;
    if (!subId || !customerId || !paidSession(session)) return { ok: false, isPro: false };
    const sub = await stripe.subscriptions.retrieve(subId);
    if (sub.id !== subId) throw new Error("Subscription mismatch.");
    const result = await applySubscriptionToProfile(supabaseAdmin, stripe, sub, {
      userId: context.userId,
      customerId,
    });
    return { ok: result.kind !== "unrelated", isPro: result.isPro };
  });
