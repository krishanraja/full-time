import { memo, useMemo, type CSSProperties, type ReactNode } from "react";
import { crestNeedsPlate, nameEm, splitGrounds, weaveInk } from "@/lib/match-split";
import { clubDisplayName } from "@/lib/premier-league";
import { cn } from "@/lib/utils";
import { ClubCrest } from "./ClubCrest";
import { CrestDisc } from "./CrestDisc";
import { MatchSeal } from "./MatchSeal";

export type SplitFixture = {
  homeTeam: string;
  awayTeam: string;
  homeScore: number | null;
  awayScore: number | null;
  homeCrest?: string | null;
  awayCrest?: string | null;
};

/** A crest on its club's ground. The provider's image is shown as it is,
 *  never recoloured or cropped. Three crests disappear on their own colour
 *  and keep a cream plate; a missing or failed crest shows the club's
 *  initials on that plate. */
function SplitCrest({ club, crest, bg }: { club: string; crest?: string | null; bg: string }) {
  const plate = (
    <CrestDisc club={club} crest={null} ring={false} plain className="absolute inset-0" />
  );
  if (!crest || crestNeedsPlate(club, bg)) {
    return (
      <CrestDisc club={club} crest={crest} ring={false} plain className="match-split-crest" />
    );
  }
  return <ClubCrest src={crest} className="match-split-crest" fallback={plate} />;
}

/** The split board: the home club's colour on the left and the away club's
 *  on the right, each name set large at the foot of its half, and the seal
 *  with the score over the seam (`src/lib/match-split.ts`).
 *
 *  It fills whatever box it is given and sizes everything from that box, so
 *  the same board serves Today, the full player and a recap. Decorative:
 *  whoever places it says the match in words nearby. */
export const MatchSplit = memo(function MatchSplit({
  fixture,
  seed,
  crests = true,
  className,
  children,
}: {
  fixture: SplitFixture;
  /** The drop id, so a match always draws the same seal. */
  seed: string;
  /** Crests show only where the surface already carried them. */
  crests?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const split = useMemo(
    () => splitGrounds(fixture.homeTeam, fixture.awayTeam),
    [fixture.homeTeam, fixture.awayTeam],
  );
  const sides = [
    { club: fixture.homeTeam, crest: fixture.homeCrest, ground: split.home },
    { club: fixture.awayTeam, crest: fixture.awayCrest, ground: split.away },
  ];
  return (
    <div className={cn("match-split", className)} aria-hidden>
      <div>
        {sides.map(({ club, crest, ground }, index) => (
          <div
            key={index}
            className="match-split-half"
            style={{ background: ground.bg, color: ground.ink }}
          >
            {crests && <SplitCrest club={club} crest={crest} bg={ground.bg} />}
            <span
              className="match-split-name serif"
              style={{ "--em": nameEm(club).toFixed(2) } as CSSProperties}
            >
              {clubDisplayName(club).replace("'", "’")}
            </span>
          </div>
        ))}
        <MatchSeal
          seed={seed}
          homeTeam={fixture.homeTeam}
          awayTeam={fixture.awayTeam}
          homeScore={fixture.homeScore}
          awayScore={fixture.awayScore}
          awayInk={split.away.swapped ? weaveInk(split.away.bg) : undefined}
          className="match-split-seal"
        />
        {children}
      </div>
    </div>
  );
});

/** A match in miniature for a list row: two small blocks in the grounds the
 *  board would take for this pair, home then away. */
export function PairBlocks({
  homeTeam,
  awayTeam,
  className,
}: {
  homeTeam: string;
  awayTeam: string;
  className?: string;
}) {
  const split = splitGrounds(homeTeam, awayTeam);
  return (
    <span
      className={cn("inline-flex h-7 shrink-0 border border-[var(--pitch-line)]", className)}
      aria-hidden
    >
      <span className="w-2.5" style={{ background: split.home.bg }} />
      <span className="w-2.5" style={{ background: split.away.bg }} />
    </span>
  );
}
