import { describe, expect, it } from "vitest";
import { checkoutSessionBelongsToUser, trustedAppOrigin } from "./billing-security";
import { checkoutEnabled, checkedPortalUrl } from "./billing-security";

describe("billing security", () => {
  it("uses only a configured trusted origin", () => {
    expect(trustedAppOrigin("https://fulltime.fm/path")).toBe("https://fulltime.fm");
    expect(trustedAppOrigin("http://localhost:3000")).toBe("http://localhost:3000");
    expect(() => trustedAppOrigin("http://fulltime.fm")).toThrow(/HTTPS/);
  });

  it("rejects checkout sessions with a missing or different owner", () => {
    expect(checkoutSessionBelongsToUser("user-1", "user-1")).toBe(true);
    expect(checkoutSessionBelongsToUser(null, "user-1")).toBe(false);
    expect(checkoutSessionBelongsToUser("user-2", "user-1")).toBe(false);
  });
});

describe("beta billing boundaries", () => {
  it("requires an explicit opt-in on client and server before checkout", () => {
    const env = {
      PRELAUNCH_MODE: "false",
      VITE_PRELAUNCH_MODE: "false",
      BILLING_ENABLED: "true",
      VITE_BILLING_ENABLED: "true",
    };
    expect(checkoutEnabled(env)).toBe(true);
    for (const k of Object.keys(env)) {
      expect(checkoutEnabled({ ...env, [k]: undefined })).toBe(false);
      expect(checkoutEnabled({ ...env, [k]: "" })).toBe(false);
      expect(checkoutEnabled({ ...env, [k]: k.includes("BILLING") ? "false" : "true" })).toBe(
        false,
      );
    }
    expect(checkoutEnabled({})).toBe(false);
  });
  it("only navigates to the hosted Stripe portal over HTTPS", () => {
    const url = "https://billing.stripe.com/p/session/local";
    expect(checkedPortalUrl(url)).toBe(url);
    for (const input of [
      "",
      "javascript:void(0)",
      "http://billing.stripe.com/",
      "https://example.invalid/",
      "https://billing.stripe.com.example.invalid/p",
      "https://guest@billing.stripe.com/",
    ]) {
      expect(() => checkedPortalUrl(input)).toThrow();
    }
  });
});
