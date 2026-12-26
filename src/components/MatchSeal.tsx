import { useHydrated } from "@tanstack/react-router";
import { useId, useMemo } from "react";
import { clubInks } from "@/lib/club-colours";
import { sealPlate, sealTrack, sealWeave, type SealSide } from "@/lib/match-seal";
import { cn } from "@/lib/utils";

/** The engraved seal around the score (`src/lib/match-seal.ts`).
 *
 *  The plate, the 90-minute track and the numerals render on the server.
 *  The weave, about a hundred kilobytes of path data, is drawn in the
 *  browser after hydration rather than sent in every page.
 *
 *  The seal sits over the seam of the split board, so its plate is a solid
 *  disc. Both scores print in full cream, win or draw. It reads its size
 *  from `--seal`, set by whatever places it. */
export function MatchSeal({
  seed,
  homeTeam,
  awayTeam,
  homeScore,
  awayScore,
  awayInk,
  className,
}: {
  seed: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: number | null;
  awayScore: number | null;
  /** The away half's weave colour when the board shows that club in its
   *  other colour, so the ring matches the half beside it. */
  awayInk?: string;
  className?: string;
}) {
  const mounted = useHydrated();
  // The same on the server and in the browser. Letters, digits and dashes only:
  // it goes inside url(#...).
  const scope = `-${useId().replace(/[^\w-]/g, "")}`;
  const known = homeScore != null && awayScore != null;
  const weave = useMemo(() => {
    if (!mounted) return "";
    const away: SealSide = awayInk
      ? { weave: awayInk, weaveWidth: 0.42, thread: null, rim: null }
      : clubInks(awayTeam);
    return sealWeave(
      {
        seed,
        homeGoals: homeScore ?? 0,
        awayGoals: awayScore ?? 0,
        home: clubInks(homeTeam),
        away,
      },
      scope,
    );
  }, [mounted, scope, seed, homeTeam, awayTeam, homeScore, awayScore, awayInk]);
  // Memoised as one string: the parent re-renders on every playback tick,
  // and rebuilding a hundred-kilobyte string four times a second is waste.
  const markup = useMemo(
    () => ({ __html: sealPlate(seed, scope) + weave + sealTrack() }),
    [seed, scope, weave],
  );
  // Two digits on either side need a smaller figure to stay inside the ring.
  const scale = !known ? 0.24 : homeScore! > 9 || awayScore! > 9 ? 0.3 : 0.41;
  return (
    <div
      className={cn(
        "match-seal relative aspect-square overflow-hidden rounded-full bg-[var(--seal-ground)]",
        className,
      )}
      aria-hidden
    >
      <svg
        viewBox="0 0 200 200"
        className="absolute inset-[2%] h-[96%] w-[96%]"
        focusable="false"
        // Built only from numbers and fixed colours (match-seal.ts).
        dangerouslySetInnerHTML={markup}
      />
      <div
        className="serif absolute inset-0 flex items-center justify-center gap-[0.12em] pb-[0.07em] leading-none tracking-normal text-ink"
        style={{ fontSize: `calc(var(--seal) * ${scale})` }}
      >
        {known ? (
          <>
            <span>{homeScore}</span>
            <i className="block w-[0.195em] border-t-[0.055em] border-current" />
            <span>{awayScore}</span>
          </>
        ) : (
          <span>v</span>
        )}
      </div>
    </div>
  );
}
