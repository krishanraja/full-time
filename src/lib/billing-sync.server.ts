import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { isProProfile } from "./entitlement";

type Profile = Database["public"]["Tables"]["profiles"]["Row"];
type BillingProfile = Pick<
  Profile,
  | "id"
  | "stripe_customer_id"
  | "stripe_subscription_id"
  | "price_id"
  | "current_period_end"
  | "subscription_status"
  | "plan"
>;
type Expected = { userId?: string; customerId?: string };

// Stripe moved this id under parent. Older webhook versions still carry it
// at the invoice root.
export function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const before = invoice as Stripe.Invoice & { subscription?: string | { id: string } | null };
  const subscription =
    invoice.parent?.subscription_details?.subscription ?? before.subscription ?? null;
  return typeof subscription === "string" ? subscription : (subscription?.id ?? null);
}

export function paidSession(session: Stripe.Checkout.Session) {
  return (
    session.mode === "subscription" &&
    session.status === "complete" &&
    (session.payment_status === "paid" || session.payment_status === "no_payment_required")
  );
}

function customerOf(sub: Stripe.Subscription) {
  const id = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  if (!id) throw new Error("Missing subscription customer.");
  return id;
}

// One tracked subscription per profile. An old cancellation cannot evict
// a different current subscription. Ambiguous active links need review.
export function decideBillingUpdate(
  row: BillingProfile,
  sub: Stripe.Subscription,
  configuredPrice: string | undefined,
) {
  const customer = customerOf(sub);
  if (row.stripe_customer_id && row.stripe_customer_id !== customer)
    throw new Error("Billing customer mismatch.");
  if (sub.metadata?.user_id && sub.metadata.user_id !== row.id)
    throw new Error("Subscription owner mismatch.");
  const active = sub.status === "active" || sub.status === "trialing";
  const tracked = row.stripe_subscription_id === sub.id;
  if (!tracked && !active) return { kind: "unrelated", isPro: isProProfile(row) } as const;
  if (
    !tracked &&
    row.stripe_subscription_id &&
    !["canceled", "incomplete_expired"].includes(row.subscription_status ?? "")
  ) {
    throw new Error("Another subscription is already linked.");
  }
  const items = sub.items?.data ?? [];
  const matching =
    items.find((item) => item.price?.id && item.price.id === configuredPrice) ??
    (tracked ? items.find((item) => item.price?.id && item.price.id === row.price_id) : undefined);
  if (active && !matching) throw new Error("Unrecognised subscription price.");

  const legacy = sub as Stripe.Subscription & { current_period_end?: number };
  const seconds = matching?.current_period_end ?? legacy.current_period_end;
  const end =
    seconds && Number.isSafeInteger(seconds) && seconds > 0 ? new Date(seconds * 1000) : null;
  if (active && (!end || !Number.isFinite(end.getTime())))
    throw new Error("Missing subscription period.");
  const patch = {
    plan: active ? "pro" : "free",
    subscription_status: sub.status,
    stripe_subscription_id: sub.id,
    stripe_customer_id: customer,
    current_period_end: end && Number.isFinite(end.getTime()) ? end.toISOString() : null,
    price_id: matching?.price.id ?? row.price_id,
  };
  const isPro = isProProfile(patch);
  const unchanged = (Object.keys(patch) as (keyof typeof patch)[]).every((key) => {
    if (key === "current_period_end" && row[key] && patch[key])
      return Date.parse(row[key]) === Date.parse(patch[key]);
    return row[key] === patch[key];
  });
  if (unchanged) return { kind: "unchanged", isPro } as const;
  return { kind: "update", patch, isPro } as const;
}

// Service access is confined to verified provider events or a session already
// matched to this user. Prefer the local customer link, never metadata alone.
export async function applySubscriptionToProfile(
  admin: SupabaseClient<Database>,
  stripe: Stripe,
  sub: Stripe.Subscription,
  expected: Expected = {},
) {
  const customerId = customerOf(sub);
  if (expected.customerId && customerId !== expected.customerId)
    throw new Error("Checkout customer mismatch.");

  const profile = async (column: "stripe_customer_id" | "id", value: string) => {
    const { data, error } = await admin
      .from("profiles")
      .select(
        "id, plan, stripe_subscription_id, stripe_customer_id, subscription_status, current_period_end, price_id, updated_at",
      )
      .eq(column, value)
      .maybeSingle();
    if (error) throw new Error("Billing profile lookup failed.");
    return data;
  };
  let owner = await profile("stripe_customer_id", customerId);
  if (!owner) {
    const customer = await stripe.customers.retrieve(customerId);
    const fallback = expected.userId ?? sub.metadata?.user_id;
    if (!fallback || customer.deleted || customer.metadata?.user_id !== fallback)
      throw new Error("Unconfirmed billing owner.");
    owner = await profile("id", fallback);
  }
  if (!owner || (expected.userId && owner.id !== expected.userId))
    throw new Error("Checkout owner mismatch.");

  const result = decideBillingUpdate(owner, sub, process.env.STRIPE_PRO_PRICE_ID);
  if (result.kind !== "update") return result;

  // If this profile changed while the event was being processed, request a
  // retry. A duplicate event with the same state produces no update at all.
  const { data, error } = await admin
    .from("profiles")
    .update(result.patch)
    .eq("id", owner.id)
    .eq("updated_at", owner.updated_at)
    .select("id, stripe_subscription_id, plan, subscription_status, current_period_end")
    .maybeSingle();
  if (
    error ||
    data?.id !== owner.id ||
    data.stripe_subscription_id !== sub.id ||
    data.plan !== result.patch.plan ||
    data.subscription_status !== sub.status ||
    isProProfile(data) !== result.isPro
  )
    throw new Error("Subscription update could not be confirmed.");
  return result;
}
