import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { forgetArchiveVisit } from "../lib/archive-visit";
import { BottomNav } from "../components/BottomNav";
import { AppHeader } from "../components/AppHeader";
import { SiteFooter } from "../components/CompanyNote";
import { MiniPlayer } from "../components/MiniPlayer";
import { watchSession } from "@/lib/watch-session";
import { hasClientSupabaseConfig } from "@/lib/supabase-availability";
import { SITE_URL, DEFAULT_COVER_IMAGE_URL, LOGO_URL, SOCIAL_IMAGE } from "@/lib/site-url";
import { ldJson } from "@/lib/seo";
import { ConsentBanner } from "@/components/ConsentBanner";
import { ANSWERED_MARK_SCRIPT } from "@/lib/consent";
import { GOOGLE_TAG_INIT, guardAnalytics } from "@/lib/google-tag";
import { playerStore } from "@/lib/player-store";
import { SHARE_ARRIVAL_INIT, shareCountingSince, startShareCount } from "@/lib/share-count";

const SITE_NAME_TITLE = "Full Time - Six AI Pundits, one real football match";
const SITE_DESCRIPTION =
  "Pick an AI Pundit and play a complete football show built from checked match facts.";

// Site-wide schema.org graph: the publisher, the website, and the show.
// Split into three linked nodes because search and answer engines treat the
// Organization as the entity, the WebSite as the searchable surface, and the
// PodcastSeries as the thing an episode belongs to. Emitted once, from the
// root, so every route inherits it.
function siteJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: "Full Time",
        url: SITE_URL,
        email: "krish@fulltime.fm",
        logo: {
          "@type": "ImageObject",
          url: LOGO_URL,
          width: 512,
          height: 512,
        },
        image: SOCIAL_IMAGE.url,
        // The company note on every scrolling page and in the terms
        // (src/components/CompanyNote.tsx, Ruling Krish 2026-10-19).
        parentOrganization: { "@type": "Organization", name: "Mindmaker LLC" },
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        name: "Full Time",
        url: SITE_URL,
        description: SITE_DESCRIPTION,
        inLanguage: "en-GB",
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
      {
        "@type": "PodcastSeries",
        "@id": `${SITE_URL}/#podcast`,
        name: "Full Time",
        url: SITE_URL,
        description: SITE_DESCRIPTION,
        inLanguage: "en-GB",
        webFeed: `${SITE_URL}/api/public/feed.rss`,
        image: DEFAULT_COVER_IMAGE_URL,
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
    ],
  };
}

function NotFoundComponent() {
  return (
    <div className="flex flex-1 items-center py-4">
      <div className="max-w-md">
        <p className="eyebrow">404</p>
        <h1 className="serif mt-2 text-[clamp(40px,10vw,56px)]">Page unavailable</h1>
        <p className="mt-4 text-[17px] leading-[1.35] text-ink-2">
          Check the address or return to Today.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex min-h-11 items-center justify-center bg-foreground px-5 font-semibold text-[var(--ground)]"
          >
            Go to Today
          </Link>
        </div>
      </div>
    </div>
  );
}

// The router types a boundary error as unknown since 1.170: anything can be
// thrown. Nothing here reads it as an Error, so the type is all that changes.
function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="mx-auto flex min-h-dvh max-w-md items-center px-[18px] py-6">
      <div>
        <div role="alert">
          <h1 className="serif text-[clamp(40px,10vw,56px)]">We couldn’t load this page</h1>
        </div>
        <button
          type="button"
          onClick={() => {
            router.invalidate();
            reset();
          }}
          className="mt-6 min-h-11 bg-foreground px-5 font-semibold text-[var(--ground)]"
        >
          Try again
        </button>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      },
      // The app's umber ground (--ground-2 in styles.css), matching the manifest.
      { name: "theme-color", content: "#15110d" },
      { title: SITE_NAME_TITLE },
      { name: "description", content: SITE_DESCRIPTION },
      { property: "og:title", content: SITE_NAME_TITLE },
      { property: "og:description", content: SITE_DESCRIPTION },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Full Time" },
      { property: "og:locale", content: "en_GB" },
      { property: "og:url", content: SITE_URL },
      // A real 1200x630 card (public/og-card.png, from the brand mark and
      // wordmark by scripts/generate-brand-images.mjs), so the large card is
      // honest: nothing gets centre-cropped. Routes override title,
      // description and URL through pageSeo(); the image is inherited.
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: SITE_NAME_TITLE },
      { name: "twitter:description", content: SITE_DESCRIPTION },
      { property: "og:image", content: SOCIAL_IMAGE.url },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: String(SOCIAL_IMAGE.width) },
      { property: "og:image:height", content: String(SOCIAL_IMAGE.height) },
      { property: "og:image:alt", content: SOCIAL_IMAGE.alt },
      { name: "twitter:image", content: SOCIAL_IMAGE.url },
      { name: "twitter:image:alt", content: SOCIAL_IMAGE.alt },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "apple-mobile-web-app-title", content: "Full Time" },
      // Site-level structured data. Answer engines resolve an entity from
      // this graph, so the three nodes are cross-referenced by @id rather
      // than repeated inline. Every claim here is checkable against a real
      // surface: the feed URL 200s, the logo file exists, the series is the
      // thing the episodes say they are part of.
      ldJson(siteJsonLd()),
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/manifest.webmanifest" },
      // Favicons from scripts/generate-brand-images.mjs. The SVG is the
      // simplified mark on the umber tile, legible on light and dark tabs;
      // the .ico is for browsers and crawlers that ask for /favicon.ico.
      { rel: "icon", href: "/favicon.ico", sizes: "48x48" },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "icon", href: "/favicon-32.png", type: "image/png", sizes: "32x32" },
      { rel: "icon", href: "/favicon-16.png", type: "image/png", sizes: "16x16" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png", sizes: "180x180" },
      // Podcast/feed autodiscovery. This is how Apple Podcasts, Spotify and
      // every feed reader find the show from the site alone.
      {
        rel: "alternate",
        type: "application/rss+xml",
        title: "Full Time - AI Pundit football shows",
        href: `${SITE_URL}/api/public/feed.rss`,
      },
      // The answer hub's Atom feed. Discovery for feed readers and crawlers;
      // the hub itself is deliberately not in the app's navigation.
      {
        rel: "alternate",
        type: "application/atom+xml",
        title: "Answers about Full Time",
        href: `${SITE_URL}/answers/feed.xml`,
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

// Route head scripts run again on client navigation. Both loaders belong
// to the document and share the guard for private sign-in and billing links.
const POSTHOG_INIT = guardAnalytics(
  "(function(){var s=document.createElement('script');s.async=true;s.src='https://us-assets.i.posthog.com/static/array.js';s.onload=function(){window.posthog.init('phc_uNKPzXzC9QCgkZo2VcTmpwVTNuKtZpghXdeuA5ciBBaz',{api_host:'https://us.i.posthog.com',person_profiles:'identified_only',capture_pageview:true,capture_pageleave:true});window.posthog.register({product:'full_time'});};document.head.appendChild(s);})();",
);

function RootShell({ children }: { children: ReactNode }) {
  return (
    // The first script marks this element before React arrives.
    <html lang="en-GB" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: ANSWERED_MARK_SCRIPT }} />
        {shareCountingSince() && (
          <script dangerouslySetInnerHTML={{ __html: SHARE_ARRIVAL_INIT }} />
        )}
        {/* Account callbacks must be recognised before loading either analytics library. */}
        <script dangerouslySetInnerHTML={{ __html: GOOGLE_TAG_INIT }} />
        <script dangerouslySetInnerHTML={{ __html: POSTHOG_INIT }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // Back can replace the match while React is still attaching the old
  // outlet. Retire its Suspense boundary with the route, without remounting
  // Today's player when only a voice or match parameter changes.
  const activeRoute = useRouterState({ select: (state) => state.matches[1]?.routeId });
  const wideLayout = pathname === "/receipts";
  // The answer hub is reading copy, so it gets a comfortable measure.
  const readingLayout = pathname === "/answers" || pathname.startsWith("/answers/");
  // The four tabs fit one screen and never scroll, so they carry no footer.
  const oneScreenTab =
    pathname === "/" ||
    pathname === "/youre-on" ||
    pathname === "/following" ||
    pathname === "/settings";

  useEffect(() => startShareCount(playerStore.onComplete), []);

  useEffect(() => {
    if (!hasClientSupabaseConfig()) return;
    let previous: string | null | undefined;
    return watchSession((event, session) => {
      const owner = session && !session.user.is_anonymous ? session.user.id : null;
      if (event === "SIGNED_OUT" || (previous && previous !== owner)) forgetArchiveVisit();
      const initial = previous === undefined && event === "INITIAL_SESSION";
      const changed = previous !== owner;
      previous = owner;
      // Supabase replays SIGNED_IN on foregrounding. Refreshing the entire
      // cache can replace an optimistic follow or voice while its save is in flight.
      if (initial || (!changed && event !== "USER_UPDATED")) return;
      // Every route loader is public. An auth event can arrive while the
      // browser is still hydrating the server-rendered match. Re-running
      // those loaders would discard it before the controls attach.
      if (!owner) return;
      const refresh = changed
        ? ["entitlement", "waitlist", "pundit-preference", "follows"]
        : ["entitlement"];
      for (const key of refresh)
        void queryClient.invalidateQueries({ queryKey: [key, owner], exact: true });
    });
  }, [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      {/* One screen, no page scroll. The screen region can still scroll as
            a last resort, for legal text or when a listener zooms in, but no
            tab is allowed to need it at a phone's default size. */}
      <div className="app-frame relative">
        <a
          href="#screen"
          className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-sm focus:bg-card focus:px-4 focus:py-3"
        >
          Skip to content
        </a>
        <AppHeader />
        <ConsentBanner />
        {/* Full width, so a legacy page that does need the last-resort
              scroll scrolls wherever the pointer is; the column sits inside. */}
        <div
          id="screen"
          tabIndex={-1}
          className="relative z-[1] flex min-h-0 w-full flex-1 flex-col overflow-y-auto overscroll-contain"
        >
          <div
            // Today and You’re on run edge to edge, with their own gutter on each row.
            // Teams does the same from 768px. Every other route keeps a
            // column whose text starts at the header's own margin on a phone.
            className={`mx-auto flex w-full flex-1 flex-col ${
              pathname === "/" || pathname === "/youre-on"
                ? ""
                : wideLayout
                  ? "max-w-6xl px-[var(--gutter)]"
                  : readingLayout
                    ? "max-w-[calc(40rem+2*var(--gutter))] px-[var(--gutter)]"
                    : pathname === "/following"
                      ? "max-w-md px-[var(--gutter)] md:max-w-none"
                      : `max-w-[calc(34rem+2*var(--gutter))] px-[var(--gutter)] ${
                          pathname === "/settings" ? "settings-column" : ""
                        }`
            }`}
          >
            {pathname === "/" ? (
              <Outlet key={activeRoute} />
            ) : (
              <main className="flex flex-1 flex-col">
                <Outlet key={activeRoute} />
              </main>
            )}
            {!oneScreenTab && <SiteFooter />}
          </div>
        </div>
        <MiniPlayer onToday={pathname === "/"} />
        <BottomNav />
      </div>
    </QueryClientProvider>
  );
}
