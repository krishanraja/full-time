import { describe, expect, it } from "vitest";
import { completedMatchDay, hasReleasedAudio } from "./published-show";

const at = new Date("2026-12-22T05:00:00.000Z");
const present = {
  published_at: "2026-12-22T04:58:00Z",
  audio_url: "https://audio.example/edition.mp3",
  audio_bytes: 92_000,
  audio_duration_sec: 150,
};

describe("common availability checks on a published show", () => {
  it("accepts a completed London day, including at British summer time midnight", () => {
    expect(completedMatchDay("2026-12-21", at)).toBe(true);
    expect(completedMatchDay("2026-10-24", new Date("2026-10-24T23:00:00Z"))).toBe(true);
    expect(completedMatchDay("2026-10-24", new Date("2026-10-24T22:59:59Z"))).toBe(false);
  });
  it.each(["2026-12-22", "2026-12-23", "2026-04-31", "2023-02-29", "invalid", "", "2026-1-8"])(
    "does not present %s as completed",
    (value) => expect(completedMatchDay(value, at)).toBe(false),
  );
  it("permits real media metadata and a time zone offset", () => {
    expect(hasReleasedAudio(present, at)).toBe(true);
    expect(hasReleasedAudio({ ...present, published_at: "2026-12-22T06:00:00+01:00" }, at)).toBe(
      true,
    );
  });
  it.each(["0", "00000"])("rejects a recording on port %s", (port) => {
    const audio_url = `https://audio.example:${port}/edition.mp3`;
    expect(hasReleasedAudio({ ...present, audio_url }, at)).toBe(false);
  });
  it.each(["443", "8443", "65535"])("accepts a recording on port %s", (port) => {
    const audio_url = `https://audio.example:${port}/edition.mp3`;
    expect(hasReleasedAudio({ ...present, audio_url }, at)).toBe(true);
  });
  it.each([
    { published_at: "2026-12-22T05:01:00Z" },
    { published_at: "2026-11-31T03:31:00Z" },
    { published_at: "missing" },
    { published_at: "" },
    { audio_url: "" },
    { audio_url: "__fixture_audio__" },
    { audio_url: "http://audio.example/audio.mp3" },
    { audio_url: "file:///invalid" },
    { audio_url: "https://user:pass@example.test/unwanted.mp3" },
    { audio_bytes: 0 },
    { audio_bytes: null },
    { audio_duration_sec: 0 },
    { audio_duration_sec: NaN },
    { audio_duration_sec: null },
    { audio_duration_sec: Infinity },
  ])("does not advertise ineligible media %j", (patch) => {
    expect(hasReleasedAudio({ ...present, ...patch }, at)).toBe(false);
  });
});
