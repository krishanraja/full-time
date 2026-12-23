import { createFileRoute } from "@tanstack/react-router";
import { isCronAuthorized } from "@/lib/cron-auth";
import { emptyDispatchBody } from "@/lib/api/editorial-request";

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function handle({ request }: { request: Request }) {
  if (!isCronAuthorized(request)) return reply({ error: "Unauthorized" }, 401);
  if (process.env.ENABLE_EVALUATION_RUNS !== "true") {
    return reply({ error: "Evaluation operations are disabled." }, 409);
  }
  const params = new URL(request.url).searchParams;
  const matchId = params.get("matchId") ?? undefined;
  const limit = params.get("limit") ?? "1";
  if (
    [...params.keys()].some(
      (name) => !["matchId", "limit"].includes(name) || params.getAll(name).length !== 1,
    ) ||
    (matchId !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(matchId)) ||
    !/^[123]$/.test(limit) ||
    !(await emptyDispatchBody(request))
  ) {
    return reply(
      { error: "Specify an optional matchId and a limit from 1 to 3 in the query." },
      400,
    );
  }
  const { runEvaluationBatch, EvaluationHold } =
    await import("@/lib/pundit/evaluation-runner.server");
  try {
    return reply(await runEvaluationBatch({ matchId, limit: Number(limit) }));
  } catch (error) {
    if (error instanceof EvaluationHold) return reply({ error: error.message }, 409);
    console.error(JSON.stringify({ level: "error", message: "evaluation_run_unconfirmed" }));
    return reply({ error: "Check reservations and provider usage before continuing." }, 500);
  }
}

export const Route = createFileRoute("/api/internal/evaluation-run")({
  server: { handlers: { POST: handle } },
});
