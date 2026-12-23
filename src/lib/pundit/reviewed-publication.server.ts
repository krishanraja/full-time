import { z } from "zod";
import { publicationRequest } from "@/lib/api/editorial-request";
import { fidelityNumbers, spokenIdentity, tagsAllowlisted } from "@/lib/api/narration.server";
import { evaluateAudioQuality } from "./audio-quality";
import { assertNarrationPersonality } from "./personality/registry";
import { assertCurrentOriginality } from "./research-originality.server";
import { runDropPromiseChecks } from "./promise-checks.server";
import { matchesPronunciation, usedProperNames } from "./pronunciation.server";
import { serviceRest, serviceRpc } from "./service-rest.server";
import { getPunditSpec } from "./specs";
import { checkSealedMatch, readProductionRecord } from "./variant-rehydrate.server";
import { readClearedVoices } from "./voice-clearance.server";

type Parent = {
  status: string;
  editorial_revision: string;
  publication_requested: boolean;
  coverage_date: string;
  review_pack_id: string;
};

const decision = z.object({
  dropId: z.uuid(),
  revision: z.uuid(),
  published: z.literal(true),
  verifiedAt: z.iso.datetime({ offset: true }),
  variantIds: z.array(z.uuid()).min(1).max(6),
  variantCount: z.number().int(),
});

export function publicationEnabled() {
  return (
    process.env.PRELAUNCH_MODE === "false" &&
    process.env.PUNDIT_PUBLICATION_ENABLED === "true" &&
    process.env.PUNDIT_MODEL_STUB !== "true"
  );
}

function sameSet(actual: string[], expected: string[]) {
  return (
    actual.length === expected.length &&
    new Set(actual).size === expected.length &&
    actual.every((item) => expected.includes(item))
  );
}

/** Read-only verification shared by the listening handoff and final release. */
export async function verifyStagedEditions(
  dropId: string,
  revision: string,
  parent: Pick<Parent, "coverage_date" | "review_pack_id">,
  ids: string[],
) {
  if (!ids.length || ids.length > 6 || new Set(ids).size !== ids.length)
    throw new Error("Expected distinct staged editions.");
  const [entities, voices, editions] = await Promise.all([
    checkSealedMatch(dropId, parent.review_pack_id, parent.coverage_date, true),
    readClearedVoices(),
    Promise.all(ids.map(readProductionRecord)),
  ]);
  await assertCurrentOriginality(editions.map(({ stored }) => stored.display_script));
  for (const { candidate, stored, editorialPassed } of editions) {
    const metrics = stored.audio_quality?.metrics;
    if (
      !editorialPassed ||
      stored.status !== "approved" ||
      stored.drop_id !== dropId ||
      stored.editorial_revision !== revision ||
      candidate.specVersion !== getPunditSpec(candidate.punditId).version ||
      !metrics ||
      !evaluateAudioQuality(metrics, candidate.punditId).passed ||
      !stored.transcript?.trim() ||
      !fidelityNumbers(stored.transcript, stored.display_script) ||
      !matchesPronunciation(
        usedProperNames(entities, stored.display_script),
        stored.transcript,
        metrics,
      ) ||
      !spokenIdentity(stored.spoken_script, stored.display_script) ||
      !tagsAllowlisted(stored.spoken_script) ||
      !voices.some(
        (v) =>
          v.id === stored.voice_candidate_id &&
          v.pundit_id === candidate.punditId &&
          v.provider_voice_ref === stored.tts_voice_id,
      )
    )
      throw new Error("Edition no longer meets production requirements.");
    await assertNarrationPersonality(candidate.punditId, candidate.personalityBaseline);
  }
  const promise = await runDropPromiseChecks({
    dropId,
    revision,
    coverageDate: parent.coverage_date,
    reviewedIds: ids,
  });
  if (
    !promise.passed ||
    !sameSet(
      promise.publishing,
      editions.map((e) => e.candidate.punditId),
    )
  )
    throw new Error("Staged editions could not be verified.");
  return promise;
}

/** This path can only inspect staged takes. It cannot commission a writer,
 * synthesise audio, create a review or lift a quarantine. The database binds
 * the human decisions again under the parent lock at the point of release. */
export async function publishReviewedDrop(input: z.infer<typeof publicationRequest>) {
  if (!publicationEnabled()) throw new Error("Publication is disabled.");
  const { dropId, revision, reviewIds } = publicationRequest.parse(input);
  const [parents, reviews] = await Promise.all([
    serviceRest<Parent[]>(
      `daily_drops?id=eq.${dropId}&select=status,coverage_date,editorial_revision,publication_requested,review_pack_id`,
    ),
    serviceRest<{ variant_id: string }[]>(
      `audio_reviews?id=in.(${reviewIds.join(",")})&reviewed_revision=eq.${revision}&approved=is.true&reviewer_panel=eq.founder&publication_authorized_at=not.is.null&select=variant_id`,
    ),
  ]);
  const parent = parents[0];
  const ids = reviews.map((r) => z.uuid().parse(r.variant_id));
  if (
    !parent?.publication_requested ||
    parent.editorial_revision !== revision ||
    !parent.review_pack_id ||
    !["approved", "published"].includes(parent.status) ||
    new Set(ids).size !== reviewIds.length
  )
    throw new Error("Missing reviewed editions or mismatched revision.");

  // A lost response can be retried with exactly the same decisions. It must
  // never add a second edition or reopen an already published day.
  if (parent.status !== "published") {
    await verifyStagedEditions(dropId, revision, parent, ids);
  }

  const result = decision.parse(
    await serviceRpc("publish_reviewed_drop", {
      target_drop_id: dropId,
      target_revision: revision,
      target_review_ids: reviewIds,
    }),
  );
  if (
    result.dropId !== dropId ||
    result.revision !== revision ||
    result.variantCount !== ids.length ||
    !sameSet(result.variantIds, ids)
  )
    throw new Error("Unexpected publication decision.");

  const [saved] = await serviceRest<
    {
      published_at: string;
      pundit_variants: { id: string; published_at: string; editorial_revision: string }[];
    }[]
  >(
    `daily_drops?id=eq.${dropId}&editorial_revision=eq.${revision}&status=eq.published&select=published_at,pundit_variants!inner(id,published_at,editorial_revision)&pundit_variants.status=eq.published`,
  );
  const instant = Date.parse(result.verifiedAt);
  if (
    !saved ||
    Date.parse(saved.published_at) !== instant ||
    !sameSet(
      saved.pundit_variants.map((v) => v.id),
      ids,
    ) ||
    !saved.pundit_variants.every(
      (v) => v.editorial_revision === revision && Date.parse(v.published_at) === instant,
    )
  )
    throw new Error("Publication readback incomplete. Reconcile this exact request.");
  return { published: true as const, dropId, revision, variantCount: ids.length };
}
