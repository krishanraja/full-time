// Renders real files with ffmpeg from a speech-like test signal generated here,
// at test time. No media is committed, nothing is uploaded, nothing is spent.
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CLIP_DISCLOSURE } from "./soundbites";
import {
  analyseAudio,
  makeOpener,
  makeSoundbites,
  resolveFfmpeg,
  resolveFont,
  runFfmpeg,
} from "./soundbites.render";

let ffmpeg = "";
let dir = "";
let audio = "";
let script = "";

beforeAll(async () => {
  ffmpeg = await resolveFfmpeg();
  dir = await mkdtemp(join(tmpdir(), "ft-soundbites-"));
  audio = join(dir, "source.wav");
  script = join(dir, "spoken.txt");
  // 2.4 s of a voiced, syllable-modulated tone then 0.6 s of silence, for 30 s.
  // The source is tagged with a vendor name to prove the outputs drop it.
  const r = await runFfmpeg(ffmpeg, [
    "-hide_banner",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "aevalsrc=exprs='0.5*sin(2*PI*170*t)*(0.6+0.4*sin(2*PI*4*t))*lt(mod(t\\,3)\\,2.4)':s=22050:d=30",
    "-metadata",
    "artist=ElevenLabs",
    audio,
  ]);
  expect(r.code, r.stderr).toBe(0);
  await writeFile(
    script,
    Array.from(
      { length: 10 },
      (_, i) => `Line ${i + 1} of the show says City won 2-1 and pressed well.`,
    ).join(" "),
  );
}, 60_000);

afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function tagsOf(file: string) {
  return (await runFfmpeg(ffmpeg, ["-hide_banner", "-i", file])).stderr;
}

/** Share of near-white pixels in the bottom band of the frame at 1 s. */
async function brightShareInDisclosureBand(mp4: string, width: number, height: number) {
  const raw = join(dir, `frame-${Math.random().toString(36).slice(2)}.gray`);
  const band = Math.round(height / 6);
  const r = await runFfmpeg(ffmpeg, [
    "-hide_banner",
    "-y",
    "-ss",
    "1",
    "-i",
    mp4,
    "-frames:v",
    "1",
    "-vf",
    `crop=${width}:${band}:0:${height - band}`,
    "-f",
    "rawvideo",
    "-pix_fmt",
    "gray",
    raw,
  ]);
  expect(r.code, r.stderr).toBe(0);
  const px = await readFile(raw);
  return px.filter((v) => v > 200).length / px.length;
}

describe("soundbite and opener rendering", () => {
  const size = { width: 360, height: 640, fps: 10 };

  it("finds the pauses in the generated speech", async () => {
    const a = await analyseAudio(ffmpeg, audio);
    expect(a.durationSec).toBeCloseTo(30, 0);
    expect(a.points.length).toBeGreaterThanOrEqual(8);
    expect(a.points[0]).toBeCloseTo(2.7, 1);
  });

  it("makes a club opener that ends at a pause, with the disclosure burned in", async () => {
    const out = join(dir, "opener");
    const { clip } = await makeOpener({
      ffmpeg,
      font: resolveFont(),
      ...size,
      audio,
      script,
      out,
      title: "The Gaffer",
      seconds: 10,
    });
    expect(clip.end).toBeCloseTo(8.7, 1);
    expect(existsSync(join(out, "opener.mp4"))).toBe(true);
    expect(existsSync(join(out, "opener.mp3"))).toBe(true);
    expect(existsSync(join(out, ".opener-work"))).toBe(false);

    const mp3 = await tagsOf(join(out, "opener.mp3"));
    expect(mp3).toMatch(/Duration: 00:00:08\.[5-9]/);
    for (const tags of [mp3, await tagsOf(join(out, "opener.mp4"))]) {
      expect(tags).toContain(CLIP_DISCLOSURE);
      expect(tags.toLowerCase()).not.toContain("elevenlabs");
    }
    expect(
      await brightShareInDisclosureBand(join(out, "opener.mp4"), size.width, size.height),
    ).toBeGreaterThan(0.005);

    const manifest = JSON.parse(await readFile(join(out, "manifest.json"), "utf8"));
    expect(manifest.kind).toBe("club-opener");
    expect(manifest.clips[0].disclosure).toBe(CLIP_DISCLOSURE);
    expect(JSON.stringify(manifest).toLowerCase()).not.toContain("elevenlabs");
  }, 120_000);

  it("makes soundbites between pauses and lists their figures for re-checking", async () => {
    const out = join(dir, "clips");
    const { clips } = await makeSoundbites({
      ffmpeg,
      font: resolveFont(),
      ...size,
      audio,
      script,
      out,
      title: "The Gaffer",
      count: 2,
      minSec: 5,
      maxSec: 10,
    });
    expect(clips).toHaveLength(2);
    for (const c of clips) {
      expect(c.durationSec).toBeGreaterThanOrEqual(5);
      expect(c.durationSec).toBeLessThanOrEqual(10);
      expect(c.numbers).toContain("2-1");
      expect(existsSync(join(out, c.file))).toBe(true);
      expect(existsSync(join(out, c.audioFile))).toBe(true);
    }
    expect(clips[1].start).toBe(clips[0].end);
  }, 120_000);

  it("never overwrites: a non-empty output folder is refused", async () => {
    await expect(
      makeOpener({
        ffmpeg,
        ...size,
        audio,
        script,
        out: join(dir, "opener"),
        title: "The Gaffer",
        seconds: 10,
      }),
    ).rejects.toThrow(/not empty/);
  });
});
