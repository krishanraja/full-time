import type Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { invoiceSubscriptionId } from "./billing-sync.server";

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
