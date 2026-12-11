// Soundbites and the club opener, made locally from a stored approved
// variant's audio and its spoken script. Makes no model or TTS call and
// uploads nothing. Usage and limits: docs/27-voice-tools.md.
//
//   node --experimental-strip-types scripts/voice/soundbites.ts soundbites \
//     --audio show.mp3 --script spoken.txt --out clips --title "The Gaffer" [--count 3]
//   node --experimental-strip-types scripts/voice/soundbites.ts opener \
//     --audio show.mp3 --script spoken.txt --out opener --title "The Gaffer" --seconds 12
import { parseArgs } from "node:util";
import {
  makeOpener,
  makeSoundbites,
  resolveFfmpeg,
  resolveFont,
} from "../../src/lib/voice/soundbites.render.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    audio: { type: "string" },
    script: { type: "string" },
    out: { type: "string" },
    title: { type: "string" },
    count: { type: "string" },
    "min-sec": { type: "string" },
    "max-sec": { type: "string" },
    seconds: { type: "string" },
    prefer: { type: "string" },
    font: { type: "string" },
    "font-name": { type: "string" },
    "noise-db": { type: "string" },
    "min-silence": { type: "string" },
  },
});

const mode = positionals[0];
const num = (v: string | undefined) => (v === undefined ? undefined : Number(v));
function need(name: "audio" | "script" | "out" | "title") {
  const v = values[name];
  if (!v) throw new Error(`--${name} is required.`);
  return v;
}

try {
  if (mode !== "soundbites" && mode !== "opener") {
    throw new Error("First argument must be `soundbites` or `opener`.");
  }
  const ffmpeg = await resolveFfmpeg();
  const font = resolveFont(values.font, values["font-name"]);
  if (!font)
    console.warn(
      "No font file found; libass will fall back to a system font. Pass --font to choose one.",
    );
  const common = {
    ffmpeg,
    font,
    audio: need("audio"),
    script: need("script"),
    out: need("out"),
    title: need("title"),
    noiseDb: num(values["noise-db"]),
    minSilenceSec: num(values["min-silence"]),
  };
  const result =
    mode === "opener"
      ? await makeOpener({ ...common, seconds: num(values.seconds) ?? 12 })
      : await makeSoundbites({
          ...common,
          count: num(values.count),
          minSec: num(values["min-sec"]),
          maxSec: num(values["max-sec"]),
          prefer: values.prefer,
        });
  console.log(JSON.stringify({ ok: true, folder: result.dir, modelSpendUsd: 0, uploaded: false }));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
