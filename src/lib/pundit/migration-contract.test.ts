import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { spokenDurationRange } from "./spoken-length";
import { spokenRateRange } from "./spoken-style";

function migration(name: string) {
  return readFileSync(resolve(process.cwd(), "supabase", "migrations", name), "utf8");
}

const creates = (name: string) =>
  new RegExp(`create (or replace )?function public\\.${name}\\(`, "i");

/** The whole of one function as a migration writes it, name to closing mark. */
function definition(file: string, name: string) {
  const sql = migration(file);
  const start = sql.search(creates(name));
  const end = sql.indexOf("\n$$;", start);
  if (start < 0 || end < 0) throw new Error(`${file} does not define ${name}.`);
  return sql.slice(sql.indexOf("function public.", start), end);
}

function newest(name: string) {
  const files = readdirSync(resolve(process.cwd(), "supabase", "migrations")).sort();
  const file = files.filter((entry) => creates(name).test(migration(entry))).at(-1);
  if (!file) throw new Error(`No migration defines ${name}.`);
  return definition(file, name);
}

/** Ruling (Krish, 2026-12-27): a public night may go out with one to five
 *  shows. Four functions each counted to six on the way to a listener, so one
 *  left behind would stop a night that was already paid for. Every other line
 *  has to stay as it was. */
const SHOW_COUNT_CHANGES = [
  {
    name: "store_editorial_draft",
    was: "20261222104500_editorial_revision.sql",
    now: "20261227120000_public_draft_one_to_six_shows.sql",
    before: `    or (p_publication and jsonb_array_length(p_scripts) <> 6)
`,
    after: "",
  },
  {
    name: "publish_reviewed_drop",
    was: "20261222112000_reviewed_publication.sql",
    now: "20261227121500_release_one_to_six_shows.sql",
    before: "editorial_revision=target_revision)<>6\n    then raise exception 'Incomplete",
    after:
      "editorial_revision=target_revision)\n      not between 1 and 6\n    then raise exception 'Incomplete",
  },
  {
    name: "resolve_recording_hold",
    was: "20261222121500_reconcile_recording_hold.sql",
    now: "20261227121500_release_one_to_six_shows.sql",
    before: `  if (select count(*) from public.pundit_variants where drop_id=d.id
      and editorial_revision=target_revision and status<>'published')<>6
`,
    after: `  if (select bool_and(status<>'published') from public.pundit_variants
      where drop_id=d.id and editorial_revision=target_revision) is not true
`,
  },
  {
    name: "supersede_listening_review",
    was: "20261222124500_supersede_listening_review.sql",
    now: "20261227121500_release_one_to_six_shows.sql",
    before: `  if (select count(*) from public.pundit_variants where drop_id=d.id
    and editorial_revision=target_revision and status<>'published' and published_at is null)<>6
`,
    after: `  if (select bool_and(status<>'published' and published_at is null) from public.pundit_variants
      where drop_id=d.id and editorial_revision=target_revision) is not true
`,
  },
];

describe("a public night of one to six shows", () => {
  it.each(SHOW_COUNT_CHANGES)("$name no longer demands six", ({ name }) => {
    expect(newest(name)).not.toMatch(/(<>|!=|=)\s*6\b/);
  });

  it.each(SHOW_COUNT_CHANGES)("$name keeps every other line", (change) => {
    const { name, was, now, before, after } = change;
    const old = definition(was, name);
    expect(old.split(before)).toHaveLength(2);
    expect(definition(now, name)).toBe(old.replace(before, after));
  });
});

/** The writer's limits moved on 28 December 2026. A release step left on the old
 *  ones refuses a show that was already made and heard. */
describe("a Reporter story of one to three minutes", () => {
  it("changes only the Reporter's three limits in the release step", () => {
    const old = definition("20261227121500_release_one_to_six_shows.sql", "publish_reviewed_drop");
    const expected = old
      .replaceAll(
        "between 120 and 180",
        "between\n        (case when v.pundit_id='zen' then 60 else 120 end) and 180",
      )
      .replace("then 175 else 110", "then 165 else 110");
    expect(newest("publish_reviewed_drop")).toBe(expected);
  });

  it("holds the same limits as the Reporter's own profile", () => {
    const sql = newest("publish_reviewed_drop");
    const rate = spokenRateRange("zen");
    const length = spokenDurationRange("zen");
    expect(sql).toContain(`then ${rate.min} else 110 end`);
    expect(sql).toContain(`then ${rate.max} else 190 end`);
    expect(sql.split(`then ${length.min} else 120 end) and ${length.max}`)).toHaveLength(3);
  });
});

describe("pundit migration contract", () => {
  it("keeps release and billing disabled by default", () => {
    const sql = migration("20260808200000_operational_release_gates.sql");
    expect(sql).toMatch(/public_launch_enabled BOOLEAN NOT NULL DEFAULT false/i);
    expect(sql).toMatch(/billing_enabled BOOLEAN NOT NULL DEFAULT false/i);
    expect(sql).toContain("public launch is fail-closed");
  });

  // The gate now publishes the pundits that passed rather than demanding all six
  // at once, and every per-variant condition it publishes on is unchanged. The
  // one that must never come back is a variant reaching listeners without its
  // full harness set, so the conditions are asserted individually.
  it("publishes only variants that passed every gate, and refuses a drop with none", () => {
    const sql = migration("20260905060000_publish_the_variants_that_passed.sql");
    expect(sql).toContain("variant_count < 1");
    expect(sql).toContain("pundit_count <> variant_count");
    expect(sql).toContain("audio_count <> variant_count");
    expect(sql).toContain("pv.pronunciation_rate >= 0.99");
    expect(sql).toContain("pv.script_identity_verified");
    expect(sql).toContain("vc.status = 'selected'");
    expect(sql).toContain("pv.tts_voice_id IS NOT DISTINCT FROM vc.provider_voice_ref");
    expect(sql).toContain("WHERE l.variant_id IS NULL OR NOT l.passed");
    for (const harness of [
      "evidence_to_claim_entailment",
      "factual_entailment",
      "humour_safety_semantic",
      "prediction_accountability",
    ]) {
      expect(sql).toContain(harness);
    }
  });

  it("still fails closed on the release state", () => {
    const sql = migration("20260905060000_publish_the_variants_that_passed.sql");
    expect(sql).toContain("public launch is fail-closed");
    expect(sql).toContain("release state is not backed by a passing immutable gate snapshot");
  });

  /** The drift ledger is observability. Both tables are service-role only with
   *  no public policy, because nothing a listener sees should depend on them,
   *  and the editorial pipeline must never read them either - a run that can be
   *  changed by its own telemetry is not reproducible. */
  it("keeps the provider drift ledger service-role only", () => {
    const sql = migration("20260921120000_ingest_run_ledger.sql");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.ingest_runs");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.provider_stat_presence");
    expect(sql).toContain("GRANT ALL ON public.ingest_runs TO service_role");
    expect(sql).toContain("GRANT ALL ON public.provider_stat_presence TO service_role");
    expect(sql).toContain("ALTER TABLE public.ingest_runs ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("ALTER TABLE public.provider_stat_presence ENABLE ROW LEVEL SECURITY");
    expect(sql).not.toMatch(/CREATE POLICY[\s\S]*(ingest_runs|provider_stat_presence)/i);
  });

  /** One row per statistic per day. The previous constraint on
   *  standings_snapshots included captured_at, which defaults to now(), so it
   *  could never collide: two runs in a day wrote two snapshots and the reader
   *  had to arbitrate. Nothing has ever written to that table, so this was
   *  never exercised - it is being fixed before it is first used. */
  it("gives a league one standings snapshot per day, with its provenance", () => {
    const sql = migration("20260921120000_ingest_run_ledger.sql");
    expect(sql).toContain("DROP CONSTRAINT IF EXISTS standings_snapshot_uniq");
    expect(sql).toContain(
      "ADD CONSTRAINT standings_snapshot_daily_uniq UNIQUE (league_id, season, captured_on)",
    );
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'api-football'");
  });

  /** Ruling (Krish, 2026-09-21): ingest the free-to-access analytics tier for
   *  production evidence, accepting the rights exposure.
   *
   *  What the ruling does not do is make a number from those sources a counted
   *  fact, or let a row claim a permission nobody granted. Both are asserted
   *  here because both are the kind of thing that erodes quietly. */
  it("records what a source estimate is and what its rights basis is", () => {
    const sql = migration("20260921140000_source_match_estimates.sql");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.source_match_estimates");
    expect(sql).toContain("rights_basis  TEXT NOT NULL");
    expect(sql).toMatch(/CHECK \(rights_basis IN \('licensed', 'public-domain', 'unlicensed'\)\)/);
    expect(sql).toContain("GRANT ALL ON public.source_match_estimates TO service_role");
    expect(sql).toContain("ALTER TABLE public.source_match_estimates ENABLE ROW LEVEL SECURITY");
    // It is its own table, not columns bolted onto the licensed feed's record.
    expect(sql).not.toMatch(/ALTER TABLE public\.match_stats/);
  });

  it("creates evidence and prediction records before operational release state", () => {
    const intelligence = migration("20260808194138_pundit_intelligence_system.sql");
    expect(intelligence).toContain("CREATE TABLE public.evidence_packs");
    expect(intelligence).toContain("CREATE TABLE public.prediction_ledger");
    expect(intelligence).toContain("CREATE TABLE public.harness_runs");
  });
});
