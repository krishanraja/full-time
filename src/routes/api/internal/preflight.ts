import { createFileRoute } from "@tanstack/react-router";
import { isCronAuthorized } from "@/lib/cron-auth";
import { editorialRequest, emptyDispatchBody } from "@/lib/api/editorial-request";

async function handle({ request }: { request: Request }) {
  if (!isCronAuthorized(request)) return new Response("Unauthorized", { status: 401 });
  const parsed = editorialRequest(new URL(request.url).searchParams);
  const headers = { "Cache-Control": "private, no-store" };
  if (!parsed || !(await emptyDispatchBody(request))) {
    return Response.json({ error: "Invalid editorial parameters." }, { status: 400, headers });
  }
  try {
    const { evaluatePreflight } = await import("@/lib/pundit/preflight.server");
    const report = await evaluatePreflight(parsed);
    return Response.json(report, { status: report.ready ? 200 : 409, headers });
  } catch {
    return Response.json(
      { error: "Preflight unavailable. Check release, storage and data access." },
      { status: 503, headers },
    );
  }
}

export const Route = createFileRoute("/api/internal/preflight")({
  server: { handlers: { GET: handle, POST: handle } },
});
