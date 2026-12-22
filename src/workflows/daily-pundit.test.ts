import { beforeEach, expect, it, vi } from "vitest";
import { dailyPunditWorkflow } from "./daily-pundit";
import { publicRunOutcome } from "@/lib/api/editorial-request";
import { PUNDIT_IDS } from "@/lib/pundit/types";

const steps = vi.hoisted(() => ({
  claimEditorialRunStep: vi.fn(),
  completeRunStep: vi.fn(),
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
  steps.prepareEditorialStep.mockResolvedValue({ entities: [] });
  steps.generatePunditStep.mockImplementation(({ punditId }) => ({
    candidate: { punditId },
    attempts: 1,
    costUsd: 0,
  }));
  steps.persistEditorialStep.mockResolvedValue(held);
  steps.producePunditStep.mockResolvedValue({ punditId: "zen", passed: true });
  steps.finalizeProducedDropStep.mockResolvedValue(promise);
});

it("stops at one private listening hold for a partial daily pass", async () => {
  const result = await dailyPunditWorkflow(publish);
  expect(steps.generatePunditStep).toHaveBeenCalledTimes(6);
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
