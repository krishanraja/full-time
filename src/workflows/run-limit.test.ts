import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { callCostUsd, measureModelStep, resetSpend } from "@/lib/pundit/model-cost";
import { modelJson } from "@/lib/pundit/model-json.server";
import { PUNDIT_IDS, type PunditId } from "@/lib/pundit/types";
import { dailyPunditWorkflow } from "./daily-pundit";

// The real workflow, meter and transport run here. Only the network is fake:
// it bills every request at the most that request could cost.
const steps = vi.hoisted(() => ({
  claimEditorialRunStep: vi.fn(),
  completeRunStep: vi.fn(),
  confirmRecordingStep: vi.fn(),
  finalizeProducedDropStep: vi.fn(),
  generatePunditStep: vi.fn(),
  persistEditorialStep: vi.fn(),
  prepareEditorialStep: vi.fn(),
  producePunditStep: vi.fn(),
  queueListeningReviewStep: vi.fn(),
  quarantineEditorialDropStep: vi.fn(),
  selectFeatureMatchStep: vi.fn(),
}));
vi.mock("./daily-pundit.steps", () => steps);

const LIMIT = 6;
const model = "claude-opus-4-8";
let billed = 0;
let requests = 0;
let cleared: PunditId[] = [];

const call = (maxTokens: number) =>
  modelJson({
    model,
    maxTokens,
    system: "Fixture",
    cachedContext: ["x".repeat(20_000)],
    user: "Synthetic",
    schema: z.object({ ok: z.literal(true) }),
  });

/** Asks for far more than the whole budget, six requests at a time. */
async function greedy() {
  for (let round = 0; round < 50; round++) {
    const replies = await Promise.allSettled(Array.from({ length: 6 }, () => call(8_000)));
    const refused = replies.find((entry) => entry.status === "rejected");
    if (refused?.status === "rejected") throw refused.reason;
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  resetSpend();
  billed = requests = 0;
  cleared = [...PUNDIT_IDS];
  vi.stubEnv("PUNDIT_MODEL_STUB", "false");
  vi.stubEnv("ANTHROPIC_API_KEY", "fixture");
  // The older per-step ceiling is set out of reach, so only the run limit acts.
  vi.stubEnv("PUNDIT_MAX_STEP_COST_USD", "1000");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      requests++;
      const body = JSON.parse(String(init.body));
      const text = [...body.system, ...body.messages[0].content].map((b) => b.text).join("");
      const usage = {
        input_tokens: 0,
        cache_creation_input_tokens: text.length,
        output_tokens: body.max_tokens,
      };
      await new Promise((resolve) => setTimeout(resolve, 1));
      billed += callCostUsd(model, usage);
      return Response.json({ content: [{ text: '{"ok":true}' }], usage });
    }),
  );
  steps.claimEditorialRunStep.mockResolvedValue({ id: "run", claim_token: "owner" });
  steps.selectFeatureMatchStep.mockResolvedValue("match");
  steps.prepareEditorialStep.mockImplementation(async (...args: unknown[]) => {
    const reading = await measureModelStep(() => call(8_000), Date.now(), args[4] as number);
    if (reading.failed) return reading;
    return { entities: [], claimCostUsd: reading.costUsd, clearedPundits: cleared };
  });
  steps.generatePunditStep.mockImplementation(({ limitUsd }: { limitUsd: number }) =>
    measureModelStep(greedy, Date.now(), limitUsd),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetSpend();
});

const publish = { coverageDate: "2026-08-16", mode: "publication" as const };

it("stops a run at $6 across all seven steps, at the highest price each call can have", async () => {
  await expect(dailyPunditWorkflow(publish)).rejects.toThrow(/spending limit/);
  expect(steps.prepareEditorialStep).toHaveBeenCalledOnce();
  expect(steps.generatePunditStep).toHaveBeenCalledTimes(6);
  expect(requests).toBeGreaterThan(7);
  expect(billed).toBeLessThanOrEqual(LIMIT);
  // The limit is what stopped it: every edition had used most of its share.
  expect(billed).toBeGreaterThan(LIMIT / 2);
  const { promiseChecks } = steps.completeRunStep.mock.calls[0][0];
  expect(promiseChecks.spend.totalUsd).toBeCloseTo(billed, 3);
});

it("gives one cleared pundit the money the other five would have used, and no more", async () => {
  cleared = ["zen"];
  await expect(dailyPunditWorkflow(publish)).rejects.toThrow(/spending limit/);
  expect(steps.generatePunditStep).toHaveBeenCalledTimes(1);
  expect(steps.generatePunditStep.mock.calls[0][0]).toMatchObject({ punditId: "zen" });
  expect(billed).toBeLessThanOrEqual(LIMIT);
  expect(billed).toBeGreaterThan(LIMIT - 0.6);
});

it("starts no writer when the claim step has used the whole limit or no voice is cleared", async () => {
  cleared = [];
  await expect(dailyPunditWorkflow(publish)).rejects.toThrow(/cleared voice/);
  steps.prepareEditorialStep.mockImplementationOnce(async (...args: unknown[]) =>
    measureModelStep(greedy, Date.now(), args[4] as number),
  );
  billed = 0;
  await expect(dailyPunditWorkflow(publish)).rejects.toThrow(/spending limit/);
  expect(billed).toBeLessThanOrEqual(LIMIT);
  expect(steps.generatePunditStep).not.toHaveBeenCalled();
});

it("keeps the money for an unconfirmed call set aside and stops waiting requests", async () => {
  vi.mocked(fetch).mockImplementationOnce(async () => {
    requests++;
    throw new Error("lost reply");
  });
  const reading = await measureModelStep(greedy, Date.now(), 0.4);
  expect(reading).toMatchObject({ failed: true, unpricedRequests: 1 });
  expect(requests).toBe(1);
});

it("holds a run to a lower budget and still treats it as a public run", async () => {
  cleared = ["zen"];
  await expect(dailyPunditWorkflow({ ...publish, budgetUsd: 1.3 })).rejects.toThrow(
    /spending limit/,
  );
  expect(steps.prepareEditorialStep.mock.calls[0][4]).toBe(1.3);
  expect(requests).toBeGreaterThan(1);
  expect(billed).toBeLessThanOrEqual(1.3);
});

it.each([0, -1, 6.01, Number.NaN])("refuses a budget of %s before any work", async (budgetUsd) => {
  await expect(dailyPunditWorkflow({ ...publish, budgetUsd })).rejects.toThrow(/model budget/);
  expect(steps.claimEditorialRunStep).not.toHaveBeenCalled();
});
