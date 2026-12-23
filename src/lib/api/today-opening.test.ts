import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const stub = vi.hoisted(() => ({
  request: vi.fn(),
  header: vi.fn(),
  read: vi.fn(),
  cookie: vi.fn(),
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: stub.request,
  setResponseHeader: stub.header,
}));
vi.mock("./pundit-cookie.server", () => ({ readPunditCookie: stub.cookie }));
vi.mock("./editorial-public.server", () => ({ getPublicToday: stub.read }));

import { todayOpening } from "./today-opening.server";

const rest = {
  coverageDate: "2026-06-03",
  state: "off_day",
  drop: null,
  variant: null,
  latest: null,
  matchId: null,
  teamIds: [],
  fixture: null,
  proofCards: [],
  matches: [],
};

describe("first document for Today", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-04T22:59:59Z"));
    stub.request.mockReturnValue(new Request("https://fulltime.invalid"));
    stub.header.mockReset();
    stub.read.mockReset().mockResolvedValue(rest);
    stub.cookie.mockReset().mockReturnValue(null);
  });
  afterEach(() => vi.useRealTimers());

  it("varies a private, uncached document by the verified cookie", async () => {
    stub.cookie.mockReturnValue("stats");
    const page = await todayOpening();
    expect(page).toMatchObject({ requested: "stats", device: "stats", data: rest });
    expect(stub.header).toHaveBeenCalledWith("Cache-Control", "private, no-store");
    expect(stub.header).toHaveBeenCalledWith("Vary", "Cookie");
    expect(stub.read).toHaveBeenCalledWith("stats", undefined, expect.any(AbortSignal));
  });

  it("groups simultaneous requests and keeps each request's own device hint", async () => {
    stub.cookie.mockReturnValueOnce("stats").mockReturnValueOnce("romantic");
    const pages = await Promise.all([todayOpening("gaffer"), todayOpening("gaffer")]);
    expect(stub.read).toHaveBeenCalledTimes(1);
    expect(pages.map((p) => p.device)).toEqual(["stats", "romantic"]);
    expect(pages.map((p) => p.requested)).toEqual(["gaffer", "gaffer"]);
    await todayOpening("gaffer");
    expect(stub.read).toHaveBeenCalledTimes(2);
  });

  it("checks again when an earlier document is still being assembled", async () => {
    let started!: () => void;
    const reading = new Promise<void>((resolve) => {
      started = resolve;
    });
    let finish!: () => void;
    stub.read.mockImplementationOnce(() => {
      started();
      return new Promise((resolve) => {
        finish = () => resolve({ ...rest, coverageDate: "2026-06-02" });
      });
    });

    const first = todayOpening();
    await reading;
    const afterHold = todayOpening();
    finish();
    const pages = await Promise.all([first, afterHold]);
    expect(pages.map((page) => page.data.coverageDate)).toEqual(["2026-06-02", "2026-06-03"]);
    expect(stub.read).toHaveBeenCalledTimes(2);
  });

  it("keeps independent voices and explicit shared match links separate", async () => {
    const drop = "01234567-0123-4012-8012-012345678901";
    await Promise.all([
      todayOpening(),
      todayOpening("stats"),
      todayOpening("zen", drop),
      todayOpening("zen", drop),
    ]);
    expect(stub.read).toHaveBeenCalledTimes(4);
  });

  it("never reuses yesterday's pending promise over London midnight in summer", async () => {
    const first = todayOpening();
    vi.setSystemTime(new Date("2026-06-04T23:00:01Z"));
    await Promise.all([first, todayOpening()]);
    expect(stub.read).toHaveBeenCalledTimes(2);
  });

  it("forgets a failed read immediately", async () => {
    stub.read.mockRejectedValueOnce(new Error("offline"));
    const outcomes = await Promise.allSettled([todayOpening(), todayOpening()]);
    expect(outcomes.map((p) => p.status)).toEqual(["rejected", "rejected"]);
    await expect(todayOpening()).resolves.toMatchObject({ data: rest });
    expect(stub.read).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid projections before serving the document", async () => {
    stub.read.mockResolvedValueOnce({ ...rest, state: "published" });
    await expect(todayOpening()).rejects.toThrow("could not be checked");
  });

  it("will not use a result that arrives after its shared deadline", async () => {
    const controller = new AbortController();
    const deadline = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    try {
      const pending = todayOpening();
      controller.abort(new Error("budget elapsed"));
      await expect(pending).rejects.toThrow("budget elapsed");
      expect(deadline).toHaveBeenCalledWith(450);
    } finally {
      deadline.mockRestore();
    }
  });
});
