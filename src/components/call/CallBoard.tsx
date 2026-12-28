import type { CSSProperties } from "react";
import type { Word } from "@/lib/call/clips";
import type { Ground } from "@/lib/match-split";
import { cn } from "@/lib/utils";

export type BoardSide = {
  name: string;
  /** The colour a voice fills its side with. */
  ground: Ground;
  /** Somebody has spoken here. An empty side has only the outline of a name. */
  full: boolean;
  /** How much of a turn has gone, 0 to 1, while somebody is talking. */
  filling?: number;
  words?: ReadonlyArray<Word>;
  /** How many of `words` have been said. */
  said?: number;
};

/** The board of a call: one side for each person. The split board of a match
 *  (`MatchSplit`) shows two clubs; this shows two people, and one of them is
 *  empty until somebody speaks. Only people get a side, never the host. */
export function CallBoard({ sides, wide }: { sides: BoardSide[]; wide?: number }) {
  return (
    <div className={cn("call-board", sides.length > 2 && "call-board-many")}>
      {sides.map((side, index) => {
        const filling = side.filling !== undefined;
        const covered = (side.filling ?? 0) > 0.2;
        return (
          <div
            key={index}
            className={cn(
              "call-side",
              side.full && "is-full",
              filling && "is-filling",
              filling && covered && "is-covered",
              wide === index && "is-wide",
              wide !== undefined && wide !== index && "is-narrow",
            )}
            style={
              {
                "--bg": side.ground.bg,
                "--on": side.ground.ink,
                "--fill": side.filling ?? 0,
              } as CSSProperties
            }
          >
            {filling && <i aria-hidden className="call-fill" />}
            {side.words && (
              <p className="call-words serif">
                {side.words.map(([at, word], place) => (
                  <span
                    key={`${at}-${place}`}
                    className={place < (side.said ?? 0) ? "is-said" : ""}
                  >
                    {word}{" "}
                  </span>
                ))}
              </p>
            )}
            <span className="call-name serif">{side.name}</span>
          </div>
        );
      })}
    </div>
  );
}
