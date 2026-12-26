import { PERSONALITIES } from "@/components/PersonalitySelector";
import type { PublicToday } from "@/lib/api/editorial-public.server";
import { absoluteUrl, pageSeo } from "./seo";
import { matchLabel, showFrom } from "./today-show-model";

/** The apps that fetch a page only to draw a link's preview. They wait for the
 *  show to be read, where a person gets the page at once. They get the same
 *  page, never different words. */
const LINK_PREVIEW =
  /facebookexternalhit|facebot|twitterbot|whatsapp|slackbot|discordbot|telegrambot|linkedinbot|skypeuripreview|redditbot|pinterest|snapchat|bluesky|mastodon|applebot|iframely|embedly/i;

export function isLinkPreview(userAgent: string | null | undefined) {
  return !!userAgent && LINK_PREVIEW.test(userAgent);
}

/** The path of a show's picture. It sits outside /api/, which robots.txt closes
 *  to the preview services that obey it. */
export function showCardPath(dropId: string, pundit: string) {
  return `/cards/${dropId}/${pundit}.png`;
}

type Opening = { drop?: string; data: PublicToday } | null | undefined;

/** The page tags for a link to one show, or null when the link names no show
 *  or the show could not be read. The caller then keeps the site's own tags. */
export function showPreview(opening: Opening) {
  if (!opening?.drop) return null;
  const show = showFrom(opening.data);
  // Never name one match under a link to another.
  if (!show || show.variant.drop_id !== opening.drop) return null;
  const match = matchLabel(show.fixture);
  const pundit = PERSONALITIES.find((item) => item.id === show.variant.pundit_id);
  if (!match || !pundit) return null;
  const { drop_id: drop, pundit_id: id } = show.variant;
  const seo = pageSeo({
    path: `/?${new URLSearchParams({ drop, pundit: id })}`,
    title: `${match} · ${pundit.name} · Full Time`,
    description: `“${show.variant.title}” A full show about the match from ${pundit.name}, an AI Pundit with a synthetic voice.`,
    image: absoluteUrl(showCardPath(drop, id)),
    imageAlt: `${match}, reviewed by ${pundit.name} on Full Time`,
    imageWidth: 1200,
    imageHeight: 630,
    type: "article",
  });
  // Search engines still see one Today page. Only the preview names the show.
  return { ...seo, links: [{ rel: "canonical", href: absoluteUrl("/") }] };
}
