type Result = { ok: boolean; latest: string; missed: string[] };
export const MISSED_MATCH_DAYS: number;
export function datesAfter(latest: string, last: string): string[];
export function latestShowDate(today: unknown): string;
export function assess(input: { latest: string; finals: Array<{ date: string }> }): Result;
export function checkShow(input: {
  now?: Date;
  origin: string;
  req?: (url: string) => Promise<unknown>;
}): Promise<Result>;
export function report(result: Result): string;
