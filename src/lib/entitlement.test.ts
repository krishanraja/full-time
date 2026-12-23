import { describe, expect, it } from "vitest";
import { canManageBilling, isProProfile, legacyGenerationEnabled } from "./entitlement";

const linked = {
  plan: "pro",
  subscription_status: "active",
  stripe_customer_id: "cus_existing",
  stripe_subscription_id: "sub_existing",
  current_period_end: "2030-01-01T00:00:00Z",
};
describe("existing subscribers while checkout is paused", () => {
  it.each(["active", "trialing"])("checks the current %s period", (status) => {
    const row = { ...linked, subscription_status: status };
    expect(isProProfile(row)).toBe(true);
    expect(canManageBilling(row)).toBe(true);
    expect(isProProfile({ ...row, plan: "free" })).toBe(false);
  });
  it.each([null, "", "invalid", "2020-01-01T00:00:00Z"])(
    "never assumes paid access with period end %s",
    (current_period_end) => {
      const row = { ...linked, current_period_end };
      expect(isProProfile(row)).toBe(false);
      expect(canManageBilling(row)).toBe(true);
    },
  );
  it.each(["past_due", "unpaid", "paused", "incomplete"])(
    "keeps %s customers able to resolve billing without granting Pro",
    (status) => {
      const row = { ...linked, plan: "free", subscription_status: status };
      expect(isProProfile(row)).toBe(false);
      expect(canManageBilling(row)).toBe(true);
    },
  );
  it.each(["canceled", "incomplete_expired", "unknown", "", null])(
    "keeps inactive or unrecognised %s records off the purchase path",
    (status) => {
      const row = { ...linked, subscription_status: status };
      expect(isProProfile(row)).toBe(false);
      expect(canManageBilling(row)).toBe(false);
    },
  );
  it("needs an existing billing account and subscription", () => {
    expect(canManageBilling({ ...linked, stripe_customer_id: null })).toBe(false);
    expect(canManageBilling({ ...linked, stripe_subscription_id: null })).toBe(false);
    expect(canManageBilling({ ...linked, stripe_customer_id: "" })).toBe(false);
  });
});

describe("on-demand archive requests", () => {
  const recovery = {
    PRELAUNCH_MODE: "false",
    VITE_PRELAUNCH_MODE: "false",
    ENABLE_LEGACY_DAILY_DROP: "true",
  };
  it("keeps the deliberate recovery configuration", () => {
    expect(legacyGenerationEnabled(recovery)).toBe(true);
  });
  it.each(Object.entries(recovery))("cannot assume a value for %s", (key, flag) => {
    for (const contradictory of [
      undefined,
      "",
      "0",
      "1",
      " false",
      "yes",
      flag === "true" ? "false" : "true",
    ]) {
      expect(legacyGenerationEnabled({ ...recovery, [key]: contradictory })).toBe(false);
    }
  });
});
