// Goes red when Premier League matches are being played and no show follows.
//
// Two months passed without a show while every check on main was green: the
// daily run recorded its failure in the database, where nobody looks. This
// compares two public facts, the matches Full Time has a show for and the
// official results, and needs no secret. It publishes, sends and spends
// nothing. Used by .github/workflows/show-alarm.yml.
//
//   node scripts/check-show-is-current.mjs
//
// One match day without a show is allowed. The pipeline withholds a show that
// did not pass, and that is the product working. Two in a row is an outage.

import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { leagueSeasonFor } from "../src/lib/premier-league.ts";
import { requestJson } from "./pl-evidence/collect.mjs";
import { toLondonDate } from "./pl-evidence/core.mjs";
import { leagueWindow, finalResult } from "./pl-evidence/league.mjs";

export const MISSED_MATCH_DAYS = 2;

function checkedDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value))
    throw new Error("Invalid show coverage date.");
  const parsed = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value)
    throw new Error("Invalid show coverage date.");
  return value;
}

/** Every calendar date after latest, through last. Bad metadata must not
 *  expand an unbounded range. */
export function datesAfter(latest, last) {
  const dates = [];
  const day = new Date(`${checkedDate(latest)}T12:00:00Z`);
  const end = Date.parse(`${checkedDate(last)}T12:00:00Z`);
  if (end - day.getTime() > 366 * 86400000) throw new Error("Unsupported calendar range.");
  while (day.getTime() < end) {
    day.setUTCDate(day.getUTCDate() + 1);
    dates.push(day.toISOString().slice(0, 10));
  }
  return dates;
}

export function latestShowDate(today) {
  if (!Array.isArray(today?.matches) || !today.matches.length)
    throw new Error("The public API lists no match with a show.");
  return today.matches
    .map((match) => checkedDate(match?.coverageDate))
    .sort()
    .at(-1);
}

function timelyPublication(value, latest, now) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    return false;
  checkedDate(value.slice(0, 10));
  return toLondonDate(value) >= latest && Date.parse(value) <= now.getTime();
}

function newestEdition(today, latest, now) {
  const selected = today.variant
    ? { coverageDate: today.coverageDate, variant: today.variant }
    : today.latest;
  const variant = selected?.variant;
  const match = today.matches.find(
    (row) => row.coverageDate === latest && row.dropId === variant?.drop_id,
  );
  if (
    !variant?.id ||
    !match?.dropId ||
    !Array.isArray(match.pundits) ||
    !match.pundits.includes(variant.pundit_id) ||
    selected.coverageDate !== latest ||
    typeof variant.audio_url !== "string" ||
    !/^https:\/\//.test(variant.audio_url) ||
    !Number.isSafeInteger(variant.audio_duration_sec) ||
    variant.audio_duration_sec <= 0 ||
    !Number.isSafeInteger(variant.audio_bytes) ||
    variant.audio_bytes <= 0 ||
    !timelyPublication(variant.published_at, latest, now)
  )
    throw new Error("The newest listed match has no matching published audio edition.");
  return variant;
}

// The deployment uses storeVariantAssets and the project in supabase/config.toml.
// Do not turn an untrusted Today URL into an arbitrary network request.
export async function checkPublicAudio(variant, transport = fetch) {
  const url = new URL(variant.audio_url);
  const path = `/storage/v1/object/public/episodes/pundits/${variant.drop_id}/${variant.pundit_id}/`;
  const historic =
    url.origin === "https://hzadscrqmyilbisexvyz.supabase.co" &&
    url.pathname.startsWith(path) &&
    /^[a-f0-9]{24}\.mp3$/.test(url.pathname.slice(path.length));
  const released = `/api/public/media/${variant.drop_id}/${variant.pundit_id}/`;
  const reviewed =
    url.origin === "https://fulltime.fm" &&
    url.pathname.startsWith(released) &&
    /^[a-f0-9]{64}\.mp3$/.test(url.pathname.slice(released.length));
  if ((!historic && !reviewed) || url.username || url.password || url.search || url.hash)
    throw new Error("Unrecognised public audio asset.");
  const response = await transport(url, {
    headers: { Range: "bytes=0-31" },
    redirect: "error",
    signal: AbortSignal.timeout(8500),
  });
  const reader = response.body?.getReader();
  try {
    const length = response.headers.get("content-length");
    const partial = response.status === 206;
    const range = response.headers.get("content-range");
    const validSize =
      Number.isSafeInteger(variant.audio_bytes) &&
      variant.audio_bytes >= 32 &&
      (partial
        ? range === `bytes 0-31/${variant.audio_bytes}` && (length === null || length === "32")
        : response.status === 200 && range === null && length === String(variant.audio_bytes));
    if (
      !reader ||
      !validSize ||
      !/^audio\/(mpeg|mp3)(?:;|$)/i.test(response.headers.get("content-type") ?? "")
    )
      throw new Error(`Audio readback failed (HTTP ${response.status}, type or length mismatch).`);

    // A partial response must end at byte 31. When a host ignores Range,
    // stop at the sample instead of downloading an entire programme.
    const prefix = new Uint8Array(32);
    let count = 0;
    while (partial || count < prefix.length) {
      const { done, value } = await reader.read();
      if (done) break;
      if (count + value.length > (partial ? prefix.length : variant.audio_bytes))
        throw new Error("Audio response exceeds the advertised length.");
      const sample = value.subarray(0, prefix.length - count);
      prefix.set(sample, count);
      count += sample.length;
    }
    if (count !== prefix.length) throw new Error("Incomplete audio sample.");
    const id3 = prefix[0] === 73 && prefix[1] === 68 && prefix[2] === 51;
    const frame = prefix[0] === 255 && (prefix[1] & 224) === 224;
    if (!id3 && !frame) throw new Error("Audio has no MP3 header.");
  } finally {
    await reader?.cancel();
  }
}

export function assess({ latest, finals }) {
  const missed = [...new Set(finals.map((match) => match.date))]
    .filter((date) => date > latest)
    .sort();
  return { ok: missed.length < MISSED_MATCH_DAYS, latest, missed };
}

// A 380-row list can still be stale. Validate every result before the
// league reader narrows the calendar to dates on which a show is due.
const kickoffClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function calendarDay(row, now) {
  if (row.period === "Postponed" || row.period === "Cancelled") return;
  if (
    row.kickoffTimezoneString !== "Europe/London" ||
    !["BST", "GMT"].includes(row.kickoffTimezone) ||
    !/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(row.kickoff)
  )
    throw new Error("Invalid official calendar kickoff.");
  const day = checkedDate(row.kickoff.slice(0, 10));
  if (row.season !== String(leagueSeasonFor(day)))
    throw new Error("Official calendar date outside its own season.");
  if (row.period === "FullTime") {
    const { kickoffAt } = finalResult(row);
    const kickoff = new Date(kickoffAt);
    if (kickoffClock.format(kickoff) !== row.kickoff.slice(11))
      throw new Error("Invalid official calendar kickoff offset.");
    if (kickoff >= now) throw new Error("Official final has a future kickoff.");
  }
  return day;
}

/** `now` is the moment of the check. Yesterday is the last day whose show is due. */
export async function checkShow({ now = new Date(), origin, req = requestJson, probe }) {
  const today = toLondonDate(now.toISOString());
  const yesterday = new Date(`${today}T12:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const payload = await req(new URL("/api/public/drops/today", origin).href);
  const latest = latestShowDate(payload);
  if (latest > today) throw new Error("The newest show coverage date is in the future.");
  if (latest === today) throw new Error("The newest show must cover a completed London day.");
  // The summer is the only gap that crosses a season. Anything older is bad
  // data, not a show to measure from.
  if (leagueSeasonFor(latest) < leagueSeasonFor(today) - 1)
    throw new Error("The newest show is older than the last season.");
  const edition = newestEdition(payload, latest, now);
  const dates = datesAfter(latest, yesterday.toISOString().slice(0, 10));
  let unresolved;
  const ids = new Set();
  const periods = new Set([
    "PreMatch",
    "FirstHalf",
    "HalfTime",
    "SecondHalf",
    "FullTime",
    "Postponed",
    "Suspended",
    "Abandoned",
    "Cancelled",
  ]);
  const calendar = async (url) => {
    const page = await req(url);
    // An undated final would be silently filtered out before validation.
    for (const row of page?.data ?? []) {
      const id = String(row?.matchId);
      if (!/^\d+$/.test(id) || ids.has(id) || !periods.has(row.period))
        throw new Error("Invalid official calendar.");
      ids.add(id);
      const day = calendarDay(row, now);
      if (
        row.period !== "FullTime" &&
        day &&
        dates.includes(day) &&
        (!unresolved || day < unresolved.day)
      )
        unresolved = { day, period: row.period };
    }
    return page;
  };
  const result = assess({
    latest,
    finals: dates.length ? await leagueWindow(dates, calendar) : [],
  });
  // A known outage already has actionable dates. Never mask that verdict
  // behind a failure to retrieve an older MP3.
  if (result.ok && unresolved)
    throw new Error(`Unresolved official calendar on ${unresolved.day} (${unresolved.period}).`);
  if (result.ok && probe) await probe(edition);
  return result;
}

export function report({ ok, latest, missed }) {
  if (!missed.length) return `The newest show covers ${latest}. No Premier League match day since.`;
  const days = `${missed.length} Premier League match ${missed.length === 1 ? "day" : "days"}`;
  return ok
    ? `The newest show covers ${latest}. No show for ${missed[0]}. Review withholding with the editorial owner. The alarm starts at ${MISSED_MATCH_DAYS} missed match days.`
    : `No show for ${days} since ${latest} (first ${missed[0]}, last ${missed.at(-1)}). Read NOW.md, "What is next", then docs/06-ops.md.`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let line, ok;
  try {
    const result = await checkShow({
      origin: process.env.FULL_TIME_URL || "https://fulltime.fm",
      probe: checkPublicAudio,
    });
    line = report(result);
    ok = result.ok;
    if (ok && result.missed.length)
      console.log(
        "::warning title=Withheld or delayed show::Review the missing match day with the editorial owner.",
      );
  } catch (error) {
    // Not knowing is not the same as being current.
    const detail = String(error.message)
      .replace(/[\r\n]/g, " ")
      .slice(0, 200);
    line = `Show freshness or audio unverified. ${detail.replace(/\.$/, "")}. Release operator, see docs/06-ops.md.`;
    ok = false;
  }
  console.log(ok ? line : `::error title=Daily show::${line.replaceAll("%", "%25")}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  process.exitCode = ok ? 0 : 1;
}
