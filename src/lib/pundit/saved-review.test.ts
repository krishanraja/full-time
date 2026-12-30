import { describe, expect, it } from "vitest";
import { recordingRequestId, reviewRequestId, savedReview, type ReviewedRun } from "./saved-review";
import type { HarnessResult } from "./types";

const required = ["factual_entailment", "insight"];
const pass = (harness: string, passed = true) => ({ harness, passed }) as HarnessResult;
const run = (change: Partial<ReviewedRun> = {}, checks = required.map((n) => pass(n))) =>
  ({
    request_id: reviewRequestId("abc"),
    mode: "publication",
    status: "quarantined",
    draft_revision: null,
    promise_checks: { costUsd: 0.25, editorialChecks: checks },
    ...change,
  }) satisfies ReviewedRun;
const read = (value: ReviewedRun | undefined) => savedReview(value, "abc", required);

describe("savedReview", () => {
  it("reuses a passing review of the same words", () => {
    expect(read(run())).toMatchObject({ costUsd: 0.25, checks: [{}, {}] });
  });
  it("allows the next approved recording to follow the last one only", () => {
    const recorded = run({ request_id: recordingRequestId("abc"), draft_revision: "revision" });
    const again = (value: ReviewedRun, recording: number) =>
      savedReview(value, "abc", required, recording);
    expect(again(recorded, 2)?.checks).toHaveLength(2);
    expect(again(recorded, 3)).toBeNull();
    expect(again(run(), 2)).toBeNull();
    expect(recordingRequestId("abc", 2)).not.toBe(recordingRequestId("abc"));
  });
  it.each([
    ["no run", undefined],
    ["another script", run({ request_id: reviewRequestId("other") })],
    ["a review that was already reused", run({ request_id: "manual:recorded-abc" })],
    ["a run still going", run({ status: "running" })],
    ["a script that was saved", run({ draft_revision: "revision" })],
    ["a private run", run({ mode: "editorial" })],
    ["a refused check", run({}, [pass("factual_entailment", false), pass("insight")])],
    ["a missing check", run({}, [pass("insight")])],
    [
      "a review with no recorded cost",
      run({ promise_checks: { editorialChecks: required.map((n) => pass(n)) } }),
    ],
  ])("refuses %s", (_name, value) => {
    expect(read(value)).toBeNull();
  });
});
