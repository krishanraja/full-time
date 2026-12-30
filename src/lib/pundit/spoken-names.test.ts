import { expect, it } from "vitest";
import { sayableNames } from "./spoken-names";
import type { EvidencePack } from "./types";

const pack = (...labels: string[]) =>
  ({ facts: labels.map((label) => ({ label })), derivations: [] }) as unknown as EvidencePack;

it("says the surname when the feed gives only an initial", () => {
  const say = sayableNames(pack("33' substitution: H. Valdimarsson for M. Damsgaard"));
  expect(say("H. Valdimarsson comes on for M. Damsgaard.")).toBe(
    "Valdimarsson comes on for Damsgaard.",
  );
});
it("keeps hyphens and apostrophes in the surname", () => {
  const say = sayableNames(pack("goal: M. Fernandez-Pardo", "sub: J. O'Brien"));
  expect(say("M. Fernandez-Pardo and J. O'Brien")).toBe("Fernandez-Pardo and O'Brien");
});
it("leaves a full name, an ordinary sentence and an unknown name alone", () => {
  const say = sayableNames(pack("goal: H. Barnes", "red: Caoimhin Kelleher"));
  for (const text of ["Harvey Barnes scores.", "Plan A. Barnes scores.", "X. Unknown scores."])
    expect(say(text)).toBe(text);
});
it("keeps the initials when two players share a surname", () => {
  const say = sayableNames(pack("goal: J. Murphy", "sub: A. Murphy"));
  expect(say("J. Murphy finds A. Murphy.")).toBe("J. Murphy finds A. Murphy.");
});
