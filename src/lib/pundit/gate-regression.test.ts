import { describe, expect, it } from "vitest";
import { buildEvidencePack, type StructuredMatchInput } from "./evidence";
import { consequenceSpans, runHardGates } from "./harness";
import type { AnalysisClaim, BeatName, PunditVariantCandidate } from "./types";

/** A frozen corpus of prose that a real run actually produced, and that the
 *  gates once rejected wrongly.
 *
 *  Every fragment below was written by the real writer against real match data
 *  and reported as a violation by a gate that had misread it. Each one cost a
 *  full six-pundit run to discover. They are kept here so that the next change
 *  to a gate is checked against them for nothing.
 *
 *  This is the seed of the golden set: the failures we have already paid for.
 *  `scripts/export-gate-corpus.mjs` widens it from the scripts stored in the
 *  database. Nothing in here should ever be "fixed" by loosening a gate; if a
 *  case starts failing, the gate changed its mind about real football prose. */

const BEAT_NAMES: BeatName[] = [
  "hook",
  "match_story",
  "evidence",
  "explanation",
  "judgment",
  "counterpoint",
  "humour",
  "portable_line",
  "prediction_or_receipt",
  "close",
];

/** Toulouse 0-1 Lille, 2026-09-03. The numbers are the ones the pack carried. */
const toulouseLille: StructuredMatchInput = {
  match: {
    id: "match-tl",
    homeTeam: "Toulouse",
    awayTeam: "Lille",
    homeScore: 0,
    awayScore: 1,
    kickoffAt: "2026-09-03T19:00:00Z",
    competition: "Ligue 1",
    source: "provider-a",
  },
  events: [
    {
      id: "sub-ueda",
      type: "sub",
      minute: 57,
      team: "Lille",
      player: "Ayase Ueda",
      detail: "off:Hakon Haraldsson",
      source: "provider-a",
    },
    {
      id: "goal-ueda",
      type: "goal",
      minute: 73,
      team: "Lille",
      player: "Ayase Ueda",
      source: "provider-a",
    },
  ],
  stats: {
    homeShots: 24,
    awayShots: 10,
    homeShotsOnTarget: 10,
    awayShotsOnTarget: 6,
    homePossession: 53,
    awayPossession: 47,
    homeCorners: 6,
    awayCorners: 2,
    homeSaves: 5,
    awaySaves: 9,
    source: "provider-a",
  },
};

/** Barcelona 5-2 Rayo Vallecano, 2026-08-31. Carries expected goals, which is
 *  what surfaced the spoken-decimal fault. */
const barcelonaRayo: StructuredMatchInput = {
  match: {
    id: "match-br",
    homeTeam: "Barcelona",
    awayTeam: "Rayo Vallecano",
    homeScore: 5,
    awayScore: 2,
    kickoffAt: "2026-08-31T19:00:00Z",
    competition: "La Liga",
    source: "provider-a",
  },
  events: [
    {
      id: "goal-camello",
      type: "goal",
      minute: 12,
      team: "Rayo Vallecano",
      player: "Sergio Camello",
      source: "provider-a",
    },
  ],
  stats: {
    homeXg: 2.83,
    awayXg: 1.08,
    homeShots: 26,
    awayShots: 11,
    homeShotsOnTarget: 9,
    awayShotsOnTarget: 5,
    source: "provider-a",
  },
};

function candidateSaying(sentence: string, claim: AnalysisClaim): PunditVariantCandidate {
  // The sentence under test goes in the hook; the rest is deliberately inert so
  // that any gate that fires is reacting to the fragment and nothing else.
  const beatText = BEAT_NAMES.map((name, index) =>
    index === 0 ? sentence : `The reasoning continues for the ${name.replaceAll("_", " ")} beat.`,
  );
  return {
    punditId: "zen",
    specVersion: 1,
    thesis: {
      punditId: "zen",
      headline: "A licensed reading",
      judgment: "The evidence supports it.",
      selectedClaimIds: [claim.id],
      rejectedClaimIds: [],
      counterpoint: "One match is a small sample.",
      changeMyMind: "More matches.",
    },
    outline: Object.fromEntries(
      BEAT_NAMES.map((name, index) => [name, beatText[index]]),
    ) as PunditVariantCandidate["outline"],
    displayScript: beatText.join(" "),
    spokenScript: beatText.join(" "),
    performancePlan: beatText.map((text) => ({
      text,
      intent: "explanation" as const,
      pace: "measured" as const,
      energy: 3 as const,
    })),
    claimIds: [claim.id],
  };
}

function gateFailures(sentence: string, matchInput: StructuredMatchInput): string[] {
  const pack = buildEvidencePack(matchInput);
  const claim: AnalysisClaim = {
    id: "claim-1",
    matchId: matchInput.match.id,
    type: "fact",
    thesis: "The match was played.",
    evidenceRefs: ["match.home_team"],
    confidence: 1,
  };
  return (
    runHardGates({ pack, claims: [claim], candidate: candidateSaying(sentence, claim) })
      .filter((result) => !result.passed)
      // Length is a property of this cut-down fixture, not of the fragment.
      .filter((result) => result.harness !== "spoken_length")
      .map((result) => `${result.harness}: ${result.failure ?? ""}`)
  );
}

describe("prose the gates once rejected wrongly", () => {
  it("licenses Spurs only when Tottenham is a participating team", () => {
    const text = "The point for Spurs is clear.";
    expect(
      gateFailures(text, toulouseLille).some((failure) => failure.startsWith("entity_licence:")),
    ).toBe(true);
    const match = { ...toulouseLille, match: { ...toulouseLille.match, homeTeam: "Tottenham" } };
    expect(gateFailures(text, match).some((failure) => failure.startsWith("entity_licence:"))).toBe(
      false,
    );
    const incidental = {
      ...toulouseLille,
      events: [
        ...toulouseLille.events,
        {
          id: "alias-test",
          type: "goal" as const,
          minute: 14,
          team: "Tottenham",
          player: "Example Player",
          source: "fixture-provider",
        },
      ],
    };
    expect(
      gateFailures(text, incidental).some((failure) => failure.startsWith("entity_licence:")),
    ).toBe(true);
  });
  // The Numbers pundit, 2026-09-04, one harness from a published show:
  // "Liverpool didn't survive pressure, they survived optimism." A side
  // survives a corner and a spell of pressure long before it survives a
  // season, and the gate read the ordinary verb as a relegation claim.
  it("lets a team survive a passage of play", () => {
    expect(
      consequenceSpans(
        "If that's the case, Liverpool didn't survive pressure, they survived optimism.",
      ),
    ).toEqual([]);
    expect(consequenceSpans("They survived ten minutes of it and went again.")).toEqual([]);
  });

  it("still refuses a season survival claim", () => {
    expect(
      consequenceSpans("A win that all but survived relegation for them.").length,
    ).toBeGreaterThan(0);
    expect(
      consequenceSpans("This was survival football, and they know it.").length,
    ).toBeGreaterThan(0);
    expect(
      consequenceSpans("Survival was the only thing they secured tonight.").length,
    ).toBeGreaterThan(0);
  });

  it("accepts a compound number written out", () => {
    expect(
      gateFailures("Toulouse had twenty-four shots and ten on target.", toulouseLille),
    ).toEqual([]);
  });

  it("accepts a compound ordinal used for a minute", () => {
    expect(
      gateFailures(
        "Ayase Ueda came on in the fifty-seventh minute and scored in the seventy-third.",
        toulouseLille,
      ),
    ).toEqual([]);
  });

  it("accepts possession split as two spelled numbers", () => {
    expect(
      gateFailures("Possession sat fifty-three to forty-seven across the match.", toulouseLille),
    ).toEqual([]);
  });

  it("accepts a spoken decimal", () => {
    expect(
      gateFailures(
        "On expected goals it was two point eight three to one point zero eight.",
        barcelonaRayo,
      ),
    ).toEqual([]);
  });

  it("accepts the same decimal in digits", () => {
    expect(
      gateFailures("Barcelona created 2.83 expected goals against 1.08.", barcelonaRayo),
    ).toEqual([]);
  });

  it("accepts a possessive team name", () => {
    expect(
      gateFailures("Barcelona out-shot them twenty-six to Rayo's eleven.", barcelonaRayo),
    ).toEqual([]);
  });

  it("accepts a possessive player surname", () => {
    expect(gateFailures("Barcelona answered Camello's early goal.", barcelonaRayo)).toEqual([]);
  });

  it("accepts a contraction of the pronoun I", () => {
    expect(
      gateFailures(
        "In fairness to Toulouse, and I'll say it once, I'm not convinced.",
        toulouseLille,
      ),
    ).toEqual([]);
  });

  it("accepts ordinary match verbs with no season stake", () => {
    expect(
      gateFailures(
        "Ueda secured the win, and the second goal confirmed the result.",
        toulouseLille,
      ),
    ).toEqual([]);
  });

  it("accepts a sentence opening on an ordinary capitalised word", () => {
    expect(
      gateFailures("Somewhere in the second half the game turned against Toulouse.", toulouseLille),
    ).toEqual([]);
  });
});

/** Adding a name to the pack is only half the job. The entity licence is built
 *  from evidence values, so a name the pack knows but does not carry in a value
 *  is refused as an invention - which is how four pundits were once failed for
 *  naming teams the pack had handed them. */
describe("naming the man who made the goal", () => {
  const assisted: StructuredMatchInput = {
    ...toulouseLille,
    events: toulouseLille.events.map((event) =>
      event.id === "goal-ueda" ? { ...event, assist: "Edon Zhegrova" } : event,
    ),
  };

  it("licenses the assister once the pack carries him", () => {
    expect(gateFailures("Edon Zhegrova made the goal that settled it.", assisted)).toEqual([]);
  });

  it("still refuses an assister the pack does not carry", () => {
    expect(
      gateFailures("Edon Zhegrova made the goal that settled it.", toulouseLille).join(" "),
    ).toContain("entity_licence");
  });
});

/** The system prompt tells the writer that saves belong to a side and never to
 *  a player. Nothing enforces it. So the pack either makes the attribution
 *  itself, as a derivation whose formula says what it did, or the sentence
 *  stays unsayable. */
describe("attributing saves to a named keeper", () => {
  const withKeeper: StructuredMatchInput = {
    ...toulouseLille,
    stats: { ...toulouseLille.stats!, homeSaves: 4, awaySaves: 8 },
    goalkeepers: {
      home: { name: "Guillaume Restes", subbed: false },
      away: { name: "Berke Ozer", subbed: false },
    },
  };

  it("licenses the keeper and his figure once the pack attributes them", () => {
    expect(gateFailures("Berke Ozer made eight saves.", withKeeper)).toEqual([]);
  });

  it("still refuses the same sentence when the keeper was substituted", () => {
    const substituted: StructuredMatchInput = {
      ...withKeeper,
      goalkeepers: {
        ...withKeeper.goalkeepers!,
        away: { name: "Berke Ozer", subbed: true },
      },
    };
    expect(gateFailures("Berke Ozer made eight saves.", substituted).join(" ")).toContain(
      "entity_licence",
    );
  });
});

/** The table changes what can be said about the season, and the whole question
 *  is how much. Krish's ruling on 2026-09-21: licence it, do not open it. */
describe("a position in the table, once the pack carries one", () => {
  const withTable: StructuredMatchInput = {
    ...toulouseLille,
    table: {
      capturedAt: "2026-09-04T00:15:00Z",
      home: { rank: 14, points: 4, played: 4 },
      away: { rank: 4, points: 9, played: 4 },
    },
  };

  /** Not a relaxation. The score-derived number licence puts every integer up
   *  to the match total into the pack, so in a higher-scoring game this
   *  sentence was already sayable with no table anywhere in the evidence. */
  it("refuses a position when the pack carries no table", () => {
    expect(gateFailures("Lille are fourth in the table.", toulouseLille).join(" ")).toContain(
      "consequence_licence",
    );
  });

  it("licenses the same sentence once the table is in the pack", () => {
    expect(gateFailures("Lille are fourth in the table.", withTable)).toEqual([]);
  });

  it("licenses the gap between the two", () => {
    expect(gateFailures("Five points separate these two.", withTable)).toEqual([]);
  });

  /** The one that matters. A table says a side is fourth. It does not say that
   *  fourth is a European place this season, and no snapshot ever will,
   *  because that depends on matches remaining, other clubs' fixtures and a
   *  competition's qualification rules. */
  it("still refuses what the table cannot say, with the table in the pack", () => {
    for (const sentence of [
      "This all but confirms Champions League football.",
      "Toulouse are drifting towards relegation.",
      "That is a title performance.",
      "A win like that is how sides stay up.",
    ]) {
      expect(gateFailures(sentence, withTable).join(" ")).toContain("consequence_licence");
    }
  });

  /** An ordinal is an ordinary football word long before it is a league
   *  position, and three points for a win is a constant in the licence itself.
   *  A positional gate that trips on either would refuse correct writing,
   *  which is the fault this whole regression file exists for. */
  it("leaves ordinary ordinals and ordinary points alone", () => {
    expect(gateFailures("It was his fourth goal of the season.", toulouseLille)).toEqual([]);
    expect(gateFailures("Three points for a win is the whole game.", toulouseLille)).toEqual([]);
  });

  it("says which of the two reasons applied", () => {
    expect(gateFailures("Lille are fourth in the table.", toulouseLille).join(" ")).toContain(
      "carries no league table",
    );
    expect(gateFailures("That is a title performance.", withTable).join(" ")).toContain(
      "not what that position wins",
    );
  });
});

describe("prose the gates should still reject", () => {
  it("rejects a number the evidence does not carry", () => {
    const failures = gateFailures("Toulouse had thirty-one shots.", toulouseLille);
    expect(failures.join(" ")).toMatch(/numeric_licence/);
  });

  it("rejects a name the evidence does not carry", () => {
    const failures = gateFailures("Kylian Mbappe decided the match for Lille.", toulouseLille);
    expect(failures.join(" ")).toMatch(/entity_licence/);
  });

  it("rejects a season-level consequence", () => {
    const failures = gateFailures("That result pushes Toulouse towards relegation.", toulouseLille);
    expect(failures.join(" ")).toMatch(/consequence_licence/);
  });

  it("rejects film-specific tactical claims", () => {
    const failures = gateFailures(
      "Lille changed their pressing shape after the hour.",
      toulouseLille,
    );
    expect(failures.join(" ")).toMatch(/unsupported_tactics/);
  });
});

/** Four of six pundits on 2026-09-04 were refused for naming a team the pack
 *  had just handed them, and two more for the eighteen-yard box. Both are the
 *  gate refusing its own evidence rather than catching an invention. */
describe("names and numbers the pack itself supplies", () => {
  const withForm: StructuredMatchInput = {
    ...barcelonaRayo,
    form: {
      home: [
        {
          date: "2026-08-30T14:00:00Z",
          opponent: "Manchester United",
          venue: "away",
          goalsFor: 2,
          goalsAgainst: 5,
        },
      ],
      away: [
        {
          date: "2026-08-29T14:00:00Z",
          opponent: "Nottingham Forest",
          venue: "home",
          goalsFor: 2,
          goalsAgainst: 2,
        },
        {
          date: "2026-08-23T14:00:00Z",
          opponent: "Newcastle",
          venue: "away",
          goalsFor: 2,
          goalsAgainst: 2,
        },
      ],
    },
  } as StructuredMatchInput;

  it("licenses an opponent the pack names only in a label", () => {
    // The pack was trimmed so the form label carries the opponent and the value
    // carries the date and score. Licensing read values alone, so the writer was
    // shown a name and then failed for using it.
    const failures = gateFailures(
      "They arrived having drawn with Nottingham Forest and at Newcastle, while the hosts were beaten at Manchester United.",
      withForm,
    );
    expect(failures.join(" ")).not.toMatch(/entity_licence/);
  });

  it("still refuses a team the pack never mentions", () => {
    const failures = gateFailures(
      "This was nothing like their night against Real Madrid.",
      withForm,
    );
    expect(failures.join(" ")).toMatch(/entity_licence/);
  });

  it("allows the eighteen-yard box, which is a place and not a claim", () => {
    for (const sentence of [
      "They kept arriving at the edge of the eighteen-yard box without ever shooting.",
      "The deficit got bodies into the eighteen-yard area and left them there.",
    ]) {
      expect(gateFailures(sentence, barcelonaRayo).join(" "), sentence).not.toMatch(
        /numeric_licence/,
      );
    }
  });

  it("still refuses a distance the evidence does not record", () => {
    const failures = gateFailures(
      "A shot from thirty yards flattered the shot chart.",
      barcelonaRayo,
    );
    expect(failures.join(" ")).toMatch(/numeric_licence/);
  });
});

/** The refusal must quote the occurrence it actually refused. A plain indexOf
 *  finds "sixty" inside "sixty-four", so a script rejected for writing "better
 *  than sixty percent" was reported against its substitution minute, and the
 *  2026-09-06 run was misread as a minute-number problem. */
describe("saying which number was refused", () => {
  it("quotes the standalone number, not a longer one containing it", () => {
    const failures = gateFailures(
      "Isak went off at sixty-four and I put it at better than sixty percent that neither side scores again.",
      barcelonaRayo,
    );
    const numeric = failures.find((line) => line.startsWith("numeric_licence"));
    expect(numeric).toBeDefined();
    expect(numeric).toMatch(/sixty percent/);
    expect(numeric).not.toMatch(/vanished|went off at sixty-four, and I/);
  });
});

describe("spoken expected-goals decimals", () => {
  const decimalMatch: StructuredMatchInput = {
    ...barcelonaRayo,
    stats: { ...barcelonaRayo.stats, homeXg: 0.9, awayXg: 0.79, source: "provider-a" },
  };

  it("licenses ordinary spoken forms of the pack values but still refuses a different value", () => {
    const licensed = gateFailures(
      "Barcelona had nought point nine expected goals and Rayo had nought point seven nine.",
      decimalMatch,
    );
    expect(licensed.join(" ")).not.toMatch(/numeric_licence/);

    const unlicensed = gateFailures("Barcelona had nought point eight expected goals.", decimalMatch);
    expect(unlicensed.join(" ")).toMatch(/numeric_licence/);
  });
});

describe("role and table timing from the sealed-run failure", () => {
  const base = buildEvidencePack(barcelonaRayo);
  const factClaim: AnalysisClaim = {
    id: "context-claim",
    matchId: base.matchId,
    type: "fact",
    thesis: "The match was played.",
    evidenceRefs: ["match.home_team"],
    confidence: 1,
  };

  it("refuses to narrate an after-match table as the pre-match points", () => {
    const pack = {
      ...base,
      facts: [...base.facts, {
        id: "table.home_points",
        kind: "fact" as const,
        label: "Barcelona points",
        value: 6,
        source: "fixture",
        provenance: "standings_snapshots.captured_at=2026-09-01T00:00:00Z",
      }],
    };
    const results = runHardGates({
      pack,
      claims: [factClaim],
      candidate: candidateSaying("Barcelona went into this game on six points.", factClaim),
    });
    expect(results.find((item) => item.harness === "consequence_licence")?.passed).toBe(false);
    const after = runHardGates({
      pack,
      claims: [factClaim],
      candidate: candidateSaying("Barcelona finished this game on six points.", factClaim),
    });
    expect(after.find((item) => item.harness === "consequence_licence")?.passed).toBe(true);
  });

  it("requires both scorer and assister to have incoming substitution events", () => {
    const goal = {
      id: "event.goal",
      kind: "fact" as const,
      label: "goal event: Ayase Ueda of Barcelona, assisted by Hakon Haraldsson",
      value: [73, null, "Barcelona", "Ayase Ueda", "Hakon Haraldsson"],
      source: "fixture",
      provenance: "fixture.goal",
    };
    const incoming = (id: string, player: string) => ({
      id,
      kind: "fact" as const,
      label: `substitution event: Barcelona bring on ${player}`,
      value: [57, null, "Barcelona", player, "Another Player"],
      source: "fixture",
      provenance: id,
    });
    const sentence = "The substitute scored from a substitute.";
    const oneArrival = { ...base, facts: [...base.facts, goal, incoming("event.sub-a", "Ayase Ueda")] };
    const rejected = runHardGates({
      pack: oneArrival,
      claims: [factClaim],
      candidate: candidateSaying(sentence, factClaim),
    });
    expect(rejected.find((item) => item.harness === "evidence_to_claim_entailment")?.passed).toBe(false);
    const bothArrived = { ...oneArrival, facts: [...oneArrival.facts, incoming("event.sub-b", "Hakon Haraldsson")] };
    const accepted = runHardGates({
      pack: bothArrived,
      claims: [factClaim],
      candidate: candidateSaying(sentence, factClaim),
    });
    expect(accepted.find((item) => item.harness === "evidence_to_claim_entailment")?.passed).toBe(true);
  });
});

describe("expected goals in the recorded script", () => {
  const estimateProblems = (text: string) =>
    gateFailures(text, barcelonaRayo).filter((x) => x.startsWith("evidence_to_claim_entailment:"));
  it.each([
    "Expected goals cannot tell you who deserved to win.",
    "Expected goals do not prove that they deserved the win.",
    "The expected goals were 2.83. Their striker should have scored from there.",
    "It was two point eight three expected goals.",
  ])("keeps caveats and distinct judgments in %s", (text) => {
    expect(estimateProblems(text)).toEqual([]);
  });
  it.each([
    "Barcelona recorded 2.83 shots.",
    "Barcelona hit two point eight three shots on target.",
    "The expected goals prove they deserved the win.",
    "On xG they should have scored two point eight three goals.",
    "They deserved to win on expected goals.",
  ])("bars a count or an outcome invented in %s", (text) => {
    expect(estimateProblems(text)).not.toEqual([]);
  });
});

describe("dated context in a spoken edition", () => {
  const historyFailures = (sentence: string) =>
    gateFailures(sentence, toulouseLille).filter((x) =>
      x.startsWith("evidence_to_claim_entailment:"),
    );
  it.each([
    "That makes it three draws in a row.",
    "Three straight league defeats followed.",
    "They are unbeaten.",
    "They have won three on the bounce.",
    "Their last three meetings all ended in draws.",
    "The last time these sides met it finished level.",
    "That is their first win in three games.",
    "They went five games without a win.",
    "It was their third clean sheet running.",
    "They have not lost since November.",
    "That ended a run of three league defeats.",
  ])("rejects %s", (sentence) => {
    expect(historyFailures(sentence)).not.toEqual([]);
  });
  it.each([
    "Lille drew the three matches in this sample.",
    "They met again on Saturday.",
    "The last three minutes dragged on.",
    "Back-to-back shots drew two saves.",
    "He saved three in a row.",
    "The winner came from their last attack.",
    "They scored three goals on the bounce.",
    "One look at the previous goal tells you enough.",
    "If Lille win their next game that could change.",
    "The first win was worth three points.",
  ])("keeps in-match and bounded statements in %s", (sentence) => {
    expect(historyFailures(sentence)).toEqual([]);
  });
});
