// Real migrated loopback DB, simulated step IDs, prices and model replies.
// The network fence in useLocalDatabase only permits the local PostgREST API.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dailyPunditWorkflow } from "@/workflows/daily-pundit";
import { serviceRest } from "@/lib/pundit/service-rest.server";
import * as model from "@/lib/pundit/model-stub.server";
import { recordSpend, recordUnknownUsage, UnknownUsageError } from "@/lib/pundit/model-cost";
import { comparisonFixture, syntheticDraft, useLocalDatabase } from "./editorial-fixture";

const step = vi.hoisted(() => ({ id: "" }));
vi.mock("workflow", () => ({ getStepMetadata: () => ({ stepId: step.id }) }));
vi.mock("@/lib/pundit/preflight.server", () => ({
  requireRecordingPath: async (request: { punditIds?: string[] }) => request.punditIds,
}));

const coverageDate = "2026-12-06";
const path = `editorial_runs?coverage_date=eq.${coverageDate}&mode=eq.full_rehearsal`;
const input = {
  matchId: "test_edition_" + coverageDate,
  coverageDate,
  mode: "full_rehearsal" as const,
  punditIds: ["zen" as const],
  maxAttempts: 1,
};
beforeEach(async () => {
  useLocalDatabase();
  vi.stubEnv("PUNDIT_MODEL_STUB", "true");
  vi.stubEnv("PRELAUNCH_MODE", "true");
  vi.stubEnv("PUNDIT_PUBLICATION_ENABLED", "false");
  vi.stubEnv("PUNDIT_MAX_ATTEMPTS", "1");
  vi.stubEnv("PUNDIT_MAX_STEP_COST_USD", "1.5");
  step.id = randomUUID();
  await syntheticDraft(coverageDate);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function fixture(failAt?: "claim" | "writer" | "one-eligible") {
  const original = model.stubResponse;
  return vi.spyOn(model, "stubResponse").mockImplementation((label, context, user) => {
    if (label === "writer:zen" && failAt === "writer") {
      recordUnknownUsage();
      throw new UnknownUsageError("Unconfirmed fixture.");
    }
    recordSpend("claude-opus-4-8", { output_tokens: 40 });
    if (label === "claim-lab" && failAt === "claim") throw new Error("Unusable claim fixture.");
    if (label === "hard-judge:factual_entailment") {
      if (failAt === "one-eligible" && JSON.parse(user).punditSpec.id === "zen")
        return original(label, context, user);
      return { passed: false, failure: "Unverified fixture.", failedBeats: [] };
    }
    return original(label, context, user);
  });
}

it("keeps the claim, failed judge and writer estimate on a fully withheld run", async () => {
  const calls = fixture();
  const result = await dailyPunditWorkflow(input);
  expect(result).toMatchObject({ published: false, promise: { passed: false } });
  expect(calls).toHaveBeenCalledTimes(16);
  const [receipt] = await serviceRest<unknown[]>(path);
  const [drop] = await serviceRest<unknown[]>(
    "daily_drops?select=status,generation_cost_usd&coverage_date=eq." + coverageDate,
  );
  const [rehearsal] = await serviceRest<unknown[]>(
    "rehearsal_runs?select=promise_checks&coverage_date=eq." + coverageDate,
  );
  const spend = {
    claimCostUsd: 0.001,
    totalUsd: 0.016,
    knownUsd: 0.016,
    byPundit: { zen: 0.015 },
    writtenButNotProduced: ["zen"],
    unpricedRequests: 0,
  };
  expect.soft(drop).toMatchObject({ status: "quarantined", generation_cost_usd: 0.016 });
  expect.soft(receipt).toMatchObject({ status: "quarantined", promise_checks: { spend } });
  expect.soft(rehearsal).toMatchObject({ promise_checks: { spend } });
  expect(await dailyPunditWorkflow(input)).toMatchObject({ skipped: true });
  expect(calls).toHaveBeenCalledTimes(16);

  const first = step.id;
  step.id = randomUUID();
  await dailyPunditWorkflow(input);
  const [next] = await serviceRest<{ previous_attempts: unknown[] }[]>(path);
  expect(next.previous_attempts.at(-1)).toMatchObject({ requestId: first, spend });
  expect(calls).toHaveBeenCalledTimes(32);
});

it.each(["claim", "writer"] as const)(
  "distinguishes the failed %s expense from free work",
  async (where) => {
    fixture(where);
    await expect(dailyPunditWorkflow(input)).rejects.toThrow();
    const [receipt] = await serviceRest<unknown[]>(path);
    expect(receipt).toMatchObject({
      status: "failed",
      promise_checks: {
        spend: {
          claimCostUsd: 0.001,
          knownUsd: 0.001,
          totalUsd: where === "claim" ? 0.001 : null,
          unpricedRequests: where === "claim" ? 0 : 1,
          byPundit: where === "claim" ? {} : { zen: null },
        },
      },
    });
  },
);

it("keeps all six writing charges on a synchronous private day with no approved script", async () => {
  const { runDailyPunditPipeline } = await import("@/lib/pundit/daily-orchestrator.server");
  const day = "2026-12-07";
  await syntheticDraft(day);
  const calls = fixture();
  const run = await runDailyPunditPipeline({
    coverageDate: day,
    mode: "full_rehearsal",
    requestId: randomUUID(),
  });
  expect(run).toMatchObject({ published: false, status: "quarantined" });
  expect(calls).toHaveBeenCalledTimes(91);
  const spend = {
    claimCostUsd: 0.001,
    totalUsd: 0.091,
    knownUsd: 0.091,
    byPundit: { zen: 0.015, banter: 0.015 },
    writtenButNotProduced: ["zen", "gaffer", "stats", "romantic", "doomer", "banter"],
  };
  for (const table of ["editorial_runs", "rehearsal_runs"]) {
    const rows = await serviceRest<unknown[]>(
      table + "?select=promise_checks&coverage_date=eq." + day,
    );
    expect.soft(rows[0]).toMatchObject({ promise_checks: { passed: false, spend } });
  }
  const [drop] = await serviceRest<unknown[]>(
    "daily_drops?select=status,generation_cost_usd&coverage_date=eq." + day,
  );
  expect(drop).toMatchObject({ status: "quarantined", generation_cost_usd: 0.091 });
});

it("only sends the eligible script to production and keeps its failed audio separate", async () => {
  const { runPrivatePunditRehearsal } = await import("@/lib/pundit/pundit-rehearsal.server");
  const takes = await import("@/lib/pundit/variant-production.server");
  const attempt = vi.spyOn(takes, "producePunditVariant").mockImplementation(
    async (input) =>
      ({
        punditId: input.generated.candidate.punditId,
        passed: false,
        failures: ["Fixture refusal"],
      }) as const,
  );
  const day = "2026-12-08";
  await syntheticDraft(day);
  fixture("one-eligible");
  const { claimRun, finishRun } = await import("@/lib/pundit/daily-orchestrator.server");
  const mode = "full_rehearsal";
  const run = await claimRun({ coverageDate: day, mode, requestId: randomUUID() });
  const owner = { runId: run!.id, claimToken: run!.claim_token, mode } as const;
  const result = await runPrivatePunditRehearsal("test_edition_" + day, {
    includeAudio: true,
    owner,
  });
  await finishRun({
    ...owner,
    status: "quarantined",
    matchId: result.matchId,
    dropId: result.dropId,
    promiseChecks: { passed: false, spend: result.spend },
  });
  expect(attempt).toHaveBeenCalledTimes(1);
  expect(attempt.mock.calls[0][0].generated.candidate.punditId).toBe("zen");
  expect(result.spend).toMatchObject({
    totalUsd: 0.091,
    productionFailed: ["zen"],
    writtenButNotProduced: ["gaffer", "stats", "romantic", "doomer", "banter"],
  });
});

it("ignores a second delivery of a withheld dispatch on a different worker step", async () => {
  const calls = fixture();
  const same = { ...input, runToken: "manual:" + randomUUID() };
  const first = await dailyPunditWorkflow(same);
  expect(first).toMatchObject({ promise: { passed: false } });
  step.id = randomUUID();
  const replay = await dailyPunditWorkflow(same);
  expect.soft(replay).toMatchObject({ skipped: true });
  expect.soft(calls).toHaveBeenCalledTimes(16);
  step.id = randomUUID();
  const fresh = await dailyPunditWorkflow({ ...input, runToken: "manual:" + randomUUID() });
  expect(fresh).toMatchObject({ promise: { passed: false } });
  expect(calls).toHaveBeenCalledTimes(32);
});

it("will not spend on delayed claims, scripts or recording after another worker takes over", async () => {
  const { claimRun, finishRun } = await import("@/lib/pundit/daily-orchestrator.server");
  const { prepareEditorialStep, generatePunditStep, producePunditStep } =
    await import("@/workflows/daily-pundit.steps");
  const original = await claimRun({ ...input, requestId: step.id });
  expect(original).toBeTruthy();
  const owner = { runId: original!.id, claimToken: original!.claim_token, mode: input.mode };
  const models = fixture();
  const prepare = () =>
    prepareEditorialStep(input.matchId, coverageDate, owner, input.punditIds, 6);
  const prepared = await prepare();
  if ("failed" in prepared) throw new Error(prepared.failure);
  expect(models).toHaveBeenCalledTimes(1);
  models.mockClear();
  // Leave queued steps with the same row ID but yesterday's claim token.
  await serviceRest(path, {
    method: "PATCH",
    body: { started_at: new Date(Date.now() - 4 * 3600000).toISOString() },
  });
  const replacement = await claimRun({ ...input, requestId: randomUUID() });
  expect(replacement?.id).toBe(original!.id);
  expect(replacement?.claim_token).not.toBe(owner.claimToken);
  const transport = globalThis.fetch;
  vi.stubEnv("APP_URL", "http://127.0.0.1:3480");
  vi.stubEnv("CRON_SECRET", "fixture");
  const recording = vi.fn(() => Response.json({ punditId: "zen", passed: true }));
  vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) =>
    String(url) === "http://127.0.0.1:3480/api/internal/produce-variant"
      ? recording()
      : transport(url, init),
  );
  const delayed = await Promise.allSettled([
    prepare(),
    ...(["zen", "stats"] as const).map((punditId) =>
      generatePunditStep({
        owner,
        coverageDate,
        punditId,
        pack: prepared.pack,
        claims: prepared.claims,
        originalityVersion: prepared.originalityVersion,
        maxAttempts: 1,
        limitUsd: 2,
      }),
    ),
    producePunditStep({
      owner,
      coverageDate,
      revision: randomUUID(),
      dropId: randomUUID(),
      variantId: randomUUID(),
      generated: { candidate: { punditId: "zen" } } as Parameters<
        typeof producePunditStep
      >[0]["generated"],
      entities: [],
    }),
  ]);
  console.log("Displaced worker", {
    modelRequests: models.mock.calls.length,
    recordings: recording.mock.calls.length,
  });
  expect.soft(models.mock.calls.length).toBe(0);
  expect.soft(recording.mock.calls.length).toBe(0);
  expect.soft(delayed.map((item) => item.status)).toEqual(Array(4).fill("rejected"));
  expect(await serviceRest(path + "&select=status,claim_token")).toEqual([
    { status: "running", claim_token: replacement!.claim_token },
  ]);
  await finishRun({
    runId: replacement!.id,
    claimToken: replacement!.claim_token,
    status: "failed",
  });
});

it("reserves each paid operation once when simultaneous deliveries overlap", async () => {
  const { claimRun, finishRun } = await import("@/lib/pundit/daily-orchestrator.server");
  const { startEditorialStep } = await import("@/lib/pundit/editorial-step.server");
  const current = await claimRun({ ...input, requestId: step.id });
  const owner = { runId: current!.id, claimToken: current!.claim_token, mode: input.mode };
  const race = async (action: () => Promise<void>) => {
    const replies = await Promise.allSettled(Array.from({ length: 20 }, action));
    expect(replies.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(replies.filter((r) => r.status === "rejected")).toHaveLength(19);
  };
  await race(() => startEditorialStep(owner, coverageDate, "claims"));
  await race(() => startEditorialStep(owner, coverageDate, "write:zen"));
  await startEditorialStep(owner, coverageDate, "write:gaffer");
  const revision = randomUUID();
  await serviceRest(path, { method: "PATCH", body: { draft_revision: revision } });
  await race(() => startEditorialStep(owner, coverageDate, "record:zen", revision));
  const [logged] = await serviceRest<{ step_starts: Record<string, string> }[]>(
    path + "&select=step_starts",
  );
  expect(Object.keys(logged.step_starts).sort()).toEqual([
    "claims",
    "record:zen",
    "write:gaffer",
    "write:zen",
  ]);
  expect(JSON.stringify(logged.step_starts)).not.toContain(owner.claimToken);
  await finishRun({ ...owner, status: "failed" });
  await expect(startEditorialStep(owner, coverageDate, "record:gaffer", revision)).rejects.toThrow(
    /claim/,
  );
});

// The comparison uses a private, invented excerpt. It may never become step
// input, provider input or a fallback when a source loses permission.
it("keeps comparison text out of durable work and refuses a changed or expired source before writing", async () => {
  const { claimRun, finishRun } = await import("@/lib/pundit/daily-orchestrator.server");
  const { prepareEditorialStep, generatePunditStep } =
    await import("@/workflows/daily-pundit.steps");
  const ownerRow = await claimRun({ ...input, requestId: step.id });
  const owner = { runId: ownerRow!.id, claimToken: ownerRow!.claim_token, mode: input.mode };
  const comparison = "An invented and private sentence for this isolated comparison";
  const reference = await comparisonFixture(comparison);
  const calls = fixture();
  const prepare = () =>
    prepareEditorialStep(input.matchId, coverageDate, owner, input.punditIds, 6);
  try {
    const ready = await prepare();
    if ("failed" in ready) throw Error(ready.failure);
    expect.soft(JSON.stringify(ready).includes(comparison)).toBe(false);
    expect.soft(JSON.stringify(calls.mock.calls).includes(comparison)).toBe(false);
    expect.soft(calls.mock.calls.length).toBe(1);
    calls.mockClear();
    await reference.edit(comparison + " revised");
    const write = () =>
      generatePunditStep({
        owner,
        coverageDate,
        punditId: "zen",
        pack: ready.pack,
        claims: ready.claims,
        originalityVersion: ready.originalityVersion,
        maxAttempts: 1,
        limitUsd: 2,
      });
    await expect
      .soft(write())
      .resolves.toMatchObject({ failed: true, costUsd: 0, unpricedRequests: 0 });
    expect.soft(calls.mock.calls.length).toBe(0);
    await reference.edit(comparison);
    const accepted = await write();
    expect.soft(calls.mock.calls.length).toBe(15);
    expect.soft(JSON.stringify(calls.mock.calls).includes(comparison)).toBe(false);
    expect.soft(JSON.stringify(accepted).includes(comparison)).toBe(false);
    calls.mockClear();
    await reference.expire();
    await expect
      .soft(prepare())
      .resolves.toMatchObject({ failed: true, costUsd: 0, unpricedRequests: 0 });
    await expect
      .soft(write())
      .resolves.toMatchObject({ failed: true, costUsd: 0, unpricedRequests: 0 });
    expect.soft(calls.mock.calls.length).toBe(0);
  } finally {
    await reference.quarantine();
    await finishRun({ runId: owner.runId, claimToken: owner.claimToken, status: "failed" });
  }
});

// Simulate an intervening editorial decision after an actual worker returns.
// The original stub still runs, so the cost assertions cover each boundary.
it.each([
  ["claims", "2026-11-07", 1, 0.001],
  ["writers", "2026-11-08", 91, 0.091],
  ["queue", "2026-11-09", 16, 0.016],
] as const)(
  "holds a changed reference during %s without losing work already metered",
  async (phase, day, expectedCalls, expectedSpend) => {
    const { runDailyPunditPipeline } = await import("@/lib/pundit/daily-orchestrator.server");
    const generator = await import("@/lib/pundit/pundit-generator.server");
    const { base } = await syntheticDraft(day);
    const calls = fixture();
    const reference = await comparisonFixture("A private synthetic example for delayed review.");
    try {
      if (phase === "claims") {
        const claim = generator.generateClaimLaboratory;
        vi.spyOn(generator, "generateClaimLaboratory").mockImplementationOnce(async (pack) => {
          const result = await claim(pack);
          await reference.expire();
          return result;
        });
      } else {
        const write = generator.generateMeasuredVariant;
        vi.spyOn(generator, "generateMeasuredVariant").mockImplementationOnce(async (...args) => {
          const result = await write(...args);
          await reference.edit("The wording changed while the test writer was in progress.");
          return result;
        });
      }
      const attempt =
        phase === "queue"
          ? dailyPunditWorkflow({ ...input, coverageDate: day, matchId: base.pack.matchId })
          : runDailyPunditPipeline({ coverageDate: day, mode: input.mode, requestId: step.id });
      const refusal = await attempt.then(
        () => "",
        (error: Error) => error.message,
      );
      expect.soft(refusal).toMatch(/originality/i);
      expect.soft(calls.mock.calls.length).toBe(expectedCalls);
      expect
        .soft(await serviceRest("daily_drops?coverage_date=eq." + day + "&select=id"))
        .toEqual([]);
      const [receipt] = await serviceRest<unknown[]>(
        "editorial_runs?coverage_date=eq." + day + "&select=status,promise_checks",
      );
      expect.soft(receipt).toMatchObject({
        status: "failed",
        promise_checks: {
          spend: {
            claimCostUsd: 0.001,
            totalUsd: expectedSpend,
            knownUsd: expectedSpend,
            unpricedRequests: 0,
          },
        },
      });
    } finally {
      await reference.quarantine();
    }
  },
);
