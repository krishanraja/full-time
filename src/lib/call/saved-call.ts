/** The call a fan is part way through, kept on this device only.
 *
 *  A reply can take hours, so the recording has to outlive the page. It goes
 *  in the browser's own storage (IndexedDB), never to Full Time, and one press
 *  removes it. One call at a time. */
export type SavedCall = {
  version: 1;
  madeAt: number;
  me: string;
  names: [string, string, string];
  club: { id: string; name: string };
  words: string;
  voice: Blob;
  sent: boolean;
};

const DATABASE = "full-time-calls";
const STORE = "calls";
const KEY = "current";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Storage is busy in another tab."));
  });
}

async function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>) {
  const database = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const work = database.transaction(STORE, mode);
      const request = act(work.objectStore(STORE));
      // Written means committed, not merely accepted.
      work.oncomplete = () => resolve(request.result);
      work.onabort = work.onerror = () => reject(work.error ?? request.error);
    });
  } finally {
    database.close();
  }
}

export function isSavedCall(value: unknown): value is SavedCall {
  const call = value as SavedCall | undefined;
  return (
    call?.version === 1 &&
    typeof call.me === "string" &&
    typeof call.words === "string" &&
    Array.isArray(call.names) &&
    call.names.length === 3 &&
    call.names.every((name) => typeof name === "string") &&
    typeof call.club?.id === "string" &&
    typeof call.club.name === "string" &&
    call.voice instanceof Blob
  );
}

/** Null when there is none, or when this browser keeps no storage. */
export async function readCall(): Promise<SavedCall | null> {
  try {
    const value = await run<unknown>("readonly", (store) => store.get(KEY));
    return isSavedCall(value) ? value : null;
  } catch {
    return null;
  }
}

/** False when it could not be kept, so the page can say so. */
export async function keepCall(call: SavedCall): Promise<boolean> {
  try {
    await run("readwrite", (store) => store.put(call, KEY));
    return true;
  } catch {
    return false;
  }
}

export async function forgetCall(): Promise<boolean> {
  try {
    await run("readwrite", (store) => store.delete(KEY));
    return true;
  } catch {
    return false;
  }
}
