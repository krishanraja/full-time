import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mightHaveSession, watchSession } from "./watch-session";

const { onAuthStateChange, getSession, unsubscribe } = vi.hoisted(() => ({
  onAuthStateChange: vi.fn(),
  getSession: vi.fn(),
  unsubscribe: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { onAuthStateChange, getSession } },
}));

const key = "sb-project-auth-token";
const session = { user: { id: "listener" } };
const base = "https://example.invalid/";
let browser: EventTarget & { location: { href: string }; localStorage: Record<string, string> };
beforeEach(() => {
  browser = Object.assign(new EventTarget(), {
    location: { href: base },
    localStorage: {} as Record<string, string>,
  });
  vi.stubGlobal("window", browser);
  vi.stubEnv("VITE_SUPABASE_URL", "https://project.supabase.co");
  onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe } } });
  getSession.mockResolvedValue({ data: { session } });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("public player session discovery", () => {
  it("opens a new device with no account work or reads of unrelated values", async () => {
    Object.assign(browser.localStorage, {
      "ft-voice-style": "stats",
      "sb-another-auth-token": "x",
    });
    const update = vi.fn();
    const stop = watchSession(update);
    browser.dispatchEvent(new Event("pageshow"));
    expect(update).toHaveBeenCalledExactlyOnceWith("INITIAL_SESSION", null);
    stop();
    browser.localStorage[key] = "saved";
    browser.dispatchEvent(new Event("storage"));
    await vi.dynamicImportSettled();
    expect(getSession).not.toHaveBeenCalled();
    expect(onAuthStateChange).not.toHaveBeenCalled();
  });

  it.each([
    "?code=code",
    "?%63ode=code",
    "#access_token=token",
    "?error=denied",
    "#error_code=expired",
    "?token_hash=hash",
  ])("lets the client handle an account callback %s", (extra) => {
    browser.location.href = base + extra;
    expect(mightHaveSession()).toBe(true);
  });

  it.each([key, key + "-code-verifier"])(
    "asks the client about %s without reading its value",
    (storageKey) => {
      const read = vi.fn(() => {
        throw new Error("Do not parse account values");
      });
      Object.defineProperty(browser.localStorage, storageKey, { get: read });
      expect(mightHaveSession()).toBe(true);
      expect(read).not.toHaveBeenCalled();
    },
  );

  it("uses the SDK's answer for a late sign-in and attaches once", async () => {
    const update = vi.fn();
    const stop = watchSession(update, vi.fn());
    browser.localStorage[key] = "only a hint";
    browser.dispatchEvent(new Event("storage"));
    browser.dispatchEvent(new Event("pageshow"));
    await vi.dynamicImportSettled();
    expect(update.mock.calls).toEqual([
      ["INITIAL_SESSION", null],
      ["INITIAL_SESSION", session],
    ]);
    expect(onAuthStateChange).toHaveBeenCalledOnce();
    stop();
    expect(unsubscribe).toHaveBeenCalledOnce();
    onAuthStateChange.mock.calls[0][0]("SIGNED_OUT", null);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it("does not restore an account after a sign-out overtakes its initial lookup", async () => {
    browser.localStorage[key] = "saved";
    let finish!: (value: unknown) => void;
    const delayed = new Promise((resolve) => {
      finish = resolve;
    });
    getSession.mockReturnValueOnce(delayed);
    const update = vi.fn();
    const stop = watchSession(update, vi.fn());
    await vi.dynamicImportSettled();
    onAuthStateChange.mock.calls[0][0]("SIGNED_OUT", null);
    finish({ data: { session } });
    await delayed;
    expect(update).toHaveBeenCalledExactlyOnceWith("SIGNED_OUT", null);
    stop();
  });

  it("reports an inconclusive session read without fabricating an account", async () => {
    browser.localStorage[key] = "invalid";
    getSession.mockResolvedValueOnce({ data: {}, error: new Error("expired") });
    const error = vi.fn();
    const update = vi.fn();
    const stop = watchSession(update, error);
    await vi.dynamicImportSettled();
    expect(error).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();
    stop();
  });
});
