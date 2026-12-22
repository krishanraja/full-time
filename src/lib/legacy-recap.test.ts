import { describe, expect, it } from "vitest";
import {
  archivedAudio,
  archivedEpisode,
  archivedFixture,
  type ArchivedRecording,
  type ArchiveFixture,
} from "./legacy-recap";

const now = new Date("2026-08-20T03:05:00Z");
const match: ArchiveFixture = {
  league_id: "af_39",
  leagues: { name: "Premier League" },
  home_team_id: "h",
  away_team_id: "a",
  home: { name: "Home" },
  away: { name: "Away" },
  home_score: 0,
  away_score: 0,
  status: "finished",
  kickoff_at: "2026-08-18T23:01:00Z",
  context: null,
};
const episode: ArchivedRecording = {
  id: "sample",
  match_id: "match",
  status: "published",
  title: "A recap",
  hook: "Opening",
  script: "A script.",
  duration_sec: 60,
  badge: null,
  audio_url: "https://media.invalid/demo.mp3",
  og_image_url: "https://media.invalid/cover.png",
  published_at: "2026-08-19T12:00:00+01:00",
};

describe("published archive projection", () => {
  it("keeps a real goalless draw and displays the London match day, even in summer", () => {
    expect(archivedEpisode(episode, match, now)).toMatchObject({
      matchLabel: "Home 0-0 Away",
      scoreKnown: true,
      coverageDate: "2026-08-19",
      audioUrl: episode.audio_url,
      ogImageUrl: episode.og_image_url,
      durationSec: 60,
      format: "match",
      script: episode.script,
    });
    expect(archivedAudio(episode, match, now)).toBe(episode.audio_url);
  });

  it.each([null, -1, NaN, 1.2, Infinity])(
    "never fills in a missing or invalid goal count (%s)",
    (score) => {
      for (const side of ["home_score", "away_score"]) {
        expect(archivedFixture({ ...match, [side]: score })).toMatchObject({
          homeScore: null,
          awayScore: null,
          scoreKnown: false,
          matchLabel: "Home v Away",
        });
      }
    },
  );

  it.each([
    null,
    { ...match, league_id: "af_140" },
    { ...match, league_id: null },
    { ...match, status: "scheduled" },
    { ...match, context: { feeds_agree: false } },
    { ...match, kickoff_at: "2026-08-21T11:00:00Z" },
    { ...match, kickoff_at: "bad" },
  ])("withholds the entire episode for an ineligible match %#", (fixture) => {
    expect(archivedEpisode(episode, fixture, now)).toBeNull();
    expect(archivedAudio(episode, fixture, now)).toBeNull();
  });

  it.each([
    { status: "draft" },
    { status: "held" },
    { status: "verifying" },
    { status: "failed" },
    { published_at: "2026-08-20T03:05:00.001Z" },
    { published_at: "2026-08-18T23:00:59Z" },
    { published_at: "2026-02-30T15:00:00Z" },
    { published_at: "2026-08-19" },
  ])("withholds the entire episode for an unreleased recording %#", (change) => {
    const row = { ...episode, ...change };
    expect(archivedEpisode(row, match, now)).toBeNull();
    expect(archivedAudio(row, match, now)).toBeNull();
  });

  it.each([
    { audio_url: null },
    { audio_url: "" },
    { audio_url: "https://u:p@media.invalid/file" },
    { audio_url: "http://media.invalid/file" },
    { audio_url: "ftp://bad.invalid/file" },
    { duration_sec: 0 },
    { duration_sec: 0.2 },
    { duration_sec: -1 },
  ])("keeps a public transcript without advertising unusable media %#", (change) => {
    const row = { ...episode, ...change, og_image_url: "javascript:void(0)" };
    expect(archivedAudio(row, match, now)).toBeNull();
    expect(archivedEpisode(row, match, now)).toMatchObject({
      audioUrl: null,
      ogImageUrl: null,
      durationSec: 0,
      script: episode.script,
    });
    expect(archivedEpisode({ ...row, script: "   " }, match, now)).toBeNull();
  });
});
