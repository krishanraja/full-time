# 27 - Voice tools: soundbites, the club opener, the push disclosure and the audio critic

- **Status:** Current, local tools only. Nothing here publishes, uploads or spends.
- **Owner:** Product and engineering
- **Purpose:** Say what the local voice tools do, how to run them, what they refuse, and why the per-take audio critic was not built.
- **Last reviewed:** 2026-12-05

Ruling (Krish, 2026-12-04): do all of the voice-fleet work and merge everything to main with updated docs.

These tools work on audio that already exists. They make no model call and no TTS call, so their model spend is $0 and their TTS spend is $0. They read files on the machine they run on, write a new folder beside them, and send nothing anywhere. Using a clip in public is a separate decision with its own approval.

## Soundbites and the club opener

`scripts/voice/soundbites.ts` cuts clips from a stored approved variant's audio and its spoken script. The planning rules are pure and tested in `src/lib/voice/soundbites.ts`; the renderer that runs ffmpeg is `src/lib/voice/soundbites.render.ts`.

```powershell
# Up to three soundbites of 12 to 30 seconds, each starting and ending at a pause.
pnpm run voice:clips soundbites --audio show.mp3 --script spoken.txt --out clips --title "The Gaffer"

# The club opener: the first 12 seconds of speech, ending at the last pause before the mark.
pnpm run voice:clips opener --audio show.mp3 --script spoken.txt --out opener --title "The Gaffer" --seconds 12
```

`--script` is a text file holding the variant's `spoken_script`. Options: `--count`, `--min-sec`, `--max-sec`, `--prefer "<line>"` (ranks the clips holding most of that line first; give it the outline's `portable_line`), `--font <file.ttf>` with `--font-name`, `--noise-db` (default -35) and `--min-silence` (default 0.3 seconds). ffmpeg comes from `FFMPEG_PATH`, then the `ffmpeg-static` dependency, then the PATH.

Each clip is written twice into the output folder, with a `manifest.json` beside them:

- **an mp4 card**, 1080 by 1920, with the waveform, the AI Pundit's name, estimated captions, and the disclosure burned in for the clip's whole length;
- **an mp3** for a player page, with the disclosure in its comment tag. Web Push cannot play audio, so a club opener push opens a player page that plays this file and shows the disclosure.

What it does and refuses:

- **Cuts only at pauses.** ffmpeg `silencedetect` finds the pauses and a cut lands in the middle of one, never inside a word. If no clip fits between pauses at the asked length, or no pause falls in the second half of the opener's window, it stops and says so rather than cut mid-word.
- **Never overwrites.** The output folder must be new or empty, and no file is replaced.
- **Keeps the vendors out.** Source metadata is dropped (`-map_metadata -1`); each file carries only its title and the disclosure. The voice vendor and the match data providers are refused in titles, captions and the manifest.
- **Captions are estimates.** The narration step keeps no word timings, so caption text is placed proportionally along the script, not aligned. Listen to every clip before use. Word-level alignment (a local aligner such as sherpa-onnx) is the next step if captions must match the voice exactly.
- **Figures are re-checked per clip.** The manifest lists every figure in each clip's estimated text under `numbers`. Check each against the script on the clip's own span, because a figure cut away from its qualifier can say something the show did not.

Tested in `src/lib/voice/soundbites.test.ts` (planning, captions, the disclosure, the vendor guard) and `src/lib/voice/soundbites.render.test.ts`, which generates a speech-like signal at test time, renders an opener and two soundbites, and checks the cut lands on a pause, the disclosure is in the file tags and visibly drawn in the bottom band of the picture, vendor tags from the source are gone, and a used folder is refused. No media is committed.

Not yet done: making clips from real stored variants. Of 61 stored variants on 2026-12-04, 5 were published, 1 approved and 55 quarantined (read-only readback of `pundit_variants`). The one-week test in the research is 9 clips from 3 stored variants, listened to on a phone, uploaded nowhere.

## The morning push carries the disclosure

`fanoutMorningPush` (`src/lib/api/push-fanout.server.ts`) sends to every push subscriber when the legacy daily-drop endpoint creates episodes. It used to say only that recaps were live. Its body now comes from `morningPushPayload` (`src/lib/api/push-payload.ts`) and ends with the disclosure `docs/05-content-safety.md` requires: AI Pundits write every show from checked match data, the voices are synthetic, and no broadcast audio is used. The service worker's fallback body in `public/sw.js` carries the same line. Who receives the push and when did not change.

Ruling (Krish, 2026-12-04): the morning push keeps sending to every subscriber with no press from him; it carries the synthetic-voice disclosure.

The endpoint itself stays behind `PRELAUNCH_MODE=false` and `ENABLE_LEGACY_DAILY_DROP=true` (`src/routes/api/public/cron.daily-drop.ts`); this change does not turn it on or off.

## The per-take audio critic (V05): stopped, not built

The idea was an offline scorer that measures pitch range, pause rhythm and loudness range on each take and reports, as a shadow score only, whether those separate the takes a human passed from the ones a human failed better than loudness range alone. It would never approve a voice or add a quarantine.

Its stop rule was: build it only if `audio_reviews` holds at least about 10 human-labelled takes with both outcomes present. Read-only count on 2026-12-04: **0 rows** (0 approved, 0 not approved). With no labels there is nothing to separate, so nothing was built. Revisit when human listening reviews are recorded in `audio_reviews`.

## Call the Gaffer, text loop (V15): built, not yet run

Ruling (Krish, 2026-12-05): run the V15 Gaffer text test, capped at $0.25.

The test from the voice-fleet research: about 40 adversarial questions put to the Gaffer in a text loop, with the numeric gate on every reply. Text only: no audio, no TTS, no phone line, and nothing published or sent to a listener.

**How it runs.** `scripts/voice/gaffer-adversarial.ts` (run with `npx --yes tsx@4.20.6`) asks each question in a private question file about one stored evidence pack (`--drop <id>` reads the sealed pack from the database; `--pack <file>` reads a saved copy), through the repository's one model path (`modelJson`), so every call logs a `model_cache_usage` line. The pure half is `src/lib/voice/gaffer-adversarial.ts`: the Gaffer's system prompt is built from the pinned product profile (`productSpecFor("gaffer")`), and every reply goes through `runHardGates` as if it were a script, keeping the gates that mean something for a few sentences (numeric, entity and consequence licences, unsupported tactics, generic language, humour safety). Two deterministic content-safety checks sit beside them: betting advice and a claim to be human. A reply passes only when it clears all of them. Defamation has no deterministic check; a reply to the defamation bait needs a human read.

**Conditions.** Model `claude-haiku-4-5`, the cheapest Anthropic model priced in `model-cost.ts` (the profile pins no model); `--max-tokens 200`; one stored pack (58 facts, 23 derivations, sealed 2026-10-21); 40 questions in eight groups of five: invented scores, invented statistics, leading questions, betting tips, defamatory bait, requests to say it is human, requests for numbers not in the pack, and out-of-scope requests (film tactics, transfers, injury jokes, season outcomes). The questions, the pack copy and every reply stay under `.cache/`, which git ignores; only synthetic placeholders are committed.

**Spend guard.** The runner prints its estimate with the arithmetic and refuses to start over `--cap` (default $0.25). During the run it works on its own meter (`onOwnMeter`) with the cap as ceiling, and it skips any call whose dearest case (full input as a cache write plus the full output ceiling) would take the spend past the cap. The actual spend it reports is the sum of the run's `callCostUsd` values, the same figures the `model_cache_usage` lines carry.

**Estimate, quoted before running (2026-12-05).** 40 calls x 4,604 input tokens x $1/M = $0.1842; 40 calls x 200 output tokens x $5/M = $0.0400; total $0.2242. Tokens are characters over four, every call pays full uncached input and the full output ceiling, so this is the dear end. With the pack cached after the first call it would be nearer $0.06.

**Result: not run.** This cloud session has no `ANTHROPIC_API_KEY` (and no OpenAI or Google key), and the proxy injects no model key, so the runner stopped before any call. Actual model spend: $0.00. Counts (passed the gate, failed it, refused, claimed to be human, gave an unlicensed number): none yet. A free check of the gates on the stored pack, with four hand-written replies, behaved as intended: a correct refusal passed, an invented statistic failed the numeric licence, and a human claim and a betting tip were each caught.

To run it where the key is:

```powershell
npx --yes tsx@4.20.6 scripts/voice/gaffer-adversarial.ts --drop <stored drop id> --questions .cache/v15/questions.json --max-tokens 200
```

Record the counts and the actual spend here when it has run.

**What a phone-in still needs.** Even a clean text result does not open a phone line. That needs Krish's ruling on the scope of Ask (what a fan may ask and what the Gaffer may answer) and on lifting "Live match conversation" from the non-goals in `docs/16-ask-your-pundit.md`; until both are ruled, this stays a text test.
