import { createFileRoute } from "@tanstack/react-router";
import { getReporterFeed, type ReporterFeedItem } from "@/lib/api/editorial-public.server";
import { renderReporterFeed } from "@/lib/pundit/reporter-rss";

export const Route = createFileRoute("/api/public/feed.rss")({
  server: {
    handlers: {
      GET: async () => {
        let rows: ReporterFeedItem[];
        try {
          rows = await getReporterFeed();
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
        return new Response(xml, {
          headers: {
            "Content-Type": "application/rss+xml; charset=utf-8",
            "Cache-Control": "public, max-age=60, s-maxage=300",
          },
        });
      },
    },
  },
});
