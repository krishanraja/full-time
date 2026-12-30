# 29 - Counting listeners who arrive from a shared link

- **Status:** Built and switched off. Nothing is stored, and no page asks for it.
- **Owner:** Product and growth
- **Purpose:** Say what the share count measures, what it would store, how it is turned on, and what is not built.
- **Last reviewed:** 2026-12-30

## What it answers

How many new listeners finished their first show within seven days of first arriving from a link a fan shared. The growth repository reads it as `attributed_new_completers`, one number a week. Its rules are in that repository's `MEASUREMENT.md`.

- The first visit is written once. A later shared link never changes it.
- The finish must be the player reaching the end of a published show. Previews do not count. A listener who skips to the end does count, so a finish is not proof the whole show was heard.
- Seven days is exact: one second later does not count.
- A listener counts in the London week of that finish, once ever.
- A valid share link outranks a tagged brand post. A link that is made up or altered counts as neither.

## Two locks

Both must be open before anything is sent or stored.

1. **The switch.** `VITE_SHARE_COUNTING_SINCE` is the first London day to count from. Blank is off. A week that began before that day is reported as missing, never as zero. If counting stops and starts again, set the new day. It is read when the site is built, so a change needs a new build.
2. **The listener's yes.** `src/lib/consent.ts` holds the answer on the listener's device. No answer means no. A later no removes the listener's id from the device and stops the counting. It does not delete the row already stored.

## What it would store

| Where | What |
| --- | --- |
| The listener's device | A random id, made only after a yes |
| `share_first_visits` | The id as a one-way hash, the time of the first visit, how they arrived, the post's name if it was a tagged post, and the time of the first finished show |
| `share_links` | The token and the sharer's id as one-way hashes, the show, the AI Pundit, what was shared, the app if known, and the time |

No name, email, network address or raw token is stored. The token is taken out of the page address before Google Analytics or PostHog loads. Listeners cannot read either table.

## Reading a week

`GET /api/internal/share-week?start=YYYY-MM-DD` with the `CRON_SECRET` bearer returns seven London days in the shape the growth repository accepts. The days must be over. Beside the new listeners it gives `shares_created`, the links made that week, and `sharing_listeners`, how many different listeners made them. Both are counts only: no listener is named.

## Before it is turned on

1. Counsel approves the consent wording, and says how long rows are kept and how a listener has theirs deleted. Neither is built.
2. The privacy page and [the legal record](./11-legal.md) say what is collected, in the same release.
3. Krish approves the live database change, `20261226190000_share_count.sql`.
4. Done on 30 December 2026: the **Share** button on Today calls `shareShowPath` (`src/lib/share-count.ts`), and sends a plain link while counting is off. The share buttons on the unlisted `/episode/:id` and `/receipts` pages send plain links that are never counted.
5. The switch is set to a Monday, and one real week is compared with the tables before anyone uses the number.

## Limits

- Someone who listened before counting began looks new the first time they are counted.
- The same person on two devices is two listeners. People who say no are not counted at all, so the number is a floor.
- An app that shares the page's own canonical address instead of the link it was given would drop the token.

## Checks

- `tests/share-count.local.sql` runs the growth repository's cases in a disposable database.
- `src/lib/share-count.test.ts` and `src/lib/api/share-count.test.ts` cover the switch, the listener's answer, robots and the weekly shape.
