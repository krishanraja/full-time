import { idealRehearsal, revision } from "../../../tests/release-fixture";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { evaluateReleaseReadiness } from "./release-readiness.server";

const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("./service-rest.server", () => ({ serviceRest: read, serviceRestAll: read }));

let data: ReturnType<typeof idealRehearsal>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime("2026-12-23T07:05:00Z");
  vi.stubEnv("PRELAUNCH_MODE", "true");
  vi.stubEnv("BILLING_ENABLED", "false");
  vi.stubEnv("VITE_PRELAUNCH_MODE", "true");
  vi.stubEnv("VITE_BILLING_ENABLED", "false");
  vi.stubEnv("TTS_MONTHLY_CHARACTER_CAPACITY", "1500000");
  vi.stubEnv("TTS_USAGE_ALERTING_CONFIGURED", "true");
  data = idealRehearsal();
  read.mockReset().mockImplementation(async (path: string) => {
    const table = path.split("?")[0] as keyof typeof data;
    if (!data[table]) throw new Error("No local fixture for " + table);
    return data[table];
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function result() {
  const { snapshot } = await evaluateReleaseReadiness(revision);
  return snapshot.gates.filter((g) => !g.passed).map((g) => g.name);
}

it("recognises a complete synthetic slate", async () => {
  expect(await result()).toEqual([]);
});

it("does not let a different version take another game's empty spot", async () => {
  const prior = { ...data.evaluation_runs[0], id: "other-version", spec_version: 99 };
  data.evaluation_runs.push(prior);
  expect(await result()).toEqual([]);
  data.evaluation_runs.splice(359, 1);
  expect(data.evaluation_runs).toHaveLength(360);
  expect(await result()).toEqual(
    expect.arrayContaining(["evaluation_scripts", "hard_gates", "evaluation_approval"]),
  );
});

it("requires the actual held-out matches to be approved", async () => {
  data.evaluation_matches[0].founder_approved = false;
  expect(await result()).toContain("evaluation_manifest");
});

it("does not average away a missing qualitative judgment", async () => {
  delete data.evaluation_runs[0].qualitative_scores.clarity;
  expect(await result()).toContain("median_zen_clarity");
});

it("measures casual fan comprehension with fan answers", async () => {
  const fans = data.evaluation_reviews.filter((r) => r.reviewer_panel === "fan");
  // 75% among fans. Pooling founder and analyst answers raises it above 90%.
  fans.slice(0, 90).forEach((r) => (r.main_claim_understood = false));
  expect(await result()).toContain("casual_fan_comprehension_zen");
});

it("requires all four listening panels", async () => {
  data.current_audio_reviews = data.current_audio_reviews.filter((r) => r.reviewer_panel !== "fan");
  expect(await result()).toContain("audio_panels");
});

it("keeps an unfavourable current full listen in the decision", async () => {
  data.current_audio_reviews[0].approved = false;
  expect(await result()).toContain("audio_defects_zen");
});

it("checks both blind panels without including the founder's answers", async () => {
  data.evaluation_reviews = data.evaluation_reviews.filter((r) => r.reviewer_panel !== "analyst");
  const fans = data.evaluation_reviews.filter((r) => r.reviewer_panel === "fan");
  fans.slice(0, 130).forEach((r) => {
    r.persona_guess = r.persona_guess === "zen" ? "doomer" : "zen";
    r.preferred_over_current = false;
    r.preferred_over_generic = false;
  });
  expect(await result()).toEqual(
    expect.arrayContaining([
      "script_panels_zen",
      "blind_persona_script_zen",
      "preference_current_zen",
      "preference_generic_zen",
    ]),
  );
});

it("does not let a single founder identify an audio panel's voices", async () => {
  data.current_audio_reviews.forEach((r) => {
    if (r.reviewer_panel !== "founder") Object.assign(r, { persona_guess: null });
  });
  expect(await result()).toContain("blind_persona_audio_zen");
});

it.each([
  { completed_at: null },
  { deadline_at: null },
  { completed_at: "2026-12-22T06:45:00.001Z" },
  { completed_at: "2026-12-22T07:20:00Z", deadline_at: "2026-12-22T07:30:00Z" },
  { completed_at: "2026-12-20T06:45:00Z" },
])("requires a completed on-time rehearsal even with a stored pass %o", async (change) => {
  Object.assign(data.rehearsal_runs[0], change);
  expect(await result()).toContain("seven_rehearsals");
});

it("checks 06:45 in London as the clocks change", async () => {
  const dates = ["03-28", "03-27", "03-26", "03-25", "03-24", "03-23", "03-22"];
  data.rehearsal_runs = dates.map((day, i) => ({
    ...data.rehearsal_runs[i],
    coverage_date: "2026-" + day,
    deadline_at: `2026-03-${29 - i}T0${i === 0 ? 5 : 6}:45:00Z`,
    completed_at: `2026-03-${29 - i}T0${i === 0 ? 5 : 6}:45:00Z`,
  }));
  expect(await result()).toEqual([]);
  Object.assign(data.rehearsal_runs[0], {
    completed_at: "2026-03-29T06:40:00Z",
    deadline_at: "2026-03-29T06:45:00Z",
  });
  expect(await result()).toContain("seven_rehearsals");
});

it.each([
  { revision: "b".repeat(40) },
  { signed_at: "2026-12-23T07:05:01Z" },
  { expires_at: "2026-12-23T07:05:00Z" },
])("requires a current signoff for the exact revision %o", async (change) => {
  Object.assign(data.release_signoffs[0], change);
  expect(await result()).toContain("release_signoffs");
});

it("checks for a measured baseline win and actual calibration", async () => {
  Object.assign(data.forecast_models[0], { model_brier: 0.64, calibration_error: null });
  expect(await result()).toEqual(
    expect.arrayContaining(["forecast_backtest", "forecast_calibration"]),
  );
});

it("requires a real citation, settled receipt and measured character capacity", async () => {
  data.prediction_ledger[2].receipt = "  ";
  data.concept_cards[0].citations.sourceLanguageSpans = ["  "];
  vi.stubEnv("TTS_MONTHLY_CHARACTER_CAPACITY", "Infinity");
  expect(await result()).toEqual(
    expect.arrayContaining(["prediction_receipts", "research_rights", "tts_capacity"]),
  );
});

it.each(["VITE_PRELAUNCH_MODE", "PRELAUNCH_MODE", "VITE_BILLING_ENABLED", "BILLING_ENABLED"])(
  "fails prelaunch with %s switched to launch",
  async (name) => {
    vi.stubEnv(name, name.includes("PRELAUNCH") ? "false" : "true");
    expect(await result()).toContain("prelaunch_truthfulness");
  },
);

it("never counts work still reserved as a completed script", async () => {
  data.evaluation_runs[0].status = "reserved";
  expect(await result()).toEqual(
    expect.arrayContaining([
      "evaluation_scripts",
      "hard_gates",
      "evaluation_approval",
      "median_zen_clarity",
    ]),
  );
});

it.each([
  { approved_at: "2026-12-23T07:05:01Z" },
  { status: "quarantined" },
  { expires_at: "2026-12-23T07:05:00Z" },
  { permission_basis: " " },
  { permitted_uses: ["abstract_concepts"] },
  { id: "unrelated" },
])("checks recorded permission for the specific internal use %o", async (change) => {
  Object.assign(data.research_sources[0], change);
  expect(await result()).toContain("research_rights");
});

it("requires an excerpt that can actually be compared", async () => {
  data.concept_cards[0].citations.sourceLanguageSpans = [". . . . . ."];
  expect(await result()).toContain("research_rights");
  data.concept_cards = [];
  expect(await result()).toContain("research_rights");
});

it.each([
  ["missing evidence", { status: "unjudgeable" }],
  ["wrong grade", { status: "correct" }],
  ["open call", { status: "open" }],
  ["wrong claim time", { locked_at: "2026-12-11T00:00:00Z" }],
  ["missing match", { match: null }],
  ["no current observations", { settlement: null }],
  ["repeated voice", { pundit_id: "zen" }],
  ["unknown voice", { pundit_id: "invented" }],
])("never treats %s as a public receipt just because it contains prose", async (_, change) => {
  Object.assign(data.prediction_ledger[1], change);
  expect(await result()).toContain("prediction_receipts");
});

it("checks the current result and both parts of every eligible receipt", async () => {
  const call = data.prediction_ledger[0];
  call.match.context.feeds_agree = false;
  expect(await result()).toContain("prediction_receipts");
  call.match.context.feeds_agree = true;
  call.match.stats.away_shots++;
  expect(await result()).toContain("prediction_receipts");
});

it("allows a documented unjudgeable call only alongside real receipts for all six", async () => {
  data.prediction_ledger.push({
    ...data.prediction_ledger[0],
    id: "62220000-0000-4000-8000-000000000010",
    status: "unjudgeable",
  });
  expect(await result()).toEqual([]);
  data.prediction_ledger.at(-1)!.receipt = "  ";
  expect(await result()).toContain("prediction_receipts");
});
