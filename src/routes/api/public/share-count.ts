import { createFileRoute } from "@tanstack/react-router";
import { recordShareCount } from "@/lib/api/share-count.server";

export const Route = createFileRoute("/api/public/share-count")({
  server: { handlers: { POST: ({ request }) => recordShareCount(request) } },
});
