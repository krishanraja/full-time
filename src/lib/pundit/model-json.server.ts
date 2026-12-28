import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";
import { providerFor, type Provider } from "./model-selection.server";
import {
  assertWithinBudget,
  ModelAnswerError,
  ModelDeadlineError,
  onStepMeter,
  recordUnknownUsage,
  remainingModelTime,
  reserveSpend,
  UnknownUsageError,
  recordSpend,
  spentThisStepUsd,
  worstCallCostUsd,
  type CallUsage,
} from "./model-cost";
import { confirmProviderUsage, readModelEnvelope } from "./model-response.server";
import { stubEnabled, stubResponse } from "./model-stub.server";

/** Reads the balanced object that begins at `start`, or undefined when the text
 *  runs out first. */
function balancedObjectAt(text: string, start: number): string | undefined {
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return text.slice(start, index + 1);
  }
  return undefined;
}

export function extractJson(text: string): unknown {
  const cleaned = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (!cleaned.includes("{")) throw new Error("Model response contained no JSON object.");
  // A verdict must be unique. Never promote a valid nested example from
  // inside a cut-off object, or accept the first of conflicting answers.
  let answer: unknown;
  if (cleaned.startsWith("[")) throw new Error("Expected one JSON object.");
  for (let offset = 0; offset < cleaned.length;) {
    const start = cleaned.indexOf("{", offset);
    if (start < 0) break;
    const candidate = balancedObjectAt(cleaned, start);
    if (!candidate) throw new Error("Model response was unbalanced and may have been cut off.");
    offset = start + candidate.length;
    let object: unknown;
    try {
      object = JSON.parse(candidate);
    } catch {
      continue;
    }
    if (answer !== undefined) throw new Error("Model response contained multiple JSON objects.");
    answer = object;
  }
  if (answer === undefined) throw new Error("Model response contained no parsable JSON object.");
  return answer;
}

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

type ReleasePermit = () => void;

type RequestWindow = { limit: number; active: number };
type QueuedRequest = {
  windows: RequestWindow[];
  grant: (release: ReleasePermit) => void;
};

const requestWindows = new AsyncLocalStorage<RequestWindow[]>();
let activeRequests = 0;
const permitQueue: QueuedRequest[] = [];

/** A lower limit belongs to the caller and its children. Other jobs can use
 * the remaining capacity without weakening the process or parent limit. */
export async function withConcurrency<T>(limit: number | undefined, body: () => Promise<T>) {
  if (!limit || !Number.isFinite(limit)) return body();
  const window = { limit: Math.max(1, Math.floor(limit)), active: 0 };
  return requestWindows.run([...(requestWindows.getStore() ?? []), window], body);
}

function modelConcurrency(): number {
  const configured = Number.parseInt(process.env.PUNDIT_MODEL_CONCURRENCY ?? "6", 10);
  return Number.isFinite(configured) ? Math.min(12, Math.max(1, configured)) : 6;
}

function grantPermits(): void {
  while (activeRequests < modelConcurrency()) {
    const index = permitQueue.findIndex(({ windows }) =>
      windows.every((window) => window.active < window.limit),
    );
    if (index < 0) return;
    const [{ windows, grant }] = permitQueue.splice(index, 1);
    activeRequests++;
    for (const window of windows) window.active++;
    grant(() => {
      activeRequests--;
      for (const window of windows) window.active--;
      grantPermits();
    });
  }
}

function acquirePermit(): Promise<ReleasePermit> {
  const remaining = remainingModelTime();
  return new Promise((resolve, reject) => {
    const request: QueuedRequest = {
      windows: requestWindows.getStore() ?? [],
      grant(release) {
        clearTimeout(timeout);
        resolve(release);
      },
    };
    const timeout = setTimeout(() => {
      const index = permitQueue.indexOf(request);
      if (index >= 0) permitQueue.splice(index, 1);
      reject(new ModelDeadlineError());
    }, remaining);
    permitQueue.push(request);
    grantPermits();
  });
}

type ContentBlock = {
  type: "text";
  text: string;
  cache_control?: { type: "ephemeral" };
};

/** Caching is a prefix match over the rendered bytes, in the order system then
 *  messages, so anything that varies has to come last. `cachedContext` holds the
 *  stable head of the request, most stable first, and each entry gets its own
 *  breakpoint; `user` is the varying tail and is never marked.
 *
 *  The cap is four breakpoints per request and the system block takes one, so at
 *  most three context entries. Caches are scoped to one model, so the writer and
 *  the judges keep separate entries even when they send the same pack. */
const MAX_CACHED_CONTEXT_BLOCKS = 3;

type DiagnosticBudget = {
  ceilingUsd: number;
  maxCalls: number;
  maxInputTokens: number;
  reservedUsd: number;
  calls: number;
  closed: boolean;
};

const diagnosticOwner = new AsyncLocalStorage<DiagnosticBudget>();
let diagnosticBudget: DiagnosticBudget | null = null;

/** Opt-in private diagnostic only. A whole claim/writer/judge sequence shares
 * one reservation ledger, including failed or ambiguous HTTP requests. */
export async function withDiagnosticBudget<T>(
  limits: Pick<DiagnosticBudget, "ceilingUsd" | "maxCalls" | "maxInputTokens">,
  work: () => Promise<T>,
): Promise<{ result: T; reservedUsd: number; calls: number }> {
  if (diagnosticBudget || activeRequests || permitQueue.length) {
    throw new Error("A diagnostic budget cannot overlap another model run.");
  }
  if (
    !Number.isFinite(limits.ceilingUsd) || limits.ceilingUsd <= 0 ||
    !Number.isSafeInteger(limits.maxCalls) || limits.maxCalls <= 0 ||
    !Number.isSafeInteger(limits.maxInputTokens) || limits.maxInputTokens <= 0
  ) {
    throw new Error("Diagnostic budget limits must be positive and finite.");
  }
  const budget: DiagnosticBudget = { ...limits, reservedUsd: 0, calls: 0, closed: false };
  diagnosticBudget = budget;
  try {
    const { result } = await diagnosticOwner.run(budget, () =>
      onStepMeter(() => withConcurrency(1, work)),
    );
    return { result, reservedUsd: budget.reservedUsd, calls: budget.calls };
  } finally {
    // Reject queued or detached work, even if the caller returned successfully.
    budget.closed = true;
    while (activeRequests || permitQueue.length) await sleep(10);
    diagnosticBudget = null;
  }
}

export function requestContent(cachedContext: readonly unknown[], user: string): ContentBlock[] {
  const cached: ContentBlock[] = cachedContext.map((segment) => ({
    type: "text",
    text: typeof segment === "string" ? segment : JSON.stringify(segment),
    cache_control: { type: "ephemeral" },
  }));
  return [...cached, { type: "text", text: `${user}\n\nReturn only one JSON object.` }];
}

/** What one provider call returned, in the one shape the caller cares about.
 *
 *  `usage` is normalised to the Anthropic field names because `model-cost.ts`
 *  and every log line already speak them. The translation lives in the OpenAI
 *  transport, where the difference is visible, rather than being spread
 *  through the accounting. */
type ProviderResult = {
  text: string;
  truncated: boolean;
  completed: boolean;
  usage: CallUsage;
};

export { providerFor, type Provider } from "./model-selection.server";

/** How long one request may take before it is abandoned.
 *
 *  120 seconds was set for Anthropic and held for a year. The first OpenAI run
 *  died on it: generatePunditStep aborted the writer call, which on a
 *  reasoning model spends wall-clock thinking before it emits a token, and at
 *  16,000 tokens that is minutes rather than seconds.
 *
 *  The platform has the room - the workflow step functions are maxDuration
 *  "max" and the server is 800 seconds - so the choice is between paying in
 *  time and paying in quality, because the lever that buys speed is reasoning
 *  effort. Dropping gpt-5.6-sol from its default to medium effort takes it
 *  from 47.0 to 39.2 on the intelligence index, below the claude-opus-4-8 it
 *  replaced. Time is the cheaper currency here.
 *
 *  Anthropic keeps the value it is known to work with; there is no evidence
 *  for changing it and a longer one only delays a genuine hang. */
const PROVIDER_LABEL: Record<Provider, string> = {
  openai: "OpenAI",
  google: "Google",
  anthropic: "Anthropic",
};

const REQUEST_TIMEOUT_MS: Record<Provider, number> = {
  openai: 300_000,
  google: 300_000,
  anthropic: 120_000,
};

async function callAnthropic(
  input: { system: string; user: string; model: string; maxTokens: number },
  cachedContext: readonly unknown[],
): Promise<Response> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY missing");
  return fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify(anthropicPayload(input, cachedContext)),
    redirect: "error",
    signal: AbortSignal.timeout(remainingModelTime(REQUEST_TIMEOUT_MS.anthropic)),
  });
}

function anthropicPayload(
  input: { system: string; user: string; model: string; maxTokens: number },
  cachedContext: readonly unknown[],
) {
  return {
    model: input.model,
    max_tokens: input.maxTokens,
    // The token-count preflight and paid request must share these exact bytes.
    system: [{ type: "text", text: input.system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: requestContent(cachedContext, input.user) }],
  };
}

const DIAGNOSTIC_PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-4-8": { input: 5, output: 25 },
  "claude-sonnet-4-6": { input: 3, output: 15 },
};

async function reserveDiagnosticCall(
  input: { system: string; user: string; model: string; maxTokens: number },
  cachedContext: readonly unknown[],
): Promise<void> {
  const budget = diagnosticOwner.getStore();
  if (!budget) return;
  if (budget.closed) throw new Error("Diagnostic run stopped after an earlier failure.");
  const price = DIAGNOSTIC_PRICES[input.model];
  if (!Object.hasOwn(DIAGNOSTIC_PRICES, input.model) || !Number.isSafeInteger(input.maxTokens) || input.maxTokens <= 0) {
    throw new Error("Diagnostic budget accepts only the pinned Claude models and positive token limits.");
  }
  if (budget.calls >= budget.maxCalls) throw new Error("Diagnostic model call limit reached.");
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY missing");
  const { max_tokens: _maxTokens, ...countPayload } = anthropicPayload(input, cachedContext);
  const response = await fetch("https://api.anthropic.com/v1/messages/count_tokens", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify(countPayload),
    redirect: "error",
    signal: AbortSignal.timeout(remainingModelTime(REQUEST_TIMEOUT_MS.anthropic)),
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new Error(`Diagnostic token count failed (${response.status}).`);
  }
  const counted = await readModelEnvelope(response, 16_384);
  if (budget.closed) throw new Error("Diagnostic run stopped during the token count.");
  const inputTokens = counted.input_tokens;
  if (!Number.isSafeInteger(inputTokens) || Number(inputTokens) <= 0) {
    throw new Error("Diagnostic token count returned an invalid value.");
  }
  if (Number(inputTokens) > budget.maxInputTokens) {
    throw new Error(`Diagnostic input exceeds ${budget.maxInputTokens} tokens.`);
  }
  // All input is priced as a fresh five-minute cache write, including text
  // normally billed at the lower uncached rate. The 10% margin covers a small
  // provider count/billing difference; output reserves the full max_tokens.
  const reserved =
    (Math.ceil(Number(inputTokens) * 1.1) * price.input * 1.25 + input.maxTokens * price.output) /
    1_000_000;
  if (budget.reservedUsd + reserved > budget.ceilingUsd + 1e-9) {
    throw new Error("Diagnostic dollar ceiling would be exceeded by the next model call.");
  }
  budget.reservedUsd += reserved;
  budget.calls += 1;
}

async function callOpenAi(
  input: { system: string; user: string; model: string; maxTokens: number },
  cachedContext: readonly unknown[],
): Promise<Response> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY missing");
  // OpenAI caches automatically on the request prefix, with no per-block
  // markers, so the cached context is flattened in the same order it would
  // have carried breakpoints. Stable head first, varying tail last: that
  // ordering is what earns the discount on either provider, and it is the
  // reason requestContent's shape is worth preserving here.
  const content = requestContent(cachedContext, input.user)
    .map((block) => block.text)
    .join("\n\n");
  return fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: input.model,
      // Not `max_tokens`, which these models reject.
      max_completion_tokens: input.maxTokens,
      // Belt as well as braces: every caller already asks for one JSON object
      // in the prompt, and this refuses to emit anything else.
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: input.system },
        { role: "user", content },
      ],
    }),
    redirect: "error",
    signal: AbortSignal.timeout(remainingModelTime(REQUEST_TIMEOUT_MS.openai)),
  });
}

async function callGoogle(
  input: { system: string; user: string; model: string; maxTokens: number },
  cachedContext: readonly unknown[],
): Promise<Response> {
  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) throw new Error("GOOGLE_AI_API_KEY missing");
  // Flattened in the same stable-head-first order as the OpenAI path, for the
  // same reason: Gemini caches on the request prefix too.
  const text = requestContent(cachedContext, input.user)
    .map((block) => block.text)
    .join("\n\n");
  // The key goes in a header, not the ?key= query parameter the quickstart
  // uses. A credential in a URL ends up in proxy logs and error messages, and
  // this pipeline already logs every call.
  return fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}:generateContent`,
    {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: input.system }] },
        contents: [{ role: "user", parts: [{ text }] }],
        generationConfig: {
          maxOutputTokens: input.maxTokens,
          responseMimeType: "application/json",
        },
      }),
      redirect: "error",
      signal: AbortSignal.timeout(remainingModelTime(REQUEST_TIMEOUT_MS.google)),
    },
  );
}

export function readGoogle(body: {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    cachedContentTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}): ProviderResult {
  const usage = body.usageMetadata ?? {};
  const cached = usage.cachedContentTokenCount ?? 0;
  return {
    // Several parts are possible; joining them is the same call citedSpan
    // makes about a judge's list, and losing all but the first would silently
    // truncate a long verdict.
    text: (body.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? "")
      .join(""),
    truncated: body.candidates?.[0]?.finishReason === "MAX_TOKENS",
    completed: body.candidates?.length === 1 &&
      (body.candidates[0].finishReason === undefined || body.candidates[0].finishReason === "STOP"),
    usage: {
      // promptTokenCount includes the cached portion, exactly as OpenAI's
      // prompt_tokens does and unlike Anthropic's input_tokens.
      input_tokens: Math.max(0, (usage.promptTokenCount ?? 0) - cached),
      // thoughtsTokenCount is reasoning, billed as output and reported
      // SEPARATELY from candidatesTokenCount rather than inside it. Counting
      // only the candidates would under-bill every call and let a run walk
      // past the step ceiling it is supposed to stop at.
      output_tokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: cached,
    },
  };
}

function readAnthropic(body: {
  content?: Array<{ text?: string }>;
  stop_reason?: string;
  usage?: CallUsage;
}): ProviderResult {
  return {
    text: body.content?.map((block) => block.text ?? "").join("") ?? "",
    truncated: body.stop_reason === "max_tokens",
    completed: body.stop_reason === undefined || body.stop_reason === "end_turn",
    usage: body.usage ?? {},
  };
}

export function readOpenAi(body: {
  choices?: Array<{ message?: { content?: string; refusal?: string }; finish_reason?: string }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
}): ProviderResult {
  const cached = body.usage?.prompt_tokens_details?.cached_tokens ?? 0;
  return {
    text: body.choices?.[0]?.message?.content ?? "",
    truncated: body.choices?.[0]?.finish_reason === "length",
    completed: body.choices?.length === 1 && !body.choices[0].message?.refusal &&
      (body.choices[0].finish_reason === undefined || body.choices[0].finish_reason === "stop"),
    usage: {
      // OpenAI's prompt_tokens INCLUDES the cached ones and Anthropic's
      // input_tokens excludes them. Passing the raw number through would bill
      // every cached token at the full rate inside the spend ceiling, which
      // would stop runs that are well within budget.
      input_tokens: Math.max(0, (body.usage?.prompt_tokens ?? 0) - cached),
      output_tokens: body.usage?.completion_tokens ?? 0,
      // There is no write premium to account for: OpenAI populates its cache
      // as a side effect of an ordinary request and charges nothing extra.
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: cached,
    },
  };
}

export async function modelJson<T>(input: {
  system: string;
  /** Stable request prefix, most stable first. Each entry is cached. */
  cachedContext?: readonly unknown[];
  /** The part that varies between requests. Never cached. */
  user: string;
  schema: z.ZodType<T, unknown>;
  model: string;
  maxTokens: number;
  /** Names this call in the cache log, so a lost hit rate is traceable. */
  label?: string;
}): Promise<T> {
  const cachedContext = input.cachedContext ?? [];

  // Answered locally, before the key is even looked for, so a stub run needs no
  // credentials and cannot reach the network by accident.
  if (stubEnabled()) {
    return input.schema.parse(stubResponse(input.label ?? "unlabelled", cachedContext, input.user));
  }

  const provider = providerFor(input.model);

  if (cachedContext.length > MAX_CACHED_CONTEXT_BLOCKS) {
    throw new Error(
      `A request may cache at most ${MAX_CACHED_CONTEXT_BLOCKS} context blocks; got ${cachedContext.length}.`,
    );
  }

  const owner = diagnosticOwner.getStore();
  if (owner?.closed) throw new Error("Diagnostic run closed.");
  if (diagnosticBudget !== null && diagnosticBudget !== owner) {
    throw new Error("An exclusive diagnostic is in progress.");
  }

  const release = await acquirePermit();
  try {
    assertWithinBudget();
    if (!Number.isSafeInteger(input.maxTokens) || input.maxTokens < 1) {
      throw new Error("Invalid maximum model output.");
    }
    await reserveDiagnosticCall(input, cachedContext);
    assertWithinBudget();
    if (owner?.closed) throw new Error("Diagnostic run stopped.");
    const hold = await reserveSpend(
      worstCallCostUsd(
        input.model,
        [input.system, ...requestContent(cachedContext, input.user).map((block) => block.text)],
        input.maxTokens,
      ),
    );

    // A timeout, refusal or broken envelope does not prove that a call was
    // free. Make one request, then reconcile unknowns before any manual retry.
    const startedAt = Date.now();
    let result: ProviderResult;
    let status: number | undefined;
    try {
      const response =
        provider === "openai"
          ? await callOpenAi(input, cachedContext)
          : provider === "google"
            ? await callGoogle(input, cachedContext)
            : await callAnthropic(input, cachedContext);
      status = response.status;
      const raw = await readModelEnvelope(response);
      confirmProviderUsage(provider, raw);
      result =
        provider === "openai"
          ? readOpenAi(raw)
          : provider === "google"
            ? readGoogle(raw)
            : readAnthropic(raw);
      if (result.text && !result.usage.output_tokens) throw new Error("Missing output usage.");
    } catch (error) {
      if (error instanceof ModelDeadlineError) {
        hold.settle();
        throw error;
      }
      // Keep the money set aside: the provider may have charged for this call.
      recordUnknownUsage();
      const detail = status ? `HTTP ${status}` : "request interrupted";
      throw new UnknownUsageError(`${PROVIDER_LABEL[provider]} ${detail}.`);
    }
    const callCost = recordSpend(input.model, result.usage);
    hold.settle();
    console.log(
      JSON.stringify({
        level: "info",
        message: "model_cache_usage",
        provider,
        elapsedMs: Date.now() - startedAt,
        label: input.label ?? "unlabelled",
        model: input.model,
        uncachedInputTokens: result.usage.input_tokens ?? 0,
        outputTokens: result.usage.output_tokens ?? 0,
        cacheWriteTokens: result.usage.cache_creation_input_tokens ?? 0,
        cacheReadTokens: result.usage.cache_read_input_tokens ?? 0,
        callCostUsd: Number(callCost.toFixed(8)),
        stepSpendUsd: Number(spentThisStepUsd().toFixed(8)),
      }),
    );
    if (result.truncated) {
      throw new ModelAnswerError(`Model response was cut off at the ${input.maxTokens} token limit.`);
    }
    if (!result.completed)
      throw new ModelAnswerError("The provider did not complete a single response.");
    try {
      return input.schema.parse(extractJson(result.text));
    } catch (error) {
      // Field names and rule names only. The answer itself is never repeated.
      const fields =
        error instanceof z.ZodError
          ? [...new Set(error.issues.map((issue) => `${issue.path.join(".")} (${issue.code})`))]
          : [];
      throw new ModelAnswerError(
        `Model response did not contain one valid result${fields.length ? `: ${fields.slice(0, 5).join(", ")}` : ""}.`,
      );
    }
  } catch (error) {
    // Mark failure before releasing the permit: otherwise a queued judge can
    // start its next paid request before Promise.all reaches the outer guard.
    if (owner) owner.closed = true;
    throw error;
  } finally {
    release();
  }
}
