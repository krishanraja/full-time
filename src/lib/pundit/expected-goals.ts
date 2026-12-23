import type { EvidenceItem } from "./types";

// The primary feed identifies the provider. It does not give us a named
// sub-model. Preserve that distinction, including for older sealed packs.
export function estimateProvider(name: unknown) {
  if (typeof name !== "string") return null;
  const value = name.trim();
  if (
    !value ||
    value.length > 100 ||
    !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ()'’.,&%_-]*$/u.test(value) ||
    /^(?:unknown|database(?:-verified)?|provider|unavailable|derived|n\/a)$/i.test(value)
  )
    return null;
  return /^api[- ]?football$/i.test(value) ? "API-Football" : value;
}

export const expectedGoalsId = (id: string) =>
  /^(?:stats\.(?:home|away)_xg|estimate\..+_(?:home|away)_xg|derived\.(?:xg_difference|(?:home|away)_xg_disagreement))$/.test(
    id,
  );

export function isXg(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function sourceRegister(items: readonly EvidenceItem[]) {
  const sources = new Map<
    string,
    { id: string; model: string; basis: NonNullable<EvidenceItem["estimateSource"]>["basis"] }
  >();
  for (const item of items) {
    if (!/^estimate\..+_(home|away)_xg$/.test(item.id)) continue;
    const source = item.estimateSource;
    const model = estimateProvider(item.model);
    if (
      !source?.id ||
      !/^[a-z0-9_-]{1,64}$/i.test(source.id) ||
      (item.id !== `estimate.${source.id}_home_xg` &&
        item.id !== `estimate.${source.id}_away_xg`) ||
      !model ||
      item.kind !== "estimate" ||
      !["licensed", "public-domain", "unlicensed"].includes(source.basis)
    )
      throw new Error(
        "Incomplete estimate attribution. Recheck the sealed source and rights basis.",
      );
    const previous = sources.get(source.id);
    if (previous && (previous.model !== model || previous.basis !== source.basis))
      throw new Error("Conflicting estimate attribution.");
    sources.set(source.id, { id: source.id, model, basis: source.basis });
  }
  return [...sources.values()];
}

const expectedGoals = /\b(?:xg|expected[- ]goals?)\b/i;
const assertsOutcome =
  /\b(?:(?:should|ought to|deserved to) have scored|deserved (?:the )?(?:to win|win|victory))\b/i;
const caveat =
  /\b(?:cannot|(?:can|doesn|didn|isn|wasn|don|won)['’]t|(?:does|did|do|is|was|can|will) not|never)\b[^,]{0,50}$/i;
const fractionalCount =
  /\b(?:\d+\.\d+|\w+[ -]point(?:[ -](?:nought|zero|oh|one|two|three|four|five|six|seven|eight|nine))+)\s+(?:total )?(?:shots?|goals?|corners?|saves?|attempts?)(?!\s+(?:per|above|below|over|under|a game)\b)\b/i;

/** A model can suggest chance quality. A figure in the pack does not
 * license the same number as an event count or prove a deserved result. */
export function expectedGoalsFailure(text: string, hasEstimate: boolean, claim = false) {
  const named = expectedGoals.test(text);
  if (named && !hasEstimate) return "An expected goals statement needs an attributed estimate.";
  if (claim && hasEstimate && !named && !/\b(?:models?|estimat\w*)\b/i.test(text))
    return "Identify an expected goals estimate before using it as evidence.";
  if (fractionalCount.test(text)) return "A recorded event count cannot be fractional.";
  // Keep decimals intact and assess the statement that makes the link.
  for (const sentence of text.split(/[?!\n]|\.(?!\d)/)) {
    if (!expectedGoals.test(sentence) && !(claim && hasEstimate)) continue;
    const outcome = assertsOutcome.exec(sentence);
    if (outcome && !caveat.test(sentence.slice(0, outcome.index)))
      return "An expected goals estimate cannot establish a deserved result or a required goal tally.";
  }
}
