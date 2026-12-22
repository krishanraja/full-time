import { createFileRoute } from "@tanstack/react-router";
import { isCronAuthorized } from "@/lib/cron-auth";
import { editorialRequest } from "@/lib/api/editorial-request";

async function handle({ request }: { request: Request }) {
  if (!isCronAuthorized(request)) return new Response("Unauthorized", { status: 401 });
  const parsed = editorialRequest(new URL(request.url).searchParams);
  if (!parsed) return Response.json({ error: "Invalid editorial parameters." }, { status: 400 });
  try {
    const { evaluatePreflight } = await import("@/lib/pundit/preflight.server");
    const report = await evaluatePreflight(parsed);
    return Response.json(report, { status: report.ready ? 200 : 409 });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}

export const Route = createFileRoute("/api/internal/preflight")({
  server: { handlers: { GET: handle, POST: handle } },
});
