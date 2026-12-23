import { expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  seconds: 150 as number | null,
  reviewed: 150,
  measured: 150 as number | null,
  candidate: "gaffer-active",
  spec: 1,
  numbersVerified: true,
  paths: [] as string[],
}));
vi.mock("./service-rest.server", () => ({
  serviceRest: vi.fn(async () => []),
  serviceRestAll: vi.fn(async (path: string) => {
    fixture.paths.push(path);
    if (path.startsWith("voice_candidates?"))
      return [
        {
          id: "gaffer-active",
          pundit_id: "gaffer",
          status: "selected",
          provider: "elevenlabs",
          provider_voice_ref: "isolated-test",
          rights_basis: "Synthetic test fixture",
          commercial_use_approved: true,
          rights_confirmed_at: "2026-01-01",
          founder_approved: true,
          approved_at: "2026-01-01",
          full_length_sample_url: "https://example.invalid/voice",
          blind_metrics: {
            performanceProfileVerified: true,
            clippingVerified: true,
            emphasisVerified: true,
            punchlineTimingVerified: true,
            synthesisArtifactsVerified: true,
          },
        },
      ];
    if (path.startsWith("current_audio_reviews?"))
      return [
        {
          id: "alpha",
          pundit_id: "gaffer",
          reviewer_panel: "audio_producer",
          spec_version: fixture.spec,
          voice_candidate_id: fixture.candidate,
          audio_duration_sec: fixture.seconds,
          metrics: {
            durationSec: fixture.measured,
            integratedLufs: -16,
            truePeakDb: -1.5,
            pauseVariationMs: 130,
            dynamicRangeDb: 4,
            speakingRateWpm: 150,
            properNamesVerified: 1,
            properNamesTotal: 1,
            transcriptVerified: true,
            numbersVerified: fixture.numbersVerified,
            performanceProfileVerified: true,
            clippedWords: false,
            repeatedPhrases: false,
            misplacedEmphasis: false,
            monotone: false,
            overactedPunchlines: false,
            synthesisArtifacts: false,
          },
          sample_seconds: fixture.reviewed,
          persona_guess: "gaffer",
          authority_rating: 4,
          naturalness_rating: 4,
          timing_rating: 4,
          listenability_rating: 4,
          pronunciation_errors: [],
          clipped_words: false,
          repeated_phrases: false,
          misplaced_emphasis: false,
          monotone: false,
          overacted_punchlines: false,
          synthesis_artifacts: false,
          approved: true,
        },
      ];
    return [];
  }),
}));
import { evaluateReleaseReadiness } from "./release-readiness.server";

it("uses the stored audio duration when counting complete human reviews", async () => {
  const evaluate = async (duration: number | null, reviewed: number) => {
    fixture.seconds = duration === null ? null : Math.round(duration);
    fixture.measured = duration;
    fixture.reviewed = reviewed;
    return (await evaluateReleaseReadiness("alpha-fixture")).snapshot;
  };
  for (const [duration, reviewed, passes] of [
    [150, 150, true],
    [151.17, 151, false],
    [151.17, 152, true],
    [180, 180, true],
    [180, 120, false],
    [360, 300, false],
    [199, 199, false],
    [null, 150, false],
  ] as const) {
    const snapshot = await evaluate(duration, reviewed);
    expect(snapshot.gates.find((g) => g.name === "audio_naturalness_rating_gaffer")?.passed).toBe(
      passes,
    );
    // Audio evidence alone cannot approve an entire release.
    expect(snapshot.passed).toBe(false);
  }
  expect(fixture.paths).toContainEqual(expect.stringMatching(/^current_audio_reviews\?.*metrics/));
  expect(fixture.paths.some((path) => path.startsWith("audio_reviews?"))).toBe(false);
});

it.each([
  { numbersVerified: false },
  { measured: null },
  { seconds: 149 },
  { candidate: "prior-voice" },
  { spec: 0 },
])("does not credit unrelated or unverified audio %o", async (change) => {
  Object.assign(fixture, {
    measured: 150,
    reviewed: 150,
    seconds: 150,
    candidate: "gaffer-active",
    spec: 1,
    numbersVerified: true,
    ...change,
  });
  const { snapshot } = await evaluateReleaseReadiness("alpha-fixture");
  expect(snapshot.gates.find((g) => g.name === "audio_defects_gaffer")?.passed).toBe(false);
});
