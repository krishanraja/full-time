import type { Episode } from "@/data/mockEpisodes";

// Keep just one unfinished show on this device, with no account details.
const KEY = "ft-unfinished-edition";
const WEEK = 7 * 24 * 60 * 60 * 1000;

export function resumeSeconds(ep: Episode | null) {
  if (!ep || ep.format !== "daily" || typeof window === "undefined") return 0;
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
    if (saved && Date.now() - saved.at >= WEEK) {
      window.localStorage.removeItem(KEY);
      return 0;
    }
    if (
      saved?.id === ep.id &&
      Number.isInteger(saved.seconds) &&
      saved.seconds >= 5 &&
      saved.seconds < ep.durationSec - 5 &&
      Date.now() - saved.at >= 0 &&
      Date.now() - saved.at < WEEK
    )
      return saved.seconds as number;
  } catch {
    // Private browsing or a corrupt entry should always allow a fresh start.
  }
  return 0;
}

export function saveProgress(ep: Episode, seconds: number) {
  if (ep.format !== "daily" || !Number.isFinite(seconds)) return;
  try {
    const storage = window.localStorage;
    if (seconds >= 5 && seconds < ep.durationSec - 5) {
      storage.setItem(
        KEY,
        JSON.stringify({ id: ep.id, seconds: Math.floor(seconds), at: Date.now() }),
      );
    } else if (JSON.parse(storage.getItem(KEY) ?? "null")?.id === ep.id) {
      storage.removeItem(KEY);
    }
  } catch {
    // Storage is optional.
  }
}
