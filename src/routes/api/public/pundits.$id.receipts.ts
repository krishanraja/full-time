import { createFileRoute } from "@tanstack/react-router";
import { getPublicReceipts, parsePunditId } from "@/lib/api/editorial-public.server";
import { receiptId } from "@/lib/public-receipt";

export const Route = createFileRoute("/api/public/pundits/$id/receipts")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const headers = new Headers({ "Cache-Control": "no-store" });
        const pundit = parsePunditId(params.id);
        const search = new URL(request.url).searchParams;
        const id = search.get("receipt");
        const offset = search.get("offset");
        if (
          !pundit ||
          search.size > 1 ||
          (search.size && id === null && offset === null) ||
          (id !== null && !receiptId.safeParse(id).success) ||
          (offset !== null && !/^(0|[1-9]\d{0,5})$/.test(offset))
        ) {
          return Response.json({ error: "Invalid result request." }, { status: 400, headers });
        }
        try {
          const { items, more, withheld } = await getPublicReceipts(
            pundit,
            id?.toLowerCase() ?? null,
            Number(offset ?? 0),
          );
          headers.set("X-Results-More", String(more));
          headers.set("X-Results-Withheld", String(withheld));
          return Response.json(items, { headers });
        } catch {
          return Response.json({ error: "Results unavailable." }, { status: 503, headers });
        }
      },
    },
  },
});
