import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLAYER_RELOAD } from "./player-reload";

function documentWith(
  hints: string[] = ["/assets/index-1.js"],
  response: () => Promise<unknown> = async () => undefined,
) {
  const fetch = vi.fn((_url: string, _options: RequestInit) => response());
  const location = { href: "https://app.invalid/?drop=match&pundit=zen", reload: vi.fn() };
  const link = { isConnected: true, addEventListener: vi.fn() };
  runInNewContext(PLAYER_RELOAD, {
    document: {
      currentScript: { previousElementSibling: link },
      head: { querySelectorAll: () => hints.map((href) => ({ getAttribute: () => href })) },
    },
    location,
    window: { fetch, AbortController },
    fetch,
    AbortController,
    setTimeout,
    clearTimeout,
  });
  const [event, click] = link.addEventListener.mock.calls[0];
  expect(event).toBe("click");
  return { click, link, fetch, location };
}

describe("an explicit retry before the player has attached", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("refreshes just our versioned script paths once, without sending cookies or the address", async () => {
    const { click, fetch, location } = documentWith([
      "/assets/index-1.js",
      "/assets/index-1.js",
      "/assets/Shared_2.js",
      "/assets/../account.js",
      "/assets/index.js?email=private",
      "//other.invalid/assets/tracker.js",
      "https://app.invalid/assets/third.js",
      "/api/private.js",
      "/assets/brand.css",
      "data:text/javascript,throw",
    ]);
    expect(fetch).not.toHaveBeenCalled();
    const preventDefault = vi.fn();
    click({ preventDefault });
    click({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "/assets/index-1.js",
      "/assets/Shared_2.js",
    ]);
    for (const [, init] of fetch.mock.calls)
      expect(init).toMatchObject({
        method: "HEAD",
        mode: "same-origin",
        cache: "reload",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
      });
    await vi.advanceTimersByTimeAsync(1);
    expect(location.reload).toHaveBeenCalledTimes(1);
  });

  it("bounds a stalled retry and still reloads once", async () => {
    let finish!: () => void;
    const request = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const { click, fetch, location } = documentWith(
      Array.from({ length: 50 }, (_, i) => `/assets/item-${i}.js`),
      () => request,
    );
    click({ preventDefault: vi.fn() });
    expect(fetch).toHaveBeenCalledTimes(12);
    await vi.advanceTimersByTimeAsync(899);
    expect(location.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch.mock.calls.every(([, init]) => init.signal?.aborted)).toBe(true);
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(location.reload).toHaveBeenCalledTimes(1);
  });

  it("leaves an ordinary link usable when a refresh is unnecessary", () => {
    const preventDefault = vi.fn();
    documentWith([]).click({ preventDefault });
    const { click, fetch } = documentWith();
    for (const key of ["metaKey", "shiftKey", "ctrlKey", "altKey", "button", "defaultPrevented"])
      click({ [key]: true, preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["attached", "navigated", "unavailable"])(
    "respects the page after a failed header check when the player is %s",
    async (state) => {
      const { click, location, link } = documentWith(undefined, async () => {
        throw new Error("offline");
      });
      click({ preventDefault: vi.fn() });
      if (state === "attached") link.isConnected = false;
      if (state === "navigated") location.href = "https://app.invalid/settings";
      await vi.advanceTimersByTimeAsync(1);
      expect(location.reload).toHaveBeenCalledTimes(state === "unavailable" ? 1 : 0);
    },
  );
});
