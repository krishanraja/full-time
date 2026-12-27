import { beforeEach, expect, it, vi } from "vitest";
import { dailyPunditWorkflow } from "./daily-pundit";
import { publicRunOutcome } from "@/lib/api/editorial-request";
import { PUNDIT_IDS } from "@/lib/pundit/types";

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

const coverageDate = "2026-08-16";
const publish = { coverageDate, mode: "publication" as const };
const held = {
  dropId: "drop",
  revision: "revision",
  approvedPundits: ["zen"],
  status: "narration_review",
  variantIds: PUNDIT_IDS.map((punditId) => ({ punditId, variantId: punditId + "-id" })),
};
const promise = { passed: true, checks: [], publishing: ["zen"] };

beforeEach(() => {
  vi.resetAllMocks();
  steps.claimEditorialRunStep.mockResolvedValue({ id: "run", claim_token: "owner" });
  steps.selectFeatureMatchStep.mockResolvedValue("match");
  steps.prepareEditorialStep.mockImplementation(async (_match, _day, _owner, pundits) => ({
    entities: [],
    claimCostUsd: 0.01234,
    clearedPundits: pundits ?? [...PUNDIT_IDS],
  }));
  steps.generatePunditStep.mockImplementation(({ punditId }) => ({
    candidate: { punditId },
    attempts: 1,
    costUsd: 0.12345,
  }));
  steps.persistEditorialStep.mockResolvedValue(held);
  steps.producePunditStep.mockResolvedValue({ punditId: "zen", passed: true });
  steps.finalizeProducedDropStep.mockResolvedValue(promise);
});

it("stops at one private listening hold for a partial daily pass", async () => {
  const result = await dailyPunditWorkflow(publish);
  const owner = { runId: "run", claimToken: "owner", mode: "publication" };
  expect(steps.prepareEditorialStep).toHaveBeenCalledWith("match", coverageDate, owner, undefined, 6);
  expect(steps.generatePunditStep).toHaveBeenCalledTimes(6);
  for (const [args] of steps.generatePunditStep.mock.calls)
    expect(args).toMatchObject({ owner, coverageDate });
  expect(steps.producePunditStep).toHaveBeenCalledWith(
    expect.objectContaining({ owner, coverageDate }),
  );
  expect(steps.producePunditStep).toHaveBeenCalledTimes(1);
  expect(steps.finalizeProducedDropStep).toHaveBeenCalledWith(
    expect.objectContaining({ publicationRequested: true, revision: "revision" }),
  );
  expect(steps.queueListeningReviewStep).toHaveBeenCalledExactlyOnceWith({
    runId: "run",
    claimToken: "owner",
    dropId: "drop",
    revision: "revision",
    report: expect.objectContaining({ ...promise, revision: "revision" }),
  });
  expect(steps.completeRunStep).not.toHaveBeenCalled();
  expect(publicRunOutcome(result)).toBe("awaiting_review");
});

it("reserves no listening decision when the take is withheld or private", async () => {
  steps.finalizeProducedDropStep.mockResolvedValueOnce({ passed: false, checks: [] });
  expect(publicRunOutcome(await dailyPunditWorkflow(publish))).toBe("withheld");
  expect(steps.completeRunStep).toHaveBeenCalledWith(
    expect.objectContaining({ status: "quarantined" }),
  );
  expect(
    publicRunOutcome(
      await dailyPunditWorkflow({ coverageDate, mode: "full_rehearsal", punditIds: ["zen"] }),
    ),
  ).toBe("private_pass");
  expect(steps.completeRunStep).toHaveBeenCalledWith(
    expect.objectContaining({ status: "passed", mode: "full_rehearsal" }),
  );
  expect(steps.queueListeningReviewStep).not.toHaveBeenCalled();
});

it("cannot treat a failed hold or an explicit diagnostic as public", async () => {
  await expect(dailyPunditWorkflow({ ...publish, maxAttempts: 1 })).rejects.toThrow(/diagnostic/);
  expect(steps.claimEditorialRunStep).not.toHaveBeenCalled();
  steps.queueListeningReviewStep.mockRejectedValueOnce(new Error("lost response"));
  await expect(dailyPunditWorkflow(publish)).rejects.toThrow(/lost response/);
  expect(steps.completeRunStep).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ status: "failed" }),
  );
});

it("retains shared and individual amounts while a partial show waits for listening", async () => {
  await dailyPunditWorkflow(publish);
  const { report } = steps.queueListeningReviewStep.mock.calls[0][0];
  expect(report.spend).toMatchObject({
    claimCostUsd: 0.01234,
    totalUsd: 0.75304,
    knownUsd: 0.75304,
    unpricedRequests: 0,
    incompleteSteps: [],
    byPundit: { zen: 0.12345, gaffer: 0.12345 },
    attemptsByPundit: { zen: 1, stats: 1 },
    writtenButNotProduced: ["gaffer", "stats", "romantic", "doomer", "banter"],
  });
});

it("retains later sibling amounts when a step loses its reply", async () => {
  const late = vi.fn();
  steps.generatePunditStep.mockImplementation(async ({ punditId }) => {
    if (punditId === "zen") throw new Error("private transport message");
    await new Promise<void>((resolve) => setImmediate(resolve));
    late();
    return { candidate: { punditId }, attempts: 1, costUsd: 0.02 };
  });
  await expect(dailyPunditWorkflow(publish)).rejects.toThrow();
  expect(late).toHaveBeenCalledTimes(5);
  const { promiseChecks } = steps.completeRunStep.mock.calls[0][0];
  expect(promiseChecks.spend).toMatchObject({
    knownUsd: 0.11234,
    totalUsd: null,
    incompleteSteps: ["zen"],
    byPundit: { zen: null, gaffer: 0.02 },
  });
  expect(JSON.stringify(promiseChecks)).not.toContain("private transport message");
  expect(steps.persistEditorialStep).not.toHaveBeenCalled();
  expect(steps.producePunditStep).not.toHaveBeenCalled();
});

it("distinguishes a failed audio request from an edition withheld before audio", async () => {
  steps.producePunditStep.mockResolvedValue({ punditId: "zen", passed: false });
  steps.finalizeProducedDropStep.mockResolvedValueOnce({ passed: false, checks: [] });
  await dailyPunditWorkflow(publish);
  const { promiseChecks } = steps.completeRunStep.mock.calls[0][0];
  expect(promiseChecks.spend).toMatchObject({
    totalUsd: 0.75304,
    productionFailed: ["zen"],
    writtenButNotProduced: ["gaffer", "stats", "romantic", "doomer", "banter"],
  });
});

it("recovers the same take from storage without another recording request", async () => {
  steps.producePunditStep.mockRejectedValueOnce(new Error("lost confirmation"));
  steps.confirmRecordingStep.mockResolvedValueOnce({ punditId: "zen", passed: true });
  expect(publicRunOutcome(await dailyPunditWorkflow(publish))).toBe("awaiting_review");
  expect(steps.producePunditStep).toHaveBeenCalledTimes(1);
  expect(steps.confirmRecordingStep).toHaveBeenCalledExactlyOnceWith({
    dropId: "drop",
    revision: "revision",
    variantId: "zen-id",
    punditId: "zen",
    publicationRequested: true,
    coverageDate,
  });
  expect(steps.finalizeProducedDropStep).toHaveBeenCalledOnce();
  const { report } = steps.queueListeningReviewStep.mock.calls[0][0];
  expect(report.spend).toMatchObject({ productionRecovered: ["zen"], productionUnconfirmed: [] });
});

it("holds mismatched and malformed receipts and records the interrupted draft", async () => {
  steps.producePunditStep.mockResolvedValueOnce({ punditId: "zen", passed: "false" });
  steps.confirmRecordingStep.mockResolvedValueOnce(null);
  await expect(dailyPunditWorkflow(publish)).rejects.toThrow(/confirmation/);
  expect(steps.finalizeProducedDropStep).not.toHaveBeenCalled();
  expect(steps.completeRunStep).toHaveBeenCalledWith(
    expect.objectContaining({
      mode: "publication",
      status: "failed",
      dropId: "drop",
      promiseChecks: expect.objectContaining({ revision: "revision" }),
    }),
  );
});

it("does not turn an interrupted production reply into a zero-dollar estimate", async () => {
  steps.producePunditStep.mockRejectedValueOnce(new Error("lost confirmation"));
  await expect(dailyPunditWorkflow(publish)).rejects.toThrow();
  const { promiseChecks } = steps.completeRunStep.mock.calls[0][0];
  expect(promiseChecks.spend).toMatchObject({ totalUsd: 0.75304, productionUnconfirmed: ["zen"] });
  expect(steps.queueListeningReviewStep).not.toHaveBeenCalled();
});

it.each([
  { coverageDate: "2026-02-29" },
  { coverageDate: "2026-22-01" },
  { punditIds: [] },
  { punditIds: ["zen", "zen"] },
  { punditIds: ["not-a-pundit"] },
  { maxAttempts: 0 },
  { maxAttempts: 11 },
  { maxAttempts: 2.5 },
  { matchId: " " },
  { mode: "post" },
])("rejects invalid durable input before any work (%j)", async (extra) => {
  const value = { coverageDate, mode: "full_rehearsal", ...extra };
  await expect(dailyPunditWorkflow(value as typeof publish)).rejects.toThrow();
  expect(steps.claimEditorialRunStep).not.toHaveBeenCalled();
  expect(steps.generatePunditStep).not.toHaveBeenCalled();
});

it("records zero for a confirmed preparation block and unknown for a lost step", async () => {
  const reason = "Missing a voice clearance.";
  steps.prepareEditorialStep.mockResolvedValueOnce({
    failed: true,
    failure: reason,
    costUsd: 0,
    unpricedRequests: 0,
  });
  await expect(dailyPunditWorkflow(publish)).rejects.toThrow(reason);
  const [first] = steps.completeRunStep.mock.calls[0];
  expect(first.promiseChecks.spend).toMatchObject({ totalUsd: 0, incompleteSteps: [] });
  steps.prepareEditorialStep.mockRejectedValueOnce(new Error("Could not confirm step delivery."));
  await expect(dailyPunditWorkflow(publish)).rejects.toThrow();
  const [second] = steps.completeRunStep.mock.calls[1];
  expect(second.promiseChecks.spend).toMatchObject({ totalUsd: null, incompleteSteps: ["claim"] });
  expect(steps.generatePunditStep).not.toHaveBeenCalled();
});
