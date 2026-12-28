import { AsyncLocalStorage } from "node:async_hooks";

/** What a model call costs, and the ceiling that stops a runaway one.
 *
 *  A pipeline that spends money per call needs the spend to be visible in the
 *  code, not only on the invoice at the end of the month. The guard here is
 *  deliberately dumb: it counts what has actually been billed and refuses to
 *  start another call once a ceiling is crossed. */

/** US dollars per million tokens, as published for the first-party API. */
const MODEL_PRICES: Record<string, { input: number; output: number }> = {
  "claude-fable-5-1": { input: 10, output: 50 },
  "claude-fable-5": { input: 10, output: 50 },
  "claude-opus-5": { input: 5, output: 25 },
  "claude-opus-4-8": { input: 5, output: 25 },
  "claude-opus-4-7": { input: 5, output: 25 },
  "claude-opus-4-6": { input: 5, output: 25 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-sonnet-4-6": { input: 3, output: 15 },
  "claude-haiku-4-5": { input: 1, output: 5 },

  // The OpenAI fallback, added 2026-09-21 when the Anthropic account reached
  // its monthly usage limit with access returning 2026-10-01. Prices read from
  // developers.openai.com/api/docs/pricing on the day, not from memory.
  //
  // Their cached input is a tenth of standard, exactly as Anthropic's is, so
  // CACHE_READ_RATE below serves both. There is no write premium to model:
  // OpenAI populates its cache as a side effect of an ordinary request, and
  // the transport reports zero cache-creation tokens for that reason.
  "gpt-6-astra": { input: 10, output: 50 },
  "gpt-5.6-sol": { input: 4, output: 20 },
  "gpt-5.6-terra": { input: 2, output: 12 },
  "gpt-5.6-luna": { input: 0.2, output: 1.2 },
  "gpt-5.4": { input: 2.5, output: 15 },
  "gpt-5.4-mini": { input: 0.75, output: 4.5 },
  "gpt-5-mini": { input: 0.25, output: 2 },
  "gpt-5-nano": { input: 0.05, output: 0.4 },

  // Google, priced for the same reason and on the same day. The judges are the
  // volume in this pipeline - fourteen of them per pundit per attempt against
  // one writer call - so this is where the per-run cost is decided.
  //
  // Both spellings are listed deliberately. Artificial Analysis writes the
  // slug with dashes (gemini-3-8-flash) and the API answers with dots
  // (gemini-3.8-flash), and whichever ends up in PUNDIT_JUDGE_MODEL must not
  // fall through to UNKNOWN_MODEL_PRICE. Guessing high stops a run early,
  // which is the right way round for a guess and the wrong way round for a
  // model we know the price of.
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
  "gemini-3-8-flash": { input: 0.75, output: 3.75 },
  "gemini-3.7-flash": { input: 0.75, output: 3.75 },
  "gemini-3-7-flash": { input: 0.75, output: 3.75 },
  "gemini-3.5-flash": { input: 1.5, output: 9 },
  "gemini-3-5-flash": { input: 1.5, output: 9 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  "gemini-3-5-flash-lite": { input: 0.3, output: 2.5 },
  "gemini-3-pro": { input: 2, output: 12 },
  "gemini-3.1-pro": { input: 2, output: 12 },
};

/** An unrecognised model is priced at the dearest rate we know. Guessing high
 *  stops a run early; guessing low lets it run past the ceiling unnoticed. */
const UNKNOWN_MODEL_PRICE = { input: 10, output: 50 };

/** Cache reads bill at a tenth of the input rate; writes carry a premium. */
const CACHE_READ_RATE = 0.1;
const CACHE_WRITE_RATE = 1.25;

export type CallUsage = {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
};

export function callCostUsd(model: string, usage: CallUsage | undefined): number {
  const price = Object.hasOwn(MODEL_PRICES, model) ? MODEL_PRICES[model] : UNKNOWN_MODEL_PRICE;
  const input = usage?.input_tokens ?? 0;
  const output = usage?.output_tokens ?? 0;
  const write = usage?.cache_creation_input_tokens ?? 0;
  const read = usage?.cache_read_input_tokens ?? 0;
  const dollars =
    input * price.input +
    write * price.input * CACHE_WRITE_RATE +
    read * price.input * CACHE_READ_RATE +
    output * price.output;
  return dollars / 1_000_000;
}

type Meter = {
  spentUsd: number;
  ceilingUsd: number;
  deadline: number;
  unpriced: number;
  parent?: Meter;
  closed: boolean;
  /** An amount this job can never pass, even with calls in flight. */
  limitUsd?: number;
  heldUsd: number;
  waiting: Array<() => void>;
};

const meters = new AsyncLocalStorage<Meter>();
let unscopedSpendUsd = 0;
let unscopedUnpriced = 0;

// Leave time inside the platform's 800s limit for a terminal receipt.
const STEP_BUDGET_MS = 735_000;

function validCeiling(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Model spend ceiling must be a positive finite dollar amount.");
  }
  return amount;
}

export function stepCeilingUsd(): number {
  const configured = process.env.PUNDIT_MAX_STEP_COST_USD ?? "1.5";
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(configured.trim())) {
    throw new Error("PUNDIT_MAX_STEP_COST_USD must be a positive dollar amount.");
  }
  return validCeiling(Number(configured));
}

/** Workflow steps can overlap on a warm worker. Each owns its meter. A smaller
 * reading inside a job also charges the job as soon as usage arrives, even
 * when that reading ultimately fails. */
export async function onOwnMeter<T>(
  ceilingUsd: number,
  work: () => Promise<T>,
  startedAt = Date.now(),
  limitUsd?: number,
): Promise<{ result: T; costUsd: number }> {
  const meter: Meter = {
    limitUsd: limitUsd === undefined ? undefined : validCeiling(limitUsd),
    heldUsd: 0,
    waiting: [],
    spentUsd: 0,
    ceilingUsd: validCeiling(ceilingUsd),
    parent: meters.getStore(),
    unpriced: 0,
    deadline: Math.min(
      startedAt + STEP_BUDGET_MS,
      meters.getStore()?.deadline ?? Date.now() + STEP_BUDGET_MS,
    ),
    closed: false,
  };
  try {
    const result = await meters.run(meter, work);
    return { result, costUsd: meter.spentUsd };
  } finally {
    meter.closed = true;
    wake(meter);
  }
}

export async function onStepMeter<T>(
  work: () => Promise<T>,
  startedAt = Date.now(),
  limitUsd?: number,
) {
  return onOwnMeter(stepCeilingUsd(), work, startedAt, limitUsd);
}

function wake(meter: Meter) {
  for (const resume of meter.waiting.splice(0)) resume();
}

/** The most one request can cost. A token is at least one byte of text, so the
 * byte count is never below the input token count. The fixed allowance covers
 * the provider's own message framing. All input takes the dearer cache-write
 * rate and the answer is taken to use its whole token allowance. */
export function worstCallCostUsd(model: string, text: readonly string[], maxTokens: number) {
  const bytes = text.reduce((sum, part) => sum + new TextEncoder().encode(part).length, 0);
  return callCostUsd(model, {
    cache_creation_input_tokens: bytes + 1_000,
    output_tokens: maxTokens,
  });
}

/** Set money aside before a request. The step ceiling only notices a cost once
 * it has arrived, so calls in flight can pass it. This limit cannot be passed:
 * a request waits while earlier ones could still use the money, and is refused
 * if there is not enough once they have all settled. */
export async function reserveSpend(worstUsd: number): Promise<{ settle: () => void }> {
  const limited: Meter[] = [];
  for (let meter = meters.getStore(); meter; meter = meter.parent)
    if (meter.limitUsd !== undefined) limited.push(meter);
  for (;;) {
    assertWithinBudget();
    const full = limited.find(
      (meter) => meter.spentUsd + meter.heldUsd + worstUsd > meter.limitUsd!,
    );
    if (!full) break;
    if (!full.heldUsd) throw new RunLimitError(full.spentUsd, full.limitUsd!);
    const wait = remainingModelTime();
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, wait);
      full.waiting.push(() => {
        clearTimeout(timeout);
        resolve();
      });
    });
  }
  for (const meter of limited) meter.heldUsd += worstUsd;
  let settled = false;
  return {
    settle() {
      if (settled) return;
      settled = true;
      for (const meter of limited) {
        meter.heldUsd -= worstUsd;
        // Rounding must not leave a trace that looks like a call in flight.
        if (meter.heldUsd < 1e-9) meter.heldUsd = 0;
        wake(meter);
      }
    },
  };
}

export function recordSpend(model: string, usage: CallUsage | undefined): number {
  const cost = callCostUsd(model, usage);
  let meter = meters.getStore();
  if (!meter) unscopedSpendUsd += cost;
  for (; meter; meter = meter.parent) meter.spentUsd += cost;
  return cost;
}

export function spentThisStepUsd(): number {
  return meters.getStore()?.spentUsd ?? unscopedSpendUsd;
}

/** Only standalone calls use the fallback. Active jobs cannot be reset. */
export function resetSpend(): void {
  unscopedSpendUsd = 0;
  unscopedUnpriced = 0;
}

export class UnknownUsageError extends Error {
  constructor(detail: string) {
    super(`${detail} Model usage could not be confirmed. Check the provider before retrying.`);
    this.name = "UnknownUsageError";
  }
}

/** Set before returning a permit so that a queued judge cannot spend again.
 * Already sent requests can still return usage and must still be counted. */
export function recordUnknownUsage(): void {
  let meter = meters.getStore();
  if (!meter) unscopedUnpriced++;
  for (; meter; meter = meter.parent) {
    meter.unpriced++;
    // A waiting request must notice the failure now, not at the deadline.
    wake(meter);
  }
}

export function unpricedRequests(): number {
  return meters.getStore()?.unpriced ?? unscopedUnpriced;
}

export class ModelDeadlineError extends Error {
  constructor() {
    super("Model step reached its time limit.");
    this.name = "ModelDeadlineError";
  }
}

export function remainingModelTime(maxMs = STEP_BUDGET_MS) {
  const deadline = meters.getStore()?.deadline;
  const remaining = deadline == null ? maxMs : Math.min(maxMs, deadline - Date.now());
  if (!Number.isFinite(remaining) || remaining < 1) throw new ModelDeadlineError();
  return Math.floor(remaining);
}

export class BudgetExceededError extends Error {
  constructor(spent: number, ceiling: number) {
    super(
      `Model spend for this step reached $${spent.toFixed(2)}, over the $${ceiling.toFixed(2)} ceiling. ` +
        `Raise PUNDIT_MAX_STEP_COST_USD deliberately if this run is meant to cost more.`,
    );
    this.name = "BudgetExceededError";
  }
}

export class RunLimitError extends Error {
  constructor(spent: number, limit: number) {
    super(
      `The run's model spending limit was reached. This step spent $${spent.toFixed(2)} ` +
        `of its $${limit.toFixed(2)} share, and the next call could pass it.`,
    );
    this.name = "RunLimitError";
  }
}

/** A charged answer that could not be used. The message names what was wrong
 *  with its shape and never carries the model's words, so it can be stored. */
export class ModelAnswerError extends Error {
  constructor(detail: string) {
    super(`The model's answer could not be used: ${detail}`);
    this.name = "ModelAnswerError";
  }
}

/** Called before every request. Throws rather than returning a flag, so a new
 *  call site cannot forget to check it. */
export function assertWithinBudget(): void {
  remainingModelTime();
  const current = meters.getStore();
  if (!current) {
    if (unscopedUnpriced) throw new UnknownUsageError("Earlier request failed.");
    const ceiling = stepCeilingUsd();
    if (unscopedSpendUsd >= ceiling) throw new BudgetExceededError(unscopedSpendUsd, ceiling);
  }
  for (let meter = current; meter; meter = meter.parent) {
    if (meter.unpriced) throw new UnknownUsageError("Earlier request failed.");
    if (meter.closed) throw new Error("The model job has closed.");
    if (meter.spentUsd >= meter.ceilingUsd) {
      throw new BudgetExceededError(meter.spentUsd, meter.ceilingUsd);
    }
  }
}

/** Convert expected model failures into a serializable receipt before the
 * step boundary. Keep any charges to date and never return raw response data. */
export async function measureModelStep<T>(
  work: () => Promise<T>,
  startedAt = Date.now(),
  limitUsd?: number,
) {
  const { result } = await onStepMeter(async () => {
    try {
      const value = await work();
      if (unpricedRequests()) throw new UnknownUsageError("A request has no receipt.");
      return { failed: false as const, value, costUsd: spentThisStepUsd() };
    } catch (error) {
      const failure = unpricedRequests()
        ? "Unconfirmed model usage. Reconcile before retrying."
        : error instanceof BudgetExceededError ||
            error instanceof RunLimitError ||
            error instanceof ModelDeadlineError ||
            error instanceof ModelAnswerError
          ? error.message
          : "The model did not produce a verified result.";
      return {
        failed: true as const,
        failure,
        costUsd: spentThisStepUsd(),
        unpricedRequests: unpricedRequests(),
      };
    }
  }, startedAt, limitUsd);
  return result;
}
