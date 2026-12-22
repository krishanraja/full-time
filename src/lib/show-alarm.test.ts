import { describe, expect, it } from "vitest";
import {
  assess,
  checkShow,
  datesAfter,
  latestShowDate,
  report,
} from "../../scripts/check-show-is-current.mjs";

const CLUBS = ["Arsenal", "Coventry City"];
/** A full official calendar: `finals` played, the rest of the 380 still to come. */
const calendar = (finals: string[]) => ({
  pagination: { _next: null },
  data: Array.from({ length: 380 }, (_, index) => ({
    matchId: String(index + 1),
    competitionId: "8",
    season: "2026",
    resultType: "NormalResult",
    period: finals[index] ? "FullTime" : "PreMatch",
    kickoff: `${finals[index] ?? "2027-05-01"} 15:00:00`,
    kickoffTimezone: finals[index] ? "GMT" : "BST",
    kickoffTimezoneString: "Europe/London",
    homeTeam: { id: "3", name: CLUBS[0], score: 1 },
    awayTeam: { id: "9", name: CLUBS[1], score: 0 },
  })),
});
const check = (latest: string, finals: string[], now = "2026-12-22T09:47:00Z") => {
  const asked: string[] = [];
  return checkShow({
    now: new Date(now),
    origin: "https://fulltime.fm",
    req: async (url) => {
      asked.push(url);
      return url.startsWith("https://fulltime.fm/")
        ? { matches: [{ coverageDate: latest }] }
        : calendar(finals);
    },
  }).then((result) => ({ ...result, asked }));
};

describe("the alarm for a missing show", () => {
  it("goes red when match days pass and no show follows", async () => {
    const result = await check("2026-10-19", ["2026-12-19", "2026-12-20", "2026-12-20"]);
    expect(result.ok).toBe(false);
    expect(result.missed).toEqual(["2026-12-19", "2026-12-20"]);
    expect(report(result)).toContain("No show for 2 Premier League match days since 2026-10-19");
  });

  it("stays green for one withheld show", async () => {
    const result = await check("2026-12-19", ["2026-12-19", "2026-12-20"]);
    expect(result).toMatchObject({ ok: true, missed: ["2026-12-20"] });
  });

  it("stays green when no match has been played since the newest show", async () => {
    const result = await check("2026-12-01", ["2026-12-01"]);
    expect(result).toMatchObject({ ok: true, missed: [] });
  });

  it("does not count a match played today, whose show is not due yet", async () => {
    const result = await check("2026-12-19", ["2026-12-20", "2026-12-22"]);
    expect(result.missed).toEqual(["2026-12-20"]);
  });

  it("does not ask the league when yesterday already has a show", async () => {
    const result = await check("2026-12-21", ["2026-12-21"]);
    expect(result.ok).toBe(true);
    expect(result.asked).toHaveLength(1);
  });

  it("refuses to guess when the public API lists nothing", () => {
    expect(() => latestShowDate({ matches: [] })).toThrow(/no match with a show/);
    expect(() => latestShowDate(null)).toThrow();
  });

  it("refuses a future show that would hide the outage", async () => {
    await expect(check("2026-12-23", [])).rejects.toThrow(/future/);
  });

  it("rejects an impossible calendar date", async () => {
    await expect(check("2026-11-31", [])).rejects.toThrow(/invalid/i);
  });

  it("allows today's London date after midnight in summer", async () => {
    const result = await check("2026-08-22", [], "2026-08-21T23:30:00Z");
    expect(result.ok).toBe(true);
  });

  it("crosses a month end", () => {
    expect(datesAfter("2026-11-29", "2026-12-01")).toEqual(["2026-11-30", "2026-12-01"]);
    expect(assess({ latest: "2026-12-01", finals: [{ date: "2026-11-30" }] }).missed).toEqual([]);
  });
});
