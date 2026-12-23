import { describe, expect, it } from "vitest";
import { recapKey } from "./push-availability";

const on = {
  ENABLE_LEGACY_DAILY_DROP: "true",
  PRELAUNCH_MODE: "false",
  VITE_PRELAUNCH_MODE: "false",
  VAPID_PUBLIC_KEY: "test-public",
  VAPID_PRIVATE_KEY: "test-private",
};

describe("morning recap availability", () => {
  it("returns only the public key when the legacy sender is configured", () => {
    expect(recapKey(on)).toBe("test-public");
  });
  it.each(Object.keys(on))("stays paused without %s", (key) => {
    expect(recapKey({ ...on, [key]: undefined })).toBeNull();
    expect(recapKey({ ...on, [key]: " " })).toBeNull();
  });
  it("stays paused in beta with old keys configured", () => {
    expect(recapKey({ ...on, ENABLE_LEGACY_DAILY_DROP: "false" })).toBeNull();
    expect(recapKey({ ...on, PRELAUNCH_MODE: "true" })).toBeNull();
    expect(recapKey({ ...on, VITE_PRELAUNCH_MODE: "true" })).toBeNull();
  });
});
