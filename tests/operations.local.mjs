// Linux, Node 24, PostgreSQL 17 (including pgcrypto) and PostgREST 13.
// This runner deliberately accepts no target database or connection options.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

const root = process.cwd();
const environment = {
  PATH: process.env.PATH,
  LANG: "C.UTF-8",
  NO_COLOR: "1",
  DO_NOT_TRACK: "1",
  VERCEL_TELEMETRY_DISABLED: "1",
};
const db = "ftlocal";
const socketPort = "3482";
const port = 3483;
const url = `http://127.0.0.1:${port}`;
const stop = new AbortController();
const secret = randomBytes(40).toString("hex");

// Short-lived test keys. The same roles are actually enforced by PostgreSQL.
function token(role) {
  const encode = (data) => Buffer.from(JSON.stringify(data)).toString("base64url");
  const message = [
    encode({ alg: "HS256", typ: "JWT" }),
    encode({ role, exp: Math.floor(Date.now() / 1000) + 900 }),
  ].join(".");
  return message + "." + createHmac("sha256", secret).update(message).digest("base64url");
}
const keys = {
  FT_TEST_URL: url,
  FT_TEST_DISPOSABLE_STATE: "true",
  FT_TEST_ANON_KEY: token("anon"),
  FT_TEST_SERVICE_KEY: token("service_role"),
  FT_TEST_REVIEWER: randomUUID(),
};

function run(command, args, input) {
  const result = spawnSync(command, args, {
    env: environment,
    encoding: "utf8",
    timeout: 60000,
    input,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + " failed\n" + result.stderr);
  return result.stdout;
}

function sql(database, args, input) {
  return run(
    "psql",
    [
      "-X",
      "-v",
      "ON_ERROR_STOP=1",
      "-q",
      "-h",
      directory,
      "-p",
      socketPort,
      "-U",
      "local_admin",
      "-d",
      database,
      ...args,
    ],
    input,
  );
}

// No external database connection or persistent backup. The restored copy
// lives in the same temporary cluster and shares only its synthetic roles.
function checkRestore() {
  const copy = "ftrestore";
  const connection = ["-h", directory, "-p", socketPort, "-U", "local_admin"];
  const archive = directory + "/fixture.dump";
  run("pg_dump", [...connection, "-Fc", "-d", db, "-f", archive]);
  sql("postgres", ["-c", "create database ftrestore template template0"]);
  run("pg_restore", [
    ...connection,
    "--single-transaction",
    "--exit-on-error",
    "-d",
    copy,
    archive,
  ]);

  // Each dump has a different random restrict key. Keep all schema
  // statements, including triggers, owners, policies and grants.
  const schema = (name) =>
    run("pg_dump", [...connection, "--schema-only", "-d", name]).replace(
      /^\\(?:un)?restrict \w+$/gm,
      "",
    );
  if (schema(db) !== schema(copy)) throw Error("Restored schema or access rules differ.");

  // Small synthetic tables only. Compare every row and sequence without
  // depending on physical row order or printing private test values.
  const contents = (name) =>
    sql(
      name,
      ["-At"],
      String.raw`
select format($$
  select %L, count(*), encode(sha256(convert_to(
    coalesce(string_agg(row_text, chr(10) order by row_text collate "C"), ''), 'UTF8')), 'hex')
  from (select to_jsonb(t)::text as row_text from %I.%I t) as rows_to_compare
$$, n.nspname || '.' || c.relname, n.nspname, c.relname)
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind in ('r', 'S') and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
order by n.nspname, c.relname
\gexec
`,
    ).trim();
  const before = contents(db);
  if (!before || before !== contents(copy)) throw Error("Restored rows or sequences differ.");
  console.log(
    "Restored schema, access rules and",
    before.split("\n").length,
    "tables and sequences.",
  );
  checkDayTrace(copy);
}

function checkDayTrace(copy) {
  const read = (day, role = "service_role") =>
    sql(copy, [
      "-At",
      "-v",
      "day=" + day,
      "-c",
      "set role " + role,
      "-f",
      "scripts/trace-coverage-day.sql",
    ]);
  sql(copy, ["-f", "tests/trace-coverage-day.fixture.sql"]);
  const raw = read("2021-03-27");
  assert(!raw.includes("excluded"));
  const spring = JSON.parse(raw);
  assert.equal(spring.intakeRows, 11);
  assert.equal(spring.intake.length, 10);
  assert.equal(spring.intake[0].outcome, "no_finals");
  assert.equal(spring.intake[0].warnings, 1);
  assert.equal(spring.jobRows, 12);
  assert.equal(spring.jobs.length, 10);
  assert.equal(spring.jobs[0].status, "running");
  assert.equal(spring.jobs[0].started_at, "2021-03-28T04:30:00+00:00");
  assert.equal(spring.jobs[1].status, "queued");
  assert.equal(spring.jobs[2].status, "failed");
  assert.equal(spring.target, "2021-03-28T06:00:00+00:00");
  assert.equal(spring.firstPairByTarget, true);
  const autumn = JSON.parse(read("2021-10-30"));
  assert.equal(autumn.target, "2021-10-31T07:00:00+00:00");
  assert.equal(autumn.firstPairByTarget, false);
  const held = JSON.parse(read("2021-10-29"));
  assert.equal(held.drop.marked_published, 1);
  assert.equal(held.firstPairByTarget, null);
  const unusable = JSON.parse(read("2024-04-05"));
  assert.equal(unusable.drop.marked_published, 3);
  assert.equal(unusable.firstPairByTarget, null);
  const legacy = JSON.parse(read("2021-03-26"));
  assert.equal(legacy.intake[0].outcome, null);
  assert.equal(legacy.drop, null);
  assert.equal(legacy.firstPairByTarget, null);
  assert.deepEqual(legacy.jobs, []);
  for (const value of ["2021-02-30", "today", "2021-03-27' or true--", "2999-01-01"])
    assert.throws(() => read(value), /psql failed/);
  for (const role of ["anon", "authenticated"])
    assert.throws(() => read("2021-03-27", role), /row-filtered connection/);
  console.log(
    "Read-only day trace verified both clock changes, holds, missing data, privacy and access.",
  );
  checkMatchMornings(copy);
  checkListenerCount(copy);
}

function checkListenerCount(copy) {
  const read = (role) =>
    sql(copy, ["-At", "-c", "set role " + role, "-f", "scripts/check-returning-listeners.sql"]);
  const { listeners, returning, excludedReturning } = JSON.parse(read("local_admin"));
  assert.equal(excludedReturning, 0);
  assert.deepEqual([listeners, returning], [0, 0]);
  sql(copy, ["-f", "tests/listener-count.fixture.sql"]);
  const { from, through, ...counts } = JSON.parse(read("local_admin"));
  assert.equal(Date.parse(through) - Date.parse(from), 168 * 60 * 60 * 1000);
  assert.deepEqual(counts, { listeners: 6, returning: 3, dailyListeners: 4, dailyReturning: 1, excludedReturning: 2 });
  for (const role of ["anon", "authenticated"])
    assert.throws(() => read(role), /row-filtered connection/);
  // The local service role bypasses RLS but lacks access to auth.users.
  assert.throws(() => read("service_role"), /permission denied/);
  console.log(
    "Listener totals verified mixed formats, multiple voices, guests, unknown accounts and time bounds.",
  );
}

function checkMatchMornings(copy) {
  const calendar = Array.from({ length: 18 }, (_, i) => ({
    date: new Date(Date.UTC(2024, 2, 20 + i)).toISOString().slice(0, 10),
    finals: [2, 6].includes(i) ? 0 : 1,
  }));
  const read = (days, through = days.at(-1)?.date, role = "service_role") => {
    const output = sql(copy, [
      "-At",
      "-v",
      "through=" + through,
      "-v",
      "calendar=" + JSON.stringify(days),
      "-c",
      "set role " + role,
      "-f",
      "scripts/check-match-mornings.sql",
    ]);
    assert(!output.includes("excluded"));
    return JSON.parse(output);
  };
  const rest = read([calendar[2]]);
  assert.equal(rest.matchDays, 0);
  assert.deepEqual(rest.days, []);
  assert.equal(rest.timing, "insufficient");
  const autumn = read([{ date: "2021-10-30", finals: 1 }]);
  assert.equal(autumn.days[0].target, "2021-10-31T07:00:00+00:00");
  assert.equal(autumn.days[0].byTarget, 0);
  assert.equal(autumn.days[0].voices, 1);
  const nine = read(calendar.slice(0, 11));
  assert.equal(nine.matchDays, 9);
  assert.equal(nine.timing, "insufficient");
  assert.equal(nine.medianVoices, null);
  const missed = read(calendar.slice(0, 12));
  assert.equal(missed.timing, "missed");
  assert.equal(missed.days[0].status, "missing");
  assert.equal(missed.medianVoices, 3.5);
  assert.equal(missed.rail, "below");
  const clean = read(calendar.slice(0, 13));
  assert.equal(clean.timing, "recorded");
  assert.equal(clean.rail, "recorded");
  assert.equal(clean.matchDays, 10);
  assert.equal(clean.days[0].day, "2024-03-21");
  assert.equal(
    clean.days.find((row) => row.day === "2024-03-30").target,
    "2024-03-31T06:00:00+00:00",
  );
  assert.equal(clean.days[0].target, "2024-03-22T07:00:00+00:00");
  assert.equal(clean.onTimeDays, 10);
  assert.equal(clean.medianVoices, 4);
  assert.equal(clean.medianByTarget, 3);
  const late = read(calendar.slice(0, 15));
  assert.equal(late.onTimeDays, 8);
  assert.equal(late.timing, "missed");
  assert.equal(late.days.at(-1).byTarget, 0);
  assert.equal(late.days.at(-2).byTarget, 0);
  const held = read(calendar.slice(0, 17));
  assert.equal(held.days.at(-2).status, "quarantined");
  assert.equal(held.days.at(-2).voices, 0);
  assert.equal(held.days.at(-1).voices, 0);
  assert.equal(held.onTimeDays, 6);
  const missing = read(calendar);
  assert.equal(missing.matchDays, 10);
  assert.equal(missing.days.at(-1).voices, 0);
  assert.equal(missing.timing, "review");
  assert.deepEqual(missing.conflicts, ["2024-04-06"]);
  const wrongRest = calendar.slice(0, 13);
  wrongRest[4] = { ...wrongRest[4], finals: 0 };
  assert.equal(read(wrongRest).timing, "review");
  const long = Array.from({ length: 367 }, (_, i) => ({
    date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10),
    finals: 0,
  }));
  for (const invalid of [
    [],
    long,
    [calendar[0], calendar[0]],
    [{ date: "2024-03-01" }],
    [{ date: "2024-03-01", finals: 1, extra: "no" }],
    [...calendar, calendar[0]],
    calendar.filter((_, i) => i !== 2),
    [{ date: "2024-02-30", finals: 1 }],
    [{ date: "2999-01-01", finals: 1 }],
    ...["1", null, true, -1, 1.25, 11].map((finals) => [{ date: "2024-03-01", finals }]),
  ])
    assert.throws(() => read(invalid), /psql failed/);
  assert.throws(() => read(calendar, "2024-04-07"), /psql failed/);
  assert.throws(() => read(calendar, "2024-04-06' or true--"), /psql failed/);
  for (const role of ["anon", "authenticated"])
    assert.throws(() => read(calendar, undefined, role), /row-filtered connection/);
  console.log(
    "Match mornings verified ten dates, timely and late voices, rest days, a hold, gaps and the rolling median.",
  );
}

function apply(folder, suffix) {
  const files = readdirSync(folder)
    .filter((name) => name.endsWith(suffix))
    .sort();
  if (!files.length) throw Error("No " + suffix + " in " + folder);
  for (const file of files) {
    stop.signal.throwIfAborted();
    const output = sql(db, ["-f", folder + "/" + file]);
    if (folder === "tests") console.log(file, output.trim());
  }
  console.log(`Applied ${files.length} ${suffix} files in ${folder}`);
}

// Normal Supabase clients expect /rest/v1. Only proxy the ephemeral
// fixture credentials to our own private PostgREST socket.
function localGateway(socketPath) {
  return createServer((req, res) => {
    if (
      !req.url.startsWith("/rest/v1/") ||
      req.headers.origin ||
      ![keys.FT_TEST_ANON_KEY, keys.FT_TEST_SERVICE_KEY].includes(req.headers.apikey)
    ) {
      // Keep routing failures distinct from a database access denial.
      res.writeHead(400).end();
      return;
    }
    const next = request(
      { socketPath, method: req.method, headers: req.headers, path: req.url.slice(8) },
      (upstream) => {
        res.writeHead(upstream.statusCode, upstream.headers);
        upstream.pipe(res);
      },
    );
    next.on("error", () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    });
    req.pipe(next);
  });
}

async function ready(child) {
  for (let i = 0; i < 100; ++i) {
    stop.signal.throwIfAborted();
    if (child.exitCode !== null || child.signalCode !== null) break;
    const response = await fetch(url + "/rest/v1/pundit_specs?select=pundit_id&limit=1", {
      headers: { apikey: keys.FT_TEST_ANON_KEY, Authorization: "Bearer " + keys.FT_TEST_ANON_KEY },
      signal: AbortSignal.timeout(2000),
      redirect: "error",
    });
    if (response.ok) {
      if ((await response.json()).length === 1) return;
    } else await response.body?.cancel();
    await delay(50);
  }
  throw Error("The disposable API did not open with the expected seed data.");
}

async function runTests(...args) {
  stop.signal.throwIfAborted();
  const child = spawn(process.execPath, args, {
    env: { ...environment, ...keys },
    cwd: root,
    signal: stop.signal,
    stdio: "inherit",
    timeout: 180000,
  });
  const [code] = await once(child, "exit");
  if (code !== 0) throw Error("Failed local regression run for " + args.join(" "));
}

if (process.platform !== "linux" || process.getuid() === 0)
  throw Error("Use a non-root Linux account.");
for (const [command, major] of [
  ["initdb", 17],
  ["pg_ctl", 17],
  ["psql", 17],
  ["pg_dump", 17],
  ["pg_restore", 17],
  ["postgrest", 13],
]) {
  const version = run(command, ["--version"]).trim();
  if (!version.includes(" " + major + "."))
    throw Error(`Expected ${command} ${major}, found ${version}`);
  console.log(version);
}

const directory = mkdtempSync("/tmp/full-time-");
const data = directory + "/data";
const socketPath = directory + "/rest.sock";
const server = localGateway(socketPath);
const pgctl = ["-D", data, "-w", "-t", "30"];
let rest;
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => stop.abort());
try {
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  run("initdb", ["-D", data, "-U", "local_admin", "--no-locale", "-E", "UTF8", "-A", "trust"]);
  appendFileSync(
    data + "/postgresql.conf",
    `
listen_addresses = ''
unix_socket_directories = '${directory}'
port = ${socketPort}
wal_level = logical
timezone = 'UTC'
`,
  );
  run("pg_ctl", [...pgctl, "-l", directory + "/server.log", "start"]);
  sql("postgres", ["-c", "create database ftlocal"]);
  sql(db, ["-f", "tests/local-bootstrap.sql"]);
  apply("supabase/migrations", ".sql");
  apply("tests", ".local.sql");
  sql(db, [
    "-c",
    `insert into auth.users(id,email) values ('${keys.FT_TEST_REVIEWER}', 'reviewer@example.invalid')`,
  ]);
  rest = spawn("postgrest", [], {
    env: {
      ...environment,
      PGRST_DB_URI: `postgresql://authenticator@/${db}?host=${encodeURIComponent(directory)}&port=${socketPort}`,
      PGRST_SERVER_UNIX_SOCKET: socketPath,
      PGRST_SERVER_HOST: "127.0.0.1",
      PGRST_JWT_SECRET: secret,
      PGRST_DB_ANON_ROLE: "anon",
      PGRST_DB_SCHEMAS: "public",
      PGRST_LOG_LEVEL: "crit",
    },
    stdio: "inherit",
  });
  await ready(rest);
  console.log("Testing simultaneous writers and rollback.");
  await runTests("--test", "tests/atomic-ingest.local.mjs");
  console.log("Testing intake, selection, schedules, production holds and reviewed release.");
  await runTests(
    "node_modules/vitest/vitest.mjs",
    "run",
    "--config",
    "tests/local.config.mts",
    "--no-file-parallelism",
    "--maxWorkers=1",
    "--silent=passed-only",
  );
  stop.signal.throwIfAborted();
  checkRestore();
} catch (error) {
  if (!stop.signal.aborted) throw error;
  console.error("Operations check interrupted.");
  process.exitCode = 1;
} finally {
  server.close();
  server.closeAllConnections();
  if (rest?.exitCode === null && rest.signalCode === null) {
    rest.kill("SIGTERM");
    await once(rest, "exit");
  }
  if (existsSync(data + "/postmaster.pid")) run("pg_ctl", [...pgctl, "-m", "fast", "stop"]);
  rmSync(directory, { recursive: true, force: true });
  console.log("Removed the isolated operations fixture.");
}
