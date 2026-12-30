import {
  evaluateAudioQuality,
  MIN_DYNAMIC_RANGE_DB,
  type AudioQualityMetrics,
} from "./audio-quality";
import { masterNarrationAudio } from "./audio-mastering.server";
import { assertPrivateStaging, storeVariantAssets } from "./asset-storage.server";
import {
  countVerifiedProperNames,
  loadPronunciationPlan,
  matchesPronunciation,
  missedProperNames,
} from "./pronunciation.server";
import { assertCurrentOriginality } from "./research-originality.server";
import { renderPunditShareCard } from "./share-card.server";
import { serviceRest } from "./service-rest.server";
import type { GeneratedPunditVariant } from "./pundit-generator.server";
import { fidelityNumbers, spokenIdentity } from "@/lib/api/narration.server";
import { assertNarrationPersonality, canonicalPersonalityJson } from "./personality/registry";
import { checkSealedMatch, readProductionRecord } from "./variant-rehydrate.server";
import { getPunditSpec } from "./specs";
import type { PunditVariantCandidate } from "./types";

function repeatedTranscriptPhrase(transcript: string, script: string) {
  const words = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter(Boolean);
  const counts = (tokens: string[]) => {
    const result = new Map<string, number>();
    for (let index = 0; index <= tokens.length - 6; index++) {
      const phrase = tokens.slice(index, index + 6).join(" ");
      result.set(phrase, (result.get(phrase) ?? 0) + 1);
    }
    return result;
  };
  const transcriptCounts = counts(words(transcript));
  const scriptCounts = counts(words(script));
  return [...transcriptCounts].some(
    ([phrase, count]) => count > 1 && count > (scriptCounts.get(phrase) ?? 0),
  );
}

function sameScript(a: PunditVariantCandidate, b: PunditVariantCandidate) {
  const fields = (value: PunditVariantCandidate) =>
    canonicalPersonalityJson(
      JSON.parse(
        JSON.stringify([
          value.punditId,
          value.specVersion,
          value.personalityBaseline,
          value.thesis,
          value.outline,
          value.displayScript,
          value.performancePlan,
        ]),
      ),
    );
  return fields(a) === fields(b);
}

export async function producePunditVariant(input: {
  dropId: string;
  coverageDate: string;
  variantId: string;
  revision?: string;
  generated: GeneratedPunditVariant;
  entities: readonly string[];
  maxNarrationTakes?: number;
}) {
  const {
    candidate,
    stored: prior,
    parent,
    editorialPassed,
  } = await readProductionRecord(input.variantId);
  const refuse = (failure: string) =>
    ({ punditId: candidate.punditId, passed: false, failures: [failure] }) as const;
  if (
    prior.drop_id !== input.dropId ||
    parent.coverage_date !== input.coverageDate ||
    input.generated.status !== "approved" ||
    !sameScript(input.generated.candidate, candidate)
  )
    return refuse("Production request differs from the stored script.");
  const existing =
    prior.audio_url &&
    prior.audio_storage_path &&
    prior.share_image_url &&
    prior.share_storage_path &&
    prior.script_identity_verified &&
    (prior.pronunciation_rate ?? 0) >= 0.99 &&
    prior.audio_quality?.passed === true
      ? ({
          punditId: candidate.punditId,
          passed: true,
          reused: true,
          assets: {
            audioUrl: prior.audio_url,
            audioPath: prior.audio_storage_path,
            shareImageUrl: prior.share_image_url,
            sharePath: prior.share_storage_path,
          },
        } as const)
      : null;
  if (prior.status === "published" || parent.status === "published")
    return parent.status === "published" && prior.status === "published" && existing
      ? existing
      : refuse("Published editions cannot be reproduced.");
  if (
    !input.revision ||
    input.revision !== prior.editorial_revision ||
    parent.editorial_revision !== input.revision ||
    !parent.review_pack_id ||
    !editorialPassed ||
    prior.status !== "approved" ||
    !["narration_review", "approved"].includes(parent.status) ||
    getPunditSpec(candidate.punditId).version !== candidate.specVersion
  )
    return refuse("The current script revision requires editorial review.");

  const token = crypto.randomUUID();
  const path = `pundit_variants?id=eq.${encodeURIComponent(input.variantId)}&editorial_revision=eq.${encodeURIComponent(input.revision)}&status=eq.approved&audio_url=is.null&select=id`;
  const update = async (condition: string, body: Record<string, unknown>) => {
    const rows = await serviceRest<{ id: string }[]>(`${path}&production_token=${condition}`, {
      method: "PATCH",
      prefer: "return=representation",
      body,
    });
    return rows.length === 1 && rows[0].id === input.variantId;
  };
  let reserved = false;
  const quarantine = async (failure: string, detail?: unknown) => {
    if (reserved)
      await update("eq." + token, {
        status: "quarantined",
        audio_quality: { passed: false, failures: [failure], detail: detail ?? null },
        audio_quality_verified_at: new Date().toISOString(),
      });
  };

  try {
    await assertNarrationPersonality(candidate.punditId, candidate.personalityBaseline);
    await assertCurrentOriginality([candidate.displayScript]);
    const entities = await checkSealedMatch(
      input.dropId,
      parent.review_pack_id,
      input.coverageDate,
      parent.publication_requested,
    );
    const pronunciation = await loadPronunciationPlan({
      punditId: candidate.punditId,
      displayScript: candidate.displayScript,
      entities,
    });
    if (existing) {
      return prior.audio_quality?.revision === input.revision &&
        prior.voice_candidate_id === pronunciation.voiceCandidateId &&
        prior.tts_voice_id === pronunciation.providerVoiceRef &&
        prior.transcript?.trim() &&
        prior.audio_quality.metrics &&
        evaluateAudioQuality(prior.audio_quality.metrics, candidate.punditId).passed &&
        fidelityNumbers(prior.transcript, prior.display_script) &&
        matchesPronunciation(
          pronunciation.mentions,
          prior.transcript,
          prior.audio_quality.metrics,
        ) &&
        spokenIdentity(prior.spoken_script, prior.display_script)
        ? existing
        : refuse("The saved recording needs fresh review.");
    }
    if (parent.status !== "narration_review" || prior.production_token || prior.audio_url)
      return refuse("Recording already started or pending review.");
    await assertPrivateStaging();
    reserved = await update("is.null", { production_token: token });
    if (!reserved) return refuse("The script changed or another recording is in progress.");

    const { narrate } = await import("@/lib/api/narration.server");
    const narration = await narrate(
      candidate.displayScript,
      candidate.outline.portable_line,
      `${candidate.punditId}:${input.dropId}`,
      pronunciation.usedEntities,
      {
        punditId: candidate.punditId,
        personalityBaseline: candidate.personalityBaseline,
        performancePlan: candidate.performancePlan,
        maxTakes: input.maxNarrationTakes,
        voiceId: pronunciation.providerVoiceRef,
        pronunciationDictionaryLocators: pronunciation.locators,
      },
    );
    const mastered = await masterNarrationAudio({
      audio: narration.audio,
      script: candidate.displayScript,
    });
    const properNamesVerified = countVerifiedProperNames(
      pronunciation.mentions,
      narration.fidelity.transcript,
    );
    const metrics: AudioQualityMetrics = {
      ...mastered.metrics,
      properNamesVerified,
      properNamesTotal: pronunciation.properNamesTotal,
      transcriptVerified: narration.fidelity.wer <= 0.05,
      numbersVerified: narration.fidelity.numbers,
      performanceProfileVerified: pronunciation.performanceProfileVerified,
      clippedWords: narration.fidelity.wer > 0.03 || !pronunciation.performanceChecks.clipping,
      repeatedPhrases: repeatedTranscriptPhrase(
        narration.fidelity.transcript,
        candidate.displayScript,
      ),
      misplacedEmphasis: !pronunciation.performanceChecks.emphasis,
      // The same threshold as the gate, and it has to stay the same one.
      // Two independent copies of "< 3" is why the 2026-09-20 refusal read
      // as two separate sentences - "range is too narrow" and "delivery is
      // systematically monotone" - for one measurement failing one test.
      monotone: mastered.metrics.dynamicRangeDb < MIN_DYNAMIC_RANGE_DB,
      overactedPunchlines: !pronunciation.performanceChecks.punchlineTiming,
      synthesisArtifacts:
        narration.fidelity.wer > 0.05 || !pronunciation.performanceChecks.synthesisArtifacts,
    };
    const missedNames = missedProperNames(pronunciation.mentions, narration.fidelity.transcript);
    const quality = evaluateAudioQuality(metrics, candidate.punditId);
    const identityVerified = spokenIdentity(narration.spokenScript, candidate.displayScript);
    if (!identityVerified)
      quality.failures.push("Spoken and display scripts are not semantically identical.");
    if (!identityVerified || !quality.passed) {
      await quarantine(quality.failures.join(" "), {
        metrics,
        mastering: mastered.mastering,
        // A refused recording is not kept, so keep what was heard in it.
        missedNames,
        transcript: narration.fidelity.transcript,
      });
      return {
        punditId: candidate.punditId,
        passed: false,
        failures: quality.failures,
        missedNames,
      } as const;
    }

    const shareImage = await renderPunditShareCard({
      punditId: candidate.punditId,
      title: candidate.thesis.headline,
      portableLine: candidate.outline.portable_line,
      coverageDate: input.coverageDate,
    });
    const assets = await storeVariantAssets({
      dropId: input.dropId,
      punditId: candidate.punditId,
      audio: mastered.audio,
      shareImage,
    });
    const verifiedAt = new Date().toISOString();
    const saved = await update("eq." + token, {
      voice_candidate_id: pronunciation.voiceCandidateId,
      spoken_script: narration.spokenScript,
      audio_url: assets.audioUrl,
      audio_bytes: mastered.audio.byteLength,
      audio_duration_sec: Math.max(1, Math.round(mastered.metrics.durationSec)),
      audio_storage_path: assets.audioPath,
      share_image_url: assets.shareImageUrl,
      share_storage_path: assets.sharePath,
      transcript: narration.fidelity.transcript,
      script_identity_verified: true,
      audio_quality: {
        revision: input.revision,
        shareBytes: shareImage.byteLength,
        passed: true,
        failures: [],
        lexiconMisses: pronunciation.lexiconMisses,
        metrics,
        mastering: mastered.mastering,
        fidelityWer: narration.fidelity.wer,
        ttsSegments: narration.ttsSegments,
      },
      audio_quality_verified_at: verifiedAt,
      pronunciation_rate: quality.pronunciationRate,
      tts_model: narration.ttsModel,
      tts_voice_id: narration.ttsVoiceId,
      tts_seed: narration.ttsSeed,
      status: "approved",
    });
    if (!saved) return refuse("A later editorial revision superseded this recording.");
    return { punditId: candidate.punditId, passed: true, assets, metrics } as const;
  } catch (error) {
    const failure = error instanceof Error ? error.message : String(error);
    await quarantine(failure);
    return { punditId: candidate.punditId, passed: false, failures: [failure] } as const;
  }
}
