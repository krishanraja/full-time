import { describe, expect, it } from "vitest";
import { assessPreflight, PUBLIC_NIGHT_MIN_VOICES, type PreflightReadings } from "./preflight";
import { PUNDIT_IDS } from "./types";

/** An environment that would actually publish. */
const ready = (): PreflightReadings => ({
  configured: {
    SUPABASE_URL: true,
    SUPABASE_SERVICE_ROLE_KEY: true,
    ANTHROPIC_API_KEY: true,
    ELEVENLABS_API_KEY: true,
    CRON_SECRET: true,
  },
  coverageDate: "2026-12-20",
  mode: "publication",
  privateRehearsalsEnabled: true,
  models: { valid: true, keys: ["ANTHROPIC_API_KEY"] },
  prelaunchMode: false,
  publicationEnabled: true,
  modelStub: false,
  release: {
    publicLaunchEnabled: true,
    gatesVerifiedAt: "2026-09-04T21:39:26Z",
    snapshotBacked: true,
  },
  privateStorageVerified: true,
  punditsWithSelectedVoice: [...PUNDIT_IDS],
  punditsWithConfiguredVoice: [...PUNDIT_IDS],
  existingDrop: null,
  match: { id: "af_1557393", found: true, finished: true, events: 15, hasStats: true },
  selectionFailure: null,
});

const slot = {
  id: "d1",
  status: "quarantined",
  publishedAt: null,
  publicationRequested: false,
  matchIds: ["af_1557393"],
};

const assess = (changes: Partial<PreflightReadings>) =>
  assessPreflight({ ...ready(), ...changes }, PUNDIT_IDS);

describe("how many approved voices a public night needs", () => {
  // The figure is handed over, so these cases test the rule and stay true
  // whatever PUBLIC_NIGHT_MIN_VOICES says. Without one the constant is used.
  const night = (approved: number, minimum?: number) =>
    assessPreflight(
      { ...ready(), punditsWithSelectedVoice: PUNDIT_IDS.slice(0, approved) },
      PUNDIT_IDS,
      minimum,
    );

  // The live database refuses a public draft with fewer shows, and it only
  // says so once the writing is paid for. This is the one test that pins the
  // figure. Change it together with the constant, after the two migrations
  // named beside the constant are applied.
  it("asks for six while the live database accepts nothing less", () => {
    expect(PUBLIC_NIGHT_MIN_VOICES).toBe(6);
  });

  it("uses that figure when a run names no other", () => {
    for (let approved = 0; approved <= PUNDIT_IDS.length; approved += 1)
      expect(night(approved)).toEqual(night(approved, PUBLIC_NIGHT_MIN_VOICES));
  });

  it.each([
    [0, "0 are approved"],
    [1, "1 is approved"],
    [5, "5 are approved"],
  ])("does not start with %i approved when six are needed, and says so", (approved, said) => {
    const report = night(approved, 6);
    expect(report.canStart).toBe(false);
    expect(report.ready).toBe(false);
    expect(report.blockers).toContain(
      `A public night needs at least 6 approved AI Pundit voices, and ${said}.`,
    );
    // It must not also promise that a smaller set can go ahead.
    expect(report.warnings.join(" ")).not.toContain("subset");
  });

  it("starts with six when six are needed", () => {
    expect(night(6, 6)).toMatchObject({ canStart: true, ready: true, blockers: [] });
  });

  it("leaves a private rehearsal of one approved voice alone", () => {
    const report = assessPreflight(
      { ...ready(), mode: "full_rehearsal", punditsWithSelectedVoice: ["zen"] },
      ["zen"],
    );
    expect(report).toMatchObject({ canStart: true, ready: true, blockers: [] });
  });

  // What a night does once the constant is lowered. That change is the constant
  // and the test that pins it, and nothing else here.
  it("starts with one approved voice once one is enough, and never with none", () => {
    const one = night(1, 1);
    expect(one).toMatchObject({ canStart: true, ready: false });
    expect(one.blockers).toHaveLength(1);
    expect(one.blockers[0]).toContain("gaffer, stats, romantic, doomer, banter");
    expect(one.warnings).toContain("Only a subset of the daily editions can reach review.");
    const none = night(0, 1);
    expect(none.canStart).toBe(false);
    expect(none.blockers).toContain(
      "A public night needs at least 1 approved AI Pundit voice, and 0 are approved.",
    );
  });
});

describe("deciding whether a run is worth paying for", () => {
  it("stops before production when private storage is unavailable", () => {
    expect(assess({ privateStorageVerified: false }).blockers).toEqual([
      "Private review storage could not be verified.",
    ]);
  });
  it("passes an environment that would publish", () => {
    const report = assess({});
    expect(report.blockers).toEqual([]);
    expect(report.ready).toBe(true);
  });

  // The fault this exists to catch: voice_candidates was empty, six voices are
  // required by the publish gate, and a run would have paid for six scripts and
  // six narrations before finding out.
  it("refuses when only configuration supplies a voice", () => {
    const report = assess({ punditsWithSelectedVoice: ["zen", "gaffer"] });
    expect(report.ready).toBe(false);
    expect(report.blockers.join(" ")).toContain("stats");
  });

  it("accepts a voice already recorded even when the setting is gone", () => {
    const report = assess({
      punditsWithSelectedVoice: [...PUNDIT_IDS],
      punditsWithConfiguredVoice: [],
    });
    expect(report.blockers).toEqual([]);
  });

  it("refuses a fail-closed release state when publishing", () => {
    expect(
      assess({
        release: { publicLaunchEnabled: false, gatesVerifiedAt: null, snapshotBacked: false },
      }).blockers,
    ).toContain("Public launch is fail-closed in release_state.");
  });

  it("refuses a release state with no passing snapshot behind it", () => {
    expect(
      assess({
        release: { publicLaunchEnabled: true, gatesVerifiedAt: "now", snapshotBacked: false },
      }).blockers.join(" "),
    ).toContain("immutable gate snapshot");
  });

  it("ignores the release state when the run only rehearses", () => {
    const report = assess({
      mode: "full_rehearsal",
      prelaunchMode: true,
      publicationEnabled: false,
      release: { publicLaunchEnabled: false, gatesVerifiedAt: null, snapshotBacked: false },
    });
    expect(report.blockers).toEqual([]);
    expect(report.warnings.join(" ")).toContain("never publishes");
  });

  it("refuses placeholder scripts in a publishing environment", () => {
    expect(assess({ modelStub: true }).blockers.join(" ")).toContain("PUNDIT_MODEL_STUB");
  });

  it("does not promise audio for placeholder scripts in a private rehearsal", () => {
    const report = assess({
      mode: "full_rehearsal",
      modelStub: true,
      prelaunchMode: true,
      publicationEnabled: false,
    });
    expect(report.canStart).toBe(false);
    expect(report.blockers.join(" ")).toContain("placeholder");
  });

  it("refuses a missing setting", () => {
    const configured = { ...ready().configured, ELEVENLABS_API_KEY: false };
    expect(assess({ configured }).blockers).toContain("ELEVENLABS_API_KEY is not configured.");
  });

  it("refuses a date that already published", () => {
    expect(assess({ existingDrop: { ...slot, status: "published" } }).blockers.join(" ")).toContain(
      "already covers this date",
    );
  });

  it("keeps a day closed after its published recording is withdrawn", () => {
    const report = assess({
      existingDrop: { ...slot, publishedAt: "2026-12-19T11:00:00Z" },
      mode: "full_rehearsal",
    });
    expect(report.canStart).toBe(false);
    expect(report.blockers.join(" ")).toContain("already covers this date");
  });

  it("warns on an unpublished quarantined date", () => {
    const report = assess({ existingDrop: slot });
    expect(report.ready).toBe(true);
    expect(report.warnings.join(" ")).toContain("quarantined");
  });

  it.each([
    { ...slot, matchIds: ["af_other"] },
    { ...slot, matchIds: ["af_1557393", "af_other"] },
    { ...slot, status: "narration_review", publicationRequested: true },
    { ...slot, status: "approved", publicationRequested: true },
  ])("stops before model work when a draft is incompatible or held %#", (existingDrop) => {
    const report = assess({ existingDrop });
    expect(report.canStart).toBe(false);
    expect(report.blockers.join(" ")).toMatch(/another match|listening review/);
  });

  it("can still use the same fixture or a fresh building slot", () => {
    expect(assess({ existingDrop: { ...slot, status: "building", matchIds: [] } }).canStart).toBe(
      true,
    );
    expect(assess({ existingDrop: { ...slot, status: "approved" } }).canStart).toBe(true);
  });

  it("refuses a match with nothing to write about", () => {
    const report = assess({
      match: { id: "af_1", found: true, finished: true, events: 0, hasStats: false },
    });
    expect(report.blockers.join(" ")).toContain("no events");
  });

  it("warns rather than refuses when only the statistics are missing", () => {
    const report = assess({
      match: { id: "af_1", found: true, finished: true, events: 15, hasStats: false },
    });
    expect(report.ready).toBe(true);
    expect(report.warnings.join(" ")).toContain("no statistics");
  });

  // Two months of days had no finished match in the database, and every
  // preflight without a match id would still have said ready.
  it("refuses a day the daily selection finds no match for", () => {
    const selectionFailure = "No finished Premier League match is available for 2026-12-20.";
    const report = assess({ match: null, selectionFailure });
    expect(report.ready).toBe(false);
    expect(report.blockers).toEqual([selectionFailure]);
  });

  it("refuses when there is no match and no reason", () => {
    expect(assess({ match: null }).ready).toBe(false);
  });

  it("refuses a match that has not finished", () => {
    expect(
      assess({
        match: { id: "af_1", found: true, finished: false, events: 3, hasStats: true },
      }).blockers.join(" "),
    ).toContain("not finished");
  });
});
