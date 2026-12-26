import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Episode } from "@/data/mockEpisodes";
import { answerConsent } from "./consent";
import { SHARE_ARRIVAL_INIT, shareShowPath, startShareCount } from "./share-count";

const show = { drop: "d", pundit: "gaffer", asset: "show" } as const;
const episode = { id: "v1", format: "daily", audioUrl: "https://x.example/a.mp3" } as Episode;
let saved: Map<string, string>;
let sent: Array<Record<string, unknown>>;
let finish: ((ep: Episode) => void) | undefined;
let stop = () => {};
const start = () => {
  stop = startShareCount((callback) => {
    finish = callback;
    return () => (finish = undefined);
  });
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  saved = new Map();
  sent = [];
  const target = new EventTarget();
  vi.stubGlobal(
    "window",
    Object.assign(target, {
      __ftArrival: { token: "tok", creative: null },
      localStorage: {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => void saved.set(key, value),
        removeItem: (key: string) => void saved.delete(key),
      },
    }),
  );
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return Response.json({ token: "minted" });
  });
  vi.stubEnv("VITE_SHARE_COUNTING_SINCE", "2026-12-14");
});
afterEach(() => {
  stop();
  finish = undefined;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("counting shared links in the browser", () => {
  it("does nothing while the switch is off, even after a yes", async () => {
    vi.stubEnv("VITE_SHARE_COUNTING_SINCE", "");
    answerConsent("yes");
    start();
    expect(finish).toBeUndefined();
    expect(await shareShowPath(show)).toBe("/?drop=d&pundit=gaffer");
    expect(sent).toEqual([]);
    expect([...saved.keys()]).toEqual(["full-time:analytics-consent"]);
  });

  it.each([null, "no"] as const)(
    "does nothing when the listener's answer is %j",
    async (answer) => {
      if (answer) answerConsent(answer);
      const before = saved.size;
      start();
      finish!(episode);
      await settle();
      expect(await shareShowPath(show)).toBe("/?drop=d&pundit=gaffer");
      expect(sent).toEqual([]);
      expect(saved.size).toBe(before);
    },
  );

  it("sends one visit and the finish after a yes, and forgets the listener after a no", async () => {
    start();
    answerConsent("yes");
    answerConsent("yes");
    finish!(episode);
    await settle();
    expect(sent).toMatchObject([
      { action: "visit", token: "tok" },
      { action: "finish", variant: "v1" },
    ]);
    expect(sent[0].listener).toBe(sent[1].listener);
    answerConsent("no");
    expect(saved.has("full-time:share-listener")).toBe(false);
    finish!(episode);
    await settle();
    expect(sent).toHaveLength(2);
  });

  it("ignores previews and shows from the old archive", async () => {
    answerConsent("yes");
    start();
    finish!({ ...episode, audioUrl: "blob:preview" });
    finish!({ ...episode, format: "match" } as Episode);
    await settle();
    expect(sent.map((body) => body.action)).toEqual(["visit"]);
  });

  it("adds a token to a shared link, and shares a plain one if that fails", async () => {
    answerConsent("yes");
    expect(await shareShowPath(show)).toBe("/?drop=d&pundit=gaffer&s=minted");
    vi.stubGlobal("fetch", async () => Promise.reject(new Error("offline")));
    expect(await shareShowPath(show)).toBe("/?drop=d&pundit=gaffer");
  });

  it("takes the token out of the address before any analytics can read it", () => {
    const location = new URL("https://fulltime.fm/?drop=d&s=tok&utm_content=post#screen");
    const window: Record<string, unknown> = {};
    const replaceState = vi.fn();
    runInNewContext(SHARE_ARRIVAL_INIT, {
      window,
      location,
      URL,
      history: { state: 1, replaceState },
    });
    expect(window.__ftArrival).toEqual({ token: "tok", creative: "post" });
    expect(replaceState).toHaveBeenCalledWith(1, "", "/?drop=d&utm_content=post#screen");
  });
});
