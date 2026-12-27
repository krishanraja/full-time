// The visible answer-hub pages: one post and the index. The routes render
// these, and answers.test.ts renders them too, to prove each Markdown mirror
// (answerMarkdown, answersIndexMarkdown in src/lib/answers.ts) carries exactly
// the words a reader sees, in the same order. Same output for every visitor.

import { Link } from "@tanstack/react-router";
import type { AnswerPost } from "@/content/answers";
import {
  ANSWERS_DESCRIPTION,
  ANSWERS_FEED_PATH,
  ANSWERS_TITLE,
  absoluteSourceUrl,
  dateLabel,
  relatedPosts,
} from "@/lib/answers";

export function AnswerArticle({ post }: { post: AnswerPost }) {
  const related = relatedPosts(post);

  return (
    <article className="py-6 text-[17px] leading-[1.5]">
      <nav aria-label="Breadcrumb" className="text-[15px] text-ink-2">
        <Link to="/" className="inline-flex min-h-11 items-center hover:text-foreground">
          Full Time
        </Link>{" "}
        /{" "}
        <Link to="/answers" className="inline-flex min-h-11 items-center hover:text-foreground">
          Answers
        </Link>
      </nav>

      <h1 className="serif mt-4 text-[clamp(34px,7vw,48px)] text-foreground">{post.question}</h1>
      <p className="mt-3 text-[14px] text-ink-2">
        Published{" "}
        <time className="whitespace-nowrap" dateTime={post.datePublished}>
          {dateLabel(post.datePublished)}
        </time>
        {post.dateModified !== post.datePublished && (
          <>
            , Updated{" "}
            <time className="whitespace-nowrap" dateTime={post.dateModified}>
              {dateLabel(post.dateModified)}
            </time>
          </>
        )}
        , Full Time
      </p>

      {/* The direct answer: the first thing on the page, 40 to 60 words. Set
          large between two hairlines, with no coloured edge. */}
      <p className="mt-5 border-y border-[var(--pitch-line)] py-4 text-[20px] leading-[1.45] text-foreground">
        {post.answer}
      </p>

      {post.sections.map((section) => (
        <section key={section.heading} className="mt-8">
          <h2 className="serif text-[28px] text-foreground">{section.heading}</h2>
          {section.paragraphs.map((paragraph) => (
            <p key={paragraph.slice(0, 40)} className="mt-3 text-ink-2">
              {paragraph}
            </p>
          ))}
          {section.bullets && (
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-ink-2">
              {section.bullets.map((bullet) => (
                <li key={bullet}>{bullet}</li>
              ))}
            </ul>
          )}
        </section>
      ))}

      <section className="mt-10">
        <h2 className="serif text-[28px] text-foreground">Questions people also ask</h2>
        <dl className="mt-3 space-y-4">
          {post.faq.map((faq) => (
            <div key={faq.question}>
              <dt className="font-semibold text-foreground">{faq.question}</dt>
              <dd className="mt-1 text-ink-2">{faq.answer}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="mt-10">
        <h2 className="text-[16px] font-semibold text-foreground">Sources</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[14px] text-ink-2">
          {post.sources.map((source) => (
            <li key={source.url}>
              <a
                href={absoluteSourceUrl(source.url)}
                className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-foreground"
              >
                {source.label}
              </a>
            </li>
          ))}
        </ul>
      </section>

      {related.length > 0 && (
        <section className="mt-8">
          <h2 className="text-[16px] font-semibold text-foreground">Related answers</h2>
          <ul className="mt-2 space-y-1.5 text-[14px]">
            {related.map((other) => (
              <li key={other.slug}>
                <Link
                  to="/answers/$slug"
                  params={{ slug: other.slug }}
                  className="inline-flex min-h-11 items-center text-ink-2 underline underline-offset-4 hover:text-foreground"
                >
                  {other.question}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="mt-10 text-[14px] text-ink-2">
        <Link
          to="/answers"
          className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-foreground"
        >
          All answers
        </Link>
        . Spotted something wrong? Email{" "}
        <a
          href="mailto:krish@fulltime.fm"
          className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-foreground"
        >
          krish@fulltime.fm
        </a>
        .
      </p>
    </article>
  );
}

export function AnswersIndexArticle({ posts }: { posts: readonly AnswerPost[] }) {
  return (
    <article className="py-6 text-[17px] leading-[1.5]">
      <nav aria-label="Breadcrumb" className="text-[15px] text-ink-2">
        <Link to="/" className="inline-flex min-h-11 items-center hover:text-foreground">
          Full Time
        </Link>{" "}
        / Answers
      </nav>
      <h1 className="serif mt-4 text-[clamp(34px,7vw,48px)] text-foreground">{ANSWERS_TITLE}</h1>
      <p className="mt-3 text-ink-2">{ANSWERS_DESCRIPTION}</p>
      <ul className="mt-6 space-y-5">
        {posts.map((post) => (
          <li key={post.slug} className="border-t border-white/10 pt-5">
            <h2 className="serif text-[24px] text-foreground">
              <Link
                to="/answers/$slug"
                params={{ slug: post.slug }}
                className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
              >
                {post.question}
              </Link>
            </h2>
            <p className="mt-1.5 text-ink-2">{post.answer}</p>
            <p className="mt-1.5 text-[14px] text-ink-2">
              Updated{" "}
              <time className="whitespace-nowrap" dateTime={post.dateModified}>
                {dateLabel(post.dateModified)}
              </time>
            </p>
          </li>
        ))}
      </ul>
      <p className="mt-8 text-[14px] text-ink-2">
        New answers also arrive in the{" "}
        <a
          href={ANSWERS_FEED_PATH}
          className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-foreground"
        >
          answers feed
        </a>
        .
      </p>
    </article>
  );
}
