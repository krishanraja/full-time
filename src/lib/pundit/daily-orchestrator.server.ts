import { modelSpend, type ModelLedger } from "@/workflows/model-spend";
import { londonDayBounds } from "@/lib/london-date";
import { PREMIER_LEAGUE, PREMIER_LEAGUE_ID } from "@/lib/premier-league";
import { showBlocker } from "./show-eligibility";
import { serviceRpc } from "./service-rest.server";

export type RunMode = "full_rehearsal" | "publication";

type EditorialRunRow = {
  claim_token: string;
  id: string;
  status: string;
};

function assertCoverageDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Coverage date must be YYYY-MM-DD.");
  return value;
}

export async function claimRun(input: {
  coverageDate: string;
  mode: RunMode | "editorial";
  requestId?: string | null;
  recovery?: { dropId: string; scriptSha256: string };
}) {
  if (
    input.recovery &&
    (input.mode !== "editorial" ||
      !/^[a-f0-9-]{36}$/.test(input.recovery.dropId) ||
      !/^[a-f0-9]{64}$/.test(input.recovery.scriptSha256))
  )
    throw new Error("Invalid editorial recovery identity.");
  const key = input.recovery
    ? `approved-recovery:${input.recovery.dropId}:${input.recovery.scriptSha256}`
    : `pundit-v1:${input.coverageDate}:${input.mode}`;
  const rows = await serviceRpc<EditorialRunRow[]>("claim_editorial_run", {
    target_key: key,
    target_coverage_date: input.coverageDate,
    target_mode: input.mode,
    target_harness_version: "pundit-v1",
    target_request_id: input.requestId ?? null,
  });
  if (rows[0] && !rows[0].claim_token)
    throw new Error("Editorial claim is missing its owner token.");
  // Prior expenses stay on the service-owned row. Only return this lease.
  const run = rows[0];
  return run ? { id: run.id, claim_token: run.claim_token, status: run.status } : null;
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
  if (error) throw new Error("Could not verify the daily match list.");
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

export type ListeningReviewInput = {
  dropId: string;
  revision: string;
  runId: string;
  claimToken: string;
  report: unknown;
};

export async function queueListeningReview(input: ListeningReviewInput) {
  const saved = await serviceRpc<string>("queue_listening_review", {
    target_drop_id: input.dropId,
    target_revision: input.revision,
    target_run_id: input.runId,
    target_claim: input.claimToken,
    report: input.report,
  });
  if (saved !== input.dropId) throw new Error("Listening review hold could not be confirmed.");
  console.log(
    JSON.stringify({
      level: "info",
      message: "edition_ready_for_listening",
      owner: "editorial",
      runId: input.runId,
      dropId: input.dropId,
      revision: input.revision,
    }),
  );
}

export async function finishRun(input: {
  claimToken: string;
  runId: string;
  status: "passed" | "quarantined" | "failed";
  matchId?: string;
  dropId?: string;
  successfulVariants?: number;
  promiseChecks?: unknown;
  failure?: string;
}) {
  // The stored run determines the date, mode and deadline. Both receipts
  // commit together. A retry confirms only this exact owner's decision.
  const saved = await serviceRpc<string>("finish_editorial_attempt", {
    target_run_id: input.runId,
    target_claim: input.claimToken,
    final_status: input.status,
    requested_match: input.matchId ?? null,
    target_drop: input.dropId ?? null,
    recorded_variants: input.successfulVariants ?? 0,
    report: input.promiseChecks ?? { passed: false },
    failure_detail: input.failure ?? null,
  });
  if (saved !== input.runId) throw new Error("Editorial completion could not be confirmed.");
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
  const ledger: ModelLedger = { editions: {}, production: {} };
  try {
    matchId = await selectFeatureMatch(coverageDate, input.mode === "publication");
    // Loaded lazily: the rehearsal module pulls in sharp and ffmpeg, which the
    // Workflow step bundle must never import at module scope.
    const { runPrivatePunditRehearsal } = await import("./pundit-rehearsal.server");
    const result = await runPrivatePunditRehearsal(matchId, {
      includeAudio: true,
      ledger,
      claimToken: run.claim_token,
      requireConfirmation: input.mode === "publication",
    });
    const report = {
      ...(result.promise ?? { passed: false, checks: [] }),
      spend: result.spend,
    };
    const successfulVariants = result.variants.filter(
      (variant) => variant.production?.passed === true,
    ).length;
    const passed = result.status === "approved" && result.promise?.passed === true;
    if (!passed) {
      await finishRun({
        claimToken: run.claim_token,
        runId: run.id,
        status: "quarantined",
        dropId: result.dropId,
        successfulVariants,
        matchId,
        promiseChecks: report,
        failure: "No recording cleared the production checks.",
      });
      return { ...result, published: false };
    }

    if (input.mode === "publication") {
      await queueListeningReview({
        dropId: result.dropId,
        revision: result.revision,
        claimToken: run.claim_token,
        runId: run.id,
        report: { ...report, revision: result.revision },
      });
      return { ...result, published: false, awaitingReview: true };
    }
    await finishRun({
      claimToken: run.claim_token,
      runId: run.id,
      status: "passed",
      dropId: result.dropId,
      successfulVariants,
      matchId,
      promiseChecks: report,
    });
    return { ...result, published: false };
  } catch (error) {
    const failure = error instanceof Error ? error.message : String(error);
    const report = { passed: false, failure, spend: modelSpend(ledger) };
    await finishRun({
      claimToken: run.claim_token,
      runId: run.id,
      status: "failed",
      matchId,
      promiseChecks: report,
      failure,
    });
    throw error;
  }
}
