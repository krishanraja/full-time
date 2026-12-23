import { createFileRoute } from "@tanstack/react-router";
import { isCronAuthorized } from "@/lib/cron-auth";
import { readPublicationRequest } from "@/lib/api/editorial-request";

async function handle({ request }: { request: Request }) {
  if (!isCronAuthorized(request)) return new Response("Unauthorized", { status: 401 });
  const input = await readPublicationRequest(request);
  if (!input)
    return Response.json(
      { error: "Specify the exact drop, revision and listening decisions." },
      { status: 400 },
    );
  const { publicationEnabled, publishReviewedDrop } =
    await import("@/lib/pundit/reviewed-publication.server");
  if (!publicationEnabled())
    return Response.json({ error: "Publication is disabled." }, { status: 409 });
  try {
    const receipt = await publishReviewedDrop(input);
    console.log(JSON.stringify({ level: "info", message: "drop_published", ...receipt }));
    return Response.json(receipt, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    console.error(
      JSON.stringify({
        level: "error",
        message: "publication_unconfirmed",
        dropId: input.dropId,
        revision: input.revision,
      }),
    );
    return Response.json(
      { error: "Release unconfirmed. Check this exact revision before retrying." },
      { status: 409, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}

export const Route = createFileRoute("/api/internal/publish-drop")({
  server: { handlers: { POST: handle } },
});
