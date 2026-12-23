import { describe, expect, it } from "vitest";
import { buildEvidencePack, type StructuredMatchInput } from "@/lib/pundit/evidence";
import type { EvidenceItem } from "@/lib/pundit/types";
import { projectProofCards } from "./editorial-public.server";

const event = { team: "North Town", player: "Kai", source: "fixture" };
const match: StructuredMatchInput = {
  match: {
    id: "fixture",
    homeTeam: "North Town",
    awayTeam: "South City",
    homeScore: 3,
    awayScore: 1,
    kickoffAt: "2026-12-21T15:00:00Z",
    competition: "Premier League",
    source: "fixture",
  },
  events: [
    { ...event, id: "goal", type: "goal", minute: 12 },
    { ...event, id: "second", type: "goal", minute: 45, addedTime: 3, assist: "Noah" },
    { ...event, id: "own", type: "own_goal", minute: 66, player: "Eli" },
    {
      ...event,
      id: "pen",
      type: "penalty_goal",
      minute: 90,
      addedTime: 5,
      player: "Dan",
      team: "South City",
    },
    { ...event, id: "change", type: "sub", minute: 83, player: "Tom", detail: "off:Kai" },
    { ...event, id: "replaced", type: "sub", minute: 84, player: null, detail: "off:Noah" },
    {
      ...event,
      id: "miss",
      type: "penalty_miss",
      minute: 90,
      addedTime: 1,
      player: "Sam",
      assist: "Ignored",
    },
    { ...event, id: "booking", type: "yellow", minute: 1 },
    { ...event, id: "secondBooking", type: "second_yellow", minute: 54 },
    { ...event, id: "red", type: "red", minute: 58 },
    { ...event, id: "check", type: "var", minute: 86, player: null },
    { ...event, id: "unknown", type: "yellow", minute: null },
  ],
  form: {
    home: [
      { date: "2026-12-11", opponent: "Eastside", goalsFor: 0, goalsAgainst: 2, venue: "away" },
    ],
    away: [
      { date: "2026-09-30", opponent: "West Borough", goalsFor: 1, goalsAgainst: 1, venue: "home" },
    ],
  },
  headToHead: [
    {
      date: "2026-04-05",
      homeTeam: "South City",
      awayTeam: "North Town",
      homeGoals: 2,
      awayGoals: 0,
    },
  ],
};
const pack = buildEvidencePack(match);
const evidence = [...pack.facts, ...pack.derivations];
const claim = {
  id: "c",
  type: "fact",
  thesis: "A selected claim.",
  alternative_explanation: null,
  missing_evidence: [],
};

function lines(id: string, patch: Partial<EvidenceItem> = {}) {
  const item = evidence.find((x) => x.id === id);
  if (!item) throw new Error(id);
  const input = evidence.map((row) => (row === item ? { ...row, ...patch } : row));
  const original = structuredClone(input);
  const cards = projectProofCards([{ ...claim, evidence_refs: [id, id] }], input);
  expect(input).toEqual(original);
  return cards[0]?.evidence ?? [];
}

describe("proof that a supporter can read without reconstructing the feed", () => {
  it.each([
    ["event.goal", "12′ · Goal by Kai of North Town"],
    ["event.second", "45+3′ · Goal by Kai of North Town, assisted by Noah"],
    ["event.own", "66′ · Own goal by Eli of South City, counting for North Town"],
    ["event.pen", "90+5′ · Penalty scored by Dan of South City"],
    ["event.change", "83′ · North Town bring on Tom for Kai"],
    ["event.replaced", "84′ · North Town take off Noah"],
    ["event.miss", "90+1′ · Penalty missed by Sam of North Town"],
    ["event.booking", "1′ · Yellow card for Kai of North Town"],
    ["event.secondBooking", "54′ · Second yellow card for Kai of North Town"],
    ["event.red", "58′ · Red card for Kai of North Town"],
    ["event.check", "86′ · VAR check involving North Town"],
    ["event.unknown", "Yellow card for Kai of North Town"],
    ["derived.score_after_45_plus_3", "45+3′ · North Town 2–0 South City"],
    ["derived.score_after_90_plus_5", "90+5′ · North Town 3–1 South City"],
    ["form.home_1", "Fri 11 Dec 2026 · North Town lost 0–2 away to Eastside"],
    ["form.away_1", "Wed 30 Sep 2026 · South City drew 1–1 at home to West Borough"],
    ["h2h.meeting_1", "Sun 5 Apr 2026 · South City 2–0 North Town"],
  ])("expresses %s exactly once from the sealed row", (id, text) => {
    expect(lines(id)).toEqual([text]);
  });

  it.each<[string, Partial<EvidenceItem>]>([
    ["event.goal", { label: "goal event: Kai of North Town event: someone else" }],
    ["event.goal", { value: [12, null, "Other", "Kai"], label: "goal event: Kai of Other" }],
    [
      "event.own",
      {
        label:
          "own goal event: counts as a goal for North Town, put through his own net by Eli of Third Town",
      },
    ],
    ["derived.score_after_45_plus_3", { provenance: "match_events.id=absent" }],
    ["derived.score_after_45_plus_3", { provenance: "match_events.id=goal" }],
    ["event.goal", { value: [0, -2, "North Town", "Kai"] }],
    ["event.goal", { value: ["12", null, "North Town", "Kai"] }],
    ["event.goal", { label: "goal event: A different player of North Town" }],
    ["event.change", { value: [68, null, "North Town", "Kai", "Tom"] }],
    ["event.own", { value: [68, null, "South City", "Eli"] }],
    ["event.goal", { value: [12, null, "af_999", "Kai"], label: "goal event: Kai of af_999" }],
    ["derived.score_after_45_plus_3", { value: [0, 2] }],
    [
      "derived.score_after_90_plus_5",
      { label: "Score after the goal on 91 minutes: North Town 3-1 South City" },
    ],
    ["form.home_1", { value: ["2026-12-11", 3, 1] }],
    ["form.home_1", { value: ["2026-02-31", 0, 2] }],
    ["h2h.meeting_1", { value: ["yesterday", null, "North Town", 2, 1] }],
  ])("omits an ambiguous or inconsistent %s", (id, patch) => {
    expect(lines(id, patch)).toEqual([]);
  });
});

describe("older sealed packs", () => {
  it("keeps the known fields on a bare event with no invented assist", () => {
    expect(lines("event.goal", { label: "goal event" })).toEqual([
      "12′ · Goal by Kai of North Town",
    ]);
    expect(
      lines("event.goal", { label: "goal event", value: [0, null, "North Town", null] }),
    ).toEqual(["0′ · Goal for North Town"]);
  });

  it("never chooses between conflicting rows by array order", () => {
    const once = evidence.find((r) => r.id === "event.goal")!;
    const second = { ...once, value: [37, null, "North Town", "Kai"] };
    const refs = ["event.goal", "event.booking"];
    for (const rows of [
      [...evidence, second],
      [second, ...evidence],
    ]) {
      const [card] = projectProofCards([{ ...claim, evidence_refs: refs }], rows);
      expect(card.evidence).toEqual(["1′ · Yellow card for Kai of North Town"]);
    }
  });

  it("skips a legacy score after 90 that lost the five added minutes", () => {
    const prior = evidence.find((r) => r.id === "derived.score_after_90_plus_5")!;
    const id = "derived.score_after_90";
    const old = { ...prior, id, label: prior.label.replace("90+5", "90") };
    expect(projectProofCards([{ ...claim, evidence_refs: [id] }], [...evidence, old])).toEqual([]);
  });
});
