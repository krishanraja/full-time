// Daily INGEST cron. Runs at 00:15 UTC, hours before the drop, so that every
// fact the recap needs is already in Postgres when generation starts.
//
// The complete score and timeline for a match commit in one database transaction.

import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { requestTimeout, RunDeadline } from "@/lib/api/request-budget";
import { emptyDispatchBody } from "@/lib/api/editorial-request";
import { apiFootballClient, type ApiFootballClient } from "@/lib/api/api-football.server";
import {
  checkedEvents,
  checkedMeetings,
  checkedStats,
  checkedStandings,
  startingKeeper,
  keeperMinutes,
  listedScores,
  scoreAgreement,
  unreadableScoreFields,
  finishedFixtures,
  type FinishedFixture,
} from "@/lib/api/ingest-validation";
import { matchImportance } from "@/lib/api/match-importance";
import { isCronAuthorized } from "@/lib/cron-auth";
import {
  addCalendarDays,
  currentCoverageDate,
  londonDate,
  londonDayBounds,
} from "@/lib/london-date";
import { configuredSeason, PREMIER_LEAGUE } from "@/lib/premier-league";
import {
  catchUp,
  countDay,
  REFUSED,
  type DayResult,
  type IngestDays,
} from "@/lib/api/ingest-catch-up";
import {
  hasStat,
  statLabels,
  statNumber as statN,
  statPresenceDelta,
  type PresenceAlarm,
} from "@/lib/api/provider-stats";
import type { Database } from "@/integrations/supabase/types";

const TOP_N = 12;

/** The statistics we keep, as the column suffix and the provider's label for
 *  it. Pairing them here means a missing field can be named, rather than only
 *  arriving as a null. */
const STAT_FIELDS = [
  ["xg", "expected_goals"],
  ["possession", "Ball Possession"],
  ["shots", "Total Shots"],
  ["sot", "Shots on Goal"],
  ["shots_inside_box", "Shots insidebox"],
  ["shots_outside_box", "Shots outsidebox"],
  ["corners", "Corner Kicks"],
  ["blocked", "Blocked Shots"],
  ["saves", "Goalkeeper Saves"],
  ["fouls", "Fouls"],
  ["offsides", "Offsides"],
] as const;

/** The Premier League only (`src/lib/premier-league.ts`). Five leagues were
 *  ingested until 2026-09-27, and enrichment below takes the TOP_N fixtures
 *  across all of them, so on a busy weekend Premier League matches were left
 *  without events or statistics: three of four on 2026-08-29. With the daily
 *  pick now restricted to the Premier League, an unenriched pick would spend a
 *  full run on a thin evidence pack. */
const LEAGUES = [
  {
    afId: PREMIER_LEAGUE.providerId,
    id: PREMIER_LEAGUE.id,
    name: PREMIER_LEAGUE.name,
    country: PREMIER_LEAGUE.country,
    fd: PREMIER_LEAGUE.footballDataCode,
  },
];

/** Untyped API-Football payload. The provider's response shape is wide, varies
 *  by endpoint and is not worth mirroring: everything that reaches Postgres is
 *  narrowed into the typed row shapes below before it is written. */
type Json = Record<string, unknown> & {
  [k: string]: any; // eslint-disable-line @typescript-eslint/no-explicit-any
};

type TeamRow = {
  id: string;
  name: string;
  short: string;
  league_id: string;
  crest_url: string | null;
};
type MatchStatsInsert = Database["public"]["Tables"]["match_stats"]["Insert"];

type ContextRow = {
  match_id: string;
  matchday: number | null;
  home_gk_name: string | null;
  away_gk_name: string | null;
  home_gk_subbed: boolean;
  away_gk_subbed: boolean;
  feeds_agree: boolean | null;
  crosscheck_src: string | null;
  source: string;
  updated_at: string;
};

/** What the run ledger needs, filled in as the run goes, so that a run which
 *  stops early still says how far it got. */
type IngestRun = {
  startedAt: string;
  date: string;
  season: number;
  finished: number;
  enriched: number;
  heldContent: number;
  crosscheck: { agreed: number; disagreed: number; unmatched: number } | null;
  rejected: string[];
  lostWrites: string[];
  calls: () => number;
  warnings: string[];
  /** A missed day read again after tonight's. It stores the finished matches
   *  and nothing that belongs to tonight or to a show. */
  catchUp: boolean;
};
type IngestOutcome = {
  status: number;
  code:
    | "coverage_unconfirmed"
    | "invalid_fixture_list"
    | "no_fixtures"
    | "no_finals"
    | "incomplete"
    | "stored"
    | "held"
    | "deadline"
    | "failed";
  body: Record<string, unknown> & { ok: boolean };
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The Supabase client reports a refused write in its return value and never
 *  throws, so an unread `error` is a lost write that looks like a success. */
function assertWritten(result: { error: { message: string } | null }, what: string) {
  if (result.error) throw new Error(`Could not write ${what}: ${result.error.message}`);
}

/** Runs the ingest and records it, whatever happened.
 *
 *  Every exit writes the `ingest_runs` row and the completion log. A refused
 *  fixtures request used to return before both, as `ok: true, finished: 0`,
 *  so two months without a match looked the same as two months of rest days. */
async function handleIngest({ request }: { request: Request }) {
  if (!isCronAuthorized(request)) return new Response("Unauthorized", { status: 401 });
  const started = Date.now();
  const requestId = request.headers.get("x-vercel-id")?.slice(0, 150) || crypto.randomUUID();
  console.log(JSON.stringify({ level: "info", message: "ingest_started", requestId }));

  const url = new URL(request.url);
  // Scheduled requests follow London midnight. A manual replay must stay
  // on the operator's date, including when the same dispatch is run again.
  const date =
    url.searchParams.get("date") ?? (request.method === "GET" ? currentCoverageDate() : "");
  const configured = z.iso.date().safeParse(date).success
    ? configuredSeason(date, process.env.FT_SEASON)
    : null;
  const season = url.searchParams.get("season") ?? String(configured?.season ?? "");
  if (
    !z.iso.date().safeParse(date).success ||
    date > londonDate() ||
    !/^20\d{2}$/.test(season) ||
    date < `${season}-07-01` ||
    date >= `${Number(season) + 1}-07-01` ||
    url.searchParams.getAll("date").length > 1 ||
    url.searchParams.getAll("season").length > 1 ||
    [...url.searchParams.keys()].some((key) => key !== "date" && key !== "season") ||
    !(await emptyDispatchBody(request))
  ) {
    // Invalid dates cannot be written to the ledger's date column. Log the refusal
    // without reflecting untrusted query strings into operator output.
    const error =
      "Use only a non-future date and optional season in the query. Manual recovery requires a date and an empty body or {}.";
    console.error(JSON.stringify({ level: "error", message: "ingest_rejected", requestId, error }));
    return Response.json({ ok: false, error, calls: 0 }, { status: 400 });
  }
  // Both the host and the manual operator stop at 800s. Leave the ledger
  // its own 15s, plus headroom for module startup, logging and the response.
  const deadline = started + 735_000;

  // One client for the whole request, so the retries, the plan's refusals and
  // the requests left today are shared by every day it reads.
  //
  // "empty" because one bad endpoint must cost one statistic, not a day of
  // fixtures. It is only safe because the warning is recorded: an endpoint
  // erroring and a day with no fixtures used to produce the same empty
  // response body, and neither a reader nor the run ledger could tell them
  // apart.
  let warnings: string[] = [];
  const provider = apiFootballClient({
    onError: "empty",
    deadline,
    onWarning: (message) => {
      console.error("[ingest] " + message);
      warnings.push(message);
    },
  });
  const readDay = (day: string, id: string, startedAt: number, again: boolean) => {
    const before = provider.calls();
    const run: IngestRun = {
      startedAt: new Date(startedAt).toISOString(),
      date: day,
      season: Number(season),
      finished: 0,
      enriched: 0,
      heldContent: 0,
      crosscheck: null,
      rejected: [],
      lostWrites: [],
      calls: () => provider.calls() - before,
      warnings: [],
      catchUp: again,
    };
    warnings = run.warnings;
    return ingestDay(run, { deadline, provider, requestId: id, method: request.method });
  };

  const tonight = await readDay(date, requestId, started, false);
  const { run, outcome } = tonight;
  if (configured?.ignored)
    run.warnings.push(`FT_SEASON does not cover ${date} and was not used. Season ${season}.`);
  const days: IngestDays = {
    expected: 0,
    read: 0,
    refused: 0,
    empty: 0,
    waiting: null,
    stuck: [],
    kept: [],
    stopped: null,
  };
  countDay(days, { ok: outcome.body.ok, finished: run.finished });
  const refusedTonight = outcome.body.ok ? null : provider.refusal();
  if (refusedTonight) days.stopped = REFUSED[refusedTonight.kind];

  // Only the schedule catches up, and only behind a good night: the newest day
  // is the one tomorrow's show needs, so it always goes first.
  let caughtUpHeld = 0;
  if (request.method === "GET" && !url.search && outcome.body.ok && tonight.ledgerConfirmed) {
    const calls = provider.calls();
    warnings = [];
    try {
      const { serviceRest, serviceRestAll } = await import("@/lib/pundit/service-rest.server");
      await catchUp({
        days,
        season: run.season,
        before: date,
        deadline,
        provider,
        leagueId: PREMIER_LEAGUE.providerId,
        // `match_context` is written only with the whole match, so a match that
        // has one is stored whole.
        storedMatches: async () =>
          (
            await serviceRestAll<{ id: string }>(
              `matches?league_id=eq.${PREMIER_LEAGUE.id}&status=eq.finished` +
                `&kickoff_at=gte.${run.season}-06-30&select=id,context:match_context!inner(match_id)`,
            )
          ).map(({ id }) => id),
        publishedDays: async () =>
          (
            await serviceRest<Array<{ coverage_date: string }>>(
              "daily_drops?status=eq.published&select=coverage_date",
              { timeoutMs: requestTimeout(deadline) },
            )
          ).map((row) => row.coverage_date),
        attempts: async (missed) =>
          (
            await serviceRest<Array<{ coverage_date: string; started_at: string }>>(
              `ingest_runs?coverage_date=in.(${missed.join(",")})&finished=gt.0` +
                `&select=coverage_date,started_at&order=started_at.desc&limit=1000`,
              { timeoutMs: requestTimeout(deadline) },
            )
          ).map((row) => ({ day: row.coverage_date, at: row.started_at })),
        readDay: async (day): Promise<DayResult> => {
          const past = await readDay(day, `${requestId}:${day}`, Date.now(), true);
          caughtUpHeld += past.run.heldContent;
          return {
            ok: past.outcome.body.ok,
            finished: past.run.finished,
            held: past.run.heldContent,
            ledgerConfirmed: past.ledgerConfirmed,
            expired: past.outcome.code === "deadline",
          };
        },
      });
    } catch (error: unknown) {
      // Tonight's day is stored and recorded. Catch-up can only end early.
      days.stopped = error instanceof RunDeadline ? "time" : "records_unreadable";
      console.error("[ingest] Catch-up ended early: " + messageOf(error));
    }
    const refusal = provider.refusal();
    const clean = !days.refused && !days.stuck.length && !days.stopped;
    console[clean ? "log" : "error"](
      JSON.stringify({
        level: clean ? "info" : "error",
        message: "ingest_catch_up",
        requestId,
        days,
        calls: provider.calls() - calls,
        ...(refusal ? { refusal } : {}),
      }),
    );
  }

  // A correction that withdrew a published show needs a person, whichever day
  // it was found on.
  const { body } = outcome;
  if (caughtUpHeld) {
    body.ok = false;
    body.heldContent = run.heldContent + caughtUpHeld;
  }
  return Response.json(
    {
      ...body,
      requestId,
      ledgerConfirmed: tonight.ledgerConfirmed,
      date: run.date,
      season: run.season,
      enriched: run.enriched,
      finished: run.finished,
      calls: run.calls(),
      warnings: run.warnings,
      days,
    },
    { status: caughtUpHeld ? 409 : outcome.status },
  );
}

type DayContext = {
  deadline: number;
  provider: ApiFootballClient;
  requestId: string;
  method: string;
};

/** Reads one London day and leaves its receipt, whatever happened. */
async function ingestDay(run: IngestRun, { deadline, provider, requestId, method }: DayContext) {
  const started = Date.now();
  let outcome: IngestOutcome;
  try {
    outcome = await runIngest(run, deadline, provider);
    requestTimeout(deadline);
  } catch (error: unknown) {
    const expired = error instanceof RunDeadline || Date.now() >= deadline;
    const reason = messageOf(expired ? new RunDeadline() : error);
    run.warnings.push(`Ingest stopped: ${reason}`);
    outcome = {
      code: expired ? "deadline" : "failed",
      status: expired ? 504 : 500,
      body: { ok: false, error: reason },
    };
  }

  // A corrected score or timeline cannot restore an older recording.
  // Preserve any more specific upstream failure alongside the incident.
  if (run.heldContent) {
    if (outcome.body.ok) {
      outcome.status = 409;
      outcome.code = "held";
    }
    outcome.body = { ...outcome.body, ok: false, heldContent: run.heldContent };
  }

  // A successful empty calendar and a postponed match both record zero
  // finals. Retain the distinction after the HTTP reply and host logs expire.
  // A null crosscheck means the comparison was never completed.
  const receipt = {
    method,
    ...(run.catchUp ? { catchUp: true } : {}),
    season: run.season,
    outcome: outcome.code,
    crosscheck: run.crosscheck,
    heldContent: run.heldContent,
    rejected: run.rejected.length,
    lostWrites: run.lostWrites.length,
  };
  let ledgerConfirmed = false;

  // Observability, not product: a ledger that cannot be written is reported
  // and never changes the outcome of the run it describes.
  try {
    const { serviceRest } = await import("@/lib/pundit/service-rest.server");
    await serviceRest<null>("ingest_runs", {
      timeoutMs: 15_000,
      method: "POST",
      body: [
        {
          coverage_date: run.date,
          started_at: run.startedAt,
          http_status: outcome.status,
          request_id: requestId,
          receipt,
          finished: run.finished,
          enriched: run.enriched,
          calls: run.calls(),
          warnings: run.warnings,
        },
      ],
      prefer: "return=minimal",
    });
    ledgerConfirmed = true;
  } catch (error: unknown) {
    run.warnings.push(`Ingest ledger unavailable: ${messageOf(error)}`);
    console.error(
      JSON.stringify({
        level: "error",
        message: "ingest_ledger_failed",
        requestId,
        date: run.date,
      }),
    );
  }

  const { ok } = outcome.body;
  console[ok ? "log" : "error"](
    JSON.stringify({
      level: ok ? "info" : "error",
      message: "ingest_completed",
      receipt,
      ledgerConfirmed,
      httpStatus: outcome.status,
      ok,
      requestId,
      date: run.date,
      finished: run.finished,
      enriched: run.enriched,
      calls: run.calls(),
      warnings: run.warnings.length,
      ...(run.heldContent ? { heldContent: run.heldContent } : {}),
      ...(ok ? {} : { detail: run.warnings }),
      durationMs: Date.now() - started,
    }),
  );
  return { run, outcome, ledgerConfirmed };
}

async function runIngest(
  run: IngestRun,
  deadline: number,
  provider: ApiFootballClient,
): Promise<IngestOutcome> {
  if (!process.env.API_FOOTBALL_KEY) throw new Error("API_FOOTBALL_KEY missing");
  const FD_KEY = process.env.FOOTBALL_DATA_KEY ?? "";

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const { serviceRpc, serviceRest: request } = await import("@/lib/pundit/service-rest.server");
  const serviceRest = <T>(path: string, init?: Parameters<typeof request>[1]) =>
    request<T>(path, { ...init, timeoutMs: requestTimeout(deadline) });
  const signal = () => AbortSignal.timeout(requestTimeout(deadline));
  const { date: DATE, season: SEASON, warnings } = run;
  const af = (path: string): Promise<Json[]> => provider.get<Json>(path);

  let absentStatsReported = false;

  // One row per statistic, accumulated across every fixture that carried
  // statistics at all. This is what turns "expected goals is missing today"
  // into "expected goals was here yesterday and is not here now", which is the
  // sentence nobody got to read for five days.
  const presence = new Map(
    STAT_FIELDS.map(([column]) => [column, { fixturesSeen: 0, fixturesPresent: 0 }]),
  );
  const labelsSeen = new Set<string>();

  // ---- coverage preflight. RISK 1 and the single highest-probability
  // launch-day failure: if events coverage is off, events come back empty,
  // the score check fails on every match, and the whole day drops silently.
  //
  // Catch-up only follows a night that passed this for the same season.
  const live: typeof LEAGUES = run.catchUp ? [...LEAGUES] : [];
  for (const lg of run.catchUp ? [] : LEAGUES) {
    const res = await af(`/leagues?id=${lg.afId}`);
    const seasons = res.find((row) => row?.league?.id === lg.afId)?.seasons;
    const season = Array.isArray(seasons) && seasons.find((s: Json) => s?.year === SEASON);
    if (season?.coverage?.fixtures?.events === true) live.push(lg);
    else warnings.push(`${lg.name}: event coverage is NOT live for season ${SEASON}`);
  }
  if (!live.length) {
    const aborted = "Could not confirm Premier League event coverage for this season.";
    console.error("[ingest] ABORT:", aborted, warnings);
    return { code: "coverage_unconfirmed", status: 503, body: { ok: false, aborted } };
  }

  // ---- fixtures
  //
  // The one request where "empty" is not good enough. No fixtures is a rest
  // day and a refusal is an outage, and the show that follows needs to know
  // which. Every soft failure is a warning, so a warning raised here is a
  // request that was not answered.
  const all: Array<{ lg: (typeof LEAGUES)[number]; f: FinishedFixture }> = [];
  let scheduled = 0;
  const warningsBefore = warnings.length;
  for (const lg of live) {
    const fixtures = await af(`/fixtures?league=${lg.afId}&season=${SEASON}&date=${DATE}`);
    const { finished, valid } = finishedFixtures(fixtures, DATE, SEASON);
    if (!valid || finished.length > TOP_N)
      warnings.push("Invalid or duplicate fixture for the requested league, season or date.");
    scheduled += fixtures.length;
    if (finished.length <= TOP_N) for (const f of finished) all.push({ lg, f });
  }
  const invalidDay = warnings.length > warningsBefore;
  run.finished = all.length;

  // Commit the provider's explicit result before a secondary request or
  // missing timeline can strand a previously confirmed, different score.
  const resultFor = (f: FinishedFixture) => ({
    id: `af_${f.fixture.id}`,
    league_id: PREMIER_LEAGUE.id,
    season: SEASON,
    home_team_id: `af_${f.teams.home.id}`,
    away_team_id: `af_${f.teams.away.id}`,
    home_score: f.goals.home,
    away_score: f.goals.away,
    kickoff_at: f.fixture.date,
  });
  async function observeOne(fixture: FinishedFixture, dispute: boolean) {
    const result = resultFor(fixture);
    const response = await serviceRpc<unknown>(
      "observe_finished_scores",
      { p_results: [result], p_started_at: run.startedAt, p_secondary_dispute: dispute },
      requestTimeout(deadline),
    );
    const ids = z.array(z.literal(result.id)).max(1);
    const receipt = z
      .object({
        count: z.literal(1),
        alerts: ids,
        superseded: ids,
        held: z.number().int().nonnegative(),
      })
      .safeParse(response);
    if (!receipt.success) throw new Error("Unconfirmed result observations.");
    const { alerts, held, superseded } = receipt.data;
    if (alerts.length)
      warnings.push(`Conflicting final score for ${result.id}. Recheck the source and timeline.`);
    run.heldContent += held;
    if (held)
      warnings.push(`Content incident. Held ${held} published item(s) for editorial review.`);
    if (superseded.length)
      throw new Error(`Newer result observation for ${result.id}. Review the latest intake.`);
  }

  async function observe(fixtures: FinishedFixture[], dispute = false) {
    // Commit each final separately. One fixture may have changed identity
    // since the last intake. It cannot roll back a hold on another game.
    // Wait for every receipt before recording failure or starting enrichment.
    const replies = await Promise.allSettled(fixtures.map((f) => observeOne(f, dispute)));
    const failures = replies.filter((reply) => reply.status === "rejected");
    for (const failure of failures.slice(1))
      warnings.push(`Result observation failed: ${messageOf(failure.reason)}`);
    if (failures.length) throw failures[0].reason;
  }

  await observe(all.map(({ f }) => f));
  if (invalidDay) {
    return {
      code: "invalid_fixture_list",
      status: 502,
      body: { ok: false, aborted: "Could not confirm a complete fixture list for this date." },
    };
  }
  if (!all.length) {
    const result = scheduled ? "no_finals" : "no_fixtures";
    return { code: result, status: 200, body: { ok: true, result } };
  }

  // Check every validated final before the teams write or rich fetch.
  // A broken timeline is precisely when the last complete snapshot might
  // otherwise remain eligible despite a newly disputed result.
  const confirmation = new Map<FinishedFixture, boolean>();
  const disputes: FinishedFixture[] = [];
  // Say why a check gave no answer. A missing key, a refusal and an empty
  // list each need a different fix and used to leave the same receipt.
  const unanswered = (reason: string) => warnings.push(`Score check unanswered: ${reason}.`);
  // Ask for a day either side. scoreAgreement keeps only the London match day.
  const aDayFrom = (days: number) =>
    new Date(Date.parse(`${DATE}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  if (!FD_KEY) unanswered("FOOTBALL_DATA_KEY is not set");
  else {
    for (const lg of live) {
      const mine = all.filter(({ f }) => f.league.id === lg.afId);
      if (!mine.length) continue;
      let scores: unknown[];
      try {
        const response = await fetch(
          `https://api.football-data.org/v4/competitions/${lg.fd}/matches?dateFrom=${aDayFrom(-1)}&dateTo=${aDayFrom(1)}`,
          {
            headers: { "X-Auth-Token": FD_KEY },
            signal: signal(),
          },
        );
        if (!response.ok) {
          unanswered(`football-data.org answered HTTP ${response.status}`);
          continue;
        }
        const matches = listedScores(await response.json());
        if (!matches) {
          unanswered("football-data.org sent no match list");
          continue;
        }
        scores = matches;
        if (!matches.length) unanswered("football-data.org listed no matches");
        const unreadable = unreadableScoreFields(matches);
        if (unreadable.length)
          warnings.push(`football-data.org rows not usable as finals: ${unreadable.join(", ")}.`);
      } catch {
        // An unanswered check is unknown. It can never lift a prior hold.
        unanswered("football-data.org could not be reached or read");
        continue;
      }
      for (const { f } of mine) {
        const agrees = scoreAgreement(scores, f);
        if (agrees === null) {
          unanswered(
            `football-data.org gave no single result for ${f.teams.home.name} v ${f.teams.away.name}`,
          );
          continue;
        }
        confirmation.set(f, agrees);
        if (agrees) continue;
        disputes.push(f);
        const msg = `CROSS-CHECK DISAGREEMENT ${f.teams.home.name} v ${f.teams.away.name}: api-football ${f.goals.home}-${f.goals.away}, football-data reports a different result. This match will NOT be generated.`;
        console.error("[ingest] " + msg);
        warnings.push(msg);
      }
    }
  }
  const crosscheck = {
    agreed: confirmation.size - disputes.length,
    disagreed: disputes.length,
    unmatched: all.length - confirmation.size,
  };
  run.crosscheck = crosscheck;
  if (disputes.length) await observe(disputes, true);
  if (crosscheck.unmatched)
    warnings.push(`No independent score confirmation for ${crosscheck.unmatched} match(es).`);

  // The table the two clubs went into the match carrying.
  //
  // The standings written later in this run are the table after it, which is
  // the right thing for the evidence pack and the wrong thing here: whether a
  // fixture mattered is a question about what was at stake beforehand. The
  // most recent snapshot before kickoff is exactly that.
  //
  // A standings outage leaves the ranking as goals alone, which is what it has
  // always been. That matters more than it looks: this ranking also decides
  // which twelve fixtures get events, statistics and lineups at all, so it
  // must never move because a table failed to arrive.
  const tableByTeam = new Map<string, { rank: number | null; points: number | null }>();
  const clubsByLeague = new Map<string, number>();
  try {
    for (const lg of live) {
      const snapshots = await serviceRest<Array<{ rows: unknown }>>(
        `standings_snapshots?league_id=eq.${lg.id}&season=eq.${SEASON}` +
          `&captured_at=lt.${londonDayBounds(DATE).start.toISOString()}` +
          `&captured_at=gte.${londonDayBounds(addCalendarDays(DATE, -7)).start.toISOString()}` +
          `&select=rows&order=captured_at.desc&limit=1`,
      );
      const rows = Array.isArray(snapshots[0]?.rows)
        ? (snapshots[0].rows as Array<Record<string, unknown>>)
        : [];
      clubsByLeague.set(lg.id, rows.length);
      for (const entry of rows) {
        if (typeof entry.team_id !== "string") continue;
        tableByTeam.set(entry.team_id, {
          rank: typeof entry.rank === "number" ? entry.rank : null,
          points: typeof entry.points === "number" ? entry.points : null,
        });
      }
    }
  } catch (error: unknown) {
    warnings.push(
      `Standings unavailable for match ranking, using goals alone: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const importanceOf = (f: FinishedFixture, leagueId?: string) =>
    matchImportance({
      homeGoals: f.goals.home ?? 0,
      awayGoals: f.goals.away ?? 0,
      home: tableByTeam.get(`af_${f.teams?.home?.id}`),
      away: tableByTeam.get(`af_${f.teams?.away?.id}`),
      clubsInLeague: leagueId ? (clubsByLeague.get(leagueId) ?? 0) : 0,
    });
  const short = (n: string) =>
    n
      .replace(/[^A-Za-z ]/g, "")
      .trim()
      .slice(0, 3)
      .toUpperCase() || "CLB";

  // ---- leagues, teams, matches
  //
  // Nothing below can be stored without these rows, so a refused write here
  // ends the run.
  assertWritten(
    await supabaseAdmin
      .from("leagues")
      .upsert(
        live.map((l) => ({ id: l.id, name: l.name, country: l.country })),
        { onConflict: "id" },
      )
      .abortSignal(signal()),
    "leagues",
  );

  const teams = new Map<string, TeamRow>();
  for (const { lg, f } of all) {
    for (const t of [f.teams.home, f.teams.away]) {
      if (t?.id && !teams.has(`af_${t.id}`)) {
        teams.set(`af_${t.id}`, {
          id: `af_${t.id}`,
          name: t.name,
          short: short(t.name),
          league_id: lg.id,
          crest_url: t.logo ?? null,
        });
      }
    }
  }
  assertWritten(
    await supabaseAdmin
      .from("teams")
      .upsert([...teams.values()], { onConflict: "id" })
      .abortSignal(signal()),
    "teams",
  );
  // ---- rich fetch for the top N by importance
  const ranked = [...all]
    .sort((a, b) => importanceOf(b.f, b.lg.id) - importanceOf(a.f, a.lg.id))
    .slice(0, TOP_N);
  const snapshots: Array<{
    fixture: FinishedFixture;
    context: ContextRow;
    timeline: NonNullable<ReturnType<typeof checkedEvents>>;
    stats: MatchStatsInsert | null;
  }> = [];

  // From here a refused write costs its own match and not the ones after it,
  // so the run carries on, and then answers `ok: false` because what a show is
  // built from is incomplete.
  const { rejected, lostWrites } = run;
  for (const { f } of ranked) {
    const mid = `af_${f.fixture.id}`;
    const beforeEvents = warnings.length;
    const rawEvents = await af(`/fixtures/events?fixture=${f.fixture.id}`);
    const timeline = warnings.length === beforeEvents ? checkedEvents(rawEvents, f) : null;
    if (!timeline) {
      warnings.push(`Incomplete or invalid events for ${mid}. Keeping the prior match snapshot.`);
      rejected.push(mid);
      continue;
    }
    const { events } = timeline;
    const st = checkedStats(await af(`/fixtures/statistics?fixture=${f.fixture.id}`), f);
    if (st.length !== 2) warnings.push(`Missing or malformed match statistics for ${mid}.`);
    const lineups = await af(`/fixtures/lineups?fixture=${f.fixture.id}`);
    let stats: MatchStatsInsert | null = null;

    const byTeam = (id: number) => st.find((row) => row.team.id === id)?.statistics ?? [];
    const h = byTeam(f.teams.home.id);
    const a = byTeam(f.teams.away.id);
    if (st.length) {
      // A field the provider has stopped sending must not erase the value we
      // already hold. Expected goals arrived for every match to 31 August and
      // for none after it, so re-ingesting an August fixture today would write
      // null over a figure the provider itself gave us, and the loss would be
      // silent and permanent. The database checks any related counts
      // before carrying them forward after a change.
      stats = { match_id: mid, source: "api-football" };
      const unreadable: string[] = [];
      for (const [column, label] of STAT_FIELDS) {
        const home = statN(h, label);
        const away = statN(a, label);
        if (home !== null) stats[`home_${column}`] = home;
        if (away !== null) stats[`away_${column}`] = away;
        if ((home === null && hasStat(h, label)) || (away === null && hasStat(a, label)))
          unreadable.push(label);
      }
      if (unreadable.length)
        warnings.push(`Unreadable statistics for ${mid}: ${unreadable.join(", ")}.`);
      // A provider that stops sending a field empties a column in silence.
      // Expected goals arrived for every match up to 31 August 2026 and for
      // none after it, while every other statistic kept coming, and nothing
      // raised for five days. Absence is now reported with the labels the
      // provider did send, so a rename and a withdrawal are told apart at the
      // point where the difference is visible. Reported once per run, because
      // a missing field is missing for every fixture that day.
      for (const [column, label] of STAT_FIELDS) {
        const tally = presence.get(column);
        if (!tally) continue;
        tally.fixturesSeen += 1;
        if (hasStat(h, label) || hasStat(a, label)) tally.fixturesPresent += 1;
      }
      for (const label of [...statLabels(h), ...statLabels(a)]) labelsSeen.add(label);

      const absent = STAT_FIELDS.filter(
        ([, label]) => !hasStat(h, label) && !hasStat(a, label),
      ).map(([, label]) => label);
      if (absent.length && !absentStatsReported) {
        absentStatsReported = true;
        const msg = `Statistics absent from the provider for ${mid}: ${absent.join(", ")}. It sent: ${statLabels(h).join(", ") || "nothing"}.`;
        console.error("[ingest] " + msg);
        warnings.push(msg);
      }
    }

    // Starting keepers, for the KEEPER angle, which is only safe when the
    // keeper played the whole match.
    const forSide = (id: number) => keeperMinutes(startingKeeper(lineups, f, id), id, events);
    const hGk = forSide(f.teams.home.id);
    const aGk = forSide(f.teams.away.id);
    if (!hGk.name || !aGk.name) warnings.push(`Starting keeper unavailable for ${mid}.`);

    const context: ContextRow = {
      match_id: mid,
      matchday: Number(String(f.league?.round ?? "").match(/(\d+)\s*$/)?.[1]) || null,
      home_gk_name: hGk.name,
      away_gk_name: aGk.name,
      home_gk_subbed: hGk.subbed,
      away_gk_subbed: aGk.subbed,
      feeds_agree: confirmation.get(f) ?? null,
      crosscheck_src: confirmation.has(f) ? "football-data.org" : null,
      source: "api-football",
      updated_at: run.startedAt,
    };
    snapshots.push({ fixture: f, context, timeline, stats });
  }

  // The parent score, events, context and measurements must agree even if
  // recovery overlaps the cron. Never fall back to separate REST writes.
  const stored = new Set<string>();
  for (const { fixture: f, context, timeline, stats } of snapshots) {
    const id = context.match_id;
    try {
      const storedMatch = await serviceRpc<unknown>(
        "store_finished_match",
        {
          p_match: {
            ...resultFor(f),
            importance_score: importanceOf(f, PREMIER_LEAGUE.id),
          },
          p_players: timeline.players,
          p_events: timeline.events,
          p_stats: stats,
          p_context: context,
        },
        requestTimeout(deadline),
      );
      const held = z.number().int().nonnegative();
      const receipt = z
        .union([
          z.strictObject({ rejected: z.literal("partial_events"), held }),
          z.strictObject({
            events: z.literal(timeline.events.length),
            held,
            withheld: z.array(z.enum(["home_shots", "away_shots", "possession"])),
          }),
        ])
        .safeParse(storedMatch);
      if (!receipt.success) throw new Error("Unconfirmed stored event count.");
      if (receipt.data.held) {
        run.heldContent += receipt.data.held;
        warnings.push(
          `Content incident. Corrected match details for ${id}. Held ${receipt.data.held} published item(s) for editorial review.`,
        );
      }
      if ("rejected" in receipt.data) {
        rejected.push(id);
        warnings.push(
          `Conflicting partial timeline for ${id}. Prior events retained. Verify the full timeline before reuse.`,
        );
        continue;
      }
      if (receipt.data.withheld.length)
        warnings.push(
          `Withheld conflicting or outdated statistics for ${id}: ${receipt.data.withheld.join(", ")}.`,
        );
      stored.add(id);
      run.enriched++;
    } catch (error) {
      lostWrites.push(id);
      warnings.push(`Could not store match ${id}: ${messageOf(error)}`);
    }
  }
  const accepted = ranked.filter(({ f }) => stored.has(`af_${f.fixture.id}`));
  if (!accepted.length) {
    return {
      code: "incomplete",
      status: lostWrites.length ? 500 : 502,
      body: { ok: false, rejected, lostWrites, crosscheck },
    };
  }

  const settleCalls = async () => {
    try {
      const { settleOpenPredictionsForMatches } =
        await import("@/lib/pundit/prediction-settlement.server");
      return await settleOpenPredictionsForMatches(
        accepted
          .filter(({ f }) => snapshots.find((s) => s.fixture === f)?.context.feeds_agree === true)
          .map(({ f }) => `af_${f.fixture.id}`),
        deadline,
      );
    } catch (error: unknown) {
      warnings.push(`Prediction settlement unavailable: ${messageOf(error)}`);
      return null;
    }
  };

  // A missed day needs its finished matches and any open call settled. The rest
  // is tonight's table and tonight's evidence, already read once by this run.
  if (run.catchUp) {
    await settleCalls();
    return {
      code: lostWrites.length || rejected.length ? "incomplete" : "stored",
      status: lostWrites.length ? 500 : rejected.length ? 502 : 200,
      body: { ok: !lostWrites.length && !rejected.length },
    };
  }

  // ---- h2h cache: one call per pairing per season, the only
  // history-bearing angle available on matchday 1.
  //
  // A cache of an optional angle: a refused read or write is a warning.
  requestTimeout(deadline);
  const { data: cachedRows, error: cacheError } = await supabaseAdmin
    .from("h2h_cache")
    .select("league_id, team_a_id, team_b_id")
    .eq("season", SEASON)
    .abortSignal(signal());
  if (cacheError) warnings.push(`Past meetings cache unreadable: ${cacheError.message}`);
  const cached = new Set(
    (cachedRows ?? []).map((r) => `${r.league_id}|${r.team_a_id}|${r.team_b_id}`),
  );
  for (const { lg, f } of accepted) {
    const [x, y] = [`af_${f.teams.home.id}`, `af_${f.teams.away.id}`].sort();
    if (cached.has(`${lg.id}|${x}|${y}`)) continue;
    const asked = warnings.length;
    const res = await af(`/fixtures/headtohead?h2h=${f.teams.home.id}-${f.teams.away.id}&last=10`);
    // An unanswered request is not a pair that never met, and the cache is
    // never asked again this season.
    if (warnings.length > asked) continue;
    const meetings = checkedMeetings(res, f);
    if (!meetings) {
      warnings.push(`Invalid past meetings for af_${f.fixture.id}. Skipping cache.`);
      continue;
    }
    const { error: meetingsError } = await supabaseAdmin
      .from("h2h_cache")
      .upsert(
        { league_id: lg.id, season: SEASON, team_a_id: x, team_b_id: y, meetings },
        { onConflict: "league_id,season,team_a_id,team_b_id" },
      )
      .abortSignal(signal());
    if (meetingsError) warnings.push(`Past meetings not cached: ${meetingsError.message}`);
    cached.add(`${lg.id}|${x}|${y}`);
  }

  const predictionSettlement = await settleCalls();

  // ---- second opinions on the numbers.
  //
  // Ruling (Krish, 2026-09-21): ingest the free-to-access analytics tier for
  // production evidence, accepting the rights exposure. See docs/11-legal.md,
  // which records the posture in full rather than implying a permission
  // nobody granted.
  //
  // Written to the database rather than fetched at generation time, because
  // the evidence pack is built from stored rows so that a run is reproducible
  // and closed-world. Only the enriched fixtures: these are the ones that can
  // become a show.
  let estimates = 0;
  try {
    const { fotmobAdapter } = await import("@/lib/sources/fotmob.server");
    // Ask the destination whether it exists before asking anyone else for
    // anything. Without this, a run with the migration unapplied spends a
    // request per enriched fixture and then throws every answer away when the
    // write fails, which is both pointless and the behaviour most likely to
    // get an unlicensed source to stop answering before it is ever used.
    //
    // One request, and it doubles as the guard for the table being dropped.
    await serviceRest<unknown>("source_match_estimates?select=match_id&limit=1");

    const sources = [
      fotmobAdapter((input, init) =>
        fetch(input, {
          ...init,
          signal: init?.signal ? AbortSignal.any([init.signal, signal()]) : signal(),
        }),
      ),
    ];
    for (const { f } of accepted) {
      for (const source of sources) {
        const stats = await source.fetchMatchStats({
          homeTeam: f.teams.home.name,
          awayTeam: f.teams.away.name,
          date: String(f.fixture.date ?? DATE),
        });
        if (!stats || (stats.homeXg == null && stats.awayXg == null)) continue;
        // No response is optional. Once an estimate arrives, a change can
        // put a recording on hold. Check that decision before reporting OK.
        const match = `af_${f.fixture.id}`;
        try {
          const result = await serviceRpc<unknown>(
            "store_match_estimate",
            {
              p_started_at: run.startedAt,
              p_estimate: {
                match_id: match,
                source_id: source.id,
                model: stats.model,
                rights_basis: source.rights.basis,
                home_xg: stats.homeXg ?? null,
                away_xg: stats.awayXg ?? null,
              },
            },
            requestTimeout(deadline),
          );
          const receipt = z
            .strictObject({
              match: z.literal(match),
              source: z.literal(source.id),
              held: z.number().int().nonnegative(),
            })
            .safeParse(result);
          if (!receipt.success) throw new Error("Unconfirmed estimate write.");
          estimates++;
          if (receipt.data.held) {
            run.heldContent += receipt.data.held;
            warnings.push(
              `Content incident. Revised estimate for ${match}. Held ${receipt.data.held} published item(s) for review.`,
            );
          }
        } catch (error) {
          lostWrites.push(match);
          warnings.push(`Could not confirm estimate for ${match}: ${messageOf(error)}`);
        }
      }
    }
  } catch (error: unknown) {
    // A second opinion is a second opinion. Nothing a listener hears depends
    // on one arriving.
    warnings.push(
      `Source estimates unavailable: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  // ---- league tables.
  //
  // standings_snapshots has existed since 6 August and nothing has ever
  // written to it. The cost of that empty table is not a missing feature: it
  // is CONSEQUENCE_ALWAYS in harness.ts, which permanently refuses every
  // title, Europe, relegation and top-four word in every script, because with
  // no table in the pack there is no honest way to license one.
  //
  // One call per league per day, which is what the provider recommends when no
  // fixture is in progress. The client's "empty" policy means a standings
  // failure costs the table and nothing else, and the pack treats an absent
  // snapshot as a closed gate rather than an open one.
  let standings = 0;
  try {
    for (const lg of live) {
      const payload = await af(`/standings?league=${lg.afId}&season=${SEASON}`);
      const table = checkedStandings(payload, SEASON);
      if (!table) {
        warnings.push(`Missing or invalid table for ${lg.name} in season ${SEASON}.`);
        continue;
      }
      // Include promoted clubs before their first match is stored.
      const tableTeams: TeamRow[] = table.map(({ team }) => ({
        id: `af_${team.id}`,
        name: team.name,
        short: short(team.name),
        league_id: lg.id,
        crest_url: team.logo ?? null,
      }));
      assertWritten(
        await supabaseAdmin
          .from("teams")
          .upsert(tableTeams, { onConflict: "id" })
          .abortSignal(signal()),
        "teams from the table",
      );
      const rows = table.map((entry) => ({
        team_id: `af_${entry.team.id}`,
        rank: entry.rank,
        points: entry.points,
        goalsDiff: entry.goalsDiff ?? null,
        played: entry.all.played,
        win: entry.all.win ?? null,
        draw: entry.all.draw ?? null,
        lose: entry.all.lose ?? null,
        description: entry.description ?? null,
      }));
      await serviceRest<null>("standings_snapshots?on_conflict=league_id,season,captured_on", {
        method: "POST",
        body: [{ league_id: lg.id, season: SEASON, rows, source: "api-football" }],
        prefer: "resolution=merge-duplicates,return=minimal",
      });
      standings += 1;
    }
  } catch (error: unknown) {
    warnings.push(
      `Standings unavailable: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  // ---- provider drift ledger.
  //
  // Observability, not product: the editorial pipeline never reads this
  // table, and a failure to write it must never fail an ingest. That is also
  // why it is safe for this code to ship before or after its migration.
  let drift: PresenceAlarm[] = [];
  try {
    const today = STAT_FIELDS.map(([column, label]) => ({
      coverage_date: DATE,
      stat_key: column,
      provider_label: label,
      fixtures_seen: presence.get(column)?.fixturesSeen ?? 0,
      fixtures_present: presence.get(column)?.fixturesPresent ?? 0,
      provider_labels: [...labelsSeen],
    }));

    type PresenceRow = (typeof today)[number];
    const earlier = await serviceRest<PresenceRow[]>(
      `provider_stat_presence?coverage_date=lt.${DATE}` +
        `&order=coverage_date.desc&limit=${STAT_FIELDS.length}`,
    );
    // The query can straddle two days when an earlier run recorded fewer
    // statistics, and the older row would then win the comparison. Keep only
    // the most recent date it returned.
    const lastDate = earlier[0]?.coverage_date;
    const previous = earlier.filter((row) => row.coverage_date === lastDate);

    const asPresence = (row: PresenceRow) => ({
      statKey: row.stat_key,
      providerLabel: row.provider_label,
      fixturesSeen: row.fixtures_seen,
      fixturesPresent: row.fixtures_present,
    });
    drift = statPresenceDelta(previous.map(asPresence), today.map(asPresence), [...labelsSeen]);
    for (const alarm of drift) {
      const msg = `Provider drift (${alarm.kind}) on ${alarm.statKey}: ${alarm.detail}`;
      console.error("[ingest] " + msg);
      warnings.push(msg);
    }

    await serviceRest<null>("provider_stat_presence", {
      method: "POST",
      body: today,
      prefer: "resolution=merge-duplicates,return=minimal",
    });
  } catch (error: unknown) {
    warnings.push(
      `Provider drift ledger unavailable: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  return {
    code: lostWrites.length || rejected.length ? "incomplete" : "stored",
    status: lostWrites.length ? 500 : rejected.length ? 502 : 200,
    body: {
      ok: !lostWrites.length && !rejected.length,
      ...(rejected.length ? { rejected } : {}),
      ...(lostWrites.length ? { lostWrites } : {}),
      enriched: run.enriched,
      crosscheck,
      standings,
      estimates,
      drift,
      predictionSettlement,
    },
  };
}

export const Route = createFileRoute("/api/public/cron/ingest")({
  server: {
    handlers: {
      GET: handleIngest,
      POST: handleIngest,
    },
  },
});
