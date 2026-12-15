// /answers/<slug> - one answer-hub post, server-rendered from its file in
// src/content/answers/posts/. The direct answer comes first, then depth, a
// short FAQ, sources and related answers. Same HTML for every visitor; the
// page is not linked from the app's navigation. See docs/23-answer-hub.md.

import { createFileRoute, notFound } from "@tanstack/react-router";
import { AnswerArticle } from "@/components/AnswerPages";
import { getAnswerPost } from "@/content/answers";
import {
  ANSWERS_FEED_PATH,
  ANSWERS_TITLE,
  answerJsonLd,
  answerMarkdownUrl,
  answerPath,
} from "@/lib/answers";
import { SITE_URL } from "@/lib/site-url";
import { ldJson, pageSeo } from "@/lib/seo";

export const Route = createFileRoute("/answers/$slug")({
  loader: ({ params }) => {
    const post = getAnswerPost(params.slug);
    if (!post) throw notFound();
    return post;
  },
  head: ({ loaderData }) => {
    if (!loaderData) {
      return {
        meta: [
          { title: "Answer not found • Full Time" },
          { name: "robots", content: "noindex, follow" },
        ],
      };
    }
    const post = loaderData;
    const seo = pageSeo({
      path: answerPath(post.slug),
      title: `${post.title} • Full Time`,
      description: post.description,
      type: "article",
    });
    return {
      meta: [
        ...seo.meta,
        { property: "article:published_time", content: post.datePublished },
        { property: "article:modified_time", content: post.dateModified },
        { name: "keywords", content: post.keywords.join(", ") },
        ldJson(answerJsonLd(post)),
      ],
      links: [
        ...seo.links,
        {
          rel: "alternate",
          type: "application/atom+xml",
          title: ANSWERS_TITLE,
          href: `${SITE_URL}${ANSWERS_FEED_PATH}`,
        },
        // The same words as Markdown, for agents: /answers/<slug>.md.
        { rel: "alternate", type: "text/markdown", href: answerMarkdownUrl(post.slug) },
      ],
    };
  },
  component: AnswerPage,
});

function AnswerPage() {
  const post = Route.useLoaderData();
  return <AnswerArticle post={post} />;
}
