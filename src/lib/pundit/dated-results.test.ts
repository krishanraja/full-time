import { describe, expect, it } from "vitest";
import { projectProofCards } from "@/lib/api/editorial-public.server";
import { tierD } from "@/lib/api/angles.server";
import { runGate } from "@/lib/api/recap-generator.server";
import { buildEvidencePack, evidenceById, type StructuredMatchInput } from "./evidence";
import { licenseClaim } from "./claim-lab";
import { historyFailure } from "./dated-results";
import type { EvidenceItem } from "./types";

const match = {
  id: "sample",
  homeTeam: "North Town",
  awayTeam: "South City",
  homeScore: 1,
  awayScore: 0,
  kickoffAt: "2026-12-20T19:00:00Z",
  competition: "Premier League",
  source: "feed",
};
const home = ["2026-12-17", "2026-12-02", "2026-11-28"].map((date, i) => ({
  date,
  opponent: ["Eastside", "United", "Wanderers"][i],
  venue: "away" as const,
  goalsFor: 1,
  goalsAgainst: 1,
}));
const game: StructuredMatchInput = { match, events: [], form: { home, away: [] } };
const pack = buildEvidencePack(game);
const index = evidenceById(pack);
const rows = [...index.values()];
const refs = ["form.home_1", "form.home_2", "form.home_3", "form.home_span"];
const license = (thesis: string) =>
  licenseClaim(
    { id: "one", matchId: match.id, thesis, type: "fact", evidenceRefs: refs, confidence: 1 },
    pack,
  );
function proof(thesis: string, ids = refs, evidence = rows) {
  return projectProofCards(
    [
      {
        id: "one",
        thesis,
        evidence_refs: ids,
        type: "fact",
        alternative_explanation: null,
        missing_evidence: [],
      },
    ],
    evidence,
  );
}

describe("three results with no evidence of a complete schedule", () => {
  it("states the dates, sample size, points and actual lineage", () => {
    expect(index.get("form.home_span")?.value).toEqual([3, "2026-11-28", "2026-12-17"]);
    expect(index.get("derived.home_sample_points")).toMatchObject({
      value: 3,
      kind: "derived",
      provenance: "form.home_1,form.home_2,form.home_3",
    });
    expect([...index.keys()].join(" ")).not.toContain("_from_last_");
    expect(index.get("form.home_span")?.label).toMatch(/sample|recorded/i);
    expect(pack.unavailableEvidence.join(" ")).toMatch(/consecutive|streaks/);
  });
  it("allows dated facts and a comparison of explicit samples", () => {
    expect(license("North Town drew away to Eastside.").licensed).toBe(true);
    expect(license("North Town drew all three of these recorded matches.").licensed).toBe(true);
    expect(proof("North Town drew these three matches.")[0].evidence).toHaveLength(3);
  });
  it.each([
    "North Town drew their last three matches.",
    "North Town have drawn three in a row.",
    "North Town are unbeaten in three.",
    "North Town took three points from their past three league games.",
    "The last time they met, South City won.",
    "North Town are on a three-match unbeaten run.",
    "North Town have now drawn three on the bounce.",
    "North Town drew three consecutive games.",
    "They have drawn three straight.",
    "North Town have gone three games without defeat.",
    "North Town made it back-to-back draws.",
    "North Town drew all of their previous three.",
    "The last meeting was a draw.",
    "North Town have won their last three at home.",
    "North Town won the previous fixture.",
  ])("withholds the unsupported reading in %s", (thesis) => {
    expect.soft(license(thesis).licensed).toBe(false);
    expect(proof(thesis)).toEqual([]);
  });
  it("recomputes a historic points label without claiming continuity or changing the original", () => {
    const old: EvidenceItem = {
      id: "derived.home_points_from_last_3",
      kind: "derived",
      label: "North Town points from their previous 3 matches",
      provenance: "form.home",
      formula: "3 per win, 1 per draw",
      value: 3,
      source: "database-verified",
    };
    const archived = [...rows.filter((x) => x.id !== "derived.home_sample_points"), old];
    const original = structuredClone(archived);
    for (const [id, data] of [
      [old.id, archived],
      ["derived.home_sample_points", rows],
    ] as const) {
      const line = proof("Three points in these matches.", [id], data)[0]?.evidence[0];
      expect.soft(line).toMatch(/North Town.*3 points.*3 (recorded |dated )?matches/);
      expect.soft(line).not.toMatch(/previous|last/);
      expect.soft(line).toMatch(/28 Nov.*17 Dec/);
      expect
        .soft(
          proof(
            "Three points in these matches.",
            [id, "match.home_score"],
            data.filter((x) => x.id !== "form.home_2"),
          ),
        )
        .toEqual([]);
      expect
        .soft(
          proof(
            "Three points in these matches.",
            [id],
            data.map((x) => (x.id === id ? { ...x, value: 4 } : x)),
          ),
        )
        .toEqual([]);
    }
    expect(archived).toEqual(original);
  });
  it("keeps only unambiguous earlier calendar days in descending order", () => {
    const values = [
      home[2],
      home[0],
      home[1],
      { ...home[1], goalsFor: 4 },
      { ...home[1], date: "2026-12-23" },
      { ...home[1], date: "2026-11-31" },
      { ...home[1], date: "2026-12-20" },
      { ...home[1], date: "2026-12-19", goalsFor: -1 },
    ];
    const evidence = evidenceById(buildEvidencePack({ ...game, form: { home: values, away: [] } }));
    expect(evidence.get("form.home_span")?.value).toEqual([2, "2026-11-28", "2026-12-17"]);
    expect(evidence.get("derived.home_sample_points")?.value).toBe(2);
    expect(evidence.get("form.home_1")?.label).toContain("Eastside");
    expect(evidence.has("form.home_3")).toBe(false);
  });
  it("rejects conflicting previous meetings and unrelated clubs", () => {
    const meeting = {
      date: "2026-08-20",
      homeTeam: match.homeTeam,
      awayTeam: match.awayTeam,
      homeGoals: 1,
      awayGoals: 2,
    };
    const evidence = evidenceById(
      buildEvidencePack({
        ...game,
        headToHead: [
          meeting,
          { ...meeting, awayGoals: 4 },
          { ...meeting, date: "2026-12-22" },
          { ...meeting, date: "2026-12-01", awayTeam: "Other" },
          { ...meeting, date: "2026-11-16" },
        ],
      }),
    );
    expect(evidence.get("h2h.meeting_1")?.value).toEqual([
      "2026-11-16",
      match.homeTeam,
      match.awayTeam,
      1,
      2,
    ]);
    expect(evidence.has("h2h.meeting_2")).toBe(false);
  });
});

describe("the false lines that reached listeners in 2026", () => {
  // Two rounds were missing when these shows were written, so each was wrong.
  it.each([
    "Villa also arrived from the same listed run of zero points across their previous two matches.",
    "Tottenham and Aston Villa entered with 0 points from their 2 listed previous matches.",
    "A draw at Manchester United, then home defeats by Aston Villa and Newcastle, had given them one point from their previous three matches.",
    "Each had collected one point across the previous three results available in the record.",
    "Both teams took no points from their previous two recorded matches.",
    "They arrived without a win in three.",
    "They have one win in five matches.",
    "They had one point from three before tonight.",
    "They came in with zero points from two games.",
    "They had lost both games before this one.",
  ])("refuses %s", (line) => {
    expect(historyFailure(line)).toBeTruthy();
  });
  it.each([
    "They had lost at home to Newcastle on 29 August.",
    "The three recorded results before this include a draw at Manchester United.",
    "Crystal Palace have seven points from six Premier League matches.",
    "Seven matches, six points each: Tottenham sixteenth, Coventry seventeenth.",
    "They came in with one point from three recorded matches.",
    "He had won three duels before this one.",
    "Without a win in the air, they looked short.",
    "They had two draws in three recorded matches.",
    "They scored two goals in three minutes.",
  ])("allows %s", (line) => {
    expect(historyFailure(line)).toBeUndefined();
  });
});

describe("legacy head-to-head context", () => {
  const info = {
    homeId: "north",
    awayId: "south",
    homeName: match.homeTeam,
    awayName: match.awayTeam,
    homeShort: "NT",
    awayShort: "SC",
    leagueName: match.competition,
    homeScore: 1,
    awayScore: 0,
    kickoffAt: match.kickoffAt,
  };
  const meetings = [2026, 2025, 2024, 2023].map((year) => ({
    home_id: "north",
    away_id: "south",
    home_goals: 2,
    away_goals: 0,
    date: `${year}-04-01`,
  }));
  it.each([
    [1, 0, 2, 0],
    [1, 0, 0, 1],
    [0, 0, 1, 1],
  ])(
    "keeps the sample scope for %i–%i after %i–%i",
    (homeScore, awayScore, home_goals, away_goals) => {
      const list = tierD(
        { ...info, homeScore, awayScore },
        meetings.map((x) => ({ ...x, home_goals, away_goals })),
      );
      expect(list).toHaveLength(1);
      expect(list[0].clause).toMatch(/checked|recorded|sample/);
      expect(list[0].clause).not.toMatch(/last|straight|consecutive/i);
    },
  );
  it.each([
    { date: "2026-12-24" },
    { date: "2025-04-01" },
    { away_id: "other" },
    { home_id: "south" },
    { away_goals: -1 },
    { date: "2026-02-30" },
  ])("does not pad the earlier sample with %o", (patch) => {
    expect(tierD(info, [{ ...meetings[0], ...patch }, ...meetings.slice(1)])).toEqual([]);
  });
  it("blocks a streak invented after the earlier sample was provided", () => {
    const result = runGate({
      out: { script: "That makes it three league wins in a row." },
      m: info,
      goals: [],
      cards: [],
      st: null,
      offered: [],
      allowed: [],
      licensedEntities: [],
      realScore: "1-0",
      totalGoals: 1,
      attempt: 5,
      nameLicenseMode: "strict",
    });
    expect(result.hardFailed).toContain("history_scoped");
  });
});
