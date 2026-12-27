import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PUNDIT_IDS, type PunditId } from "./types";
import { PUBLIC_NIGHT_MIN_VOICES } from "./preflight";
import { evaluatePreflight } from "./preflight.server";
import { prepareEditorialStep } from "@/workflows/daily-pundit.steps";

const local = vi.hoisted(() => ({
  voices: [] as string[],
  spend: vi.fn(async () => ["simulated claim"]),
  agreement: true as boolean | null,
  live: true,
  stamp: "2026-09-04T12:00:00Z",
  passed: true,
  released: false,
  /** Undefined uses the real limit on approved voices for a public night. */
  minimum: undefined as number | undefined,
}));
vi.mock("./preflight", async (original) => {
  const actual = await original<typeof import("./preflight")>();
  return {
    ...actual,
    assessPreflight: (...[readings, pundits, minimum]: Parameters<typeof actual.assessPreflight>) =>
      actual.assessPreflight(readings, pundits, local.minimum ?? minimum),
  };
});
vi.mock("./asset-storage.server", () => ({ assertPrivateStaging: async () => undefined }));
vi.mock("./voice-clearance.server", () => ({
  readClearedVoices: async () => local.voices.map((pundit_id) => ({ pundit_id })),
}));
vi.mock("./structured-match.server", () => ({
  loadStructuredMatch: async () => ({ coverageDate: "2026-12-20", input: {}, entities: [] }),
}));
vi.mock("./evidence", () => ({ buildEvidencePack: () => ({}) }));
vi.mock("./pundit-generator.server", () => ({ generateClaimLaboratory: local.spend }));
vi.mock("./self-originality.server", () => ({ loadRecentlyPublishedLines: async () => [] }));
vi.mock("./research-originality.server", () => ({
  verifiedOriginality: async () => ({ spans: [], version: "local" }),
}));
vi.mock("./service-rest.server", () => ({
  serviceRpc: async (name: string) => name === "start_editorial_step",
  serviceRest: async (path: string) => {
    if (path.startsWith("release_state?"))
      return [
        {
          status: local.live ? "live" : "prelaunch",
          public_launch_enabled: true,
          gates_verified_at: local.stamp,
          verified_revision: "test",
          gate_snapshot_hash: "fixture",
        },
      ];
    if (path.startsWith("release_gate_runs?"))
      return [{ passed: true, snapshot: { passed: local.passed } }];
    if (path.startsWith("matches?"))
      return [
        {
          id: "af_7",
          status: "finished",
          league_id: "af_39",
          kickoff_at: "2026-12-20T14:00:00Z",
          home_team_id: "a",
          away_team_id: "b",
          home_score: 1,
          away_score: 0,
          events: [{ type: "goal", team_id: "a" }],
          context: { feeds_agree: local.agreement },
          stats: { match_id: "af_7" },
        },
      ];
    if (path.startsWith("daily_drops?"))
      return local.released ? [{ id: "d", status: "published" }] : [];
    throw Error("Unexpected service read");
  },
}));

const request = { coverageDate: "2026-12-20", matchId: "af_7" };
const run = (publication = true, subset?: PunditId[]) =>
  prepareEditorialStep(
    request.matchId,
    request.coverageDate,
    {
      runId: "fixture",
      claimToken: "local",
      mode: publication ? "publication" : "full_rehearsal",
    },
    subset,
    6,
  );

beforeEach(() => {
  local.voices = [...PUNDIT_IDS];
  local.spend.mockClear();
  local.live = local.passed = local.agreement = true;
  local.stamp = "2026-09-04T12:00:00Z";
  local.released = false;
  local.minimum = undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw Error("No provider allowed");
    }),
  );
  for (const name of [
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "ANTHROPIC_API_KEY",
    "CRON_SECRET",
    "ELEVENLABS_API_KEY",
  ])
    vi.stubEnv(name, "fake-private-sentinel");
  for (const name of [
    "PUNDIT_MAX_STEP_COST_USD",
    "PUNDIT_MODEL_STUB",
    "PUNDIT_WRITER_MODEL",
    "PUNDIT_JUDGE_MODEL",
    "WRITER_MODEL",
    "JUDGE_MODEL",
    "OPENAI_API_KEY",
    "GOOGLE_AI_API_KEY",
  ])
    vi.stubEnv(name, undefined);
  vi.stubEnv("PRELAUNCH_MODE", "false");
  vi.stubEnv("PUNDIT_PUBLICATION_ENABLED", "true");
  vi.stubEnv("ENABLE_PRIVATE_REHEARSALS", "false");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("no model work before a viable run", () => {
  it("finds the keys of the actual writer and judge, including the legacy fallback", async () => {
    vi.stubEnv("PUNDIT_WRITER_MODEL", "gpt-5-mini");
    vi.stubEnv("JUDGE_MODEL", "gemini-3.5-flash");
    const report = await evaluatePreflight(request);
    expect(report.ready).toBe(false);
    expect(report.blockers).toEqual(
      expect.arrayContaining([
        "OPENAI_API_KEY is not configured.",
        "GOOGLE_AI_API_KEY is not configured.",
      ]),
    );
    expect(JSON.stringify(report)).not.toContain("fake-private-sentinel");
    vi.stubEnv("ANTHROPIC_API_KEY", undefined);
    vi.stubEnv("OPENAI_API_KEY", "local");
    vi.stubEnv("GOOGLE_AI_API_KEY", "local");
    expect((await evaluatePreflight(request)).ready).toBe(true);
    await run();
    expect(local.spend).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["writer missing", () => vi.stubEnv("ANTHROPIC_API_KEY", undefined)],
    ["judge missing", () => vi.stubEnv("PUNDIT_JUDGE_MODEL", "gpt-5-mini")],
    ["disabled ceiling", () => vi.stubEnv("PUNDIT_MAX_STEP_COST_USD", "0")],
    ["invalid ceiling", () => vi.stubEnv("PUNDIT_MAX_STEP_COST_USD", "1.5USD")],
    ["negative ceiling", () => vi.stubEnv("PUNDIT_MAX_STEP_COST_USD", "-2")],
    ["empty model", () => vi.stubEnv("PUNDIT_WRITER_MODEL", " ")],
    ["speech missing", () => vi.stubEnv("ELEVENLABS_API_KEY", " ")],
    [
      "publication disabled after queueing",
      () => vi.stubEnv("PUNDIT_PUBLICATION_ENABLED", "false"),
    ],
    ["private environment after queueing", () => vi.stubEnv("PRELAUNCH_MODE", "true")],
    [
      "release held",
      () => {
        local.live = false;
      },
    ],
    [
      "future snapshot",
      () => {
        local.stamp = "2099-01-01T00:00:00Z";
      },
    ],
    [
      "snapshot result changed",
      () => {
        local.passed = false;
      },
    ],
    [
      "day already released",
      () => {
        local.released = true;
      },
    ],
    ["placeholder in publication", () => vi.stubEnv("PUNDIT_MODEL_STUB", "true")],
  ] as const)("stops before claim generation when %s", async (_, breakPath) => {
    breakPath();
    await expect(run()).resolves.toMatchObject({
      failed: true,
      costUsd: 0,
      unpricedRequests: 0,
      failure: expect.any(String),
    });
    expect(local.spend).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("requires private permission for both kinds of diagnostic even in live mode", async () => {
    for (const selection of [{ maxAttempts: 1 }, { punditIds: ["zen"] as PunditId[] }]) {
      const report = await evaluatePreflight({ ...request, ...selection });
      expect(report.ready).toBe(false);
      expect(report.blockers.join(" ")).toMatch(/private rehearsals/i);
    }
    await expect(run(false, ["zen"])).resolves.toMatchObject({
      failed: true,
      costUsd: 0,
      unpricedRequests: 0,
      failure: expect.stringMatching(/private rehearsals/i),
    });
    expect(local.spend).not.toHaveBeenCalled();
  });
  it.each([
    [0, "0 are approved"],
    [1, "1 is approved"],
    [5, "5 are approved"],
  ])("stops a public night with %i of six voices before any paid call", async (count, said) => {
    local.minimum = 6;
    local.voices = PUNDIT_IDS.slice(0, count);
    expect(await evaluatePreflight(request)).toMatchObject({
      ready: false,
      canStart: false,
      mode: "publication",
    });
    await expect(run()).resolves.toMatchObject({
      failed: true,
      costUsd: 0,
      unpricedRequests: 0,
      failure: expect.stringContaining(
        `A public night needs at least 6 approved AI Pundit voices, and ${said}.`,
      ),
    });
    expect(local.spend).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  // No figure is handed over here, so this follows the constant if it changes.
  it("holds a real run to the constant", async () => {
    local.voices = PUNDIT_IDS.slice(0, PUBLIC_NIGHT_MIN_VOICES - 1);
    await expect(run()).resolves.toMatchObject({
      failed: true,
      costUsd: 0,
      unpricedRequests: 0,
      failure: expect.stringContaining(
        `A public night needs at least ${PUBLIC_NIGHT_MIN_VOICES} approved`,
      ),
    });
    expect(local.spend).not.toHaveBeenCalled();
    local.voices = PUNDIT_IDS.slice(0, PUBLIC_NIGHT_MIN_VOICES);
    expect(await run()).toMatchObject({ clearedPundits: local.voices });
  });
  // The next two run with the limit at one, as it will be once the live
  // database accepts a public night with fewer than six shows.
  it("preserves individual withholding and still needs an eligible recording", async () => {
    local.minimum = 1;
    local.voices = ["zen"];
    expect(await evaluatePreflight(request)).toMatchObject({
      ready: false,
      canStart: true,
      mode: "publication",
      coverageDate: request.coverageDate,
      requestedPundits: PUNDIT_IDS,
    });
    expect(await run()).toMatchObject({ clearedPundits: ["zen"] });
    local.voices = [];
    await expect(run()).resolves.toMatchObject({
      failed: true,
      costUsd: 0,
      unpricedRequests: 0,
      failure: expect.stringMatching(/no licensed/i),
    });
    expect(local.spend).toHaveBeenCalledOnce();
  });
  it("returns only requested pundits, and only those with a cleared voice", async () => {
    local.minimum = 1;
    expect(await run(true, ["stats", "zen"])).toMatchObject({ clearedPundits: ["zen", "stats"] });
    local.voices = ["zen", "banter"];
    expect(await run(true, ["stats", "zen"])).toMatchObject({ clearedPundits: ["zen"] });
  });
  it("checks only requested voices for a private test and keeps unconfirmed facts private", async () => {
    vi.stubEnv("ENABLE_PRIVATE_REHEARSALS", "true");
    local.agreement = null;
    local.voices = ["zen"];
    local.live = false;
    const diagnostic = { ...request, punditIds: ["zen"] as PunditId[] };
    const report = await evaluatePreflight(diagnostic);
    expect(report.ready).toBe(true);
    expect(report.warnings.join(" ")).toMatch(/no independent confirmation/i);
    expect((await evaluatePreflight(request)).ready).toBe(false);
    await run(false, ["zen"]);
    expect(local.spend).toHaveBeenCalledOnce();
    local.agreement = false;
    expect((await evaluatePreflight(diagnostic)).ready).toBe(false);
  });
});
