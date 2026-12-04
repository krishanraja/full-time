import { describe, expect, it } from "vitest";
import {
  assertNoForbiddenNames,
  buildAss,
  captionCues,
  CLIP_DISCLOSURE,
  estimateSpanText,
  numbersIn,
  parseDuration,
  parseSilences,
  pausePoints,
  planClips,
  planOpener,
  rankByPreferredLine,
  scriptWords,
  speechBounds,
} from "./soundbites";

const STDERR = `
  Duration: 00:00:40.00, start: 0.000000, bitrate: 705 kb/s
[silencedetect @ 0x1] silence_start: 0
[silencedetect @ 0x1] silence_end: 0.5 | silence_duration: 0.5
[silencedetect @ 0x1] silence_start: 2.9
[silencedetect @ 0x1] silence_end: 3.5 | silence_duration: 0.6
[silencedetect @ 0x1] silence_start: 11.9
[silencedetect @ 0x1] silence_end: 12.5 | silence_duration: 0.6
[silencedetect @ 0x1] silence_start: 20.9
[silencedetect @ 0x1] silence_end: 21.5 | silence_duration: 0.6
[silencedetect @ 0x1] silence_start: 38.8
`;

describe("pause detection", () => {
  it("reads duration, silences and an open trailing silence", () => {
    expect(parseDuration(STDERR)).toBe(40);
    const s = parseSilences(STDERR, 40);
    expect(s).toHaveLength(5);
    expect(s[4]).toEqual({ start: 38.8, end: 40 });
  });

  it("cuts only at pauses inside the speech, at their middle", () => {
    const s = parseSilences(STDERR, 40);
    expect(pausePoints(s, 40)).toEqual([3.2, 12.2, 21.2]);
    expect(speechBounds(s, 40)).toEqual({ start: 0.35, end: 38.95 });
  });
});

describe("clip planning", () => {
  const bounds = { start: 0.35, end: 38.95 };
  const points = [3.2, 12.2, 21.2];

  it("makes non-overlapping clips that start and end at pauses", () => {
    const clips = planClips(points, bounds, { minSec: 8, maxSec: 20 });
    expect(clips).toEqual([
      { start: 0.35, end: 12.2 },
      { start: 12.2, end: 21.2 },
      { start: 21.2, end: 38.95 },
    ]);
    for (const c of clips) {
      expect([bounds.start, bounds.end, ...points]).toContain(c.start);
      expect([bounds.start, bounds.end, ...points]).toContain(c.end);
    }
  });

  it("returns nothing when no clip fits, rather than cutting mid-word", () => {
    expect(planClips(points, bounds, { minSec: 1, maxSec: 2 })).toEqual([]);
    expect(() => planClips(points, bounds, { minSec: 5, maxSec: 3 })).toThrow();
  });

  it("ends the opener at the latest pause before the mark", () => {
    expect(planOpener(points, bounds, 15)).toEqual({ start: 0.35, end: 12.2 });
    expect(planOpener(points, bounds, 100)).toEqual(bounds);
  });

  it("refuses an opener with no pause in the second half of its window", () => {
    expect(() => planOpener([3.2, 30], bounds, 20)).toThrow(/No pause/);
  });
});

describe("captions and figures", () => {
  const script =
    "The Gaffer was right about the press. City won 3-1 with 62% of the ball and two late goals.";

  it("places script words proportionally along the speech", () => {
    const words = scriptWords(script);
    const bounds = { start: 0, end: 10 };
    expect(estimateSpanText(words, { start: 0, end: 5 }, bounds)).toBe(
      words.slice(0, Math.round(words.length / 2)).join(" "),
    );
    expect(estimateSpanText(words, { start: 0, end: 10 }, bounds)).toBe(words.join(" "));
  });

  it("lists every figure for the per-clip re-check", () => {
    expect(numbersIn(script)).toEqual(["3-1", "62%"]);
  });

  it("ranks clips by the preferred line", () => {
    expect(
      rankByPreferredLine(["nothing here", "the press was right"], "right about the press"),
    ).toEqual([1, 0]);
    expect(rankByPreferredLine(["a", "b"], undefined)).toEqual([0, 1]);
  });

  it("burns the disclosure in for the whole clip, with the captions", () => {
    const ass = buildAss({
      durationSec: 12.5,
      cues: captionCues(script, 12.5),
      width: 1080,
      height: 1920,
      fontName: "DejaVu Sans",
      title: "The Gaffer",
    });
    expect(ass).toContain(
      `Dialogue: 2,0:00:00.00,0:00:12.50,Disclosure,,0,0,0,,${CLIP_DISCLOSURE}`,
    );
    expect(ass).toMatch(/Caption,,0,0,0,,The Gaffer was right about the/);
    expect(CLIP_DISCLOSURE).toMatch(/AI/);
    expect(CLIP_DISCLOSURE).toMatch(/checked match data/);
    expect(CLIP_DISCLOSURE).toMatch(/Synthetic voice/);
    expect(CLIP_DISCLOSURE).toMatch(/no broadcast audio/);
  });

  it("keeps the voice vendor and data providers out", () => {
    expect(() => assertNoForbiddenNames("Title", "Narrated by ElevenLabs")).toThrow(/vendor/);
    expect(() => assertNoForbiddenNames("Comment", "stats from API-Football")).toThrow();
    expect(() => assertNoForbiddenNames("Comment", "via football-data.org")).toThrow();
    expect(() => assertNoForbiddenNames("Title", "The Gaffer on the derby")).not.toThrow();
    expect(() => assertNoForbiddenNames("Disclosure", CLIP_DISCLOSURE)).not.toThrow();
  });
});
