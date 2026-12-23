// /llms.txt - the llmstxt.org convention: one markdown file that tells an
// LLM what this site is, what is on it, and where the canonical copies live,
// without it having to crawl and guess.
//
// Named `llms[.]txt.ts` for the same reason as sitemap[.]xml.ts and
// feed[.]rss.ts: TanStack Router's file-based routing turns a bare "." into
// a "/" path segment, and the convention requires the literal /llms.txt.
//
// Current product truth lives in src/lib/llms.ts, shared with /llms-full.txt;
// the answer-hub lines come from the committed post files. Episode entries come
// from real legacy `episodes` rows under the same public filters as the
// sitemap, so the file never advertises a fabricated page.

import { createFileRoute } from "@tanstack/react-router";
import { SITE_URL } from "@/lib/site-url";
import { answersLlmsLines } from "@/lib/answers";
import { LLMS_NOTES, LLMS_ORIENTATION } from "@/lib/llms";

const EPISODE_LIMIT = 50;

export const Route = createFileRoute("/llms.txt")({
  server: {
    handlers: {
      GET: async () => {
        const { legacyIndex } = await import("@/lib/api/legacy-index.server");
        const rows = await legacyIndex(EPISODE_LIMIT);
        const body = [
          ...LLMS_ORIENTATION,
          "",
          ...answersLlmsLines(),
          "",
          "## Recent legacy episodes",
          "",
          rows === null
            ? "The archive index is temporarily unavailable."
            : rows.length
              ? rows
                  .map(
                    ({ label, id, day, hook }) =>
                      `- [${label}](${SITE_URL}/episode/${id}) (Premier League, ${day}) · ${hook}`,
                  )
                  .join("\n")
              : "No published archive recordings are available.",
          "",
          ...LLMS_NOTES,
          "",
        ].join("\n");

        return new Response(body, {
          status: 200,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      },
    },
  },
});
