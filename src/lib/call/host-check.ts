import type { ClubTable } from "./club-table";

/** What the host says once both sides of a call are in.
 *
 *  Fixed rules, no model. Each fan writes a few words about what they said;
 *  the host finds the subject, states what the league table shows about it,
 *  and says plainly when the table cannot help. It never decides who won an
 *  argument that points cannot settle, and it never guesses.
 *
 *  So a call costs nothing to check, no sentence can hold an invented number,
 *  and nothing a fan types can change what the host is willing to say. */

type Checkable = "title" | "europe" | "safety" | "defeats" | "wins" | "draws" | "goals" | "place";
type Beyond = "owners" | "referee" | "manager" | "transfers";

/** Read in this order: the first subject found is the one the host takes. */
const CHECKABLE: ReadonlyArray<readonly [Checkable, RegExp, string]> = [
  ["europe", /\b(top (four|five|4|5)|champions league|europe(an)?|europa)\b/, "Europe"],
  [
    "safety",
    /\b(stay(ing|ed)? up|surviv\w*|relegat\w*|go(ing)? down|the drop|bottom (three|3)|safety|(be|are|re|is) safe)\b/,
    "going down",
  ],
  [
    "title",
    /\b(title|champions|win(ning)? (the|this) league|won (the|this) league|top of the (league|table))\b/,
    "the title",
  ],
  ["defeats", /\b(lost|lose|losing|loss|losses|defeats?|beaten)\b/, "the defeats"],
  ["draws", /\b(draws?|drew|drawn|drawing)\b/, "the draws"],
  ["goals", /\b(goals?|scor(e|ed|es|ing)|conced\w*|clean sheets?|defen[cs]\w*|leak\w*)\b/, "goals"],
  ["wins", /\b(wins?|won|winning|beat)\b/, "the wins"],
  ["place", /\b(table|points|position|bottom|mid-?table|\d{1,2}(st|nd|rd|th))\b/, "the table"],
];

const BEYOND: ReadonlyArray<readonly [Beyond, RegExp, string]> = [
  ["owners", /\b(owners?|ownership|board|chairman|glazers?|ineos|money|debt)\b/, "the owners"],
  [
    "referee",
    /\b(refs?|referees?|var|penalt(y|ies)|offside|red cards?|sent off|handball)\b/,
    "the referee",
  ],
  ["manager", /\b(manager|gaffer|coach|sack(ed)?|tactics?|formation|line-?up)\b/, "the manager"],
  ["transfers", /\b(transfers?|signings?|signed|window|buy|bought|sell|sold)\b/, "transfers"],
];

const WORDS =
  "no one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(
    " ",
  );
const inWords = (n: number) => WORDS[n] ?? String(n);
const asNumber = (word: string) => {
  if (/^\d{1,2}$/.test(word)) return Number(word);
  const index = WORDS.indexOf(word);
  return index > 0 ? index : null;
};
const points = (n: number) => `${inWords(n)} point${n === 1 ? "" : "s"}`;
const games = (n: number) => `${n} game${n === 1 ? "" : "s"}`;

export function ordinal(n: number) {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${{ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th"}`;
}

const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
/** "2026-12-28" as "28 December". */
const dayInWords = (day: string) =>
  `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

const plain = (words: string) => words.toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ");
const find = <T>(list: ReadonlyArray<readonly [T, RegExp, string]>, words: string) => {
  const hit = list.find(([, pattern]) => pattern.test(plain(words)));
  return hit ? { subject: hit[0], label: hit[2] } : null;
};

/** What the table shows about one subject, or null when it does not say. */
export function tableFact(subject: Checkable, club: string, t: ClubTable): string | null {
  switch (subject) {
    case "title":
      if (t.rank === 1)
        return t.top
          ? `${club} are top, ${points(t.top)} clear.`
          : `${club} are top, level on points with the club behind them.`;
      return t.top
        ? `${club} are ${ordinal(t.rank)}, ${points(t.top)} behind the leaders.`
        : `${club} are ${ordinal(t.rank)}, level on points with the leaders.`;
    case "europe":
      if (t.rank <= 4) return `${club} are ${ordinal(t.rank)}, inside the top four.`;
      return t.fourth
        ? `${club} are ${ordinal(t.rank)}, ${points(t.fourth)} off the top four.`
        : `${club} are ${ordinal(t.rank)}, level on points with the club in fourth.`;
    case "safety":
      if (t.rank <= 17)
        return t.safety
          ? `${club} are ${ordinal(t.rank)}, ${points(t.safety)} above the bottom three.`
          : `${club} are ${ordinal(t.rank)}, level on points with the bottom three.`;
      return t.safety
        ? `${club} are ${ordinal(t.rank)}, in the bottom three and ${points(t.safety)} from safety.`
        : `${club} are ${ordinal(t.rank)}, in the bottom three, level on points with the club above.`;
    case "defeats":
      return t.lose === null
        ? null
        : `${club} have lost ${inWords(t.lose)} of ${games(t.played)} in the league.`;
    case "wins":
      return t.win === null
        ? null
        : `${club} have won ${inWords(t.win)} of ${games(t.played)} in the league.`;
    case "draws":
      return t.draw === null
        ? null
        : `${club} have drawn ${inWords(t.draw)} of ${games(t.played)} in the league.`;
    case "goals":
      if (t.goalsDiff === null) return null;
      return t.goalsDiff === 0
        ? `${club} have scored as many league goals as they’ve let in.`
        : `${club} have ${t.goalsDiff > 0 ? "scored" : "let in"} ${Math.abs(t.goalsDiff)} more league ${
            Math.abs(t.goalsDiff) === 1 ? "goal" : "goals"
          } than they’ve ${t.goalsDiff > 0 ? "let in" : "scored"}.`;
    case "place":
      return `${club} are ${ordinal(t.rank)} with ${t.points} point${
        t.points === 1 ? "" : "s"
      } from ${games(t.played)}.`;
  }
}

/** A fan's words when they are a count of the season so far and nothing else:
 *  "nine defeats already", "we've lost nine games". One more word could make
 *  the number about another club, a run or a month, so then it is left alone. */
const BARE_COUNT =
  /^(?:(?:we(?:'ve| have)?|that's|it's) )?(?:had |got )?(\w+) (?:league )?(defeats|losses|wins|draws)(?: already| now| so far| this season)?[.!]*$/;
const BARE_RECORD =
  /^we(?:'ve| have) (lost|won|drawn) (\w+) (?:league )?(?:games|matches)(?: already| now| so far| this season)?[.!]*$/;

/** A number a fan gave for something the table counts, checked against it. */
function checkedNumber(name: string, words: string, t: ClubTable) {
  const text = plain(words).trim();
  const count = BARE_COUNT.exec(text);
  const record = BARE_RECORD.exec(text);
  const said = asNumber(count?.[1] ?? record?.[2] ?? "");
  const what = count?.[2] ?? record?.[1];
  if (said === null || !what) return "";
  const real = /^(defeats|losses|lost)$/.test(what)
    ? t.lose
    : /^(wins|won)$/.test(what)
      ? t.win
      : t.draw;
  if (real === null) return "";
  return said === real ? ` ${name} has the number right.` : ` ${name} said ${inWords(said)}.`;
}

export type Side = { name: string; words: string };

/** The host's sentences, in the order they are shown. */
export function hostSays(club: string, table: ClubTable | null, mine: Side, mate: Side): string[] {
  const sides = [mine, mate].map((side) => ({
    ...side,
    check: find(CHECKABLE, side.words),
    beyond: find(BEYOND, side.words),
  }));
  if (!table)
    return [
      "I haven’t got an up-to-date league table, so I can’t check this one.",
      "You two will have to settle it.",
    ];

  // The table is saved overnight, so a match since then is not in it.
  const lines = [`I’m going by the league table saved on ${dayInWords(table.day)}.`];
  const said = new Set<string>();
  const [a, b] = sides as [(typeof sides)[0], (typeof sides)[0]];
  const both = a.check && b.check && a.check.subject === b.check.subject ? a.check : null;
  for (const side of sides) {
    const fact = side.check && tableFact(side.check.subject, club, table);
    if (side.check && fact) {
      const extra = checkedNumber(side.name, side.words, table);
      if (said.has(fact)) {
        if (extra) lines.push(extra.trim());
        continue;
      }
      said.add(fact);
      lines.push(
        `${both ? "You both brought up" : `${side.name} brought up`} ${side.check.label}. ${fact}${extra}`,
      );
    } else if (side.beyond) {
      const line = `I can’t check ${side.beyond.label}. I only have the league table.`;
      if (!said.has(line)) lines.push(line);
      said.add(line);
    }
  }
  // Never leave without one true thing about the club.
  if (!said.size || [...said].every((line) => line.startsWith("I can’t")))
    lines.push(tableFact("place", club, table)!);
  lines.push("The rest is for you two to argue.");
  return lines;
}
