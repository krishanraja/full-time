type Result = { ok: boolean; latest: string; missed: string[] };
type Audio = { audio_url: string; drop_id: string; pundit_id: string; audio_bytes: number };
export function checkPublicAudio(variant: Audio, transport?: typeof fetch): Promise<void>;
export const MISSED_MATCH_DAYS: number;
export function datesAfter(latest: string, last: string): string[];
export function latestShowDate(today: unknown): string;
export function assess(input: { latest: string; finals: Array<{ date: string }> }): Result;
export function checkShow(input: {
  now?: Date;
  origin: string;
  probe?: (variant: Audio) => Promise<void>;
  req?: (url: string) => Promise<unknown>;
}): Promise<Result>;
export function report(result: Result): string;
