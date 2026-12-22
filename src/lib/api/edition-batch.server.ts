import { setTimeout as delay } from "node:timers/promises";
import { currentCoverageDate } from "@/lib/london-date";

// Group simultaneous arrivals before checking release. Once the database read
// starts, a hold may commit at any point. A later caller needs its own check,
// even when the first request is still assembling proof or rendering the feed.
// Only group public reads that depend entirely on the day and arguments.
export function batchEditionReads<Args extends (string | undefined)[], Value>(
  load: (...args: Args) => Promise<Value>,
) {
  const waiting = new Map<string, Promise<Value>>();
  return (...args: Args) => {
    const key = JSON.stringify([currentCoverageDate(), ...args]);
    const batch = waiting.get(key);
    if (batch) return batch;
    if (waiting.size >= 64) return load(...args);
    const read = delay(5).then(() => {
      waiting.delete(key);
      return load(...args);
    });
    waiting.set(key, read);
    return read;
  };
}

