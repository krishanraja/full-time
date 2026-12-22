import { createFileRoute } from "@tanstack/react-router";
import { releasedMedia } from "@/lib/api/released-media.server";

export const Route = createFileRoute("/api/public/media/$id/$pundit/$file")({
  server: {
    handlers: {
      GET: ({ request, params }) => releasedMedia(request, params),
      HEAD: ({ request, params }) => releasedMedia(request, params),
    },
  },
});
