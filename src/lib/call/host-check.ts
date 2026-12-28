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
    /\b(stay(ing|ed)? up|surviv\w*|relegat\w*|go(ing)? down|the drop|bottom (three|3)|safe(ty)?)\b/,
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
  ["place", /\b(table|points?|position|bottom|mid-?table|\d{1,2}(st|nd|rd|th))\b/, "the table"],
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

const COUNTS: Partial<
  Record<Checkable, { patterns: RegExp[]; value: (t: ClubTable) => number | null }>
> = {
  defeats: {
    patterns: [
      /\b(\w+) (?:league )?(?:defeats|losses)\b/,
      /\blost (\w+)(?= (?:games|matches|times)\b)/,
    ],
    value: (t) => t.lose,
  },
  wins: {
    patterns: [/\b(\w+) (?:league )?wins\b/, /\bwon (\w+)(?= (?:games|matches|times)\b)/],
    value: (t) => t.win,
  },
  draws: {
    patterns: [/\b(\w+) (?:league )?draws\b/, /\bdrawn (\w+)(?= (?:games|matches|times)\b)/],
    value: (t) => t.draw,
  },
};

/** Words that make a number about something other than the season so far: a
 *  run, a venue, another season or what is still needed. */
const NOT_THE_SEASON =
  /\b(row|bounce|spin|trot|straight|running|home|away|last|since|month|week|year|cup|need\w*|more|another|to go|next|left|should|could)\b/;

/** A number a fan gave for something the table counts, checked against it. */
function checkedNumber(subject: Checkable, name: string, words: string, t: ClubTable) {
  const rule = COUNTS[subject];
  const real = rule?.value(t) ?? null;
  if (!rule || real === null || NOT_THE_SEASON.test(plain(words))) return "";
  for (const pattern of rule.patterns) {
    const said = asNumber(pattern.exec(plain(words))?.[1] ?? "");
    if (said !== null)
      return said === real ? ` ${name} has the number right.` : ` ${name} said ${inWords(said)}.`;
  }
  return "";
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

  const lines: string[] = [];
  const said = new Set<string>();
  const [a, b] = sides as [(typeof sides)[0], (typeof sides)[0]];
  const both = a.check && b.check && a.check.subject === b.check.subject ? a.check : null;
  for (const side of sides) {
    const fact = side.check && tableFact(side.check.subject, club, table);
    if (side.check && fact) {
      const extra = checkedNumber(side.check.subject, side.name, side.words, table);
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
