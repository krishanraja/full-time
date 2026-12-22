// Opt-in integration check. Use a disposable local Supabase with the migrations
// applied. No production configuration is read, no fixture data is deleted.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

const url = new URL(process.env.FT_TEST_URL ?? "http://127.0.0.1:54321");
assert.match(url.origin, /^http:\/\/127\.0\.0\.1:\d+$/, "Loopback test database only");
const key = process.env.FT_TEST_SERVICE_KEY;
assert.ok(key, "Supply a disposable local FT_TEST_SERVICE_KEY");
const root = url.origin + "/rest/v1/";
const call = async (path, body, { anon = false, prefer } = {}) => {
  const token = anon ? process.env.FT_TEST_ANON_KEY : key;
  const response = await fetch(root + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: {
      ...(token ? { apikey: token, Authorization: "Bearer " + token } : {}),
      ...(prefer ? { Prefer: prefer } : {}),
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok)
    throw new Error(`${path.split("?")[0]}: ${response.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const receipt = (snapshot, opts) => call("rpc/store_finished_match", snapshot, opts);
const store = (snapshot, opts) => receipt(snapshot, opts).then(({ events }) => events);
const observe = (snapshot, dispute = false, opts) =>
  call(
    "rpc/observe_finished_scores",
    {
      p_results: [snapshot.p_match],
      p_started_at: snapshot.p_context.updated_at,
      p_secondary_dispute: dispute,
    },
    opts,
  );

test("atomic recovery, concurrent replay, row identity and rollback", async () => {
  const match = "test_" + randomUUID();
  const home = match + "_home";
  const away = match + "_away";
  const who = match + "_scorer";
  let counter = Date.now() - 1_000;
  const tick = () => new Date(++counter).toISOString();
  const time = tick();
  await call(
    "leagues",
    { id: "af_39", name: "Premier League", country: "England" },
    {
      prefer: "resolution=ignore-duplicates",
    },
  );
  await call(
    "teams",
    [home, away].map((id) => ({ id, name: id, short: "TST", league_id: "af_39" })),
  );
  const snapshot = {
    p_match: {
      id: match,
      league_id: "af_39",
      season: 2026,
      home_team_id: home,
      away_team_id: away,
      home_score: 1,
      away_score: 0,
      kickoff_at: "2026-12-20T15:00:00Z",
      importance_score: 3,
    },
    p_players: [{ id: who, name: "Scorer", team_id: home }],
    p_events: [
      {
        match_id: match,
        minute: 10,
        added_time: null,
        type: "goal",
        team_id: home,
        player_id: who,
        player_name: "Scorer",
        assist_player_id: null,
        detail: "Normal Goal",
        source: "api-football",
      },
    ],
    p_stats: { match_id: match, home_shots: 8, home_xg: 1.2 },
    p_context: {
      match_id: match,
      matchday: 17,
      home_gk_subbed: false,
      away_gk_subbed: false,
      feeds_agree: true,
      crosscheck_src: "football-data.org",
      updated_at: time,
    },
  };
  const events = () => call(`match_events?match_id=eq.${match}&select=id,minute,type`);
  const read = async () => ({
    events: await events(),
    match: await call(`matches?id=eq.${match}&select=home_score,away_score,season`),
    stats: await call(`match_stats?match_id=eq.${match}&select=home_shots,home_xg`),
    context: await call(`match_context?match_id=eq.${match}&select=matchday,feeds_agree`),
  });
  await assert.rejects(store(snapshot), /Missing current result observation/);
  if (process.env.FT_TEST_ANON_KEY) {
    await assert.rejects(observe(snapshot, false, { anon: true }), /401|403|404/);
    await assert.rejects(
      call("match_estimate_changes?select=match_id", null, { anon: true }),
      /401|403|404/,
    );
    await assert.rejects(
      call("rpc/store_match_estimate", { p_estimate: {}, p_started_at: time }, { anon: true }),
      /401|403|404/,
    );
    await assert.rejects(
      call("match_score_observations?select=match_id", null, { anon: true }),
      /401|403|404/,
    );
  }
  const first = await observe(snapshot);
  assert.deepEqual(first, { count: 1, alerts: [], held: 0, superseded: [] });
  assert.deepEqual(await observe(snapshot), first);
  assert.equal(await store(snapshot), 1);
  const saved = await read();
  assert.equal(saved.events.length, 1);
  assert.deepEqual(saved.match, [{ home_score: 1, away_score: 0, season: 2026 }]);
  assert.deepEqual(saved.stats, [{ home_shots: 8, home_xg: 1.2 }]);
  assert.deepEqual(saved.context, [{ matchday: 17, feeds_agree: true }]);
  const burst = Array.from({ length: 24 }, () => store(snapshot));
  const reads = Array.from({ length: 12 }, () => events());
  const [counts, observed] = await Promise.all([Promise.all(burst), Promise.all(reads)]);
  assert.ok(counts.every((n) => n === 1));
  for (const rows of observed) assert.deepEqual(rows, saved.events);
  assert.deepEqual(await read(), saved);
  const broken = structuredClone(snapshot);
  broken.p_match.home_score = 2;
  broken.p_events.push({ ...snapshot.p_events[0], minute: 30 });
  broken.p_stats.home_shots = 14;
  // The NOT NULL violation is on the last table written by the function.
  broken.p_context.home_gk_subbed = null;
  broken.p_context.updated_at = tick();
  const conflict = await observe(broken);
  assert.deepEqual(conflict.alerts, [match]);
  const disputed = await read();
  assert.deepEqual(disputed, { ...saved, context: [{ matchday: 17, feeds_agree: false }] });
  await assert.rejects(store(snapshot), /newer ingest/);
  assert.deepEqual((await observe(snapshot)).superseded, [match]);
  await assert.rejects(store(broken), /23502/);
  assert.deepEqual(await read(), disputed);
  snapshot.p_context.updated_at = tick();
  await observe(snapshot);
  assert.equal(await store(snapshot), 1);
  assert.deepEqual(await read(), saved);
  await assert.rejects(store({ ...snapshot, p_events: [] }), /support the score/);
  await assert.rejects(
    store({ ...snapshot, p_events: [{ ...snapshot.p_events[0], match_id: "wrong" }] }),
    /Invalid/,
  );
  await assert.rejects(
    store({
      ...snapshot,
      p_context: { ...snapshot.p_context, updated_at: "2001-01-01T00:00:00Z" },
    }),
    /newer ingest/,
  );
  const empty = {
    ...snapshot,
    p_context: { ...snapshot.p_context, updated_at: tick() },
    p_match: { ...snapshot.p_match, home_score: 0 },
    p_events: [],
  };
  await observe(empty);
  await assert.rejects(store(empty), /erase the timeline/);
  assert.deepEqual(await read(), disputed);
  // The older final, delivered again in the same clock tick, cannot break the tie.
  snapshot.p_context.updated_at = empty.p_context.updated_at;
  await observe(snapshot);
  await assert.rejects(store(snapshot), /Conflicting/);
  await assert.rejects(store(empty), /Conflicting/);
  snapshot.p_context.updated_at = tick();
  await observe(snapshot);
  await store(snapshot);
  await assert.rejects(
    store({
      ...snapshot,
      p_match: { ...snapshot.p_match, home_team_id: away, away_team_id: home },
      p_events: [{ ...snapshot.p_events[0], team_id: away }],
    }),
    /fixture identity changed/i,
  );
  if (process.env.FT_TEST_ANON_KEY)
    await assert.rejects(store(snapshot, { anon: true }), /401|403|404/);
  assert.deepEqual(await read(), saved);
  const corrected = {
    ...broken,
    p_context: { ...snapshot.p_context, updated_at: tick() },
    p_stats: { match_id: match, home_shots: 14 },
  };
  await observe(corrected);
  assert.equal(await store(corrected), 2);
  const newer = await read();
  assert.deepEqual(newer.stats, [{ home_shots: 14, home_xg: 1.2 }]);
  assert.equal(newer.events.length, 2);
  assert.ok(newer.events.some((e) => e.id === saved.events[0].id));
  assert.equal(newer.match[0].home_score, 2);
  assert.equal(await store(corrected), 2);
  assert.deepEqual((await events()).map((e) => e.id).sort(), newer.events.map((e) => e.id).sort());
  corrected.p_context.updated_at = tick();
  await observe(corrected);
  await observe(corrected, true);
  await store({ ...corrected, p_context: { ...corrected.p_context, feeds_agree: false } });
  await assert.rejects(store(corrected), /Conflicting/);
  corrected.p_context.updated_at = tick();
  await observe(corrected);
  await assert.rejects(
    store({ ...corrected, p_context: { ...corrected.p_context, feeds_agree: null } }),
    /disagreement/,
  );
  assert.equal((await read()).context[0].feeds_agree, false);
  assert.equal(await store(corrected), 2);
  // Alternate real corrections while observers read the result and its
  // evidence in one embedded PostgREST statement, as the show builder does.
  const readRevision = async (pending = false) => {
    const [row] = await call(
      `matches?id=eq.${match}&select=home_score,events:match_events(id),stats:match_stats(home_shots),context:match_context(feeds_agree)`,
    );
    assert.equal(row.home_score, row.events.length);
    assert.equal(row.stats.home_shots, row.home_score === 1 ? 8 : 14);
    if (!pending) assert.equal(row.context.feeds_agree, true);
    else assert.equal(typeof row.context.feeds_agree, "boolean");
    assert.ok(row.events.some((event) => event.id === saved.events[0].id));
  };
  for (let i = 0; i < 24; i++) {
    const next = i % 2 === 0 ? snapshot : corrected;
    const old = i % 2 === 0 ? corrected : snapshot;
    next.p_context.updated_at = tick();
    await observe(next);
    await Promise.all([
      store(next),
      assert.rejects(store(old), /newer ingest/),
      readRevision(true),
    ]);
    await readRevision();
  }
  await readRevision();
  // A provider returning just the goals must not make the original keeper
  // look as if he played all ninety minutes.
  const complete = structuredClone(corrected);
  complete.p_context.home_gk_subbed = true;
  complete.p_events.push({
    ...complete.p_events[0],
    minute: 86,
    type: "sub",
    detail: "off:Starter",
    assist_player_id: who,
    player_name: "New keeper",
    player_id: null,
  });
  assert.equal(await store(complete), 3);
  const replay = structuredClone(corrected);
  await assert.rejects(store(replay), /erase|incomplete|shorten/i);
  const swapped = structuredClone(complete);
  swapped.p_events[2].type = "yellow";
  assert.deepEqual(await receipt(swapped), { rejected: "partial_events", held: 0 });
  assert.equal((await read()).context[0].feeds_agree, false);
  // An old response, or even the original full snapshot at this same
  // timestamp, cannot resolve a recorded contradictory partial.
  assert.deepEqual(await receipt(complete), { rejected: "partial_events", held: 0 });
  const missingCheck = {
    ...complete,
    p_context: { ...complete.p_context, updated_at: tick(), feeds_agree: null },
  };
  await observe(missingCheck);
  await assert.rejects(store(missingCheck), /disagreement/);
  assert.equal((await read()).context[0].feeds_agree, false);
  complete.p_context.updated_at = tick();
  await observe(complete);
  assert.equal(await store(complete), 3);
  assert.equal((await read()).context[0].feeds_agree, true);
  if (process.env.FT_TEST_ANON_KEY)
    await assert.rejects(
      call("match_timeline_conflicts?select=match_id", null, { anon: true }),
      /401|403|404/,
    );
  const retained = await call(
    `matches?id=eq.${match}&select=events:match_events(type),context:match_context(home_gk_subbed)`,
  );
  assert.equal(retained[0].context.home_gk_subbed, true);
  assert.equal(retained[0].events.filter((e) => e.type === "sub").length, 1);
  const updateStats = async (changes) => {
    const next = {
      ...complete,
      p_context: { ...complete.p_context, updated_at: tick() },
      p_stats: { match_id: match, ...changes },
    };
    await observe(next);
    const pending = await receipt(next);
    const [active] = await call(
      `match_stats?match_id=eq.${match}&select=home_shots,home_xg,away_shots,away_sot,away_blocked,away_shots_inside_box,away_shots_outside_box,home_possession,away_possession`,
    );
    return { active, pending };
  };
  const valid = {
    away_shots: 10,
    away_sot: 5,
    away_blocked: 2,
    away_shots_inside_box: 6,
    away_shots_outside_box: 4,
    home_possession: 53,
    away_possession: 47,
  };
  const initial = await updateStats(valid);
  assert.deepEqual(initial.pending, { events: 3, withheld: [], held: 0 });
  assert.deepEqual(initial.active, { ...valid, home_shots: 14, home_xg: 1.2 });
  const partial = await updateStats({ away_shots: 10 });
  assert.deepEqual(partial.active, initial.active);
  assert.deepEqual(partial.pending.withheld, []);
  const changed = await updateStats({ away_shots: 12, home_possession: 51 });
  assert.deepEqual(changed.pending.withheld, ["away_shots", "possession"]);
  assert.deepEqual(changed.active, {
    home_shots: 14,
    home_xg: 1.2,
    away_shots: 12,
    away_sot: null,
    away_blocked: null,
    away_shots_inside_box: null,
    away_shots_outside_box: null,
    home_possession: 51,
    away_possession: null,
  });
  const bad = await updateStats({ ...valid, away_shots: 6, home_possession: 80 });
  assert.deepEqual(bad.pending.withheld, ["away_shots", "possession"]);
  assert.equal(bad.active.away_shots, null);
  assert.equal(bad.active.home_possession, null);
  const restored = await updateStats(valid);
  assert.deepEqual(restored, initial);
  const holds = await call(
    `match_stat_holds?match_id=eq.${match}&select=previous_values,incoming_values&order=observed_at`,
  );
  assert.equal(holds.length, 2);
  assert.equal(holds[0].previous_values.away_shots_inside_box, 6);
  assert.equal(holds[0].incoming_values.away_shots, 12);
  assert.equal(holds[1].incoming_values.away_sot, 5);
  assert.equal(holds[1].incoming_values.away_shots, 6);
  if (process.env.FT_TEST_ANON_KEY)
    await assert.rejects(
      call("match_stat_holds?select=match_id", null, { anon: true }),
      /401|403|404/,
    );
  // Do not withdraw an episode for mere event order, new optional
  // information, or an unavailable lineup. Do withdraw it for a correction.
  const replayWith = async (fields, stats = null) => {
    const next = {
      ...complete,
      p_context: { ...complete.p_context, updated_at: tick(), ...fields },
      p_events: [...complete.p_events].reverse(),
      p_stats: stats ? { match_id: match, ...stats } : null,
    };
    await observe(next);
    return receipt(next);
  };
  const clip = async (locale) => {
    const [row] = await call(
      "episodes",
      {
        match_id: match,
        status: "published",
        locale,
        title: "Match reaction",
        hook: "Home team",
        script: "Previously checked facts.",
      },
      { prefer: "return=representation" },
    );
    return row.id;
  };
  const status = async (id) => (await call(`episodes?id=eq.${id}&select=status`))[0].status;
  const order = (await events()).map((row) => row.id).sort();
  const oldClip = await clip("en");
  const keeper = { home_gk_name: "Starter" };
  assert.equal((await replayWith(keeper, { home_corners: 6 })).held, 0);
  assert.equal((await replayWith({})).held, 0);
  assert.equal((await replayWith({})).held, 0);
  assert.equal(
    (await call(`match_context?match_id=eq.${match}&select=home_gk_name`))[0].home_gk_name,
    null,
  );
  assert.equal(await status(oldClip), "published");
  assert.deepEqual((await events()).map((row) => row.id).sort(), order);
  const replacement = { home_gk_name: "New name" };
  assert.equal((await replayWith(replacement)).held, 1);
  assert.equal(await status(oldClip), "held");
  const laterClip = await clip("en-GB");
  assert.equal((await replayWith(replacement, { home_corners: 8 })).held, 1);
  assert.equal(await status(laterClip), "held");
  assert.equal((await replayWith(replacement, { home_corners: 8 })).held, 0);
  const details = await call(
    `match_detail_changes?match_id=eq.${match}&select=changed,held_episodes&order=observed_at`,
  );
  assert.deepEqual(details, [
    { changed: [], held_episodes: [] },
    { changed: ["keeper"], held_episodes: [oldClip] },
    { changed: ["statistics"], held_episodes: [laterClip] },
  ]);
  if (process.env.FT_TEST_ANON_KEY)
    await assert.rejects(
      call("match_detail_changes?select=match_id", null, { anon: true }),
      /401|403|404/,
    );
  console.log(
    "Reordered timeline stable. A corrected keeper after an omitted lineup and revised corners each held the affected clip.",
  );
  console.log(
    "Unchanged partial retained, changed partial separated, contradictory report withheld, private old values preserved, valid restored.",
  );
  console.log("A reduced replay and a lost substitution at equal length left the original intact.");
  console.log(
    "24 alternating score corrections, 24 rejected late writes and joined readers saw consistent rows.",
  );
  console.log(
    "24 concurrent replays, 12 readers, 1 stable goal. Late failure rolled back. Correction kept xG and existing event ID.",
  );
});
