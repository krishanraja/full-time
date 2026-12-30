import { seasonFinals } from "./ingest-validation";
import type { ProviderRefusal } from "./api-football.server";

/** Which missed days one nightly run reads again, and when it stops.
 *
 *  Match facts only. Nothing here starts a show: the scheduled show run asks
 *  for yesterday by date, and a day read here is always older than that. */

/** A full match day costs about 45 provider requests, so five days stay far
 *  inside a paid plan's 7,500 a day and inside one run's time. */
export const CATCH_UP_DAYS = 5;
/** No new day is started once catch-up has spent this many requests. */
export const CATCH_UP_CALLS = 250;
/** Left for tomorrow's schedule reads and a manual recovery. The free plan
 *  allows 100 a day, so catch-up never starts on it. */
export const DAILY_REQUEST_RESERVE = 500;
/** A day is not started without this much of the run's time left. */
const DAY_BUDGET_MS = 150_000;
/** A day read this often and still short goes behind every other missed day. */
const ATTEMPTS = 3;

export type CatchUpStop =
  | "plan_refused"
  | "daily_limit"
  | "account_refused"
  | "daily_reserve"
  | "nightly_calls"
  | "time"
  | "calendar_unreadable"
  | "records_unreadable"
  | "receipt_unconfirmed"
  | "content_held";

/** What a run set out to read and what came of it, in London days.
 *  `expected` is always `read + refused + empty`. */
export type IngestDays = {
  expected: number;
  /** Every final of the day is stored. */
  read: number;
  /** The day could not be read or stored whole. It is still missing. */
  refused: number;
  /** The provider answered and the day has no final. */
  empty: number;
  /** Match days still to read after this run. Null when it was not checked. */
  waiting: number | null;
  /** Days read three times or more and still short. A person should look. */
  stuck: string[];
  /** Days left alone because their show is out. Some of their facts are missing. */
  kept: string[];
  /** Why catch-up ended before its nightly number of days, if it did. */
  stopped: CatchUpStop | null;
};

export type DayResult = {
  ok: boolean;
  finished: number;
  held: number;
  ledgerConfirmed: boolean;
  expired: boolean;
};

export function countDay(days: IngestDays, day: Pick<DayResult, "ok" | "finished">) {
  days.expected += 1;
  if (!day.ok) days.refused += 1;
  else if (day.finished) days.read += 1;
  else days.empty += 1;
}

/** Match days before `before` with a final that is not stored whole, oldest
 *  first. Read from the provider's own calendar, so a day without a match is
 *  never asked for, and from the stored matches rather than old receipts, so a
 *  complete day is never read twice. */
export function missedDays(finals: Map<string, string[]>, stored: Set<string>, before: string) {
  return [...finals]
    .filter(([day, ids]) => day < before && ids.some((id) => !stored.has(id)))
    .map(([day]) => day)
    .sort();
}

/** Oldest first. A day that keeps failing must not hold the others back, so it
 *  waits behind them, and one such day is tried again each night. */
export function nightlyQueue(missed: string[], attempts: Array<{ day: string; at: string }>) {
  const tries = new Map<string, string[]>();
  for (const { day, at } of attempts) tries.set(day, [...(tries.get(day) ?? []), at]);
  const stuck = missed.filter((day) => (tries.get(day)?.length ?? 0) >= ATTEMPTS);
  const last = (day: string) => tries.get(day)!.sort().at(-1)!;
  const retry = [...stuck].sort((a, b) => last(a).localeCompare(last(b))).slice(0, 1);
  const fresh = missed.filter((day) => !stuck.includes(day));
  return { queue: [...fresh, ...retry].slice(0, CATCH_UP_DAYS), stuck };
}

export const REFUSED: Record<ProviderRefusal["kind"], CatchUpStop> = {
  plan: "plan_refused",
  quota: "daily_limit",
  account: "account_refused",
};

export async function catchUp(input: {
  days: IngestDays;
  season: number;
  before: string;
  deadline: number;
  provider: {
    get(path: string): Promise<unknown[]>;
    calls(): number;
    refusal(): ProviderRefusal | null;
    remainingToday(): number | null;
  };
  leagueId: number;
  storedMatches(): Promise<string[]>;
  /** Days whose show listeners can hear now. */
  publishedDays(): Promise<string[]>;
  attempts(days: string[]): Promise<Array<{ day: string; at: string }>>;
  readDay(day: string): Promise<DayResult>;
}) {
  const { days, provider, deadline } = input;
  const startedAt = provider.calls();
  const stopReason = (): CatchUpStop | null => {
    const refusal = provider.refusal();
    if (refusal) return REFUSED[refusal.kind];
    const left = provider.remainingToday();
    if (left !== null && left < DAILY_REQUEST_RESERVE) return "daily_reserve";
    if (provider.calls() - startedAt >= CATCH_UP_CALLS) return "nightly_calls";
    return deadline - Date.now() < DAY_BUDGET_MS ? "time" : null;
  };
  if ((days.stopped = stopReason())) return;

  const calendar = await provider.get(`/fixtures?league=${input.leagueId}&season=${input.season}`);
  const finals = seasonFinals(calendar, input.season);
  if (!finals) {
    days.stopped = stopReason() ?? "calendar_unreadable";
    return;
  }
  let missed: string[];
  let plan: ReturnType<typeof nightlyQueue>;
  try {
    missed = missedDays(finals, new Set(await input.storedMatches()), input.before);
    // Reading a match again withdraws its show if any stored detail differs,
    // even how a name is spelt. Filling a gap is never worth a show that is out.
    if (missed.length) {
      const published = new Set(await input.publishedDays());
      days.kept = missed.filter((day) => published.has(day));
      missed = missed.filter((day) => !published.has(day));
    }
    plan = nightlyQueue(missed, missed.length ? await input.attempts(missed) : []);
  } catch {
    days.stopped = "records_unreadable";
    return;
  }
  days.waiting = missed.length;
  days.stuck = plan.stuck;

  for (const day of plan.queue) {
    if ((days.stopped = stopReason())) return;
    const result = await input.readDay(day);
    countDay(days, result);
    if (result.ok) days.waiting -= 1;
    // Each of these needs a person, or makes the next day's answer unsafe.
    if (result.held) days.stopped = "content_held";
    else if (!result.ledgerConfirmed) days.stopped = "receipt_unconfirmed";
    else if (result.expired) days.stopped = "time";
    if (days.stopped) return;
  }
  // The last day may be the one that met the refusal.
  const refusal = provider.refusal();
  if (refusal) days.stopped = REFUSED[refusal.kind];
}
