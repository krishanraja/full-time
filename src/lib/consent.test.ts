import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { track } from "./analytics";
import { applyAnalyticsAnswer } from "./analytics-switch";
import {
  ANSWERED_MARK,
  ANSWERED_MARK_SCRIPT,
  CONSENT_CHANGED,
  analyticsConsent,
  answerConsent,
  watchConsent,
} from "./consent";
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

describe("a browser that will not store the answer", () => {
  it("keeps the answer for this page, and nothing runs before a yes", () => {
    saved.set = () => {
      throw new Error("blocked");
    };
    const seen: unknown[] = [];
    const told: unknown[] = [];
    window.addEventListener(CONSENT_CHANGED, (event) => told.push((event as CustomEvent).detail));
    const stop = watchConsent((answer) => seen.push(answer));
    track("before");
    answerConsent("no");
    expect(analyticsConsent()).toBe("no");
    track("after a no");
    expect(capture).not.toHaveBeenCalled();
    answerConsent("yes");
    track("after a yes");
    expect(capture.mock.calls.map(([event]) => event)).toEqual(["after a yes"]);
    stop();
    expect(seen).toEqual([null, "no", "yes"]);
    expect(told).toEqual(["no", "yes"]);
  });

  it("forgets it as soon as an answer can be stored", () => {
    answerConsent("no");
    saved.clear();
    expect(analyticsConsent()).toBeNull();
  });
});

describe("the mark that hides the question from someone who has answered", () => {
  function mark(getItem: () => string | null) {
    const set: string[] = [];
    const requests: unknown[] = [];
    runInNewContext(ANSWERED_MARK_SCRIPT, {
      localStorage: { getItem },
      document: {
        documentElement: { setAttribute: (name: string) => set.push(name) },
        createElement: (name: string) => requests.push(name),
      },
      fetch: (url: string) => requests.push(url),
    });
    expect(requests).toEqual([]);
    return set;
  }

  it("marks the page for a yes or a no, and for nothing else", () => {
    expect(mark(() => "yes")).toEqual([ANSWERED_MARK]);
    expect(mark(() => "no")).toEqual([ANSWERED_MARK]);
    expect(mark(() => null)).toEqual([]);
    expect(mark(() => "sure")).toEqual([]);
  });

  it("asks when the browser will not say what is stored", () => {
    expect(
      mark(() => {
        throw new Error("blocked");
      }),
    ).toEqual([]);
  });

  it("is the first thing in the head, and styles.css hides the question by the same name", () => {
    const root = readFileSync("src/routes/__root.tsx", "utf8");
    const head = root.slice(root.indexOf("<head>"));
    expect(head.indexOf("ANSWERED_MARK_SCRIPT")).toBeGreaterThan(0);
    expect(head.indexOf("ANSWERED_MARK_SCRIPT")).toBeLessThan(head.indexOf("GOOGLE_TAG_INIT"));
    expect(readFileSync("src/styles.css", "utf8")).toMatch(
      new RegExp(`\\[${ANSWERED_MARK}\\] \\.consent-banner \\{\\s*display: none;`),
    );
  });
});
