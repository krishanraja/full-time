// Per-episode share page. Loads the real episode row via the existing
// getEpisode server fn (feed.functions.ts) and renders it with route-level
// head() OG tags so a shared link unfurls with the real scoreline, not the
// generic site card. Never invents an episode: a bad/missing id 404s via
// the shared root notFoundComponent instead of rendering placeholder data.

import {
  createFileRoute,
  Link,
  notFound,
  useCanGoBack,
  useHydrated,
  useLocation,
  useRouter,
} from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, type ComponentProps } from "react";
import { ChevronLeft } from "lucide-react";
import { ShareLink } from "@/components/ShareLink";
import { coverageDateShortLabel } from "@/lib/london-date";
import { AudioCard } from "@/components/AudioCard";

import { opensInPlace } from "@/lib/archive-visit";
import { archiveRelease, isEpisodeId } from "@/lib/archive-release";
import { RELEASE_CHECK_MS } from "@/lib/published-show";
import type { FeedEpisode } from "@/lib/legacy-recap";
import { SITE_URL, SOCIAL_IMAGE } from "@/lib/site-url";
import { pageSeo, ldJson } from "@/lib/seo";

// Schema.org PodcastEpisode for the share page, so search engines and AI
// assistants read this as a real audio episode rather than an untyped page.
// Built ONLY from the loaded row: every optional field is omitted when the
// underlying column is null or zero rather than filled with a plausible
// guess, because a wrong duration or date here is a factual claim.
function episodeJsonLd(ep: FeedEpisode, url: string, image: string) {
  const title = `Archive · ${ep.matchLabel}`;
  // ISO 8601 duration. duration_sec is set by the pipeline on every row.
  const duration = ep.durationSec > 0 ? `PT${ep.durationSec}S` : undefined;

  const audio = ep.audioUrl
    ? {
        "@type": "AudioObject",
        contentUrl: ep.audioUrl,
        ...(ep.audioUrl.toLowerCase().endsWith(".mp3") ? { encodingFormat: "audio/mpeg" } : {}),
        // The narration script IS the transcript, verbatim: it is what the
        // TTS read out, so this is a real transcript, not a summary.
        transcript: ep.script,
        ...(duration ? { duration } : {}),
      }
    : undefined;

  return {
    "@context": "https://schema.org",
    "@type": "PodcastEpisode",
    "@id": url,
    url,
    name: title,
    description: ep.hook,
    datePublished: ep.publishedAt,
    inLanguage: "en",
    // Same image the OG tag uses, including the app-icon fallback while
    // og_image_url is still null on every row.
    image,
    // @id ties this back to the PodcastSeries node the root layout emits, so
    // the series is described once and referenced everywhere rather than
    // re-asserted (and possibly contradicted) per episode.
    partOfSeries: {
      "@type": "PodcastSeries",
      "@id": `${SITE_URL}/#podcast`,
      name: "Full Time",
      url: SITE_URL,
      webFeed: `${SITE_URL}/api/public/feed.rss`,
    },
    ...(duration ? { duration } : {}),
    ...(audio ? { associatedMedia: audio } : {}),
  };
}

// Breadcrumbs give search results a readable trail and give answer engines
// the parent/child relationship without them having to infer it from URLs.
function breadcrumbJsonLd(url: string, title: string) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Today", item: SITE_URL },
      { "@type": "ListItem", position: 2, name: title, item: url },
    ],
  };
}

export const Route = createFileRoute("/episode/$id")({
  gcTime: 0,
  loader: async ({ params, context, cause }) => {
    if (!isEpisodeId(params.id)) throw notFound();
    // Re-entering a shared link always needs a fresh check. An in-place
    // refresh of the page metadata can reuse the check that caused it.
    const episode = await context.queryClient.fetchQuery({
      ...archiveRelease(params.id),
      staleTime: cause === "stay" ? 5_000 : 0,
    });
    if (!episode && cause !== "stay") throw notFound();
    return episode;
  },
  errorComponent: ArchiveError,
  head: ({ loaderData }) => {
    const ep = loaderData as FeedEpisode | undefined;
    if (!ep) {
      return {
        meta: [
          { title: "Archive recap unavailable · Full Time" },
          { name: "robots", content: "noindex, follow" },
        ],
      };
    }
    const title = `Archive · ${ep.matchLabel} · Full Time`;
    const description = ep.hook;
    const path = `/episode/${ep.id}`;
    const url = `${SITE_URL}${path}`;
    // og_image_url is NULL on every episode today (nothing generates it
    // yet); fall back to the 1200x630 brand card so the share card is never blank.
    const image = ep.ogImageUrl ?? SOCIAL_IMAGE.url;

    const seo = pageSeo({
      path,
      title,
      description,
      image,
      imageAlt: title,
      type: "article",
    });

    return {
      ...seo,
      meta: [
        ...seo.meta,
        { property: "article:published_time", content: ep.publishedAt },
        // TanStack Router renders these as <script type="application/ld+json">
        // in the server-rendered <head> via HeadContent. The cast is because
        // the head `meta` array is typed as HTML <meta> attributes, which the
        // ld+json escape hatch deliberately is not; the same shape is already
        // used for the root layout's script tag.
        ...(ep.audioUrl ? [ldJson(episodeJsonLd(ep, url, image))] : []),
        ldJson(breadcrumbJsonLd(url, title)),
      ],
    };
  },
  component: EpisodePage,
});

type BackLinkProps = Pick<ComponentProps<"a">, "ref" | "className" | "aria-describedby"> & {
  arrow?: boolean;
};

function RecapBack({ arrow, ...props }: BackLinkProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const canReturn = useCanGoBack();
  const fromArchive = useLocation({ select: (location) => location.state.fromArchive });
  const restore = hydrated && canReturn && fromArchive === true;
  return (
    <Link
      {...props}
      to={restore ? "/archive" : "/"}
      onClick={(event) => {
        if (!restore || !opensInPlace(event)) return;
        event.preventDefault();
        router.history.back();
      }}
    >
      {arrow && <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />}
      {restore ? "Back to Archive" : "Back to Today"}
    </Link>
  );
}

function ArchiveError() {
  const router = useRouter();
  return (
    <div role="alert" className="py-8">
      <h1 className="serif text-[36px] leading-tight">We couldn’t load this recap</h1>
      <button
        type="button"
        className="mt-4 min-h-11 font-semibold underline underline-offset-4"
        onClick={() => void router.invalidate()}
      >
        Try again
      </button>
      <RecapBack className="flex min-h-11 items-center text-ink-2 underline underline-offset-4" />
    </div>
  );
}

function EpisodePage() {
  const { id } = Route.useParams();
  const loaded = Route.useLoaderData();
  const router = useRouter();
  const { data: episode } = useQuery({
    ...archiveRelease(id),
    initialData: loaded,
    refetchInterval: loaded ? RELEASE_CHECK_MS : false,
  });
  const back = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    // Retire the transcript and match in the page head as well as the UI.
    if (episode !== loaded) {
      void router.invalidate({
        filter: (match) => match.routeId === Route.id && match.params.id === id,
      });
    }
    if (!episode && document.activeElement === document.body) back.current?.focus();
  }, [episode, id, loaded, router]);

  if (!episode) {
    return (
      <div className="py-8">
        <div role="status">
          <h1 id="recap-withdrawn" className="serif text-[36px] leading-tight">
            This recap is no longer available.
          </h1>
        </div>
        <RecapBack
          ref={back}
          aria-describedby="recap-withdrawn"
          className="mt-4 inline-flex min-h-11 items-center underline underline-offset-4"
        />
      </div>
    );
  }

  return (
    <div className="pb-6 pt-4">
      <RecapBack
        arrow
        className="inline-flex min-h-11 items-center gap-1 text-sm text-ink-2 hover:text-foreground"
      />

      <div className="mt-4">
        <p className="eyebrow mb-4">
          Archive ·{" "}
          <time dateTime={episode.coverageDate}>
            {coverageDateShortLabel(episode.coverageDate)} {episode.coverageDate.slice(0, 4)}
          </time>
        </p>
        <h1 className="sr-only">Archive · {episode.matchLabel}</h1>
        <AudioCard episode={episode} hero />
      </div>

      {/* The narration script, verbatim. It is already inside the
          PodcastEpisode JSON-LD as `transcript`, but structured data alone
          is metadata: putting the words in the document body is what makes
          the recap readable to anything that cannot press play, from a
          crawler to a screen reader to someone on a silent commute. Kept in
          a <details> so the page stays an audio-first surface by default;
          the content ships in the HTML either way. */}
      {episode.script ? (
        <details className="mt-6 border-t border-[var(--pitch-line)] pt-4">
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-ink-2">
            Read the transcript
          </summary>
          <div className="mt-3 space-y-3 text-sm [overflow-wrap:anywhere] leading-relaxed text-muted-foreground">
            {episode.script
              .split(/\n{2,}/)
              .map((para) => para.trim())
              .filter(Boolean)
              .map((para, i) => (
                <p key={i}>{para}</p>
              ))}
          </div>
        </details>
      ) : null}

      <div className="mt-5">
        <ShareLink
          key={episode.id}
          path={`/episode/${episode.id}`}
          label="Share this recap"
          title={`Archive · ${episode.matchLabel}`}
          context={episode.matchLabel}
        />
      </div>
    </div>
  );
}
