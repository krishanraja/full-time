import { createFileRoute } from "@tanstack/react-router";
import { isValidDropId, parsePunditId } from "@/lib/api/editorial-public.server";
import { editionResponse, readToday } from "@/lib/api/edition-response.server";

export const Route = createFileRoute("/api/public/drops/today")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const params = new URL(request.url).searchParams;
        const pundit = parsePunditId(params.get("pundit")) ?? "zen";
        // Valid links select their own match only. Ignore a malformed ID.
        const drop = params.get("drop");
        try {
          const response = await readToday(
            pundit,
            drop && isValidDropId(drop) ? drop.toLowerCase() : undefined,
          );
          return editionResponse(request, JSON.stringify(response));
        } catch (error: unknown) {
          console.error(
            JSON.stringify({
              level: "error",
              message: "public_today_failed",
              pundit,
              error: error instanceof Error ? error.message : String(error),
            }),
          );
          return Response.json(
            { error: "Current drop is unavailable." },
            { status: 503, headers: { "Cache-Control": "no-store" } },
          );
        }
      },
    },
  },
});
