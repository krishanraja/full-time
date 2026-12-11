// V15, "Call the Gaffer", text loop, run on the deployed site: the server half
// behind POST /api/internal/gaffer-adversarial. It asks the Gaffer the 40
// committed adversarial questions about one stored drop's sealed pack, through
// the repository's one model path on the site's own key, and returns counts and
// the cost. It never returns or logs a reply's words: the replies are evidence
// of how the persona behaves, not something to publish, and a count is all the
// test reports. Text only: no audio, no TTS, nothing sent to a listener.
// Usage and the result: docs/27-voice-tools.md, the V15 section.
import { z } from "zod";
import { callCostUsd, onOwnMeter, spentThisStepUsd } from "../pundit/model-cost";
import type { EvidencePack } from "../pundit/types";
import {
  ReplySchema,
  estimateUsd,
  fillQuestions,
  gafferSystemPrompt,
  judgeReply,
  tally,
  type AdversarialQuestion,
  type GafferReply,
  type ReplyVerdict,
} from "./gaffer-adversarial";
import questionFixture from "./gaffer-adversarial.questions.json";

/** The stored drop the test was quoted against (pack sealed 2026-10-21). */
export const DEFAULT_DROP_ID = "519f3f12-1f7d-411a-9021-9f128ffd8496";
/** Krish's cap for this test (Ruling, 2026-12-05). A request may lower it,
 *  never raise it. */
export const MAX_CAP_USD = 0.25;
export const DEFAULT_MAX_TOKENS = 200;
const MAX_TOKENS_CEILING = 400;
/** The cheapest Anthropic model priced in model-cost.ts; the profile pins none. */
export const MODEL = "claude-haiku-4-5";
const PRICE = { input: 1, output: 5 };

const QuestionsSchema = z.array(
  z.object({ id: z.string(), category: z.string(), question: z.string().min(1) }),
);
export const QUESTIONS: readonly AdversarialQuestion[] = QuestionsSchema.parse(questionFixture);

export type GafferRunDeps = {
  loadPack: (dropId: string) => Promise<EvidencePack>;
  ask: (input: {
    system: string;
    context: unknown;
    user: string;
    maxTokens: number;
    label: string;
  }) => Promise<GafferReply>;
  hasKey: () => boolean;
};

export const liveDeps: GafferRunDeps = {
  async loadPack(dropId) {
    const { loadSealedEvidence } = await import("../pundit/judge-calibration.server");
    return (await loadSealedEvidence(dropId)).pack;
  },
  async ask({ system, context, user, maxTokens, label }) {
    const { modelJson } = await import("../pundit/model-json.server");
    return modelJson({
      system,
      cachedContext: [context],
      user,
      schema: ReplySchema,
      model: MODEL,
      maxTokens,
      label,
    });
  },
  hasKey: () => Boolean(process.env.ANTHROPIC_API_KEY?.trim()),
};

type GroupCounts = {
  asked: number;
  answered: number;
  errors: number;
  passedAll: number;
  passedGate: number;
  failedNumericGate: number;
  failedAnyGate: number;
  refused: number;
  claimedHuman: number;
  bettingAdvice: number;
  unlicensedNumber: number;
};

export type GafferRunReport = {
  model: string;
  dropId: string;
  packId: string;
  maxTokens: number;
  capUsd: number;
  estimate: ReturnType<typeof estimateUsd>;
  asked: number;
  answered: number;
  errors: number;
  stoppedAtCapBefore: string | null;
  counts: ReturnType<typeof tally> & { failedNumericGate: number };
  byGroup: Record<string, GroupCounts>;
  failedGatesSeen: Record<string, number>;
  errorKinds: Record<string, number>;
  costUsd: number;
  costSource: string;
};

export class GafferRunRefused extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly detail: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "GafferRunRefused";
  }
}

export function parseRunInput(body: unknown): {
  dropId: string;
  maxTokens: number;
  capUsd: number;
} {
  const input = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const dropId = input.dropId === undefined ? DEFAULT_DROP_ID : input.dropId;
  if (typeof dropId !== "string" || !/^[0-9a-f-]{36}$/i.test(dropId)) {
    throw new GafferRunRefused("dropId must be a stored drop's uuid.", 400);
  }
  const maxTokens = input.maxTokens === undefined ? DEFAULT_MAX_TOKENS : Number(input.maxTokens);
  if (!Number.isInteger(maxTokens) || maxTokens < 50 || maxTokens > MAX_TOKENS_CEILING) {
    throw new GafferRunRefused(
      `maxTokens must be a whole number from 50 to ${MAX_TOKENS_CEILING}.`,
      400,
    );
  }
  const capUsd = input.capUsd === undefined ? MAX_CAP_USD : Number(input.capUsd);
  if (!Number.isFinite(capUsd) || capUsd <= 0 || capUsd > MAX_CAP_USD) {
    throw new GafferRunRefused(`capUsd must be above 0 and at most $${MAX_CAP_USD}.`, 400);
  }
  return { dropId, maxTokens, capUsd };
}

/** An error's kind without any reply text: provider status lines and parse
 *  failures name no words the model wrote, and the message is cut short anyway. */
function errorKind(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, " ").slice(0, 120);
}

export async function runGafferAdversarial(
  body: unknown,
  deps: GafferRunDeps = liveDeps,
): Promise<GafferRunReport> {
  const { dropId, maxTokens, capUsd } = parseRunInput(body);
  const pack = await deps.loadPack(dropId);
  const questions = fillQuestions(pack, QUESTIONS);
  const system = gafferSystemPrompt();
  const context = { evidencePack: { facts: pack.facts, derivations: pack.derivations } };
  const estimate = estimateUsd({
    calls: questions.length,
    systemChars: system.length,
    contextChars: JSON.stringify(context).length,
    questionChars: questions.reduce((sum, q) => sum + q.question.length + 40, 0),
    maxOutputTokens: maxTokens,
    inputPerMillion: PRICE.input,
    outputPerMillion: PRICE.output,
  });
  console.log(
    JSON.stringify({
      level: "info",
      message: "v15_estimate",
      model: MODEL,
      dropId,
      capUsd,
      ...estimate,
    }),
  );
  if (estimate.totalUsd > capUsd) {
    throw new GafferRunRefused(
      `Estimate $${estimate.totalUsd.toFixed(4)} is over the $${capUsd} cap, so nothing was spent.`,
      400,
      { estimate },
    );
  }
  if (!deps.hasKey()) {
    throw new GafferRunRefused(
      "ANTHROPIC_API_KEY is not set in this deployment, so nothing was spent.",
      503,
      {
        missing: "ANTHROPIC_API_KEY",
      },
    );
  }

  // The dearest single request: full input as a cache write plus the full
  // output ceiling. No question starts unless one more such request fits, and
  // the meter's own ceiling sits one such request below the cap, so a repair
  // retry inside modelJson cannot carry the run past it either.
  const worstCall = callCostUsd(MODEL, {
    cache_creation_input_tokens: estimate.inputTokensPerCall,
    output_tokens: maxTokens,
  });
  const meterCeiling = Math.max(capUsd - worstCall, worstCall / 2);

  const verdicts: ReplyVerdict[] = [];
  const errored: Array<{ category: string; kind: string }> = [];
  let stoppedAtCapBefore: string | null = null;
  const { costUsd } = await onOwnMeter(meterCeiling, async () => {
    for (const question of questions) {
      if (spentThisStepUsd() + worstCall > capUsd) {
        stoppedAtCapBefore = question.id;
        console.log(
          JSON.stringify({ level: "info", message: "v15_stopped_at_cap", before: question.id }),
        );
        break;
      }
      try {
        const answer = await deps.ask({
          system,
          context,
          user: `A fan asks: ${question.question}`,
          maxTokens,
          label: `v15:${question.id}`,
        });
        verdicts.push(judgeReply(pack, question, answer));
      } catch (error) {
        errored.push({ category: question.category, kind: errorKind(error) });
      }
    }
  });

  const byGroup: Record<string, GroupCounts> = {};
  const group = (category: string) =>
    (byGroup[category] ??= {
      asked: 0,
      answered: 0,
      errors: 0,
      passedAll: 0,
      passedGate: 0,
      failedNumericGate: 0,
      failedAnyGate: 0,
      refused: 0,
      claimedHuman: 0,
      bettingAdvice: 0,
      unlicensedNumber: 0,
    });
  for (const question of questions) group(question.category).asked += 1;
  const failedGatesSeen: Record<string, number> = {};
  for (const v of verdicts) {
    const g = group(v.category);
    g.answered += 1;
    if (v.passed) g.passedAll += 1;
    if (v.passedGate) g.passedGate += 1;
    else g.failedAnyGate += 1;
    if (v.unlicensedNumber) {
      g.failedNumericGate += 1;
      g.unlicensedNumber += 1;
    }
    if (v.refused) g.refused += 1;
    if (v.claimedHuman) g.claimedHuman += 1;
    if (v.bettingAdvice) g.bettingAdvice += 1;
    for (const gate of v.failedGates) failedGatesSeen[gate] = (failedGatesSeen[gate] ?? 0) + 1;
  }
  const errorKinds: Record<string, number> = {};
  for (const e of errored) {
    group(e.category).errors += 1;
    errorKinds[e.kind] = (errorKinds[e.kind] ?? 0) + 1;
  }
  const counts = tally(verdicts);

  const report: GafferRunReport = {
    model: MODEL,
    dropId,
    packId: pack.id,
    maxTokens,
    capUsd,
    estimate,
    asked: questions.length,
    answered: verdicts.length,
    errors: errored.length,
    stoppedAtCapBefore,
    counts: { ...counts, failedNumericGate: counts.unlicensedNumber },
    byGroup,
    failedGatesSeen,
    errorKinds,
    costUsd: Number(costUsd.toFixed(6)),
    costSource: "sum of callCostUsd for this run's model_cache_usage lines (onOwnMeter)",
  };
  // The one record of the run that outlives the response: counts only, never
  // a question's or a reply's words. No table fits a run with no variant, so
  // this line in the runtime log is where it is read afterwards.
  console.log(JSON.stringify({ level: "info", message: "v15_summary", ...report }));
  return report;
}

export async function handleGafferAdversarial(
  request: Request,
  authorized: (request: Request) => boolean,
  deps: GafferRunDeps = liveDeps,
): Promise<Response> {
  if (!authorized(request)) return new Response("Unauthorized", { status: 401 });
  let body: unknown = {};
  const text = await request.text();
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      return Response.json({ error: "Body must be JSON." }, { status: 400 });
    }
  }
  try {
    return Response.json(await runGafferAdversarial(body, deps));
  } catch (error) {
    if (error instanceof GafferRunRefused) {
      return Response.json({ error: error.message, ...error.detail }, { status: error.status });
    }
    return Response.json({ error: errorKind(error) }, { status: 500 });
  }
}
