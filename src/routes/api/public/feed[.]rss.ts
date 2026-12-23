import { createFileRoute } from "@tanstack/react-router";
import type { ReporterFeedItem } from "@/lib/api/editorial-public.server";
import { editionResponse, readReporterFeed } from "@/lib/api/edition-response.server";
import { renderReporterFeed } from "@/lib/pundit/reporter-rss";

export const Route = createFileRoute("/api/public/feed.rss")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        let rows: ReporterFeedItem[];
        try {
          rows = await readReporterFeed();
        } catch (error: unknown) {
          // An outage is not an empty catalogue. Give podcast clients a
          // chance to keep the last good feed and retry.
          console.error(
            JSON.stringify({
              level: "error",
              message: "reporter_feed_load_failed",
              error: error instanceof Error ? error.name : "Unknown",
            }),
          );
          return new Response("Podcast feed temporarily unavailable.", {
            status: 503,
            headers: { "Cache-Control": "no-store", "Retry-After": "60" },
          });
        }
        const xml = renderReporterFeed(rows);
        return editionResponse(request, xml, "application/rss+xml; charset=utf-8");
      },
    },
  },
});
