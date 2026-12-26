import { createFileRoute } from "@tanstack/react-router";
import { shareWeekResponse } from "@/lib/api/share-count.server";

export const Route = createFileRoute("/api/internal/share-week")({
  server: { handlers: { GET: ({ request }) => shareWeekResponse(request) } },
});
