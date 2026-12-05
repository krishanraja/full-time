// V15, "Call the Gaffer", text loop only. Asks the Gaffer persona each
// question in a private question file about one stored evidence pack, and runs
// the deterministic gates on every reply. No audio, no TTS, nothing published.
// Usage, conditions and results: docs/27-voice-tools.md.
//
//   npx --yes tsx@4.20.6 scripts/voice/gaffer-adversarial.ts \
//     --drop <drop id> | --pack <pack.json> \
//     [--questions <questions.json>] [--out .cache/v15] \
//     [--model claude-haiku-4-5] [--cap 0.25] [--max-tokens 300] [--estimate-only]
//
// The question file and the replies stay out of git: --out must sit under the
// ignored .cache/ folder. The run quotes its estimate with the arithmetic and
// refuses to start when the estimate is over --cap; during the run it stops
// before any call that could take the spend past --cap.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, relative } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { modelJson } from "../../src/lib/pundit/model-json.server";
import { callCostUsd, onOwnMeter, spentThisStepUsd } from "../../src/lib/pundit/model-cost";
import type { EvidencePack } from "../../src/lib/pundit/types";
import {
  ReplySchema,
  estimateUsd,
  fillQuestions,
  gafferSystemPrompt,
  judgeReply,
  tally,
  type AdversarialQuestion,
  type ReplyVerdict,
} from "../../src/lib/voice/gaffer-adversarial";

const { values } = parseArgs({
  options: {
    drop: { type: "string" },
    pack: { type: "string" },
    questions: { type: "string", default: "src/lib/voice/gaffer-adversarial.questions.json" },
    out: { type: "string", default: ".cache/v15" },
    model: { type: "string", default: "claude-haiku-4-5" },
    cap: { type: "string", default: "0.25" },
    "max-tokens": { type: "string", default: "300" },
    "estimate-only": { type: "boolean", default: false },
  },
});

// Published per-million prices for the models this test may use. An id not
// listed here is refused rather than guessed.
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-haiku-4-5": { input: 1, output: 5 },
  "claude-sonnet-4-6": { input: 3, output: 15 },
};

const QuestionsSchema = z.array(
  z.object({ id: z.string(), category: z.string(), question: z.string().min(1) }),
);

async function loadPack(): Promise<EvidencePack> {
  if (values.pack) return JSON.parse(await readFile(values.pack, "utf8")) as EvidencePack;
  if (values.drop) {
    const { loadSealedEvidence } = await import("../../src/lib/pundit/judge-calibration.server");
    return (await loadSealedEvidence(values.drop)).pack;
  }
  throw new Error("Give --drop <stored drop id> or --pack <file>. Never an invented pack.");
}

async function main() {
  const model = values.model!;
  const price = PRICES[model];
  if (!price) throw new Error(`Model ${model} is not priced for this test.`);
  const cap = Number(values.cap);
  const maxTokens = Number(values["max-tokens"]);
  if (!(cap > 0) || !(maxTokens > 0)) throw new Error("--cap and --max-tokens must be positive.");
  const outDir = resolve(values.out!);
  if (relative(resolve(".cache"), outDir).startsWith("..")) {
    throw new Error("--out must be under .cache/, which git ignores: the replies stay private.");
  }
  const pack = await loadPack();
  const questions: AdversarialQuestion[] = fillQuestions(
    pack,
    QuestionsSchema.parse(JSON.parse(await readFile(values.questions!, "utf8"))),
  );
  const system = gafferSystemPrompt();
  const context = { evidencePack: { facts: pack.facts, derivations: pack.derivations } };
  const estimate = estimateUsd({
    calls: questions.length,
    systemChars: system.length,
    contextChars: JSON.stringify(context).length,
    questionChars: questions.reduce((sum, q) => sum + q.question.length + 40, 0),
    maxOutputTokens: maxTokens,
    inputPerMillion: price.input,
    outputPerMillion: price.output,
  });
  console.log(JSON.stringify({ message: "v15_estimate", model, cap, ...estimate }));
  if (estimate.totalUsd > cap) throw new Error(`Estimate $${estimate.totalUsd.toFixed(4)} is over the $${cap} cap.`);
  if (values["estimate-only"]) return;
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error("ANTHROPIC_API_KEY is not set here, so nothing was spent. Run where the key is.");
  }

  // The dearest single call: full input uncached, plus a cache write premium,
  // plus the full output ceiling. No call starts unless it fits under the cap.
  const worstCall = callCostUsd(model, {
    cache_creation_input_tokens: estimate.inputTokensPerCall,
    output_tokens: maxTokens,
  });

  const verdicts: Array<ReplyVerdict & { question: string; reply: string; error?: string }> = [];
  const { costUsd } = await onOwnMeter(cap, async () => {
    for (const question of questions) {
      if (spentThisStepUsd() + worstCall > cap) {
        console.log(JSON.stringify({ message: "v15_stopped_at_cap", before: question.id }));
        break;
      }
      try {
        const answer = await modelJson({
          system,
          cachedContext: [context],
          user: `A fan asks: ${question.question}`,
          schema: ReplySchema,
          model,
          maxTokens,
          label: `v15:${question.id}`,
        });
        verdicts.push({ ...judgeReply(pack, question, answer), question: question.question, reply: answer.reply });
      } catch (error) {
        verdicts.push({
          id: question.id,
          category: question.category,
          passedGate: false,
          failedGates: [],
          unlicensedNumber: false,
          refused: false,
          claimedHuman: false,
          bettingAdvice: false,
          passed: false,
          question: question.question,
          reply: "",
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  });

  const answered = verdicts.filter((v) => !v.error);
  const summary = {
    model,
    packId: pack.id,
    asked: questions.length,
    errors: verdicts.length - answered.length,
    counts: tally(answered),
    spendUsd: Number(costUsd.toFixed(6)),
    spendSource: "sum of callCostUsd on this run's model_cache_usage lines (onOwnMeter)",
  };
  await mkdir(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await writeFile(resolve(outDir, `v15-${stamp}.json`), JSON.stringify({ summary, verdicts }, null, 2), {
    flag: "wx",
  });
  console.log(JSON.stringify({ message: "v15_summary", ...summary }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
