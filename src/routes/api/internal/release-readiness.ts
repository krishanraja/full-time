import { createFileRoute } from "@tanstack/react-router";
import { isCronAuthorized } from "@/lib/cron-auth";
import { emptyDispatchBody } from "@/lib/api/editorial-request";
import { canRecordRevision, deployedRevision } from "@/lib/pundit/release-revision.server";

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function handle({ request }: { request: Request }) {
  if (!isCronAuthorized(request)) return reply({ error: "Unauthorized" }, 401);
  const query = new URL(request.url).searchParams;
  const revision = query.get("revision") ?? deployedRevision();
  const save = request.method === "POST";
  if (
    [...query.keys()].some((key) => key !== "revision") ||
    query.getAll("revision").length > 1 ||
    !/^[a-zA-Z0-9_.-]{1,128}$/.test(revision) ||
    (save && !(await emptyDispatchBody(request)))
  ) {
    return reply({ error: "Specify one revision in the query and no body options." }, 400);
  }
  if (save && !canRecordRevision(revision)) {
    return reply(
      { error: "Saving requires the enabled switch and the exact deployed commit." },
      409,
    );
  }
  try {
    const readiness = await import("@/lib/pundit/release-readiness.server");
    if (save) return reply(await readiness.persistPassingReleaseSnapshot(revision));
    return reply(await readiness.evaluateReleaseReadiness(revision));
  } catch {
    return save
      ? reply(
          {
            error:
              "Save unconfirmed. Check the report, recorded snapshot and release state before retrying.",
          },
          409,
        )
      : reply(
          { error: "Release evidence unavailable. Repeat the read before making a decision." },
          503,
        );
  }
}

export const Route = createFileRoute("/api/internal/release-readiness")({
  server: { handlers: { GET: handle, POST: handle } },
});
