// Soundbites and the club opener, planned from a stored approved variant's
// audio and its spoken script. Pure: no ffmpeg, no file system, no network.
// The renderer that runs ffmpeg is soundbites.render.ts; the command line is
// scripts/voice/soundbites.ts; the doc is docs/27-voice-tools.md.
//
// Cuts land at natural pauses found by ffmpeg `silencedetect`, never inside a
// word. Caption text is placed proportionally along the script, not aligned
// word by word: the narration step does not keep word timings, so every clip
// is listened to before anyone uses it, and its figures are re-checked
// against the script on the clip's own span (`numbers` in the plan).

/** The disclosure docs/05-content-safety.md requires, burned into every clip. */
export const CLIP_DISCLOSURE =
  "AI Pundit: written by AI from checked match data. Synthetic voice, no broadcast audio.";

/** Names that never enter clip metadata, captions or the manifest. */
export const FORBIDDEN_METADATA_NAMES = [
  "elevenlabs",
  "eleven labs",
  "api-football",
  "api football",
  "football-data",
  "football data",
  "api-sports",
] as const;

export type Silence = { start: number; end: number };

/** Read silence intervals from ffmpeg `silencedetect` stderr. */
export function parseSilences(stderr: string, durationSec?: number): Silence[] {
  const silences: Silence[] = [];
  let open: number | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const start = line.match(/silence_start:\s*(-?[\d.]+)/);
    if (start) {
      open = Math.max(0, Number(start[1]));
      continue;
    }
    const end = line.match(/silence_end:\s*([\d.]+)/);
    if (end && open !== null) {
      silences.push({ start: open, end: Number(end[1]) });
      open = null;
    }
  }
  // A file that ends in silence reports a start with no end.
  if (open !== null && durationSec !== undefined && durationSec > open) {
    silences.push({ start: open, end: durationSec });
  }
  return silences;
}

/** Read `Duration: 00:01:02.34` from ffmpeg stderr. */
export function parseDuration(stderr: string): number | null {
  const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/**
 * Natural cut points: the middle of every pause inside the speech. A pause
 * touching the very start or end of the file is not a cut point, because
 * cutting there would only trim the head or the tail.
 */
export function pausePoints(silences: Silence[], durationSec: number): number[] {
  return silences
    .filter((s) => s.start > 0.05 && s.end < durationSec - 0.05)
    .map((s) => round3((s.start + s.end) / 2));
}

/** Where speech actually starts and ends, ignoring leading and trailing silence. */
export function speechBounds(silences: Silence[], durationSec: number) {
  let start = 0;
  let end = durationSec;
  for (const s of silences) {
    if (s.start <= 0.05) start = Math.max(start, s.end - 0.15);
    if (s.end >= durationSec - 0.05) end = Math.min(end, s.start + 0.15);
  }
  return { start: round3(Math.max(0, start)), end: round3(Math.min(durationSec, end)) };
}

export type ClipSpan = { start: number; end: number };

export type ClipPlanOptions = { minSec?: number; maxSec?: number };

/**
 * Non-overlapping clips, each starting and ending at a pause (or at the edge
 * of the speech), each between minSec and maxSec long. Greedy from the start:
 * a clip ends at the latest pause that keeps it under maxSec.
 */
export function planClips(
  points: number[],
  bounds: { start: number; end: number },
  options: ClipPlanOptions = {},
): ClipSpan[] {
  const minSec = options.minSec ?? 12;
  const maxSec = options.maxSec ?? 30;
  if (!(minSec > 0 && maxSec >= minSec)) throw new Error("Need 0 < min seconds <= max seconds.");
  const boundaries = [
    bounds.start,
    ...points.filter((p) => p > bounds.start && p < bounds.end),
    bounds.end,
  ];
  const clips: ClipSpan[] = [];
  let i = 0;
  while (i < boundaries.length - 1) {
    const from = boundaries[i];
    let best = -1;
    for (let j = i + 1; j < boundaries.length; j++) {
      const len = boundaries[j] - from;
      if (len > maxSec) break;
      if (len >= minSec) best = j;
    }
    if (best === -1) {
      i++;
      continue;
    }
    clips.push({ start: round3(from), end: round3(boundaries[best]) });
    i = best;
  }
  return clips;
}

/**
 * The club opener: the first `seconds` of speech, ending at the latest pause
 * at or before that mark. Refuses rather than cut inside a word: if no pause
 * falls in the second half of the window there is no clean opener.
 */
export function planOpener(
  points: number[],
  bounds: { start: number; end: number },
  seconds: number,
): ClipSpan {
  if (!(seconds > 0)) throw new Error("Opener length must be a positive number of seconds.");
  const limit = bounds.start + seconds;
  if (limit >= bounds.end) return { start: bounds.start, end: bounds.end };
  const floor = bounds.start + seconds / 2;
  const candidates = points.filter((p) => p <= limit && p >= floor);
  if (candidates.length === 0) {
    throw new Error(
      `No pause between ${round3(floor)}s and ${round3(limit)}s, so no opener can end cleanly. Try a different length.`,
    );
  }
  return { start: bounds.start, end: candidates[candidates.length - 1] };
}

export function scriptWords(script: string): string[] {
  return script.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
}

/**
 * The script words a span most likely covers, placed proportionally along the
 * speech. An estimate: it is shown for checking, never treated as a transcript.
 */
export function estimateSpanText(
  words: string[],
  span: ClipSpan,
  bounds: { start: number; end: number },
): string {
  const total = bounds.end - bounds.start;
  if (words.length === 0 || total <= 0) return "";
  const at = (t: number) =>
    Math.min(words.length, Math.max(0, Math.round(((t - bounds.start) / total) * words.length)));
  return words.slice(at(span.start), at(span.end)).join(" ");
}

/** Every figure in a span's text, for the per-clip number re-check. */
export function numbersIn(text: string): string[] {
  return text.match(/\d+(?:[.,:-]\d+)*%?/g) ?? [];
}

/** Rank clips by how many words of a preferred line (e.g. the outline's portable line) they hold. */
export function rankByPreferredLine(texts: string[], preferred: string | undefined): number[] {
  const order = texts.map((_, i) => i);
  if (!preferred?.trim()) return order;
  const wanted = new Set(scriptWords(preferred.toLowerCase()).map(normaliseWord).filter(Boolean));
  const score = (t: string) =>
    scriptWords(t.toLowerCase())
      .map(normaliseWord)
      .filter((w) => wanted.has(w)).length;
  return order.sort((a, b) => score(texts[b]) - score(texts[a]) || a - b);
}

function normaliseWord(w: string) {
  return w.replace(/[^\p{L}\p{N}']/gu, "");
}

export type CaptionCue = { start: number; end: number; text: string };

/** Split a clip's estimated text into short cues spread evenly over the clip (clip-relative times). */
export function captionCues(text: string, durationSec: number, wordsPerCue = 6): CaptionCue[] {
  const words = scriptWords(text);
  if (words.length === 0 || durationSec <= 0) return [];
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += wordsPerCue)
    chunks.push(words.slice(i, i + wordsPerCue).join(" "));
  const step = durationSec / chunks.length;
  return chunks.map((t, i) => ({ start: round3(i * step), end: round3((i + 1) * step), text: t }));
}

function assTime(sec: number) {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(c).padStart(2, "0")}`;
}

function assText(text: string) {
  return text.replace(/\\/g, "/").replace(/[{}]/g, "").replace(/\r?\n/g, " ");
}

/**
 * An ASS subtitle file: the disclosure on screen for the whole clip, and the
 * estimated captions above it. Burned in by ffmpeg's `subtitles` filter.
 */
export function buildAss(options: {
  durationSec: number;
  cues: CaptionCue[];
  width: number;
  height: number;
  fontName: string;
  title?: string;
}): string {
  const { durationSec, cues, width, height, fontName } = options;
  const big = Math.round(height / 26);
  const small = Math.round(height / 52);
  const lines = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "WrapStyle: 0",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Caption,${fontName},${big},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,1,0,0,0,100,100,0,0,1,3,0,2,${Math.round(width / 12)},${Math.round(width / 12)},${Math.round(height / 4)},1`,
    `Style: Disclosure,${fontName},${small},&H00FFFFFF,&H00FFFFFF,&H00000000,&H96000000,0,0,0,0,100,100,0,0,3,2,0,2,${Math.round(width / 16)},${Math.round(width / 16)},${Math.round(height / 20)},1`,
    `Style: Title,${fontName},${small},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,1,0,0,0,100,100,0,0,1,2,0,8,${Math.round(width / 16)},${Math.round(width / 16)},${Math.round(height / 14)},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    `Dialogue: 2,${assTime(0)},${assTime(durationSec)},Disclosure,,0,0,0,,${assText(CLIP_DISCLOSURE)}`,
  ];
  if (options.title)
    lines.push(
      `Dialogue: 1,${assTime(0)},${assTime(durationSec)},Title,,0,0,0,,${assText(options.title)}`,
    );
  for (const c of cues)
    lines.push(
      `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Caption,,0,0,0,,${assText(c.text)}`,
    );
  return `${lines.join("\n")}\n`;
}

/** Refuse any metadata, caption or manifest text that names the voice vendor or a data provider. */
export function assertNoForbiddenNames(label: string, text: string) {
  const lower = text.toLowerCase();
  const hit = FORBIDDEN_METADATA_NAMES.find((n) => lower.includes(n));
  if (hit)
    throw new Error(
      `${label} names a vendor or data provider ("${hit}"); it must stay out of clips.`,
    );
}

function round3(n: number) {
  return Math.round(n * 1000) / 1000;
}
