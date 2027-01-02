# 09 - Growth and measurement

- **Status:** Current
- **Owner:** Product and growth
- **Purpose:** Define the product metrics, event taxonomy, growth loops, and experiment rules.
- **Last reviewed:** 2026-12-26

## Measurement principle

Measure the listener behavior Full Time exists to create: choosing an AI Pundit, starting real audio, finishing a useful argument, comparing another edition, and returning for another approved show.

Do not optimize opens, page views, or outrage in isolation.

## Metrics by stage

### Pre-launch quality

| Metric                                              | Release threshold or use          |
| --------------------------------------------------- | --------------------------------- |
| Hard-gate pass                                      | 100%                              |
| Median per qualitative dimension                    | At least 4/5, humour at least 3/5 |
| Blind persona identification                        | At least 80%                      |
| Preference over current and generic baselines       | At least 70%                      |
| Casual-fan main-claim comprehension                 | At least 80%                      |
| Audio authority, naturalness, timing, listenability | Mean at least 4/5                 |
| Proper-name pronunciation                           | At least 99% verified             |
| Complete rehearsals                                 | Seven consecutive on-time days    |

### Pilot beta

The [pilot release bar](./22-vision-and-beta.md) is evaluated on pilot testers. A tester recruited by a post carries that post's own campaign tag, not `beta`, so a reading of `beta` alone misses them. Confirm `utm_source=beta` attribution before inviting anyone. A completion uses `listen_completed`. A subsequent start uses `play_started`. For a second AI Pundit require two distinct `punditId` values heard on the same `dropId` by that tester. The player also signals an immediate switch with `pundit_switch_committed` and `verified=true`. Ignore earlier switch events without that marker. They could mean a silent preload or a different match. Exclude missing identity, previews and repeats. A device event cannot establish an individual across sessions. Keep this analysis separate from the signed-in weekly measure below. Feedback replies remain a manual count.

### Public product

Primary metric: **completed approved AI Pundit shows per weekly active listener**, segmented by AI Pundit, coverage date, and current-versus-latest state.

Supporting metrics:

- day-7 and day-28 listener retention;
- completion rate and median listening time;
- pundit selection and switching rate;
- AI Pundit picker open, attempted switch, committed switch, and switch failure rate;
- Show me why open rate and proof-card completion;
- settled-record entry and return rate when records exist;
- share rate by portable line, prediction, and correction;
- push opt-in and delivery success;
- playback error rate;
- percentage of listeners who can identify their chosen persona.

Guardrails: factual incidents, quarantine rate, unsupported-claim escapes, audio failures, complaints, deletion requests, and accessibility defects.

## Implemented analytics events

All calls pass through `src/lib/analytics.ts`. Without a yes on the consent banner the helper drops the event: it is not queued and not sent later. After a yes it queues briefly while PostHog loads and stops after 30 seconds. It does nothing on the server and never breaks playback.

| Event                     | Properties                           | Source                   | Decision it supports               |
| ------------------------- | ------------------------------------ | ------------------------ | ---------------------------------- |
| `play_intent`             | `{ id }`                             | `player-store.ts`        | User tried to start an item        |
| `play_started` | `id` and when known `dropId`, `punditId` | Unmuted playback began or the new source advanced after unmuting | Listen start, independent of buffering |
| `listen_completed` | `id`, `fullPlayback` | Media element reached `ended` | End of the item and evidence of a full pass |
| `playback_error`          | `{ id, message }`                    | media failure            | Reliability and asset diagnosis    |
| `pundit_switch_committed` | `id`, `dropId`, `punditId`, `previousPunditId`, `autoplay`, `verified` | Both voices started on one match | Confirmed same-match change in this tab |
| `push_opt_in`             | none                                 | `push-client.ts`         | Notification conversion            |
| `follow`                  | `{ entity_type, entity_id, action }` | `follow-store.ts`        | Follow/unfollow engagement         |
| `waitlist_join`           | `{ source }`                         | `waitlist.tsx`           | Launch-note source attribution     |
| `call_sample_played` | none | `CallScreen.tsx` | Somebody tried You're on |
| `call_made` | `{ video }` | `CallScreen.tsx` | A call reached its end, and the kind of video made |
| `call_sent` | none | `CallScreen.tsx` | The share sheet or the download finished |
| `call_result_opened` | `{ checked }` | `CallScreen.tsx` | A mate answered. Divide by `call_sent` to see whether calls get answered |
| `call_result_sent` | none | `CallScreen.tsx` | A finished call was passed on |
| `signin_gate_shown`       | `{ surface }`                        | gated surfaces           | Auth friction                      |
| `name_a_game`             | `{ generated }`                      | `archive.tsx`            | Legacy archive demand and failures |

The pilot still counts an end with `listen_completed`. Seeking to the end can trigger it. Report the subset with `fullPlayback=true` alongside that total before interpreting a finish as consumption. This requires the first end on that element, one played range spanning the track within a quarter second of each edge and no observed jump, muted section or zero volume. A pause can qualify. A bookmark start, unreadable ranges or a replay on the same element can leave a real listen unconfirmed. Older events lack the field. Neither measure can show whether a person heard the speaker or paid attention.

A missing file cannot complete. Blob, data and fixture audio produce no player events, receipts or saved places. Testing an actual HTTP track still requires an isolated analytics sink.

## Event rules

- Add an event only when it changes a decision.
- Use stable snake-case names and documented properties.
- Do not send script text, questions, emails, tokens, provider errors containing secrets, or sensitive profile data.
- Distinguish intent, start, completion, and failure.
- Record pundit, surface, and coverage date when the product contract needs attribution.
- Update this table in the same change as event code.

## Growth loops

### AI Pundit comparison

Put two complete readings of one match beside each other. The social question is which AI Pundit saw it best, not which synthetic voice sounded most human.

### Claim to proof

Turn one playful judgment into a card that shows the checked fact and the limit. The card should teach something before it asks for a click.

### Prediction to settled record

Publish a falsifiable claim before kickoff, then send users back to a plain settlement. This loop compounds authority because wrong calls remain visible.

### Portable insight

Turn one approved concept or line into a share card linked to its evidence and full edition. The share should teach something even if the recipient never installs the app.

### Morning habit

Once daily reliability is proven, use opt-in push at the listener's relevant morning. Never trigger the browser permission prompt on first contact.

### Reporter feed to web

Podcast directories carry the Reporter. The close and description route listeners to the web for other minds, receipts, and comparison.

## Experiment policy

1. State the decision the experiment will inform.
2. Pre-register primary metric, guardrails, audience, duration, and stopping rule.
3. Change one material variable at a time.
4. Require at least seven days and a sample sized for the expected effect; do not treat `1,000 users` as universally sufficient.
5. Segment by new/returning listener, pundit, source, device, and coverage quality where relevant.
6. Record negative and inconclusive results.
7. Stop an experiment immediately if factual, safety, accessibility, privacy, or billing guardrails fail.

Never test removal of AI disclosure, weaker evidence gates, hidden wrong receipts, unsupported urgency, dark-pattern consent, or payment before legal approval.

## Weekly returning listeners

The documented Control Center measure counts distinct signed-in users who
listened on two or more UTC dates in the last seven days. A daily edition
uses a published pundit variant ID. The older episode foreign key remains
for archive clips. A zero-row read recorded on 22 December found `variant_id`.
The client also probes for `started_on`. The database checks that
the observed UTC start day matches the server date. A late or timed-out
request can lose a measurement. It cannot create a new day of activity.
Deploy the [reviewed schema](./04-data-model.md) first and reload the page.
Older clients may omit the day. Verify a fresh signed-in readback before
trusting the count. Prior listens cannot be reconstructed. Guest activity
remains outside the signed-in measure.

The browser records a real media `playing` event or a successful autoplay
switch, never a preload or a play request. The database accepts one daily
receipt per edition and account per UTC day. Completions still use the
separate `listen_completed` event. A database failure leaves playback intact.
A single unfinished show can resume on the same browser for seven days.
Its marker expires on read and clears when playback ends.

For an independent check, use the [aggregate query](../scripts/check-returning-listeners.sql)
only with read-only authorisation and an existing operator role that can read
all listens and confirm account status. Never grant extra access to run it.

```sh
psql -XqAt -f scripts/check-returning-listeners.sql
```

The window ends at the database reading and extends back 168 hours.
Two voices on one UTC date count as a single day. `returning` includes both
archive and daily receipts. The current player writes signed-in receipts
only for daily editions. Existing archive receipts can contribute to the
aggregate. A new archive playback event alone does not create a signed-in
database receipt. `dailyReturning` helps isolate the daily show.
`excludedReturning` counts distinct non-null IDs with plays on two or more UTC
dates in the same window where the account is anonymous, missing or of unknown
status. Use it to check differences with ID-only readers. Keep it out of the
returning listener total.
Both count only accounts currently marked non-anonymous. Historical account
conversions and older client timestamps can limit interpretation. Presence
of a user ID alone cannot establish a signed-in listen. Future timestamps
and unknown accounts are excluded.

Compare like-for-like windows with the existing reader. Record discrepancies
for the owner before drawing conclusions. This check does not change the
Control Center reader, the North Star or the separate beta measure of whether
a tester who finishes a show starts another within seven days.

On staging, verify two signed-in starts on the same edition and day produce
one receipt. Recheck the next UTC day for a second row and one returning fan.
Check a guest, an unpublished edition, a failed audio load and a cross-user
insert all leave that count unchanged. In development open
`/?fixture=today`, listen for six seconds, pause, reload and resume. The
synthetic clip must never create a database receipt.

To roll back, restore the prior client and keep the additive schema and
existing receipts. A schema rollback requires preserving daily rows before
reinstating the old non-null episode requirement.
