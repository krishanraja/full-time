type Issue = { group: string; ids: string[] };
type Values = ReadonlyMap<string, unknown>;
const count = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

// Use the same checks for a newly assembled pack and older, sealed proof.
// Missing fields do not imply zero. A complete location split also supplies
// a bound when a source did not give a separate shot total.
export function inconsistentMeasurements(values: Values) {
  const issues: Issue[] = [];
  const valid = (id: string) => !values.has(id) || count(values.get(id));
  for (const side of ["home", "away"]) {
    const group = side + "_shots";
    const ids = ["shots", "sot", "blocked", "shots_inside_box", "shots_outside_box"].map(
      (key) => `stats.${side}_${key}`,
    );
    const [shots, target, blocked, inside, outside] = ids.map((id) => values.get(id));
    const split = count(inside) && count(outside) ? inside + outside : undefined;
    const total = shots ?? split;
    if (
      !ids.every(valid) ||
      (count(total) &&
        ((count(split) && split !== total) ||
          (count(inside) && inside > total) ||
          (count(outside) && outside > total) ||
          (count(target) && target > total) ||
          (count(blocked) && blocked > total) ||
          (count(target) && count(blocked) && target + blocked > total)))
    ) {
      issues.push({
        group,
        ids: [
          ...ids,
          `derived.${side}_inside_box_percent`,
          `derived.${side}_conversion`,
          "derived.match_shots",
          "derived.match_shots_on_target",
          "derived.match_blocked",
        ],
      });
    }
    for (const key of ["corners", "saves"]) {
      const id = `stats.${side}_${key}`;
      if (!valid(id))
        issues.push({
          group: side + "_" + key,
          ids: [
            id,
            "derived.match_" + key,
            ...(key === "saves" ? [`derived.${side}_gk_saves`] : []),
          ],
        });
    }
  }
  const possession = ["stats.home_possession", "stats.away_possession"];
  const [home, away] = possession.map((id) => values.get(id));
  if (
    !possession.every(valid) ||
    (count(home) && home > 100) ||
    (count(away) && away > 100) ||
    // Allow one point of rounding when both sides are whole percentages.
    (count(home) && count(away) && Math.abs(home + away - 100) > 1)
  ) {
    issues.push({ group: "possession", ids: possession });
  }
  return issues;
}
