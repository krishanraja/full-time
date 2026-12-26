import { coverageDateShortLabel } from "@/lib/london-date";
import { isValidDropId } from "@/lib/published-show";
import { renderPunditShareCard } from "@/lib/pundit/share-card.server";
import { matchLabel, showFrom } from "@/lib/today-show-model";
import { getPublicToday, parsePunditId } from "./editorial-public.server";

const empty = (status: number) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store" } });

/** Draws the picture for a published show when it is asked for. Reading the
 *  show through the public release check means a withheld or withdrawn show has
 *  no picture, and nothing is stored. It is the same read the page's tags use:
 *  some older shows only have their match name there. */
export async function showCard(params: { id: string; file: string }) {
  const pundit = parsePunditId(/^([a-z]+)\.png$/.exec(params.file)?.[1]);
  if (!pundit || !isValidDropId(params.id)) return empty(404);
  try {
    const drop = params.id.toLowerCase();
    const show = showFrom(await getPublicToday(pundit, drop));
    const match = matchLabel(show?.fixture);
    // A missing voice falls back to another one. Its picture has its own address.
    if (!show || !match || show.variant.drop_id !== drop || show.variant.pundit_id !== pundit)
      return empty(404);
    const card = await renderPunditShareCard({
      punditId: pundit,
      title: match,
      portableLine: show.variant.title,
      coverageDate: `${coverageDateShortLabel(show.coverageDate)} ${show.coverageDate.slice(0, 4)}`,
    });
    return new Response(card, {
      headers: {
        "Content-Type": "image/png",
        "Content-Length": String(card.byteLength),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-cache",
      },
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        message: "show_card_failed",
        dropId: params.id,
        pundit,
        error: error instanceof Error ? error.name : "Unknown",
      }),
    );
    return empty(503);
  }
}
