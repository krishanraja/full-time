import { describe, expect, it } from "vitest";
import { projectProofCards } from "@/lib/api/editorial-public.server";
import {
  buildEvidencePack,
  evidenceById,
  evidenceHash,
  type StructuredMatchInput,
} from "./evidence";
import { compactEvidence } from "./pundit-generator.server";
import { sourceRegister } from "./expected-goals";
import { licenseClaim } from "./claim-lab";
import type { EvidenceItem } from "./types";

const match = {
  id: "test",
  homeTeam: "North Town",
  awayTeam: "South City",
  homeScore: 1,
  awayScore: 0,
  kickoffAt: "2026-08-12T18:45:00Z",
  competition: "Premier League",
  source: "api-football",
};
const extra = {
  sourceId: "secondary",
  model: "Example model",
  rightsBasis: "unlicensed" as const,
  homeXg: 1.4,
  awayXg: 0.7,
};
const game: StructuredMatchInput = {
  match,
  events: [],
  stats: { homeXg: 1.24, awayXg: 0.71, source: "api-football" },
  estimates: [extra],
};
const pack = buildEvidencePack(game);
const index = evidenceById(pack);
const raw = [...index.values()];
function proof(id: string, evidence: EvidenceItem[] = raw) {
  return (
    projectProofCards(
      [
        {
          id: "claim",
          thesis: "A comparison.",
          evidence_refs: [id],
          type: "opinion",
          alternative_explanation: null,
          missing_evidence: [],
        },
      ],
      evidence,
    )[0]?.evidence ?? []
  );
}

describe("expected goals are attributed estimates", () => {
  it("keeps existing IDs, separates recorded goals and labels the primary comparison", () => {
    expect(index.get("match.home_score")?.kind).toBe("fact");
    expect(pack.facts.some((item) => item.id.endsWith("_xg"))).toBe(false);
    for (const id of ["stats.home_xg", "stats.away_xg", "derived.xg_difference"]) {
      const item = index.get(id);
      expect(item).toMatchObject({ kind: "estimate", model: "API-Football" });
      expect(item?.label).toMatch(/estimat/i);
    }
    expect(index.get("derived.xg_difference")).toMatchObject({
      value: 0.53,
      formula: "round(home_xg - away_xg, 2)",
    });
  });
  it("binds source rights to the sealed version without exposing them on proof", async () => {
    const licensed = buildEvidencePack({
      ...game,
      estimates: [{ ...extra, rightsBasis: "licensed" }],
    });
    expect(await evidenceHash(pack)).not.toBe(await evidenceHash(licensed));
    expect(index.get("estimate.secondary_home_xg")).toMatchObject({
      estimateSource: { id: "secondary", basis: "unlicensed" },
    });
    const lines = proof("estimate.secondary_home_xg");
    expect(lines.join(" ")).toMatch(/1\.4.*estimate.*Example model/i);
    expect(JSON.stringify(lines)).not.toContain("unlicensed");
    const prompt = JSON.stringify(compactEvidence(pack));
    expect(prompt).toContain("Example model");
    expect(prompt).not.toContain("unlicensed");
    expect(prompt).not.toContain("estimateSource");
  });
  it("requires named, nonnegative values and a real basis for each additional source", () => {
    const result = buildEvidencePack({
      ...game,
      stats: { homeXg: -0.5, awayXg: 1, source: "unknown" },
      estimates: [
        { ...extra, model: " " },
        { ...extra, sourceId: "no-basis", rightsBasis: undefined },
        { ...extra, sourceId: "bad-value", homeXg: -1, awayXg: NaN },
      ],
    });
    expect([...evidenceById(result).values()].filter((x) => x.id.includes("xg"))).toEqual([]);
  });
  it("ties model disagreement to real source IDs in stable order", async () => {
    const second = { ...extra, sourceId: "another", model: "Separate model", homeXg: 0.78 };
    const a = buildEvidencePack({ ...game, estimates: [extra, second] });
    const b = buildEvidencePack({ ...game, estimates: [second, extra] });
    expect(await evidenceHash(a)).toBe(await evidenceHash(b));
    expect(evidenceById(a).get("derived.home_xg_disagreement")).toMatchObject({
      value: 0.62,
      kind: "estimate",
      provenance: "estimate.another_home_xg,estimate.secondary_home_xg",
    });
  });
  it("does not compare two labels for the same model", () => {
    const result = buildEvidencePack({
      ...game,
      estimates: [extra, { ...extra, sourceId: "copy", homeXg: 0.4 }],
    });
    expect(evidenceById(result).has("derived.home_xg_disagreement")).toBe(false);
  });
  it("keeps zero distinct from missing", () => {
    const result = buildEvidencePack({
      ...game,
      stats: { homeXg: 0, awayXg: null, source: "api-football" },
    });
    expect(evidenceById(result).get("stats.home_xg")).toMatchObject({ kind: "estimate", value: 0 });
    expect(evidenceById(result).has("derived.xg_difference")).toBe(false);
  });
  it("identifies the provider on legacy cards too, without changing the sealed items", () => {
    const old = raw.map((item): EvidenceItem =>
      item.id.endsWith("_xg") || item.id === "derived.xg_difference"
        ? {
            ...item,
            kind: item.id.startsWith("derived") ? "derived" : "fact",
            model: undefined,
            label: "Home xG",
            source: "api-football",
          }
        : item,
    );
    const before = structuredClone(old);
    for (const items of [old, raw]) {
      expect(proof("stats.home_xg", items)).toEqual([
        "North Town · 1.24 expected goals (API-Football estimate)",
      ]);
      expect(proof("derived.xg_difference", items).join(" ")).toMatch(
        /0\.53.*API-Football estimate/,
      );
    }
    expect(old).toEqual(before);
    expect(
      proof(
        "stats.home_xg",
        old.map((x) => ({ ...x, source: "database-verified" })),
      ),
    ).toEqual([]);
    expect(
      proof(
        "derived.xg_difference",
        old.map((x) => (x.id === "stats.home_xg" ? { ...x, value: 8 } : x)),
      ),
    ).toEqual([]);
  });
  it.each([
    ["North Town should have scored 1.24 goals.", ["stats.home_xg"]],
    ["North Town had 1.24 shots.", ["stats.home_xg"]],
    ["North Town had the higher expected goals.", ["match.home_score"]],
    ["Expected goals prove North Town deserved to win.", ["stats.home_xg", "stats.away_xg"]],
  ] as const)("refuses %s", (thesis, refs) => {
    expect(
      licenseClaim(
        {
          id: "test",
          matchId: match.id,
          type: "opinion",
          thesis,
          evidenceRefs: [...refs],
          confidence: 0.8,
        },
        pack,
      ).licensed,
    ).toBe(false);
  });
});

describe("an estimate needs all its support on a listener's card", () => {
  function mixed(
    thesis: string,
    rows: EvidenceItem[] = raw,
    refs = ["stats.home_xg", "match.home_score"],
  ) {
    return projectProofCards(
      [
        {
          id: "mixed",
          thesis,
          evidence_refs: refs,
          type: "opinion",
          alternative_explanation: null,
          missing_evidence: [],
        },
      ],
      rows,
    );
  }
  it("omits a model claim even if a genuine goal can still be read", () => {
    const thesis = "Expected goals were higher.";
    expect(
      mixed(
        thesis,
        raw.filter((x) => x.id !== "stats.home_xg"),
      ),
    ).toEqual([]);
    expect(mixed(thesis, raw, ["match.home_score"])).toEqual([]);
    expect(mixed("Expected goals prove they deserved the win.")).toEqual([]);
    expect(
      mixed(
        thesis,
        raw.map((x) =>
          x.id === "stats.home_xg" ? { ...x, source: "user:private@example.invalid" } : x,
        ),
      ),
    ).toEqual([]);
  });
  it("does not truncate the attribution when the evidence list is long", () => {
    const refs = [
      "match.home_team",
      "match.away_team",
      "match.home_score",
      "match.away_score",
      "stats.home_xg",
    ];
    expect(mixed("Expected goals were higher.", raw, refs)[0]?.evidence.join(" ")).toContain(
      "API-Football",
    );
  });
  it("checks source keys exactly and refuses partial IDs", () => {
    const entry = index.get("estimate.secondary_home_xg")!;
    expect(sourceRegister([entry])).toEqual([
      { id: "secondary", model: "Example model", basis: "unlicensed" },
    ]);
    expect(() =>
      sourceRegister([{ ...entry, id: "estimate.secondary_unrelated_home_xg" }]),
    ).toThrow(/attribution/i);
  });
});
