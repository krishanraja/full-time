// No product data, credentials, bodies of scripts or model calls. This is a
// deliberately ideal rehearsal so a single false positive is observable.
import { EVALUATION_SCENARIOS } from "@/lib/pundit/evaluation";
import { PUNDIT_SPECS } from "@/lib/pundit/specs";
import { spokenRateRange } from "@/lib/pundit/spoken-style";
import { PUNDIT_IDS } from "@/lib/pundit/types";

export const revision = "a".repeat(40);
const approved = "2026-01-02T00:00:00Z";
const checks = {
  clipped_words: false,
  repeated_phrases: false,
  misplaced_emphasis: false,
  monotone: false,
  overacted_punchlines: false,
  synthesis_artifacts: false,
};

export function idealRehearsal() {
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
    prediction_ledger: PUNDIT_IDS.map((pundit_id, index) => ({
      id: "62220000-0000-4000-8000-00000000000" + index,
      pundit_id,
      status: "wrong",
      receipt: "Test receipt for a miss",
      kickoff_at: "2026-12-10T15:00:00Z",
      locked_at: "2026-12-10T13:00:00Z",
      settled_at: "2026-12-10T18:00:00Z",
      shared_probabilities: { home: 0.5, draw: 0.3, away: 0.2 },
      pundit_probabilities: { home: 0.5, draw: 0.3, away: 0.2 },
      evidence_refs: ["synthetic"],
      adjustment_evidence_refs: [],
      evaluation_rule: { metric: "home_shot_margin", operator: "gte", value: 0 },
      settlement: {
        outcome: "away",
        rule: { metric: "home_shot_margin", operator: "gte", value: 0 },
        observed: -2,
      },
      match: {
        league_id: "af_39",
        status: "finished",
        kickoff_at: "2026-12-10T15:00:00Z",
        home_score: 0,
        away_score: 1,
        home: { name: "East Town" },
        away: { name: "West City" },
        context: { feeds_agree: true },
        stats: { home_shots: 3, away_shots: 5 },
      },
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
      id: gate,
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
    research_sources: [
      {
        id: "source",
        status: "approved",
        expires_at: null,
        permission_basis: "Local fixture only",
        approved_at: approved,
        permitted_uses: ["internal_evaluation"],
      },
    ],
  };
}
