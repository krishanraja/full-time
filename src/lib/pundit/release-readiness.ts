import { addCalendarDays, londonLocalTime } from "../london-date";
import { spokenDurationRange } from "./spoken-length";
import type { PunditId } from "./types";

/** Reviews store whole seconds; count only a whole current-format recording,
 * never a short excerpt of a longer show. Historical reviews stay stored. */
export function isFullAlphaAudioReview(
  sampleSeconds: number,
  variant?: { pundit_id: PunditId; audio_duration_sec: number | null },
) {
  if (!variant || variant.audio_duration_sec === null) return false;
  const duration = variant.audio_duration_sec;
  const range = spokenDurationRange(variant.pundit_id);
  return (
    Number.isFinite(duration) &&
    Number.isFinite(sampleSeconds) &&
    duration >= range.min &&
    duration <= range.max &&
    sampleSeconds >= Math.ceil(duration)
  );
}

export type ReleaseGate = {
  name: string;
  passed: boolean;
  metric: number | string | boolean;
  required: number | string | boolean;
  detail: string;
};

export function median(values: readonly number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function percentage(values: readonly boolean[]) {
  return values.length ? values.filter(Boolean).length / values.length : 0;
}

function calendarDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && addCalendarDays(value, 0) === value;
}

export function areConsecutiveDates(values: readonly string[]) {
  const ordered = [...values].sort();
  return (
    ordered.length > 0 &&
    ordered.every(
      (value, i) =>
        calendarDate(value) && (i === 0 || addCalendarDays(ordered[i - 1], 1) === value),
    )
  );
}

export type RehearsalReceipt = {
  coverage_date: string;
  successful_variants: number;
  passed: boolean;
  deadline_at: string | null;
  completed_at: string | null;
};

export function onTimeRehearsal(run: RehearsalReceipt, now: number) {
  if (
    !run.passed ||
    run.successful_variants !== 6 ||
    !calendarDate(run.coverage_date) ||
    !run.deadline_at ||
    !run.completed_at
  )
    return false;
  const completed = Date.parse(run.completed_at);
  const morning = addCalendarDays(run.coverage_date, 1);
  const deadline = londonLocalTime(morning, 6, 45).getTime();
  return (
    Date.parse(run.deadline_at) === deadline &&
    completed >= londonLocalTime(run.coverage_date, 0).getTime() &&
    completed <= Math.min(now, deadline)
  );
}
