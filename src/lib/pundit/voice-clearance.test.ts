import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadPronunciationPlan } from "./pronunciation.server";
import { getPunditSpec } from "./specs";

const storage = vi.hoisted(() => ({ voices: [] as Array<Record<string, unknown>>, writes: 0 }));
vi.mock("./service-rest.server", () => ({
  serviceRest: async (path: string, init?: { method?: string; body?: object }) => {
    if (init?.method && init.method !== "GET") {
      storage.writes++;
      return [{ ...init.body, id: "invented" }];
    }
    if (path.startsWith("voice_candidates?")) return storage.voices;
    if (path.startsWith("pronunciation_lexicon?")) return [];
    throw Error("Unexpected read");
  },
}));

const metrics = {
  performanceProfileVerified: true,
  clippingVerified: true,
  emphasisVerified: true,
  punchlineTimingVerified: true,
  synthesisArtifactsVerified: true,
};
const reviewed = {
  id: "voice-1",
  provider: "elevenlabs",
  provider_voice_ref: "approved-voice",
  status: "selected",
  pundit_id: "zen",
  commercial_use_approved: true,
  rights_basis: "Recorded commercial test licence",
  rights_confirmed_at: "2026-01-10T01:00:00Z",
  founder_approved: true,
  approved_at: "2026-01-11T01:00:00Z",
  full_length_sample_url: "https://samples.example.invalid/listen",
  blind_metrics: metrics,
};
const request = () =>
  loadPronunciationPlan({
    punditId: "zen",
    displayScript: "Son scored.",
    entities: ["Son", "Foden"],
  });
beforeEach(() => {
  vi.stubEnv(getPunditSpec("zen").voiceEnvKey, "configured-only");
  storage.voices = [reviewed];
  storage.writes = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("production voice clearance", () => {
  it("does not turn a configured id into a licence or a founder review", async () => {
    storage.voices = [];
    await expect(request()).rejects.toThrow(/voice/i);
    expect(storage.writes).toBe(0);
  });
  it.each([
    { commercial_use_approved: false },
    { rights_basis: " " },
    { rights_confirmed_at: null },
    { rights_confirmed_at: "invalid" },
    { founder_approved: false },
    { approved_at: "2099-01-01T00:00:00Z" },
    { approved_at: null },
    { full_length_sample_url: "" },
    { pundit_id: "stats" },
    { status: "retired" },
    { provider_voice_ref: " " },
    { blind_metrics: { ...metrics, punchlineTimingVerified: false } },
    { blind_metrics: { ...metrics, attestation: "founder_override_2026-09-04" } },
    { rights_basis: "ElevenLabs commercial licence; founder attested on 2026-09-04" },
  ])("refuses inadequate review data %j", async (changes) => {
    storage.voices = [{ ...reviewed, ...changes }];
    await expect(request()).rejects.toThrow(/voice/i);
    expect(storage.writes).toBe(0);
  });
  it.each(["zen", "stats"])("refuses an ambiguous or shared voice with %s", async (pundit) => {
    storage.voices.push({ ...reviewed, id: "voice-2", pundit_id: pundit });
    await expect(request()).rejects.toThrow(/voice/i);
  });
  it("uses the one reviewed voice and never writes a replacement", async () => {
    expect(await request()).toMatchObject({
      providerVoiceRef: "approved-voice",
      voiceCandidateId: "voice-1",
      performanceProfileVerified: true,
      usedEntities: ["Son"],
    });
    expect(storage.writes).toBe(0);
  });
});
