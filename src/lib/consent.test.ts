import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { track } from "./analytics";
import { applyAnalyticsAnswer } from "./analytics-switch";
import { analyticsConsent, answerConsent, watchConsent } from "./consent";
import { GOOGLE_TAG_ID } from "./google-tag";

let saved: Map<string, string>;
let cookies: string[];
const capture = vi.fn();
const optOut = vi.fn();

beforeEach(() => {
  saved = new Map();
  cookies = [];
  capture.mockReset();
  optOut.mockReset();
  const localStorage = new Proxy(
    {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
      removeItem: (key: string) => void saved.delete(key),
    },
    {
      ownKeys: () => [...saved.keys()],
      getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
    },
  );
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      localStorage,
      posthog: { capture, opt_out_capturing: optOut },
    }),
  );
  vi.stubGlobal("location", { hostname: "fulltime.fm" });
  vi.stubGlobal("document", {
    get cookie() {
      return "_ga=1; _ga_ABC=2; ph_x_posthog=3; ft_pundit=gaffer";
    },
    set cookie(value: string) {
      cookies.push(value);
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("the listener's analytics answer", () => {
  it("treats no answer, a no and an unreadable answer as no", () => {
    expect(analyticsConsent()).toBeNull();
    track("play_started");
    answerConsent("no");
    track("play_started");
    saved.set("full-time:analytics-consent", "sure");
    expect(analyticsConsent()).toBeNull();
    track("play_started");
    expect(capture).not.toHaveBeenCalled();
  });

  it("never sends what happened before the yes", () => {
    track("before");
    answerConsent("yes");
    track("after");
    expect(capture.mock.calls.map(([event]) => event)).toEqual(["after"]);
  });

  it("tells the page when the answer changes, until it stops listening", () => {
    const seen: unknown[] = [];
    const stop = watchConsent((answer) => seen.push(answer));
    answerConsent("yes");
    stop();
    answerConsent("no");
    expect(seen).toEqual([null, "yes"]);
  });

  it("stops both services after a no and removes only their storage", () => {
    saved.set("ph_x_posthog", "{}");
    saved.set("ft-pundit", "gaffer");
    applyAnalyticsAnswer("no");
    expect(optOut).toHaveBeenCalledOnce();
    expect((window as unknown as Record<string, unknown>)[`ga-disable-${GOOGLE_TAG_ID}`]).toBe(
      true,
    );
    expect([...saved.keys()]).toEqual(["ft-pundit"]);
    applyAnalyticsAnswer("yes");
    expect((window as unknown as Record<string, unknown>)[`ga-disable-${GOOGLE_TAG_ID}`]).toBe(
      false,
    );
    const cleared = new Set(cookies.map((cookie) => cookie.split("=")[0]));
    expect(cleared).toEqual(new Set(["_ga", "_ga_ABC", "ph_x_posthog"]));
  });
});
