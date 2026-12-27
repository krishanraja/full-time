import { editorialMode } from "@/lib/api/editorial-request";
import { modelRequirements } from "./model-selection.server";
import { assertPrivateStaging } from "./asset-storage.server";
import { readClearedVoices } from "./voice-clearance.server";
import { EditorialInputError, showBlocker, type ShowMatch } from "./show-eligibility";
import { selectFeatureMatch } from "./daily-orchestrator.server";
import { getPunditSpec } from "./specs";
import { serviceRest } from "./service-rest.server";
import {
  assessPreflight,
  draftBlocker,
  type PreflightReadings,
  type PreflightReport,
} from "./preflight";
import { PUNDIT_IDS, type PunditId } from "./types";

type ReleaseRow = {
  status: string;
  public_launch_enabled: boolean | null;
  gates_verified_at: string | null;
  verified_revision: string | null;
  gate_snapshot_hash: string | null;
};
type GateRunRow = { passed: boolean; snapshot: { passed?: boolean } | null };
async function readDraft(day: string): Promise<PreflightReadings["existingDrop"]> {
  const [row] = await serviceRest<
    {
      id: string;
      status: string;
      published_at: string | null;
      publication_requested: boolean;
      packs: { match_id: string }[];
    }[]
  >(
    `daily_drops?coverage_date=eq.${encodeURIComponent(day)}&select=id,status,published_at,publication_requested,packs:evidence_packs!evidence_packs_drop_id_fkey(match_id)&limit=1`,
  );
  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    publishedAt: row.published_at,
    publicationRequested: row.publication_requested,
    matchIds: [...new Set(row.packs.map((pack) => pack.match_id))],
  };
}

export async function requireWritingSlot(day: string, matchId: string) {
  const conflict = draftBlocker(await readDraft(day), matchId);
  if (conflict) throw new EditorialInputError(conflict);
}

type MatchRow = ShowMatch & { stats: { match_id: string } | null };

const isSet = (name: string) => Boolean(process.env[name]?.trim());

/** Checks the release snapshot, configuration and available evidence
 *  before a run spends anything. */
type RunRequest = {
  coverageDate: string;
  matchId?: string;
  punditIds?: readonly PunditId[];
  maxAttempts?: number;
};

export async function evaluatePreflight(
  input: RunRequest,
  queuedMode?: PreflightReadings["mode"],
): Promise<PreflightReport> {
  const prelaunchMode = process.env.PRELAUNCH_MODE !== "false";
  const mode = queuedMode ?? editorialMode(input, prelaunchMode);
  const publication = mode === "publication";
  const models = modelRequirements();
  const configured: Record<string, boolean> = {};
  for (const name of [
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    ...models.keys,
    "ELEVENLABS_API_KEY",
    "CRON_SECRET",
    "API_FOOTBALL_KEY",
  ]) {
    configured[name] = isSet(name);
  }
  const punditsWithConfiguredVoice: string[] = [];
  for (const punditId of PUNDIT_IDS) {
    const key = getPunditSpec(punditId).voiceEnvKey;
    const present = isSet(key) || (punditId === "zen" && isSet("ELEVENLABS_VOICE_ID"));
    configured[key] = isSet(key);
    if (present) punditsWithConfiguredVoice.push(punditId);
  }

  const [release, voices, existingDrop, privateStorageVerified] = await Promise.all([
    serviceRest<ReleaseRow[]>(
      "release_state?singleton=eq.true&select=status,public_launch_enabled,gates_verified_at,verified_revision,gate_snapshot_hash",
    ),
    readClearedVoices(),
    readDraft(input.coverageDate),
    assertPrivateStaging().then(
      () => true,
      () => false,
    ),
  ]);
  const releaseRow = release[0];

  let snapshotBacked = false;
  if (releaseRow?.verified_revision && releaseRow.gate_snapshot_hash) {
    const runs = await serviceRest<GateRunRow[]>(
      `release_gate_runs?revision=eq.${encodeURIComponent(releaseRow.verified_revision)}&snapshot_hash=eq.${encodeURIComponent(releaseRow.gate_snapshot_hash)}&passed=is.true&select=passed,snapshot&limit=1`,
    );
    snapshotBacked = runs[0]?.passed === true && runs[0].snapshot?.passed === true;
  }

  // The daily run picks its match before anything else, and a day without one
  // stops there, so the same pick is made here.
  let matchId = input.matchId;
  let selectionFailure: string | null = null;
  if (!matchId) {
    try {
      matchId = await selectFeatureMatch(input.coverageDate, publication);
    } catch (error: unknown) {
      selectionFailure = error instanceof Error ? error.message : String(error);
    }
  }

  let match: PreflightReadings["match"] = null;
  if (matchId) {
    const id = encodeURIComponent(matchId);
    const [row] = await serviceRest<MatchRow[]>(
      `matches?id=eq.${id}&select=id,status,league_id,kickoff_at,home_team_id,away_team_id,home_score,away_score,context:match_context(feeds_agree),events:match_events(type,team_id),stats:match_stats(match_id)&limit=1`,
    );
    if (row) selectionFailure = showBlocker(row, input.coverageDate, publication);
    match = {
      id: matchId,
      found: Boolean(row),
      finished: row?.status === "finished",
      events: row?.events.length ?? 0,
      hasStats: Boolean(row?.stats),
      confirmed: row?.context?.feeds_agree === true,
    };
  }

  const readings: PreflightReadings = {
    configured,
    coverageDate: input.coverageDate,
    models,
    mode,
    prelaunchMode,
    privateRehearsalsEnabled: process.env.ENABLE_PRIVATE_REHEARSALS === "true",
    publicationEnabled: process.env.PUNDIT_PUBLICATION_ENABLED === "true",
    modelStub: process.env.PUNDIT_MODEL_STUB === "true",
    release: {
      publicLaunchEnabled:
        releaseRow?.status === "live" && releaseRow.public_launch_enabled === true,
      gatesVerifiedAt:
        releaseRow?.gates_verified_at && Date.parse(releaseRow.gates_verified_at) <= Date.now()
          ? releaseRow.gates_verified_at
          : null,
      snapshotBacked,
    },
    punditsWithSelectedVoice: [...new Set(voices.map((voice) => voice.pundit_id))],
    privateStorageVerified,
    punditsWithConfiguredVoice,
    existingDrop,
    match,
    selectionFailure,
  };
  return assessPreflight(readings, input.punditIds ?? PUNDIT_IDS);
}

// Recheck the mode the worker actually claimed. A changed deployment must
// never turn a queued private run into a publication request or vice versa.
export async function requireRecordingPath(input: RunRequest, publication: boolean) {
  const report = await evaluatePreflight(input, publication ? "publication" : "full_rehearsal");
  if (!report.canStart) throw new EditorialInputError(report.blockers.join(" "));
  // Writing for a voice that cannot be recorded is money spent on nothing.
  const cleared = new Set(report.punditsWithSelectedVoice);
  return PUNDIT_IDS.filter((id) => report.requestedPundits.includes(id) && cleared.has(id));
}
