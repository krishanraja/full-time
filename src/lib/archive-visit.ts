import type { MouseEvent } from "react";

declare module "@tanstack/react-router" {
  interface HistoryState {
    fromArchive?: boolean;
  }
}

// Keep modified clicks native. Only a same-tab visit can restore
// the signed-in search and focus on the selected recording.
export function opensInPlace(event: MouseEvent<HTMLAnchorElement>) {
  return (
    event.button === 0 &&
    !event.defaultPrevented &&
    !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
  );
}

// Search only filters the local list. Keep one visit per browser tab.
// Do not put a listener's query in the URL, analytics or server request.
const key = "ft-archive-visit";

export type ArchiveVisit = {
  filter: string;
  episode?: string;
};

export function forgetArchiveVisit() {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Search still works with blocked storage.
  }
}

export function readArchiveVisit(owner: string, entry?: string): ArchiveVisit {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (
      entry &&
      saved?.entry === entry &&
      saved.owner === owner &&
      typeof saved.filter === "string" &&
      (saved.episode === undefined || typeof saved.episode === "string")
    ) {
      return { filter: saved.filter, episode: saved.episode };
    }
  } catch {
    // No retained search is needed to open the archive.
  }
  return { filter: "" };
}

export function rememberArchiveVisit(
  owner: string,
  entry: string | undefined,
  visit: ArchiveVisit,
) {
  if (!entry || (!visit.filter && !visit.episode)) return forgetArchiveVisit();
  try {
    sessionStorage.setItem(key, JSON.stringify({ owner, entry, ...visit }));
  } catch {
    forgetArchiveVisit();
  }
}
