import { addCalendarDays, londonDayBounds, londonLocalTime } from "@/lib/london-date";
import { PREMIER_LEAGUE, PREMIER_LEAGUE_ID } from "@/lib/premier-league";
import { showBlocker } from "./show-eligibility";
import { serviceRest, serviceRpc } from "./service-rest.server";

export type RunMode = "full_rehearsal" | "publication";

type EditorialRunRow = {
  id: string;
  status: string;
};

function assertCoverageDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Coverage date must be YYYY-MM-DD.");
  return value;
}

export async function claimRun(input: {
  coverageDate: string;
  mode: RunMode;
  requestId?: string | null;
}) {
  const key = `pundit-v1:${input.coverageDate}:${input.mode}`;
  const rows = await serviceRpc<EditorialRunRow[]>("claim_editorial_run", {
    target_key: key,
    target_coverage_date: input.coverageDate,
    target_mode: input.mode,
    target_harness_version: "pundit-v1",
    target_request_id: input.requestId ?? null,
  });
  return rows[0] ?? null;
}

export async function selectFeatureMatch(coverageDate: string, requireConfirmation = true) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const bounds = londonDayBounds(coverageDate);
  const { data, error } = await supabaseAdmin
    .from("matches")
    .select(
      "id,status,league_id,kickoff_at,home_team_id,away_team_id,home_score,away_score,importance_score,context:match_context(feeds_agree),events:match_events(type,team_id)",
    )
    // The Premier League only. Without this the day's most important match
    // anywhere won, and the 2026-08-31 show was Barcelona v Rayo Vallecano on
    // a day a Premier League match was also played. A day without a finished
    // Premier League match now fails here, before any paid step runs.
    .eq("league_id", PREMIER_LEAGUE_ID)
    .eq("status", "finished")
    .not("home_score", "is", null)
    .not("away_score", "is", null)
    .gte("kickoff_at", bounds.start.toISOString())
    .lt("kickoff_at", bounds.end.toISOString())
    .order("importance_score", { ascending: false, nullsFirst: false })
    .order("kickoff_at")
    .order("id")
    .limit(20)
    .abortSignal(AbortSignal.timeout(10_000));
  if (error) throw new Error(error.message);
  const candidates = data ?? [];
  if (!candidates.length) {
    throw new Error(`No finished ${PREMIER_LEAGUE.name} match is available for ${coverageDate}.`);
  }
  // One database snapshot, in rank order. A blank timeline or disputed
  // result must not suppress another match that is ready for this morning.
  const selected = candidates.find(
    (match) => !showBlocker(match, coverageDate, requireConfirmation),
  );
  if (!selected) throw new Error("No candidate has an eligible timeline and score cross-check.");
  return selected.id;
}

export async function finishRun(input: {
  runId: string;
  status: "passed" | "quarantined" | "failed";
  matchId?: string;
  promiseChecks?: unknown;
  failure?: string;
}) {
  await serviceRest<null>(`editorial_runs?id=eq.${encodeURIComponent(input.runId)}`, {
    method: "PATCH",
    prefer: "return=minimal",
    body: {
      status: input.status,
      match_id: input.matchId,
      promise_checks: input.promiseChecks ?? {},
      failure: input.failure ?? null,
      finished_at: new Date().toISOString(),
    },
  });
}

export async function recordRehearsal(input: {
  runId: string;
  coverageDate: string;
  dropId?: string;
  successfulVariants: number;
  promiseChecks: unknown;
  passed: boolean;
}) {
  const deadline = londonLocalTime(addCalendarDays(input.coverageDate, 1), 6, 45);
  await serviceRest<null>("rehearsal_runs?on_conflict=coverage_date", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: {
      editorial_run_id: input.runId,
      coverage_date: input.coverageDate,
      drop_id: input.dropId,
      successful_variants: input.successfulVariants,
      deadline_at: deadline.toISOString(),
      completed_at: new Date().toISOString(),
      promise_checks: input.promiseChecks,
      passed: input.passed && Date.now() <= deadline.getTime(),
    },
  });
}

export async function runDailyPunditPipeline(input: {
  coverageDate: string;
  mode: RunMode;
  requestId?: string | null;
}) {
  const coverageDate = assertCoverageDate(input.coverageDate);
  const run = await claimRun({ ...input, coverageDate });
  if (!run) return { skipped: true, reason: "An idempotent run is already active or passed." };

  let matchId: string | undefined;
  try {
    matchId = await selectFeatureMatch(coverageDate, input.mode === "publication");
    // Loaded lazily: the rehearsal module pulls in sharp and ffmpeg, which the
    // Workflow step bundle must never import at module scope.
    const { runPrivatePunditRehearsal } = await import("./pundit-rehearsal.server");
    const result = await runPrivatePunditRehearsal(matchId, {
      includeAudio: true,
      requireConfirmation: input.mode === "publication",
    });
    const successfulVariants = result.variants.filter(
      (variant) => variant.production?.passed === true,
    ).length;
    const passed = result.status === "approved" && result.promise?.passed === true;
    if (!passed) {
      await finishRun({
        runId: run.id,
        status: "quarantined",
        matchId,
        promiseChecks: result.promise,
        failure: "Six-variant promise checks failed.",
      });
      if (input.mode === "full_rehearsal") {
        await recordRehearsal({
          runId: run.id,
          coverageDate,
          dropId: result.dropId,
          successfulVariants,
          promiseChecks: result.promise,
          passed: false,
        });
      }
      return { ...result, published: false };
    }

    let publication: unknown = null;
    if (input.mode === "publication") {
      publication = await serviceRpc("publish_daily_drop", { target_drop_id: result.dropId });
    }
    await finishRun({
      runId: run.id,
      status: "passed",
      matchId,
      promiseChecks: result.promise,
    });
    if (input.mode === "full_rehearsal") {
      await recordRehearsal({
        runId: run.id,
        coverageDate,
        dropId: result.dropId,
        successfulVariants,
        promiseChecks: result.promise,
        passed: true,
      });
    }
    return { ...result, published: input.mode === "publication", publication };
  } catch (error) {
    const failure = error instanceof Error ? error.message : String(error);
    await finishRun({ runId: run.id, status: "failed", matchId, failure });
    if (input.mode === "full_rehearsal") {
      await recordRehearsal({
        runId: run.id,
        coverageDate,
        successfulVariants: 0,
        promiseChecks: { passed: false, failure },
        passed: false,
      });
    }
    throw error;
  }
}
