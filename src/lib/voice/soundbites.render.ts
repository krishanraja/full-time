// Local renderer for soundbites and the club opener. Node only, never bundled
// into the app: it runs ffmpeg on files already on this machine, writes new
// files into a fresh output folder, and uploads nothing. It makes no model or
// TTS call. Planning rules live in soundbites.ts; usage in docs/27-voice-tools.md.

import { spawn } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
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
  type ClipSpan,
} from "./soundbites.ts";

export type Run = { code: number; stdout: string; stderr: string };

export async function resolveFfmpeg(): Promise<string> {
  if (process.env.FFMPEG_PATH?.trim()) return process.env.FFMPEG_PATH.trim();
  try {
    const imported = (await import("ffmpeg-static")) as { default: string | null };
    if (imported.default && existsSync(imported.default)) return imported.default;
  } catch {
    // fall through to the PATH
  }
  return "ffmpeg";
}

export function runFfmpeg(binary: string, args: string[], cwd?: string): Promise<Run> {
  return new Promise((done, fail) => {
    const child = spawn(binary, args, {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += String(c)));
    child.stderr.on("data", (c) => (stderr += String(c)));
    child.on("error", fail);
    child.on("close", (code) => done({ code: code ?? -1, stdout, stderr }));
  });
}

async function mustRun(binary: string, args: string[], what: string, cwd?: string) {
  const r = await runFfmpeg(binary, args, cwd);
  if (r.code !== 0)
    throw new Error(`ffmpeg failed while ${what}:\n${r.stderr.split("\n").slice(-12).join("\n")}`);
  return r;
}

export type Analysis = {
  durationSec: number;
  bounds: { start: number; end: number };
  points: number[];
};

/** Duration, speech bounds and pause points of one audio file. */
export async function analyseAudio(
  ffmpeg: string,
  audio: string,
  options: { noiseDb?: number; minSilenceSec?: number } = {},
): Promise<Analysis> {
  const noise = options.noiseDb ?? -35;
  const d = options.minSilenceSec ?? 0.3;
  const r = await mustRun(
    ffmpeg,
    [
      "-hide_banner",
      "-nostats",
      "-i",
      audio,
      "-af",
      `silencedetect=noise=${noise}dB:d=${d}`,
      "-f",
      "null",
      "-",
    ],
    "detecting pauses",
  );
  const durationSec = parseDuration(r.stderr);
  if (!durationSec) throw new Error(`Could not read the duration of ${audio}.`);
  const silences = parseSilences(r.stderr, durationSec);
  return {
    durationSec,
    bounds: speechBounds(silences, durationSec),
    points: pausePoints(silences, durationSec),
  };
}

const FONT_CANDIDATES: { file: string; name: string }[] = [
  { file: "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", name: "DejaVu Sans" },
  { file: "C:\\Windows\\Fonts\\arial.ttf", name: "Arial" },
  { file: "/System/Library/Fonts/Supplemental/Arial.ttf", name: "Arial" },
  { file: "/Library/Fonts/Arial.ttf", name: "Arial" },
  {
    file: "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    name: "Liberation Sans",
  },
];

export function resolveFont(
  font?: string,
  fontName?: string,
): { file: string; name: string } | null {
  if (font) {
    if (!existsSync(font)) throw new Error(`Font file not found: ${font}`);
    return { file: font, name: fontName ?? basename(font).replace(/\.[^.]+$/, "") };
  }
  return FONT_CANDIDATES.find((c) => existsSync(c.file)) ?? null;
}

async function freshOutputDir(out: string) {
  const dir = resolve(out);
  if (existsSync(dir) && (await readdir(dir)).length > 0) {
    throw new Error(
      `Output folder ${dir} is not empty. Nothing is overwritten: choose a new folder.`,
    );
  }
  await mkdir(dir, { recursive: true });
  return dir;
}

export type RenderSettings = {
  ffmpeg: string;
  width?: number;
  height?: number;
  fps?: number;
  font?: { file: string; name: string } | null;
};

const fade = (dur: number) =>
  `afade=t=in:st=0:d=0.03,afade=t=out:st=${Math.max(0, dur - 0.06).toFixed(3)}:d=0.06`;

/** Metadata every output carries: a plain title and the disclosure, nothing inherited from the source. */
function metadataArgs(title: string) {
  assertNoForbiddenNames("Title", title);
  return [
    "-map_metadata",
    "-1",
    "-map_chapters",
    "-1",
    "-metadata",
    `title=${title}`,
    "-metadata",
    `comment=${CLIP_DISCLOSURE}`,
  ];
}

/**
 * Render one span twice: an mp4 card with the disclosure and captions burned
 * in, and an mp3 for a player page with the disclosure in its comment tag.
 */
export async function renderSpan(
  settings: RenderSettings,
  input: {
    audio: string;
    span: ClipSpan;
    captionText: string;
    title: string;
    dir: string;
    stem: string;
  },
) {
  const width = settings.width ?? 1080;
  const height = settings.height ?? 1920;
  const fps = settings.fps ?? 25;
  const dur = Math.round((input.span.end - input.span.start) * 1000) / 1000;
  assertNoForbiddenNames("Caption text", input.captionText);
  const font = settings.font ?? null;
  const work = join(input.dir, `.${input.stem}-work`);
  await mkdir(join(work, "fonts"), { recursive: true });
  if (font) await copyFile(font.file, join(work, "fonts", basename(font.file)));
  const ass = buildAss({
    durationSec: dur,
    cues: captionCues(input.captionText, dur),
    width,
    height,
    fontName: font?.name ?? "Sans",
    title: input.title,
  });
  await writeFile(join(work, "captions.ass"), ass, "utf8");
  const audio = resolve(input.audio);
  const mp4 = join(input.dir, `${input.stem}.mp4`);
  const mp3 = join(input.dir, `${input.stem}.mp3`);
  for (const f of [mp4, mp3])
    if (existsSync(f)) throw new Error(`${f} already exists; nothing is overwritten.`);
  const waveH = Math.round(height / 5);
  const graph =
    `[1:a]${fade(dur)},asplit[a1][a2];` +
    `[a1]showwaves=s=${width}x${waveH}:mode=cline:scale=sqrt:rate=${fps}:colors=white,format=rgba[w];` +
    `[0:v][w]overlay=0:(H-h)/2,subtitles=captions.ass:fontsdir=fonts[v]`;
  await mustRun(
    settings.ffmpeg,
    [
      "-hide_banner",
      "-nostats",
      "-n",
      "-f",
      "lavfi",
      "-i",
      `color=c=0x0B0F0C:s=${width}x${height}:r=${fps}:d=${dur}`,
      "-ss",
      String(input.span.start),
      "-t",
      String(dur),
      "-i",
      audio,
      "-filter_complex",
      graph,
      "-map",
      "[v]",
      "-map",
      "[a2]",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-t",
      String(dur),
      "-movflags",
      "+faststart",
      ...metadataArgs(input.title),
      mp4,
    ],
    `rendering ${input.stem}.mp4`,
    work,
  );
  await mustRun(
    settings.ffmpeg,
    [
      "-hide_banner",
      "-nostats",
      "-n",
      "-ss",
      String(input.span.start),
      "-t",
      String(dur),
      "-i",
      audio,
      "-af",
      fade(dur),
      "-c:a",
      "libmp3lame",
      "-b:a",
      "128k",
      "-id3v2_version",
      "3",
      ...metadataArgs(input.title),
      mp3,
    ],
    `rendering ${input.stem}.mp3`,
  );
  // The work folder only held a copy of the font and the subtitle file.
  await rm(work, { recursive: true, force: true });
  return { mp4, mp3, ass, durationSec: dur };
}

export type ManifestClip = {
  file: string;
  audioFile: string;
  start: number;
  end: number;
  durationSec: number;
  estimatedText: string;
  numbers: string[];
  disclosure: string;
};

async function writeManifest(dir: string, manifest: Record<string, unknown>) {
  const text = JSON.stringify(manifest, null, 2);
  assertNoForbiddenNames("Manifest", text);
  await writeFile(join(dir, "manifest.json"), `${text}\n`, { encoding: "utf8", flag: "wx" });
}

export type SoundbiteOptions = RenderSettings & {
  audio: string;
  script: string;
  out: string;
  title: string;
  count?: number;
  minSec?: number;
  maxSec?: number;
  prefer?: string;
  noiseDb?: number;
  minSilenceSec?: number;
};

export async function makeSoundbites(options: SoundbiteOptions) {
  const dir = await freshOutputDir(options.out);
  const script = await readFile(options.script, "utf8");
  const a = await analyseAudio(options.ffmpeg, options.audio, options);
  const spans = planClips(a.points, a.bounds, { minSec: options.minSec, maxSec: options.maxSec });
  if (spans.length === 0) throw new Error("No clip fits between pauses at these lengths.");
  const words = scriptWords(script);
  const texts = spans.map((s) => estimateSpanText(words, s, a.bounds));
  const order = rankByPreferredLine(texts, options.prefer).slice(0, options.count ?? 3);
  const clips: ManifestClip[] = [];
  for (const [n, i] of order.entries()) {
    const stem = `soundbite-${String(n + 1).padStart(2, "0")}`;
    const r = await renderSpan(options, {
      audio: options.audio,
      span: spans[i],
      captionText: texts[i],
      title: options.title,
      dir,
      stem,
    });
    clips.push({
      file: basename(r.mp4),
      audioFile: basename(r.mp3),
      start: spans[i].start,
      end: spans[i].end,
      durationSec: r.durationSec,
      estimatedText: texts[i],
      numbers: numbersIn(texts[i]),
      disclosure: CLIP_DISCLOSURE,
    });
  }
  await writeManifest(dir, {
    kind: "soundbites",
    title: options.title,
    source: basename(options.audio),
    sourceDurationSec: a.durationSec,
    pauses: a.points.length,
    clips,
    checks:
      "Listen to every clip. Captions are placed proportionally, not aligned; re-check each figure in `numbers` against the script on the clip's own span before use. Nothing here was uploaded.",
  });
  return { dir, clips };
}

export type OpenerOptions = RenderSettings & {
  audio: string;
  script: string;
  out: string;
  title: string;
  seconds: number;
  noiseDb?: number;
  minSilenceSec?: number;
};

export async function makeOpener(options: OpenerOptions) {
  const dir = await freshOutputDir(options.out);
  const script = await readFile(options.script, "utf8");
  const a = await analyseAudio(options.ffmpeg, options.audio, options);
  const span = planOpener(a.points, a.bounds, options.seconds);
  const text = estimateSpanText(scriptWords(script), span, a.bounds);
  const r = await renderSpan(options, {
    audio: options.audio,
    span,
    captionText: text,
    title: options.title,
    dir,
    stem: "opener",
  });
  const clip: ManifestClip = {
    file: basename(r.mp4),
    audioFile: basename(r.mp3),
    start: span.start,
    end: span.end,
    durationSec: r.durationSec,
    estimatedText: text,
    numbers: numbersIn(text),
    disclosure: CLIP_DISCLOSURE,
  };
  await writeManifest(dir, {
    kind: "club-opener",
    title: options.title,
    source: basename(options.audio),
    sourceDurationSec: a.durationSec,
    requestedSec: options.seconds,
    clips: [clip],
    checks:
      "Listen before use. Web Push cannot play audio: the notification opens a player page that plays opener.mp3 and shows the disclosure. Nothing here was uploaded.",
  });
  return { dir, clip };
}
