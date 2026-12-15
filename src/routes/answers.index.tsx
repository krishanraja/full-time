// /answers - the answer hub index. Server-rendered, indexable, and not linked
// from the app's navigation, header or footer: it is found through the
// sitemap, llms.txt, the Atom feed and search. Same HTML for every visitor.
// docs/23-answer-hub.md owns the editorial bar; src/lib/answers.ts the rules.

import { createFileRoute } from "@tanstack/react-router";
import { AnswersIndexArticle } from "@/components/AnswerPages";
import { ANSWER_POSTS } from "@/content/answers";
import {
  ANSWERS_DESCRIPTION,
  ANSWERS_FEED_PATH,
  ANSWERS_MARKDOWN_PATH,
  ANSWERS_PATH,
  ANSWERS_TITLE,
  answersIndexJsonLd,
} from "@/lib/answers";
import { SITE_URL } from "@/lib/site-url";
import { ldJson, pageSeo } from "@/lib/seo";

export const Route = createFileRoute("/answers/")({
  head: () => {
    const seo = pageSeo({
      path: ANSWERS_PATH,
      title: `${ANSWERS_TITLE} • Full Time`,
      description: ANSWERS_DESCRIPTION,
    });
    return {
      meta: [...seo.meta, ldJson(answersIndexJsonLd())],
      links: [
        ...seo.links,
        {
          rel: "alternate",
          type: "application/atom+xml",
          title: ANSWERS_TITLE,
          href: `${SITE_URL}${ANSWERS_FEED_PATH}`,
        },
        // The same words as Markdown, for agents: /answers.md.
        { rel: "alternate", type: "text/markdown", href: `${SITE_URL}${ANSWERS_MARKDOWN_PATH}` },
      ],
    };
  },
  component: AnswersIndex,
});

function AnswersIndex() {
  return <AnswersIndexArticle posts={ANSWER_POSTS} />;
}
