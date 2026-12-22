// Daily INGEST cron. Runs at 00:15 UTC, hours before the drop, so that every
// fact the recap needs is already in Postgres when generation starts.
//
// RULE 3 of the implementation plan: enrichment is materialised at ingest time,
// never fetched inside the generation cron. This route is the only place
// API-Football is called.
//
// The `_ops/ingest-daily.mjs` script is the same logic for local/manual runs.
// This route is what actually keeps the product alive day to day, because a
// pipeline that depends on someone running a script on a laptop is not a
// pipeline.

import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { apiFootballClient } from "@/lib/api/api-football.server";
import { matchImportance } from "@/lib/api/match-importance";
import { isCronAuthorized } from "@/lib/cron-auth";
import { currentCoverageDate, londonDate } from "@/lib/london-date";
import { PREMIER_LEAGUE } from "@/lib/premier-league";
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
type PlayerRow = { id: string; name: string; team_id: string | null };
type EventRow = {
  match_id: string;
  minute: number | null;
  added_time: number | null;
  type: string;
  team_id: string | null;
  player_id: string | null;
  player_name: string | null;
  assist_player_id: string | null;
  detail: string | null;
  source: string;
};
type SupabaseAdmin = (typeof import("@/integrations/supabase/client.server"))["supabaseAdmin"];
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

/** Yesterday in UK time: the drop recaps the day that just finished. */
function yesterdayUK(): string {
  return currentCoverageDate();
}

const evType = (e: Json): string | null => {
  if (e.type === "Goal") {
    const d = e.detail || "";
    if (/Own/i.test(d)) return "own_goal";
    if (/Missed/i.test(d)) return "penalty_miss";
    if (/Penalty/i.test(d)) return "penalty_goal";
    return "goal";
  }
  if (e.type === "Card") {
    const d = e.detail || "";
    if (/Second/i.test(d)) return "second_yellow";
    if (/Red/i.test(d)) return "red";
    return "yellow";
  }
  if (e.type === "subst") return "sub";
  if (e.type === "Var") return "var";
  return null;
};

// Cross-feed team matching. Conservative by design: an unmatched fixture leaves
// feeds_agree NULL (unknown), never false, because false BLOCKS generation.
const STOP = new Set([
  "fc",
  "cf",
  "afc",
  "ac",
  "as",
  "ss",
  "ssc",
  "sc",
  "sv",
  "sd",
  "ud",
  "cd",
  "rcd",
  "rc",
  "club",
  "calcio",
  "de",
  "di",
  "the",
  "and",
  "1899",
  "1900",
  "04",
  "05",
  "96",
  "1846",
]);
const tokens = (s: string) =>
  (s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((t) => t && !STOP.has(t));
function sameTeam(a: string, b: string): boolean {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.length || !B.length) return false;
  const overlap = A.filter((t) => B.includes(t)).length;
  if (overlap >= Math.min(A.length, B.length)) return true;
  return overlap >= 1 && (A.length === 1 || B.length === 1 || overlap >= 2);
}

/** Replaces a match's events with no moment where it has none.
 *
 *  The old order was delete, then insert, so a refused insert left the match
 *  with no events at all. The table has no natural key to upsert on, so the
 *  new rows go in first and the old ones go afterwards. If the old ones cannot
 *  be removed the new ones are taken back out: every goal counted twice is
 *  worse than yesterday's list. */
async function replaceEvents(admin: SupabaseAdmin, matchId: string, events: EventRow[]) {
  const inserted = await admin.from("match_events").insert(events).select("id");
  assertWritten(inserted, `events for ${matchId}`);
  const ids = (inserted.data ?? []).map((row) => row.id);
  if (!ids.length) throw new Error(`Could not write events for ${matchId}: none were returned`);
  const removed = await admin
    .from("match_events")
    .delete()
    .eq("match_id", matchId)
    .not("id", "in", `(${ids.join(",")})`);
  if (!removed.error) return;
  const undone = await admin.from("match_events").delete().in("id", ids);
  throw new Error(
    `Could not replace events for ${matchId}: ${removed.error.message}. ` +
      (undone.error
        ? `The new rows could not be taken back out either, so its events are now doubled: ${undone.error.message}`
        : "The events already stored were kept."),
  );
}

/** What the run ledger needs, filled in as the run goes, so that a run which
 *  stops early still says how far it got. */
type IngestRun = {
  date: string;
  season: number;
  finished: number;
  enriched: number;
  calls: () => number;
  warnings: string[];
};
type IngestOutcome = { status: number; body: Record<string, unknown> & { ok: boolean } };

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
  const requestId = request.headers.get("x-vercel-id");
  console.log(JSON.stringify({ level: "info", message: "ingest_started", requestId }));

  const url = new URL(request.url);
  const date = url.searchParams.get("date") ?? yesterdayUK();
  const season = url.searchParams.get("season") ?? process.env.FT_SEASON ?? "2026";
  if (!z.iso.date().safeParse(date).success || date > londonDate() || !/^20\d{2}$/.test(season)) {
    // Invalid dates cannot be written to the ledger's date column. Log the refusal
    // without reflecting untrusted query strings into operator output.
    const error = "Expected a valid non-future coverage date and four-digit season.";
    console.error(JSON.stringify({ level: "error", message: "ingest_rejected", requestId, error }));
    return Response.json({ ok: false, error, calls: 0 }, { status: 400 });
  }
  const run: IngestRun = {
    date,
    season: Number(season),
    finished: 0,
    enriched: 0,
    calls: () => 0,
    warnings: [],
  };

  let outcome: IngestOutcome;
  try {
    outcome = await runIngest(run, url.searchParams.get("skipCoverage") === "1");
  } catch (error: unknown) {
    run.warnings.push(`Ingest stopped: ${messageOf(error)}`);
    outcome = { status: 500, body: { ok: false, error: messageOf(error) } };
  }

  // Observability, not product: a ledger that cannot be written is reported
  // and never changes the outcome of the run it describes.
  try {
    const { serviceRest } = await import("@/lib/pundit/service-rest.server");
    await serviceRest<null>("ingest_runs", {
      method: "POST",
      body: [
        {
          coverage_date: run.date,
          started_at: new Date(started).toISOString(),
          finished: run.finished,
          enriched: run.enriched,
          calls: run.calls(),
          warnings: run.warnings,
        },
      ],
      prefer: "return=minimal",
    });
  } catch (error: unknown) {
    run.warnings.push(`Ingest ledger unavailable: ${messageOf(error)}`);
  }

  const { ok } = outcome.body;
  console[ok ? "log" : "error"](
    JSON.stringify({
      level: ok ? "info" : "error",
      message: "ingest_completed",
      ok,
      requestId,
      date: run.date,
      finished: run.finished,
      enriched: run.enriched,
      calls: run.calls(),
      warnings: run.warnings.length,
      ...(ok ? {} : { detail: run.warnings }),
      durationMs: Date.now() - started,
    }),
  );
  return Response.json(
    {
      ...outcome.body,
      date: run.date,
      season: run.season,
      finished: run.finished,
      calls: run.calls(),
      warnings: run.warnings,
    },
    { status: outcome.status },
  );
}

async function runIngest(run: IngestRun, skipCoverage: boolean): Promise<IngestOutcome> {
  if (!process.env.API_FOOTBALL_KEY) throw new Error("API_FOOTBALL_KEY missing");
  const FD_KEY = process.env.FOOTBALL_DATA_KEY ?? "";

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const { date: DATE, season: SEASON, warnings } = run;
  // "empty" because one bad endpoint must cost one statistic, not a day of
  // fixtures. It is only safe because the warning is recorded: an endpoint
  // erroring and a day with no fixtures used to produce the same empty
  // response body, and neither a reader nor the run ledger could tell them
  // apart.
  const provider = apiFootballClient({
    onError: "empty",
    timeoutMs: 30_000,
    onWarning: (message) => {
      console.error("[ingest] " + message);
      warnings.push(message);
    },
  });
  run.calls = provider.calls;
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
  const live: typeof LEAGUES = [];
  for (const lg of LEAGUES) {
    if (skipCoverage) {
      live.push(lg);
      continue;
    }
    const res = await af(`/leagues?id=${lg.afId}`);
    const season = (res[0]?.seasons ?? []).find((s: Json) => Number(s.year) === SEASON);
    if (season?.coverage?.fixtures?.events === true) live.push(lg);
    else warnings.push(`${lg.name}: event coverage is NOT live for season ${SEASON}`);
  }
  if (!live.length) {
    console.error("[ingest] ABORT: no league has live event coverage", warnings);
    return { status: 503, body: { ok: false, aborted: "no league has live event coverage" } };
  }

  // ---- fixtures
  //
  // The one request where "empty" is not good enough. No fixtures is a rest
  // day and a refusal is an outage, and the show that follows needs to know
  // which. Every soft failure is a warning, so a warning raised here is a
  // request that was not answered.
  const all: Array<{ lg: (typeof LEAGUES)[number]; f: Json }> = [];
  const warningsBefore = warnings.length;
  for (const lg of live) {
    const fixtures = await af(`/fixtures?league=${lg.afId}&season=${SEASON}&date=${DATE}`);
    const seen = new Set<number>();
    for (const f of fixtures) {
      const status = f?.fixture?.status?.short;
      if (typeof status !== "string" || !status.trim()) {
        warnings.push("Fixture missing match status.");
        break;
      }
      if (status !== "FT") continue;
      const kickoff = new Date(f.fixture.date);
      const { home, away } = f.teams ?? {};
      if (
        f.league?.id !== lg.afId ||
        (f.league.season != null && f.league.season !== SEASON) ||
        !Number.isFinite(kickoff.getTime()) ||
        londonDate(kickoff) !== DATE ||
        ![f.fixture.id, home?.id, away?.id].every((id) => Number.isSafeInteger(id) && id > 0) ||
        seen.has(f.fixture.id) ||
        home.id === away.id ||
        ![home.name, away.name].every((name) => typeof name === "string" && name.trim()) ||
        ![f.goals?.home, f.goals?.away].every((score) => Number.isSafeInteger(score) && score >= 0)
      ) {
        warnings.push(
          "Invalid or duplicate finished fixture for the requested league, season or date.",
        );
        break;
      }
      seen.add(f.fixture.id);
      all.push({ lg, f });
    }
  }
  if (warnings.length > warningsBefore) {
    return {
      status: 502,
      body: { ok: false, aborted: "the match data provider did not answer the fixtures request" },
    };
  }
  if (!all.length) return { status: 200, body: { ok: true } };
  run.finished = all.length;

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
    const { serviceRest } = await import("@/lib/pundit/service-rest.server");
    for (const lg of live) {
      const snapshots = await serviceRest<Array<{ rows: unknown }>>(
        `standings_snapshots?league_id=eq.${lg.id}&season=eq.${SEASON}` +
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

  const importanceOf = (f: Json, leagueId?: string) =>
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
    await supabaseAdmin.from("leagues").upsert(
      live.map((l) => ({ id: l.id, name: l.name, country: l.country })),
      { onConflict: "id" },
    ),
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
          crest_url: t.logo,
        });
      }
    }
  }
  assertWritten(
    await supabaseAdmin.from("teams").upsert([...teams.values()], { onConflict: "id" }),
    "teams",
  );
  assertWritten(
    await supabaseAdmin.from("matches").upsert(
      all.map(({ lg, f }) => ({
        id: `af_${f.fixture.id}`,
        league_id: lg.id,
        home_team_id: `af_${f.teams.home.id}`,
        away_team_id: `af_${f.teams.away.id}`,
        home_score: f.goals.home,
        away_score: f.goals.away,
        kickoff_at: f.fixture.date,
        status: "finished",
        importance_score: importanceOf(f, lg.id),
      })),
      { onConflict: "id" },
    ),
    "matches",
  );
  const matchIds = all.map(({ f }) => `af_${f.fixture.id}`);
  if (matchIds.length) {
    const { serviceRest } = await import("@/lib/pundit/service-rest.server");
    await serviceRest<null>(`matches?id=in.(${matchIds.join(",")})`, {
      method: "PATCH",
      prefer: "return=minimal",
      body: { season: SEASON },
    });
  }

  // ---- rich fetch for the top N by importance
  const ranked = [...all]
    .sort((a, b) => importanceOf(b.f, b.lg.id) - importanceOf(a.f, a.lg.id))
    .slice(0, TOP_N);
  run.enriched = ranked.length;
  const contexts: ContextRow[] = [];

  // From here a refused write costs its own match and not the ones after it,
  // so the run carries on, and then answers `ok: false` because what a show is
  // built from is incomplete.
  const lostWrites: string[] = [];
  const store = async (what: string, write: () => Promise<void>) => {
    try {
      await write();
    } catch (error: unknown) {
      console.error("[ingest] " + messageOf(error));
      warnings.push(messageOf(error));
      lostWrites.push(what);
    }
  };

  for (const { f } of ranked) {
    const mid = `af_${f.fixture.id}`;
    const [evs, st, lineups] = [
      await af(`/fixtures/events?fixture=${f.fixture.id}`),
      await af(`/fixtures/statistics?fixture=${f.fixture.id}`),
      await af(`/fixtures/lineups?fixture=${f.fixture.id}`),
    ];

    const players = new Map<string, PlayerRow>();
    const events: EventRow[] = [];
    for (const e of evs) {
      const ty = evType(e);
      if (!ty) continue;
      for (const p of [e.player, e.assist]) {
        if (p?.id) {
          players.set(`af_${p.id}`, {
            id: `af_${p.id}`,
            name: p.name,
            team_id: e.team?.id ? `af_${e.team.id}` : null,
          });
        }
      }
      // API-Football INVERTS player/assist on substitutions: `player` is
      // the man going OFF, `assist` the man coming ON. Verified against
      // /fixtures/lineups on fixture 1379261. Normalised so player_* is
      // the ENTRANT, matching every other event type. Without this the
      // SUB_IMPACT angle names the wrong man and no gate can catch it.
      // DO NOT "fix" this back.
      const actor = ty === "sub" ? e.assist : e.player;
      const counterpart = ty === "sub" ? e.player : e.assist;
      events.push({
        match_id: mid,
        minute: e.time?.elapsed ?? null,
        added_time: e.time?.extra ?? null,
        type: ty,
        team_id: e.team?.id ? `af_${e.team.id}` : null,
        player_id: actor?.id ? `af_${actor.id}` : null,
        player_name: actor?.name ?? null,
        assist_player_id: counterpart?.id ? `af_${counterpart.id}` : null,
        detail: ty === "sub" ? `off:${e.player?.name ?? ""}` : (e.detail ?? null),
        source: "api-football",
      });
    }

    // Events point at players, so they are one write: without the players the
    // events are refused, and the stored ones stay.
    await store(`events for ${mid}`, async () => {
      if (players.size) {
        assertWritten(
          await supabaseAdmin.from("players").upsert([...players.values()], { onConflict: "id" }),
          `players for ${mid}`,
        );
      }
      if (events.length) await replaceEvents(supabaseAdmin, mid, events);
    });

    const byTeam = (id: number) => (st.find((x: Json) => x.team?.id === id) ?? {}).statistics ?? [];
    const h = byTeam(f.teams.home.id);
    const a = byTeam(f.teams.away.id);
    if (st.length) {
      // A field the provider has stopped sending must not erase the value we
      // already hold. Expected goals arrived for every match to 31 August and
      // for none after it, so re-ingesting an August fixture today would write
      // null over a figure the provider itself gave us, and the loss would be
      // silent and permanent. A statistic the provider omits is left alone.
      const row: MatchStatsInsert = { match_id: mid, source: "api-football" };
      for (const [column, label] of STAT_FIELDS) {
        const home = statN(h, label);
        const away = statN(a, label);
        if (home !== null) row[`home_${column}`] = home;
        if (away !== null) row[`away_${column}`] = away;
      }
      await store(`statistics for ${mid}`, async () =>
        assertWritten(
          await supabaseAdmin.from("match_stats").upsert(row, { onConflict: "match_id" }),
          `statistics for ${mid}`,
        ),
      );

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
    const gkOf = (id: number) => {
      const l = lineups.find((x: Json) => x.team?.id === id);
      const gk = (l?.startXI ?? []).map((s: Json) => s.player).find((p: Json) => p?.pos === "G");
      return gk ? { id: `af_${gk.id}`, name: gk.name } : null;
    };
    const hGk = gkOf(f.teams.home.id);
    const aGk = gkOf(f.teams.away.id);
    const subbed = (gk: { id: string } | null) =>
      !!gk && events.some((e) => e.type === "sub" && e.assist_player_id === gk.id);

    contexts.push({
      match_id: mid,
      matchday: Number(String(f.league?.round ?? "").match(/(\d+)\s*$/)?.[1]) || null,
      home_gk_name: hGk?.name ?? null,
      away_gk_name: aGk?.name ?? null,
      home_gk_subbed: subbed(hGk),
      away_gk_subbed: subbed(aGk),
      feeds_agree: null,
      crosscheck_src: null,
      source: "api-football",
      updated_at: new Date().toISOString(),
    });
  }

  // ---- h2h cache: one call per pairing per season, the only
  // history-bearing angle available on matchday 1.
  //
  // A cache of an optional angle: a refused read or write is a warning.
  const { data: cachedRows, error: cacheError } = await supabaseAdmin
    .from("h2h_cache")
    .select("league_id, team_a_id, team_b_id")
    .eq("season", SEASON);
  if (cacheError) warnings.push(`Past meetings cache unreadable: ${cacheError.message}`);
  const cached = new Set(
    (cachedRows ?? []).map((r) => `${r.league_id}|${r.team_a_id}|${r.team_b_id}`),
  );
  for (const { lg, f } of ranked) {
    const [x, y] = [`af_${f.teams.home.id}`, `af_${f.teams.away.id}`].sort();
    if (cached.has(`${lg.id}|${x}|${y}`)) continue;
    const asked = warnings.length;
    const res = await af(`/fixtures/headtohead?h2h=${f.teams.home.id}-${f.teams.away.id}&last=10`);
    // An unanswered request is not a pair that never met, and the cache is
    // never asked again this season.
    if (warnings.length > asked) continue;
    const meetings = res
      .filter((r: Json) => r.fixture?.status?.short === "FT")
      .filter((r: Json) => r.league?.id === f.league?.id) // never mix cups in
      .filter((r: Json) => r.fixture.id !== f.fixture.id)
      .sort((p: Json, r: Json) => +new Date(r.fixture.date) - +new Date(p.fixture.date))
      .map((r: Json) => ({
        date: r.fixture.date,
        home_id: `af_${r.teams.home.id}`,
        away_id: `af_${r.teams.away.id}`,
        home_goals: r.goals.home,
        away_goals: r.goals.away,
      }));
    const { error: meetingsError } = await supabaseAdmin
      .from("h2h_cache")
      .upsert(
        { league_id: lg.id, season: SEASON, team_a_id: x, team_b_id: y, meetings },
        { onConflict: "league_id,season,team_a_id,team_b_id" },
      );
    if (meetingsError) warnings.push(`Past meetings not cached: ${meetingsError.message}`);
    cached.add(`${lg.id}|${x}|${y}`);
  }

  // ---- score cross-check. football-data.org free tier is SCORES ONLY, so
  // it is used for exactly one thing: proving the scoreline independently.
  let agreed = 0;
  let disagreed = 0;
  let unmatched = 0;
  if (FD_KEY) {
    for (const lg of live) {
      const mine = ranked.filter((r) => r.lg.afId === lg.afId);
      if (!mine.length) continue;
      let fdList: Json[] | null = null;
      try {
        const r = await fetch(
          `https://api.football-data.org/v4/competitions/${lg.fd}/matches?dateFrom=${DATE}&dateTo=${DATE}`,
          {
            headers: { "X-Auth-Token": FD_KEY },
            signal: AbortSignal.timeout(30_000),
          },
        );
        if (r.ok)
          fdList =
            ((await r.json()) as Json).matches?.filter((m: Json) => m.status === "FINISHED") ?? [];
      } catch {
        fdList = null;
      }
      if (!fdList) {
        unmatched += mine.length;
        continue;
      }
      for (const { f } of mine) {
        const ctx = contexts.find((c) => c.match_id === `af_${f.fixture.id}`);
        if (!ctx) continue;
        const hit = fdList.find(
          (x) =>
            sameTeam(x.homeTeam?.name ?? x.homeTeam?.shortName, f.teams.home.name) &&
            sameTeam(x.awayTeam?.name ?? x.awayTeam?.shortName, f.teams.away.name),
        );
        if (!hit) {
          unmatched++;
          continue;
        }
        ctx.crosscheck_src = "football-data.org";
        const ok =
          hit.score?.fullTime?.home === f.goals.home && hit.score?.fullTime?.away === f.goals.away;
        ctx.feeds_agree = ok;
        if (ok) agreed++;
        else {
          disagreed++;
          const msg = `CROSS-CHECK DISAGREEMENT ${f.teams.home.name} v ${f.teams.away.name}: api-football ${f.goals.home}-${f.goals.away}, football-data ${hit.score?.fullTime?.home}-${hit.score?.fullTime?.away}. This match will NOT be generated.`;
          console.error("[ingest] " + msg);
          warnings.push(msg);
        }
      }
    }
  }

  if (contexts.length) {
    await store("match context", async () =>
      assertWritten(
        await supabaseAdmin.from("match_context").upsert(contexts, { onConflict: "match_id" }),
        "match context",
      ),
    );
  }

  let predictionSettlement: { settled: number; unjudgeable: number; matches: number } | null = null;
  try {
    const { settleOpenPredictionsForMatches } =
      await import("@/lib/pundit/prediction-settlement.server");
    predictionSettlement = await settleOpenPredictionsForMatches(
      ranked.map(({ f }) => `af_${f.fixture.id}`),
    );
  } catch (error: unknown) {
    warnings.push(
      `Prediction settlement unavailable: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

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
    const [{ fotmobAdapter }, { serviceRest }] = await Promise.all([
      import("@/lib/sources/fotmob.server"),
      import("@/lib/pundit/service-rest.server"),
    ]);
    // Ask the destination whether it exists before asking anyone else for
    // anything. Without this, a run with the migration unapplied spends a
    // request per enriched fixture and then throws every answer away when the
    // write fails, which is both pointless and the behaviour most likely to
    // get an unlicensed source to stop answering before it is ever used.
    //
    // One request, and it doubles as the guard for the table being dropped.
    await serviceRest<unknown>("source_match_estimates?select=match_id&limit=1");

    const sources = [fotmobAdapter()];
    const rows: Array<Record<string, unknown>> = [];
    for (const { f } of ranked) {
      for (const source of sources) {
        const stats = await source.fetchMatchStats({
          homeTeam: f.teams.home.name,
          awayTeam: f.teams.away.name,
          date: String(f.fixture.date ?? DATE),
        });
        if (!stats) continue;
        rows.push({
          match_id: `af_${f.fixture.id}`,
          source_id: source.id,
          model: stats.model,
          rights_basis: source.rights.basis,
          home_xg: stats.homeXg ?? null,
          away_xg: stats.awayXg ?? null,
        });
      }
    }
    if (rows.length) {
      await serviceRest<null>("source_match_estimates?on_conflict=match_id,source_id", {
        method: "POST",
        body: rows,
        prefer: "resolution=merge-duplicates,return=minimal",
      });
      estimates = rows.length;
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
    const { serviceRest } = await import("@/lib/pundit/service-rest.server");
    for (const lg of live) {
      const payload = await af(`/standings?league=${lg.afId}&season=${SEASON}`);
      // The provider nests groups one level deeper than a single league needs.
      const groups: Json[][] = payload[0]?.league?.standings ?? [];
      // Every club in the table gets a team row, so a promoted club has a
      // name and a crest on Teams before its first match is stored.
      const tableTeams: TeamRow[] = groups.flat().flatMap((entry: Json) =>
        entry?.team?.id && entry.team.name
          ? [
              {
                id: `af_${entry.team.id}`,
                name: entry.team.name,
                short: short(entry.team.name),
                league_id: lg.id,
                crest_url: entry.team.logo ?? null,
              },
            ]
          : [],
      );
      if (tableTeams.length) {
        assertWritten(
          await supabaseAdmin.from("teams").upsert(tableTeams, { onConflict: "id" }),
          "teams from the table",
        );
      }
      const rows = groups.flat().flatMap((entry: Json) => {
        const teamId = entry?.team?.id;
        if (!teamId) return [];
        return [
          {
            team_id: `af_${teamId}`,
            rank: entry.rank ?? null,
            points: entry.points ?? null,
            goalsDiff: entry.goalsDiff ?? null,
            played: entry.all?.played ?? null,
            win: entry.all?.win ?? null,
            draw: entry.all?.draw ?? null,
            lose: entry.all?.lose ?? null,
            description: entry.description ?? null,
          },
        ];
      });
      if (!rows.length) {
        warnings.push(`No standings rows for ${lg.name} in season ${SEASON}.`);
        continue;
      }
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
    const { serviceRest } = await import("@/lib/pundit/service-rest.server");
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
    status: lostWrites.length ? 500 : 200,
    body: {
      ok: !lostWrites.length,
      ...(lostWrites.length ? { lostWrites } : {}),
      enriched: ranked.length,
      crosscheck: { agreed, disagreed, unmatched },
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
