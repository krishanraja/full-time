# Spoken production and listening standard

Status: full Reporter B take approved by Krish on 22 October 2026. Publication has separate asset, database and live playback verification.

Ruling (Krish, 2026-10-22): Reporter audition B is closer. Use its pace and delivery for the full edition, with more natural and opinionated writing. Quote cost before generation. Apply the learning to full-time and growth-fulltime.

## What passes

The show sounds like a person making an interesting football argument to one listener. Contractions, ordinary football language, varied sentence lengths and earned slang belong. A clear opinion needs a specific reason. A qualification belongs beside the claim it changes, once. Repeated methodology explanations and forced catchphrases fail the writing review.

Ruling (Krish, 2026-10-26, solo-script feedback): a concise factual review can
still fail because it reads like stiff written prose and requires exceptional
intonation to deliver. Draft for first hearing: ordinary spoken phrasing, one
thought at a time, clear referents and a conversational progression. The core
meaning must survive a plain delivery without emphasis tags. Shortening essay
sentences, adding filler or asking the narrator to supply more expression is
not sufficient. Local candidate release `product-personas-2026-10-26.3` now
carries this criterion in shared version `1.1.0`, with anonymised contrast
examples and a clarity-review instruction. The writer and reviewer consume
the same pinned source. It was merged to `main` on 27 October 2026 (`ce10e52`)
and is not proven effective by a fresh recording; the one paid script on it was
refused ([`26-alpha-readiness-handoff.md`](./26-alpha-readiness-handoff.md)).

The same candidate aligns new alpha reviews to 120-180 seconds for every pundit.
Drafting budgets are 330-450 words, or 420-500 for the faster calibrated Reporter.
Actual duration and the existing speaking-rate checks both have to pass; never
race, pad or insert dead air to satisfy the limits. Human review must cover the
complete recording. Earned humour serves analysis, with no joke-count quota.
Approved historical recordings remain unchanged; their approval does not certify
a fresh alpha narration.

Owner readback, 26 October 2026: Krish judged the second solo-script draft
"much better" and explicitly requested that the improvement be retained for
future work. The private current pointer
`_corpus/personality-system/solo-review-current.json` links the accepted writing
example, rejected predecessor, exact hashes and feedback comparison. Reuse
this pair when assessing spoken writing; it is a disclosed regression example,
not an untouched evaluation case. This accepts the writing improvement only;
no recording or deployed prompt change is approved by that verdict.

Facts, numbers, names, scope and source disagreements still pass their existing checks. Expressive language cannot invent tactics, intent, eyewitness detail or season outcomes. The fixed alias Spurs is licensed only when Tottenham is a participating club in the evidence pack.

`src/lib/pundit/spoken-style.ts` is the executable writing brief used by the generator. Reporter spec version 2 carries the revised persona. The clarity judge also assesses prose as speech. The Reporter measured rate range is 165 to 210 words per minute; the working centre is near 192, the selected audition's approximate rate. The lower limit was 175 until 28 December 2026. The first two shows written as stories were read at 168 and 169, and Krish asked for the product to go live after seeing that choice. He had not yet said how that pace sounds to him. Names and numbers must remain clear. Other personas retain their existing audio gates until their auditions establish their own ranges.

The Reporter reference uses the audition's contemporary conversational voice, speech model and placed delivery directions. The existing production narrator does not yet reproduce that reference: its configured voice and model ladder must be explicitly aligned and verified before future automated runs can claim to reproduce B. The approved remake imports the exact existing ElevenLabs v4 / Joe recording and never re-narrates it during publication. Never silently fall back to a slower model or voice and call it the approved performance.

A loudness-range measurement is a warning signal, not an intonation or enjoyment detector. Automated editorial and audio success does not imply human listening approval. Record those outcomes separately. Listen to the entire candidate before selecting growth excerpts.

Ruling (Krish, 2026-12-28): the Reporter's voice passes, but the 19 October show is hard to enjoy and to follow, and does not take the listener on a journey. A first story rewrite, read on `eleven_v3` with no directions, was "so monotonous". A second, read by the same voice on `eleven_v4` with a direction on each part, held him to the end ("It held me").

Measured with one script on all three: pitch range (10th to 90th percentile) 13.0 semitones for the approved October recording, 5.0 for the rejected sample and 13.9 for the accepted one. This is a warning signal for a flat read, not a measure of enjoyment.

Reporter profile `1.3.0` carries the lesson: one story, one question, one thread, few numbers and a payoff, read only on `eleven_v4`. ElevenLabs serves that model from its text-to-dialogue endpoint, not the text-to-speech one. The accepted sample was written by hand. Ruling (Krish, 2026-12-28): "quality is more important than length, within limits". The Reporter's limits are therefore one to three minutes and 220 to 500 words, and the writer stops when the story is told. This replaces the two-to-three-minute rule for the Reporter only. The accepted sample passes all eleven free script checks under it. Its one paid review on 28 December (14 judge calls, $0.30) passed ten of twelve checks, story and clarity included. It failed on fact: the script said Coventry's shots kept missing, but four were blocked. It has not been through the paid reviewers, and the nightly writer has not yet produced a show this way.

## Six distinct performances

The executable owner is now the versioned product [personality registry](./25-personality-system.md). Writer, judges, performance and narration read its selected profile. Growth imports a pinned product core and keeps ad-only exaggeration and dialogue scoped to the creative. This does not turn any pending audition into a listening approval.

| AI Pundit   | Argument and delivery                                                                         | Next proof                                                                        |
| ----------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Reporter    | Brisk, animated, opinionated, wry confidence; clear contrast rather than recital              | Full-length B remake approved by Krish on 22 October; retain that exact recording |
| Gaffer      | Clipped and candid; a defensible call on recorded decisions, occasional incredulity           | Short audition on a decision with sufficient evidence                             |
| Numbers Guy | Curious and animated; explain the surprising implication, slow locally for a difficult number | Short audition that makes a numerical contrast easy to follow                     |
| Romantic    | Emotional rise and fall; earn the feeling through recorded moments, avoid constant poetry     | Short audition with a genuine turning point                                       |
| Doomer      | Conversational deadpan; precise timing and a concrete failure mode, never sluggish recital    | Short audition; flat affect can be intentional and must be judged as character    |
| Wind-Up     | Gleeful and teasing; a specific contradiction, punchline, then supporting fact                | Short audition with a sting that survives without shouting                        |

Do not give every persona the Reporter's speed or argument. The other five were auditioned and heard on 26 October 2026; casting was accepted and the performances were not ([`25-personality-system.md`](./25-personality-system.md#owner-feedback-after-the-five-auditions-26-october-2026)). Each still needs an accepted performance before full episodes. Existing locked fictional growth treatments have their own dialogue and casting approvals; this standard does not rewrite them or turn fictional comedy into product evidence.

## Bounded production sequence

1. Freeze a full script and performance text against the existing sealed match evidence. Run deterministic gates first, with no model calls.
2. Quote exact narration request characters, model-review scope, price estimate, maximum takes and stop condition. Approval for an audition is not a new full-show budget.
3. Review the changed script once against the editorial standards. If it fails, stop before narration and show the failure. No automatic writer or claim-laboratory run.
4. Narrate once with the selected reference voice/model/directions; verify the actual transcript, numbers, names, duration, loudness and clipping. Stop on failure, with no unapproved retry.
5. Present the full audio for human listening. Keep the current published edition recoverable. Publishing/replacing a live edition requires the exact approved operation and a persisted readback.
6. Only then hand growth the exact published transcript, audio version and timing. Growth reuses the audio and cannot advertise a stronger performance than the linked edition delivers.

## Scope of the candidate

No new model or narration call is authorised by this document. Other-pundit generation, marketing spend, video generation, publication and release decisions require their own existing approval path. This candidate changes neither the North Star nor the growth release, channel, consent and minimum-four-pundit rail gates.

## Importing an approved recording

The manual workflow has a separate recording job that receives no writer, judge or narration credentials. It checks the frozen script and original audio hashes, masters loudness without changing words or pace, uploads content-addressed assets and checks their stored bytes. It stages assets only. Published variants remain immutable to normal app operations. An explicitly approved replacement needs an atomic database transaction with an exact old-asset lease, preserved backup and restoration of the immutability trigger before commit. Existing deep links and unrelated pundits must remain intact.
