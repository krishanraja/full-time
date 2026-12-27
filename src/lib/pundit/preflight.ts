/** What has to be true before a run is worth paying for.
 *
 *  Every fault this pipeline has hit was discovered by paying for a full
 *  six-pundit run and reading the wreckage: a flag left off, a voice reference
 *  never configured, a release gate that fails closed, a coverage date already
 *  taken. Each of those is knowable in advance and none of them cost anything
 *  to check.
 *
 *  This module is the pure half, so the reasoning is testable without a
 *  database or a live environment. */

export type PreflightReadings = {
  /** Whether each required setting is present. Names only: a value never
   *  leaves the server, and presence is the whole question. */
  configured: Record<string, boolean>;
  coverageDate: string;
  mode: "publication" | "full_rehearsal";
  models: { valid: boolean; budgetValid?: boolean; keys: string[] };
  privateRehearsalsEnabled: boolean;
  prelaunchMode: boolean;
  publicationEnabled: boolean;
  modelStub: boolean;
  release: {
    publicLaunchEnabled: boolean;
    gatesVerifiedAt: string | null;
    snapshotBacked: boolean;
  };
  /** A configured identifier alone cannot establish permission or listening review. */
  privateStorageVerified: boolean;
  punditsWithSelectedVoice: string[];
  punditsWithConfiguredVoice: string[];
  /** Every pack already attached to this day must refer to the proposed match. */
  existingDrop: {
    id: string;
    status: string;
    publishedAt: string | null;
    publicationRequested: boolean;
    matchIds: string[];
  } | null;
  /** Whether the match this run would cover has the material a pack is built
   *  from: the requested match, or the one the daily selection picks. */
  match: {
    id: string;
    found: boolean;
    finished: boolean;
    events: number;
    hasStats: boolean;
    confirmed?: boolean;
  } | null;
  /** Why the daily selection found no match, in its own words. The daily run
   *  makes the same selection first and stops there. */
  selectionFailure: string | null;
};

export type PreflightReport = PreflightReadings & {
  /** Ready covers every requested voice. A public night can start with fewer
   * once PUBLIC_NIGHT_MIN_VOICES is below six. */
  ready: boolean;
  canStart: boolean;
  requestedPundits: readonly string[];
  blockers: string[];
  warnings: string[];
};

const REQUIRED_SETTINGS = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "ELEVENLABS_API_KEY",
  "CRON_SECRET",
] as const;

/** The fewest approved voices a public night may start with. Krish decided on
 *  27 December 2026 that one is enough. It stays at six until the live database
 *  agrees: today it refuses a public draft with fewer shows, after the writing
 *  is paid for. Lower it to one, with the one test that pins it, only once both
 *  waiting migrations are applied. The first lets such a night be saved, and
 *  the second lets it be released or retired:
 *  20261227120000_public_draft_one_to_six_shows.sql and
 *  20261227121500_release_one_to_six_shows.sql. */
export const PUBLIC_NIGHT_MIN_VOICES = 6;

export function draftBlocker(drop: PreflightReadings["existingDrop"], matchId?: string) {
  if (!drop) return null;
  if (drop.status === "published" || drop.publishedAt !== null)
    return "A published drop already covers this date and cannot be replaced.";
  if (drop.publicationRequested && ["approved", "narration_review"].includes(drop.status))
    return "A production is in recording or listening review. Check its existing receipt.";
  if (matchId && drop.matchIds.some((id) => id !== matchId))
    return "The draft for this date contains another match. Reconcile the original fixture first.";
  return null;
}

export function assessPreflight(
  readings: PreflightReadings,
  pundits: readonly string[],
  minimumVoices = PUBLIC_NIGHT_MIN_VOICES,
): PreflightReport {
  const blockers: string[] = [];
  const warnings: string[] = [];

  if (readings.models.budgetValid === false) blockers.push("Invalid model spend ceiling.");
  if (!readings.models.valid) blockers.push("Invalid writer or judge setting.");
  for (const name of [...REQUIRED_SETTINGS, ...readings.models.keys]) {
    if (!readings.configured[name]) blockers.push(`${name} is not configured.`);
  }

  if (!readings.privateStorageVerified)
    blockers.push("Private review storage could not be verified.");
  const publishing = readings.mode === "publication";
  if (publishing) {
    if (readings.prelaunchMode || !readings.publicationEnabled)
      blockers.push(
        "Publication requires PRELAUNCH_MODE=false and PUNDIT_PUBLICATION_ENABLED=true.",
      );
  } else {
    warnings.push("This is a private rehearsal. It never publishes.");
    if (!readings.privateRehearsalsEnabled) blockers.push("Private rehearsals are disabled.");
  }
  if (readings.modelStub)
    blockers.push("PUNDIT_MODEL_STUB only permits placeholder text. Recording is disabled.");

  if (publishing) {
    if (!readings.release.publicLaunchEnabled || !readings.release.gatesVerifiedAt) {
      blockers.push("Public launch is fail-closed in release_state.");
    } else if (!readings.release.snapshotBacked) {
      blockers.push("Release state is not backed by a passing immutable gate snapshot.");
    }
  }

  const conflict = draftBlocker(readings.existingDrop, readings.match?.id);
  if (conflict) blockers.push(conflict);
  else if (readings.existingDrop)
    warnings.push(
      `A ${readings.existingDrop.status} draft already covers this date. Check the prior receipt.`,
    );

  const match = readings.match;
  if (match) {
    if (!match.found) blockers.push(`Match ${match.id} is not in the database.`);
    else {
      if (readings.selectionFailure && match.finished && match.events)
        blockers.push(readings.selectionFailure);
      if (!match.finished) blockers.push(`Match ${match.id} has not finished.`);
      if (!match.events) blockers.push(`Match ${match.id} has no events to build a pack from.`);
      if (!publishing && match.confirmed === false && !readings.selectionFailure)
        warnings.push("The score has no independent confirmation. Keep this rehearsal private.");
      if (!match.hasStats) warnings.push(`Match ${match.id} has no statistics row.`);
    }
  } else {
    blockers.push(readings.selectionFailure ?? "No match was selected for this date.");
  }

  const voiced = new Set(readings.punditsWithSelectedVoice);
  const voiceless = pundits.filter((pundit) => !voiced.has(pundit));
  const approved = pundits.length - voiceless.length;
  if (publishing && approved < minimumVoices)
    blockers.push(
      `A public night needs at least ${minimumVoices} approved AI Pundit ${minimumVoices === 1 ? "voice" : "voices"}, and ${approved} ${approved === 1 ? "is" : "are"} approved.`,
    );
  const canStart =
    blockers.length === 0 &&
    (voiceless.length === 0 || publishing) &&
    voiceless.length < pundits.length;
  if (!pundits.length) blockers.push("No AI Pundit was requested.");
  if (voiceless.length) {
    blockers.push(
      `No licensed and reviewed voice is selected for ${voiceless.join(", ")}. Check the rights record and full audition for each requested AI Pundit.`,
    );
    if (canStart) warnings.push("Only a subset of the daily editions can reach review.");
  }
  return {
    ...readings,
    requestedPundits: pundits,
    ready: blockers.length === 0,
    canStart,
    blockers,
    warnings,
  };
}
