// /answers.md - the Markdown copy of the answer-hub index: the same words as
// /answers, in the same order, built by answersIndexMarkdown() from the same
// post files. Served as text/markdown, canonical to /answers. Not in the sitemap.

import { createFileRoute } from "@tanstack/react-router";
import { SITE_URL } from "@/lib/site-url";
import { ANSWERS_PATH, answersIndexMarkdown, markdownMirrorHeaders } from "@/lib/answers";

export const Route = createFileRoute("/answers.md")({
  server: {
    handlers: {
      GET: async () =>
        new Response(answersIndexMarkdown(), {
          status: 200,
          headers: markdownMirrorHeaders(`${SITE_URL}${ANSWERS_PATH}`),
        }),
    },
  },
});
