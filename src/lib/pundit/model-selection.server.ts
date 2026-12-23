import { stepCeilingUsd } from "./model-cost";

// One source for generation, the stored judge name and the pre-spend check.
// Never expose credential values in a readiness report.
export function modelNames() {
  return {
    writer: process.env.PUNDIT_WRITER_MODEL ?? process.env.WRITER_MODEL ?? "claude-opus-4-8",
    judge: process.env.PUNDIT_JUDGE_MODEL ?? process.env.JUDGE_MODEL ?? "claude-sonnet-4-6",
  };
}

export type Provider = "openai" | "anthropic" | "google";

export function providerFor(model: string): Provider {
  if (/^(?:gpt|o\d)/i.test(model)) return "openai";
  if (/^(?:gemini|gemma)/i.test(model)) return "google";
  return "anthropic";
}

const key: Record<Provider, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_AI_API_KEY",
};

export function modelRequirements() {
  const models = Object.values(modelNames());
  let budgetValid = true;
  try {
    stepCeilingUsd();
  } catch {
    budgetValid = false;
  }
  return {
    budgetValid,
    valid: models.every((id) => id !== "" && !/\s/.test(id)),
    keys: [...new Set(models.map((model) => key[providerFor(model)]))],
  };
}

export function requireWritingModels() {
  if (process.env.PUNDIT_MODEL_STUB === "true") return;
  const requirements = modelRequirements();
  if (!requirements.budgetValid) throw new Error("Invalid model spend ceiling.");
  if (!requirements.valid) throw new Error("Invalid writer or judge setting.");
  for (const name of requirements.keys)
    if (!process.env[name]?.trim()) throw new Error(`${name} is not configured.`);
}
