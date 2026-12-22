import type { Episode } from "@/data/mockEpisodes";
import { isPreviewAudio } from "./playback-evidence";

// Keep just one unfinished show on this device, with no account details.
const KEY = "ft-unfinished-edition";
export const RESUME_LIFETIME = 7 * 24 * 60 * 60 * 1000;
const listeners = new Set<() => void>();

function readProgress() {
  if (typeof window === "undefined") return null;
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
    if (!saved) return null;
    const age = Date.now() - saved.at;
    if (
      typeof saved.id === "string" &&
      Number.isSafeInteger(saved.at) &&
      age >= 0 &&
      age < RESUME_LIFETIME &&
      Number.isSafeInteger(saved.seconds) &&
      saved.seconds >= 5
    )
      return {
        id: saved.id as string,
        seconds: saved.seconds as number,
        expires: Number(saved.at) + RESUME_LIFETIME,
      };
    window.localStorage.removeItem(KEY);
  } catch {
    // Private browsing or a corrupt entry should always allow a fresh start.
  }
  return null;
}

export function resumePoint(ep: Episode | null) {
  if (!ep || ep.format !== "daily" || isPreviewAudio(ep.audioUrl)) return null;
  const saved = readProgress();
  return saved?.id === ep.id && saved.seconds < ep.durationSec - 5 ? saved : null;
}

export function resumeSeconds(ep: Episode | null) {
  return resumePoint(ep)?.seconds ?? 0;
}

/** Timers may be suspended for days. Recheck on wake, a restored page and
 * edits from another tab. A paused element can outlive its disk bookmark. */
export function watchProgress(refresh: () => void, pausedUntil?: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    clearTimeout(timer);
    const saved = readProgress();
    const next = Math.min(saved?.expires ?? Infinity, pausedUntil ?? Infinity);
    const delay = next - Date.now();
    if (Number.isFinite(delay) && delay > 0) timer = setTimeout(check, delay);
    refresh();
  };
  const elsewhere = (event: StorageEvent) => {
    if (!event.key || event.key === KEY) check();
  };
  listeners.add(check);
  window.addEventListener("pageshow", check);
  window.addEventListener("storage", elsewhere);
  document.addEventListener("visibilitychange", check);
  check();
  return () => {
    clearTimeout(timer);
    listeners.delete(check);
    window.removeEventListener("pageshow", check);
    window.removeEventListener("storage", elsewhere);
    document.removeEventListener("visibilitychange", check);
  };
}

export function saveProgress(ep: Episode, seconds: number) {
  if (ep.format !== "daily" || !Number.isFinite(seconds) || isPreviewAudio(ep.audioUrl)) return;
  try {
    const storage = window.localStorage;
    if (seconds >= 5 && seconds < ep.durationSec - 5) {
      storage.setItem(
        KEY,
        JSON.stringify({ id: ep.id, seconds: Math.floor(seconds), at: Date.now() }),
      );
    } else if (readProgress()?.id === ep.id) {
      storage.removeItem(KEY);
    } else return;
  } catch {
    // Storage is optional.
    return;
  }
  listeners.forEach((check) => check());
}
