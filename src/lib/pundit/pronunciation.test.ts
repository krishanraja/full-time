import { describe, expect, it } from "vitest";
import {
  countVerifiedProperNames,
  missedProperNames,
  normalize,
  usedProperNames,
} from "./pronunciation.server";

const entities = ["Erling Haaland", "Bukayo Saka", "Manchester City", "Ødegaard", "Arsenal"];

describe("transcript-based proper-name verification", () => {
  it("counts every entity the transcript clearly contains", () => {
    const transcript =
      "Erling Haaland scored twice for Manchester City while Bukayo Saka and Odegaard answered for Arsenal.";
    const mentions = usedProperNames(entities, transcript);
    expect(countVerifiedProperNames(mentions, transcript)).toBe(5);
  });

  it("tolerates a single-character speech-to-text slip on longer names", () => {
    const transcript = "Erling Haland and Bukayo Sakka met Manchester City. Odegard led Arsenal.";
    const script = "Erling Haaland and Bukayo Saka met Manchester City. Ødegaard led Arsenal.";
    expect(countVerifiedProperNames(usedProperNames(entities, script), transcript)).toBe(5);
  });

  it("does not credit names the transcript never spoke", () => {
    const transcript = "Manchester City won. Arsenal lost.";
    expect(countVerifiedProperNames(entities, transcript)).toBe(2);
  });

  it("requires exact matches for short tokens", () => {
    expect(countVerifiedProperNames(["Son"], "Sun scored late.")).toBe(0);
    expect(countVerifiedProperNames(["Son"], "Son scored late.")).toBe(1);
  });

  it.each(["Haaland and Erling", "Erling Ødegaard met Martin Haaland", "Erling"])(
    "does not piece a name together from unrelated words in %s",
    (transcript) => {
      expect(countVerifiedProperNames(["Erling Haaland"], transcript)).toBe(0);
    },
  );

  it("does not reuse a token twice within a name", () => {
    expect(countVerifiedProperNames(["Bora Bora"], "Bora got there.")).toBe(0);
  });

  it("uses one match per mention across spellings and ignores embedded fragments", () => {
    expect(
      usedProperNames(
        ["Son", "Martin Ødegaard", "Martin Odegaard", "Lee"],
        "Martin Odegaard's best season in the league for Leeds.",
      ),
    ).toEqual(["Martin Ødegaard"]);
  });

  it("checks the short names actually written, including the licensed club alias", () => {
    expect(
      usedProperNames(
        ["Bukayo Saka", "Tottenham Hotspur", "Phil Foden", "Ben White"],
        "Saka's trick against Spurs. Foden volleyed it in white boots.",
      ),
    ).toEqual(["Saka", "Spurs", "Foden"]);
  });

  it("matches compound surnames and multi-word names across case and accents", () => {
    expect(
      usedProperNames(
        ["Connor O'Neill", "Diogo Jota", "Son Heung-min"],
        "O’Neill, DIOGO JOTA and Son.",
      ),
    ).toEqual(["O'Neill", "Diogo Jota", "Son"]);
  });

  it("does not award Spurs on an unrelated fixture", () => {
    expect(usedProperNames(["Liverpool", "Southampton"], "Spurs.")).toEqual([]);
  });

  it("measures each mention in order so two swapped scorers cannot both pass", () => {
    const mentions = usedProperNames(
      ["Erling Haaland", "Bukayo Saka"],
      "Saka scored. Haaland answered. Saka again.",
    );
    expect(mentions).toEqual(["Saka", "Haaland", "Saka"]);
    expect(countVerifiedProperNames(mentions, "Saka scored. Haaland answered. Saka again.")).toBe(
      3,
    );
    expect(
      countVerifiedProperNames(mentions, "Haaland scored. Saka answered. Saka again."),
    ).toBeLessThan(3);
    expect(countVerifiedProperNames(mentions, "Saka scored. Haaland answered.")).toBe(2);
  });

  it("uses the longest name at a position even when a shorter name is also licensed", () => {
    expect(usedProperNames(["Ashley Cole", "Cole Palmer"], "Cole Palmer scored.")).toEqual([
      "Cole Palmer",
    ]);
  });

  it("normalises diacritics and punctuation", () => {
    expect(normalize("Ødegaard's")).toBe("odegaard s");
  });
});

describe("missedProperNames", () => {
  it("names each mention it could not hear and agrees with the count", () => {
    const mentions = ["Brentford", "Valdimarsson", "Damsgaard", "Newcastle"];
    const heard = "Brentford bring on Valdemarsen for Damsgard against Newcastle";
    expect(missedProperNames(mentions, heard)).toEqual(["Valdimarsson"]);
    expect(countVerifiedProperNames(mentions, heard)).toBe(3);
  });
  it("is empty when every name was heard", () => {
    expect(missedProperNames(["Barnes"], "Barnes scores")).toEqual([]);
  });
});
