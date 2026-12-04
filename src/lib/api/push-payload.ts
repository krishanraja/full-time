// The morning push payload, kept pure so its disclosure is testable without
// web-push, VAPID keys or a database.
//
// docs/05-content-safety.md, "User disclosure": a listener must be told that AI
// Pundits write the shows from checked match data, that the voices are
// synthetic, and that no copyrighted broadcast audio is used. The push is the
// first thing a subscriber sees of a new show, so it carries the same three
// facts as Settings, shorter but not softer. public/sw.js uses the same line
// for its fallback body; push-payload.test.ts keeps the two in step.

export const SYNTHETIC_VOICE_DISCLOSURE =
  "AI Pundits write every show from checked match data. The voices are synthetic; no broadcast audio is used.";

export interface MorningPushPayload {
  title: string;
  body: string;
  url: string;
}

export function morningPushPayload(count: number): MorningPushPayload {
  const matches = Math.max(1, Math.floor(count));
  const minutes = Math.max(1, Math.round(matches * 1.2));
  return {
    title: "Full Time",
    body: `Today's recaps are live. ${matches} match${matches === 1 ? "" : "es"}, about ${minutes} min total. ${SYNTHETIC_VOICE_DISCLOSURE}`,
    url: "/",
  };
}
