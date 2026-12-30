import { modelNames } from "./model-selection.server";
import type { AnalysisClaim, EvidencePack, HarnessResult, PunditId } from "./types";
import type { GeneratedPunditVariant } from "./pundit-generator.server";
import { evidenceHash } from "./evidence";
import { unchangedOriginality } from "./research-originality.server";
import { serviceRest, serviceRpc } from "./service-rest.server";

type IdRow = { id: string };

async function createDrop(coverageDate: string) {
  const existing = await serviceRest<
    Array<IdRow & { status: string; published_at: string | null }>
  >(`daily_drops?coverage_date=eq.${coverageDate}&select=id,status,published_at&limit=1`);
  if (existing[0] && (existing[0].status === "published" || existing[0].published_at !== null)) {
    throw new Error(`Published daily drop ${existing[0].id} is immutable.`);
  }
  if (existing[0]) return existing[0].id;
  const rows = await serviceRest<IdRow[]>("daily_drops", {
    method: "POST",
    prefer: "return=representation",
    body: {
      coverage_date: coverageDate,
      canonical_pundit: "zen",
      status: "building",
      harness_version: "pundit-v1",
    },
  });
  if (!rows[0]) throw new Error("Daily drop was not created.");
  return rows[0].id;
}

async function assertSingleMatchRehearsalSlot(dropId: string, matchId: string) {
  const existing = await serviceRest<Array<{ match_id: string }>>(
    `evidence_packs?drop_id=eq.${dropId}&select=match_id`,
  );
  const conflicting = existing.find((row) => row.match_id !== matchId);
  if (conflicting) {
    throw new Error(
      `Daily drop ${dropId} already contains rehearsal match ${conflicting.match_id}; refusing to overwrite its six variants with ${matchId}.`,
    );
  }
}

async function persistEvidence(dropId: string, pack: EvidencePack) {
  const hash = await evidenceHash(pack);
  const existing = await serviceRest<Array<IdRow & { drop_id: string; match_id: string }>>(
    `evidence_packs?content_hash=eq.${hash}&sealed_at=not.is.null&select=id,drop_id,match_id&limit=1`,
  );
  if (existing[0]) {
    if (existing[0].drop_id !== dropId || existing[0].match_id !== pack.matchId)
      throw new Error("Sealed evidence belongs to another match or drop.");
    return existing[0].id;
  }
  const priorVersions = await serviceRest<Array<{ version: number }>>(
    `evidence_packs?match_id=eq.${encodeURIComponent(pack.matchId)}&select=version&order=version.desc&limit=1`,
  );
  const version = Math.max(pack.version, (priorVersions[0]?.version ?? 0) + 1);
  const rows = await serviceRest<IdRow[]>("evidence_packs", {
    method: "POST",
    prefer: "return=representation",
    body: {
      drop_id: dropId,
      match_id: pack.matchId,
      version,
      facts: pack.facts,
      derivations: pack.derivations,
      provenance: [...pack.facts, ...pack.derivations].map((item) => ({
        evidence_id: item.id,
        source: item.source,
        provenance: item.provenance,
      })),
      unavailable_evidence: pack.unavailableEvidence,
      content_hash: hash,
      sealed_at: new Date().toISOString(),
    },
  });
  if (!rows[0]) throw new Error("Evidence pack was not persisted.");
  return rows[0].id;
}

async function persistClaims(evidencePackId: string, claims: AnalysisClaim[]) {
  if (!claims.length) return;
  await serviceRest<null>("analysis_claims?on_conflict=id", {
    method: "POST",
    prefer: "resolution=ignore-duplicates,return=minimal",
    body: claims.map((claim) => ({
      id: claim.id,
      evidence_pack_id: evidencePackId,
      match_id: claim.matchId,
      type: claim.type,
      thesis: claim.thesis,
      evidence_refs: claim.evidenceRefs,
      confidence: claim.confidence,
      alternative_explanation: claim.alternativeExplanation,
      missing_evidence: claim.missingEvidence ?? [],
      falsifier: claim.falsifier,
      evaluation_rule: claim.evaluationRule,
      status: "licensed",
    })),
  });
}

function serializeVariant(generated: GeneratedPunditVariant) {
  const candidate = generated.candidate;
  const harnesses = generated.attemptResults.flatMap(({ attempt, results }) => {
    const rows: HarnessResult[] = [...results];
    if (
      candidate.personalityBaseline &&
      !rows.some((row) => row.harness === "personality_baseline")
    )
      rows.push({
        harness: "personality_baseline",
        hardGate: true,
        passed: true,
        evidenceSpan: JSON.stringify(candidate.personalityBaseline),
      });
    return rows.map((item) => ({
      harness_name: item.harness,
      model: item.hardGate ? "deterministic-code" : modelNames().judge,
      hard_gate: item.hardGate,
      attempt,
      score: item.score,
      evidence_span: item.evidenceSpan,
      failure: item.failure,
      requested_repair: item.requestedRepair,
      result: item,
      passed: item.passed,
    }));
  });
  return {
    pundit_id: candidate.punditId,
    spec_version: candidate.specVersion,
    thesis: candidate.thesis,
    beat_outline: candidate.outline,
    title: candidate.thesis.headline,
    description: candidate.thesis.judgment,
    display_script: candidate.displayScript,
    spoken_script: candidate.spokenScript,
    performance_plan: candidate.performancePlan,
    status: generated.status,
    harnesses,
  };
}

/** The pundits whose scripts passed every one of their own harnesses.
 *
 *  A listener plays one pundit, so a drop needs one ready, not six. The
 *  per-variant bar is untouched: a variant reaches narration only by passing
 *  all of its own harnesses. This list is what the workflow narrates, and
 *  narration is where the money after the writing is spent, so a name wrongly
 *  in it is paid-for audio that can never publish, and a name wrongly missing
 *  is a show that was ready and never made.
 */
export function approvedPunditsOf(variants: GeneratedPunditVariant[]): PunditId[] {
  return variants
    .filter((variant) => variant.status === "approved")
    .map((variant) => variant.candidate.punditId);
}

export function failedByEveryVariant(variants: GeneratedPunditVariant[]): string[] {
  if (!variants.length) return [];
  const failuresFor = (variant: GeneratedPunditVariant) =>
    new Set(variant.results.filter((result) => !result.passed).map((result) => result.harness));
  const [first, ...rest] = variants.map(failuresFor);
  return [...first].filter((harness) => rest.every((other) => other.has(harness))).sort();
}

export async function persistEditorialRehearsal(input: {
  originalityVersion: string;
  coverageDate: string;
  pack: EvidencePack;
  claims: AnalysisClaim[];
  variants: GeneratedPunditVariant[];
  claimCostUsd?: number;
  publicationRequested?: boolean;
  claimToken?: string;
  /** Reuse this stored pack and its claims. The database reorders the fields of
   * a stored pack, so hashing one again would seal a copy without claims. */
  sealedPackId?: string;
}) {
  const costs = [input.claimCostUsd ?? 0, ...input.variants.map((item) => item.costUsd)];
  if (costs.some((amount) => !Number.isFinite(amount) || amount < 0))
    throw new Error("Cannot save a draft with an invalid model estimate.");
  const generationCostUsd = costs.reduce((total, amount) => total + amount, 0);
  // A direct rehearsal and a resumed queue must both recheck the exact
  // reference set before creating a drop or replacing an earlier draft.
  await unchangedOriginality(input.originalityVersion);
  const dropId = await createDrop(input.coverageDate);
  await assertSingleMatchRehearsalSlot(dropId, input.pack.matchId);
  const evidencePackId = input.sealedPackId ?? (await persistEvidence(dropId, input.pack));
  if (!input.sealedPackId) await persistClaims(evidencePackId, input.claims);
  const approvedPundits = approvedPunditsOf(input.variants);
  const approved = approvedPundits.length > 0;
  // A harness that fails for every pundit at once is not six writers each
  // having a bad day: it is one shared input they all read the same way. Both
  // times a whole show has been lost, the cause was a single claim that
  // miscounted itself, and both times it was found by reading judge prose
  // rather than by the run saying so. Now the run says so.
  const sharedFailures = failedByEveryVariant(input.variants);
  const { revision, variantIds } = await serviceRpc<{
    revision: string;
    variantIds: Array<{ punditId: PunditId; variantId: string }>;
  }>("store_editorial_draft", {
    p_drop_id: dropId,
    p_pack_id: evidencePackId,
    p_cost: Number(generationCostUsd.toFixed(4)),
    p_scripts: input.variants.map(serializeVariant),
    p_publication: input.publicationRequested === true,
    p_owner: input.claimToken ?? null,
  });
  if (
    !revision ||
    variantIds.length !== input.variants.length ||
    !input.variants.every((v) =>
      variantIds.some((id) => id.punditId === v.candidate.punditId && id.variantId),
    )
  )
    throw new Error("Draft was not fully confirmed.");
  return {
    dropId,
    revision,
    evidencePackId,
    variantIds,
    approvedPundits,
    sharedFailures,
    status: approved ? "narration_review" : "quarantined",
  } as const;
}

/** The last workflow step can finish after a replacement run. Only the
 * current, unpublished revision may receive its decision. */
export async function recordDraftOutcome(
  dropId: string,
  revision: string,
  report: { passed: boolean; checks: unknown[] },
) {
  const checkedAt = new Date().toISOString();
  const rows = await serviceRest<IdRow[]>(
    `daily_drops?id=eq.${encodeURIComponent(dropId)}&editorial_revision=eq.${encodeURIComponent(revision)}&status=${report.passed ? "eq.narration_review&publication_requested=is.false" : "in.(narration_review,quarantined)"}&published_at=is.null&select=id`,
    {
      method: "PATCH",
      prefer: "return=representation",
      body: {
        status: report.passed ? "approved" : "quarantined",
        approved_at: report.passed ? checkedAt : null,
        promise_checks: { ...report, revision },
        promise_checked_at: checkedAt,
      },
    },
  );
  if (rows.length !== 1 || rows[0].id !== dropId)
    throw new Error("The draft changed before the decision could be saved.");
}
