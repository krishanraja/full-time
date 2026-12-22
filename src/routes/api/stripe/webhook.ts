import type Stripe from "stripe";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/stripe/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const sig = request.headers.get("stripe-signature");
        const secret = process.env.STRIPE_WEBHOOK_SECRET;
        if (!sig || !secret) return new Response("Missing signature", { status: 400 });

        const body = await request.text();
        const { getStripe } = await import("@/lib/stripe.server");
        const stripe = getStripe();
        let event: Stripe.Event;
        try {
          event = await stripe.webhooks.constructEventAsync(body, sig, secret);
        } catch {
          return new Response("Bad signature", { status: 400 });
        }
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { applySubscriptionToProfile, invoiceSubscriptionId, paidSession } =
          await import("@/lib/billing-sync.server");
        try {
          let subId: string | null = null;
          let owner: { userId: string; customerId: string } | undefined;
          switch (event.type) {
            case "checkout.session.async_payment_succeeded":
            case "checkout.session.completed": {
              const session = event.data.object;
              if (!paidSession(session)) break;
              const customerId =
                typeof session.customer === "string" ? session.customer : session.customer?.id;
              subId =
                typeof session.subscription === "string"
                  ? session.subscription
                  : (session.subscription?.id ?? null);
              if (!subId || !session.client_reference_id || !customerId)
                throw new Error("Missing checkout details.");
              owner = { userId: session.client_reference_id, customerId };
              break;
            }
            case "customer.subscription.created":
            case "customer.subscription.updated":
            case "customer.subscription.deleted":
            case "customer.subscription.paused":
            case "customer.subscription.resumed":
              subId = event.data.object.id;
              break;
            case "invoice.paid":
            case "invoice.payment_failed":
              subId = invoiceSubscriptionId(event.data.object);
              break;
          }

          // Delivery can be late or duplicated. Read the current subscription
          // for every event, including an older subscription.created snapshot.
          if (subId) {
            const current = await stripe.subscriptions.retrieve(subId);
            if (current.id !== subId) throw new Error("Subscription mismatch.");
            await applySubscriptionToProfile(supabaseAdmin, stripe, current, owner);
          }
        } catch {
          // Transient failures and rejected writes must be visible for retry.
          console.error(
            JSON.stringify({ message: "stripe_sync_failed", type: event.type, eventId: event.id }),
          );
          return new Response("Billing update failed", { status: 500 });
        }

        return Response.json({ received: true });
      },
    },
  },
});
