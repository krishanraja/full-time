import { serviceRest } from "./service-rest.server";
import { PUNDIT_IDS, type PunditId } from "./types";

export const voiceReviewFields =
  "id,pundit_id,status,provider,provider_voice_ref,rights_basis,commercial_use_approved,rights_confirmed_at,founder_approved,approved_at,full_length_sample_url,blind_metrics";

export type VoiceReview = {
  id: string;
  pundit_id: PunditId;
  status: string;
  provider: string;
  provider_voice_ref: string;
  rights_basis: string | null;
  commercial_use_approved: boolean;
  rights_confirmed_at: string | null;
  founder_approved: boolean;
  approved_at: string | null;
  full_length_sample_url: string | null;
  blind_metrics: Record<string, unknown>;
};

const recorded = (when: string | null) => Boolean(when && Date.parse(when) <= Date.now());

/** The old launch override remains in the historical record. It did not
 * review a new voice, a new full-length sample or a particular recording. */
export function hasVoiceRights(voice: VoiceReview) {
  return (
    voice.provider === "elevenlabs" &&
    Boolean(voice.provider_voice_ref?.trim()) &&
    Boolean(voice.full_length_sample_url?.trim()) &&
    Boolean(voice.rights_basis?.trim()) &&
    !/founder attested on 2026-09-04/i.test(voice.rights_basis ?? "") &&
    voice.commercial_use_approved === true &&
    recorded(voice.rights_confirmed_at)
  );
}

export function voiceChecks(voice: VoiceReview) {
  return {
    fullLengthPerformance: voice.blind_metrics?.performanceProfileVerified === true,
    clipping: voice.blind_metrics?.clippingVerified === true,
    emphasis: voice.blind_metrics?.emphasisVerified === true,
    punchlineTiming: voice.blind_metrics?.punchlineTimingVerified === true,
    synthesisArtifacts: voice.blind_metrics?.synthesisArtifactsVerified === true,
  };
}

export function clearedVoices(voices: VoiceReview[]) {
  const selected = voices.filter((voice) => voice.status === "selected");
  return selected.filter(
    (voice) =>
      PUNDIT_IDS.includes(voice.pundit_id) &&
      hasVoiceRights(voice) &&
      voice.founder_approved === true &&
      recorded(voice.approved_at) &&
      voice.blind_metrics?.attestation !== "founder_override_2026-09-04" &&
      Object.values(voiceChecks(voice)).every(Boolean) &&
      selected.filter(
        (other) =>
          other.pundit_id === voice.pundit_id ||
          (other.provider === voice.provider &&
            other.provider_voice_ref?.trim() === voice.provider_voice_ref.trim()),
      ).length === 1,
  );
}

export async function readClearedVoices() {
  return clearedVoices(
    await serviceRest<VoiceReview[]>(
      `voice_candidates?status=eq.selected&select=${voiceReviewFields}`,
    ),
  );
}
