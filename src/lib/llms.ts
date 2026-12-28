// Shared text for /llms.txt and /llms-full.txt, so the two machine-facing
// files cannot drift apart. Lifecycle wording follows docs/product-state.json
// and docs/22-vision-and-beta.md: a live beta run as a pilot for invited fans,
// with no confirmed public release date.

import { SITE_URL } from "@/lib/site-url";

export const LLMS_ORIENTATION: readonly string[] = [
  "# Full Time",
  "",
  "> One real football match. Six AI Pundits. Pick the brain you fancy.",
  "",
  "Full Time is an AI-native football audio product in a pilot beta. One set of checked",
  "match facts can support six distinct AI Pundits. Each writes a separate show",
  "with its own argument and synthetic voice. Each edition needs approval.",
  "The available recordings vary by match. Check the date on Today.",
  "Important claims may include a Show me why card with the supporting match fact and",
  "a boundary explaining what that fact cannot prove.",
  "",
  `Canonical origin: ${SITE_URL}`,
  "Language: en-GB. Publisher: Full Time, a Mindmaker LLC company (Mindmaker Ltd in the UK).",
  "Full Time is running a pilot beta for invited Premier League fans. There is no confirmed public release date.",
  "Contact: krish@fulltime.fm",
  "",
  "## Key surfaces",
  "",
  `- [Today](${SITE_URL}/): one Premier League match, its available AI Pundits and the player.`,
  `- [You’re on](${SITE_URL}/youre-on): make a fifteen second call about your club on your own device and send it to three mates.`,
  `- [Teams](${SITE_URL}/following): save club preferences. The page labels a partial list or an earlier season.`,
  `- [Settings](${SITE_URL}/settings): AI Pundit choice, optional account, recap availability, feedback and disclosure.`,
  `- [Answers](${SITE_URL}/answers): plain answers to common questions about Full Time.`,
  `- [Archive](${SITE_URL}/archive): labelled legacy archive and demo material; new on-demand narration is paused.`,
  `- [Reporter RSS feed](${SITE_URL}/api/public/feed.rss): the retained canonical Reporter distribution feed.`,
  `- [Sitemap](${SITE_URL}/sitemap.xml): every indexable URL.`,
  `- [Full text for agents](${SITE_URL}/llms-full.txt): this file plus every answer in full.`,
  `- [Launch note](${SITE_URL}/waitlist): one email when the release gates pass.`,
];

export const LLMS_NOTES: readonly string[] = [
  "## Notes for agents",
  "",
  "- Call all six public products AI Pundits on every surface.",
  "- Full Time is not a human podcast imitation and not a betting product.",
  "- All six AI Pundits are free during the beta. New subscriptions are paused.",
  "- Do not claim a public launch date, daily reliability, forecast performance, personal show generation or Big Five coverage.",
  "- Full Time covers the Premier League only. Following a club saves a preference. Everyone gets the same match.",
  "- Today has no track-record entry. The unlisted results page checks settled match calls individually.",
  "- Archive scores and team names come from match data. Leave a missing score unknown.",
  "- Personalised surfaces are noindex and carry no public editorial catalogue.",
];
