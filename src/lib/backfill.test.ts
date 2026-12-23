import { describe, expect, it } from "vitest";
import { backfillOptions, confirmedIntake } from "../../scripts/backfill-history.mjs";

const date = "2026-09-19";
const args = ["--from", date, "--to", date, "--season", "2026"];
const at = new Date("2026-09-19T23:00:00Z");
const receipt = {
  requestId: "test",
  ledgerConfirmed: true,
  date,
  season: 2026,
  finished: 1,
  enriched: 1,
  warnings: [],
  ok: true,
  calls: 6,
  crosscheck: { agreed: 1, disagreed: 0, unmatched: 0 },
};

describe("bounded historical intake", () => {
  it("uses the last completed London day and caps the number of days", () => {
    expect(backfillOptions(args, at)).toMatchObject({ from: date, to: date, maxDays: 30 });
    expect(() => backfillOptions(args, new Date(at.getTime() - 1))).toThrow(/completed/);
    expect(backfillOptions([...args, "--max-days", "1"], at).maxDays).toBe(1);
  });
  it.each([
    ["--max-days", "1.1"],
    ["--max-days", "61"],
    ["--to", "2026-09-20"],
    ["--skipCoverage", "1"],
    ["--season", "2026"],
  ])("rejects duplicate or unsupported %s %s before the request", (key, value) => {
    expect(() => backfillOptions([...args, key, value], at)).toThrow();
  });
  it("requires ranges to be real, ordered and covered by one season", () => {
    expect(() => backfillOptions(["--from", "2026-06-01", ...args.slice(2)], at)).toThrow();
    expect(() => backfillOptions(["--from", "2026-07-32", ...args.slice(2)], at)).toThrow();
    expect(() =>
      backfillOptions([...args.slice(0, 3), "2026-09-18", ...args.slice(4)], at),
    ).toThrow();
  });
  it.each([
    { ok: false },
    { ledgerConfirmed: false },
    { ledgerConfirmed: undefined },
    { ledgerConfirmed: "true" },
    { ledgerConfirmed: null },
    { aborted: "stop" },
    { requestId: " " },
    { season: 2025 },
    { date: "2026-09-18" },
    { finished: 2 },
    { finished: 0, enriched: 0 },
    { warnings: ["partial"] },
    { heldContent: 1 },
    { heldContent: false },
    { crosscheck: null },
    { crosscheck: { disagreed: 1 } },
    { crosscheck: { disagreed: 0 } },
    { crosscheck: { agreed: 1, disagreed: 0, unmatched: 1 } },
    { crosscheck: { agreed: 0, disagreed: 0, unmatched: 1 } },
    { crosscheck: { agreed: 2, disagreed: 0, unmatched: 0 } },
    { calls: 0 },
    { calls: null },
    { result: "no_finals" },
    { error: "Partial write" },
    { lostWrites: ["fixture"] },
    { rejected: ["fixture"] },
    { finished: 0, enriched: 0, result: "no_fixtures" },
  ])("stops at an ambiguous receipt %j", (patch) => {
    expect(confirmedIntake({ ...receipt, ...patch }, date, "2026")).toBe(false);
  });
  it("accepts a complete write or an explicit empty day", () => {
    expect(confirmedIntake(receipt, date, "2026")).toBe(true);
    expect(
      confirmedIntake(
        { ...receipt, finished: 0, enriched: 0, crosscheck: undefined, result: "no_fixtures" },
        date,
        "2026",
      ),
    ).toBe(true);
  });
});
