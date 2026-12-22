import type { PunditId } from "@/lib/pundit/types";

// Shared by the durable and synchronous workers. Keep this module deterministic
// and free of runtime imports so the workflow needs no server dependencies.
type Charge = { costUsd: number; unpricedRequests?: number };
type Edition = Charge & { attempts?: number; written?: boolean };
export type ModelLedger = {
  // Undefined means the step was never entered. Null means no reply arrived.
  claim?: Charge | null;
  editions: Partial<Record<PunditId, Edition | null>>;
  production: Partial<Record<PunditId, "passed" | "failed" | "unconfirmed" | "recovered">>;
};

export function modelSpend(ledger: ModelLedger) {
  const incompleteSteps: string[] = [];
  let knownUsd = 0;
  let unpricedRequests = 0;
  const round = (amount: number) => Number(amount.toFixed(8));

  function add(step: string, charge: Charge | null) {
    const unknown = charge?.unpricedRequests ?? 0;
    if (
      !charge ||
      !Number.isFinite(charge.costUsd) ||
      charge.costUsd < 0 ||
      !Number.isSafeInteger(unknown) ||
      unknown < 0
    ) {
      incompleteSteps.push(step);
      return null;
    }
    if (unknown > 0) incompleteSteps.push(step);
    unpricedRequests += unknown;
    knownUsd += charge.costUsd;
    return unknown > 0 ? null : round(charge.costUsd);
  }

  const claimCostUsd = ledger.claim === undefined ? 0 : add("claim", ledger.claim);
  const pundits = Object.keys(ledger.editions) as PunditId[];
  const byPundit = Object.fromEntries(
    pundits.map((id) => [id, add(id, ledger.editions[id] ?? null)]),
  );
  return {
    totalUsd: incompleteSteps.length ? null : round(knownUsd),
    knownUsd: round(knownUsd),
    claimCostUsd,
    incompleteSteps,
    unpricedRequests,
    byPundit,
    attemptsByPundit: Object.fromEntries(
      pundits.map((id) => [id, ledger.editions[id]?.attempts ?? null]),
    ),
    writtenButNotProduced: pundits.filter(
      (id) => ledger.editions[id]?.written && !ledger.production[id],
    ),
    productionFailed: pundits.filter((id) => ledger.production[id] === "failed"),
    productionRecovered: pundits.filter((id) => ledger.production[id] === "recovered"),
    productionUnconfirmed: pundits.filter((id) => ledger.production[id] === "unconfirmed"),
  };
}

// A missing reply must not erase another edition's later receipt.
type Written = {
  candidate: { punditId: PunditId };
  attempts: number;
  costUsd: number;
};
type Failed = Charge & { failed: true; failure: string };

export function collectWriting<T extends Written>(
  ledger: ModelLedger,
  writing: readonly PunditId[],
  replies: PromiseSettledResult<T | Failed>[],
): T[] {
  const variants: T[] = [];
  let failure: string | undefined;
  for (const [index, id] of writing.entries()) {
    const reply = replies[index];
    if (!reply || reply.status === "rejected") {
      ledger.editions[id] = null;
      failure ??= "A writing step did not return a receipt.";
    } else if ("failed" in reply.value) {
      ledger.editions[id] = reply.value;
      failure ??= reply.value.failure;
    } else {
      const variant = reply.value;
      ledger.editions[id] = { costUsd: variant.costUsd, attempts: variant.attempts, written: true };
      if (variant.candidate.punditId !== id) failure ??= "Mismatched edition.";
      variants.push(variant);
    }
  }
  if (failure) throw new Error(failure);
  return variants;
}
