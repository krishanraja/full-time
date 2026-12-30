import { londonDate } from "../london-date.ts";
import { calendarDay } from "../published-show.ts";

/** Prior results from the cache are examples. Even the latest three
 * verified rows cannot establish that a fixture in between wasn't missed. */
function matchDay(value: unknown) {
  if (typeof value !== "string" || !calendarDay(value.slice(0, 10))) return null;
  if (value.length === 10) return value;
  if (!/T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? londonDate(date) : null;
}

export function previousResults<T extends { date: string }>(rows: readonly T[], kickoffAt: string) {
  const cutoff = matchDay(kickoffAt);
  if (!cutoff) return [];
  const byDate = new Map<string, T | null>();
  for (const row of rows) {
    const day = matchDay(row?.date);
    if (!day || day >= cutoff) continue;
    // Two different results for a single club on one day are ambiguous.
    byDate.set(day, byDate.has(day) ? null : { ...row, date: day });
  }
  return [...byDate.values()]
    .filter((item): item is T => !!item)
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function validResult(home: unknown, away: unknown) {
  return [home, away].every(
    (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0,
  );
}

// Limit the patterns to fixtures and outcomes. Consecutive saves and
// "their last three minutes" are statements about an individual match.
const count = String.raw`(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)`;
const result = String.raw`(?:wins?|victor(?:y|ies)|draws?|defeats?|loss(?:es)?|clean sheets?)`;
const game = String.raw`(?:games?|matches|match|meetings?|fixtures?|encounters?|results?)`;
const competition = String.raw`(?:(?:home|away|league|premier league|competitive) )*`;
const sampled = String.raw`(?:(?:recorded|listed|stored|available|checked|dated) )*`;
// "Seven points from six matches" is the league table, which counts every game.
// The same words about the games "before" this one are a run of results.
const before = String.raw` (?:before|coming into|going into|heading into)\b`;
const historyPatterns = [
  new RegExp(
    String.raw`\b(?:no|without|${count}) (?:an? |any )?${competition}${result} (?:in|from) (?:their )?${count}(?= ${competition}${game}\b|${before}|\s*(?:[.,;:!?]|$))`,
    "i",
  ),
  new RegExp(
    String.raw`\b(?:no|zero|nil|${count}) points? from (?:their )?${count}(?: ${competition}${game})?${before}`,
    "i",
  ),
  new RegExp(
    String.raw`\b(?:came|come|arrived|entered)\b[^.!?]{0,40}\b(?:no|zero|nil|${count}) points? from (?:their )?${count}\b(?! recorded)`,
    "i",
  ),
  new RegExp(
    String.raw`\b(?:won|lost|drawn|drew) (?:both|all ${count}|every one) (?:of )?(?:their |the )?${competition}${game}${before}`,
    "i",
  ),
  new RegExp(
    String.raw`\b(?:last|past|previous|prior) (?:${count} )?${sampled}${competition}${game}\b`,
    "i",
  ),
  new RegExp(
    String.raw`\b(?:last|previous) time (?:\w+ ){0,4}(?:met|played|faced|hosted|visited|out)\b`,
    "i",
  ),
  new RegExp(
    String.raw`\b(?:won|lost|drawn|drew|winning|losing|drawing) (?:(?:all|both) (?:of )?)?(?:their |the )?(?:last|previous|past) ${count}\b`,
    "i",
  ),
  new RegExp(
    String.raw`\b(?:straight|consecutive|successive|back to back) ${competition}(?:${result}|${game})\b`,
    "i",
  ),
  new RegExp(
    String.raw`\b(?:${game}|${result}|(?:won|lost|drawn|drew|winning|losing|drawing) ${count}) (?:in a row|on the bounce|on the trot|straight|running|on end)\b`,
    "i",
  ),
  new RegExp(
    String.raw`\b(?:${game} without (?:a )?(?:${result}|losing|winning)|first ${competition}${result} (?:in|since|for) |run of ${count} ${competition}${result})\b`,
    "i",
  ),
  /\b(?:unbeaten|undefeated|winless|(?:winning|losing) (?:streak|run)|(?:haven t|hasn t|not) (?:won|lost|drawn|beaten [\p{L} ]{1,40}) (?:in|since|for))\b/iu,
];

export function historyFailure(text: string) {
  const normalized = text.replace(/[-–‑'’\s]+/g, " ");
  if (historyPatterns.some((pattern) => pattern.test(normalized))) {
    return "Dated results cannot establish a streak or a complete fixture list. Cite a dated match or explicitly scope the comparison to the recorded sample.";
  }
}
