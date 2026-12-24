import { previousResults, validResult } from "./dated-results.ts";
import { sha256Hex } from "./hash.ts";
import { estimateProvider, isXg } from "./expected-goals.ts";
import { inconsistentMeasurements } from "./measurement-integrity.ts";
import type { EvidenceItem, EvidencePack } from "./types";

export function evidenceHash(pack: EvidencePack) {
  return sha256Hex(
    JSON.stringify({
      facts: pack.facts,
      derivations: pack.derivations,
      unavailable: pack.unavailableEvidence,
    }),
  );
}

export type StructuredMatchInput = {
  /** Validated independent counted measurements, with private raw-ledger lineage. */
  intakeEvidence?: { facts: EvidenceItem[]; unavailable: string[] };
  match: {
    id: string;
    homeTeam: string;
    awayTeam: string;
    homeScore: number;
    awayScore: number;
    kickoffAt: string;
    competition: string;
    source: string;
  };
  events: Array<{
    id: string;
    type:
      | "goal"
      | "own_goal"
      | "penalty_goal"
      | "penalty_miss"
      | "yellow"
      | "red"
      | "second_yellow"
      | "sub"
      | "var";
    minute: number | null;
    addedTime?: number | null;
    team: string | null;
    player: string | null;
    /** Who assisted the goal. Only ever set for a plain goal.
     *
     *  The provider stores this in the same column it uses for the incoming
     *  player on a substitution, which the ingest de-inverts. Reading it for a
     *  substitution would name the man who went off as the assister, and no
     *  gate could catch it, because he is a real player who really was on the
     *  pitch. A penalty is excluded too: whatever the provider puts there, it
     *  is not an assist in the sense a pundit means it. */
    assist?: string | null;
    /** Provider detail. For a substitution this carries the outgoing player as
     *  "off:Name", which is the only record of who left the pitch. */
    detail?: string | null;
    source: string;
  }>;
  stats?: {
    homeXg?: number | null;
    awayXg?: number | null;
    homeShots?: number | null;
    awayShots?: number | null;
    homeShotsOnTarget?: number | null;
    awayShotsOnTarget?: number | null;
    homeShotsInsideBox?: number | null;
    awayShotsInsideBox?: number | null;
    homeShotsOutsideBox?: number | null;
    awayShotsOutsideBox?: number | null;
    homePossession?: number | null;
    awayPossession?: number | null;
    homeCorners?: number | null;
    awayCorners?: number | null;
    homeSaves?: number | null;
    awaySaves?: number | null;
    homeBlocked?: number | null;
    awayBlocked?: number | null;
    source: string;
  };
  /** Who kept goal, and whether he was still there at the end.
   *
   *  Ingested since August for an angle on the legacy path, and never read by
   *  the live one. It matters because saves are recorded for a side and not for
   *  a player, so a pundit cannot attribute one without the pack saying who was
   *  in goal for all ninety minutes. */
  goalkeepers?: {
    home?: { name: string | null; subbed: boolean | null };
    away?: { name: string | null; subbed: boolean | null };
  };
  /** Where these two stood in the league once this result was in the table.
   *
   *  Two clubs, not twenty: a full table is about three thousand characters
   *  per league and a step reads the pack roughly a hundred and seventy times.
   *
   *  Its presence is what licenses a positional statement at all. The reader
   *  only supplies it from a snapshot captured at or after kickoff, so a table
   *  from before the match never reaches here, and an absent table leaves the
   *  consequence gate exactly as shut as it has always been. */
  /** Which round of the league this was.
   *
   *  It belongs with the season facts rather than the table ones, because it
   *  is true whether or not a standings snapshot exists and it licenses
   *  nothing positional on its own. "Seven games in" is a fact about the
   *  calendar; "seventh in the table" is a fact about the table. */
  matchday?: number | null;
  /** Numbers from models other than the licensed feed's own.
   *
   *  Every one enters the pack as an estimate with its model named, whatever
   *  the source's rights posture: who may use a number and what the number is
   *  are separate questions, and a scraped expected-goals figure would still
   *  be a model's output with a signed licence behind it.
   *
   *  More than one is the point rather than redundancy. Two models disagreeing
   *  about whether a chance was good is a better line than either number
   *  alone, and it is the one thing a single feed can never produce. */
  estimates?: Array<{
    sourceId: string;
    model: string;
    rightsBasis?: string;
    homeXg?: number | null;
    awayXg?: number | null;
  }>;
  table?: {
    capturedAt: string;
    home?: { rank: number | null; points: number | null; played: number | null };
    away?: { rank: number | null; points: number | null; played: number | null };
  };
  /** What each side did before this match, and what these two have done to
   *  each other. The pack has always held one match in isolation, which is
   *  structurally why judges keep calling the analysis a truism: with ninety
   *  minutes and nothing else, "early goals settle games" is the only shape of
   *  observation available. Both of these were already in the database and
   *  reached nobody. */
  form?: {
    home: PriorMatch[];
    away: PriorMatch[];
  };
  headToHead?: PriorMeeting[];
  feedsAgree?: boolean | null;
};

export type PriorMatch = {
  date: string;
  opponent: string;
  venue: "home" | "away";
  goalsFor: number;
  goalsAgainst: number;
};

export type PriorMeeting = {
  date: string;
  homeTeam: string;
  awayTeam: string;
  homeGoals: number;
  awayGoals: number;
};

const unavailableEvidence = [
  "pressing triggers or pressing shapes",
  "rest defence, overloads, spacing or off-ball rotations",
  "body shape, scanning, positioning or unrecorded player decisions",
  "coaching intent",
  "dressing-room dynamics, confidence, leadership or effort",
  "complete fixture history, streaks or consecutive results",
  "film-specific tactical mechanisms",
  "recruitment, PSR, ownership, injury or transfer context without a licensed source",
];

function fact(
  id: string,
  label: string,
  value: EvidenceItem["value"],
  source: string,
  provenance: string,
): EvidenceItem {
  return { id, kind: "fact", label, value, source, provenance };
}

function derived(
  id: string,
  label: string,
  value: EvidenceItem["value"],
  source: string,
  provenance: string,
  formula: string,
): EvidenceItem {
  return { id, kind: "derived", label, value, source, provenance, formula };
}

/** A number a model produced, not a number anyone counted.
 *
 *  docs/05-content-safety.md requires the product to distinguish a model
 *  estimate from an observed fact, and until this kind existed the pack had no
 *  way to express the difference. Expected goals is why it matters: carried as
 *  a plain fact it is indistinguishable from a shot count, which is how a
 *  pundit ends up saying a side "should have scored two" as though someone had
 *  counted them.
 *
 *  The model is named in the item and repeated in the label, because the label
 *  is what the writer reads. */
function estimate(
  id: string,
  label: string,
  value: EvidenceItem["value"],
  model: string,
  provenance: string,
): EvidenceItem {
  return {
    id,
    kind: "estimate",
    label: `${label} (estimated by ${model}, not counted)`,
    value,
    source: model,
    provenance,
    model,
  };
}

function finite(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** The outgoing player in a substitution, which the provider records as
 *  "off:Name" in the detail field. */
export function outgoingPlayer(detail: string | null | undefined): string | null {
  const match = /^\s*off\s*:\s*(.+)$/i.exec(detail ?? "");
  return match ? match[1].trim() : null;
}

/** Writers and judges read the same evidence, so a line either of them can read
 *  two ways puts them in direct contradiction and no repair round can settle
 *  it. Both event kinds below were ambiguous exactly that way.
 *
 *  An own goal is recorded against the team it counts FOR, while the player
 *  named is the one who put it into his own net, so he plays for the other
 *  side. A substitution names only the player arriving, and the provider keeps
 *  the departing one in a detail field the pack used to discard. */
function eventLabel(
  event: {
    type: string;
    team: string | null;
    player: string | null;
    detail?: string | null;
    assist?: string | null;
  },
  homeTeam: string,
  awayTeam: string,
): string {
  if (/own[_\s-]?goal/i.test(event.type) && event.team) {
    const conceding = event.team === homeTeam ? awayTeam : homeTeam;
    const player = event.player ? `${event.player} of ${conceding}` : conceding;
    return `own goal event: counts as a goal for ${event.team}, put through his own net by ${player}`;
  }
  // A substitution names only the player arriving, so "sub event: Caicedo"
  // reads identically whether he came on or went off. He did both in this
  // fixture, at different times.
  if (/^sub/i.test(event.type)) {
    const off = outgoingPlayer(event.detail);
    const team = event.team ?? "the side";
    if (event.player && off)
      return `substitution event: ${team} bring on ${event.player} for ${off}`;
    if (event.player) return `substitution event: ${team} bring on ${event.player}`;
    if (off) return `substitution event: ${team} take off ${off}`;
  }
  // Who made the goal is the second most interesting fact about it, and the
  // pack has been throwing it away since it was first ingested.
  //
  // The first version of this required an assist as well as a scorer, so an
  // UNASSISTED goal fell through to the bare fallback below and reached the
  // writer as the four characters "goal event" - no scorer, no side. That is
  // what quarantined the 2026-09-20 drop: Manchester City 5-3 Sunderland had
  // two unassisted goals, so two of its eight arrived nameless and sideless,
  // every one of the six pundits reconstructed the scoreline by hand, and two
  // judges reading the same pack reconstructed two different ones (3-3 and 4-3
  // at minute 59, where it was in fact 4-3). All six variants failed
  // factual_entailment, which is why the run's own diagnostic read "every
  // pundit failed the same harnesses, which points at a shared input".
  //
  // So the rule is now the general one rather than the goal-shaped one: an
  // event names its player and its side whenever it knows them, whatever its
  // type. The bare fallback is for an event that genuinely carries neither,
  // and a label that says only "yellow event" or "var event" is a prompt to
  // speculate rather than a fact to cite.
  const team = event.team ?? "the side";
  if (event.type === "goal" && event.player) {
    const scorer = `goal event: ${event.player} of ${team}`;
    return event.assist ? `${scorer}, assisted by ${event.assist}` : scorer;
  }
  if (event.player) return `${event.type} event: ${event.player} of ${team}`;
  if (event.team) return `${event.type} event: ${team}`;
  return `${event.type} event`;
}

/** The score after each goal, so nobody has to reconstruct it.
 *
 *  `match.home_score` and `match.away_score` are the FINAL score and the pack
 *  carried nothing else, so a writer describing the state of the game at the
 *  hour mark had to count goal events itself and hope the judge counted the
 *  same way. It did not: see the note in `eventLabel`. The Reporter's spec
 *  lists "score progression" as its first evidence preference and the pack has
 *  never supplied it.
 *
 *  This is arithmetic over events the pack already states, so it is `derived`
 *  rather than `fact`, and it carries the running totals as values so the
 *  numeric licence covers a writer who says "four-three" about the 59th
 *  minute. Own goals count for the team the provider records them against,
 *  which is the team they benefit - the same convention `eventLabel` uses. */
type TimedGoal = StructuredMatchInput["events"][number] & { minute: number };

function orderedGoals({ match, events }: StructuredMatchInput): TimedGoal[] {
  const goals: TimedGoal[] = [];
  let home = 0;
  let away = 0;
  for (const event of events) {
    if (!["goal", "penalty_goal", "own_goal"].includes(event.type)) continue;
    const { minute } = event;
    const added = event.addedTime ?? 0;
    if (
      minute == null ||
      !Number.isSafeInteger(minute) ||
      minute < 0 ||
      !Number.isSafeInteger(added) ||
      added < 0
    )
      return [];
    if (event.team === match.homeTeam) home++;
    else if (event.team === match.awayTeam) away++;
    else return [];
    goals.push({ ...event, minute });
  }
  if (home !== match.homeScore || away !== match.awayScore) return [];
  // The second half starts at minute 46 even after 45+5.
  return goals.sort((a, b) => a.minute - b.minute || (a.addedTime ?? 0) - (b.addedTime ?? 0));
}

function scoreProgression(goals: TimedGoal[], homeTeam: string, awayTeam: string): EvidenceItem[] {
  let home = 0;
  let away = 0;
  const scores: EvidenceItem[] = [];
  for (const [index, goal] of goals.entries()) {
    if (goal.team === homeTeam) home++;
    else away++;
    const added = goal.addedTime ?? 0;
    // The feed gives us no ordering within a minute. Count both for the
    // next known score but attribute no intermediate state to either goal.
    const tied = (other?: TimedGoal) =>
      other?.minute === goal.minute && (other.addedTime ?? 0) === added;
    if (tied(goals[index - 1]) || tied(goals[index + 1])) continue;
    const time = added ? `${goal.minute}+${added}` : String(goal.minute);
    scores.push(
      derived(
        `derived.score_after_${time.replace("+", "_plus_")}`,
        `Score after the goal on ${time} minutes: ${homeTeam} ${home}-${away} ${awayTeam}`,
        [home, away],
        goal.source,
        `match_events.id=${goal.id}`,
        "goals for each side through this minute including added time",
      ),
    );
  }
  return scores;
}

const intakeStatKeys: Record<string, keyof NonNullable<StructuredMatchInput["stats"]>> = {
  "stats.home_shots": "homeShots",
  "stats.away_shots": "awayShots",
  "stats.home_shots_inside_box": "homeShotsInsideBox",
  "stats.away_shots_inside_box": "awayShotsInsideBox",
  "stats.home_shots_outside_box": "homeShotsOutsideBox",
  "stats.away_shots_outside_box": "awayShotsOutsideBox",
  "stats.home_sot": "homeShotsOnTarget",
  "stats.away_sot": "awayShotsOnTarget",
  "stats.home_possession": "homePossession",
  "stats.away_possession": "awayPossession",
  "stats.home_corners": "homeCorners",
  "stats.away_corners": "awayCorners",
  "stats.home_saves": "homeSaves",
  "stats.away_saves": "awaySaves",
  "stats.home_blocked": "homeBlocked",
  "stats.away_blocked": "awayBlocked",
};
export function intakeConflicts(input: StructuredMatchInput) {
  return (input.intakeEvidence?.facts ?? []).flatMap((item) => {
    const key = intakeStatKeys[item.id];
    const existing = key && input.stats?.[key];
    return typeof existing === "number" && existing !== item.value
      ? [
          {
            id: item.id,
            reason: "sources_disagree" as const,
            product: { value: existing, source: input.stats!.source },
            snapshot: { value: item.value, source: item.source },
          },
        ]
      : [];
  });
}

export function buildEvidencePack(input: StructuredMatchInput, version = 1): EvidencePack {
  const { match } = input;
  const stats = input.stats ? { ...input.stats } : undefined;
  const conflicts = intakeConflicts(input);
  const withheld = new Set(conflicts.map((item) => item.id));
  // Remove both disagreeing observations before any arithmetic. Dependent
  // derivations remain absent because their counted inputs are unavailable.
  // A disputed count invalidates arithmetic over its companions, even
  // when they make the older total recoverable by simple addition.
  const counts = new Map<string, unknown>(conflicts.map(({ id }) => [id, undefined]));
  for (const [id, key] of Object.entries(intakeStatKeys)) {
    if (stats?.[key] != null && !withheld.has(id)) counts.set(id, stats[key]);
  }
  for (const item of input.intakeEvidence?.facts ?? []) {
    if (!withheld.has(item.id)) counts.set(item.id, item.value);
  }
  // Check the union before attaching isolated intake facts. A supplemental
  // count can contradict a different field without sharing its ID.
  const inconsistent = inconsistentMeasurements(counts);
  for (const issue of inconsistent) for (const id of issue.ids) withheld.add(id);
  for (const id of withheld)
    if (stats && intakeStatKeys[id]) Object.assign(stats, { [intakeStatKeys[id]]: null });
  const facts: EvidenceItem[] = [
    fact("match.home_team", "Home team", match.homeTeam, match.source, "matches.home_team_id"),
    fact("match.away_team", "Away team", match.awayTeam, match.source, "matches.away_team_id"),
    fact("match.home_score", "Home score", match.homeScore, match.source, "matches.home_score"),
    fact("match.away_score", "Away score", match.awayScore, match.source, "matches.away_score"),
    fact("match.kickoff", "Kickoff", match.kickoffAt, match.source, "matches.kickoff_at"),
    fact("match.competition", "Competition", match.competition, match.source, "matches.league_id"),
  ];

  if (finite(input.matchday)) {
    facts.push(
      fact(
        "match.matchday",
        "League round",
        input.matchday,
        match.source,
        "match_context.matchday",
      ),
    );
  }

  if (input.feedsAgree != null) {
    facts.push(
      fact(
        "match.feeds_agree",
        "Independent score feeds agree",
        input.feedsAgree,
        "cross-feed verification",
        "match_context.feeds_agree",
      ),
    );
  }

  for (const event of input.events) {
    // The rule about which events can carry an assister lives here as well as
    // in the reader, because the pack is what a claim cites. A caller that
    // passes one on a substitution gets it ignored rather than licensed.
    const assist = event.type === "goal" ? (event.assist ?? null) : null;
    facts.push(
      fact(
        `event.${event.id}`,
        eventLabel({ ...event, assist }, match.homeTeam, match.awayTeam),
        // The outgoing player belongs in the value, not only the label: the
        // entity licence is built from values, so a name that appears only in
        // prose would be read as invented.
        [
          event.minute,
          event.addedTime ?? null,
          event.team,
          event.player,
          ...(outgoingPlayer(event.detail) ? [outgoingPlayer(event.detail)] : []),
          ...(assist ? [assist] : []),
        ],
        event.source,
        `match_events.id=${event.id}`,
      ),
    );
  }

  const statEntries: Array<[string, string, number | null | undefined]> = [
    ["stats.home_shots", "Home shots", stats?.homeShots],
    ["stats.away_shots", "Away shots", stats?.awayShots],
    ["stats.home_shots_inside_box", "Home shots from inside the box", stats?.homeShotsInsideBox],
    ["stats.away_shots_inside_box", "Away shots from inside the box", stats?.awayShotsInsideBox],
    ["stats.home_shots_outside_box", "Home shots from outside the box", stats?.homeShotsOutsideBox],
    ["stats.away_shots_outside_box", "Away shots from outside the box", stats?.awayShotsOutsideBox],
    ["stats.home_sot", "Home shots on target", stats?.homeShotsOnTarget],
    ["stats.away_sot", "Away shots on target", stats?.awayShotsOnTarget],
    ["stats.home_possession", "Home possession", stats?.homePossession],
    ["stats.away_possession", "Away possession", stats?.awayPossession],
    ["stats.home_corners", "Home corners", stats?.homeCorners],
    ["stats.away_corners", "Away corners", stats?.awayCorners],
    ["stats.home_saves", "Home saves", stats?.homeSaves],
    ["stats.away_saves", "Away saves", stats?.awaySaves],
    // Blocked shots are the nearest thing to a chance-quality signal that the
    // provider still sends. A shot blocked by a defender never reached the
    // keeper, so shots minus blocked is closer to what a side actually made
    // than the shot count the scoreline gets argued with.
    ["stats.home_blocked", "Home shots blocked by the defence", stats?.homeBlocked],
    ["stats.away_blocked", "Away shots blocked by the defence", stats?.awayBlocked],
  ];
  for (const [id, label, value] of statEntries) {
    if (finite(value)) facts.push(fact(id, label, value, stats?.source ?? "unknown", id));
  }

  const goals = orderedGoals(input);
  const derivations = scoreProgression(goals, match.homeTeam, match.awayTeam);

  // Each dated result licenses its opponent and score. An incomplete
  // cache cannot establish what a team did in every intervening fixture.
  const outcome = (goalsFor: number, goalsAgainst: number) =>
    goalsFor > goalsAgainst ? "won" : goalsFor < goalsAgainst ? "lost" : "drew";

  for (const [side, team, sample] of [
    ["home", match.homeTeam, input.form?.home ?? []],
    ["away", match.awayTeam, input.form?.away ?? []],
  ] as const) {
    const matches = previousResults(sample, match.kickoffAt).filter(
      (prior) =>
        validResult(prior.goalsFor, prior.goalsAgainst) &&
        prior.opponent?.trim() &&
        prior.opponent !== team &&
        (prior.venue === "home" || prior.venue === "away"),
    );
    matches.forEach((prior, index) => {
      // The label carries the meaning and the value carries the licence, so
      // stating the scoreline in both doubles the pack for nothing. Every judge
      // call carries the whole pack, and the pack nearly doubling took a single
      // pundit's step from 32 cents to 71 and over its ceiling.
      facts.push(
        fact(
          `form.${side}_${index + 1}`,
          `${team} ${outcome(prior.goalsFor, prior.goalsAgainst)} ${prior.venue === "home" ? "at home to" : "away to"} ${prior.opponent}`,
          [prior.date.slice(0, 10), prior.goalsFor, prior.goalsAgainst],
          "database-verified",
          "matches",
        ),
      );
    });
    if (!matches.length) continue;
    // A missing fixture has no row to disagree with. Describe only the
    // results here and bind the points total to their individual IDs.
    facts.push(
      fact(
        `form.${side}_span`,
        `${team} results in this dated sample`,
        [
          matches.length,
          matches[matches.length - 1].date.slice(0, 10),
          matches[0].date.slice(0, 10),
        ],
        "database-verified",
        "matches",
      ),
    );
    const points = matches.reduce(
      (total, prior) =>
        total +
        (prior.goalsFor > prior.goalsAgainst ? 3 : prior.goalsFor === prior.goalsAgainst ? 1 : 0),
      0,
    );
    derivations.push(
      derived(
        `derived.${side}_sample_points`,
        `${team} points from ${matches.length} recorded ${matches.length === 1 ? "match" : "matches"}`,
        points,
        "database-verified",
        matches.map((_, i) => `form.${side}_${i + 1}`).join(","),
        "3 per win, 1 per draw",
      ),
    );
  }

  const meetings = previousResults(input.headToHead ?? [], match.kickoffAt).filter(
    (meeting) =>
      validResult(meeting.homeGoals, meeting.awayGoals) &&
      ((meeting.homeTeam === match.homeTeam && meeting.awayTeam === match.awayTeam) ||
        (meeting.homeTeam === match.awayTeam && meeting.awayTeam === match.homeTeam)),
  );
  meetings.forEach((meeting, index) => {
    facts.push(
      fact(
        `h2h.meeting_${index + 1}`,
        `Previous meeting at ${meeting.homeTeam}`,
        [
          meeting.date.slice(0, 10),
          meeting.homeTeam,
          meeting.awayTeam,
          meeting.homeGoals,
          meeting.awayGoals,
        ],
        "database-verified",
        "h2h_cache",
      ),
    );
  });

  // What the two sides produced between them.
  //
  // A pundit reaches for the match total naturally: "twenty-four shots between
  // these two" says how open the game was in a way neither side's figure does.
  // On 2026-09-04 that exact sentence was refused, because 24 is not in the pack
  // even though 14 and 10 both are. Stating the totals is cheaper and more
  // honest than teaching the licence gate to accept arithmetic, and it gives six
  // writers another figure to differ over.
  for (const [key, label, home, away] of [
    ["shots", "Shots in the match", stats?.homeShots, stats?.awayShots],
    [
      "shots_on_target",
      "Shots on target in the match",
      stats?.homeShotsOnTarget,
      stats?.awayShotsOnTarget,
    ],
    ["corners", "Corners in the match", stats?.homeCorners, stats?.awayCorners],
    ["saves", "Saves in the match", stats?.homeSaves, stats?.awaySaves],
    ["blocked", "Shots blocked in the match", stats?.homeBlocked, stats?.awayBlocked],
  ] as const) {
    if (!finite(home) || !finite(away)) continue;
    const column = key === "shots_on_target" ? "sot" : key;
    derivations.push(
      derived(
        `derived.match_${key}`,
        label,
        home + away,
        stats?.source ?? "provider",
        `stats.home_${column},stats.away_${column}`,
        `home_${column} + away_${column}`,
      ),
    );
  }

  const provider = estimateProvider(stats?.source);
  if (stats && provider) {
    for (const [id, team, value] of [
      ["stats.home_xg", match.homeTeam, stats.homeXg],
      ["stats.away_xg", match.awayTeam, stats.awayXg],
    ] as const) {
      if (isXg(value))
        derivations.push({
          ...estimate(id, `${team} expected goals`, value, provider, id),
          source: stats.source,
        });
    }
    if (isXg(stats.homeXg) && isXg(stats.awayXg)) {
      derivations.push({
        ...estimate(
          "derived.xg_difference",
          "Home expected goals minus away expected goals",
          Number((stats.homeXg - stats.awayXg).toFixed(2)),
          provider,
          "stats.home_xg,stats.away_xg",
        ),
        source: stats.source,
        formula: "round(home_xg - away_xg, 2)",
      });
    }
  }

  // Not expected goals, and it must never be called that. It is the closest
  // honest measure of chance quality the feed still carries, and chance quality
  // is exactly what the judges keep rejecting scripts for failing to establish:
  // fourteen efforts from outside the box and fourteen from inside it are the
  // same number and a different match.
  const shotLocation = [
    {
      side: "home" as const,
      label: "Home",
      inside: stats?.homeShotsInsideBox,
      outside: stats?.homeShotsOutsideBox,
    },
    {
      side: "away" as const,
      label: "Away",
      inside: stats?.awayShotsInsideBox,
      outside: stats?.awayShotsOutsideBox,
    },
  ];
  for (const { side, label, inside, outside } of shotLocation) {
    if (!stats || !finite(inside) || !finite(outside)) continue;
    const total = inside + outside;
    if (total <= 0) continue;
    derivations.push(
      derived(
        // Stated as whole percent, because that is how a pundit says it out
        // loud. Given 0.286 the writer reaches for "under thirty percent", and
        // thirty is a number the evidence does not carry, so the numeric
        // licence refuses the script. Give it a figure it can speak exactly.
        `derived.${side}_inside_box_percent`,
        `${label} percentage of shots taken from inside the box`,
        Math.round((inside / total) * 100),
        stats.source,
        `stats.${side}_shots_inside_box,stats.${side}_shots_outside_box`,
        "round(100 * shots_inside_box / (shots_inside_box + shots_outside_box))",
      ),
    );
  }

  // How long a side had to respond to a goal.
  //
  // "Ipswich had eighty-one minutes to solve it" is subtraction from two
  // numbers the evidence carries, the goal's minute and the ninety a match
  // lasts, but the numeric licence sees only an eighty-one that appears
  // nowhere and refuses the script. Writers reach for this constantly, because
  // it is how anyone describes an early goal, so the pack states it.
  const goalMinutes = goals.map((goal) => goal.minute);
  if (goalMinutes.length && goalMinutes.every((minute) => minute > 0 && minute <= 90)) {
    const first = goalMinutes[0];
    const last = goalMinutes[goalMinutes.length - 1];
    derivations.push(
      derived(
        "derived.minutes_after_opening_goal",
        "Minutes of normal time played after the opening goal",
        90 - first,
        "derived",
        "match_events.minute",
        "90 - opening_goal_minute",
      ),
    );
    if (last !== first) {
      derivations.push(
        derived(
          "derived.minutes_after_last_goal",
          "Minutes of normal time played after the last goal",
          90 - last,
          "derived",
          "match_events.minute",
          "90 - last_goal_minute",
        ),
      );
    }
  }

  // Preserve the source and rights basis privately in the sealed pack.
  // A source can have a number for one side only. Compare distinct models
  // on the same side, in a stable order independent of database row order.
  const sources = [...(input.estimates ?? [])].sort((a, b) =>
    a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0,
  );
  for (const [side, team] of [
    ["home", match.homeTeam],
    ["away", match.awayTeam],
  ] as const) {
    const values: { model: string; value: number; id: string }[] = [];
    for (const source of sources) {
      const value = side === "home" ? source.homeXg : source.awayXg;
      const model = estimateProvider(source.model);
      const basis = source.rightsBasis;
      if (
        !isXg(value) ||
        !model ||
        !/^[a-z0-9_-]{1,64}$/i.test(source.sourceId) ||
        (basis !== "licensed" && basis !== "public-domain" && basis !== "unlicensed")
      )
        continue;
      const id = `estimate.${source.sourceId}_${side}_xg`;
      derivations.push({
        ...estimate(
          id,
          `${team} expected goals`,
          value,
          model,
          `${source.sourceId}:${match.homeTeam} v ${match.awayTeam}`,
        ),
        estimateSource: { id: source.sourceId, basis },
      });
      values.push({ model, value, id });
    }
    if (
      values.length < 2 ||
      new Set(values.map((x) => x.model.toLowerCase())).size !== values.length
    )
      continue;
    const numbers = values.map((entry) => entry.value);
    const spread = Number((Math.max(...numbers) - Math.min(...numbers)).toFixed(2));
    if (spread < 0.3) continue;
    derivations.push({
      ...estimate(
        `derived.${side}_xg_disagreement`,
        `How far the models are apart on ${team} expected goals`,
        spread,
        values.map((entry) => entry.model).join(", "),
        values.map((entry) => entry.id).join(","),
      ),
      formula: "highest model estimate minus lowest",
    });
  }

  // The league table, for these two clubs alone.
  //
  // This is the first thing the pack has ever carried that can support a
  // sentence about the season. Everything it carries is a figure the snapshot
  // states: a rank, a points total, a number of matches played, and the gap
  // between the two. It says nothing about what any of that means, because
  // what it means depends on matches remaining, other clubs' fixtures and
  // qualification rules, and the snapshot carries none of those.
  const table = input.table;
  for (const [side, team, standing] of [
    ["home", match.homeTeam, table?.home],
    ["away", match.awayTeam, table?.away],
  ] as const) {
    if (!standing) continue;
    const provenance = `standings_snapshots.captured_at=${table?.capturedAt ?? "unknown"}`;
    if (finite(standing.rank)) {
      facts.push(
        fact(
          `table.${side}_rank`,
          `${team} position in the table`,
          standing.rank,
          "api-football",
          provenance,
        ),
      );
    }
    if (finite(standing.points)) {
      facts.push(
        fact(`table.${side}_points`, `${team} points`, standing.points, "api-football", provenance),
      );
    }
    if (finite(standing.played)) {
      facts.push(
        fact(
          `table.${side}_played`,
          `${team} matches played`,
          standing.played,
          "api-football",
          provenance,
        ),
      );
    }
  }
  if (finite(table?.home?.points) && finite(table?.away?.points)) {
    derivations.push(
      derived(
        "derived.table_points_gap",
        "Points between these two in the table",
        Math.abs(table.home.points - table.away.points),
        "api-football",
        "table.home_points,table.away_points",
        "absolute difference of the two points totals",
      ),
    );
  }

  // Saves are recorded for a side and never for a player. The writer is told
  // that in the system prompt and no gate enforces it, so putting a keeper's
  // name in the pack beside a saves figure would invite exactly the
  // attribution the prompt forbids and nothing would catch it.
  //
  // So the attribution is a licensed derivation rather than a bare name. It
  // exists only when the same man kept goal for the whole match, and its
  // formula says plainly what has been done. A keeper who was substituted, or
  // whose substitution is unrecorded, produces nothing at all: unknown is
  // treated as subbed, because half a match of saves attributed to one of two
  // keepers is the error this is here to prevent.
  //
  // The name sits in the label, not the value. The entity licence reads both,
  // and a number is what the value is for.
  for (const [side, keeper, saves] of [
    ["home", input.goalkeepers?.home, stats?.homeSaves],
    ["away", input.goalkeepers?.away, stats?.awaySaves],
  ] as const) {
    if (!keeper?.name || keeper.subbed !== false || !finite(saves)) continue;
    derivations.push(
      derived(
        `derived.${side}_gk_saves`,
        `Saves by ${keeper.name}`,
        saves,
        stats?.source ?? "provider",
        `stats.${side}_saves,match_context.${side}_gk_name`,
        `stats.${side}_saves, attributed to the goalkeeper who played the whole match`,
      ),
    );
  }

  if (finite(stats?.homeShots) && stats.homeShots > 0) {
    derivations.push(
      derived(
        "derived.home_conversion",
        "Home goals per shot",
        Number((match.homeScore / stats.homeShots).toFixed(3)),
        stats.source,
        "match.home_score,stats.home_shots",
        "round(home_score / home_shots, 3)",
      ),
    );
  }
  if (finite(stats?.awayShots) && stats.awayShots > 0) {
    derivations.push(
      derived(
        "derived.away_conversion",
        "Away goals per shot",
        Number((match.awayScore / stats.awayShots).toFixed(3)),
        stats.source,
        "match.away_score,stats.away_shots",
        "round(away_score / away_shots, 3)",
      ),
    );
  }

  // Intake can fill an absent counted fact, never arbitrate a disagreement.
  for (const item of input.intakeEvidence?.facts ?? []) {
    if (
      item.kind !== "fact" ||
      !/^stats\.(home|away)_(shots|sot|possession|corners|saves|blocked|shots_inside_box|shots_outside_box)$/.test(
        item.id,
      ) ||
      typeof item.value !== "number" ||
      !Number.isFinite(item.value) ||
      item.value < 0 ||
      !item.provenance.startsWith("snapshot:")
    )
      throw new Error("Invalid independent intake fact");
    if (withheld.has(item.id)) continue;
    const existing = facts.find((fact) => fact.id === item.id);
    if (existing && existing.value !== item.value)
      throw new Error(`Independent evidence conflicts with product fact: ${item.id}`);
    if (!existing) facts.push(item);
  }
  const pack = {
    id: `${match.id}:evidence:v${version}`,
    matchId: match.id,
    version,
    createdAt: new Date().toISOString(),
    facts,
    derivations,
    unavailableEvidence: [
      ...unavailableEvidence,
      ...(input.intakeEvidence?.unavailable ?? []),
      ...inconsistent.map((item) => `inconsistent_counts:${item.group}`),
      ...conflicts.map(
        (item) =>
          `sources_disagree:${item.id}; both observations and dependent derivations withheld`,
      ),
    ],
  };
  evidenceById(pack);
  return pack;
}

export function evidenceById(pack: EvidencePack): ReadonlyMap<string, EvidenceItem> {
  const index = new Map<string, EvidenceItem>();
  for (const item of [...pack.facts, ...pack.derivations]) {
    if (index.has(item.id)) throw new Error(`Duplicate evidence reference: ${item.id}`);
    index.set(item.id, item);
  }
  return index;
}
