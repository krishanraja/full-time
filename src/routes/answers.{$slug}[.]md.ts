// /answers/<slug>.md - the Markdown copy of one answer-hub post: the same
// words as /answers/<slug>, in the same order, built by answerMarkdown() from
// the same post file the page renders. Served as text/markdown with a
// canonical Link header pointing at the HTML page. Not in the sitemap.

import { createFileRoute } from "@tanstack/react-router";
import { getAnswerPost } from "@/content/answers";
import { answerMarkdown, answerUrl, markdownMirrorHeaders } from "@/lib/answers";

export const Route = createFileRoute("/answers/{$slug}.md")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const post = getAnswerPost(params.slug);
        if (!post) {
          return new Response("Not found\n", {
            status: 404,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        }
        return new Response(answerMarkdown(post), {
          status: 200,
          headers: markdownMirrorHeaders(answerUrl(post.slug)),
        });
      },
    },
  },
});
