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
import { requestJson } from "./pl-evidence/collect.mjs";
import { toLondonDate } from "./pl-evidence/core.mjs";
import { leagueWindow } from "./pl-evidence/league.mjs";

export const MISSED_MATCH_DAYS = 2;

/** Every calendar date after `latest`, up to and including `last`. */
export function datesAfter(latest, last) {
  const dates = [];
  const day = new Date(`${latest}T12:00:00Z`);
  for (;;) {
    day.setUTCDate(day.getUTCDate() + 1);
    const date = day.toISOString().slice(0, 10);
    if (date > last) return dates;
    dates.push(date);
  }
}

/** The newest date with a show, from the public Today answer. */
export function latestShowDate(today) {
  const dates = (Array.isArray(today?.matches) ? today.matches : [])
    .map((match) => match?.coverageDate)
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date ?? ""))
    .sort();
  if (!dates.length) throw new Error("The public API lists no match with a show.");
  return dates.at(-1);
}

export function assess({ latest, finals }) {
  const missed = [...new Set(finals.map((match) => match.date))]
    .filter((date) => date > latest)
    .sort();
  return { ok: missed.length < MISSED_MATCH_DAYS, latest, missed };
}

/** `now` is the moment of the check. Yesterday is the last day whose show is due. */
export async function checkShow({ now = new Date(), origin, req = requestJson }) {
  const today = toLondonDate(now.toISOString());
  const yesterday = new Date(`${today}T12:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const latest = latestShowDate(await req(new URL("/api/public/drops/today", origin).href));
  const parsed = new Date(`${latest}T12:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== latest) {
    throw new Error("Invalid show coverage date.");
  }
  if (latest > today) throw new Error("The newest show coverage date is in the future.");
  const dates = datesAfter(latest, yesterday.toISOString().slice(0, 10));
  return assess({ latest, finals: dates.length ? await leagueWindow(dates, req) : [] });
}

export function report({ ok, latest, missed }) {
  if (!missed.length) return `The newest show covers ${latest}. No Premier League match day since.`;
  const days = `${missed.length} Premier League match ${missed.length === 1 ? "day" : "days"}`;
  return ok
    ? `The newest show covers ${latest}. ${days} since has no show (${missed[0]}); the alarm starts at ${MISSED_MATCH_DAYS}.`
    : `No show for ${days} since ${latest} (first ${missed[0]}, last ${missed.at(-1)}). Read NOW.md, "What is next", then docs/06-ops.md.`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let line, ok;
  try {
    const result = await checkShow({ origin: process.env.FULL_TIME_URL || "https://fulltime.fm" });
    line = report(result);
    ok = result.ok;
  } catch (error) {
    // Not knowing is not the same as being current.
    line = `Could not tell whether the show is current: ${error.message}`;
    ok = false;
  }
  console.log(ok ? line : `::error title=Daily show::${line}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  process.exitCode = ok ? 0 : 1;
}
