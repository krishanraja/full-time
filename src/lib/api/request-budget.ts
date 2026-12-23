/** Limit each network request to the time still available to its caller.
 * Check before scheduling waits, too. Never interpret an exhausted run as
 * an empty provider response. */
export class RunDeadline extends Error {
  constructor() {
    super("Ingest work deadline reached. Check confirmed writes before replay.");
  }
}

export function requestTimeout(deadline = Infinity, limitMs = 30_000): number {
  const available = deadline - Date.now();
  if (!(available > 0)) throw new RunDeadline();
  return Math.min(limitMs, available);
}
