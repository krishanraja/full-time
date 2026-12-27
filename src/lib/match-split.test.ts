import { describe, expect, it } from "vitest";
import { CLUB_COLOURS } from "./club-colours";
import { contrast, deltaE } from "./colour";
import {
  CLUB_NAME_EM,
  MIN_CONTRAST,
  MIN_DISTANCE,
  clubGrounds,
  crestNeedsPlate,
  nameEm,
  splitGrounds,
  weaveInk,
} from "./match-split";

const CLUBS = [...Object.keys(CLUB_COLOURS), "A Club Nobody Listed"];

describe("the split board's colours", () => {
  it("keeps every pair of clubs readable and apart, in both directions", () => {
    let pairs = 0;
    let swapped = 0;
    for (const home of CLUBS) {
      for (const away of CLUBS) {
        if (home === away && home in CLUB_COLOURS) continue;
        const split = splitGrounds(home, away);
        pairs += 1;
        if (split.away.swapped) swapped += 1;
        const label = `${home} v ${away}`;
        expect(contrast(split.home.bg, split.home.ink), label).toBeGreaterThanOrEqual(MIN_CONTRAST);
        expect(contrast(split.away.bg, split.away.ink), label).toBeGreaterThanOrEqual(MIN_CONTRAST);
        expect(deltaE(split.home.bg, split.away.bg), label).toBeGreaterThanOrEqual(MIN_DISTANCE);
        // Home never changes colour.
        expect(split.home, label).toEqual(clubGrounds(home)[0]);
      }
    }
    expect(pairs).toBe(703);
    // Most matches show both clubs in their first colour.
    expect(swapped).toBe(127);
  });

  it("draws the matches it was approved on", () => {
    expect(splitGrounds("Man City", "Sunderland")).toEqual({
      home: { bg: "#6CABDD", ink: "#14100C" },
      away: { bg: "#BF041E", ink: "#FFF7EA", swapped: false },
    });
    expect(splitGrounds("Arsenal", "Liverpool").away).toMatchObject({
      bg: "#00B2A9",
      swapped: true,
    });
    expect(splitGrounds("Chelsea", "Crystal Palace").away).toMatchObject({
      bg: "#BF042A",
      swapped: true,
    });
    expect(splitGrounds("Leeds", "Fulham").away).toMatchObject({ bg: "#0B0908", swapped: true });
  });

  it("puts Newcastle on white first, because black melts into the page", () => {
    expect(clubGrounds("Newcastle").map((g) => g.bg)).toEqual(["#FBF7EF", "#0B0908"]);
    expect(splitGrounds("Newcastle", "Arsenal").home).toEqual({ bg: "#FBF7EF", ink: "#14100C" });
  });

  it("reads a stored long name the way the board shows it", () => {
    expect(splitGrounds("Manchester City", "West Ham United")).toEqual(
      splitGrounds("Man City", "West Ham"),
    );
  });

  it("gives an unknown club the warm cream, then the warm grey", () => {
    expect(clubGrounds("A Club Nobody Listed")).toEqual([
      { bg: "#E6DFD2", ink: "#14100C" },
      { bg: "#4A4038", ink: "#FFF7EA" },
    ]);
    expect(splitGrounds("A Club Nobody Listed", "A Club Nobody Listed").away.swapped).toBe(true);
  });

  it("matches the seal's ring to the half beside it", () => {
    expect(weaveInk("#FBF7EF")).toBe("#E6DFD2");
    expect(contrast(weaveInk("#00B2A9"), "#14100C")).toBeGreaterThan(3);
  });
});

describe("club names on the board", () => {
  it("has a measured width for every club with colours, and no others", () => {
    expect(Object.keys(CLUB_NAME_EM).sort()).toEqual(Object.keys(CLUB_COLOURS).sort());
  });

  it("estimates an unmeasured name wide, so it shrinks rather than overlaps", () => {
    expect(nameEm("Sunderland")).toBeCloseTo(4.82);
    expect(nameEm("Wrexham")).toBeCloseTo(7 * 0.58);
  });
});

describe("the crest plate", () => {
  it("is kept only where a crest would disappear", () => {
    const plated = Object.keys(CLUB_COLOURS).filter((club) =>
      crestNeedsPlate(club, clubGrounds(club)[0]!.bg),
    );
    expect(plated).toEqual(["Liverpool", "Nott'm Forest", "Tottenham"]);
    expect(crestNeedsPlate("Tottenham", "#FBF7EF")).toBe(false);
    expect(crestNeedsPlate("Nott'm Forest", "#FBF7EF")).toBe(false);
    expect(crestNeedsPlate("Liverpool", "#00B2A9")).toBe(true);
    expect(crestNeedsPlate("A Club Nobody Listed", "#E6DFD2")).toBe(true);
  });
});
