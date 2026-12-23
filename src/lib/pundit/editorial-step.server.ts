import type { RunMode } from "./daily-orchestrator.server";
import { serviceRpc } from "./service-rest.server";
import type { PunditId } from "./types";

export type EditorialOwner = {
  runId: string;
  claimToken: string;
  mode: RunMode | "editorial";
};

// A missing reply may mean the step is already reserved. Never retry a
// paid operation on that assumption or pass its owner into a model prompt.
export async function startEditorialStep(
  owner: EditorialOwner,
  day: string,
  step: "claims" | `write:${PunditId}` | `record:${PunditId}`,
  revision?: string,
) {
  if (!owner?.runId || !owner.claimToken || !owner.mode || !day)
    throw new Error("Editorial step has no owner.");
  const reserved = await serviceRpc<unknown>("start_editorial_step", {
    target_run_id: owner.runId,
    target_claim: owner.claimToken,
    target_day: day,
    target_mode: owner.mode,
    target_step: step,
    target_revision: revision ?? null,
  });
  if (reserved !== true)
    throw new Error("Editorial step is already reserved or its claim is no longer current.");
}
