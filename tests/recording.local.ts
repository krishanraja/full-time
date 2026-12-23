import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { serviceRest } from "@/lib/pundit/service-rest.server";
import {
  persistEditorialRehearsal,
  recordDraftOutcome,
} from "@/lib/pundit/editorial-repository.server";
import { producePunditVariant } from "@/lib/pundit/variant-production.server";
import { rehydrateVariantForProduction } from "@/lib/pundit/variant-rehydrate.server";
import { comparisonFixture, syntheticDraft, useLocalDatabase } from "./editorial-fixture";

const fake = vi.hoisted(() => ({
  calls: 0,
  transcript: (script: string) => script,
  during: async () => {},
}));
vi.mock("@/lib/api/narration.server", () => ({
  fidelityNumbers: () => true,
  spokenIdentity: (a: string, b: string) => a === b,
  narrate: async (script: string) => {
    fake.calls++;
    await fake.during();
    return {
      audio: new Uint8Array([1]),
      spokenScript: script,
      fidelity: { wer: 0, numbers: true, transcript: fake.transcript(script) },
      ttsModel: "test",
      ttsVoiceId: "local-reviewed-voice",
      ttsSeed: 21,
      ttsSegments: 1,
    };
  },
}));
vi.mock("@/lib/pundit/audio-mastering.server", () => ({
  masterNarrationAudio: async () => ({
    audio: new Uint8Array([1]),
    mastering: {},
    metrics: {
      durationSec: 150,
      integratedLufs: -16,
      truePeakDb: -1.5,
      pauseVariationMs: 150,
      speakingRateWpm: 190,
      dynamicRangeDb: 4,
    },
  }),
}));
vi.mock("@/lib/pundit/share-card.server", () => ({
  renderPunditShareCard: async () => new Uint8Array([2]),
}));
vi.mock("@/lib/pundit/asset-storage.server", () => ({
  assertPrivateStaging: async () => {},
  storeVariantAssets: async () => ({
    audioPath: "placeholder.mp3",
    audioUrl: "https://example.invalid/audio",
    sharePath: "placeholder.png",
    shareImageUrl: "https://example.invalid/art",
  }),
}));

beforeEach(async () => {
  useLocalDatabase();
  fake.calls = 0;
  fake.transcript = (script) => script;
  fake.during = async () => {};
  const then = "2026-01-01T00:00:00Z";
  await serviceRest("voice_candidates?on_conflict=pundit_id,candidate_label,provider", {
    method: "POST",
    prefer: "resolution=merge-duplicates,return=minimal",
    body: {
      pundit_id: "zen",
      candidate_label: "selected",
      status: "selected",
      provider: "elevenlabs",
      provider_voice_ref: "local-reviewed-voice",
      rights_basis: "Simulated local record only",
      commercial_use_approved: true,
      rights_confirmed_at: then,
      founder_approved: true,
      approved_at: then,
      full_length_sample_url: "https://example.invalid/sample",
      blind_metrics: {
        performanceProfileVerified: true,
        clippingVerified: true,
        emphasisVerified: true,
        punchlineTimingVerified: true,
        synthesisArtifactsVerified: true,
      },
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("keeps a late success or failure off a new script and only records once", async () => {
  const { base, variant } = await syntheticDraft("2026-12-03");
  const save = async (script: string) =>
    persistEditorialRehearsal({ ...base, variants: [await variant(script)] });
  const first = await save("Test A.");
  const { variantId } = first.variantIds[0];
  const request = () => rehydrateVariantForProduction(variantId);
  const input = await request();
  const read = async () =>
    (await serviceRest<Record<string, unknown>[]>("pundit_variants?id=eq." + variantId))[0];
  let concurrent = false;
  fake.during = async () => {
    expect((await producePunditVariant(input)).passed).toBe(false);
    concurrent = true;
    await save("Test B.");
  };
  const stale = await producePunditVariant(input);
  expect(stale).toMatchObject({ passed: false, failures: [expect.stringMatching(/superseded/)] });
  expect(concurrent).toBe(true);
  expect(fake.calls).toBe(1);
  expect(await read()).toMatchObject({
    display_script: "Test B.",
    status: "approved",
    audio_url: null,
    production_token: null,
  });
  await expect(
    recordDraftOutcome(first.dropId, first.revision, { passed: true, checks: [] }),
  ).rejects.toThrow(/changed/);
  expect((await producePunditVariant(input)).passed).toBe(false);
  const second = await request();
  fake.during = async () => {
    await save("Test C.");
    throw Error("Late failure");
  };
  expect((await producePunditVariant(second)).passed).toBe(false);
  expect(await read()).toMatchObject({
    display_script: "Test C.",
    status: "approved",
    audio_quality: null,
    production_token: null,
  });
  fake.during = async () => {};
  const third = await request();
  const result = await producePunditVariant(third);
  expect(result).toMatchObject({ passed: true });
  expect(await read()).toMatchObject({
    display_script: "Test C.",
    transcript: "Test C.",
    audio_quality: { revision: third.revision, passed: true },
  });
  expect(await producePunditVariant(await request())).toMatchObject({ passed: true, reused: true });
  expect(fake.calls).toBe(3);
  await serviceRest("voice_candidates?pundit_id=eq.zen&status=eq.selected", {
    method: "PATCH",
    body: { status: "retired" },
  });
  expect((await producePunditVariant(await request())).passed).toBe(false);
  expect(fake.calls).toBe(3);
});

it("declines a changed fact or an incomplete latest attempt before any voice call", async () => {
  const { base, variant } = await syntheticDraft("2026-12-04");
  const generated = await variant("Fixture C.");
  const store = () => persistEditorialRehearsal({ ...base, variants: [generated] });
  const {
    variantIds: [{ variantId }],
  } = await store();
  const candidate = await rehydrateVariantForProduction(variantId);
  await serviceRest("match_events?match_id=eq." + base.pack.matchId, {
    method: "PATCH",
    body: { minute: 16 },
  });
  expect(await producePunditVariant(candidate)).toMatchObject({
    passed: false,
    failures: [expect.stringMatching(/evidence changed/)],
  });
  await serviceRest("match_events?match_id=eq." + base.pack.matchId, {
    method: "PATCH",
    body: { minute: 12 },
  });
  await serviceRest("harness_runs", {
    method: "POST",
    body: {
      variant_id: variantId,
      harness_name: "clarity",
      harness_version: "pundit-v1",
      model: "fixture",
      hard_gate: false,
      attempt: 2,
      passed: true,
      result: {},
    },
  });
  expect(await producePunditVariant(candidate)).toMatchObject({ passed: false });
  expect(fake.calls).toBe(0);
});

it.each([
  ["2026-12-12", "Ada Steele supplied it.", "Ada Steele"],
  ["2026-12-13", "Imani Vale went off.", "Imani Vale"],
  ["2026-12-14", "Ellis Ray made the save.", "Ellis Ray"],
])("checks the names beyond the scorer on %s", async (day, script, name) => {
  const { base, variant } = await syntheticDraft(day, true);
  const saved = await persistEditorialRehearsal({ ...base, variants: [await variant(script)] });
  const input = await rehydrateVariantForProduction(saved.variantIds[0].variantId);
  fake.transcript = (line) => line.replace(name, "Someone Else");
  const result = await producePunditVariant(input);
  expect(fake.calls).toBe(1);
  expect(result.passed).toBe(false);
  if (!result.passed) expect(result.failures.join(" ")).toMatch(/proper.name/i);
});

it("counts repeated mentions and refuses an altered transcript without buying another take", async () => {
  const { base, variant } = await syntheticDraft("2026-12-15", true);
  const script = "Ada Steele crossed for Fixture Forward. Steele supplied it.";
  const saved = await persistEditorialRehearsal({ ...base, variants: [await variant(script)] });
  const id = saved.variantIds[0].variantId;
  const request = async () => producePunditVariant(await rehydrateVariantForProduction(id));
  expect(await request()).toMatchObject({
    passed: true,
    metrics: { properNamesTotal: 3, properNamesVerified: 3 },
  });
  expect(await request()).toMatchObject({ passed: true, reused: true });
  await serviceRest("pundit_variants?id=eq." + id, {
    method: "PATCH",
    body: { transcript: "Ada Steele crossed for Fixture Forward. Someone else supplied it." },
  });
  expect(await request()).toMatchObject({ passed: false });
  expect(fake.calls).toBe(1);
});

it("checks new overlap and lapsed comparison permission before narration and reuse", async () => {
  const { base, variant } = await syntheticDraft("2026-05-24");
  const script = "North Town scored the only goal.";
  const { variantIds } = await persistEditorialRehearsal({
    ...base,
    variants: [await variant(script)],
  });
  const attempt = async () =>
    producePunditVariant(await rehydrateVariantForProduction(variantIds[0].variantId));
  const reference = await comparisonFixture(script);
  try {
    expect(await attempt()).toMatchObject({
      passed: false,
      failures: [expect.stringMatching(/originality/)],
    });
    expect(fake.calls).toBe(0);
    await reference.edit("Different text is used for the next local check.");
    expect(await attempt()).toMatchObject({ passed: true });
    expect(fake.calls).toBe(1);
    await reference.expire();
    expect(await attempt()).toMatchObject({
      passed: false,
      failures: [expect.stringMatching(/rights/)],
    });
    expect(fake.calls).toBe(1);
  } finally {
    await reference.quarantine();
  }
});
