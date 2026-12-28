// Server-only. NARRATION.
//
// The live episode measured LRA 1.9 LU: the whole 55 seconds inside a 2 dB
// dynamic window, which is the acoustic signature of a machine reading a page.
// eleven_v3 with placed delivery tags measured 2.7 to 3.4 LU. That is the whole
// reason for this module.
//
// THE CRITICAL ARCHITECTURE: the writer never emits tags, CODE inserts them.
// If the model emitted a tagged script, the gate would check one string and
// ElevenLabs would speak a different one, with nothing proving they match.
//
// script --(gate passes)--> speakNumbers() --> applyHouseCadence()
// --> spoken_script --> ElevenLabs --> Scribe --> fidelity gate
//
// `script` is the display transcript and never contains a bracket (enforced by
// the gate AND a DB CHECK constraint). `spoken_script` is TTS-only and never
// reaches a screen or the RSS feed.

import {
  assertNarrationPersonality,
  compilePersonalityBaseline,
  getPersonalityProfile,
  type PersonalityBaselineRef,
} from "@/lib/pundit/personality/registry";
import { assertPerformanceIdentity } from "@/lib/pundit/performance";
import { readMediaBytes } from "@/lib/pundit/asset-storage.server";
import { concatenateNarrationMp3 } from "@/lib/pundit/audio-mastering.server";
import type { PerformanceBeat, PunditId } from "@/lib/pundit/types";

const MP3_BITRATE = 128_000; // matches ?output_format=mp3_44100_128

function voiceIdFor(punditId: PunditId, candidate: "A" | "B" | "selected" = "selected") {
  const base = getPersonalityProfile(punditId).voice.envKey;
  const selected = process.env[base];
  const audition = candidate === "selected" ? undefined : process.env[`${base}_${candidate}`];
  const fallback = punditId === "zen" ? process.env.ELEVENLABS_VOICE_ID : undefined;
  const voiceId = audition ?? selected ?? fallback;
  if (!voiceId) throw new Error(`No licensed voice configured for ${punditId} (${base}).`);
  return voiceId;
}

/** Delivery directions are a CONTENT SAFETY surface. The approved script owns
 *  the opinion and the performance plan owns the delivery; writers never emit
 *  TTS tags. The allowlist keeps performance expressive without introducing a
 *  second, unaudited editorial layer or enabling impersonation-style prompts. */
export const TAG_ALLOWLIST = new Set([
  "measured",
  "dry",
  "flat",
  "slower",
  "warmer",
  "wry",
  "matter of fact",
  "quietly",
  "resigned",
  "thoughtful",
  "curious",
  "excited",
  "sarcastic",
  "mischievously",
  "animated",
  "building tension",
  "deadpan",
  "incredulous",
  "warmly",
]);

// ------------------------------------------------------- numbers to words

const ONES = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const ORDINAL_ONES: Record<string, string> = {
  one: "first",
  two: "second",
  three: "third",
  five: "fifth",
  eight: "eighth",
  nine: "ninth",
  twelve: "twelfth",
};

export function intToWords(n: number): string {
  if (n < 0) return "minus " + intToWords(-n);
  if (n < 20) return ONES[n];
  if (n < 100) {
    const t = TENS[Math.floor(n / 10)];
    const r = n % 10;
    return r ? `${t} ${ONES[r]}` : t;
  }
  if (n < 1000) {
    const hundreds = `${ONES[Math.floor(n / 100)]} hundred`;
    const r = n % 100;
    return r ? `${hundreds} ${intToWords(r)}` : hundreds;
  }
  if (n < 1_000_000) {
    const thousands = `${intToWords(Math.floor(n / 1000))} thousand`;
    const rest = n % 1000;
    return rest ? `${thousands} ${intToWords(rest)}` : thousands;
  }
  return String(n);
}

function ordinalWords(n: number): string {
  const w = intToWords(n);
  const parts = w.split(" ");
  const last = parts[parts.length - 1];
  if (ORDINAL_ONES[last]) parts[parts.length - 1] = ORDINAL_ONES[last];
  else if (last.endsWith("y")) parts[parts.length - 1] = last.slice(0, -1) + "ieth";
  else parts[parts.length - 1] = last + "th";
  return parts.join(" ");
}

/** Digits to words, so apply_text_normalization can be turned off and no
 *  unaudited second text rewriter sits between the gated script and the audio.
 *  Order matters: percentages and scorelines before bare integers. */
export function speakNumbers(text: string): string {
  let s = text.replace(/\b\d{1,3}(?:,\d{3})+\b/g, (d) => d.replaceAll(",", ""));
  // Parse both sides before a hyphen can be read as a minus sign or a
  // decimal broken in two. A scoreline is "three one", not "three minus one".
  s = s.replace(
    /\b(\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)\b/g,
    (_, x, y) => `${numToSpoken(x)} ${numToSpoken(y)}`,
  );
  // Preserve added time and signed quantities before punctuation is removed.
  s = s.replace(/(\d)\s*\+\s*(?=\d)/g, "$1 plus ");
  s = s.replace(
    /(^|[\s(])([−+-])(?=\d)/g,
    (_, prefix, sign) => prefix + (sign === "+" ? "plus " : "minus "),
  );
  // 62% -> sixty two percent
  s = s.replace(/(\d+(?:\.\d+)?)\s*%/g, (_, d) => `${numToSpoken(d)} percent`);
  s = s.replaceAll("%", " percent ");
  // 76th -> seventy sixth
  s = s.replace(/\b(\d+)(?:st|nd|rd|th)\b/gi, (_, d) => ordinalWords(Number(d)));
  // 2.1 -> two point one
  s = s.replace(
    /\b(\d+)\.(\d+)\b/g,
    (_, a, b) =>
      `${intToWords(Number(a))} point ${String(b)
        .split("")
        .map((c) => ONES[Number(c)])
        .join(" ")}`,
  );
  // bare integers
  s = s.replace(/\b\d+\b/g, (d) => intToWords(Number(d)));
  return s;
}

function numToSpoken(d: string): string {
  if (d.includes(".")) {
    const [a, b] = d.split(".");
    return `${intToWords(Number(a))} point ${b
      .split("")
      .map((c) => ONES[Number(c)])
      .join(" ")}`;
  }
  return intToWords(Number(d));
}

// ------------------------------------------------------------ house cadence

const normSent = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Exactly three tags and one ellipsis beat at fixed positions. A daily format
 *  wants a recognisable rhythm, and a fixed shape removes a class of model
 *  variance. v3 has no SSML break tag; the ellipsis is the documented beat. */
export function applyHouseCadence(spoken: string, magicSpoken: string): string {
  const sents = spoken
    .trim()
    .split(/(?<=[.?!])\s+/)
    .filter(Boolean);
  if (sents.length < 4) return "[measured] " + spoken.trim();
  const magicIdx = magicSpoken ? sents.findIndex((s) => normSent(s) === normSent(magicSpoken)) : -1;
  const beforeMagic = magicIdx > 1 ? magicIdx - 1 : Math.max(1, Math.floor(sents.length * 0.5));
  const out = sents.map((s, i) => {
    if (i === 0) return "[measured] " + s;
    if (i === beforeMagic) return "[slower] " + s;
    if (i === sents.length - 1) return "[warmer] " + s;
    return s;
  });
  out[0] = out[0] + " ...";
  return out.join(" ");
}

function tagForBeat(punditId: PunditId, beat: PerformanceBeat, index: number, total: number) {
  const { tags, ttsModel } = getPersonalityProfile(punditId).voice;
  // The writer may choose only from the allowlist. Anything else it writes is
  // ignored, so free text can never reach the speech service as a direction.
  const chosen = beat.direction?.trim().toLowerCase();
  if (ttsModel && chosen && TAG_ALLOWLIST.has(chosen)) return chosen;
  if (index === total - 1) return tags.close;
  if (beat.pace === "slow" || beat.energy <= 2) return "thoughtful";
  if (beat.intent === "evidence" || beat.intent === "explanation") return tags.evidence;
  if (beat.intent === "verdict" || beat.intent === "prediction" || beat.intent === "receipt") {
    return tags.verdict;
  }
  if (beat.intent === "punchline") return tags.punchline;
  return tags.setup;
}

function applyEmphasis(text: string, emphasis: readonly string[] | undefined) {
  let rendered = text;
  for (const phrase of (emphasis ?? []).slice(0, 3)) {
    const wanted = phrase.trim();
    if (!wanted || wanted.length > 40) continue;
    const index = rendered.toLocaleLowerCase("en-GB").indexOf(wanted.toLocaleLowerCase("en-GB"));
    if (index < 0) continue;
    rendered = `${rendered.slice(0, index)}${rendered.slice(index, index + wanted.length).toUpperCase()}${rendered.slice(index + wanted.length)}`;
  }
  return rendered;
}

/** Roughly forty-five seconds of speech, in characters.
 *
 *  The measured rate on the 2026-09-20 narration was 139.9 words per minute,
 *  and English prose runs about 5.7 characters to the word with its space, so
 *  a minute is near 800 characters.
 *
 *  600 was not enough once the reads got longer. On 2026-09-19 the Romantic
 *  ran 363 seconds and measured 2.8 LU, which published; the Doomer ran 403
 *  and measured 2.1, the Reporter 402 and measured 2.0, and both were refused.
 *  Same rule, forty more seconds, and the delivery flattens - which is the
 *  same failure as the fixed four tags, one scale down. At 350 every beat of a
 *  six-minute script carries its direction instead of most of them inheriting
 *  the last one. */
const CHARACTERS_BETWEEN_TAGS = 350;

/** Which beats carry a delivery tag.
 *
 *  This used to be a fixed four - first beat, last beat, first evidence beat,
 *  first verdict beat - whatever the script's length. That was calibrated on
 *  the 55-second episode this module was written for, where four tags land
 *  about every fourteen seconds.
 *
 *  The format is now six minutes. On 2026-09-20 those same four tags were
 *  spread across 382 seconds of audio, one delivery change every ninety-five
 *  seconds, and the narration measured 2.1 LU against a gate wanting 3. The
 *  file header records untagged delivery at 1.9 LU, so four tags over six
 *  minutes is barely distinguishable from none: the tags did not get worse,
 *  the script got six times longer and nothing scaled with it.
 *
 *  So a tag is placed where the delivery genuinely changes, and again whenever
 *  the read has gone too long without one. The first rule keeps the tags
 *  meaningful and never repeats the same direction back to back; the second is
 *  what makes the placement scale with length instead of with beat count. A
 *  55-second script still gets about four, because it never trips the second
 *  rule. */
function taggedBeatIndexes(punditId: PunditId, plan: readonly PerformanceBeat[]) {
  // On the approved model a direction holds until the next one, and the sample
  // Krish approved changed it wherever the feeling changed.
  if (getPersonalityProfile(punditId).voice.ttsModel) {
    return new Set(
      plan.flatMap((beat, index) =>
        index === 0 ||
        tagForBeat(punditId, beat, index, plan.length) !==
          tagForBeat(punditId, plan[index - 1], index - 1, plan.length)
          ? [index]
          : [],
      ),
    );
  }
  const indexes = new Set<number>([0, plan.length - 1]);
  let lastTag = tagForBeat(punditId, plan[0], 0, plan.length);
  let sinceTag = plan[0].text.length;

  for (let index = 1; index < plan.length; index++) {
    const beat = plan[index];
    const tag = tagForBeat(punditId, beat, index, plan.length);
    if (tag !== lastTag || sinceTag >= CHARACTERS_BETWEEN_TAGS) {
      indexes.add(index);
      lastTag = tag;
      sinceTag = 0;
    }
    sinceTag += beat.text.length;
  }
  // Concise scripts can change intent across several very short beats. Keep
  // the opening/close and distribute the allowed tags across those changes,
  // rather than emitting more tags than narrate's existing safety rail allows.
  const budget = Math.max(
    4,
    Math.ceil(plan.reduce((sum, beat) => sum + speakNumbers(beat.text).length, 0) / 500),
  );
  if (indexes.size <= budget) return indexes;
  const ordered = [...indexes].sort((a, b) => a - b);
  return new Set(
    Array.from(
      { length: budget },
      (_, index) => ordered[Math.round((index * (ordered.length - 1)) / (budget - 1))],
    ),
  );
}

export function applyPerformanceCadence(
  displayScript: string,
  punditId: PunditId,
  plan?: readonly PerformanceBeat[],
  magicSentence = "",
): string {
  if (!plan?.length) {
    const base = applyHouseCadence(speakNumbers(displayScript.trim()), speakNumbers(magicSentence));
    const houseTags = getPersonalityProfile(punditId).voice.tags;
    return base
      .replace("[measured]", `[${houseTags.setup}]`)
      .replace("[slower]", `[${houseTags.evidence}]`)
      .replace("[warmer]", `[${houseTags.close}]`);
  }

  const identity = assertPerformanceIdentity(plan, displayScript);
  if (!identity.passed) throw new Error(identity.failure);
  const tagged = taggedBeatIndexes(punditId, plan);
  return plan
    .map((beat, index) => {
      const tag = tagForBeat(punditId, beat, index, plan.length);
      const pause =
        (beat.pauseBeforeMs && beat.pauseBeforeMs >= 250) || beat.pace === "slow" ? "... " : "";
      const text = applyEmphasis(speakNumbers(beat.text.trim()), beat.emphasis);
      return `${pause}${tagged.has(index) ? `[${tag}] ` : ""}${text}`;
    })
    .join(" ");
}

/** A direction holds until the next one, but only inside one request. When a
 *  read is split, the next request repeats the direction it was cut from, or
 *  the rest of the show would be read flat. */
export function carryDirections(chunks: readonly string[]): string[] {
  let current = "";
  return chunks.map((chunk) => {
    const carried = current && !chunk.startsWith("[") ? `${current} ${chunk}` : chunk;
    current = chunk.match(/\[[^\]]*\]/g)?.at(-1) ?? current;
    return carried;
  });
}

export function chunkSpokenForTts(spoken: string, maxCharacters = 4_500): string[] {
  if (maxCharacters < 500) throw new Error("TTS chunk size is too small for stable narration.");
  const chunks: string[] = [];
  let remaining = spoken.trim();
  while (remaining.length > maxCharacters) {
    const window = remaining.slice(0, maxCharacters + 1);
    const boundaries = [
      window.lastIndexOf(". "),
      window.lastIndexOf("? "),
      window.lastIndexOf("! "),
    ];
    let boundary = Math.max(...boundaries);
    if (boundary < Math.floor(maxCharacters * 0.6)) boundary = window.lastIndexOf(" ");
    if (boundary <= 0) throw new Error("Narration contains a TTS segment with no safe boundary.");
    chunks.push(remaining.slice(0, boundary + 1).trim());
    remaining = remaining.slice(boundary + 1).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

export const stripTags = (s: string) => s.replace(/\[[^\]]*\]/g, " ").replace(/\.\.\./g, " ");

/** Lowercase, strip punctuation, spell out numerals. Used on BOTH sides of
 *  every comparison so the two sides are always canonicalised identically. */
export function canonWords(text: string): string[] {
  return speakNumbers(text)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Stripping tags and ellipses from the spoken track must yield exactly the
 *  display script. Since the transform is code this should never fail;
 *  asserting it anyway is what turns "should never" into "cannot". */
export function spokenIdentity(spoken: string, script: string): boolean {
  return canonWords(stripTags(spoken)).join(" ") === canonWords(script).join(" ");
}

export function tagsAllowlisted(spoken: string): boolean {
  const tags = [...spoken.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1].trim().toLowerCase());
  return tags.every((t) => TAG_ALLOWLIST.has(t));
}

/** A rail against a runaway tagged script, not a style rule.
 *
 *  Tags are text the writer never approved, so their number is bounded as well
 *  as their vocabulary. The bound was a flat four - the same 55-second
 *  calibration that fixed the placement at four - and narrate() THROWS on it,
 *  so scaling the placement without scaling this would have stopped every
 *  narration outright rather than merely producing a flat one.
 *
 *  One per 500 characters is about one every thirty-five seconds of speech at
 *  the measured rate, which is a rail rather than a target. The floor of four
 *  leaves a short script exactly where it was. */
export const tagBudgetOk = (spoken: string, beats = 0) =>
  (spoken.match(/\[/g) || []).length <= Math.max(4, beats, Math.ceil(spoken.length / 500));

// ------------------------------------------------------------- fidelity

const NUMBER_WORDS = new Set([
  ...ONES,
  ...TENS.filter(Boolean),
  "hundred",
  "hundredth",
  "thousand",
  "thousandth",
  "million",
  "billion",
  "plus",
  "minus",
  "point",
  "percent",
  ...Object.values(ORDINAL_ONES),
  "twentieth",
  "thirtieth",
  "fortieth",
  "fiftieth",
  "sixtieth",
  "seventieth",
  "eightieth",
  "ninetieth",
  "fourth",
  "sixth",
  "seventh",
  "tenth",
  "eleventh",
  "thirteenth",
  "fourteenth",
  "fifteenth",
  "sixteenth",
  "seventeenth",
  "eighteenth",
  "nineteenth",
]);

function fidelityWords(text: string) {
  return canonWords(
    text
      .replace(/\b(?:nil|nought|naught)\b/gi, "zero")
      .replace(/\bper\s+cent\b/gi, "percent")
      .replace(/\bnegative\b/gi, "minus"),
  );
}

function numberSequence(text: string) {
  return fidelityWords(text).filter((word) => NUMBER_WORDS.has(word) || /\d/.test(word));
}

/** Every number, in both directions. An inserted tens word can change a
 * fact while the overall transcription error still rounds to zero. */
export function fidelityNumbers(transcript: string, script: string): boolean {
  const want = numberSequence(script);
  const got = numberSequence(transcript);
  return got.length === want.length && got.every((word, index) => word === want[index]);
}

/** HARD. Word error rate, with licensed entity tokens treated as WILDCARDS
 *  because Scribe reliably mangles proper nouns.
 *
 *  The wildcard has to be applied during ALIGNMENT, not by pre-filtering both
 *  sides. Filtering removes "aston villa" from the reference but leaves
 *  Scribe's "ashton viller" in the hypothesis, where it counts as two
 *  insertions: the exact error the wildcard exists to forgive. Instead the
 *  reference keeps its entity tokens, and a substitution or deletion is free
 *  when the REFERENCE token is an entity, so any hypothesis word may stand in
 *  for a name (or a merged "astonvilla" may cover two of them). Insertions
 *  still cost, so a transcript that invents extra prose is still caught. */
export function fidelityWer(transcript: string, script: string, entities: string[]): number {
  const wild = new Set(entities.flatMap((e) => canonWords(e)));
  const ref = fidelityWords(script);
  const hyp = fidelityWords(transcript);
  if (!ref.length) return 0;
  const scored = ref.filter((w) => !wild.has(w)).length || ref.length;

  let prev = Array.from({ length: hyp.length + 1 }, (_, i) => i);
  for (let i = 1; i <= ref.length; i++) {
    const refIsWild = wild.has(ref[i - 1]);
    const cur = [refIsWild ? prev[0] : prev[0] + 1];
    for (let j = 1; j <= hyp.length; j++) {
      const subCost = ref[i - 1] === hyp[j - 1] || refIsWild ? 0 : 1;
      cur[j] = Math.min(
        prev[j] + (refIsWild ? 0 : 1), // deletion of a name is free
        cur[j - 1] + 1, // insertion always costs
        prev[j - 1] + subCost,
      );
    }
    prev = cur;
  }
  return prev[hyp.length] / scored;
}

// --------------------------------------------------------------- the API

function crc32(s: string): number {
  let c = ~0;
  for (let i = 0; i < s.length; i++) {
    c ^= s.charCodeAt(i) & 0xff;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** ElevenLabs asks for at most 2,000 characters in one dialogue request. */
const DIALOGUE_CHARACTERS = 1_900;

async function tts(
  spoken: string,
  modelId: string,
  seed: number,
  apiKey: string,
  voiceId: string,
  deadline: AbortSignal,
  pronunciationDictionaryLocators: Array<{
    pronunciation_dictionary_id: string;
    version_id: string;
  }> = [],
): Promise<Uint8Array> {
  const body: Record<string, unknown> = {
    text: spoken,
    model_id: modelId,
    // Never 0.0 (Creative): documented as prone to hallucination, and a
    // hallucinating TTS can utter a word the gate never approved. That is a
    // fact risk, not a taste risk. Never 1.0 (Robust) either: documented as
    // less responsive to direction, which removes the reason to be on v3.
    voice_settings: { stability: 0.5, similarity_boost: 0.8 },
    seed,
  };
  if (pronunciationDictionaryLocators.length) {
    body.pronunciation_dictionary_locators = pronunciationDictionaryLocators;
  }
  // v3 verifiably ignores style / speed / use_speaker_boost, so they are not
  // sent. v2 is the fallback and does use style.
  if (modelId === "eleven_v3") body.apply_text_normalization = "off";
  else
    body.voice_settings = {
      stability: 0.5,
      similarity_boost: 0.8,
      style: 0.0,
      use_speaker_boost: true,
    };

  // ElevenLabs serves v4 only from its dialogue endpoint, which names the voice
  // inside the request and spells one setting differently.
  const dialogue = modelId === "eleven_v4";
  const request = dialogue
    ? {
        inputs: [{ text: spoken, voice_id: voiceId }],
        model_id: modelId,
        settings: { stability: 0.5, similarity: 0.8 },
        seed,
        apply_text_normalization: "off",
        ...(pronunciationDictionaryLocators.length
          ? { pronunciation_dictionary_locators: pronunciationDictionaryLocators }
          : {}),
      }
    : body;

  deadline.throwIfAborted();
  const res = await fetch(
    `https://api.elevenlabs.io/v1/${dialogue ? "text-to-dialogue" : `text-to-speech/${encodeURIComponent(voiceId)}`}?output_format=mp3_44100_128`,
    {
      method: "POST",
      headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify(request),
      redirect: "error",
      signal: AbortSignal.any([deadline, AbortSignal.timeout(120_000)]),
    },
  );
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`ElevenLabs ${modelId} refused the take (${res.status}).`);
  }
  return readMediaBytes(res, "audio/mpeg");
}

async function transcribe(
  audio: Uint8Array,
  apiKey: string,
  deadline: AbortSignal,
): Promise<string> {
  deadline.throwIfAborted();
  const form = new FormData();
  form.append("file", new Blob([audio as BlobPart], { type: "audio/mpeg" }), "episode.mp3");
  form.append("model_id", "scribe_v1");
  const res = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
    method: "POST",
    headers: { "xi-api-key": apiKey },
    body: form,
    redirect: "error",
    signal: AbortSignal.any([deadline, AbortSignal.timeout(120_000)]),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`Transcript verification unavailable (${res.status}).`);
  }
  const d = (await res.json()) as { text?: string } | null;
  if (typeof d?.text !== "string" || !d.text.trim())
    throw new Error("No transcript for verification.");
  return d.text;
}

/** Minimum monthly character capacity the plan must expose before narration
 *  starts. TTS_MONTHLY_CHARACTER_CAPACITY is optional; when unset or zero the
 *  only protection is the retry reserve below. */
export function monthlyCapacityFloor(env: NodeJS.ProcessEnv = process.env) {
  const value = Number(env.TTS_MONTHLY_CHARACTER_CAPACITY ?? 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Fails closed when the plan is below the configured floor or cannot afford
 *  three takes of the requested script plus a margin. */
export function quotaShouldStop(input: {
  used: number;
  limit: number;
  requestedCharacters: number;
  floor: number;
}) {
  if (
    Object.values(input).some((count) => !Number.isSafeInteger(count) || count < 0) ||
    !input.requestedCharacters
  )
    return { remaining: 0, stop: true };
  const remaining = Math.max(0, input.limit - input.used);
  const retryReserve = input.requestedCharacters * 3 + 10_000;
  return { remaining, stop: input.limit < input.floor || remaining < retryReserve };
}

/** A provider read for this recording. It does not reserve other workers' quota. */
async function quotaState(
  apiKey: string,
  requestedCharacters: number,
): Promise<{ used: number; limit: number; remaining: number; stop: boolean }> {
  const r = await fetch("https://api.elevenlabs.io/v1/user/subscription", {
    headers: { "xi-api-key": apiKey },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) {
    throw new Error(`ElevenLabs capacity verification failed (${r.status}).`);
  }
  const d = (await r.json()) as { character_count?: number; character_limit?: number };
  if (!Number.isFinite(d.character_count) || !Number.isFinite(d.character_limit)) {
    throw new Error("ElevenLabs capacity response is incomplete.");
  }
  const used = d.character_count!;
  const limit = d.character_limit!;
  const { remaining, stop } = quotaShouldStop({
    used,
    limit,
    requestedCharacters,
    floor: monthlyCapacityFloor(),
  });
  if (stop) {
    console.warn(`[narrate] quota gate: used=${used} limit=${limit} remaining=${remaining}`);
  }
  return { used, limit, remaining, stop };
}

export type NarrationResult = {
  audio: Uint8Array;
  spokenScript: string;
  ttsModel: string;
  ttsSeed: number;
  ttsVoiceId: string;
  ttsSegments: number;
  durationSec: number;
  fidelity: { wer: number; numbers: boolean; transcript: string };
};

export function narrationTakeLimit(requested?: number) {
  return requested !== undefined && Number.isFinite(requested)
    ? Math.min(3, Math.max(1, Math.floor(requested)))
    : 3;
}

export type NarrationOptions = {
  personalityBaseline?: PersonalityBaselineRef;
  maxTakes?: number;
  punditId?: PunditId;
  performancePlan?: readonly PerformanceBeat[];
  voiceCandidate?: "A" | "B" | "selected";
  voiceId?: string;
  pronunciationDictionaryLocators?: Array<{
    pronunciation_dictionary_id: string;
    version_id: string;
  }>;
};

/** The ladder: v3, v3, then eleven_multilingual_v2 once, then fail closed.
 *  It cannot loop, so an episode costs at most 3 takes. */
export async function narrate(
  displayScript: string,
  magicSentence: string,
  matchId: string,
  entities: string[] = [],
  options: NarrationOptions = {},
): Promise<NarrationResult> {
  if (process.env.PUNDIT_MODEL_STUB === "true")
    throw new Error("Speech services are disabled during a stubbed rehearsal.");
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) throw new Error("ELEVENLABS_API_KEY missing");
  const punditId = options.punditId ?? "zen";
  await compilePersonalityBaseline(punditId);
  if (options.personalityBaseline)
    await assertNarrationPersonality(punditId, options.personalityBaseline);
  const voiceId = options.voiceId ?? voiceIdFor(punditId, options.voiceCandidate);

  const spokenScript = applyPerformanceCadence(
    displayScript.trim(),
    punditId,
    options.performancePlan,
    magicSentence,
  );

  // Pre-flight, before a single character is spent.
  if (!tagsAllowlisted(spokenScript))
    throw new Error("narration: a delivery tag is not on the allowlist");
  const approvedModel = getPersonalityProfile(punditId).voice.ttsModel;
  // One direction per part at most, for the model that needs them.
  if (!tagBudgetOk(spokenScript, approvedModel ? options.performancePlan?.length : 0))
    throw new Error("narration: tag budget exceeded");
  if (!spokenIdentity(spokenScript, displayScript)) {
    throw new Error("narration: spoken_script does not canonicalise to the gated display script");
  }

  if (!voiceId.trim() || !displayScript.trim()) throw new Error("Voice and script are required.");
  const q = await quotaState(apiKey, Math.max(displayScript.length, spokenScript.length));
  if (q.stop)
    throw new Error(
      `ElevenLabs capacity gate failed: used=${q.used}, limit=${q.limit}, remaining=${q.remaining}`,
    );

  const seed = crc32(matchId) % 4_294_967_295;
  // A pundit approved on one model is never quietly read by another: the flat
  // sample Krish rejected on 28 December 2026 was the same voice on v3.
  const ladder = (
    approvedModel
      ? [approvedModel, approvedModel]
      : ["eleven_v3", "eleven_v3", "eleven_multilingual_v2"]
  ).slice(0, narrationTakeLimit(options.maxTakes));
  // The request may already have been charged when a provider or connection
  // fails. Only a verified mismatch justifies spending on another take.
  // Share a nine-minute provider budget across chunks, takes and verification
  // so there is time left in the 800s host window for mastering and storage.
  const deadline = AbortSignal.timeout(540_000);
  let failure = "no verified take";
  for (const modelId of ladder) {
    const providerScript =
      modelId === "eleven_multilingual_v2"
        ? spokenScript.replace(/\[[^\]]*\]/g, " ")
        : spokenScript;
    const chunks =
      modelId === "eleven_v4"
        ? carryDirections(chunkSpokenForTts(providerScript, DIALOGUE_CHARACTERS))
        : chunkSpokenForTts(providerScript);
    const segments: Uint8Array[] = [];
    for (const chunk of chunks) {
      segments.push(
        await tts(
          chunk,
          modelId,
          seed,
          apiKey,
          voiceId,
          deadline,
          options.pronunciationDictionaryLocators,
        ),
      );
    }
    const audio = await concatenateNarrationMp3({ segments });
    const transcript = await transcribe(audio, apiKey, deadline);
    const numbersOk = fidelityNumbers(transcript, displayScript);
    const wer = fidelityWer(transcript, displayScript, entities);
    if (!Number.isFinite(wer)) throw new Error("Invalid transcript comparison.");
    if (!numbersOk || wer > 0.05) {
      failure = !numbersOk ? "fidelity_numbers failed" : `fidelity_wer ${wer.toFixed(3)} > 0.05`;
      continue;
    }
    return finish(audio, spokenScript, modelId, seed, voiceId, chunks.length, {
      wer,
      numbers: numbersOk,
      transcript,
    });
  }
  throw new Error(`narration failed closed after ${ladder.length} takes: ${failure}`);
}

function finish(
  audio: Uint8Array,
  spokenScript: string,
  ttsModel: string,
  ttsSeed: number,
  ttsVoiceId: string,
  ttsSegments: number,
  fidelity: { wer: number; numbers: boolean; transcript: string },
): NarrationResult {
  return {
    audio,
    spokenScript,
    ttsModel,
    ttsSeed,
    ttsVoiceId,
    ttsSegments,
    // This pre-mastering estimate is never published. FFmpeg measures the
    // mastered asset duration before it reaches the variant or RSS record.
    durationSec: Math.round((audio.byteLength * 8) / MP3_BITRATE),
    fidelity,
  };
}
