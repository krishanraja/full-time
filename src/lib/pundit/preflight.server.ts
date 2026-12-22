import { assertPrivateStaging } from "./asset-storage.server";
import { readClearedVoices } from "./voice-clearance.server";
import { showBlocker, type ShowMatch } from "./show-eligibility";
import { selectFeatureMatch } from "./daily-orchestrator.server";
import { getPunditSpec } from "./specs";
import { serviceRest } from "./service-rest.server";
import { assessPreflight, type PreflightReadings, type PreflightReport } from "./preflight";
import { PUNDIT_IDS } from "./types";

type ReleaseRow = {
  public_launch_enabled: boolean | null;
  gates_verified_at: string | null;
  verified_revision: string | null;
  gate_snapshot_hash: string | null;
};
type GateRunRow = { revision: string; snapshot_hash: string; passed: boolean };
type DropRow = { id: string; status: string };
type MatchRow = ShowMatch & { stats: { match_id: string } | null };

const isSet = (name: string) => Boolean(process.env[name]?.trim());

/** Reads the same conditions publish_daily_drop and the workflow will read,
 *  before a run spends anything. */
export async function evaluatePreflight(input: {
  coverageDate: string;
  matchId?: string;
}): Promise<PreflightReport> {
  const configured: Record<string, boolean> = {};
  for (const name of [
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "ANTHROPIC_API_KEY",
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

  const [release, voices, drops, privateStorageVerified] = await Promise.all([
    serviceRest<ReleaseRow[]>(
      "release_state?singleton=eq.true&select=public_launch_enabled,gates_verified_at,verified_revision,gate_snapshot_hash",
    ),
    readClearedVoices(),
    serviceRest<DropRow[]>(
      `daily_drops?coverage_date=eq.${encodeURIComponent(input.coverageDate)}&select=id,status&limit=1`,
    ),
    assertPrivateStaging().then(
      () => true,
      () => false,
    ),
  ]);
  const releaseRow = release[0];

  let snapshotBacked = false;
  if (releaseRow?.verified_revision && releaseRow.gate_snapshot_hash) {
    const runs = await serviceRest<GateRunRow[]>(
      `release_gate_runs?revision=eq.${encodeURIComponent(releaseRow.verified_revision)}&snapshot_hash=eq.${encodeURIComponent(releaseRow.gate_snapshot_hash)}&passed=is.true&select=revision,snapshot_hash,passed&limit=1`,
    );
    snapshotBacked = runs.length > 0;
  }

  // The daily run picks its match before anything else, and a day without one
  // stops there, so the same pick is made here.
  let matchId = input.matchId;
  let selectionFailure: string | null = null;
  if (!matchId) {
    try {
      matchId = await selectFeatureMatch(input.coverageDate);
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
    if (row) selectionFailure = showBlocker(row, input.coverageDate, true);
    match = {
      id: matchId,
      found: Boolean(row),
      finished: row?.status === "finished",
      events: row?.events.length ?? 0,
      hasStats: Boolean(row?.stats),
    };
  }

  const readings: PreflightReadings = {
    configured,
    prelaunchMode: process.env.PRELAUNCH_MODE !== "false",
    publicationEnabled: process.env.PUNDIT_PUBLICATION_ENABLED === "true",
    modelStub: process.env.PUNDIT_MODEL_STUB === "true",
    release: {
      publicLaunchEnabled: releaseRow?.public_launch_enabled === true,
      gatesVerifiedAt: releaseRow?.gates_verified_at ?? null,
      snapshotBacked,
    },
    punditsWithSelectedVoice: [...new Set(voices.map((voice) => voice.pundit_id))],
    privateStorageVerified,
    punditsWithConfiguredVoice,
    existingDrop: drops[0] ?? null,
    match,
    selectionFailure,
  };
  return assessPreflight(readings, PUNDIT_IDS);
}

/** Stop a recording run before the first writing call when no requested
 * voice can be used or privacy cannot be checked. Every actual take has
 * its own fresh checks. */
export async function requireRecordingPath(requested: readonly string[] = PUNDIT_IDS) {
  const [voices] = await Promise.all([readClearedVoices(), assertPrivateStaging()]);
  if (!voices.some((voice) => requested.includes(voice.pundit_id)))
    throw new Error("No requested voice has a complete rights and review record.");
}
