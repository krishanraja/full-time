import type { QueryClient } from "@tanstack/react-query";
import type { PersonalityId } from "@/components/PersonalitySelector";
import { OPEN_VOICE_STYLES, VOICE_STYLE_STORAGE_KEY } from "./entitlement";

export type Account = { id: string; token: string } | null;
export type PunditPreference = {
  pundit: PersonalityId;
  warning?: "device" | "tab" | "read";
  sync?: "unset" | "saving" | "saved";
};

export function validPundit(value: unknown): PersonalityId | undefined {
  return OPEN_VOICE_STYLES.find((id) => id === value);
}

export const preferenceKey = (account: Account) =>
  ["pundit-preference", account?.id ?? "guest"] as const;

export function devicePundit() {
  try {
    return validPundit(window.localStorage.getItem(VOICE_STYLE_STORAGE_KEY));
  } catch {
    return undefined;
  }
}

function saveHere(pundit: PersonalityId) {
  try {
    window.localStorage.setItem(VOICE_STYLE_STORAGE_KEY, pundit);
    return devicePundit() === pundit;
  } catch {
    return false;
  }
}

const path = "/api/profile/pundit";
const credentials = (account: Account): Record<string, string> =>
  account ? { Authorization: `Bearer ${account.token}` } : {};

// A shared link is handled by the route. Opening Today or Settings never
// writes a device value or default over a choice made on another device.
export async function loadPreference(
  account: Account,
  openingDevice?: PersonalityId | null,
): Promise<PunditPreference> {
  const stored = devicePundit();
  if (!account && (stored || openingDevice !== undefined)) {
    return { pundit: stored ?? openingDevice ?? "zen" };
  }
  try {
    const response = await fetch(path, {
      method: "GET",
      headers: credentials(account),
      cache: "no-store",
      signal: AbortSignal.timeout(900),
    });
    if (!response.ok) throw new Error("Preference unavailable.");
    const { pundit, source } = await response.json();
    const saved = validPundit(pundit);
    if (account) {
      if (source === "account" && saved) return { pundit: saved, sync: "saved" };
      if ((source === "device" && saved) || (source === null && pundit === null))
        return { pundit: stored ?? saved ?? "zen", sync: "unset" };
      throw new Error("Unknown account preference.");
    }
    return { pundit: stored ?? saved ?? "zen" };
  } catch {
    return { pundit: stored ?? "zen", ...(account ? { warning: "read" } : {}) };
  }
}

// Mutations from both routes share the same cookie, so preserve user order
// even when a previous request is slow or its initiating page unmounted.
type SaveQueue = {
  tail: Promise<void>;
  byOwner: Map<string, Promise<void>>;
};
const saves = new WeakMap<QueryClient, SaveQueue>();
export function persistChoice(cache: QueryClient, account: Account, pundit: PersonalityId) {
  const key = preferenceKey(account);
  void cache.cancelQueries({ queryKey: key, exact: true });
  const local = saveHere(pundit);
  // An explicit pick also changes this device. Keep the signed-out view
  // consistent even if its previous choice is still fresh in memory.
  // Never copy a profile read or its private sync status into that view.
  if (account && local) {
    const device = preferenceKey(null);
    void cache.cancelQueries({ queryKey: device, exact: true });
    cache.setQueriesData<PunditPreference>({ queryKey: device, exact: true }, { pundit });
  }
  cache.setQueryData<PunditPreference>(key, account ? { pundit, sync: "saving" } : { pundit });
  const queue = saves.get(cache) ?? {
    tail: Promise.resolve(),
    byOwner: new Map<string, Promise<void>>(),
  };
  const owner = key[1];
  const save = async () => {
    let warning: PunditPreference["warning"];
    try {
      const response = await fetch(path, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...credentials(account) },
        body: JSON.stringify({ pundit }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) throw new Error("Save unavailable.");
      const result = await response.json();
      if (result.ok !== true || result.pundit !== pundit || (account && result.synced !== true))
        throw new Error("Save unconfirmed.");
    } catch {
      if (!local || devicePundit() !== pundit) warning = "tab";
      else if (account) warning = "device";
    }
    // A late reply for this account must not strand it in "saving"
    // just because another account has since changed the device pick.
    if (queue.byOwner.get(owner) !== task) return;
    queue.byOwner.delete(owner);
    if (!queue.byOwner.size) saves.delete(cache);
    if (account || warning)
      cache.setQueryData<PunditPreference>(key, (current) => {
        if (current?.pundit !== pundit) return current;
        return warning ? { pundit, warning } : { pundit, sync: "saved" };
      });
  };
  const task = queue.tail.then(save);
  queue.tail = task;
  queue.byOwner.set(owner, task);
  saves.set(cache, queue);
  return task;
}
