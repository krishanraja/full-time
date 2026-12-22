// Linux, Node 24, PostgreSQL 17 (including pgcrypto) and PostgREST 13.
// This runner deliberately accepts no target database or connection options.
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
      res.writeHead(403).end();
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
