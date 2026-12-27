# 01 - Brand system

- **Status:** Current
- **Owner:** Founder and design
- **Purpose:** Govern Full Time's visual language, AI Pundit identity, public voice, copy, and generated assets.
- **Last reviewed:** 2026-12-26

## Brand idea

Full Time is a playful AI football toy with serious facts underneath.

The surface feels simple, warm, quick, and slightly cheeky. The machine is visible and worth celebrating. Avoid the tone of a broadcast newsroom, betting terminal, analytics consultancy, or solemn product-marketing page.

The product has six AI Pundits. The shell stays calm enough for each one to feel different.

## Name and proposition

Use **Full Time**, two words and title case. The wordmark renders `FULL_TIME`; the underscore belongs to the mark.

Primary proposition:

> One real match. Six AI Pundits. Pick the brain you fancy.

Supporting explanation:

> Each AI Pundit makes a complete show from the same checked football facts.

Use **AI Pundit** everywhere a user can see or hear the term. Do not describe the product as a human podcast, a replacement pundit, or a voice skin.

## Voice

Primary copy should work for a ten-year-old:

- short, concrete words;
- one idea at a time;
- football language people already use;
- a warm joke where it helps;
- no technical performance language on the first layer;
- no fake certainty or fake excitement.

| Brand does                              | Brand avoids                                |
| --------------------------------------- | ------------------------------------------- |
| Says what the listener can do now       | Lists pipeline features                     |
| Makes AI the source of fun              | Apologizes for AI or hides it               |
| Keeps facts plain                       | Uses academic evidence language             |
| Names a wobble, miss, or limit honestly | Sounds grave or legalistic in normal states |
| Uses one clear action                   | Adds several competing CTAs                 |

Approved examples:

- “Pick your AI Pundit.”
- “Same match. Six complete shows.”
- “Counts everything. Trusts almost nothing.”
- “Show me why.”
- “Nothing ready just yet.”
- “First show is on the way.”
- “No match to cover today.”
- “Your old show is still here.”
- “What they said, what happened, and the bit they missed.”
- “The data shows what happened, but not always why.”

Avoid in primary UI: `calibration`, `Brier score`, `variance`, `harness`, `baseline`, `ledger`, `synthetic profile`, `probabilistic`, `atomic`, and `evidence pack`. Use those terms internally or define them behind optional detail.

Avoid marketing filler such as `game-changing`, `next-generation`, `must-listen`, `unmissable`, `unbiased`, `seamless`, `revolutionary`, and `AI-powered experience`.

## AI Pundit personality copy

| AI Pundit       | Short public line                             |
| --------------- | --------------------------------------------- |
| The Reporter    | Calm, clear, and first with the facts.        |
| The Gaffer      | Spots the choices that changed the game.      |
| The Numbers Guy | Counts everything. Trusts almost nothing.     |
| The Romantic    | Finds the bit that made football feel magic.  |
| The Doomer      | Sees the wobble before anyone else.           |
| The Wind-Up     | Starts arguments for fun. Football needs one. |

Longer settings copy may use each AI Pundit's strongest joke, but it must stay legible and avoid invented tactical certainty.

## Generated visual system

Ruling (Krish, 2026-10-02): adopt the premium synthesis. Ruling (Krish, 2026-12-25): this venture takes the look he approved from pictures ("The rest you can upgrade"): the club-colour split board. Three pieces of procedural art carry the product's imagery. All of them are deterministic and built in product code from the match and the drop ID, so a match always looks the same and the next match looks different. No image model, stock photo, or player likeness is involved.

- **AI Pundit covers** (`src/lib/pundit-cover.ts`, `PunditCover.tsx`): a screenprint-style cover per AI Pundit, on that AI Pundit's own paper colour, with a motif that reads the match. The Reporter's cover is a printed column, The Gaffer's a tactics board with one O per goal in the scoring club's ink, The Numbers Guy a bar grid, The Romantic woven threads, The Doomer a falling line, The Wind-Up a wave. On Today the chosen cover has a cream edge; one with no show for the match is dark.
- **The split board** (`src/lib/match-split.ts`, `MatchSplit.tsx`): the match as two flat halves, the home club's colour on the left and the away club's on the right, each club's name set large at the foot of its half in an ink that reads on that ground (contrast 6:1 or better). The home club always takes its first colour. The away club moves to its other colour only when the two grounds would be too alike to tell apart, so Arsenal against Liverpool shows Liverpool in teal. This is decoration, never a claim about which kit was worn. A club with no colours on file takes a warm cream or a warm grey. The same board is the band at the top of the full player and of a recap, and two small blocks in the pair's grounds mark each match in the archive and the receipts.
- **The match seal** (`src/lib/match-seal.ts`, `MatchSeal.tsx`): the engraved ring that holds the score, on a solid dark disc over the seam of the board. A guilloche weave, like a watch dial or a banknote, in the home club's colour on the left half and the away club's on the right, around a 90-minute track marked like a stopwatch. More goals make the weave finer. Both scores print in full cream, win or draw.

The floodlight behind the seal (2 October to 25 December 2026) is no longer drawn. `src/lib/match-atmosphere.ts` stays in the product because the growth engine's social kit copies and runs it.

Club colours live in `src/lib/club-colours.ts`; the rule that turns them into grounds and inks is `src/lib/match-split.ts`, tested over every pair of clubs. Lower or lift a colour's lightness in OKLCH and keep its hue and chroma, so claret stays claret and navy stays navy; HSL lightening turned them pink and periwinkle. On the board a crest sits straight on its club's ground. Three crests disappear on their own colour (Liverpool, Tottenham, Nott'm Forest) and keep a cream round plate; a crest that is missing or fails to load shows the club's initials on that plate, not an empty circle. On Teams every crest keeps the plate, and a club you follow fills its tile with its own ground.

Describe the covers as a **fresh generated look for each match**. Do not claim an image model produced them, that they represent a real person, or that every page view creates a new identity.

## Hero and line wrapping

Hero text must never leave a one-word orphan, hyphenate, or break a word unnaturally.

- Use balanced wrapping (`text-balance`) for dynamic titles.
- Keep titles within roughly 18 to 20 characters per line at mobile sizes.
- Use `hyphens: none` and normal overflow wrapping on display text.
- Test real title extremes at 320, 393, tablet, and desktop widths.
- Rewrite copy when CSS cannot produce a natural break.

The same rule applies to cards, drawer titles, navigation labels, and empty states. A clever line that wraps badly is not approved.

## Assets

Canonical assets live in `src/assets`:

- `full-time-mark.svg`: the mark, and its one master drawing;
- `full-time-mark-small.svg`: the same mark redrawn for 16 pixels, and used at that size only;
- `full-time-icon-and-favicon.png`: the mark as a 2000-pixel picture, generated from the master drawing;
- `full-time-mark-disc.png`: the mark on a solid umber disc, generated too, for coloured grounds;
- `full-time-wordmark.png` and `full-time-wordmark-trim.png`: the wordmark;
- `full-time-mark.png.asset.json` and `full-time-wordmark.png.asset.json`: old CDN pointers that no page uses. The first points at the retired mark.

Ruling (Krish, 2026-12-27): the mark is the side-eye football. It is a football seen square on to one pentagon, with a machine's half-shut eye glancing sideways inside the pentagon. It is an original drawing, and it replaces the robot ball with an aerial. The proportions are counted in seam widths: the ball's radius is 10 seams, the pentagon's 7 and the eye's 4.5. Never add a smile, horns, limbs or a wide-open eye.

Every favicon, app icon, the podcast cover and the social card is generated from these files by `scripts/generate-brand-images.mjs`, never hand-exported, and `src/lib/brand-assets.test.ts` checks each file is the size its declarations claim. The favicon (`favicon.svg`, `favicon.ico`, 16 and 32 pixel PNGs) is the mark on a rounded tile of the umber ground, because lime on a white tab disappears. `apple-touch-icon.png` and `icon-maskable-512.png` put the mark on the umber ground; `icon-192.png` and `icon-512.png` keep it transparent, because the header draws `/icon-192.png`. `og-card.png` is the 1200x630 Open Graph and X card: the mark, the wordmark, and "One real match. Six AI Pundits." in Ancizar Serif on the flat umber ground. `podcast-cover.png` is the mark over the wordmark on the umber ground, 2000 pixels square with no transparency, for the RSS cover. No PNG in `public/` or `src/assets` may carry hidden notes (an author, an account id, the tool or template it was made with): anyone can download these files, and the same test checks them.

The mark is lime (#6BFF46) on dark grounds. On a light ground it is umber (#1c1611), never lime, which is close to invisible there. On a coloured ground, such as an AI Pundit's paper or a club's colour, use the version on the umber disc, because lime alone glares there and the eye is lost.

Keep the mark at least 24 pixels square and the wordmark at least 16 pixels high. Beyond those two colours, do not recolor, stretch, outline, bevel, or animate the logo. Do not use league, broadcaster, player, or competition marks without recorded permission; name the Premier League in text, never with its logo.

Club crests are the one exception. Ruling (Krish, 2026-09-27): show club crests from the provider's public imagery, accepting the trademark exposure. They come from `teams.crest_url` through `src/components/ClubCrest.tsx`, sit beside the club's name on Today and Teams, and are never recolored, cropped, or used as Full Time's own mark. [`docs/11-legal.md`](11-legal.md) records the exposure.

## Color

[`src/styles.css`](../src/styles.css) is authoritative.

| Token           | Value                    | Job                                               |
| --------------- | ------------------------ | ------------------------------------------------- |
| `--ground`      | `#1c1611`                | Warm umber ground, flat: no gradient and no grain |
| `--ground-2`    | `#15110d`                | The tab bar                                       |
| `--raise`       | `#261f19`                | Sheets, and the board with no fixture (`--card`)  |
| `--ink`         | `#f1e9da`                | Cream: text, focus ring, play, pause and progress |
| `--ink-2`       | `#b9ac98`                | Secondary text and inactive bottom tabs           |
| `--ink-3`       | `#998c7a`                | Placeholder text                                  |
| `--pitch-line`  | `rgb(241 233 218 / 13%)` | Hairlines and dividers                            |
| `--seal-ground` | `#14100c`                | The seal's disc                                   |
| `--on-light`    | `#14100c`                | Ink on a light club ground                        |
| `--on-dark`     | `#fff7ea`                | Ink on a dark club ground                         |
| `--track`       | `#6b6156`                | The unplayed part of a progress track             |
| `--lime`        | `oklch(0.88 0.24 138)`   | The brand mark only                               |
| `--ember`       | `oklch(0.72 0.2 35)`     | Genuine urgent or breaking state only             |

Ruling (Krish, 2026-12-25): play, pause and progress are cream with an umber icon. This replaces the lime play button of 2 October 2026. Lime is the logo's green and stays on the brand mark alone: not on buttons, tabs, selection, progress or links. Colour beyond cream comes from the clubs and the AI Pundits' papers, never from the shell. Corners are square (`--radius` is 0); the only round shapes are the seal, a round crest and its plate.

## Typography and layout

Two faces, both self-hosted from the app's own origin through `@fontsource` under the SIL Open Font License 1.1, with the licences served at `/licenses/`:

- **Ancizar Serif** (variable, weight 760, upright only) for the score, club names, AI Pundit names, and headings. A sentence set in the serif, such as the claim in "Show me why", uses weight 560;
- **Schibsted Grotesk** for everything else: labels, status, times, and body copy, at weight 480.

There is no mono face and no italic in the product shell. Everything is sentence case: state labels read "Ready" and "Playing". Nothing is letter-spaced, and no text is under 14 pixels, except club names on Teams on a phone (12.5 to 14 pixels, by its width) and The Wind-Up's line on a 320 pixel phone (13.3). Body copy on Today is 17 pixels on a phone and 20 from 768 pixels. Links are underlined, 2 pixels.

Today has one dominant object: the split board with the seal that holds the score, edge to edge under the header, and the player under it. On a phone the covers, the AI Pundit and the player stack; from 960 pixels the covers sit on the left and the AI Pundit with the player on the right. Secondary explanation sits behind "Show me why". Avoid rows of marketing statistic cards above playback.

Use `surface`, `hairline`, `eyebrow`, and semantic tokens. Preserve 44-pixel touch targets, visible focus, pinch zoom, reduced motion, safe areas, and readable contrast.

## Motion

Motion explains state. Drawers and disclosures may use short transitions. Avoid hover scale, parallax, looping decoration, bouncing icons, and animated numbers.

## Share system

Share cards are generated at 1200 by 630. They may contain the Full Time mark, AI Pundit identity, one approved line or settled record, match identity, and coverage date. Shared links may preview the chosen AI Pundit but must not overwrite the recipient's saved choice.

Since 2026-12-25 the image stored with each published show (`src/lib/pundit/share-card.server.ts`) is the AI Pundit's own paper, flat, with white type: the AI Pundit's name in Ancizar Serif 700 at 88 pixels, the show's title at 62, its portable line in Schibsted Grotesk 500 at 36, and "Full Time" with the coverage date along the foot under a hairline. Lines break by measured width; a title runs to two lines and the portable line to three, and text cut short ends in three dots. A character neither face has is drawn as a visible box. Images stored for shows published before that date are not redrawn.

A link to one show (`/?drop=...&pundit=...`) previews that show: its page tags name the match, the score and the AI Pundit who made it, say the voice is synthetic, and point at a card drawn on request by `/cards/<drop>/<pundit>.png` (`src/lib/show-preview.ts`, `src/lib/api/show-card.server.ts`). The card exists only while the show is public. Every other visit to Today keeps the site's own tags. It is the same card, with the match as its title and the show's own title as the line under it. Cards are lettered from Ancizar Serif and Schibsted Grotesk font files stored in the code by `scripts/build-card-fonts.py`, because a server without fonts prints empty boxes; rerun it when either font package changes.

## Review checklist

- Says AI Pundit everywhere.
- Leads with what the listener can do.
- Feels playful and simple, not grave or over-engineered.
- Reads naturally at roughly a ten-year-old level.
- Uses a generated abstract identity, not a fake human likeness.
- Has no awkward wrap, orphan, clipped text, or horizontal overflow.
- Labels current, latest, archive, demo, settled, and pre-launch states honestly.
- Contains no living-pundit imitation, unlicensed marks, betting framing, or unsupported football claim.
