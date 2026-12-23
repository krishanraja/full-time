import type { QueryClient } from "@tanstack/react-query";

const STORAGE_KEY = "full-time:follows";
type Owner = string | null;
export const followKey = (owner: Owner) => ["follows", owner ?? "guest"] as const;

export type FollowChange = { id: string; following: boolean };
export type FollowCommit = (change: FollowChange) => Promise<FollowChange>;
export type FollowList = {
  ids: string[];
  pending: Record<string, boolean | undefined>;
  failed: Record<string, boolean | undefined>;
  tabOnly?: boolean;
};

export function initialClubs(ids: string[]): FollowList {
  return { ids: [...new Set(ids)], pending: {}, failed: {} };
}

// This key predates account sync. Preserve legacy and non-league ids, even
// when the current Teams screen has no way to display them.
export function deviceClubs(): FollowList {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return initialClubs([]);
    const ids: unknown = JSON.parse(raw);
    if (Array.isArray(ids) && ids.every((id) => typeof id === "string")) return initialClubs(ids);
  } catch {
    // Private modes and corrupt data both call for a non-destructive fallback.
  }
  return { ...initialClubs([]), tabOnly: true };
}

function withChoice(ids: string[], { id, following }: FollowChange) {
  if (following) return ids.includes(id) ? ids : [...ids, id];
  return ids.filter((value) => value !== id);
}

function saveDevice(previous: FollowList, change: FollowChange): FollowList {
  const latest = previous.tabOnly ? previous : deviceClubs();
  const ids = withChoice(latest.tabOnly ? previous.ids : latest.ids, change);
  const next = initialClubs(ids);
  if (!latest.tabOnly) {
    try {
      const value = JSON.stringify(ids);
      window.localStorage.setItem(STORAGE_KEY, value);
      if (window.localStorage.getItem(STORAGE_KEY) === value) return next;
    } catch {
      // Keep the change for this tab, without calling it a durable save.
    }
  }
  return { ...next, tabOnly: true };
}

// The cache outlives the screen. Scope each reply to its account and club,
// so navigation, two taps or another save cannot invert an earlier choice.
export async function saveClub(
  cache: QueryClient,
  owner: Owner,
  change: FollowChange,
  commit: FollowCommit,
) {
  const key = followKey(owner);
  const { id, following } = change;
  const before = cache.getQueryData<FollowList>(key);
  if (!before || before.pending[id] !== undefined) return;
  if (!owner) {
    cache.setQueryData(key, saveDevice(before, change));
    return;
  }
  const failed = { ...before.failed };
  delete failed[id];
  cache.setQueryData<FollowList>(key, {
    ids: withChoice(before.ids, change),
    pending: { ...before.pending, [id]: following },
    failed,
  });
  let confirmed = false;
  try {
    const result = await commit(change);
    confirmed = result.id === id && result.following === following;
  } catch {
    // A lost reply may follow a committed write. Retry the same desired state.
  }
  cache.setQueryData<FollowList>(key, (current) => {
    if (current?.pending[id] !== following) return current;
    const pending = { ...current.pending };
    delete pending[id];
    if (confirmed) return { ...current, pending };
    return {
      ids: withChoice(current.ids, { id, following: before.ids.includes(id) }),
      pending,
      failed: { ...current.failed, [id]: following },
    };
  });
}
