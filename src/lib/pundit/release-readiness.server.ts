import {
  clearedVoices,
  hasVoiceRights,
  voiceReviewFields,
  type VoiceReview,
} from "./voice-clearance.server";
import { createHash } from "node:crypto";
import { evaluateAudioQuality, type AudioQualityMetrics } from "./audio-quality";
import { validateEvaluationManifest, type EvaluationMatch } from "./evaluation";
import { evaluationCoverage, type EvaluationSlot } from "./evaluation-coverage";
import { extractSourceLanguageSpans } from "./research-originality.server";
import { PUNDIT_SPECS } from "./specs";
import {
  areConsecutiveDates,
  onTimeRehearsal,
  type RehearsalReceipt,
  median,
  percentage,
  isFullAlphaAudioReview,
  type ReleaseGate,
} from "./release-readiness";
import { canRecordRevision } from "./release-revision.server";
import { serviceRest, serviceRestAll } from "./service-rest.server";
import { PUNDIT_IDS, type PunditId, type QualitativeHarness } from "./types";

const QUALITATIVE_HARNESSES = Object.keys(
  PUNDIT_SPECS.zen.requiredThresholds,
) as QualitativeHarness[];

const REQUIRED_SIGNOFFS = [
  "founder_editorial",
  "founder_humour",
  "founder_voice",
  "legal",
  "privacy",
  "accessibility",
  "monitoring",
  "rollback",
  "feed_validation",
] as const;

type EvaluationRun = EvaluationSlot & {
  id: string;
  hard_gate_pass: boolean;
  qualitative_scores: Partial<Record<QualitativeHarness, number>>;
  status: string;
};

type EvaluationReview = {
  evaluation_run_id: string;
  reviewer_panel: string;
  persona_guess: PunditId | null;
  main_claim_understood: boolean | null;
  preferred_over_current: boolean | null;
  preferred_over_generic: boolean | null;
  humour_approved: boolean | null;
};

type AudioReview = {
  pundit_id: PunditId;
  spec_version: number;
  voice_candidate_id: string;
  audio_duration_sec: number;
  metrics: AudioQualityMetrics | null;
  reviewer_panel: string;
  sample_seconds: number;
  persona_guess: PunditId | null;
  authority_rating: number | null;
  naturalness_rating: number | null;
  timing_rating: number | null;
  listenability_rating: number | null;
  pronunciation_errors: string[];
  clipped_words: boolean;
  repeated_phrases: boolean;
  misplaced_emphasis: boolean;
  monotone: boolean;
  overacted_punchlines: boolean;
  synthesis_artifacts: boolean;
  approved: boolean;
};

function gate(
  name: string,
  passed: boolean,
  metric: ReleaseGate["metric"],
  required: ReleaseGate["required"],
  detail: string,
): ReleaseGate {
  return { name, passed, metric, required, detail };
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export async function evaluateReleaseReadiness(revision: string) {
  if (!revision.trim()) throw new Error("A concrete release revision is required.");
  const [
    evaluationMatches,
    storedRuns,
    evaluationReviews,
    voices,
    audioReviews,
    forecastModels,
    rehearsals,
    predictions,
    signoffs,
    acceptedConcepts,
    researchSources,
  ] = await Promise.all([
    serviceRestAll<{
      match_id: string;
      scenarios: EvaluationMatch["scenarios"];
      partition: EvaluationMatch["partition"];
      prompt_visible: boolean;
      founder_approved: boolean;
    }>("evaluation_matches?select=match_id,scenarios,partition,prompt_visible,founder_approved", {
      key: "match_id",
    }),
    serviceRestAll<EvaluationRun>(
      "evaluation_runs?harness_version=eq.pundit-v1&select=id,match_id,pundit_id,spec_version,hard_gate_pass,qualitative_scores,status",
    ),
    serviceRestAll<EvaluationReview>(
      "evaluation_reviews?select=id,evaluation_run_id,reviewer_panel,persona_guess,main_claim_understood,preferred_over_current,preferred_over_generic,humour_approved",
    ),
    serviceRestAll<VoiceReview>(`voice_candidates?select=${voiceReviewFields}`),
    serviceRestAll<AudioReview>(
      "current_audio_reviews?select=id,pundit_id,spec_version,voice_candidate_id,audio_duration_sec,metrics,reviewer_panel,sample_seconds,persona_guess,authority_rating,naturalness_rating,timing_rating,listenability_rating,pronunciation_errors,clipped_words,repeated_phrases,misplaced_emphasis,monotone,overacted_punchlines,synthesis_artifacts,approved",
    ),
    serviceRest<
      Array<{
        version: string;
        training_matches: number;
        held_out_matches: number;
        model_brier: number;
        baseline_brier: number;
        improvement: number;
        calibration_error: number;
        passed: boolean;
        active: boolean;
      }>
    >(
      "forecast_models?active=eq.true&select=version,training_matches,held_out_matches,model_brier,baseline_brier,improvement,calibration_error,passed,active&limit=1",
    ),
    serviceRestAll<RehearsalReceipt>(
      "rehearsal_runs?select=coverage_date,successful_variants,passed,deadline_at,completed_at&order=coverage_date.desc",
      { key: "coverage_date", take: 7 },
    ),
    serviceRestAll<{ pundit_id: PunditId; status: string; receipt: string | null }>(
      "prediction_ledger?status=neq.open&select=id,pundit_id,status,receipt",
    ),
    serviceRestAll<{
      gate: (typeof REQUIRED_SIGNOFFS)[number];
      revision: string;
      signed_at: string;
      status: string;
      expires_at: string | null;
    }>(
      `release_signoffs?revision=eq.${encodeURIComponent(revision)}&select=id,gate,revision,status,signed_at,expires_at`,
    ),
    serviceRestAll<{ source_ids: string[]; citations: unknown }>(
      "concept_cards?status=eq.accepted&select=id,source_ids,citations",
    ),
    serviceRestAll<{ id: string; status: string; expires_at: string | null }>(
      "research_sources?select=id,status,expires_at",
    ),
  ]);

  const manifest = validateEvaluationManifest(
    evaluationMatches.map((match) => ({
      matchId: match.match_id,
      scenarios: match.scenarios,
      partition: match.partition,
      promptVisible: match.prompt_visible,
    })),
  );
  const coverage = evaluationCoverage(
    evaluationMatches.map((match) => match.match_id),
    storedRuns.filter((run) => run.status !== "reserved"),
  );
  const evaluationRuns = coverage.current;
  const complete = !coverage.duplicate && evaluationRuns.length === 360 && !coverage.missing.size;
  const approvedMatches = evaluationMatches.filter((match) => match.founder_approved).length;
  const gates: ReleaseGate[] = [];
  gates.push(
    gate(
      "evaluation_manifest",
      manifest.passed && approvedMatches === 60,
      approvedMatches,
      60,
      manifest.failures.length
        ? manifest.failures.join(" ")
        : "60 founder-approved matches with every scenario and at least 12 prompt-hidden cases.",
    ),
    gate(
      "evaluation_scripts",
      complete,
      evaluationRuns.length,
      360,
      "One current script per AI Pundit for each of the 60 matches.",
    ),
    gate(
      "hard_gates",
      complete && evaluationRuns.every((run) => run.hard_gate_pass),
      evaluationRuns.filter((run) => run.hard_gate_pass).length,
      360,
      "Every evaluation script passes every hard gate.",
    ),
    gate(
      "evaluation_approval",
      complete && evaluationRuns.every((run) => run.status === "approved"),
      evaluationRuns.filter((run) => run.status === "approved").length,
      360,
      "No safe-but-forgettable script advances.",
    ),
  );

  for (const punditId of PUNDIT_IDS) {
    const runs = evaluationRuns.filter((run) => run.pundit_id === punditId);
    for (const harness of QUALITATIVE_HARNESSES) {
      const scores = runs
        .map((run) => run.qualitative_scores?.[harness])
        .filter((n): n is number => n !== undefined && Number.isInteger(n) && n >= 1 && n <= 5);
      const value = median(scores);
      const floor = PUNDIT_SPECS[punditId].requiredThresholds[harness];
      gates.push(
        gate(
          `median_${punditId}_${harness}`,
          scores.length === 60 && value >= floor,
          scores.length === 60 ? value : `${scores.length}/60 scored`,
          floor,
          "Each dimension needs a valid score on every current script and its own passing median.",
        ),
      );
    }
  }

  const runPundit = new Map(evaluationRuns.map((run) => [run.id, run.pundit_id]));
  for (const punditId of PUNDIT_IDS) {
    const reviews = evaluationReviews.filter(
      (review) => runPundit.get(review.evaluation_run_id) === punditId,
    );
    const blind = reviews.filter(
      (review) => review.reviewer_panel === "fan" || review.reviewer_panel === "analyst",
    );
    const personaAccuracy = percentage(
      blind
        .filter((review) => review.persona_guess !== null)
        .map((review) => review.persona_guess === punditId),
    );
    const comprehension = percentage(
      blind
        .filter(
          (review) => review.reviewer_panel === "fan" && review.main_claim_understood !== null,
        )
        .map((review) => review.main_claim_understood === true),
    );
    const currentPreference = percentage(
      blind
        .filter((review) => review.preferred_over_current !== null)
        .map((review) => review.preferred_over_current === true),
    );
    const genericPreference = percentage(
      blind
        .filter((review) => review.preferred_over_generic !== null)
        .map((review) => review.preferred_over_generic === true),
    );
    const panels = ["fan", "analyst"].filter((panel) => {
      const responses = blind.filter((review) => review.reviewer_panel === panel);
      return (
        responses.some((r) => r.persona_guess != null) &&
        responses.some((r) => typeof r.main_claim_understood === "boolean") &&
        responses.some((r) => typeof r.preferred_over_current === "boolean") &&
        responses.some((r) => typeof r.preferred_over_generic === "boolean")
      );
    });
    gates.push(
      gate(
        `script_panels_${punditId}`,
        panels.length === 2,
        panels.length,
        2,
        "Both the fan and analyst panels answered the blind script questions.",
      ),
      gate(
        `blind_persona_script_${punditId}`,
        personaAccuracy >= 0.8,
        personaAccuracy,
        0.8,
        "Per-pundit blind script persona identification.",
      ),
      gate(
        `casual_fan_comprehension_${punditId}`,
        comprehension >= 0.8,
        comprehension,
        0.8,
        "Casual fans understand the main claim after one pass.",
      ),
      gate(
        `preference_current_${punditId}`,
        currentPreference >= 0.7,
        currentPreference,
        0.7,
        "Per-pundit blind preference over the current production baseline.",
      ),
      gate(
        `preference_generic_${punditId}`,
        genericPreference >= 0.7,
        genericPreference,
        0.7,
        "Per-pundit blind preference over a generic model script.",
      ),
    );
  }

  const founderHumour = new Set(
    evaluationReviews
      .filter((review) => review.reviewer_panel === "founder" && review.humour_approved)
      .map((review) => runPundit.get(review.evaluation_run_id))
      .filter((value): value is PunditId => Boolean(value)),
  );
  const goldMatches = evaluationMatches.filter((match) => match.partition === "gold");
  gates.push(
    gate(
      "founder_gold_examples",
      goldMatches.length >= 6 && goldMatches.every((match) => match.founder_approved),
      goldMatches.filter((match) => match.founder_approved).length,
      goldMatches.length,
      "All selected gold examples have founder approval.",
    ),
    gate(
      "founder_humour_samples",
      founderHumour.size === 6,
      founderHumour.size,
      6,
      "Founder-approved humour exists for every pundit.",
    ),
  );

  const selectedVoices = voices.filter((voice) => voice.status === "selected");
  const auditionCoverage = PUNDIT_IDS.every(
    (pundit) =>
      new Set(
        voices
          .filter((voice) => voice.pundit_id === pundit && hasVoiceRights(voice))
          .map((voice) => `${voice.provider}:${voice.provider_voice_ref}`),
      ).size >= 2,
  );
  const cleared = clearedVoices(selectedVoices);
  const licensedSelected =
    selectedVoices.length === PUNDIT_IDS.length && cleared.length === PUNDIT_IDS.length;
  gates.push(
    gate(
      "voice_auditions",
      auditionCoverage,
      auditionCoverage,
      true,
      "At least two rights-cleared full-length candidates per pundit.",
    ),
    gate(
      "voice_licensing",
      licensedSelected,
      selectedVoices.length,
      6,
      "Six distinct selected, founder-approved, commercially licensed voices.",
    ),
  );

  // SQL binds the review to the actual material in one read. Do not count a
  // previous script, replaced voice or short sample against the current one.
  const fullAudioReviews = audioReviews.filter((review) => {
    const { metrics, pundit_id } = review;
    return (
      metrics &&
      review.spec_version === PUNDIT_SPECS[pundit_id].version &&
      cleared.some((v) => v.pundit_id === pundit_id && v.id === review.voice_candidate_id) &&
      evaluateAudioQuality(metrics, pundit_id).passed &&
      Math.round(metrics.durationSec) === review.audio_duration_sec &&
      isFullAlphaAudioReview(review.sample_seconds, {
        pundit_id,
        audio_duration_sec: metrics.durationSec,
      })
    );
  });
  const listeningPanels = new Set(
    fullAudioReviews.filter((review) => review.approved).map((review) => review.reviewer_panel),
  );
  gates.push(
    gate(
      "audio_panels",
      ["fan", "analyst", "founder", "audio_producer"].every((panel) => listeningPanels.has(panel)),
      listeningPanels.size,
      4,
      "Fans, analysts, the founder and audio producers approved full-length work.",
    ),
  );
  const ratingKeys = [
    "authority_rating",
    "naturalness_rating",
    "timing_rating",
    "listenability_rating",
  ] as const;
  for (const punditId of PUNDIT_IDS) {
    const reviews = fullAudioReviews.filter((review) => review.pundit_id === punditId);
    const audioPersona = percentage(
      reviews
        .filter((review) => review.reviewer_panel !== "founder" && review.persona_guess !== null)
        .map((review) => review.persona_guess === punditId),
    );
    gates.push(
      gate(
        `blind_persona_audio_${punditId}`,
        audioPersona >= 0.8,
        audioPersona,
        0.8,
        "Per-pundit blind audio-only identification on full-length samples.",
      ),
    );
    for (const ratingKey of ratingKeys) {
      const ratings = reviews
        .map((review) => review[ratingKey])
        .filter((value): value is number => value !== null);
      const mean = ratings.length
        ? ratings.reduce((sum, value) => sum + value, 0) / ratings.length
        : 0;
      gates.push(
        gate(
          `audio_${ratingKey}_${punditId}`,
          mean >= 4,
          mean,
          4,
          "Per-pundit full-length human audio rating.",
        ),
      );
    }
    const defects = reviews.filter(
      (review) =>
        review.pronunciation_errors.length > 0 ||
        review.clipped_words ||
        review.repeated_phrases ||
        review.misplaced_emphasis ||
        review.monotone ||
        review.overacted_punchlines ||
        review.synthesis_artifacts ||
        !review.approved,
    ).length;
    gates.push(
      gate(
        `audio_defects_${punditId}`,
        reviews.length > 0 && defects === 0,
        defects,
        0,
        "No full-length pronunciation, clipping, repetition, emphasis, monotone, overacting or synthesis defect.",
      ),
    );
  }

  const forecast = forecastModels[0];
  gates.push(
    gate(
      "forecast_backtest",
      Boolean(
        forecast?.active &&
        forecast.passed &&
        Number.isFinite(forecast.model_brier) &&
        Number.isFinite(forecast.baseline_brier) &&
        Number.isFinite(forecast.improvement) &&
        forecast.model_brier >= 0 &&
        forecast.improvement > 0 &&
        forecast.model_brier < forecast.baseline_brier &&
        Math.abs(forecast.baseline_brier - forecast.model_brier - forecast.improvement) < 1e-9 &&
        forecast.training_matches >= 400 &&
        forecast.held_out_matches >= 100,
      ),
      Number(forecast?.improvement ?? 0),
      "> 0 versus baseline",
      "Active forecast beats the base-rate baseline on a held-out set.",
    ),
    gate(
      "forecast_calibration",
      Boolean(
        forecast?.active &&
        Number.isFinite(forecast.calibration_error) &&
        forecast.calibration_error >= 0 &&
        forecast.calibration_error <= 0.1,
      ),
      Number(forecast?.calibration_error ?? 1),
      "<= 0.10",
      "Held-out expected calibration error for the active shared forecast.",
    ),
  );

  const now = Date.now();
  const onTime = rehearsals.filter((run) => onTimeRehearsal(run, now));
  const rehearsalDates = rehearsals.map((run) => run.coverage_date);
  gates.push(
    gate(
      "seven_rehearsals",
      rehearsals.length === 7 && onTime.length === 7 && areConsecutiveDates(rehearsalDates),
      onTime.length,
      7,
      "Seven consecutive six-variant rehearsals by 06:45 London time the following morning.",
    ),
  );

  const settledPundits = new Set(
    predictions
      .filter((prediction) => prediction.receipt?.trim())
      .map((prediction) => prediction.pundit_id),
  );
  gates.push(
    gate(
      "prediction_receipts",
      settledPundits.size === 6 &&
        predictions.every((prediction) => Boolean(prediction.receipt?.trim())),
      settledPundits.size,
      6,
      "Every pundit has a settled, non-evasive public receipt.",
    ),
  );

  const validSignoffs = new Set(
    signoffs
      .filter(
        (signoff) =>
          signoff.status === "approved" &&
          signoff.revision === revision &&
          Date.parse(signoff.signed_at) <= now &&
          (signoff.expires_at === null || Date.parse(signoff.expires_at) > now),
      )
      .map((signoff) => signoff.gate),
  );
  gates.push(
    gate(
      "release_signoffs",
      REQUIRED_SIGNOFFS.every((name) => validSignoffs.has(name)),
      validSignoffs.size,
      REQUIRED_SIGNOFFS.length,
      "Founder, legal, privacy, accessibility, monitoring, rollback and feed evidence is revision-bound.",
    ),
  );

  const sourceById = new Map(researchSources.map((source) => [source.id, source]));
  const rightsSafe =
    acceptedConcepts.length > 0 &&
    researchSources.length > 0 &&
    acceptedConcepts.every(
      (card) =>
        card.source_ids.length > 0 &&
        extractSourceLanguageSpans(card.citations).some(
          (span) => span.trim().split(/\s+/).length >= 5,
        ) &&
        card.source_ids.every((id) => {
          const source = sourceById.get(id);
          return Boolean(
            source?.status === "approved" &&
            (source.expires_at === null || Date.parse(source.expires_at) > now),
          );
        }),
    );
  const characters = Number(process.env.TTS_MONTHLY_CHARACTER_CAPACITY ?? 0);
  const prelaunch =
    process.env.PRELAUNCH_MODE !== "false" &&
    process.env.VITE_PRELAUNCH_MODE !== "false" &&
    process.env.BILLING_ENABLED !== "true" &&
    process.env.VITE_BILLING_ENABLED !== "true";
  gates.push(
    gate(
      "research_rights",
      rightsSafe,
      rightsSafe,
      true,
      "Every accepted concept traces to a currently approved source and records licensed source-language spans for similarity checks.",
    ),
    gate(
      "tts_capacity",
      Number.isSafeInteger(characters) && characters >= 1_500_000,
      Number.isSafeInteger(characters) ? characters : "invalid",
      1_500_000,
      "Provisioned monthly character capacity.",
    ),
    gate(
      "tts_alerting",
      process.env.TTS_USAGE_ALERTING_CONFIGURED === "true",
      process.env.TTS_USAGE_ALERTING_CONFIGURED === "true",
      true,
      "Usage alerting is explicitly configured.",
    ),
    gate(
      "prelaunch_truthfulness",
      prelaunch,
      prelaunch,
      true,
      "Readiness is evaluated while public launch and billing remain fail-closed.",
    ),
  );

  const snapshot = {
    revision,
    harnessVersion: "pundit-v1",
    evaluatedAt: new Date().toISOString(),
    passed: gates.every((item) => item.passed),
    gates,
  };
  const hash = createHash("sha256").update(stable(snapshot)).digest("hex");
  return { snapshot, hash };
}

type ReleaseState = {
  status: "prelaunch" | "launch_ready" | "paused" | "live";
  updated_at: string;
  public_launch_enabled: boolean;
  billing_enabled: boolean;
  all_six_free: boolean;
  verified_revision: string | null;
  gate_snapshot_hash: string | null;
  gate_snapshot: unknown;
  gates_verified_at: string | null;
};

const privateState =
  "release_state?singleton=eq.true&public_launch_enabled=is.false&billing_enabled=is.false&all_six_free=is.true";

export async function persistPassingReleaseSnapshot(revision: string) {
  if (!canRecordRevision(revision)) throw new Error("Cannot record this revision.");
  // Read before evaluation. The operator can pause or change this state during
  // the survey. Keep conditional filters on the actual update as well.
  const [before] = await serviceRest<Pick<ReleaseState, "status" | "updated_at">[]>(
    privateState + "&select=status,updated_at",
  );
  if (!before?.updated_at || !["prelaunch", "launch_ready"].includes(before.status)) {
    throw new Error("Release state is unavailable for a private snapshot.");
  }
  const result = await evaluateReleaseReadiness(revision);
  if (!result.snapshot.passed || !canRecordRevision(revision)) {
    throw new Error("Release checks are incomplete.");
  }

  // Keep an independent record of a passing evaluation even if the operator
  // subsequently denies its use. Only a confirmed row can back the state.
  const audit = { revision, snapshot: result.snapshot, snapshot_hash: result.hash, passed: true };
  const rows = await serviceRest<Array<typeof audit>>(
    "release_gate_runs?select=revision,snapshot_hash,snapshot,passed",
    { method: "POST", prefer: "return=representation", body: audit },
  );
  if (rows.length !== 1 || stable(rows[0]) !== stable(audit)) {
    throw new Error("Unconfirmed release evidence.");
  }
  const selected =
    privateState +
    "&status=eq." +
    before.status +
    "&updated_at=eq." +
    encodeURIComponent(before.updated_at);
  const saved = await serviceRest<ReleaseState[]>(selected, {
    method: "PATCH",
    prefer: "return=representation",
    body: {
      status: "launch_ready",
      gate_snapshot: result.snapshot,
      gate_snapshot_hash: result.hash,
      gates_verified_at: result.snapshot.evaluatedAt,
      verified_revision: revision,
    },
  });
  const [row] = saved;
  if (
    saved.length !== 1 ||
    row.status !== "launch_ready" ||
    row.public_launch_enabled !== false ||
    row.billing_enabled !== false ||
    row.all_six_free !== true ||
    row.verified_revision !== revision ||
    row.gate_snapshot_hash !== result.hash ||
    !row.gates_verified_at ||
    Date.parse(row.gates_verified_at) !== Date.parse(result.snapshot.evaluatedAt) ||
    stable(row.gate_snapshot) !== stable(result.snapshot)
  ) {
    throw new Error("Release state changed or could not be confirmed.");
  }
  return result;
}
