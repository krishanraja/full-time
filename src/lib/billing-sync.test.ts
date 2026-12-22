import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { invoiceSubscriptionId } from "./billing-sync.server";
import { decideBillingUpdate, paidSession } from "./billing-sync.server";
import { isProProfile } from "./entitlement";

const invoice = (fields: Record<string, unknown>) => fields as unknown as Stripe.Invoice;

describe("the subscription an invoice belongs to", () => {
  it("is read from the parent, where the installed Stripe version puts it", () => {
    const parent = (subscription: unknown) => ({
      type: "subscription_details",
      quote_details: null,
      subscription_details: { metadata: null, subscription },
    });
    expect(invoiceSubscriptionId(invoice({ parent: parent("sub_1") }))).toBe("sub_1");
    expect(invoiceSubscriptionId(invoice({ parent: parent({ id: "sub_2" }) }))).toBe("sub_2");
  });

  it("falls back to the field older API versions send", () => {
    expect(invoiceSubscriptionId(invoice({ subscription: "sub_3" }))).toBe("sub_3");
    expect(invoiceSubscriptionId(invoice({ parent: null, subscription: { id: "sub_4" } }))).toBe(
      "sub_4",
    );
  });

  it("is nothing for a one-off invoice", () => {
    expect(invoiceSubscriptionId(invoice({ parent: null }))).toBeNull();
    expect(invoiceSubscriptionId(invoice({ parent: null, subscription: null }))).toBeNull();
  });
});

const profile = {
  id: "person1",
  plan: "pro",
  stripe_subscription_id: "sub_1",
  stripe_customer_id: "cus_1",
  subscription_status: "active",
  price_id: "price_existing",
  current_period_end: "2031-05-01T00:00:00.000Z",
};
const period = new Date("2031-05-01").getTime() / 1000;
const items = (id: string, end = period) => ({
  data: [{ price: { id }, current_period_end: end }],
});
const sub = (fields: Record<string, unknown> = {}) =>
  ({
    id: "sub_1",
    customer: "cus_1",
    metadata: { user_id: "person1" },
    status: "active",
    items: items("price_existing"),
    ...fields,
  }) as unknown as Stripe.Subscription;
const first = {
  ...profile,
  plan: "free",
  subscription_status: null,
  stripe_subscription_id: null,
  price_id: null,
  current_period_end: null,
};
describe("subscription event policy", () => {
  it("acknowledges only paid or no-payment-required completed subscription checkouts", () => {
    const session = (status: string, payment_status: string, mode = "subscription") =>
      ({ status, payment_status, mode }) as unknown as Stripe.Checkout.Session;
    expect(paidSession(session("complete", "paid"))).toBe(true);
    expect(paidSession(session("complete", "no_payment_required"))).toBe(true);
    expect(paidSession(session("complete", "unpaid"))).toBe(false);
    expect(paidSession(session("open", "paid"))).toBe(false);
    expect(paidSession(session("complete", "paid", "payment"))).toBe(false);
  });
  it("does not grant a new subscription on an unrelated or unconfigured price", () => {
    expect(() => decideBillingUpdate(first, sub(), undefined)).toThrow(/price/i);
    expect(() => decideBillingUpdate(first, sub(), "price_other")).toThrow(/price/i);
  });
  it("keeps an unchanged legacy price when the configured price has moved", () => {
    expect(decideBillingUpdate(profile, sub(), "price_new")).toEqual({
      kind: "unchanged",
      isPro: true,
    });
  });
  it("supports legacy period ends and multiple subscription items", () => {
    const before = sub({
      items: { data: [{ price: { id: "price_current" } }] },
      current_period_end: period,
    });
    expect(decideBillingUpdate(first, before, "price_current")).toMatchObject({
      kind: "update",
      isPro: true,
      patch: { current_period_end: profile.current_period_end },
    });
    const many = sub({
      items: { data: [...items("extra", 2).data, ...items("price_current").data] },
    });
    expect(decideBillingUpdate(first, many, "price_current")).toMatchObject({
      kind: "update",
      patch: { price_id: "price_current", current_period_end: profile.current_period_end },
    });
  });
  it.each(["active", "trialing"])("recognises %s for the verified product", (status) => {
    expect(decideBillingUpdate(first, sub({ status }), "price_existing")).toMatchObject({
      isPro: true,
      patch: { plan: "pro", stripe_customer_id: "cus_1", stripe_subscription_id: "sub_1" },
    });
  });
  it.each(["canceled", "past_due", "incomplete", "incomplete_expired", "unpaid", "paused"])(
    "removes access on %s for the tracked subscription",
    (status) => {
      expect(decideBillingUpdate(profile, sub({ status }), undefined)).toMatchObject({
        isPro: false,
        patch: { plan: "free", subscription_status: status },
      });
    },
  );
  it("does not let an older cancellation remove a different subscription", () => {
    expect(
      decideBillingUpdate(profile, sub({ id: "sub_older", status: "canceled" }), undefined),
    ).toEqual({ kind: "unrelated", isPro: true });
  });
  it("refuses a second active subscription and conflicting customer or owner evidence", () => {
    expect(() => decideBillingUpdate(profile, sub({ id: "sub_other" }), "price_existing")).toThrow(
      /subscription/i,
    );
    expect(() =>
      decideBillingUpdate(profile, sub({ customer: "cus_other" }), "price_existing"),
    ).toThrow(/customer/i);
    expect(() =>
      decideBillingUpdate(profile, sub({ metadata: { user_id: "someone" } }), "price_existing"),
    ).toThrow(/owner/i);
  });
  it("fails safely for a missing paid period and treats a past end as expired", () => {
    expect(() =>
      decideBillingUpdate(first, sub({ items: items("price_existing", 0) }), "price_existing"),
    ).toThrow(/period/i);
    const lapsed = decideBillingUpdate(
      first,
      sub({ items: items("price_existing", 200000) }),
      "price_existing",
    );
    expect(lapsed.isPro).toBe(false);
    expect(isProProfile({ ...profile, current_period_end: "2020-04-13" })).toBe(false);
    expect(isProProfile({ ...profile, current_period_end: "invalid" })).toBe(false);
  });
});
