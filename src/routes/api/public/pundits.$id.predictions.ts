import { createFileRoute } from "@tanstack/react-router";
import { getPublicPredictions, parsePunditId } from "@/lib/api/editorial-public.server";

export const Route = createFileRoute("/api/public/pundits/$id/predictions")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const headers = { "Cache-Control": "no-store" };
        const pundit = parsePunditId(params.id);
        if (!pundit) return Response.json({ error: "Unknown pundit." }, { status: 400, headers });
        try {
          return Response.json(await getPublicPredictions(pundit), { headers });
        } catch {
          return Response.json({ error: "Predictions unavailable." }, { status: 503, headers });
        }
      },
    },
  },
});
