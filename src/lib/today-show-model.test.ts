import { describe, it, expect } from "vitest";
import { todayFixture } from "@/fixtures/today";
import { editionEpisode, matchLabel, parseToday, showFrom } from "./today-show-model";

const now = new Date("2026-09-27T05:10:00Z");
function sample() {
  const response = structuredClone(todayFixture("zen"));
  const variant = response.latest!.variant;
  variant.audio_url = "https://audio.example/show.mp3";
  variant.audio_bytes = 89040;
  return response;
}
describe("Today delivery", () => {
  it("uses the coverage day of the edition, never the day of the request", () => {
    const payload = sample();
    const validated = parseToday(payload, now);
    expect(showFrom(validated)?.coverageDate).toBe("2026-09-20");
    expect(showFrom(validated)?.proofCards).toHaveLength(2);
  });
  it("offers the reading script with its match and voice, never a performance plan or transcription", () => {
    const data = sample();
    Object.assign(data.latest!.variant, {
      display_script: "  First line.\n\nSecond line.  ",
      performance_plan: [{ instruction: "Slow down" }],
      transcript: "Inaccurate transcription",
    });
    const show = showFrom(parseToday(data, now))!;
    const episode = editionEpisode(show, show.fixture);
    expect(episode).toMatchObject({
      script: "First line.\n\nSecond line.",
      punditId: "zen",
      coverageDate: show.coverageDate,
      matchLabel: matchLabel(show.fixture),
    });
    expect(episode).not.toHaveProperty("transcript");
    expect(episode).not.toHaveProperty("performance_plan");
  });
  it.each(["  ", null, { content: "invalid" }])(
    "does not substitute raw transcription for %j",
    (display_script) => {
      const data = sample();
      Object.assign(data.latest!.variant, { display_script, transcript: "Unverified speech" });
      const show = showFrom(parseToday(data, now))!;
      expect(editionEpisode(show, show.fixture).script).toBeUndefined();
    },
  );
  it("permits an explicitly empty response", () => {
    const data = {
      ...sample(),
      latest: null,
      drop: null,
      matches: [],
      fixture: null,
      proofCards: [],
      state: "off_day" as const,
    };
    expect(showFrom(parseToday(data, now))).toBeNull();
  });
  it("accepts a direct variant when its parent and day agree", () => {
    const data = sample();
    const variant = data.latest!.variant;
    const direct = {
      ...data,
      variant,
      latest: null,
      coverageDate: data.latest!.coverageDate,
      state: "published",
      matches: [],
    };
    expect(showFrom(parseToday(direct, now))?.variant.id).toBe(variant.id);
    expect(() => parseToday({ ...direct, drop: null }, now)).toThrow();
    expect(() => parseToday({ ...direct, drop: { id: data.matches[1].dropId } }, now)).toThrow();
  });
  it("refuses a test tone returned by a real endpoint", () => {
    expect(() => parseToday(todayFixture("zen"), now)).toThrow();
  });
  it.each([
    { audio_url: "" },
    { audio_url: "https://audio.example:0/show.mp3" },
    { audio_duration_sec: 0 },
    { audio_bytes: null },
    { pundit_id: "unknown" },
    { drop_id: "not-an-id" },
    { published_at: "2026-12-31T00:00:00Z" },
    { published_at: "2026-01-01T00:00:00Z" },
  ])("rejects malformed or unavailable audio %j", (fields) => {
    const response = sample();
    Object.assign(response.latest!.variant, fields);
    expect(() => parseToday(response, now)).toThrow();
  });
  it("does not allow an open or impossible day to appear in the archive", () => {
    const response = sample();
    response.latest!.coverageDate = "2026-09-27";
    expect(() => parseToday(response, now)).toThrow();
    response.latest!.coverageDate = "2026-02-30";
    expect(() => parseToday(response, now)).toThrow();
  });
  it("rejects mismatched labels, voice availability and proof", () => {
    const r = sample();
    expect(() =>
      parseToday({ ...r, proofCards: [{ id: "claim", claim: "unsupported", evidence: [] }] }, now),
    ).toThrow();
    expect(() => parseToday({ ...r, fixture: { ...r.fixture, homeTeam: null } }, now)).toThrow();
    expect(() => parseToday({ ...r, fixture: { ...r.fixture, homeScore: -3 } }, now)).toThrow();
    expect(() => parseToday({ ...r, matches: undefined }, now)).toThrow();
    r.matches[0].pundits = ["gaffer"];
    expect(() => parseToday(r, now)).toThrow();
  });
  it("never turns a missing score into a 0-0 draw on secondary surfaces", () => {
    const r = sample();
    const fixture = { ...r.fixture!, homeScore: null, awayScore: null };
    expect(matchLabel(fixture)).toBe("Man City v Sunderland");
    expect(editionEpisode(r.latest!, fixture)).toMatchObject({ scoreKnown: false });
  });
});
