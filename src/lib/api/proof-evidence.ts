import { coverageDateShortLabel, londonDate } from "@/lib/london-date";
import { calendarDay } from "@/lib/published-show";
import { estimateProvider, expectedGoalsId, isXg } from "@/lib/pundit/expected-goals";
import type { EvidenceItem } from "@/lib/pundit/types";

function whole(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function name(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && !/^af_\d+$/.test(value);
}

type EvidenceIndex = ReadonlyMap<string, EvidenceItem | null>;

function side(teams: EvidenceIndex, which: "home" | "away") {
  return teams.get(`match.${which}_team`)?.value;
}

const actions = new Map([
  ["goal", "Goal by"],
  ["penalty_goal", "Penalty scored by"],
  ["penalty_miss", "Penalty missed by"],
  ["yellow", "Yellow card for"],
  ["second_yellow", "Second yellow card for"],
  ["red", "Red card for"],
  ["var", "VAR check involving"],
]);

// The sealed label describes roles. The tuple separately licenses the names.
// Use both, so an outgoing player can never become a scorer or an assist.
function matchEvent({ label, value, kind }: EvidenceItem, index: EvidenceIndex) {
  if (kind !== "fact" || !Array.isArray(value) || value.length < 4 || value.length > 5) return null;
  const [minute, added, team, player, other] = value;
  if (!name(team) || (player !== null && !name(player)) || (value.length === 5 && !name(other)))
    return null;
  if (
    (minute !== null && !whole(minute)) ||
    (added !== null && !whole(added)) ||
    (minute === null && added)
  )
    return null;
  const home = side(index, "home");
  const away = side(index, "away");
  if (!name(home) || !name(away) || home === away || (home !== team && away !== team)) return null;
  const time = minute === null ? null : `${minute}${added ? "+" + added : ""}`;
  const parts = /^([a-z_ ]+) event(?:: (.+))?$/.exec(label);
  if (!parts) return null;
  const [, type, detail] = parts;
  if (type === "substitution") {
    const change = player
      ? `${team} bring on ${player}${other ? " for " + other : ""}`
      : other
        ? `${team} take off ${other}`
        : null;
    return change && detail === change ? { time, type, description: change } : null;
  }
  if (type === "own goal") {
    const prefix = `counts as a goal for ${team}, put through his own net by `;
    if (other || !detail?.startsWith(prefix)) return null;
    const by = detail.slice(prefix.length);
    const opponent = team === home ? away : home;
    if (
      !name(opponent) ||
      opponent === team ||
      by !== (player ? `${player} of ${opponent}` : opponent)
    )
      return null;
    return { time, type, description: `Own goal by ${by}, counting for ${team}` };
  }
  if (other && (type !== "goal" || !player)) return null;
  const who = player ? `${player} of ${team}` : team;
  const expected = other ? `${who}, assisted by ${other}` : who;
  const action = actions.get(type);
  // Older packs could carry a bare "goal event" with
  // the scorer and side stored only in the tuple.
  if (!action || (detail === undefined && other) || (detail !== undefined && detail !== expected))
    return null;
  const title = !player && type === "goal" ? "Goal for" : action;
  return { time, type, description: `${title} ${expected}` };
}

function runningScore({ id, label, value, kind, provenance }: EvidenceItem, index: EvidenceIndex) {
  const time = id.slice("derived.score_after_".length).replace("_plus_", "+");
  if (
    kind !== "derived" ||
    !/^\d+(\+\d+)?$/.test(time) ||
    !Array.isArray(value) ||
    value.length !== 2 ||
    !value.every(whole)
  )
    return null;
  // A historical id could lose added time or repeat for two goals.
  // Never infer the order from row position or the score itself.
  const home = side(index, "home");
  const away = side(index, "away");
  const origin = /^match_events\.id=(.+)$/.exec(provenance);
  const row = origin && index.get("event." + origin[1]);
  const goal = row && matchEvent(row, index);
  if (
    !goal ||
    goal.time !== time ||
    !["goal", "penalty_goal", "own goal"].includes(goal.type) ||
    !name(home) ||
    !name(away) ||
    label !== `Score after the goal on ${time} minutes: ${home} ${value[0]}-${value[1]} ${away}`
  )
    return null;
  return `${time}′ · ${home} ${value[0]}–${value[1]} ${away}`;
}

function previousMatch({ id, label, value, kind }: EvidenceItem, index: EvidenceIndex) {
  if (kind !== "fact" || !Array.isArray(value) || !calendarDay(value[0])) return null;
  const kickoff = index.get("match.kickoff")?.value;
  if (
    typeof kickoff !== "string" ||
    !Number.isFinite(Date.parse(kickoff)) ||
    value[0] >= londonDate(new Date(kickoff))
  )
    return null;
  const date = `${coverageDateShortLabel(value[0])} ${value[0].slice(0, 4)} · `;
  if (id.startsWith("h2h.")) {
    const [, home, away, scored, conceded] = value;
    if (
      value.length !== 5 ||
      !name(home) ||
      !name(away) ||
      !whole(scored) ||
      !whole(conceded) ||
      home === away ||
      !(
        (home === side(index, "home") && away === side(index, "away")) ||
        (home === side(index, "away") && away === side(index, "home"))
      ) ||
      label !== `Previous meeting at ${home}`
    )
      return null;
    return `${date}${home} ${scored}–${conceded} ${away}`;
  }
  // The two scores on a form row are always from the named club's
  // perspective, even when it played away.
  const [, scored, conceded] = value;
  if (value.length !== 3 || !whole(scored) || !whole(conceded)) return null;
  const result = scored > conceded ? "won" : scored < conceded ? "lost" : "drew";
  const outcome = /^(.+) (won|lost|drew) (at home to|away to) (.+)$/.exec(label);
  if (!outcome || outcome[2] !== result || !name(outcome[1]) || !name(outcome[4])) return null;
  if (
    outcome[1] !== side(index, id.startsWith("form.home") ? "home" : "away") ||
    outcome[1] === outcome[4]
  )
    return null;
  return `${date}${outcome[1]} ${result} ${scored}–${conceded} ${outcome[3]} ${outcome[4]}`;
}

// Rebuild the scope from the dated rows, including the original "_from_last_N"
// keys. The archived label claimed more than those rows could establish.
const summaryId =
  /^(?:form\.(home|away)_span|derived\.(home|away)_(?:sample_points|points_from_last_(\d+)))$/;
export const isResultContext = (id: string) => /^(?:form\.|h2h\.)/.test(id) || summaryId.test(id);

function resultSummary(item: EvidenceItem, index: EvidenceIndex, summary: RegExpExecArray) {
  const which = (summary[1] ?? summary[2]) as "home" | "away";
  const club = side(index, which);
  const span = index.get(`form.${which}_span`);
  if (!name(club) || span?.kind !== "fact" || !Array.isArray(span.value) || span.value.length !== 3)
    return null;
  const [count, start, end] = span.value;
  if (
    !whole(count) ||
    count < 1 ||
    count > 5 ||
    !calendarDay(start) ||
    !calendarDay(end) ||
    (summary[3] && Number(summary[3]) !== count)
  )
    return null;
  let points = 0;
  const dates: string[] = [];
  for (let i = 1; i <= count; i++) {
    const row = index.get(`form.${which}_${i}`);
    if (!row || !previousMatch(row, index) || !Array.isArray(row.value)) return null;
    const [date, scored, conceded] = row.value;
    if (
      !calendarDay(date) ||
      !whole(scored) ||
      !whole(conceded) ||
      (dates.length && date >= dates[dates.length - 1])
    )
      return null;
    dates.push(date);
    points += scored > conceded ? 3 : scored === conceded ? 1 : 0;
  }
  if (start !== dates.at(-1) || end !== dates[0] || index.has(`form.${which}_${count + 1}`))
    return null;
  if (summary[2] && (item.kind !== "derived" || item.value !== points)) return null;
  const when = (day: string) => `${coverageDateShortLabel(day)} ${day.slice(0, 4)}`;
  const range = start === end ? when(start) : `${when(start)} to ${when(end)}`;
  const total = summary[2] ? `${points} ${points === 1 ? "point" : "points"} in ` : "";
  return `${club} · ${total}${count} recorded ${count === 1 ? "match" : "matches"} (${range})`;
}

// Older sealed packs stored the primary feed's xG as a fact. Read the
// original source and recompute differences without altering the archive.
function expectedGoalsLine(item: EvidenceItem, index: EvidenceIndex) {
  const direct = /^(?:stats\.|estimate\..+_)(home|away)_xg$/.exec(item.id);
  if (direct) {
    const team = side(index, direct[1] as "home" | "away");
    const primary = item.id.startsWith("stats.");
    const provider = estimateProvider(primary ? item.source : item.model);
    if (!name(team) || !provider || !isXg(item.value)) return null;
    return primary
      ? `${team} · ${item.value} expected goals (${provider} estimate)`
      : `${team} · ${item.value} expected goals (estimate from ${provider})`;
  }
  if (item.id === "derived.xg_difference") {
    const home = index.get("stats.home_xg");
    const away = index.get("stats.away_xg");
    const provider = estimateProvider(home?.source);
    if (
      !provider ||
      provider !== estimateProvider(away?.source) ||
      provider !== estimateProvider(item.source) ||
      !isXg(home?.value) ||
      !isXg(away?.value) ||
      Number((home.value - away.value).toFixed(2)) !== item.value
    )
      return null;
    const club = side(index, item.value >= 0 ? "home" : "away");
    if (!name(club)) return null;
    return item.value === 0
      ? `Expected goals were level (${provider} estimate)`
      : `${club} ahead by ${Math.abs(item.value)} expected goals (${provider} estimate)`;
  }
  const which = item.id === "derived.home_xg_disagreement" ? "home" : "away";
  const team = side(index, which);
  if (!name(team)) return null;
  const models = new Map<string, number>();
  for (const [id, source] of index) {
    if (!id.startsWith("estimate.") || !id.endsWith(`_${which}_xg`)) continue;
    const model = estimateProvider(source?.model);
    if (!model || models.has(model) || !isXg(source?.value)) return null;
    models.set(model, source.value);
  }
  const spread = Number((Math.max(...models.values()) - Math.min(...models.values())).toFixed(2));
  if (models.size < 2 || spread !== item.value) return null;
  return `${team} · Expected goals estimates differ by ${spread} (${[...models.keys()].join(", ")})`;
}

export function evidenceLine(item: EvidenceItem, index: EvidenceIndex): string | null {
  if (typeof item.label !== "string" || !item.label.trim()) return null;
  if (expectedGoalsId(item.id)) return expectedGoalsLine(item, index);
  if (item.id.startsWith("event.")) {
    const event = matchEvent(item, index);
    if (!event) return null;
    return event.time === null ? event.description : `${event.time}′ · ${event.description}`;
  }
  if (item.id.startsWith("derived.score_after_")) return runningScore(item, index);
  if (/^(form\.(home|away)|h2h\.meeting)_\d+$/.test(item.id)) return previousMatch(item, index);
  const summary = summaryId.exec(item.id);
  if (summary) return resultSummary(item, index, summary);
  const values = Array.isArray(item.value) ? item.value : [item.value];
  const recorded = values.filter((v) =>
    typeof v === "string"
      ? v.trim() !== ""
      : typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)),
  );
  if (!recorded.length) return null;
  const line = `${item.label}: ${recorded.join(", ")}`;
  if (item.kind !== "estimate") return line;
  const model = estimateProvider(item.model);
  if (!model) return null;
  // Current packs already name the model in the label. Keep older labels
  // unambiguous when they carry the attribution in the model field only.
  return item.label.includes(model) && /estimat/i.test(item.label)
    ? line
    : `${line} (estimate from ${model})`;
}
