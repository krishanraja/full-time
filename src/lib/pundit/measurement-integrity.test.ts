import { describe, expect, it } from "vitest";
import { projectProofCards } from "@/lib/api/editorial-public.server";
import { buildEvidencePack, evidenceById, type StructuredMatchInput } from "./evidence";
import type { EvidenceItem } from "./types";

const match = {
  id: "test-stats",
  homeTeam: "North Town",
  awayTeam: "South City",
  homeScore: 1,
  awayScore: 0,
  competition: "Premier League",
  kickoffAt: "2026-10-20T18:00:00Z",
  source: "provider",
};
type Stats = NonNullable<StructuredMatchInput["stats"]>;
function pack(fields: Partial<Stats>, facts: EvidenceItem[] = []) {
  return buildEvidencePack({
    match,
    events: [],
    stats: { source: "provider", awayShots: 12, awayCorners: 6, ...fields },
    intakeEvidence: { facts, unavailable: [] },
  });
}
const snapshot = (id: string, value: number): EvidenceItem => ({
  id: "stats." + id,
  value,
  label: id,
  source: "second",
  kind: "fact",
  provenance: "snapshot:local",
});

describe("a match and its measurements", () => {
  it.each([
    { homeShots: 6, homeShotsOnTarget: 8 },
    { homeShots: 6, homeBlocked: 7 },
    { homeShots: 6, homeBlocked: 3, homeShotsOnTarget: 4 },
    { homeShots: 6, homeShotsInsideBox: 7 },
    { homeShots: 6, homeShotsInsideBox: 3, homeShotsOutsideBox: 2 },
    { homeShotsInsideBox: 1, homeShotsOutsideBox: 0, homeShotsOnTarget: 2 },
    { homeShots: -1 },
    { homeShots: 1.1 },
    { homeShotsOnTarget: Number.POSITIVE_INFINITY },
  ])("omits an inconsistent group and its calculations %#", (fields) => {
    const result = pack(fields);
    const ids = [...evidenceById(result).keys()];
    expect(
      ids.filter((id) =>
        /^stats\.home_(?:shots|sot|blocked)|^derived\.(?:home_(?:conversion|inside_box_percent)|match_(?:shots|blocked))/.test(
          id,
        ),
      ),
    ).toEqual([]);
    expect(ids).toContain("stats.away_corners");
    expect(ids).toContain("stats.away_shots");
    expect(result.unavailableEvidence.join(" ")).toMatch(/home_shots/);
  });

  it.each([
    [107, 0],
    [-1, 99],
    [40, 70],
    [0, 0],
  ])("omits incoherent possession %i + %i", (homePossession, awayPossession) => {
    const index = evidenceById(pack({ homePossession, awayPossession }));
    expect(index.has("stats.home_possession")).toBe(false);
    expect(index.has("stats.away_possession")).toBe(false);
    expect(index.has("stats.away_shots")).toBe(true);
  });
  it("preserves zero and a rounded possession split", () => {
    const index = evidenceById(
      pack({ homePossession: 45, awayPossession: 54, homeShots: 0, homeShotsOnTarget: 0 }),
    );
    expect(index.get("stats.home_sot")?.value).toBe(0);
    expect(index.get("stats.home_possession")?.value).toBe(45);
    expect(index.get("stats.away_possession")?.value).toBe(54);
  });
  // The league publishes tenths. From 22 to 24 December 2026 these were withheld as incoherent.
  it("keeps possession published in tenths, and still refuses a split that does not add up", () => {
    const kept = evidenceById(
      pack({}, [snapshot("home_possession", 68.4), snapshot("away_possession", 31.6)]),
    );
    expect(kept.get("stats.home_possession")?.value).toBe(68.4);
    expect(kept.get("stats.away_possession")?.value).toBe(31.6);
    const refused = evidenceById(
      pack({}, [snapshot("home_possession", 68.4), snapshot("away_possession", 41.6)]),
    );
    expect(refused.has("stats.home_possession")).toBe(false);
  });
  it("combines compatible counts without extending the calculation to another source", () => {
    const index = evidenceById(pack({ homeShots: 6 }, [snapshot("home_sot", 2)]));
    expect(index.get("stats.home_sot")?.source).toBe("second");
    expect(index.get("derived.match_shots_on_target")).toBeUndefined();
  });
  it.each([
    [snapshot("home_sot", 7)],
    [snapshot("home_shots_inside_box", 7)],
    [snapshot("home_shots_inside_box", 4), snapshot("home_shots_outside_box", 4)],
  ])("checks the combined evidence before using either observation %#", (...facts) => {
    const index = evidenceById(pack({ homeShots: 6 }, facts));
    expect(index.has("derived.home_conversion")).toBe(false);
    expect(index.has("stats.home_shots")).toBe(false);
    for (const fact of facts) expect(index.has(fact.id)).toBe(false);
  });
  it("does not publish a percentage from a disputed total", () => {
    const result = pack(
      { homeShots: 10, homeShotsOnTarget: 8, homeShotsInsideBox: 7, homeShotsOutsideBox: 3 },
      [snapshot("home_shots", 6)],
    );
    const index = evidenceById(result);
    expect(index.has("derived.home_inside_box_percent")).toBe(false);
    expect(index.has("stats.home_sot")).toBe(false);
    expect(index.has("stats.home_shots_outside_box")).toBe(false);
    expect(index.has("stats.away_shots")).toBe(true);
  });

  it("suppresses an unsupported share when sources disagree on shot location", () => {
    const result = pack({ homeShots: 10, homeShotsInsideBox: 7, homeShotsOutsideBox: 3 }, [
      snapshot("home_shots_inside_box", 6),
    ]);
    expect(evidenceById(result).has("derived.home_inside_box_percent")).toBe(false);
    expect(evidenceById(result).has("stats.home_shots_inside_box")).toBe(false);
    expect(result.unavailableEvidence.join(" ")).toMatch(
      /sources_disagree:stats.home_shots_inside_box/,
    );
  });
  it("gives an on-target total the actual identifiers of its two inputs", () => {
    const index = evidenceById(pack({ homeShots: 6, homeShotsOnTarget: 3, awayShotsOnTarget: 5 }));
    expect(index.get("derived.match_shots_on_target")).toMatchObject({
      value: 8,
      provenance: "stats.home_sot,stats.away_sot",
    });
  });
  it("does not present a historical contradiction through a partly supported claim", () => {
    const original = pack({
      homeShots: 10,
      homeShotsInsideBox: 7,
      homeShotsOutsideBox: 3,
      homeShotsOnTarget: 8,
    });
    const old = [...original.facts, ...original.derivations].map((x) =>
      x.id === "stats.home_shots" ? { ...x, value: 6 } : x,
    );
    const raw = structuredClone(old);
    const refs = [
      "stats.home_shots",
      "stats.home_sot",
      "stats.home_shots_inside_box",
      "derived.home_conversion",
      "derived.home_inside_box_percent",
      "derived.match_shots",
      "stats.away_corners",
    ];
    const claims = refs.map((id) => ({
      id,
      type: "fact",
      thesis: "Claim",
      evidence_refs: [id, "match.home_score"],
      missing_evidence: [],
      alternative_explanation: null,
    }));
    expect(projectProofCards(claims, old).map((c) => c.id)).toEqual(["stats.away_corners"]);
    expect(old).toEqual(raw);
  });
});
