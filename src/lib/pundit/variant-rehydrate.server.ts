import type { AudioQualityMetrics } from "./audio-quality";
import type { GeneratedPunditVariant } from "./pundit-generator.server";
import { serviceRest } from "./service-rest.server";
import type {
  BeatOutline,
  PerformanceBeat,
  PunditId,
  PunditThesis,
  PunditVariantCandidate,
} from "./types";
import type { PersonalityBaselineRef } from "./personality/registry";
import { buildEvidencePack, evidenceHash } from "./evidence";
import { currentAttempt, REQUIRED_HARNESS_NAMES, type HarnessRow } from "./promise-checks.server";

export type StoredVariant = {
  id: string;
  drop_id: string;
  pundit_id: PunditId;
  spec_version: number;
  thesis: PunditThesis;
  beat_outline: BeatOutline;
  display_script: string;
  spoken_script: string;
  transcript: string | null;
  performance_plan: PerformanceBeat[];
  status: string;
  editorial_revision: string | null;
  production_token: string | null;
  daily_drops: {
    coverage_date: string;
    status: string;
    editorial_revision: string | null;
    review_pack_id: string | null;
    publication_requested: boolean;
  } | null;
  harness_runs: (HarnessRow & { evidence_span: string | null })[];
  voice_candidate_id: string | null;
  tts_voice_id: string | null;
  audio_url: string | null;
  audio_storage_path: string | null;
  share_image_url: string | null;
  share_storage_path: string | null;
  script_identity_verified: boolean;
  pronunciation_rate: number | null;
  audio_quality: { passed?: boolean; revision?: string; metrics?: AudioQualityMetrics } | null;
};

/** Fetch the script and its verdicts in one read. A historical publication can
 * still be played without conferring permission for a new performance. */
export async function readProductionRecord(variantId: string) {
  const [stored] = await serviceRest<StoredVariant[]>(
    `pundit_variants?id=eq.${encodeURIComponent(variantId)}&select=*,daily_drops(coverage_date,status,editorial_revision,review_pack_id,publication_requested),harness_runs(variant_id,harness_name,attempt,passed,failure,evidence_span,created_at)&limit=1`,
  );
  if (!stored?.daily_drops?.coverage_date)
    throw new Error("No matching edition with a coverage date.");
  const verdicts = currentAttempt(stored.harness_runs);
  const baseline = verdicts.find(
    (row) => row.harness_name === "personality_baseline" && row.passed,
  );
  const personalityBaseline = baseline?.evidence_span
    ? (JSON.parse(baseline.evidence_span) as PersonalityBaselineRef)
    : undefined;
  const candidate: PunditVariantCandidate = {
    punditId: stored.pundit_id,
    specVersion: stored.spec_version,
    personalityBaseline,
    thesis: stored.thesis,
    outline: stored.beat_outline,
    displayScript: stored.display_script,
    spokenScript: stored.spoken_script,
    performancePlan: stored.performance_plan,
    claimIds: stored.thesis.selectedClaimIds,
  };
  return {
    stored,
    candidate,
    parent: stored.daily_drops,
    editorialPassed: REQUIRED_HARNESS_NAMES.every((name) =>
      verdicts.some((row) => row.harness_name === name && row.passed === true),
    ),
  };
}

/** Compare the facts about to be used for a new narration or publication
 * with the sealed pack. A corrected result needs fresh editorial review. */
export async function compareSealedMatch(
  dropId: string,
  packId: string,
  coverageDate: string,
  requireConfirmation: boolean,
) {
  const [pack] = await serviceRest<{ match_id: string; content_hash: string }[]>(
    `evidence_packs?drop_id=eq.${encodeURIComponent(dropId)}&id=eq.${encodeURIComponent(packId)}&sealed_at=not.is.null&select=match_id,content_hash&limit=1`,
  );
  if (!pack) throw new Error("No sealed evidence for this edition.");
  const { loadStructuredMatch } = await import("./structured-match.server");
  const current = await loadStructuredMatch(pack.match_id, {
    forShow: true,
    requireConfirmation,
    verifyReads: true,
  });
  if (current.coverageDate !== coverageDate)
    throw new Error("Match evidence changed. A new editorial review is required.");
  return {
    entities: current.entities,
    previousHash: pack.content_hash,
    nextHash: await evidenceHash(buildEvidencePack(current.input)),
    intakeAvailable: !current.input.intakeEvidence?.unavailable.length,
  };
}

export async function checkSealedMatch(
  dropId: string,
  packId: string,
  coverageDate: string,
  requireConfirmation: boolean,
) {
  const check = await compareSealedMatch(dropId, packId, coverageDate, requireConfirmation);
  if (check.previousHash !== check.nextHash)
    throw new Error("Match evidence changed. A new editorial review is required.");
  return check.entities;
}

export async function rehydrateVariantForProduction(variantId: string) {
  const { stored, candidate, parent, editorialPassed } = await readProductionRecord(variantId);
  const generated: GeneratedPunditVariant = {
    candidate,
    attempts: 0,
    costUsd: 0,
    results: [],
    attemptResults: [],
    status:
      stored.status === "published" || (stored.status === "approved" && editorialPassed)
        ? "approved"
        : "quarantined",
  };
  return {
    dropId: stored.drop_id,
    coverageDate: parent.coverage_date,
    variantId: stored.id,
    revision: stored.editorial_revision ?? undefined,
    generated,
    // Recomputed from the sealed match immediately before production.
    entities: [] as string[],
  };
}
