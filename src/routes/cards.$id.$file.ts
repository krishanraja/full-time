import { createFileRoute } from "@tanstack/react-router";
import { showCard } from "@/lib/api/show-card.server";

export const Route = createFileRoute("/cards/$id/$file")({
  server: { handlers: { GET: ({ params }) => showCard(params) } },
});
