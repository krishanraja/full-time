// Public XML sitemap (sitemaps.org 0.9).
// File is named `sitemap[.]xml.ts` for the same reason as feed[.]rss.ts:
// TanStack Router's file-based routing otherwise turns a bare "." into a "/"
// path segment, and crawlers expect the literal /sitemap.xml. Referenced from
// public/robots.txt.
//
// Static entries are real indexable public surfaces. `/feed` redirects to
// Today and therefore does not belong in the sitemap.
// Episode entries are generated from real `episodes` rows, never hardcoded, so
// the same publication and match checks apply as on the archive page.

import { createFileRoute } from "@tanstack/react-router";
import { SITE_URL } from "@/lib/site-url";
import { answerSitemapEntries } from "@/lib/answers";

// Below the sitemap protocol limit. Switch to a sitemap index if this grows.
const EPISODE_LIMIT = 5000;
const STATIC_PAGES_LASTMOD = "2026-12-22";

function escapeXml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// <lastmod> accepts W3C Datetime; date-only is the common, unambiguous form.
function lastmodDate(iso: string): string | null {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function urlXml(path: string, lastmod: string | null): string {
  return [
    "<url>",
    `<loc>${escapeXml(`${SITE_URL}${path}`)}</loc>`,
    `<lastmod>${lastmod ?? STATIC_PAGES_LASTMOD}</lastmod>`,
    "</url>",
  ].join("");
}

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => {
        const { legacyIndex } = await import("@/lib/api/legacy-index.server");
        const rows = (await legacyIndex(EPISODE_LIMIT)) ?? [];
        // Today follows the daily edition. The archive follows the legacy catalogue.
        const newestEpisodeDate = rows[0] ? lastmodDate(rows[0].publishedAt) : null;

        const xml = [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
          urlXml("/", null),
          urlXml("/archive", newestEpisodeDate),
          urlXml("/waitlist", null),
          // /pro is a truthful pre-launch and existing-subscriber page. New
          // checkout remains disabled.
          urlXml("/pro", null),
          // The unlisted AI Pundit results page is noindex.
          // Static copy. Listed because legal pages are a trust signal
          // engines look for, not because they are traffic. /settings, /following and /auth are
          // deliberately absent: they are noindex or personalised.
          urlXml("/legal/privacy", null),
          urlXml("/legal/terms", null),
          // The answer hub: unlinked from the app's navigation, so the sitemap
          // is one of the ways it is found. lastmod is each post's dateModified.
          ...answerSitemapEntries().map((entry) => urlXml(entry.path, entry.lastmod)),
          ...rows.map((row) => urlXml(`/episode/${row.id}`, lastmodDate(row.publishedAt))),
          "</urlset>",
        ].join("");

        return new Response(xml, {
          status: 200,
          headers: { "Content-Type": "application/xml; charset=utf-8" },
        });
      },
    },
  },
});
