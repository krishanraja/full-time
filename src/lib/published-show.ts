import { currentCoverageDate, londonDate } from "./london-date.ts";

export const MATCH_LIMIT = 8;
// Even a paused element can replay buffered audio without an HTTP request.
export const RELEASE_CHECK_MS = 60_000;

export function isValidDropId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

export function calendarDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T12:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** Each morning covers the previous London calendar day, including at a DST change. */
export function completedMatchDay(value: string, now = new Date()) {
  return calendarDay(value) && value <= currentCoverageDate(now);
}

export function hasReleasedAt(value: string | null, now: Date, coverageDay?: string) {
  return (
    typeof value === "string" &&
    calendarDay(value.slice(0, 10)) &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Date.parse(value) <= now.getTime() &&
    (coverageDay === undefined ||
      (completedMatchDay(coverageDay, now) && londonDate(new Date(value)) >= coverageDay))
  );
}

export type PublishedMedia = {
  published_at: string;
  audio_url: string;
  audio_duration_sec: number | null;
  audio_bytes: number | null;
};

function positive(value: number | null) {
  return value !== null && Number.isSafeInteger(value) && value > 0;
}

/** Metadata only. The independent show alarm samples the actual media. */
export function hasReleasedAudio(media: PublishedMedia, now = new Date(), coverageDay?: string) {
  if (
    !positive(media.audio_duration_sec) ||
    !positive(media.audio_bytes) ||
    !hasReleasedAt(media.published_at, now, coverageDay)
  )
    return false;
  return safePublishedUrl(media.audio_url);
}

export function safePublishedUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.trim() !== value) return false;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.port === "0") return false;
    if (url.protocol === "https:") return true;
    // The test bridge on loopback has no TLS. Never send a public listener
    // to a local HTTP service.
    const localApp =
      typeof window === "undefined"
        ? process.env.SUPABASE_URL?.startsWith("http://127.0.0.1:")
        : window.location.hostname === "127.0.0.1";
    return !!localApp && url.protocol === "http:" && url.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}
