import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GeneratedPunditVariant } from "./pundit-generator.server";
import type { PunditVariantCandidate } from "./types";
const state = vi.hoisted(() => ({
  requests: [] as Array<{ path: string; options?: { body?: unknown } }>,
  baseline: undefined as string | undefined,
  produced: false,
}));
vi.mock("./research-originality.server", () => ({
  unchangedOriginality: async () => [],
}));
vi.mock("./service-rest.server", () => ({
  serviceRpc: vi.fn(async (path: string, body: unknown) => {
    state.requests.push({ path, options: { body } });
    return {
      revision: "revision-fixture",
      variantIds: [{ variantId: "variant-fixture", punditId: "zen" }],
    };
  }),
  serviceRest: vi.fn(async (path: string, options?: { body?: unknown }) => {
    state.requests.push({ path, options });
    if (path.startsWith("daily_drops?coverage_date"))
      return [{ id: "drop-fixture", status: "building", published_at: null }];
    if (path.startsWith("evidence_packs?drop_id")) return [{ match_id: "fixture-match" }];
    if (
      path.startsWith("evidence_packs?content_hash") ||
      path.startsWith("evidence_packs?match_id")
    )
      return [];
    if (path === "evidence_packs") return [{ id: "pack-fixture" }];
    if (path.startsWith("pundit_variants?id"))
      return [
        {
          id: "variant-fixture",
          drop_id: "drop-fixture",
          pundit_id: "zen",
          spec_version: 2,
          thesis: {
            punditId: "zen",
            headline: "Fixture",
            judgment: "Fixture",
            selectedClaimIds: [],
            rejectedClaimIds: [],
            counterpoint: "",
            changeMyMind: "",
          },
          beat_outline: {},
          display_script: "Fixture script.",
          spoken_script: "Fixture script.",
          performance_plan: [],
          status: state.produced ? "published" : "approved",
          harness_runs: state.baseline
            ? [
                {
                  harness_name: "personality_baseline",
                  attempt: 1,
                  passed: true,
                  evidence_span: state.baseline,
                },
              ]
            : [],
          daily_drops: {
            coverage_date: "2026-01-01",
            status: state.produced ? "published" : "narration_review",
          },
          ...(state.produced
            ? {
                audio_url: "https://example.invalid/audio",
                audio_storage_path: "fixture/audio",
                share_image_url: "https://example.invalid/share",
                share_storage_path: "fixture/share",
                script_identity_verified: true,
                pronunciation_rate: 1,
                audio_quality: { passed: true },
              }
            : {}),
        },
      ];
    return [];
  }),
}));
vi.mock("./structured-match.server", () => ({
  loadStructuredMatch: vi.fn(async () => ({ entities: [] })),
}));
import { compilePersonalityBaseline } from "./personality/registry";
import { persistEditorialRehearsal } from "./editorial-repository.server";
import { rehydrateVariantForProduction } from "./variant-rehydrate.server";
import { producePunditVariant } from "./variant-production.server";

beforeEach(() => {
  state.requests.length = 0;
  state.baseline = undefined;
  state.produced = false;
});
describe("personality provenance follows the real persisted production path", () => {
  it("persists the writer baseline in the same transaction as the script", async () => {
    const baseline = await compilePersonalityBaseline("zen");
    const candidate: PunditVariantCandidate = {
      punditId: "zen",
      specVersion: 2,
      personalityBaseline: baseline,
      thesis: {
        punditId: "zen",
        headline: "Fixture",
        judgment: "Fixture",
        selectedClaimIds: [],
        rejectedClaimIds: [],
        counterpoint: "",
        changeMyMind: "",
      },
      outline: {
        hook: "",
        match_story: "",
        evidence: "",
        explanation: "",
        judgment: "",
        counterpoint: "",
        humour: "",
        portable_line: "",
        prediction_or_receipt: "",
        close: "",
      },
      displayScript: "Fixture script.",
      spokenScript: "Fixture script.",
      performancePlan: [],
      claimIds: [],
    };
    const generated: GeneratedPunditVariant = {
      candidate,
      attempts: 1,
      costUsd: 0,
      results: [],
      attemptResults: [{ attempt: 1, results: [] }],
      status: "approved",
    };
    await persistEditorialRehearsal({
      originalityVersion: "fixture",
      coverageDate: "2026-01-01",
      pack: {
        id: "pack-fixture",
        matchId: "fixture-match",
        version: 1,
        createdAt: "2026-01-01",
        facts: [],
        derivations: [],
        unavailableEvidence: [],
      },
      claims: [],
      variants: [generated],
    });
    const post = state.requests.find((r) => r.path === "store_editorial_draft")!;
    const row = (
      post.options!.body as {
        p_scripts: {
          harnesses: { harness_name: string; evidence_span: string; model: string }[];
        }[];
      }
    ).p_scripts[0].harnesses.find((item) => item.harness_name === "personality_baseline")!;
    expect(JSON.parse(row.evidence_span)).toEqual(baseline);
    expect(row.model).toBe("deterministic-code");
  });
  it("rehydrates the stored baseline rather than stamping today's version onto old work", async () => {
    const baseline = await compilePersonalityBaseline("zen");
    state.baseline = JSON.stringify(baseline);
    const result = await rehydrateVariantForProduction("variant-fixture");
    expect(result.generated.candidate.personalityBaseline).toEqual(baseline);
    state.baseline = undefined;
    expect(
      (await rehydrateVariantForProduction("variant-fixture")).generated.candidate
        .personalityBaseline,
    ).toBeUndefined();
  });
  it("reuses already published audio before requiring a new narration baseline", async () => {
    state.produced = true;
    const { generated } = await rehydrateVariantForProduction("variant-fixture");
    state.requests.length = 0;
    const result = await producePunditVariant({
      dropId: "drop-fixture",
      coverageDate: "2026-01-01",
      variantId: "variant-fixture",
      generated,
      entities: [],
    });
    expect(result.passed).toBe(true);
    expect("reused" in result && result.reused).toBe(true);
    expect(state.requests).toHaveLength(1);
  });
});
