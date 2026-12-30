import { createFileRoute } from "@tanstack/react-router";
import { isCronAuthorized } from "@/lib/cron-auth";
import {
  editorialMode,
  editorialRequest,
  emptyDispatchBody,
  manualRunToken,
  publicRunOutcome,
} from "@/lib/api/editorial-request";

async function handle({ request }: { request: Request }) {
  if (!isCronAuthorized(request)) return new Response("Unauthorized", { status: 401 });
  const url = new URL(request.url);
  const params = url.searchParams;
  // A poll cannot initiate work, including while another run is paused.
  if (params.has("runId")) {
    const runId = params.get("runId")!;
    if (request.method !== "GET" || params.size !== 1 || !/^[a-zA-Z0-9_-]{1,160}$/.test(runId))
      return Response.json({ error: "Invalid run status request." }, { status: 400 });
    try {
      const { getRun } = await import("workflow/api");
      const run = getRun(runId);
      if (!(await run.exists))
        return Response.json({ error: "Workflow run not found." }, { status: 404 });
      const status = await run.status;
      return Response.json(
        {
          runId,
          status,
          outcome: status === "completed" ? publicRunOutcome(await run.returnValue) : undefined,
          workflowName: await run.workflowName,
          createdAt: (await run.createdAt).toISOString(),
          startedAt: (await run.startedAt)?.toISOString() ?? null,
          completedAt: (await run.completedAt)?.toISOString() ?? null,
        },
        { headers: { "Cache-Control": "private, no-store" } },
      );
    } catch {
      return Response.json({ error: "Run status unavailable." }, { status: 503 });
    }
  }
  if ((request.method === "GET" && params.size) || !(await emptyDispatchBody(request)))
    return Response.json(
      { error: "Use POST with query options and an empty body." },
      { status: 400 },
    );
  const parsed = editorialRequest(url.searchParams);
  if (!parsed || (request.method === "POST" && !params.has("date")))
    return Response.json(
      { error: "Invalid request. A manual run needs an explicit completed London date." },
      { status: 400 },
    );
  const { coverageDate, matchId, punditIds, maxAttempts, budgetUsd } = parsed;
  const mode = editorialMode(parsed, process.env.PRELAUNCH_MODE !== "false");
  if (mode === "full_rehearsal" && process.env.ENABLE_PRIVATE_REHEARSALS !== "true")
    return Response.json({ error: "Private rehearsals are disabled." }, { status: 409 });
  if (mode === "publication" && process.env.PUNDIT_PUBLICATION_ENABLED !== "true")
    return Response.json({ error: "Pundit publication is disabled." }, { status: 409 });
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
    // Scheduled redelivery must not repeat a failed or withheld day's spend.
    // A new, intentional POST may name its own stable, non-secret request ID.
    const runToken =
      request.method === "GET"
        ? `scheduled:${coverageDate}:${mode}`
        : manualRunToken(parsed, params.get("token"));
    // Explicit matches still have to pass the same evidence check.
    const run = await start(dailyPunditWorkflow, [
      {
        coverageDate,
        mode,
        runToken,
        matchId,
        punditIds: punditIds?.length ? punditIds : undefined,
        maxAttempts,
        budgetUsd,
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
        mode,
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
        error: error instanceof Error ? error.name : "dispatch_failed",
      }),
    );
    return Response.json({ error: "Daily pundit pipeline failed closed." }, { status: 500 });
  }
}

export const Route = createFileRoute("/api/internal/daily-rehearsal")({
  server: { handlers: { GET: handle, POST: handle } },
});
