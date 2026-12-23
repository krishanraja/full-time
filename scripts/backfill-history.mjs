// Manually approved data recovery only. Stop on the first ambiguous day.
// This command never schedules writing, narration or publication.
import { pathToFileURL } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";

export function backfillOptions(args, now = new Date()) {
  const values = new Map();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    if (
      !["--from", "--to", "--season", "--max-days"].includes(key) ||
      values.has(key) ||
      !args[i + 1]
    )
      throw new Error("Provide one value per backfill option.");
    values.set(key, args[i + 1]);
  }
  const from = values.get("--from");
  const to = values.get("--to");
  const season = values.get("--season");
  const maxDays = values.get("--max-days") ?? "30";
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London" }).format(now);
  if (
    !z.iso.date().safeParse(from).success ||
    !z.iso.date().safeParse(to).success ||
    !/^20\d{2}$/.test(season) ||
    from > to ||
    to >= today ||
    from < `${season}-07-01` ||
    to >= `${Number(season) + 1}-07-01`
  )
    throw new Error("Choose a completed date range in one Premier League season.");
  if (!/^([1-9]|[1-5][0-9]|60)$/.test(maxDays))
    throw new Error("--max-days must be an integer from 1 to 60.");
  return { from, to, season, maxDays: Number(maxDays) };
}

export function confirmedIntake(body, date, season) {
  return Boolean(
    body?.ok === true &&
    body.ledgerConfirmed === true &&
    (!Object.hasOwn(body, "heldContent") || body.heldContent === 0) &&
    body.aborted === undefined &&
    body.error === undefined &&
    body.lostWrites === undefined &&
    body.rejected === undefined &&
    Number.isSafeInteger(body.calls) &&
    body.calls > 0 &&
    typeof body.requestId === "string" &&
    body.requestId.trim() &&
    body.date === date &&
    body.season === Number(season) &&
    Number.isSafeInteger(body.finished) &&
    body.finished >= 0 &&
    body.enriched === body.finished &&
    Array.isArray(body.warnings) &&
    body.warnings.length === 0 &&
    (body.finished === 0
      ? ["no_fixtures", "no_finals"].includes(body.result) && body.crosscheck === undefined
      : body.result === undefined &&
        body.crosscheck?.agreed === body.finished &&
        body.crosscheck.disagreed === 0 &&
        body.crosscheck.unmatched === 0),
  );
}

async function main() {
  const { from, to, season, maxDays } = backfillOptions(process.argv.slice(2));
  const base = process.env.FULL_TIME_URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret?.trim()) throw new Error("Missing backfill configuration.");
  const url = new URL("/api/public/cron/ingest", base);
  const local = ["127.0.0.1", "localhost"].includes(url.hostname) && url.protocol === "http:";
  if ((url.protocol !== "https:" && !local) || url.username || url.password)
    throw new Error("Use a trusted HTTPS deployment or local fixture.");
  const current = new Date(`${from}T12:00:00Z`);
  const key = () => current.toISOString().slice(0, 10);
  let processed = 0;
  while (key() <= to && processed < maxDays) {
    const date = key();
    url.searchParams.set("date", date);
    url.searchParams.set("season", season);
    const result = await fetch(url, {
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(810_000),
    }).catch(() => null);
    const body = await result?.json().catch(() => null);
    if (result?.status !== 200 || !confirmedIntake(body, date, season))
      throw new Error(
        `Backfill stopped on ${date} (HTTP ${result?.status ?? "unknown"}). Check the intake receipt before retrying.`,
      );
    console.log(
      JSON.stringify({
        date,
        season,
        finished: body.finished,
        enriched: body.enriched,
        result: body.result,
        requestId: body.requestId,
      }),
    );
    current.setUTCDate(current.getUTCDate() + 1);
    processed++;
    if (key() <= to && processed < maxDays) await wait(1_000);
  }
  const complete = key() > to;
  console.log(JSON.stringify({ processed, nextDate: complete ? null : key(), complete }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof TypeError ? "Invalid backfill configuration." : error.message);
    process.exitCode = 1;
  });
}
