import { createFileRoute } from "@tanstack/react-router";
import { getPublicVariant, isValidDropId, parsePunditId } from "@/lib/api/editorial-public.server";

export const Route = createFileRoute("/api/public/drops/$id/variants/$pundit")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const pundit = parsePunditId(params.pundit);
        if (!pundit) return Response.json({ error: "Unknown pundit." }, { status: 400 });
        if (!isValidDropId(params.id)) {
          return Response.json({ error: "Invalid drop id." }, { status: 400 });
        }
        let variant;
        try {
          variant = await getPublicVariant(params.id, pundit);
        } catch {
          console.error(
            JSON.stringify({ level: "error", message: "public_variant_failed", pundit }),
          );
          return Response.json({ error: "Could not check this edition." }, { status: 503 });
        }
        return variant
          ? Response.json(variant, { headers: { "Cache-Control": "public, max-age=60" } })
          : Response.json(
              { code: "variant_unavailable", error: "Published variant not found." },
              { status: 404, headers: { "Cache-Control": "no-store" } },
            );
      },
    },
  },
});
