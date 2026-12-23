import { PUNDIT_SPECS } from "./specs";
import { PUNDIT_IDS, type PunditId } from "./types";

export type EvaluationSlot = {
  match_id: string;
  pundit_id: PunditId;
  spec_version: number;
};

/** The database retains prior versions alongside the current six. Callers
 * select one frozen harness. Within it only one current script fills a slot. */
export function evaluationCoverage<T extends EvaluationSlot>(
  matchIds: readonly string[],
  rows: readonly T[],
) {
  const slots = new Map(matchIds.map((id) => [id, new Set(PUNDIT_IDS)]));
  const current: T[] = [];
  let duplicate = false;
  for (const row of rows) {
    const missing = slots.get(row.match_id);
    if (!missing || row.spec_version !== PUNDIT_SPECS[row.pundit_id]?.version) continue;
    if (missing.delete(row.pundit_id)) current.push(row);
    else duplicate = true;
  }
  return {
    current,
    missing: new Map([...slots].filter(([, pundits]) => pundits.size > 0)),
    duplicate,
  };
}
