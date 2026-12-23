// No product data, credentials, bodies of scripts or model calls. This is a
// deliberately ideal rehearsal so a single false positive is observable.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EVALUATION_SCENARIOS } from "./evaluation";
import { evaluateReleaseReadiness } from "./release-readiness.server";
import { PUNDIT_SPECS } from "./specs";
import { spokenRateRange } from "./spoken-style";
import { PUNDIT_IDS } from "./types";

const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("./service-rest.server", () => ({ serviceRest: read, serviceRestAll: read }));

const revision = "a".repeat(40);
const approved = "2026-01-02T00:00:00Z";
const checks = {
  clipped_words: false,
  repeated_phrases: false,
  misplaced_emphasis: false,
  monotone: false,
  overacted_punchlines: false,
  synthesis_artifacts: false,
};

function idealRehearsal() {
  const matches = Array.from({ length: 60 }, (_, i) => ({
    match_id: "case-" + i,
    scenarios: [EVALUATION_SCENARIOS[i % EVALUATION_SCENARIOS.length]],
    partition: i < 12 ? "held_out" : "gold",
    prompt_visible: i >= 12,
    founder_approved: true,
  }));
  const scripts = matches.flatMap(({ match_id }) =>
    PUNDIT_IDS.map((pundit_id) => ({
      id: match_id + pundit_id,
      match_id,
      pundit_id,
      spec_version: PUNDIT_SPECS[pundit_id].version,
      hard_gate_pass: true,
      status: "approved",
      qualitative_scores: Object.fromEntries(
        Object.keys(PUNDIT_SPECS[pundit_id].requiredThresholds).map((key) => [key, 5]),
      ),
    })),
  );
  return {
    evaluation_matches: matches,
    evaluation_runs: scripts,
    evaluation_reviews: scripts.flatMap(({ id, pundit_id }) =>
      ["fan", "analyst", "founder"].map((reviewer_panel) => ({
        id: id + reviewer_panel,
        evaluation_run_id: id,
        reviewer_panel,
        persona_guess: pundit_id,
        main_claim_understood: true,
        preferred_over_current: true,
        preferred_over_generic: true,
        humour_approved: reviewer_panel === "founder",
      })),
    ),
    voice_candidates: PUNDIT_IDS.flatMap((pundit_id) =>
      ["selected", "candidate"].map((status) => ({
        id: pundit_id + status,
        pundit_id,
        status,
        provider: "elevenlabs",
        provider_voice_ref: "test-" + pundit_id + status,
        rights_basis: "Synthetic test",
        commercial_use_approved: true,
        rights_confirmed_at: approved,
        founder_approved: true,
        approved_at: approved,
        full_length_sample_url: "https://example.invalid/test",
        blind_metrics: {
          performanceProfileVerified: true,
          clippingVerified: true,
          emphasisVerified: true,
          punchlineTimingVerified: true,
          synthesisArtifactsVerified: true,
        },
      })),
    ),
    current_audio_reviews: PUNDIT_IDS.flatMap((pundit_id) =>
      ["fan", "analyst", "audio_producer", "founder"].map((reviewer_panel) => ({
        id: pundit_id + reviewer_panel,
        pundit_id,
        reviewer_panel,
        voice_candidate_id: pundit_id + "selected",
        spec_version: PUNDIT_SPECS[pundit_id].version,
        sample_seconds: 150,
        audio_duration_sec: 150,
        metrics: {
          durationSec: 150,
          integratedLufs: -16,
          truePeakDb: -1.5,
          pauseVariationMs: 148,
          dynamicRangeDb: 4,
          speakingRateWpm: spokenRateRange(pundit_id).min + 1,
          properNamesVerified: 3,
          properNamesTotal: 3,
          transcriptVerified: true,
          numbersVerified: true,
          performanceProfileVerified: true,
          clippedWords: false,
          repeatedPhrases: false,
          misplacedEmphasis: false,
          monotone: false,
          overactedPunchlines: false,
          synthesisArtifacts: false,
        },
        approved: true,
        persona_guess: pundit_id,
        authority_rating: 5,
        naturalness_rating: 5,
        listenability_rating: 5,
        timing_rating: 5,
        pronunciation_errors: [],
        ...checks,
      })),
    ),
    forecast_models: [
      {
        version: "test-model",
        training_matches: 420,
        held_out_matches: 115,
        model_brier: 0.62,
        baseline_brier: 0.63,
        improvement: 0.01,
        calibration_error: 0.05,
        passed: true,
        active: true,
      },
    ],
    rehearsal_runs: Array.from({ length: 7 }, (_, i) => ({
      coverage_date: "2026-12-" + (21 - i),
      successful_variants: 6,
      deadline_at: "2026-12-" + (22 - i) + "T06:45:00Z",
      completed_at: "2026-12-" + (22 - i) + "T06:44:00Z",
      passed: true,
    })),
    prediction_ledger: PUNDIT_IDS.map((pundit_id) => ({
      id: "test-" + pundit_id,
      pundit_id,
      status: "wrong",
      receipt: "Test receipt for a miss",
    })),
    release_signoffs: [
      "founder_editorial",
      "founder_humour",
      "founder_voice",
      "legal",
      "privacy",
      "accessibility",
      "monitoring",
      "rollback",
      "feed_validation",
    ].map((gate) => ({
      gate,
      revision,
      status: "approved",
      signed_at: approved,
      expires_at: null,
    })),
    concept_cards: [
      {
        id: "test-card",
        source_ids: ["source"],
        citations: {
          sourceLanguageSpans: ["A deliberate local sample to exercise the rights check"],
        },
      },
    ],
    research_sources: [{ id: "source", status: "approved", expires_at: null }],
  };
}

let data: ReturnType<typeof idealRehearsal>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime("2026-12-23T07:05:00Z");
  vi.stubEnv("PRELAUNCH_MODE", "true");
  vi.stubEnv("BILLING_ENABLED", "false");
  vi.stubEnv("VITE_PRELAUNCH_MODE", "true");
  vi.stubEnv("VITE_BILLING_ENABLED", "false");
  vi.stubEnv("TTS_MONTHLY_CHARACTER_CAPACITY", "1500000");
  vi.stubEnv("TTS_USAGE_ALERTING_CONFIGURED", "true");
  data = idealRehearsal();
  read.mockReset().mockImplementation(async (path: string) => {
    const table = path.split("?")[0] as keyof typeof data;
    if (!data[table]) throw new Error("No local fixture for " + table);
    return data[table];
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function result() {
  const { snapshot } = await evaluateReleaseReadiness(revision);
  return snapshot.gates.filter((g) => !g.passed).map((g) => g.name);
}

it("recognises a complete synthetic slate", async () => {
  expect(await result()).toEqual([]);
});

it("does not let a different version take another game's empty spot", async () => {
  const prior = { ...data.evaluation_runs[0], id: "other-version", spec_version: 99 };
  data.evaluation_runs.push(prior);
  expect(await result()).toEqual([]);
  data.evaluation_runs.splice(359, 1);
  expect(data.evaluation_runs).toHaveLength(360);
  expect(await result()).toEqual(
    expect.arrayContaining(["evaluation_scripts", "hard_gates", "evaluation_approval"]),
  );
});

it("requires the actual held-out matches to be approved", async () => {
  data.evaluation_matches[0].founder_approved = false;
  expect(await result()).toContain("evaluation_manifest");
});

it("does not average away a missing qualitative judgment", async () => {
  delete data.evaluation_runs[0].qualitative_scores.clarity;
  expect(await result()).toContain("median_zen_clarity");
});

it("measures casual fan comprehension with fan answers", async () => {
  const fans = data.evaluation_reviews.filter((r) => r.reviewer_panel === "fan");
  // 75% among fans. Pooling founder and analyst answers raises it above 90%.
  fans.slice(0, 90).forEach((r) => (r.main_claim_understood = false));
  expect(await result()).toContain("casual_fan_comprehension_zen");
});

it("requires all four listening panels", async () => {
  data.current_audio_reviews = data.current_audio_reviews.filter((r) => r.reviewer_panel !== "fan");
  expect(await result()).toContain("audio_panels");
});

it("keeps an unfavourable current full listen in the decision", async () => {
  data.current_audio_reviews[0].approved = false;
  expect(await result()).toContain("audio_defects_zen");
});

it("checks both blind panels without including the founder's answers", async () => {
  data.evaluation_reviews = data.evaluation_reviews.filter((r) => r.reviewer_panel !== "analyst");
  const fans = data.evaluation_reviews.filter((r) => r.reviewer_panel === "fan");
  fans.slice(0, 130).forEach((r) => {
    r.persona_guess = r.persona_guess === "zen" ? "doomer" : "zen";
    r.preferred_over_current = false;
    r.preferred_over_generic = false;
  });
  expect(await result()).toEqual(
    expect.arrayContaining([
      "script_panels_zen",
      "blind_persona_script_zen",
      "preference_current_zen",
      "preference_generic_zen",
    ]),
  );
});

it("does not let a single founder identify an audio panel's voices", async () => {
  data.current_audio_reviews.forEach((r) => {
    if (r.reviewer_panel !== "founder") Object.assign(r, { persona_guess: null });
  });
  expect(await result()).toContain("blind_persona_audio_zen");
});

it.each([
  { completed_at: null },
  { deadline_at: null },
  { completed_at: "2026-12-22T06:45:00.001Z" },
  { completed_at: "2026-12-22T07:20:00Z", deadline_at: "2026-12-22T07:30:00Z" },
  { completed_at: "2026-12-20T06:45:00Z" },
])("requires a completed on-time rehearsal even with a stored pass %o", async (change) => {
  Object.assign(data.rehearsal_runs[0], change);
  expect(await result()).toContain("seven_rehearsals");
});

it("checks 06:45 in London as the clocks change", async () => {
  const dates = ["03-28", "03-27", "03-26", "03-25", "03-24", "03-23", "03-22"];
  data.rehearsal_runs = dates.map((day, i) => ({
    ...data.rehearsal_runs[i],
    coverage_date: "2026-" + day,
    deadline_at: `2026-03-${29 - i}T0${i === 0 ? 5 : 6}:45:00Z`,
    completed_at: `2026-03-${29 - i}T0${i === 0 ? 5 : 6}:45:00Z`,
  }));
  expect(await result()).toEqual([]);
  Object.assign(data.rehearsal_runs[0], {
    completed_at: "2026-03-29T06:40:00Z",
    deadline_at: "2026-03-29T06:45:00Z",
  });
  expect(await result()).toContain("seven_rehearsals");
});

it.each([
  { revision: "b".repeat(40) },
  { signed_at: "2026-12-23T07:05:01Z" },
  { expires_at: "2026-12-23T07:05:00Z" },
])("requires a current signoff for the exact revision %o", async (change) => {
  Object.assign(data.release_signoffs[0], change);
  expect(await result()).toContain("release_signoffs");
});

it("checks for a measured baseline win and actual calibration", async () => {
  Object.assign(data.forecast_models[0], { model_brier: 0.64, calibration_error: null });
  expect(await result()).toEqual(
    expect.arrayContaining(["forecast_backtest", "forecast_calibration"]),
  );
});

it("requires a real citation, settled receipt and measured character capacity", async () => {
  data.prediction_ledger[2].receipt = "  ";
  data.concept_cards[0].citations.sourceLanguageSpans = ["  "];
  vi.stubEnv("TTS_MONTHLY_CHARACTER_CAPACITY", "Infinity");
  expect(await result()).toEqual(
    expect.arrayContaining(["prediction_receipts", "research_rights", "tts_capacity"]),
  );
});

it.each(["VITE_PRELAUNCH_MODE", "PRELAUNCH_MODE", "VITE_BILLING_ENABLED", "BILLING_ENABLED"])(
  "fails prelaunch with %s switched to launch",
  async (name) => {
    vi.stubEnv(name, name.includes("PRELAUNCH") ? "false" : "true");
    expect(await result()).toContain("prelaunch_truthfulness");
  },
);
