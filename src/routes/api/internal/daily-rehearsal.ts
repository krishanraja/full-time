import { createFileRoute } from "@tanstack/react-router";
import { isCronAuthorized } from "@/lib/cron-auth";
import { editorialRequest } from "@/lib/api/editorial-request";

async function handle({ request }: { request: Request }) {
  if (!isCronAuthorized(request)) return new Response("Unauthorized", { status: 401 });
  const prelaunch = process.env.PRELAUNCH_MODE !== "false";
  if (prelaunch && process.env.ENABLE_PRIVATE_REHEARSALS !== "true") {
    return Response.json({ error: "Private rehearsals are disabled." }, { status: 409 });
  }
  if (!prelaunch && process.env.PUNDIT_PUBLICATION_ENABLED !== "true") {
    return Response.json({ error: "Pundit publication is disabled." }, { status: 409 });
  }
  const url = new URL(request.url);
  const requestedRunId = url.searchParams.get("runId");
  if (requestedRunId) {
    const { getRun } = await import("workflow/api");
    const run = getRun(requestedRunId);
    if (!(await run.exists)) {
      return Response.json({ error: "Workflow run not found." }, { status: 404 });
    }
    return Response.json({
      runId: requestedRunId,
      status: await run.status,
      workflowName: await run.workflowName,
      createdAt: (await run.createdAt).toISOString(),
      startedAt: (await run.startedAt)?.toISOString() ?? null,
      completedAt: (await run.completedAt)?.toISOString() ?? null,
    });
  }
  const parsed = editorialRequest(url.searchParams);
  if (!parsed)
    return Response.json(
      { error: "Invalid date, match, pundit subset or repair limit." },
      { status: 400 },
    );
  const { coverageDate, matchId, punditIds, maxAttempts } = parsed;
  const mode = prelaunch ? "full_rehearsal" : "publication";
  const requestId = request.headers.get("x-vercel-id");
  console.log(
    JSON.stringify({
      level: "info",
      message: "daily_pundit_pipeline_started",
      requestId,
      coverageDate,
      mode,
    }),
  );
  try {
    const [{ start }, { dailyPunditWorkflow }] = await Promise.all([
      import("workflow/api"),
      import("@/workflows/daily-pundit"),
    ]);
    // A fresh token per dispatch, so re-running a date starts a new durable run
    // rather than replaying the previous one's completed steps.
    const runToken = url.searchParams.get("token") ?? new Date().toISOString();
    // Explicit matches still have to pass the same evidence check.
    const run = await start(dailyPunditWorkflow, [
      {
        coverageDate,
        mode,
        runToken,
        matchId,
        punditIds: punditIds?.length ? punditIds : undefined,
        maxAttempts,
      },
    ]);
    console.log(
      JSON.stringify({
        level: "info",
        message: "daily_pundit_workflow_enqueued",
        requestId,
        coverageDate,
        mode,
        workflowRunId: run.runId,
      }),
    );
    return Response.json(
      {
        accepted: true,
        runId: run.runId,
        statusUrl: `/api/internal/daily-rehearsal?runId=${encodeURIComponent(run.runId)}`,
      },
      { status: 202 },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        message: "daily_pundit_pipeline_failed",
        requestId,
        coverageDate,
        mode,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return Response.json({ error: "Daily pundit pipeline failed closed." }, { status: 500 });
  }
}

export const Route = createFileRoute("/api/internal/daily-rehearsal")({
  server: { handlers: { GET: handle, POST: handle } },
});
