// The installed SDK checks each test event. No provider transport is used.
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/api/stripe/webhook";

const { retrieve, apply } = vi.hoisted(() => ({ retrieve: vi.fn(), apply: vi.fn() }));
vi.mock("@/lib/stripe.server", () => ({
  getStripe: () => ({ webhooks: client.webhooks, subscriptions: { retrieve } }),
}));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
vi.mock("@/lib/billing-sync.server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./billing-sync.server")>()),
  applySubscriptionToProfile: apply,
}));

const client = new Stripe("offline-test");
const secret = randomUUID();
const handler = (
  Route.options as unknown as {
    server: {
      handlers: {
        POST(args: { request: Request }): Promise<Response>;
      };
    };
  }
).server.handlers.POST;
const current = { id: "sub_one", status: "canceled", customer: "customer" };
const session = {
  client_reference_id: "owner",
  customer: "customer",
  subscription: "sub_one",
  status: "complete",
  payment_status: "paid",
  mode: "subscription",
};
async function notify(type: string, object: unknown, makeInvalid = false) {
  const payload = JSON.stringify({ id: "evt_fixture", type, data: { object } });
  const signature = client.webhooks.generateTestHeaderString({ payload, secret });
  return handler({
    request: new Request("https://example.invalid/api/stripe/webhook", {
      method: "POST",
      headers: { "stripe-signature": signature },
      body: makeInvalid ? payload + " " : payload,
    }),
  });
}
describe("existing subscriber events", () => {
  beforeEach(() => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", secret);
    retrieve.mockReset().mockResolvedValue(current);
    apply.mockReset().mockResolvedValue({ kind: "unchanged", isPro: false });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
  it("refuses an invalid raw body before a lookup and never echoes the payload", async () => {
    const response = await notify("checkout.session.completed", session, true);
    expect(response.status).toBe(400);
    expect(await response.text()).toBe("Bad signature");
    expect(retrieve).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
  });
  it("leaves unpaid sessions untouched until asynchronous success", async () => {
    expect(
      (await notify("checkout.session.completed", { ...session, payment_status: "unpaid" })).status,
    ).toBe(200);
    expect(retrieve).not.toHaveBeenCalled();
    expect((await notify("checkout.session.async_payment_succeeded", session)).status).toBe(200);
    expect(apply).toHaveBeenCalledWith(expect.anything(), expect.anything(), current, {
      userId: "owner",
      customerId: "customer",
    });
  });
  it.each(["created", "updated", "deleted", "paused", "resumed"])(
    "reads current state for a late subscription.%s",
    async (verb) => {
      expect(
        (await notify("customer.subscription." + verb, { ...current, status: "active" })).status,
      ).toBe(200);
      expect(retrieve).toHaveBeenCalledExactlyOnceWith("sub_one");
      expect(apply).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        expect.anything(),
        current,
        undefined,
      );
    },
  );
  it("asks for retry on a provider or database failure and logs only the event identifier and type", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    retrieve.mockRejectedValueOnce(new Error("provider detail"));
    apply.mockRejectedValueOnce(new Error("database detail"));
    const invoice = { parent: { subscription_details: { subscription: "sub_one" } } };
    expect((await notify("invoice.payment_failed", invoice)).status).toBe(500);
    expect((await notify("invoice.paid", invoice)).status).toBe(500);
    expect((await notify("invoice.paid", invoice)).status).toBe(200);
    expect(log.mock.calls).toHaveLength(2);
    expect(JSON.stringify(log.mock.calls)).not.toContain("detail");
    expect(JSON.stringify(log.mock.calls)).toContain("evt_fixture");
  });
});
