import { Fragment } from "react";
import { curly } from "@/lib/utils";

/** A match as a line of type, "Man City 5-3 Sunderland": the score never
 *  breaks across two lines, and an apostrophe is a real one. The words are
 *  the stored label's own. */
export function MatchLine({ label }: { label: string }) {
  return curly(label)
    .split(/(\d+-\d+)/)
    .map((part, index) =>
      index % 2 ? (
        <span key={index} className="whitespace-nowrap">
          {part}
        </span>
      ) : (
        <Fragment key={index}>{part}</Fragment>
      ),
    );
}
