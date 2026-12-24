import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { REPLAYABLE_HARD_GATES } from "./gate-corpus-replay";
import { runHardGates } from "./harness";
import type { AnalysisClaim, EvidenceItem, EvidencePack, PunditVariantCandidate } from "./types";

/** One whole reviewed script, replayed through the text gates on every pull
 *  request.
 *
 *  The wide replay in `gate-corpus-replay.test.ts` reads an exported corpus
 *  that stays out of this public repository, so on a pull request it is
 *  skipped. This file is the part of that proof a pull request can have. It
 *  reads the reviewed script committed for the 19 October 2026 match and fails
 *  if that script is missing.
 *
 *  It proves two things about the gates: they accept real spoken prose when the
 *  evidence carries what the prose says, and they refuse the same prose when
 *  any one name or number is taken out of the evidence.
 *
 *  It does not prove the match facts. The names and numbers below are read from
 *  the script itself, because the sealed pack is private. */

const folder = resolve("scripts/editorial-recovery");
const recovery = readdirSync(folder)
  .filter((name) => name.endsWith(".json"))
  .map(
    (name) =>
      JSON.parse(readFileSync(resolve(folder, name), "utf8")) as {
        coverageDate: string;
        matchId: string;
        candidate: PunditVariantCandidate;
      },
  )
  .find((item) => item.coverageDate === "2026-10-19");
if (!recovery) throw new Error("The reviewed script for 2026-10-19 is missing.");

/** On 22 December the rule on form began refusing "previous three results",
 *  because stored results are a sample. The script was written two months
 *  earlier, so that one phrase is put the way the rule asks for. The words are
 *  changed everywhere they are stored, or the identity gate would refuse them. */
const FORM_PHRASE = "available previous three results were";
const script = JSON.parse(
  JSON.stringify(recovery.candidate).replaceAll(FORM_PHRASE, "recorded results include"),
) as PunditVariantCandidate;

/** Capitalised phrases, read without the gate's own reader so that a fault in
 *  that reader cannot hide itself. One capitalised word at the start of a
 *  sentence is ordinary English, and a surname already inside a full name adds
 *  nothing. */
function namesIn(text: string) {
  const found = text.split(/(?<=[.?!])\s+/).flatMap((sentence) =>
    [...sentence.matchAll(/\b[A-Z][a-z]+(?:[ -][A-Z][a-z]+)*/g)]
      .map((match) => ({ start: match.index, name: match[0].replace(/^For /, "") }))
      .filter(({ start, name }) => start > 0 || name.includes(" "))
      .map(({ name }) => name),
  );
  const names = [...new Set(found)];
  return names.filter(
    (name) => !names.some((other) => other !== name && other.split(/[ -]/).includes(name)),
  );
}

const NAMES = namesIn(script.displayScript);

/** Read by hand: every number the script states that the score and the rules of
 *  the game do not already license. */
const NUMBERS = [0.9, 0.79, 0.11, 5, 7, 10, 12, 16, 34, 49, 58, 66];

/** A goal minute and a league position, each written as one ordinal word. The
 *  numeric gate does not read an ordinal that stands alone (`numbers.ts`), so
 *  taking these out of the evidence is not refused today. They stay in the
 *  evidence, so a gate that learns to read them will still accept the script. */
const LONE_ORDINALS = [14, 17];

const fact = (id: string, value: EvidenceItem["value"]): EvidenceItem => ({
  id,
  kind: "fact",
  label: "evidence",
  value,
  source: "reviewed-script",
  provenance: "read from the script",
});

function gates(
  candidate: PunditVariantCandidate,
  names: readonly string[] = NAMES,
  numbers: readonly number[] = NUMBERS,
) {
  const pack: EvidencePack = {
    id: "reviewed-script",
    matchId: recovery!.matchId,
    version: 1,
    createdAt: "2026-10-20T00:00:00Z",
    facts: [
      fact("match.home_score", 3),
      fact("match.away_score", 1),
      ...names.map((name, index) => fact(`name.${index}`, name)),
      ...[...numbers, ...LONE_ORDINALS].map((number, index) =>
        fact(`table.number_${index}`, number),
      ),
    ],
    derivations: [
      { ...fact("stats.home_xg", null), kind: "estimate", model: "recorded in the sealed pack" },
    ],
    unavailableEvidence: [],
  };
  const claims: AnalysisClaim[] = candidate.claimIds.map((id) => ({
    id,
    matchId: recovery!.matchId,
    type: "fact",
    thesis: "The match was played.",
    evidenceRefs: ["match.home_score"],
    confidence: 1,
  }));
  return runHardGates({ pack, claims, candidate });
}

/** The refusal tests ask for the named gate and allow others beside it, so a
 *  second gate that learns to catch the same fault does not turn them red.
 *  Length is left out: the budget was shortened after this script was written,
 *  and a later change to the budget should not turn this replay red. */
const refusedBy = (...args: Parameters<typeof gates>) =>
  gates(...args)
    .filter((result) => (REPLAYABLE_HARD_GATES as readonly string[]).includes(result.harness))
    .filter((result) => result.harness !== "spoken_length" && !result.passed)
    .map((result) => result.harness);

const adding = (sentence: string): PunditVariantCandidate => ({
  ...script,
  displayScript: `${script.displayScript} ${sentence}`,
  spokenScript: `${script.spokenScript} ${sentence}`,
  performancePlan: [...script.performancePlan, { ...script.performancePlan[0], text: sentence }],
});

describe("the reviewed script, replayed", () => {
  it("is a whole script and every replayable gate runs on it", () => {
    expect(recovery.candidate.displayScript).toContain(FORM_PHRASE);
    expect(NAMES).toHaveLength(16);
    expect(gates(script).map((result) => result.harness)).toEqual(
      expect.arrayContaining([...REPLAYABLE_HARD_GATES]),
    );
  });

  it("is accepted when the evidence carries every name and number in it", () => {
    expect(refusedBy(script)).toEqual([]);
  });

  it.each(NAMES.map((name, index) => [index + 1, name] as const))(
    "is refused when the evidence leaves out name %d",
    (_position, name) => {
      const without = NAMES.filter((other) => other !== name);
      expect(refusedBy(script, without)).toContain("entity_licence");
    },
  );

  it.each(NUMBERS)("is refused when the evidence leaves out the number %d", (number) => {
    const without = NUMBERS.filter((other) => other !== number);
    expect(refusedBy(script, NAMES, without)).toContain("numeric_licence");
  });

  it.each([
    ["consequence_licence", "That result keeps them in the title race."],
    ["unsupported_tactics", "Their pressing shape won it."],
    ["evidence_to_claim_entailment", "They are unbeaten since August."],
  ])("trips %s when one bad sentence is added", (gate, sentence) => {
    expect(refusedBy(adding(sentence))).toContain(gate);
  });

  it("is refused when the words to be spoken differ from the words shown", () => {
    expect(
      refusedBy({ ...script, spokenScript: script.spokenScript.replace("three-one", "two-one") }),
    ).toContain("display_spoken_identity");
  });
});
